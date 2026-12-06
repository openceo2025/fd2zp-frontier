// 対局サーバー。盤面・時計・合法手の判定はすべてここが正とする。

import { randomBytes, randomInt } from 'node:crypto';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { Color, Mode } from '@three-rules/engine';
import { MODES, opposite } from '@three-rules/engine';
import type { ClientMessage, Clocks, Peer, Profile, ServerMessage, Snapshot, TimeControl, Turn } from '@three-rules/protocol';
import { PROTOCOL_VERSION, TIME_CONTROLS, isKey, parseClientMessage } from '@three-rules/protocol';
import { type WebSocket, WebSocketServer } from 'ws';
import { type KeySource, googleVerifier } from './google';
import { Room } from './room';
import { Store } from './store';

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
  /** Googleでのログインに使うクライアントID。なければログインできない */
  googleClientId?: string;
  /** Googleの公開鍵の読み方（試験用） */
  googleKeys?: KeySource;
}

interface Conn {
  ws: WebSocket;
  /** アカウントの番号。名乗る前は0 */
  player: number;
  /** 名乗ったときの鍵 */
  key: string;
  rtts: number[];
  /** 応答のない ping の回数。携帯回線の瞬断では切らない */
  missed: number;
  budget: number;
}
interface Seat {
  /** 終わった対局から離れたら0 */
  player: number;
  profile: Profile;
  conn: Conn | null;
  /** 接続が切れたまま、この時刻になると負け */
  awayUntil: number;
  again: boolean;
}
interface Table {
  code: string;
  room: Room;
  rated: boolean;
  seats: Record<Color, Seat | null>;
  /** 先手が最初のルールを選ぶ期限。選ぶ段階でなければ null。この間の席は、仮に先手を白とする */
  chooseBy: number | null;
  timer?: NodeJS.Timeout;
  idleSince: number;
}
/** サーバーを更新するあいだ預けておく対局 */
interface SavedTable {
  code: string;
  start: Mode;
  tc: TimeControl;
  turns: Turn[];
  clocks: Clocks;
  running: boolean;
  rated: boolean;
  players: Record<Color, number | null>;
}

const COLORS = ['W', 'B'] as const;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PING_MS = 3_000;
const MESSAGES_PER_PING = 60;
/** 誰もつないでいない対局を片付けるまでの長さ */
const IDLE_TTL = 30 * 60_000;

export function createGameServer(opts: Options = {}): { http: Server; close: () => void } {
  const maxConnections = opts.maxConnections ?? 3_000;
  const perIp = opts.maxConnectionsPerIp ?? 50;
  const store = new Store(opts.db);
  const conns = new Set<Conn>();
  const byIp = new Map<string, number>();
  /** アカウントの番号から、いまの接続と、いる対局を引く */
  const online = new Map<number, Conn>();
  const seated = new Map<number, Table>();
  const tables = new Map<string, Table>();
  /** 相手を探している人。待っている順 */
  const seeks = new Map<Conn, { time: number }>();
  /** 持ち時間ごとの、相手を待っている人の数 */
  let waiting = TIME_CONTROLS.map(() => 0);
  const now = () => performance.now();
  const google = opts.googleClientId ? googleVerifier(opts.googleClientId, opts.googleKeys) : null;
  /** 先に来ていた人の席 */
  const toss = (): Color => ((opts.toss ?? (() => randomInt(2) === 1))() ? 'W' : 'B');
  const awayUntil = (t: Table) => now() + t.room.tc.base * (opts.awayRatio ?? 1 / 5);

  const send = (c: Conn | null | undefined, m: ServerMessage) => {
    if (c && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m));
  };
  const lagOf = (c: Conn | null | undefined) => (c && c.rtts.length ? Math.min(...c.rtts) : 0);

  // ------------------------------------------------ 対局の席
  const colorOf = (t: Table, player: number): Color => (t.seats.W?.player === player ? 'W' : 'B');

  function peerOf(t: Table, color: Color): Peer {
    const rival = t.seats[opposite(color)];
    return { away: rival?.conn ? null : Math.max(0, (rival?.awayUntil ?? 0) - now()), again: rival?.again ?? false };
  }
  const tellPeer = (t: Table, color: Color) => send(t.seats[color]?.conn, { t: 'peer', ...peerOf(t, color) });

  function snapshot(t: Table, color: Color): Snapshot {
    const { start, tc, turns, running, ended } = t.room;
    const players = { W: t.seats.W?.profile ?? null, B: t.seats.B?.profile ?? null };
    const choose = t.chooseBy === null ? null : Math.max(0, t.chooseBy - now());
    const clocks = t.room.clocksAt(now());
    return { code: t.code, start, tc, turns, running, choose, ended, players, rated: t.rated, clocks, peer: peerOf(t, color) };
  }

  function newTable(room: Room, rated: boolean, code = ''): Table {
    while (!code || tables.has(code)) code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    const t: Table = { code, room, rated, seats: { W: null, B: null }, chooseBy: null, idleSince: now() };
    tables.set(code, t);
    return t;
  }

  function sit(t: Table, color: Color, player: number) {
    const conn = online.get(player) ?? null;
    t.seats[color] = { player, profile: store.profile(player), conn, awayUntil: awayUntil(t), again: false };
    seated.set(player, t);
  }

  /** 待つのをやめ、終わった対局から離れる。対局中なら離れられない */
  function stand(c: Conn): boolean {
    seeks.delete(c);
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
  function choose(t: Table, start: Mode) {
    t.chooseBy = null;
    t.room = new Room(start, t.room.tc);
    const { W, B } = t.seats;
    if (t.room.state.first === 'B') t.seats = { W: B, B: W };
    t.room.begin(now());
    announce(t);
  }

  /** 時間切れの人か、接続が切れたまま戻らない人がいれば負けにする。いなければ、次に確かめる時刻を決める */
  function judge(t: Table) {
    clearTimeout(t.timer);
    const { room, seats } = t;
    if (t.chooseBy !== null) {
      t.timer = setTimeout(() => choose(t, MODES[randomInt(MODES.length)]!), t.chooseBy - now());
      return;
    }
    if (!room.running) return;
    const { turn } = room.state;
    const clock = room.remaining(now(), lagOf(seats[turn]!.conn)) + room.tc.byo;
    // 負けになるまでの長さと、負ける人
    const limits: [number, Color][] = [[clock, turn]];
    for (const color of COLORS) if (!seats[color]!.conn) limits.push([seats[color]!.awayUntil - now(), color]);
    const [left, loser] = limits.sort((a, b) => a[0] - b[0])[0]!;
    if (left > 0) {
      t.timer = setTimeout(() => judge(t), left + 5);
      return;
    }
    room.timeout(loser);
    finish(t);
  }

  function finish(t: Table) {
    clearTimeout(t.timer);
    t.idleSince = now();
    const { room, seats } = t;
    const { W, B } = seats as Record<Color, Seat>;
    // どちらかが一度も指さずに終わった対局は、残さない
    if (room.turns.length >= 2) {
      const players = { W: W.profile, B: B.profile };
      const game = { modes: room.state.modes, turns: room.turns, players, result: room.state.result! };
      store.finish({ W: W.player, B: B.player }, game, t.rated);
    }
    for (const { conn, player } of [W, B]) {
      send(conn, { t: 'end', ended: room.ended, clocks: { ...room.clocks }, me: store.account(player) });
    }
  }

  // ------------------------------------------------ 受信
  function hello(c: Conn, m: Extract<ClientMessage, { t: 'hello' }>) {
    if (m.v !== PROTOCOL_VERSION) return send(c, { t: 'error', code: 'old', message: 'ゲームが新しくなりました' });
    const player = store.login(m.key);
    if (m.face !== undefined) store.setFace(player, m.face);
    c.key = m.key;

    const old = online.get(player);
    online.set(player, c);
    c.player = player;
    if (old) {
      seeks.delete(old);
      old.player = 0;
      send(old, { t: 'error', code: 'replaced', message: '別の画面でゲームを開きました' });
      old.ws.close();
    }
    const t = seated.get(player);
    const color = t && colorOf(t, player);
    if (t && color) t.seats[color]!.conn = c;
    send(c, { t: 'welcome', me: store.account(player), game: t && color ? { color, snap: snapshot(t, color) } : null, waiting, google: opts.googleClientId ?? null });
    if (!t || !color) return;
    if (t.room.running || t.room.over) {
      tellPeer(t, opposite(color));
      judge(t);
    } else begin(t);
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
      case 'leave':
        stand(c);
        return;
      case 'seek': {
        if (!stand(c)) return;
        // 応答のない人とは組まない
        const found = [...seeks].find(([o, s]) => s.time === m.time && o.missed < 2);
        if (!found) {
          seeks.set(c, m);
          return;
        }
        const [rival] = found;
        seeks.delete(rival);
        const table = newTable(new Room('chess', TIME_CONTROLS[m.time]!.tc), store.members(rival.player, c.player));
        const seat = toss();
        sit(table, seat, rival.player);
        sit(table, opposite(seat), c.player);
        return begin(table);
      }
      case 'create': {
        if (!stand(c)) return;
        const table = newTable(new Room('chess', TIME_CONTROLS[m.time]!.tc), false);
        sit(table, toss(), c.player);
        return begin(table);
      }
      case 'join': {
        const table = tables.get(m.code);
        if (table && table === t) return;
        const seat = table && COLORS.find((x) => !table.seats[x]);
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
    switch (m.t) {
      case 'turn': {
        const turn: Turn = m.change === undefined ? { move: m.move } : { move: m.move, change: m.change };
        const r = t.room.play(color, m.n, turn, now(), lagOf(c));
        if (!r.ok && r.reason === 'illegal') return send(c, { t: 'reject', message: r.message, snap: snapshot(t, color) });
        if (r.ok) for (const x of COLORS) send(t.seats[x]?.conn, { t: 'turn', n: m.n, ...turn, clocks: r.clocks });
        return t.room.over ? finish(t) : judge(t);
      }
      case 'choose':
        if (t.chooseBy !== null && color === 'W') choose(t, m.start);
        return;
      case 'resign':
        if (t.room.resign(color, now())) finish(t);
        return;
      case 'again': {
        const rival = t.seats[opposite(color)];
        if (!t.room.over || !rival?.player) return;
        t.seats[color]!.again = true;
        if (!rival.again) return tellPeer(t, opposite(color));
        t.room = new Room('chess', t.room.tc);
        const seat = toss();
        sit(t, seat, rival.player);
        sit(t, opposite(seat), c.player);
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
  /**
   * アカウントの鍵を、ブラウザの保存領域とCookieの両方に持たせる。
   * 保存領域は消されることがある（Safariは7日使わないと消す）ので、残っているほうを返す。
   */
  function shareKey(req: IncomingMessage, res: ServerResponse) {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (part: string) => {
      body += part;
      if (body.length > 64) req.destroy();
    });
    req.on('end', () => {
      const cookie = /(?:^|; )key=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      // ログアウトしたときは、新しいゲストの鍵を渡す
      const key = (body === 'new' ? undefined : [body, cookie].find(isKey)) ?? randomBytes(24).toString('base64url');
      res.setHeader('set-cookie', `key=${key}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict`);
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(key);
    });
  }

  const http = createServer((req, res) => {
    if (req.url === '/key' && req.method === 'POST') return shareKey(req, res);
    if (req.url !== '/health') return res.writeHead(404).end();
    const playing = [...tables.values()].filter((t) => t.room.running).length;
    // サーバー内（nginxを通らない）からの確認にだけ、使用量も返す
    const usage = req.headers['x-real-ip'] === undefined ? { cpu: process.cpuUsage(), rss: process.memoryUsage().rss } : {};
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, connections: conns.size, playing, seeking: seeks.size, ...usage }));
  });
  // 1手は数百バイトなので圧縮しない（圧縮は遅延とメモリを増やすだけ）
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

  http.on('upgrade', (req, socket, head) => {
    // 127.0.0.1 で待ち受け、nginx が x-real-ip を付ける前提
    const ip = (req.headers['x-real-ip'] as string | undefined) ?? req.socket.remoteAddress ?? '';
    if (req.url !== '/ws' || conns.size >= maxConnections || (byIp.get(ip) ?? 0) >= perIp) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Conn = { ws, player: 0, key: '', rtts: [], missed: 0, budget: MESSAGES_PER_PING };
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
          console.error(m, e);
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
    const count = TIME_CONTROLS.map((_, i) => [...seeks.values()].filter((s) => s.time === i).length);
    if (String(count) !== String(waiting)) {
      waiting = count;
      for (const c of online.values()) if (!seated.has(c.player)) send(c, { t: 'waiting', waiting });
    }
    for (const c of conns) {
      c.budget = MESSAGES_PER_PING;
      // 対局も相手探しもしていない人には、携帯の電池のために間を空ける
      if (beats % 5 && !seeks.has(c) && !seated.has(c.player)) continue;
      if (++c.missed > 4) c.ws.terminate();
      else c.ws.ping(String(now()));
    }
  }, PING_MS);
  const sweep = setInterval(() => {
    for (const t of tables.values()) {
      if (t.room.running || COLORS.some((color) => t.seats[color]?.conn) || now() - t.idleSince < IDLE_TTL) continue;
      for (const color of COLORS) seated.delete(t.seats[color]?.player ?? 0);
      tables.delete(t.code);
    }
  }, 60_000);

  for (const s of store.takeTables() as SavedTable[]) {
    let room;
    try {
      room = new Room(s.start, s.tc, s.turns, s.clocks);
    } catch (e) {
      // ルールが変わって、続けられなくなった対局
      console.error(e);
      continue;
    }
    const t = newTable(room, s.rated, s.code);
    for (const color of COLORS) if (s.players[color]) sit(t, color, s.players[color]);
    if (s.running) t.room.begin(now());
    judge(t);
  }

  return {
    http,
    /** 途中の対局を預けて終わる。次に起動したサーバーが続きを受け持つ */
    close: () => {
      clearInterval(beat);
      clearInterval(sweep);
      const open = [...tables.values()].filter((t) => !t.room.over);
      for (const t of open) clearTimeout(t.timer);
      store.keepTables(
        open.map(({ code, room, rated, seats }): SavedTable => {
          const { start, tc, turns, running } = room;
          const players = { W: seats.W?.player ?? null, B: seats.B?.player ?? null };
          return { code, start, tc, turns, clocks: room.clocksAt(now()), running, rated, players };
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
