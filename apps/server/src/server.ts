// 対局サーバー。盤面・時計・合法手の判定はすべてここが正とする。

import { randomBytes, randomInt } from 'node:crypto';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { Color, Edition, Mode } from '@three-rules/engine';
import { BETA_ID, isMatchEdition, MODES, opposite } from '@three-rules/engine';
import type {
  AdminOp,
  ClientMessage,
  Clocks,
  LiveGame,
  Peer,
  Profile,
  ServerMessage,
  Snapshot,
  TimeControl,
  Turn,
} from '@three-rules/protocol';
import { DRAW_EVERY, PLACEMENT_GAMES, PROTOCOL_VERSION, TIME_CONTROLS, isKey, parseClientMessage } from '@three-rules/protocol';
import { type WebSocket, WebSocketServer } from 'ws';
import { type KeySource, googleVerifier } from './google';
import { type BetaTiming, Room } from './room';
import { PAIR_RATED_PER_DAY, Store } from './store';

export interface Options {
  /** 保存先のファイル。なければ、終了すると消える */
  db?: string;
  maxConnections?: number;
  maxConnectionsPerIp?: number;
  /** 接続が切れてから負けになるまでの長さ。持ち時間に対する割合 */
  awayRatio?: number;
  /** 先手が最初のルールを選べる長さ（ミリ秒）。コイントスを見る時間を含む */
  chooseMs?: number;
  /** 先に来ていた人を先手にするか。なければ抽選 */
  toss?: () => boolean;
  /** 試験用。通常運用は対局者に選ばせず、先後と独立に全3種から割り付ける。 */
  assignedStart?: () => Mode;
  /** Googleでのログインに使うクライアントID。なければログインできない */
  googleClientId?: string;
  /** Googleの公開鍵の読み方（試験用） */
  googleKeys?: KeySource;
  /** 運営の画面を開ける Google アカウント（ID トークンの sub） */
  admins?: string[];
  /** 登録した人とゲストを組むまでに待つ長さ（ミリ秒） */
  crossMs?: number;
  /** 現在時刻（ミリ秒、試験用）。レーティングの休みや待たせる長さに使う */
  clock?: () => number;
  /** 相手探しで、レーティングに関係なく組むまでに待つ長さ（ミリ秒） */
  wideMs?: number;
}

interface Conn {
  ws: WebSocket;
  /** アカウントの番号。名乗る前は0 */
  player: number;
  /** 名乗ったときの鍵 */
  key: string;
  /** つないできた所。同じ所どうしの対局は、レーティングを動かさない */
  ip: string;
  rtts: number[];
  /** 応答のない ping の回数。携帯回線の瞬断では切らない */
  missed: number;
  budget: number;
  lastStudy?: number;
  /** 観戦している対局 */
  watching: Table | null;
  /** 運営の画面で、最後に探した名前 */
  adminQ: string;
}
interface Seat {
  /** 終わった対局から離れたら0 */
  player: number;
  profile: Profile;
  conn: Conn | null;
  /** 接続が切れたまま、この時刻になると負け */
  awayUntil: number;
  again: boolean | 'reverse' | 'assign';
  /** 引き分けを申し込んでいるか */
  draw: boolean;
  /** 最後に引き分けを申し込んだときの手数 */
  drawAt: number;
  /** 最後に決まった言葉を送った時刻 */
  saidAt: number;
}
interface Table {
  studyAt?: number;
  code: string;
  room: Room;
  rated: boolean;
  /** 相手を自動で探して組んだ対局。観戦でき、途中で抜けると数える */
  seek: boolean;
  seats: Record<Color, Seat | null>;
  /** 先手が最初のルールを選ぶ期限。選ぶ段階でなければ null。この間の席は、仮に先手を白とする */
  chooseBy: number | null;
  timer?: NodeJS.Timeout;
  idleSince: number;
  /** 接続が切れたまま戻らずに負けた人 */
  abandoned: Color | null;
  watchers: Set<Conn>;
}
/** サーバーを更新するあいだ預けておく対局 */
interface SavedTable {
  edition?: Edition;
  timing?: BetaTiming;
  /** 保存したときの版。ルールが変わった対局は続けない */
  v: number;
  code: string;
  start: Mode;
  tc: TimeControl;
  turns: Turn[];
  clocks: Clocks;
  running: boolean;
  rated: boolean;
  seek?: boolean;
  players: Record<Color, number | null>;
}
interface Seek {
  edition?: Edition;
  time: number;
  /** 探し始めた時刻 */
  since: number;
  /** 登録した人のレーティング。ゲストは null */
  rating: number | null;
  /** 認定戦の途中か。レーティングがまだ定まらないので、離れた人とも組む */
  placing: boolean;
}

const COLORS = ['W', 'B'] as const;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PING_MS = 3_000;
const MESSAGES_PER_PING = 60;
/** 誰もつないでいない対局を片付けるまでの長さ */
const IDLE_TTL = 30 * 60_000;
/** 相手探しで組むレーティングの差。初めは近い人とだけ組み、待つほど広げ、WIDE_MS 待てば誰とでも組む */
const WINDOW_START = 100;
const WINDOW_PER_SEC = 25;
const WIDE_MS = 60_000;
/** 認定戦の途中の人と組むときに足す差 */
const PLACEMENT_SLACK = 300;
/** この手数より前の投了は、途中で抜けたものとして数える */
const QUICK_RESIGN = 6;
/** 決まった言葉を続けて送れる間隔 */
const SAY_MS = 3_000;
/** 観戦の一覧に出す数 */
const LIVE_SIZE = 30;
/** 画面のエラーを受け取る数（1か所から1時間に） */
const ERRORS_PER_HOUR = 30;

/** 相手探しで組むレーティングの差の上限 */
export const windowOf = (waited: number, wide = WIDE_MS): number =>
  waited >= wide ? Infinity : WINDOW_START + (WINDOW_PER_SEC * waited) / 1000;

export function createGameServer(opts: Options = {}): { http: Server; close: () => void } {
  const maxConnections = opts.maxConnections ?? 3_000;
  const perIp = opts.maxConnectionsPerIp ?? 50;
  const crossMs = opts.crossMs ?? 15_000;
  const store = new Store(opts.db, { admins: opts.admins, now: opts.clock });
  const conns = new Set<Conn>();
  const byIp = new Map<string, number>();
  /** アカウントの番号から、いまの接続と、いる対局を引く */
  const online = new Map<number, Conn>();
  const seated = new Map<number, Table>();
  const tables = new Map<string, Table>();
  /** 相手を探している人。待っている順 */
  const seeks = new Map<Conn, Seek>();
  /** 最後に対局した相手。終わったあとの通報に使う */
  const lastRival = new Map<number, number>();
  /** 画面のエラーを送ってきた所ごとの数。1時間ごとに数え直す */
  const errorsFrom = new Map<string, number>();
  /** 持ち時間ごとの、相手を待っている人の数 */
  let waiting = TIME_CONTROLS.map(() => 0);
  let betaWaiting = TIME_CONTROLS.map(() => 0);
  const now = () => performance.now();
  const google = opts.googleClientId ? googleVerifier(opts.googleClientId, opts.googleKeys) : null;
  /** 先に来ていた人の席 */
  const toss = (): Color => ((opts.toss ?? (() => randomInt(2) === 1))() ? 'W' : 'B');
  const awayUntil = (t: Table) => now() + t.room.tc.base * (opts.awayRatio ?? 1 / 5);

  const send = (c: Conn | null | undefined, m: ServerMessage) => {
    if (c && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m));
  };
  /** 対局している2人と、観戦している人に送る */
  const broadcast = (t: Table, m: ServerMessage) => {
    for (const color of COLORS) send(t.seats[color]?.conn, m);
    for (const w of t.watchers) send(w, m);
  };
  const lagOf = (c: Conn | null | undefined) => (c && c.rtts.length ? Math.min(...c.rtts) : 0);

  // ------------------------------------------------ 対局の席
  const colorOf = (t: Table, player: number): Color => (t.seats.W?.player === player ? 'W' : 'B');

  function peerOf(t: Table, color: Color): Peer {
    const rival = t.seats[opposite(color)];
    const own = t.seats[color]?.again;
    return {
      away: rival?.conn ? null : Math.max(0, (rival?.awayUntil ?? 0) - now()),
      again: rival?.again === true,
      ...(rival?.again === 'reverse' && { reverse: true }),
      ...(rival?.again === 'assign' && { assign: true }),
      ...(t.studyAt && own && { requested: own === true ? 'choose' as const : own }),
      draw: rival?.draw ?? false,
      offered: t.seats[color]?.draw ?? false,
    };
  }
  const tellPeer = (t: Table, color: Color) => send(t.seats[color]?.conn, { t: 'peer', ...peerOf(t, color) });

  function snapshot(t: Table, color: Color): Snapshot {
    const { start, tc, turns, running, ended } = t.room;
    const players = { W: t.seats.W?.profile ?? null, B: t.seats.B?.profile ?? null };
    const choose = t.chooseBy === null ? null : Math.max(0, t.chooseBy - now());
    const clocks = t.room.clocksAt(now());
    return { code: t.code, edition: t.room.state.edition, start, tc, turns, running, choose, ended, players,
      rated: t.rated, clocks, peer: peerOf(t, color), ...(t.studyAt && { studyAt: t.studyAt }) };
  }

  function newTable(room: Room, rated: boolean, seek: boolean, code = ''): Table {
    while (!code || tables.has(code)) code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    const t: Table = {
      code,
      room,
      rated,
      seek,
      seats: { W: null, B: null },
      chooseBy: null,
      idleSince: now(),
      abandoned: null,
      watchers: new Set(),
    };
    tables.set(code, t);
    return t;
  }

  function sit(t: Table, color: Color, player: number) {
    const conn = online.get(player) ?? null;
    t.seats[color] = {
      player,
      profile: store.profile(player),
      conn,
      awayUntil: awayUntil(t),
      again: false,
      draw: false,
      drawAt: -DRAW_EVERY,
      saidAt: 0,
    };
    seated.set(player, t);
  }

  function unwatch(c: Conn) {
    c.watching?.watchers.delete(c);
    c.watching = null;
  }

  /** 待つのをやめ、終わった対局から離れる。対局中なら離れられない */
  function stand(c: Conn): boolean {
    seeks.delete(c);
    unwatch(c);
    const t = seated.get(c.player);
    if (!t) return true;
    if (t.room.running || t.chooseBy !== null) return false;
    const color = colorOf(t, c.player);
    // 終わった対局には、あとから戻った相手に見せる名前を残す
    if (t.room.over) Object.assign(t.seats[color]!, { player: 0, conn: null, awayUntil: 0, again: false });
    else t.seats[color] = null;
    seated.delete(c.player);
    if (t.seats[opposite(color)]?.player) tellPeer(t, opposite(color));
    else tables.delete(t.code);
    return true;
  }

  // ------------------------------------------------ 相手探し

  /** 2人を組めるか。レーティングが近い人から組み、待つほど広げる。登録した人とゲストは、しばらく待ってから組む */
  function fits(a: [Conn, Seek], b: [Conn, Seek], at: number): boolean {
    const [ca, sa] = a;
    const [cb, sb] = b;
    if (sa.edition !== sb.edition) return false;
    if (sa.time !== sb.time || ca.missed >= 2 || cb.missed >= 2 || ca.player === cb.player) return false;
    const longest = at - Math.min(sa.since, sb.since);
    if (sa.rating === null && sb.rating === null) return true;
    if (sa.rating === null || sb.rating === null) return longest >= crossMs;
    const slack = sa.placing || sb.placing ? PLACEMENT_SLACK : 0;
    return Math.abs(sa.rating - sb.rating) <= windowOf(longest, opts.wideMs) + slack;
  }

  /** 組める2人を、待っている順に組む */
  function matchmake() {
    const at = now();
    const list = [...seeks];
    const used = new Set<Conn>();
    for (const [i, a] of list.entries()) {
      if (used.has(a[0])) continue;
      const b = list.slice(i + 1).find((x) => !used.has(x[0]) && fits(a, x, at));
      if (!b) continue;
      used.add(a[0]).add(b[0]);
      pair(a[0], b[0], a[1].time);
    }
  }

  /** 先に待っていた first と、あとから来た second で対局を始める */
  function pair(first: Conn, second: Conn, time: number) {
    const edition = seeks.get(first)?.edition;
    seeks.delete(first);
    seeks.delete(second);
    // 同じ所からの対局と、同じ2人の続けての対局では、レーティングを動かさない（自分どうしで上げられないように）
    const rated = !edition &&
      store.members(first.player, second.player) &&
      first.ip !== second.ip &&
      store.pairRated(first.player, second.player) < PAIR_RATED_PER_DAY;
    const table = newTable(new Room('chess', TIME_CONTROLS[time]!.tc, [], undefined, edition), rated, true);
    const seat = toss();
    sit(table, seat, first.player);
    sit(table, opposite(seat), second.player);
    begin(table);
  }

  // ------------------------------------------------ 対局の進行
  function announce(t: Table) {
    for (const color of COLORS) send(t.seats[color]?.conn, { t: 'match', color, snap: snapshot(t, color) });
    judge(t);
  }

  /** 2人ともつながっていたら、先手に最初のルールを選んでもらう */
  function begin(t: Table) {
    if (t.chooseBy === null && COLORS.every((color) => t.seats[color]?.conn)) t.chooseBy = now() + (opts.chooseMs ?? 25_000);
    announce(t);
  }

  /** 最初のルールが決まった。先手の色はルールで決まるので、席を合わせて始める */
  function choose(t: Table, start: Mode, automatic = false) {
    t.chooseBy = null;
    t.room = new Room(start, t.room.tc, [], undefined, t.room.state.edition);
    const { W, B } = t.seats;
    if (t.room.state.first === 'B') t.seats = { W: B, B: W };
    t.room.begin(now(), automatic);
    announce(t);
  }

  /** 時間切れの人か、接続が切れたまま戻らない人がいれば負けにする。いなければ、次に確かめる時刻を決める */
  function judge(t: Table) {
    clearTimeout(t.timer);
    const { room, seats } = t;
    if (t.chooseBy !== null) {
      t.timer = setTimeout(() => choose(t, MODES[randomInt(MODES.length)]!, true), t.chooseBy - now());
      return;
    }
    if (!room.running) return;
    const { turn } = room.state;
    const clock = room.remaining(now(), lagOf(seats[turn]!.conn)) + room.tc.byo;
    // 負けになるまでの長さと、負ける人。接続が切れたままの人は「抜けた」
    const limits: [number, Color, boolean][] = [[clock, turn, false]];
    for (const color of COLORS) if (!seats[color]!.conn) limits.push([seats[color]!.awayUntil - now(), color, true]);
    const [left, loser, away] = limits.sort((a, b) => a[0] - b[0])[0]!;
    if (left > 0) {
      t.timer = setTimeout(() => judge(t), left + 5);
      return;
    }
    room.timeout(loser);
    if (away) t.abandoned = loser;
    finish(t);
  }

  function finish(t: Table) {
    clearTimeout(t.timer);
    t.idleSince = now();
    const { room, seats } = t;
    const { W, B } = seats as Record<Color, Seat>;
    for (const seat of [W, B]) seat.draw = false;
    // どちらかが一度も指さずに終わった対局は、残さない
    if (room.turns.length >= 2) {
      const players = { W: W.profile, B: B.profile };
      const game = { edition: room.state.edition, modes: room.state.modes, turns: room.turns, players, result: room.state.result! };
      const timing = room.timing(t.idleSince);
      const at = store.finish({ W: W.player, B: B.player }, game, t.rated,
        timing && { ...timing, tc: room.tc, seek: t.seek, abandoned: !!t.abandoned });
      if (timing) t.studyAt = at;
    } else if (room.state.edition) {
      store.shortBeta(room.state.edition, room.start, t.abandoned ? 'abandoned' : room.state.result!.reason);
    }
    // 相手探しの対局で、接続を切ったまま戻らない人と、すぐに投了した人を数える
    const quitter =
      t.abandoned ?? (room.ended?.reason === 'resign' && room.turns.length < QUICK_RESIGN ? room.ended.loser : null);
    if (t.seek && quitter && seats[quitter]!.player) store.strike(seats[quitter]!.player);
    lastRival.set(W.player, B.player).set(B.player, W.player);
    for (const { conn, player } of [W, B]) {
      send(conn, { t: 'end', ended: room.ended, clocks: { ...room.clocks }, me: store.account(player), studyAt: t.studyAt });
    }
    for (const w of t.watchers) send(w, { t: 'end', ended: room.ended, clocks: { ...room.clocks }, me: null });
  }

  // ------------------------------------------------ 受信
  function hello(c: Conn, m: Extract<ClientMessage, { t: 'hello' }>) {
    if (m.v !== PROTOCOL_VERSION) return send(c, { t: 'error', code: 'old', message: 'ゲームが新しくなりました' });
    const player = store.login(m.key);
    if (store.banned(player)) {
      send(c, {
        t: 'error',
        code: 'banned',
        message: 'このアカウントは、利用規約に反したため止めています。設定のお問い合わせからご連絡ください',
      });
      c.ws.close();
      return;
    }
    if (m.face !== undefined) store.setFace(player, m.face);
    c.key = m.key;

    const old = online.get(player);
    online.set(player, c);
    c.player = player;
    if (old) {
      seeks.delete(old);
      unwatch(old);
      old.player = 0;
      send(old, { t: 'error', code: 'replaced', message: '別の画面でゲームを開きました' });
      old.ws.close();
    }
    const t = seated.get(player);
    const color = t && colorOf(t, player);
    if (t && color) t.seats[color]!.conn = c;
    send(c, {
      t: 'welcome',
      me: store.account(player),
      game: t && color ? { color, snap: snapshot(t, color) } : null,
      waiting,
      betaWaiting,
      google: opts.googleClientId ?? null,
    });
    if (!t || !color) return;
    if (t.room.running || t.room.over) {
      tellPeer(t, opposite(color));
      judge(t);
    } else begin(t);
  }

  function liveGames(): LiveGame[] {
    return [...tables.values()]
      .filter((t) => t.seek && t.room.running && t.seats.W && t.seats.B)
      .map((t) => ({
        code: t.code,
        edition: t.room.state.edition,
        players: { W: t.seats.W!.profile, B: t.seats.B!.profile },
        rated: t.rated,
        tc: t.room.tc,
        turns: t.room.turns.length,
        mode: t.room.state.mode,
      }))
      .sort(
        (a, b) =>
          Number(b.rated) - Number(a.rated) ||
          (b.players.W.rating ?? 0) + (b.players.B.rating ?? 0) - (a.players.W.rating ?? 0) - (a.players.B.rating ?? 0),
      )
      .slice(0, LIVE_SIZE);
  }

  function admin(c: Conn, m: AdminOp) {
    if (!store.account(c.player).admin) return;
    let games = null;
    switch (m.op) {
      case 'find':
        c.adminQ = m.q;
        break;
      case 'games':
        games = store.exists(m.id) ? store.games(m.id).list : [];
        break;
      case 'rename':
        if (!store.exists(m.id)) break;
        store.resetName(m.id);
        send(online.get(m.id), { t: 'account', me: store.account(m.id) });
        break;
      case 'ban': {
        if (!store.exists(m.id)) break;
        store.setBanned(m.id, m.on);
        const target = online.get(m.id);
        if (m.on && target && !seated.get(m.id)?.room.running) {
          send(target, {
            t: 'error',
            code: 'banned',
            message: 'このアカウントは、利用規約に反したため止めています。設定のお問い合わせからご連絡ください',
          });
          target.ws.close();
        }
        break;
      }
      case 'done':
        store.done(m.kind, m.id);
        break;
    }
    const playing = [...tables.values()].filter((t) => t.room.running).length;
    send(c, { t: 'admin', ...store.adminData({ online: online.size, playing }, c.adminQ, games) });
  }

  function handle(c: Conn, m: ClientMessage) {
    if (m.t === 'ping') return send(c, { t: 'pong' });
    // 名乗るのは最初に1度だけ。名乗るまでは、ほかのことはできない
    if ((m.t === 'hello') !== !c.player) return send(c, { t: 'error', code: 'bad', message: '通信の順番が正しくありません' });
    const t = seated.get(c.player);
    const color = t && colorOf(t, c.player);
    switch (m.t) {
      case 'hello':
        return hello(c, m);
      case 'shareAI': {
        const accept = !t && (c.lastStudy === undefined || now()-c.lastStudy >= 3000);
        if (accept) c.lastStudy = now();
        const ok = accept && store.saveAiStudy(c.player,m.id,m.study);
        return send(c, { t:'aiSaved', id:m.id, ok });
      }
      case 'betaReply': {
        const ok = !!t && !!color && t.room.over && t.studyAt === m.at && store.saveBetaReply(c.player, m.at, color, m.reply);
        return send(c, { t: 'betaSaved', at: m.at, ok });
      }
      case 'profile':
        return store.setFace(c.player, m.face);
      case 'name': {
        const error = store.setName(c.player, m.name);
        send(c, { t: 'named', error });
        if (!error) send(c, { t: 'account', me: store.account(c.player) });
        return;
      }
      case 'google':
        return void signIn(c, m.credential);
      case 'games':
        return send(c, { t: 'games', ...store.games(c.player, m.before) });
      case 'ranking':
        return send(c, { t: 'ranking', ...store.ranking(c.player) });
      case 'live':
        return send(c, { t: 'live', list: liveGames() });
      case 'contact':
        return send(c, { t: 'contacted', error: store.contact(c.player, m.kind, m.body, m.reply) });
      case 'admin':
        return admin(c, m);
      case 'report': {
        const rival = t && color ? t.seats[opposite(color)]?.player : lastRival.get(c.player);
        const target = rival || lastRival.get(c.player);
        return send(c, {
          t: 'contacted',
          error: target && store.exists(target) ? store.report(c.player, target, m.reason) : '通報できる相手がいません',
        });
      }
      case 'delete': {
        if (!stand(c)) return send(c, { t: 'error', code: 'room', message: '対局が終わってから消してください' });
        store.deleteAccount(c.player);
        online.delete(c.player);
        lastRival.delete(c.player);
        c.player = 0;
        send(c, { t: 'deleted' });
        c.ws.close();
        return;
      }
      case 'leave':
        stand(c);
        return;
      case 'watch': {
        const table = tables.get(m.code);
        if (!table?.seek || !table.room.running) return send(c, { t: 'error', code: 'room', message: 'その対局は終わりました' });
        if (!stand(c)) return;
        c.watching = table;
        table.watchers.add(c);
        return send(c, { t: 'watch', snap: snapshot(table, 'W') });
      }
      case 'seek': {
        if (!stand(c)) return;
        const left = store.waitLeft(c.player);
        if (left > 0) return send(c, { t: 'penalty', left });
        const { games } = store.profile(c.player);
        seeks.set(c, { time: m.time, edition: m.edition, since: now(), rating: store.rating(c.player), placing: games < PLACEMENT_GAMES });
        return matchmake();
      }
      case 'create': {
        if (!stand(c)) return;
        const table = newTable(new Room('chess', TIME_CONTROLS[m.time]!.tc, [], undefined, m.edition), false, false);
        sit(table, toss(), c.player);
        return begin(table);
      }
      case 'join': {
        const table = tables.get(m.code);
        if (table && table === t) return;
        if (table && !table.seek && table.room.state.edition !== m.edition)
          return send(c, { t: 'error', code: 'room', message: '友だちと同じルールの版を選んでください' });
        const seat = table && !table.seek && COLORS.find((x) => !table.seats[x]);
        if (!seat || table.room.over) {
          const message = table ? 'その対局はもう2人そろっています' : 'その合言葉の対局は見つかりません';
          return send(c, { t: 'error', code: 'room', message });
        }
        if (!stand(c)) return;
        sit(table, seat, c.player);
        return begin(table);
      }
    }
    if (!t || !color) return;
    const me = t.seats[color]!;
    const rival = t.seats[opposite(color)];
    switch (m.t) {
      case 'turn': {
        const turn: Turn = m.change === undefined ? { move: m.move } : { move: m.move, change: m.change };
        const r = t.room.play(color, m.n, turn, now(), lagOf(c));
        if (!r.ok && r.reason === 'illegal') return send(c, { t: 'reject', message: r.message, snap: snapshot(t, color) });
        if (r.ok) {
          broadcast(t, { t: 'turn', n: m.n, ...turn, clocks: r.clocks });
          // 引き分けの申し込みは、相手が指したら取り下げたものとする
          if (rival?.draw) {
            rival.draw = false;
            for (const x of COLORS) tellPeer(t, x);
          }
        }
        return t.room.over ? finish(t) : judge(t);
      }
      case 'choose':
        if (t.chooseBy !== null && color === 'W') choose(t, m.start);
        return;
      case 'resign':
        if (t.room.resign(color, now())) finish(t);
        return;
      case 'draw': {
        if (!t.room.running || !rival) return;
        if (rival.draw) {
          if (t.room.draw(now())) finish(t);
          return;
        }
        if (me.draw || t.room.turns.length < me.drawAt + DRAW_EVERY) return;
        me.draw = true;
        me.drawAt = t.room.turns.length;
        for (const x of COLORS) tellPeer(t, x);
        return;
      }
      case 'nodraw':
        if (!rival?.draw) return;
        rival.draw = false;
        for (const x of COLORS) tellPeer(t, x);
        return;
      case 'say': {
        if (now() - me.saidAt < SAY_MS) return;
        me.saidAt = now();
        return broadcast(t, { t: 'said', color, phrase: m.phrase });
      }
      case 'betaAgain':
      case 'again': {
        if (!t.room.over || !rival?.player) return;
        if (m.t === 'betaAgain' && (!t.room.state.edition || t.rated || m.at !== t.studyAt)) return;
        const style = m.t === 'again' ? 'choose' : m.style;
        me.again = style === 'reverse' || style === 'assign' ? style : style === 'choose';
        if (!me.again || me.again !== rival.again) {
          if (t.studyAt) tellPeer(t, color);
          return tellPeer(t, opposite(color));
        }
        const previous = t.room;
        const reverse = style === 'reverse';
        const assign = style === 'assign';
        if (reverse || assign) {
          if (!rival.conn || !t.studyAt || !previous.state.edition || t.rated) return;
          const start = reverse ? previous.start : opts.assignedStart?.() ?? MODES[randomInt(MODES.length)]!;
          t.room = new Room(start, previous.tc, [], undefined, previous.state.edition,
            { movesMs: [], elapsedMs: 0, autoStart: false, ...(reverse ? {reverseOf:t.studyAt} : {assigned:true}) });
          if (assign) store.assignBeta(previous.state.edition,start);
        } else {
          t.room = new Room('chess', previous.tc, [], undefined, previous.state.edition);
        }
        delete t.studyAt;
        t.abandoned = null;
        for (const w of t.watchers) w.watching = null;
        t.watchers.clear();
        // 交替なら再戦を受けた人の元の席へ相手を移す。抽選では開始種目と独立に色を割り付ける。
        const seat = reverse ? color : toss();
        sit(t, seat, rival.player);
        sit(t, opposite(seat), c.player);
        if (reverse || assign) {
          t.room.begin(now());
          return announce(t);
        }
        return begin(t);
      }
    }
  }

  async function signIn(c: Conn, credential: string) {
    const fail = (message: string) => send(c, { t: 'error', code: 'auth', message });
    if (!google) return fail('ログインはまだ準備中です');
    const player = c.player;
    const sub = await google(credential);
    // 確かめているあいだに、切れたり対局が始まったりしたら、何もしない
    if (c.player !== player || c.ws.readyState !== c.ws.OPEN) return;
    if (!sub) return fail('Googleでログインできませんでした。もう一度お試しください');
    if (seated.get(player)?.room.running || seated.get(player)?.chooseBy) return fail('対局が終わってからログインしてください');
    const linked = store.linkGoogle(player, c.key, sub);
    if (linked !== 'switched') return send(c, { t: 'account', me: store.account(player) });
    // 鍵の持ち主が変わったので、つなぎ直してもらう
    stand(c);
    send(c, { t: 'switched' });
    c.ws.close();
  }

  // ------------------------------------------------ 接続
  /** 本文を上限まで読む。超えたら切る */
  function readBody(req: IncomingMessage, max: number, done: (body: string) => void) {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (part: string) => {
      body += part;
      if (body.length > max) req.destroy();
    });
    req.on('end', () => done(body));
  }

  /**
   * アカウントの鍵を、ブラウザの保存領域とCookieの両方に持たせる。
   * 保存領域は消されることがある（Safariは7日使わないと消す）ので、残っているほうを返す。
   */
  function shareKey(req: IncomingMessage, res: ServerResponse) {
    readBody(req, 64, (body) => {
      const cookie = /(?:^|; )key=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      // ログアウトしたときは、新しいゲストの鍵を渡す
      const key = (body === 'new' ? undefined : [body, cookie].find(isKey)) ?? randomBytes(24).toString('base64url');
      res.setHeader('set-cookie', `key=${key}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict`);
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(key);
    });
  }

  /** 画面で起きたエラーを受け取る。運営の画面で見る */
  function clientError(req: IncomingMessage, res: ServerResponse, ip: string) {
    readBody(req, 4096, (body) => {
      res.writeHead(204).end();
      const n = (errorsFrom.get(ip) ?? 0) + 1;
      errorsFrom.set(ip, n);
      if (n > ERRORS_PER_HOUR) return;
      try {
        const v = JSON.parse(body) as { message?: unknown; where?: unknown };
        if (typeof v.message === 'string') store.clientError(v.message, typeof v.where === 'string' ? v.where : '');
      } catch {
        // 読めないものは捨てる
      }
    });
  }

  const ipOf = (req: IncomingMessage) => (req.headers['x-real-ip'] as string | undefined) ?? req.socket.remoteAddress ?? '';

  const http = createServer((req, res) => {
    if (req.url === '/key' && req.method === 'POST') return shareKey(req, res);
    if (req.url === '/api/error' && req.method === 'POST') return clientError(req, res, ipOf(req));
    if (req.url !== '/health') return res.writeHead(404).end();
    const playing = [...tables.values()].filter((t) => t.room.running).length;
    // サーバー内（nginxを通らない）からの確認にだけ、使用量も返す
    const usage = req.headers['x-real-ip'] === undefined ? { cpu: process.cpuUsage(), rss: process.memoryUsage().rss } : {};
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, connections: conns.size, playing, seeking: seeks.size,
      protocol: PROTOCOL_VERSION, trial: BETA_ID, ...usage }));
  });
  // 1手は数百バイトなので圧縮しない（圧縮は遅延とメモリを増やすだけ）
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

  http.on('upgrade', (req, socket, head) => {
    // 127.0.0.1 で待ち受け、nginx が x-real-ip を付ける前提
    const ip = ipOf(req);
    if (req.url !== '/ws' || conns.size >= maxConnections || (byIp.get(ip) ?? 0) >= perIp) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Conn = { ws, player: 0, key: '', ip, rtts: [], missed: 0, budget: MESSAGES_PER_PING, watching: null, adminQ: '' };
      conns.add(c);
      byIp.set(ip, (byIp.get(ip) ?? 0) + 1);
      ws.on('message', (data, binary) => {
        if (binary || --c.budget < 0) return ws.close(1008);
        const m = parseClientMessage(data.toString());
        if (!m) return send(c, { t: 'error', code: 'bad', message: '通信の内容が正しくありません' });
        try {
          handle(c, m);
        } catch (e) {
          // ほかの対局を止めないよう、この接続だけを切る
          console.error(m.t, e);
          ws.close(1011);
        }
      });
      ws.on('pong', (data) => {
        c.missed = 0;
        const rtt = now() - Number(data.toString());
        if (rtt >= 0 && rtt < 10_000) c.rtts = [...c.rtts.slice(-4), rtt];
      });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        conns.delete(c);
        unwatch(c);
        seeks.delete(c);
        const n = (byIp.get(ip) ?? 1) - 1;
        if (n > 0) byIp.set(ip, n);
        else byIp.delete(ip);
        if (online.get(c.player) !== c) return;
        online.delete(c.player);
        const t = seated.get(c.player);
        if (!t || t.room.over) return stand(c);
        const color = colorOf(t, c.player);
        Object.assign(t.seats[color]!, { conn: null, awayUntil: awayUntil(t) });
        t.idleSince = now();
        tellPeer(t, opposite(color));
        judge(t);
      });
      ws.ping(String(now()));
    });
  });

  let beats = 0;
  const beat = setInterval(() => {
    beats++;
    // 待つほど、組める相手を広げる
    matchmake();
    const counts = (edition?: Edition) => TIME_CONTROLS.map((_, i) =>
      [...seeks.values()].filter((s) => s.time === i && s.edition === edition).length);
    const count = counts(), beta = counts(BETA_ID);
    if (String(count) !== String(waiting) || String(beta) !== String(betaWaiting)) {
      waiting = count;
      betaWaiting = beta;
      for (const c of online.values()) if (!seated.has(c.player)) send(c, { t: 'waiting', waiting, betaWaiting });
    }
    for (const c of conns) {
      c.budget = MESSAGES_PER_PING;
      // 対局も相手探しもしていない人には、携帯の電池のために間を空ける
      if (beats % 5 && !seeks.has(c) && !seated.has(c.player) && !c.watching) continue;
      if (++c.missed > 4) c.ws.terminate();
      else c.ws.ping(String(now()));
    }
  }, PING_MS);
  const sweep = setInterval(() => {
    for (const t of tables.values()) {
      if (t.room.running || COLORS.some((color) => t.seats[color]?.conn) || now() - t.idleSince < IDLE_TTL) continue;
      for (const color of COLORS) seated.delete(t.seats[color]?.player ?? 0);
      for (const w of t.watchers) w.watching = null;
      tables.delete(t.code);
    }
  }, 60_000);
  const forget = setInterval(() => errorsFrom.clear(), 3_600_000);

  for (const s of store.takeTables() as SavedTable[]) {
    // v10では試験再戦の種類だけが増えた。v9で開始済みの棋譜・時計はそのまま使える。
    // v10 の通常対局とβ1はそれぞれ元の規則で復元する。
    if (s.v !== PROTOCOL_VERSION && s.v !== 10 && s.v !== 9 && !(s.v === 7 && !s.edition)) continue;
    if (s.edition !== undefined && (!isMatchEdition(s.edition) || s.rated)) continue;
    let room;
    try {
      room = new Room(s.start, s.tc, s.turns, s.clocks, s.edition, s.timing);
    } catch (e) {
      // 壊れていて、続けられない対局
      console.error(e);
      continue;
    }
    const t = newTable(room, s.rated, s.seek ?? false, s.code);
    for (const color of COLORS) if (s.players[color] && store.exists(s.players[color])) sit(t, color, s.players[color]);
    if (s.running) t.room.begin(now());
    judge(t);
  }

  return {
    http,
    /** 途中の対局を預けて終わる。次に起動したサーバーが続きを受け持つ */
    close: () => {
      clearInterval(beat);
      clearInterval(sweep);
      clearInterval(forget);
      const open = [...tables.values()].filter((t) => !t.room.over);
      for (const t of open) clearTimeout(t.timer);
      store.keepTables(
        open.map(({ code, room, rated, seek, seats }): SavedTable => {
          const { start, tc, turns, running } = room;
          const players = { W: seats.W?.player ?? null, B: seats.B?.player ?? null };
          const at = now();
          return { v: PROTOCOL_VERSION, code, start, edition: room.state.edition, timing: room.timing(at),
            tc, turns, clocks: room.clocksAt(at), running, rated, seek, players };
        }),
      );
      store.close();
      for (const c of conns) {
        c.ws.removeAllListeners('close');
        c.ws.terminate();
      }
      http.close();
    },
  };
}
