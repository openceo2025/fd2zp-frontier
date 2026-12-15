// オンライン対戦の通信形式。サーバーとブラウザの両方が使う。
// 1手 = 「着手 + 任意のルールチェンジ」を1メッセージで送る。両端が同じルールエンジンで再生するので盤面は送らない。

import type { Color, Edition, GameResult, Mode, Move } from '@three-rules/engine';
import { BETA_ID, KINDS, MODES } from '@three-rules/engine';
import { type AiStudy, MAX_TICKS, unpackStudy } from './ai-study';

export * from './name';
export * from './tier';
export * from './ai-study';

/** 通信形式かルールを変えたら増やす。古い画面を開いている人には、読み込み直してもらう */
export const PROTOCOL_VERSION = 10;

/** 持ち時間（ミリ秒） */
export interface TimeControl {
  base: number;
  /** 1手ごとの加算 */
  inc: number;
  /** 使い切ったあと、1手ごとに使える秒読み */
  byo: number;
}

/** 対戦で選べる持ち時間（2026-12-03 ユーザー決定） */
export const TIME_CONTROLS: readonly { main: string; sub: string; tc: TimeControl }[] = [
  { main: '10分', sub: '秒読み30秒', tc: { base: 600_000, inc: 0, byo: 30_000 } },
  { main: '5分', sub: '1手ごとに5秒追加', tc: { base: 300_000, inc: 5_000, byo: 0 } },
  { main: '3分', sub: '切れ負け', tc: { base: 180_000, inc: 0, byo: 0 } },
];

/**
 * 時計の値は「持ち時間 − 使った時間」。秒読みに入ると負になり、−byo で時間切れ。
 * 一手指したあとの値を返す。
 */
export const clockAfterTurn = (tc: TimeControl, left: number): number => Math.max(0, left) + tc.inc;
export const outOfTime = (tc: TimeControl, left: number): boolean => left <= -tc.byo;

/** member: Googleで登録した人、guest: 登録していない人、cpu: 端末の中のCPU */
export type PlayerKind = 'member' | 'guest' | 'cpu';

/** 相手にも見える、プレイヤーの表示 */
export interface Profile {
  name: string;
  face: string;
  kind: PlayerKind;
  /** 登録した人のレーティング。ゲストとCPUは null */
  rating: number | null;
  /** レーティングが付く対局の数。PLACEMENT_GAMES に届くまでは認定戦 */
  games: number;
}
/** 自分のアカウント */
export interface Account extends Profile {
  /** 持っているアバター */
  avatars: string[];
  /** 登録した人が、アカウント名を決めたか */
  named: boolean;
  /** 運営の画面を開けるか */
  admin: boolean;
  /** 今シーズンの最高レーティング。今シーズンにレーティングの付く対局をしていなければ null */
  peak: number | null;
}
/** 全員が持っているアバター */
export const STARTER_AVATARS: readonly string[] = ['kaelhar', 'auralis', 'astra', 'noir', 'luna', 'kai'];

export interface Turn {
  move: Move;
  change?: Mode;
}

export type Clocks = Record<Color, number>;

/** 終わった対局 */
export interface GameRecord {
  edition?: Edition;
  /** 終局した時刻（ミリ秒） */
  at: number;
  modes: Mode[];
  turns: Turn[];
  me: Color;
  players: Record<Color, Profile>;
  result: GameResult;
}

export type Outcome = 'win' | 'loss' | 'draw';
/** 決着したルールごとの勝敗 */
export type Tally = Record<Mode, Record<Outcome, number>>;

export interface Snapshot {
  edition?: Edition;
  /** 終局した試験対局。対局者がつなぎ直したときも同じ対局で再戦を申し込める。 */
  studyAt?: number;
  code: string;
  start: Mode;
  tc: TimeControl;
  /** まだ来ていない相手は null */
  players: Record<Color, Profile | null>;
  /** 相手を自動で探した、登録した人どうしの対局。レーティングが動く */
  rated: boolean;
  turns: Turn[];
  clocks: Clocks;
  /** 両者がそろって時計が動いているか */
  running: boolean;
  /** 先手（いまは白の席）が最初のルールを選び終えるまでの残りミリ秒。選ぶ段階でなければ null */
  choose: number | null;
  /** 盤上以外の理由での終局。agreement（合意の引き分け）には負けた人がいない */
  ended: Ended | null;
  peer: Peer;
}

export type Ended = { reason: 'resign' | 'timeout'; loser: Color } | { reason: 'agreement'; loser: null };

export interface Peer {
  /** 相手の接続が切れているとき、相手の負けになるまでのミリ秒。つながっていれば null */
  away: number | null;
  /** 終局後、相手がもう一度指したがっているか */
  again: boolean;
  /** βだけ。先後を交替し、同じ種目から始める再戦。 */
  reverse?: boolean;
  /** 両者が希望したときだけ、開始と先後を対局前に割り付ける。 */
  assign?: boolean;
  requested?: 'choose' | 'reverse' | 'assign';
  /** 相手が引き分けを申し込んでいるか */
  draw: boolean;
  /** 自分の引き分けの申し込みが、相手の返事を待っているか */
  offered: boolean;
}

/** 引き分けを申し込んだあと、次に申し込めるまでの手数 */
export const DRAW_EVERY = 10;

/** お問い合わせの種類 */
export const CONTACT_KINDS = ['bug', 'name', 'delete', 'idea', 'other'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
export const CONTACT_MAX = 1000;
/** 通報の理由 */
export const REPORT_REASONS = ['name', 'stall', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
/** 対局中に送れる決まった言葉。自由に書ける会話は、見張りきれないので置かない */
export const PHRASES = [
  'よろしくお願いします',
  'ありがとうございました',
  'いい手ですね',
  '考え中です',
  'またお願いします',
] as const;

/** ランキングの1行 */
export interface RankRow {
  rank: number;
  name: string;
  face: string;
  rating: number;
  games: number;
}

/** 観戦できる対局 */
export interface LiveGame {
  edition?: Edition;
  code: string;
  players: Record<Color, Profile>;
  rated: boolean;
  tc: TimeControl;
  turns: number;
  mode: Mode;
}

/** 運営の画面で見るアカウント */
export interface AdminPlayer {
  id: number;
  name: string;
  kind: PlayerKind;
  rating: number | null;
  games: number;
  named: boolean;
  banned: boolean;
  /** 途中で抜けた回数（24時間で消える） */
  strikes: number;
  /** 最後に来た時刻 */
  seen: number;
}
export interface AdminData {
  stats: { players: number; members: number; games: number; today: number; online: number; playing: number };
  reports: { id: number; at: number; by: string; target: AdminPlayer; reason: ReportReason }[];
  inquiries: { id: number; at: number; from: string; kind: ContactKind; body: string; reply: string }[];
  errors: { at: number; message: string; where: string }[];
  /** 名前で探したアカウント */
  found: AdminPlayer[];
  /** 選んだアカウントの対局 */
  games: GameRecord[] | null;
}
export type AdminOp =
  | { op: 'overview' }
  | { op: 'find'; q: string }
  | { op: 'games'; id: number }
  | { op: 'rename'; id: number }
  | { op: 'ban'; id: number; on: boolean }
  | { op: 'done'; kind: 'report' | 'inquiry'; id: number };

/** 任意の振り返り。未回答は null、最後まで決まらなかった場合は settled=0。 */
export interface BetaReply {
  settled: number | null;
  prediction?: Color | 'draw';
  /** 最後のルールを迎えた時に劣勢と感じていたか。判断不能と無回答は null。 */
  behind: boolean | null;
  enjoyed: number | null;
  options: number | null;
  specialty: Mode | 'mixed' | 'new' | null;
  /** understood は気付いた手数。0 は直後、6 は6手以降、-1 は最後まで不明。 */
  changes: { ply: number; surprise: number | null; clear: number | null; understood?: number | null }[];
}

export type ClientMessage =
  /** つないだら最初に送る。アバターは、この端末で選んであるときだけ付ける */
  | { t: 'hello'; v: number; key: string; face?: string }
  | { t: 'profile'; face: string }
  /** 登録した人がアカウント名を決める */
  | { t: 'name'; name: string }
  /** Googleでログインする。credential は Google が出した ID トークン */
  | { t: 'google'; credential: string }
  /** 相手を自動で探す。time は TIME_CONTROLS の番号 */
  | { t: 'seek'; time: number; edition?: Edition }
  /** 合言葉の対局を作る */
  | { t: 'create'; time: number; edition?: Edition }
  | { t: 'join'; code: string; edition?: Edition }
  | { t: 'betaReply'; at: number; reply: BetaReply }
  | { t: 'shareAI'; id: number; study: AiStudy }
  | { t: 'betaAgain'; at: number; style: 'choose' | 'reverse' | 'assign' | 'cancel' }
  /** 先手が最初のルールを選ぶ */
  | { t: 'choose'; start: Mode }
  /** 待つのをやめる。または、終わった対局から離れる */
  | { t: 'leave' }
  | ({ t: 'turn'; n: number } & Turn)
  | { t: 'resign' }
  /** 終局後、同じ相手ともう一度指す */
  | { t: 'again' }
  /** 終わった対局の一覧。before より前のもの */
  | { t: 'games'; before?: number }
  /** 引き分けを申し込む。相手が申し込んでいれば受ける */
  | { t: 'draw' }
  /** 相手の引き分けの申し込みを断る */
  | { t: 'nodraw' }
  /** 決まった言葉を送る。PHRASES の番号 */
  | { t: 'say'; phrase: number }
  /** いまの（終わった）対局の相手を通報する */
  | { t: 'report'; reason: ReportReason }
  | { t: 'contact'; kind: ContactKind; body: string; reply: string }
  /** 自分のアカウントを消す */
  | { t: 'delete' }
  | { t: 'ranking' }
  /** 観戦できる対局の一覧 */
  | { t: 'live' }
  /** 対局を観戦する。やめるときは leave */
  | { t: 'watch'; code: string }
  | ({ t: 'admin' } & AdminOp)
  | { t: 'ping' };

export type ServerMessage =
  /** waiting は持ち時間ごとの、相手を待っている人の数 */
  /** google はログインに使う Google のクライアントID。ログインを用意していなければ null */
  | { t: 'welcome'; me: Account; game: { color: Color; snap: Snapshot } | null; waiting: number[]; betaWaiting?: number[]; google: string | null }
  /** 自分のアカウントが変わった */
  | { t: 'account'; me: Account }
  /** アカウント名の申し込みの結果。だめなら理由 */
  | { t: 'named'; error: string | null }
  /** この端末が、Googleで前に登録したアカウントに切り替わった。つなぎ直すと、そのアカウントで入る */
  | { t: 'switched' }
  | { t: 'waiting'; waiting: number[]; betaWaiting?: number[] }
  | { t: 'match'; color: Color; snap: Snapshot }
  /** n は何手目か（0始まり）。clocks は加算後の残り時間 */
  | ({ t: 'turn'; n: number; clocks: Clocks } & Turn)
  /** 対局が終わった。me は更新後の自分（観戦では null） */
  | { t: 'end'; ended: Snapshot['ended']; clocks: Clocks; me: Account | null; studyAt?: number }
  | { t: 'betaSaved'; at: number; ok: boolean }
  | { t: 'aiSaved'; id: number; ok: boolean }
  /** 相手が決まった言葉を送った */
  | { t: 'said'; color: Color; phrase: number }
  /** 途中で抜けた対局が続いたので、left ミリ秒のあいだ相手を探せない */
  | { t: 'penalty'; left: number }
  /** お問い合わせ・通報の受け付け。だめなら理由 */
  | { t: 'contacted'; error: string | null }
  /** アカウントを消した。サーバーが接続を閉じる */
  | { t: 'deleted' }
  /** me は自分の順位（ランキングに入っていなければ null） */
  | { t: 'ranking'; list: RankRow[]; me: number | null; season: number }
  | { t: 'live'; list: LiveGame[] }
  /** 観戦を始めた。この後、その対局の turn・peer・end が届く */
  | { t: 'watch'; snap: Snapshot }
  | ({ t: 'admin' } & AdminData)
  | ({ t: 'peer' } & Peer)
  /** 手が受け付けられなかった。snap で盤面を合わせ直す */
  | { t: 'reject'; message: string; snap: Snapshot }
  | { t: 'games'; list: GameRecord[]; more: boolean; tally: Tally }
  /** old: 画面が古い。replaced: 別の画面で開いた */
  /** auth: ログインできなかった。banned: 運営が止めたアカウント */
  | { t: 'error'; code: 'old' | 'replaced' | 'room' | 'bad' | 'auth' | 'banned'; message: string }
  | { t: 'pong' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isSquare = (v: unknown): v is number => isCount(v, 64);
const isCount = (v: unknown, below: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < below;
const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);

/** アカウントの鍵。これを知っている人が、そのアカウントの本人 */
export const isKey = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{32}$/.test(v);

function parseMove(v: unknown): Move | null {
  if (!isObj(v)) return null;
  if (v.type === 'pass') return { type: 'pass' };
  if (v.type === 'place') {
    const kind = KINDS.find((k) => k === v.kind);
    return isSquare(v.at) && kind ? { type: 'place', at: v.at, kind } : null;
  }
  if (v.type === 'move' && isSquare(v.from) && isSquare(v.to)) {
    if (v.promotion === undefined) return { type: 'move', from: v.from, to: v.to };
    const promotion = (['Q', 'R', 'B', 'N'] as const).find((k) => k === v.promotion);
    return promotion ? { type: 'move', from: v.from, to: v.to, promotion } : null;
  }
  return null;
}

/** 受信データを検査して型のついたメッセージにする。不正なら null */
function parseBetaReply(reply: unknown): BetaReply | null {
  if (!isObj(reply)) return null;
  const { settled, prediction, behind, enjoyed, options, specialty, changes } = reply;
  if (behind !== null && typeof behind !== 'boolean') return null;
  const rating = (x: unknown): x is number | null => x === null || (isCount(x, 6) && x > 0);
  if (settled !== null && !isCount(settled, 1e5)) return null;
  if (prediction !== undefined && (!settled || (prediction !== 'W' && prediction !== 'B' && prediction !== 'draw'))) return null;
  if (!rating(enjoyed) || !rating(options)) return null;
  if (specialty !== null && specialty !== 'new' && specialty !== 'mixed' && !isMode(specialty)) return null;
  if (!Array.isArray(changes) || changes.length > 2) return null;
  const turns: BetaReply['changes'] = [];
  for (const entry of changes) {
    if (!isObj(entry) || !isCount(entry.ply, 1e5) || entry.ply < 1 || !rating(entry.surprise) || !rating(entry.clear)) return null;
    if (turns.some((c) => c.ply === entry.ply)) return null;
    const u = entry.understood;
    if (u != null && u !== -1 && !isCount(u, 7)) return null;
    turns.push({ ply: entry.ply, surprise: entry.surprise, clear: entry.clear, ...(u != null && { understood: u }) });
  }
  if (settled === null && behind === null && enjoyed === null && options === null && specialty === null &&
    !turns.some((v) => v.surprise !== null || v.clear !== null || v.understood != null)) return null;
  return { settled, behind, enjoyed, options, specialty, changes: turns, ...(prediction && { prediction }) };
}

export function parseClientMessage(text: string): ClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  if (v.edition !== undefined && v.edition !== BETA_ID) return null;
  const version = v.edition === BETA_ID ? { edition: BETA_ID } as const : {};
  switch (v.t) {
    case 'hello': {
      if (!isCount(v.v, 1e6) || !isKey(v.key)) return null;
      return { t: 'hello', v: v.v, key: v.key, ...(isText(v.face, 40) && { face: v.face }) };
    }
    case 'profile':
      return isText(v.face, 40) ? { t: 'profile', face: v.face } : null;
    case 'name':
      return isText(v.name, 40) ? { t: 'name', name: v.name } : null;
    case 'google':
      return isText(v.credential, 4000) ? { t: 'google', credential: v.credential } : null;
    case 'seek':
    case 'create':
      return isCount(v.time, TIME_CONTROLS.length) ? { t: v.t, time: v.time, ...version } : null;
    case 'choose':
      return isMode(v.start) ? { t: 'choose', start: v.start } : null;
    case 'join':
      return isText(v.code, 12) ? { t: 'join', code: v.code.toUpperCase(), ...version } : null;
    case 'betaAgain':
      return isCount(v.at, Number.MAX_SAFE_INTEGER) &&
        (v.style === 'choose' || v.style === 'reverse' || v.style === 'assign' || v.style === 'cancel')
        ? { t: 'betaAgain', at: v.at, style: v.style } : null;
    case 'betaReply': {
      const reply = parseBetaReply(v.reply);
      return isCount(v.at, Number.MAX_SAFE_INTEGER) && reply ? { t: 'betaReply', at:v.at, reply } : null;
    }
    case 'shareAI': {
      if (!isCount(v.id, Number.MAX_SAFE_INTEGER) || !isObj(v.study)) return null;
      const { edition, start, me, model, sims, time, line, ending, tail, interrupted } = v.study;
      if (edition !== BETA_ID || !isMode(start) || (me !== 'W' && me !== 'B') ||
        (model !== 'A50' && model !== 'B40') || (sims !== 8 && sims !== 64 && sims !== 256) ||
        !isCount(time, TIME_CONTROLS.length) || typeof line !== 'string' || !unpackStudy(line) ||
        (ending !== 'board' && ending !== 'timeout' && ending !== 'resign') ||
        !isCount(tail, MAX_TICKS + 1) || (ending === 'board' && tail !== 0) ||
        typeof interrupted !== 'boolean') return null;
      const reply = parseBetaReply(v.study.reply);
      if (v.study.reply !== undefined && !reply) return null;
      return { t: 'shareAI', id:v.id, study:{ edition, start, me, model, sims, time, line, ending, tail,
        interrupted, ...(reply && { reply }) } };
    }
    case 'turn': {
      const move = parseMove(v.move);
      if (!move || !isCount(v.n, 1e5) || (v.change !== undefined && !isMode(v.change))) return null;
      return v.change === undefined ? { t: 'turn', n: v.n, move } : { t: 'turn', n: v.n, move, change: v.change as Mode };
    }
    case 'games':
      return typeof v.before === 'number' ? { t: 'games', before: v.before } : { t: 'games' };
    case 'say':
      return isCount(v.phrase, PHRASES.length) ? { t: 'say', phrase: v.phrase } : null;
    case 'report': {
      const reason = REPORT_REASONS.find((r) => r === v.reason);
      return reason ? { t: 'report', reason } : null;
    }
    case 'contact': {
      const kind = CONTACT_KINDS.find((k) => k === v.kind);
      return kind && isText(v.body, CONTACT_MAX) && isText(v.reply, 200)
        ? { t: 'contact', kind, body: v.body, reply: v.reply }
        : null;
    }
    case 'watch':
      return isText(v.code, 12) ? { t: 'watch', code: v.code.toUpperCase() } : null;
    case 'admin':
      return parseAdmin(v);
    case 'leave':
    case 'resign':
    case 'again':
    case 'draw':
    case 'nodraw':
    case 'delete':
    case 'ranking':
    case 'live':
    case 'ping':
      return { t: v.t };
    default:
      return null;
  }
}

function parseAdmin(v: Record<string, unknown>): ClientMessage | null {
  const id = Number.isInteger(v.id) && (v.id as number) > 0 ? (v.id as number) : null;
  switch (v.op) {
    case 'overview':
      return { t: 'admin', op: 'overview' };
    case 'find':
      return isText(v.q, 40) ? { t: 'admin', op: 'find', q: v.q } : null;
    case 'games':
    case 'rename':
      return id ? { t: 'admin', op: v.op, id } : null;
    case 'ban':
      return id && typeof v.on === 'boolean' ? { t: 'admin', op: 'ban', id, on: v.on } : null;
    case 'done':
      return id && (v.kind === 'report' || v.kind === 'inquiry') ? { t: 'admin', op: 'done', kind: v.kind, id } : null;
    default:
      return null;
  }
}
