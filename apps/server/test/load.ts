// 負荷測定。あらかじめ作った合法な対局を多数同時に再生し、着手が相手に届くまでの時間を測る。
// 使い方: node dist/load.mjs ws://127.0.0.1:8790/ws 500,1000,2000 10 1000
//          （接続先、同時接続数の段階、各段階の秒数、1対局あたりの着手間隔ミリ秒）

import { type Mode, MODES, changeOptions, legalMoves, newGame, playTurn, applyMove } from '@three-rules/engine';
import type { ClientMessage, ServerMessage, Turn } from '@three-rules/protocol';
import { PROTOCOL_VERSION } from '@three-rules/protocol';
import { WebSocket } from 'ws';

const [url = 'ws://127.0.0.1:8790/ws', steps = '200', seconds = '10', pace = '1000'] = process.argv.slice(2);
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;

function script(start: Mode): { start: Mode; turns: Turn[] } {
  let s = newGame(start);
  const turns: Turn[] = [];
  while (!s.result && turns.length < 160) {
    const ms = legalMoves(s);
    const move = pick(ms.filter((m) => m.type !== 'pass').length ? ms.filter((m) => m.type !== 'pass') : ms);
    const n = applyMove(s, move);
    const opts = n.stage === 'change' ? changeOptions(n).filter((o) => o.available) : [];
    const change = opts.length && Math.random() < 0.04 ? pick(opts).mode : undefined;
    s = playTurn(s, move, change);
    turns.push(change ? { move, change } : { move });
  }
  return { start, turns };
}
const scripts = Array.from({ length: 60 }, (_, i) => script(MODES[i % 3]!));

let latencies: number[] = [];
let errors = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let people = 0;
/** 1人分の接続。名乗って、迎えられるまで待つ */
function enter(on: (ws: WebSocket, m: ServerMessage) => void): Promise<WebSocket> {
  const id = String(++people);
  // 接続元ごとの上限にかからないよう、別々の人に見せる
  const ws = new WebSocket(url, { perMessageDeflate: false, headers: { 'x-real-ip': id } });
  return new Promise((ok, ng) => {
    ws.once('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, key: id.padStart(32, '0') })));
    ws.once('error', ng);
    ws.on('close', () => errors++);
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as ServerMessage;
      if (m.t === 'welcome') ok(ws);
      else on(ws, m);
    });
  });
}

/** 2人で対局を続ける */
async function game(): Promise<void> {
  let g = pick(scripts);
  let sentAt = 0;
  let first: WebSocket;
  const rival = (x: WebSocket) => (x === a ? b : a);
  const say = (ws: WebSocket, m: ClientMessage) => ws.send(JSON.stringify(m));
  const create = () => say(a, { t: 'create', time: 0 });
  const play = (n: number) => {
    const turn = g.turns[n];
    if (!turn) return say(a, { t: 'resign' });
    sentAt = performance.now();
    say(n % 2 ? rival(first) : first, { t: 'turn', n, ...turn });
  };
  const on = (me: WebSocket, m: ServerMessage) => {
    if (m.t === 'reject' || m.t === 'error') errors++;
    else if (m.t === 'match' && m.snap.choose !== null) {
      if (m.color === 'W') say((first = me), { t: 'choose', start: (g = pick(scripts)).start });
    } else if (m.t === 'match' && m.snap.running) me === first && play(0);
    else if (m.t === 'match') say(b, { t: 'join', code: m.snap.code });
    else if (m.t === 'end' && me === a) create();
    else if (m.t === 'turn' && me === (m.n % 2 ? first : rival(first))) {
      latencies.push(performance.now() - sentAt); // 相手側に届いた時点
      setTimeout(() => play(m.n + 1), Number(pace) * (0.5 + Math.random()));
    }
  };
  const [a, b] = await Promise.all([enter(on), enter(on)]);
  create();
}

interface Health {
  cpu: { user: number; system: number };
  rss: number;
}
const health = async () => (await (await fetch(url.replace(/^ws/, 'http').replace(/ws$/, 'health'))).json()) as Health;

let players = 0;
for (const target of steps.split(',').map(Number)) {
  while (players < target) {
    await Promise.all(Array.from({ length: Math.min(25, (target - players) / 2) }, () => game().catch(() => errors++)));
    players += Math.min(50, target - players);
    await sleep(20);
  }
  await sleep(3_000);
  latencies = [];
  const before = await health();
  await sleep(Number(seconds) * 1000);
  const after = await health();
  const used = after.cpu.user + after.cpu.system - before.cpu.user - before.cpu.system;
  const l = latencies.sort((x, y) => x - y);
  const q = (p: number) => (l[Math.floor(l.length * p)] ?? NaN).toFixed(1);
  console.log(
    JSON.stringify({
      同時接続: target,
      毎秒の着手: Math.round(l.length / Number(seconds)),
      中央値ms: q(0.5),
      p99ms: q(0.99),
      最大ms: (l.at(-1) ?? NaN).toFixed(1),
      エラー: errors,
      サーバーCPU: `${(used / Number(seconds) / 10_000).toFixed(1)}%`,
      サーバーメモリ: `${Math.round(after.rss / 1048576)}MB`,
    }),
  );
}
process.exit(0);
