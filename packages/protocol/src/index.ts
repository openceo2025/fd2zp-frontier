// オンライン対戦の通信形式。サーバーとブラウザの両方が使う。
// 1手 = 「着手 + 任意のルールチェンジ」を1メッセージで送る。両端が同じルールエンジンで再生するので盤面は送らない。

import type { Color, GameResult, Mode, Move } from '@three-rules/engine';
import { KINDS, MODES } from '@three-rules/engine';

export * from './name';
export * from './tier';

/** 通信形式かルールを変えたら増やす。古い画面を開いている人には、読み込み直してもらう */
export const PROTOCOL_VERSION = 5;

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
  /** 盤上以外の理由での終局 */
  ended: { reason: 'resign' | 'timeout'; loser: Color } | null;
  peer: Peer;
}

export interface Peer {
  /** 相手の接続が切れているとき、相手の負けになるまでのミリ秒。つながっていれば null */
  away: number | null;
  /** 終局後、相手がもう一度指したがっているか */
  again: boolean;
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
  | { t: 'seek'; time: number }
  /** 合言葉の対局を作る */
  | { t: 'create'; time: number }
  | { t: 'join'; code: string }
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
  | { t: 'ping' };

export type ServerMessage =
  /** waiting は持ち時間ごとの、相手を待っている人の数 */
  /** google はログインに使う Google のクライアントID。ログインを用意していなければ null */
  | { t: 'welcome'; me: Account; game: { color: Color; snap: Snapshot } | null; waiting: number[]; google: string | null }
  /** 自分のアカウントが変わった */
  | { t: 'account'; me: Account }
  /** アカウント名の申し込みの結果。だめなら理由 */
  | { t: 'named'; error: string | null }
  /** この端末が、Googleで前に登録したアカウントに切り替わった。つなぎ直すと、そのアカウントで入る */
  | { t: 'switched' }
  | { t: 'waiting'; waiting: number[] }
  | { t: 'match'; color: Color; snap: Snapshot }
  /** n は何手目か（0始まり）。clocks は加算後の残り時間 */
  | ({ t: 'turn'; n: number; clocks: Clocks } & Turn)
  /** 対局が終わった。me は更新後の自分 */
  | { t: 'end'; ended: Snapshot['ended']; clocks: Clocks; me: Account }
  | ({ t: 'peer' } & Peer)
  /** 手が受け付けられなかった。snap で盤面を合わせ直す */
  | { t: 'reject'; message: string; snap: Snapshot }
  | { t: 'games'; list: GameRecord[]; more: boolean; tally: Tally }
  /** old: 画面が古い。replaced: 別の画面で開いた */
  /** auth: ログインできなかった */
  | { t: 'error'; code: 'old' | 'replaced' | 'room' | 'bad' | 'auth'; message: string }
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
export function parseClientMessage(text: string): ClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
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
      return isCount(v.time, TIME_CONTROLS.length) ? { t: v.t, time: v.time } : null;
    case 'choose':
      return isMode(v.start) ? { t: 'choose', start: v.start } : null;
    case 'join':
      return isText(v.code, 12) ? { t: 'join', code: v.code.toUpperCase() } : null;
    case 'turn': {
      const move = parseMove(v.move);
      if (!move || !isCount(v.n, 1e5) || (v.change !== undefined && !isMode(v.change))) return null;
      return v.change === undefined ? { t: 'turn', n: v.n, move } : { t: 'turn', n: v.n, move, change: v.change as Mode };
    }
    case 'games':
      return typeof v.before === 'number' ? { t: 'games', before: v.before } : { t: 'games' };
    case 'leave':
    case 'resign':
    case 'again':
    case 'ping':
      return { t: v.t };
    default:
      return null;
  }
}
