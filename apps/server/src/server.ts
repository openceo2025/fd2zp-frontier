// 対局サーバー。盤面・時計・合法手の判定はすべてここが正とする。

import { randomBytes, randomInt } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { Color } from '@three-rules/engine';
import { opposite } from '@three-rules/engine';
import { type ClientMessage, type ServerMessage, outOfTime, parseClientMessage } from '@three-rules/protocol';
import { type WebSocket, WebSocketServer } from 'ws';
import { MAX_LAG_COMPENSATION, Room } from './room';

export interface Options {
  /** 配信する画面（apps/web の build 結果）。なければ対局の通信だけ受け付ける */
  webRoot?: string;
  maxConnections?: number;
  maxConnectionsPerIp?: number;
}

interface Seat {
  token: string;
  conn: Conn | null;
}
interface Table {
  room: Room;
  seats: Record<Color, Seat | null>;
  flag: NodeJS.Timeout | null;
  idleSince: number;
}
interface Conn {
  ws: WebSocket;
  ip: string;
  table: Table | null;
  color: Color;
  rtts: number[];
  /** 応答のない ping の回数。携帯回線の瞬断では切らない */
  missed: number;
  budget: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PING_MS = 3_000;
const WAITING_TTL = 30 * 60_000;
const FINISHED_TTL = 10 * 60_000;
const MESSAGES_PER_PING = 60;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

export function createGameServer(opts: Options = {}): { http: Server; close: () => void } {
  const maxConnections = opts.maxConnections ?? 3_000;
  const perIp = opts.maxConnectionsPerIp ?? 20;
  const tables = new Map<string, Table>();
  const conns = new Set<Conn>();
  const byIp = new Map<string, number>();
  const now = () => performance.now();

  const send = (c: Conn | null | undefined, m: ServerMessage) => {
    if (c && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m));
  };
  const both = (t: Table, m: ServerMessage) => {
    const text = JSON.stringify(m);
    for (const seat of [t.seats.W, t.seats.B]) {
      if (seat?.conn && seat.conn.ws.readyState === seat.conn.ws.OPEN) seat.conn.ws.send(text);
    }
  };
  const lagOf = (c: Conn | null | undefined) => (c && c.rtts.length ? Math.min(...c.rtts) : 0);
  const online = (t: Table, color: Color) => !!t.seats[color]?.conn;

  function newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < 5; i++) code += CODE_CHARS[randomInt(CODE_CHARS.length)];
      if (!tables.has(code)) return code;
    }
  }

  function sit(t: Table, color: Color, c: Conn): Seat {
    const seat: Seat = { token: randomBytes(16).toString('base64url'), conn: c };
    t.seats[color] = seat;
    c.table = t;
    c.color = color;
    return seat;
  }

  /** 手番側の持ち時間が尽きる時刻に判定を予約する */
  function armFlag(t: Table) {
    if (t.flag) clearTimeout(t.flag);
    t.flag = null;
    if (!t.room.running) return;
    const color = t.room.state.turn;
    const wait = t.room.remaining(now(), lagOf(t.seats[color]?.conn)) + t.room.tc.byo;
    t.flag = setTimeout(() => {
      if (!t.room.running) return;
      if (!outOfTime(t.room.tc, t.room.remaining(now(), lagOf(t.seats[t.room.state.turn]?.conn)))) return armFlag(t);
      t.room.timeout(now());
      announceEnd(t);
    }, Math.max(1, wait + 5));
  }

  function announceEnd(t: Table) {
    if (t.flag) clearTimeout(t.flag);
    t.flag = null;
    t.idleSince = now();
    if (t.room.ended) both(t, { t: 'end', ...t.room.ended, clocks: { ...t.room.clocks } });
  }

  function leave(c: Conn) {
    const t = c.table;
    if (!t) return;
    c.table = null;
    const seat = t.seats[c.color];
    if (seat?.conn !== c) return;
    seat.conn = null;
    t.idleSince = now();
    send(t.seats[opposite(c.color)]?.conn, { t: 'peer', online: false });
  }

  function handle(c: Conn, m: ClientMessage) {
    switch (m.t) {
      case 'ping':
        return send(c, { t: 'pong', c: m.c });
      case 'create': {
        leave(c);
        const room = new Room(newCode(), m.start, m.tc);
        const t: Table = { room, seats: { W: null, B: null }, flag: null, idleSince: now() };
        tables.set(room.code, t);
        const color = Room.seatOf(room, 'first');
        const seat = sit(t, color, c);
        return send(c, { t: 'joined', color, token: seat.token, snap: room.snapshot(now(), false) });
      }
      case 'join': {
        const t = tables.get(m.code);
        if (!t) return send(c, { t: 'error', code: 'notFound', message: 'その合言葉の対局は見つかりません' });
        const color = Room.seatOf(t.room, 'second');
        if (t.seats[color] || c.table === t) {
          return send(c, { t: 'error', code: 'full', message: 'その対局はもう2人そろっています' });
        }
        leave(c);
        const seat = sit(t, color, c);
        t.room.begin(now());
        send(c, { t: 'joined', color, token: seat.token, snap: t.room.snapshot(now(), online(t, opposite(color))) });
        const other = t.seats[opposite(color)]?.conn;
        send(other, { t: 'peer', online: true });
        send(other, { t: 'begin', clocks: { ...t.room.clocks } });
        return armFlag(t);
      }
      case 'resume': {
        const t = tables.get(m.code);
        const color = t && (['W', 'B'] as const).find((x) => t.seats[x]?.token === m.token);
        if (!t || !color) return send(c, { t: 'error', code: 'notFound', message: 'その対局はもうありません' });
        const seat = t.seats[color]!;
        if (seat.conn && seat.conn !== c) {
          const old = seat.conn;
          old.table = null;
          send(old, { t: 'error', code: 'replaced', message: '別の画面で対局を開きました' });
          old.ws.close();
        }
        leave(c);
        seat.conn = c;
        c.table = t;
        c.color = color;
        send(c, { t: 'joined', color, token: seat.token, snap: t.room.snapshot(now(), online(t, opposite(color))) });
        return send(t.seats[opposite(color)]?.conn, { t: 'peer', online: true });
      }
      case 'turn': {
        const t = c.table;
        if (!t) return send(c, { t: 'error', code: 'notFound', message: '対局に参加していません' });
        const turn = m.change === undefined ? { move: m.move } : { move: m.move, change: m.change };
        const r = t.room.play(c.color, m.n, turn, now(), lagOf(c));
        if (r.ok) {
          both(t, { t: 'turn', n: r.n, ...r.turn, clocks: r.clocks });
          return t.room.over ? announceEnd(t) : armFlag(t);
        }
        if (r.reason === 'timeout') return announceEnd(t);
        return send(c, { t: 'reject', message: r.message, snap: t.room.snapshot(now(), online(t, opposite(c.color))) });
      }
      case 'resign': {
        const t = c.table;
        if (t?.room.resign(c.color, now())) announceEnd(t);
      }
    }
  }

  function serveFile(req: IncomingMessage, res: ServerResponse) {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      // サーバー内（nginxを通らない）からの確認にだけ、使用量も返す
      const local = req.headers['x-real-ip'] === undefined;
      const usage = local ? { cpu: process.cpuUsage(), rss: process.memoryUsage().rss } : {};
      return res.end(JSON.stringify({ ok: true, connections: conns.size, tables: tables.size, ...usage }));
    }
    const root = opts.webRoot && resolve(opts.webRoot);
    if (!root || (req.method !== 'GET' && req.method !== 'HEAD')) return res.writeHead(404).end();
    const file = normalize(join(root, path.endsWith('/') ? path + 'index.html' : path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  }

  const http = createServer((req, res) => {
    try {
      serveFile(req, res);
    } catch {
      res.writeHead(400).end();
    }
  });
  // 1手は数百バイトなので圧縮しない（圧縮は遅延とメモリを増やすだけ）
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });

  http.on('upgrade', (req, socket, head) => {
    // 127.0.0.1 で待ち受け、nginx が x-real-ip を付ける前提
    const ip = (req.headers['x-real-ip'] as string | undefined) ?? req.socket.remoteAddress ?? '';
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (!path.endsWith('/ws') || conns.size >= maxConnections || (byIp.get(ip) ?? 0) >= perIp) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Conn = { ws, ip, table: null, color: 'W', rtts: [], missed: 0, budget: MESSAGES_PER_PING };
      conns.add(c);
      byIp.set(ip, (byIp.get(ip) ?? 0) + 1);
      ws.on('message', (data, binary) => {
        if (binary || --c.budget < 0) return ws.close(1008);
        const m = parseClientMessage(data.toString());
        if (!m) return send(c, { t: 'error', code: 'bad', message: '通信の内容が正しくありません' });
        handle(c, m);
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
        leave(c);
      });
      ws.ping(String(now()));
    });
  });

  const beat = setInterval(() => {
    for (const c of conns) {
      if (++c.missed > 4) {
        c.ws.terminate();
        continue;
      }
      c.budget = MESSAGES_PER_PING;
      c.ws.ping(String(now()));
    }
  }, PING_MS);
  const sweep = setInterval(() => {
    for (const [code, t] of tables) {
      if (t.room.running) continue;
      const ttl = t.room.over ? FINISHED_TTL : WAITING_TTL;
      if (now() - t.idleSince > ttl) tables.delete(code);
    }
  }, 60_000);

  return {
    http,
    close: () => {
      clearInterval(beat);
      clearInterval(sweep);
      for (const t of tables.values()) if (t.flag) clearTimeout(t.flag);
      for (const c of conns) c.ws.terminate();
      http.close();
    },
  };
}

export { MAX_LAG_COMPENSATION };
