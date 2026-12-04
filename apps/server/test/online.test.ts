import { rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Mode } from '@three-rules/engine';
import { parseSquare as S } from '@three-rules/engine';
import type { ClientMessage, ServerMessage, Turn } from '@three-rules/protocol';
import { PROTOCOL_VERSION } from '@three-rules/protocol';
import { WebSocket } from 'ws';
import { type Options, createGameServer } from '../src/server';

let server: ReturnType<typeof createGameServer>;

async function start(opts: Options = {}) {
  server = createGameServer(opts);
  await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
}
beforeEach(() => start());
afterEach(() => server.close());

const address = () => `127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const keyOf = (name: string) => name.padEnd(32, '0');

async function client(name: string) {
  const ws = new WebSocket(`ws://${address()}/ws`);
  const queue: ServerMessage[] = [];
  const waiting: (() => void)[] = [];
  ws.on('message', (d) => {
    queue.push(JSON.parse(d.toString()));
    waiting.splice(0).forEach((f) => f());
  });
  await new Promise((r) => ws.on('open', r));
  const send = (m: ClientMessage) => ws.send(JSON.stringify(m));
  /** 指定した種類の次のメッセージを待つ（間の別の種類は読み飛ばす） */
  async function next<T extends ServerMessage['t']>(t: T): Promise<Extract<ServerMessage, { t: T }>> {
    for (;;) {
      const i = queue.findIndex((m) => m.t === t);
      if (i >= 0) return queue.splice(0, i + 1).at(-1) as Extract<ServerMessage, { t: T }>;
      await new Promise<void>((r) => waiting.push(r));
    }
  }
  send({ t: 'hello', v: PROTOCOL_VERSION, key: keyOf(name), name, face: 'luna' });
  return { ws, send, next, welcome: await next('welcome') };
}
type Client = Awaited<ReturnType<typeof client>>;

/** 合言葉で対局を始める。a が先手 */
async function friends(a: Client, b: Client, mode: Mode = 'chess') {
  a.send({ t: 'create', start: mode, time: 0 });
  const { code } = (await a.next('match')).snap;
  b.send({ t: 'join', code });
  expect((await a.next('match')).snap.running).toBe(true);
  expect((await b.next('match')).snap.running).toBe(true);
  return code;
}
const step = (m: string): Turn => ({ move: { type: 'move', from: S(m.slice(0, 2)), to: S(m.slice(2)) } });
/** 2人で交互に指す */
async function play(a: Client, b: Client, moves: string, from = 0) {
  for (const [i, m] of moves.split(' ').entries()) {
    const n = from + i;
    (n % 2 ? b : a).send({ t: 'turn', n, ...step(m) });
    await Promise.all([a.next('turn'), b.next('turn')]);
  }
}

test('同じ持ち時間を選んだ人どうしが組まれ、先手の選んだルールで始まる', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  a.send({ t: 'seek', start: 'go', time: 1 });
  c.send({ t: 'seek', start: 'go', time: 2 });
  b.send({ t: 'seek', start: 'reversi', time: 1 });
  const ma = await a.next('match');
  const mb = await b.next('match');
  expect(ma.snap).toMatchObject({ running: true, rated: true, code: mb.snap.code, tc: { base: 300_000 } });
  // 囲碁もリバーシも黒が先手
  expect(ma.color).not.toBe(mb.color);
  expect(ma.snap.start).toBe(ma.color === 'B' ? 'go' : 'reversi');
  expect(ma.snap.players[mb.color]).toMatchObject({ name: 'b', face: 'luna', rank: '10級', rating: 1500 });
});

test('探すのをやめた人とは組まれない', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  a.send({ t: 'seek', start: 'go', time: 0 });
  a.send({ t: 'leave' });
  a.send({ t: 'ping' });
  await a.next('pong');
  b.send({ t: 'seek', start: 'go', time: 0 });
  c.send({ t: 'seek', start: 'go', time: 0 });
  const { snap } = await b.next('match');
  expect([snap.players.W!.name, snap.players.B!.name].sort()).toEqual(['b', 'c']);
});

test('相手を待っている人の数が、持ち時間ごとに分かる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  a.send({ t: 'seek', start: 'go', time: 1 });
  expect((await b.next('waiting')).waiting).toEqual([0, 1, 0]);
  expect((await client('c')).welcome.waiting).toEqual([0, 1, 0]);
});

test('合言葉で参加し、着手とルールチェンジが両方に届く', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  const code = await friends(a, b);
  c.send({ t: 'join', code });
  expect((await c.next('error')).code).toBe('room');

  await play(a, b, 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3 c6b8 d2d4');
  const turn = { t: 'turn', n: 19, ...step('b8d7'), change: 'go' } as const;
  b.send(turn);
  expect(await a.next('turn')).toMatchObject(turn);
  // 指した本人にも、受け付けた知らせが届く
  expect(await b.next('turn')).toMatchObject(turn);
});

test('指せない手は、正しい盤面といっしょに断る', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  a.send({ t: 'turn', n: 0, ...step('e2e5') });
  expect((await a.next('reject')).snap.turns).toHaveLength(0);
  b.send({ t: 'turn', n: 0, ...step('e7e5') });
  expect((await b.next('reject')).snap.turns).toHaveLength(0);
});

test('切断しても、つなぎ直せば続きから指せる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4');
  b.ws.terminate();
  expect((await a.next('peer')).away).toBeGreaterThan(100_000);
  const b2 = await client('b');
  expect(b2.welcome.game).toMatchObject({ color: 'B', snap: { running: true, turns: [step('e2e4')] } });
  expect((await a.next('peer')).away).toBeNull();
  await play(a, b2, 'e7e5', 1);
});

test('切断したまま戻らないと負けになり、戻ると結果が見える', async () => {
  server.close();
  await start({ awayRatio: 0.0001 });
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  b.ws.terminate();
  expect((await a.next('end')).ended).toEqual({ reason: 'timeout', loser: 'B' });
  // 勝った人が先に帰っていても、相手の名前は残っている
  a.send({ t: 'leave' });
  a.send({ t: 'ping' });
  await a.next('pong');
  const { snap } = (await client('b')).welcome.game!;
  expect(snap).toMatchObject({ ended: { reason: 'timeout', loser: 'B' }, players: { W: { name: 'a' } }, peer: { away: 0 } });
});

test('招待した人が席を外していても、戻ってから始まる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  a.send({ t: 'create', start: 'go', time: 0 });
  const { code } = (await a.next('match')).snap;
  a.ws.terminate();
  // サーバーが切断に気づくまで待つ
  while (((await (await fetch(`http://${address()}/health`)).json()) as { connections: number }).connections > 1);
  b.send({ t: 'join', code });
  expect((await b.next('match')).snap.running).toBe(false);
  await client('a');
  expect((await b.next('match')).snap.running).toBe(true);
});

test('同じアカウントを別の画面で開くと、前の画面は閉じる', async () => {
  const a = await client('a');
  await client('a');
  expect((await a.next('error')).code).toBe('replaced');
  await new Promise((r) => a.ws.on('close', r));
});

test('サーバーを更新しても、途中の対局は続く', async () => {
  const db = join(tmpdir(), `frontier-test-${process.pid}.db`);
  server.close();
  await start({ db });
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  server.close();
  await start({ db });
  const [a2, b2] = [await client('a'), await client('b')];
  expect(a2.welcome.game!.snap).toMatchObject({ running: true, turns: [step('e2e4'), step('e7e5')] });
  await play(a2, b2, 'g1f3', 2);
  server.close();
  for (const end of ['', '-wal', '-shm']) rmSync(db + end, { force: true });
  await start();
});

test('自動で組まれた対局はレーティングが動き、成績に残る', async () => {
  const [a, b] = [await client('a'), await client('b')];
  for (const c of [a, b]) c.send({ t: 'seek', start: 'chess', time: 0 });
  const white = (await a.next('match')).color === 'W';
  const [w, l] = white ? [a, b] : [b, a];
  await play(w, l, 'e2e4 e7e5');
  l.send({ t: 'resign' });
  expect((await w.next('end')).me).toMatchObject({ rating: 1520, rank: '9級' });
  expect((await l.next('end')).me).toMatchObject({ rating: 1480, rank: '10級' });

  l.send({ t: 'games' });
  const { list, more, tally } = await l.next('games');
  expect(more).toBe(false);
  expect(list).toMatchObject([{ me: 'B', modes: ['chess'], turns: [step('e2e4'), step('e7e5')], result: { winner: 'W', reason: 'resign' } }]);
  expect(tally.chess).toEqual({ win: 0, loss: 1, draw: 0 });
});

test('合言葉の対局はレーティングが動かない。もう一度指すと先後が入れ替わる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  a.send({ t: 'resign' });
  expect((await b.next('end')).me.rating).toBe(1500);
  b.send({ t: 'again' });
  expect((await a.next('peer')).again).toBe(true);
  a.send({ t: 'again' });
  expect(await b.next('match')).toMatchObject({ color: 'W', snap: { running: true, turns: [], players: { W: { name: 'b' } } } });
});

test('名前とアバターは、使えるものだけ変わる', async () => {
  const a = await client('a');
  a.send({ t: 'profile', name: ' あいうえおかきくけこさ‮ ', face: 'secret' });
  a.ws.close();
  await new Promise((r) => a.ws.on('close', r));
  const ws = new WebSocket(`ws://${address()}/ws`);
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, key: keyOf('a') }));
  const m = await new Promise<string>((r) => ws.on('message', (d) => r(d.toString())));
  expect(JSON.parse(m).me).toMatchObject({ name: 'あいうえおかきくけこ', face: 'luna' });
});

test('おかしな通信を送っても、ほかの人の対局は続く', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  await friends(a, b);
  for (const text of ['{"t":"turn","n":0,"move":{"type":"place","at":999,"kind":"P"}}', 'not json', '{"t":"seek","start":"chess","time":3}']) {
    c.ws.send(text);
    expect((await c.next('error')).code).toBe('bad');
  }
  await play(a, b, 'e2e4');
});

test('鍵は、保存領域とCookieの残っているほうを返す', async () => {
  const ask = async (body: string, cookie = '') => {
    const r = await fetch(`http://${address()}/key`, { method: 'POST', body, headers: { cookie } });
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/);
    return r.text();
  };
  const fresh = await ask('');
  expect(fresh).toMatch(/^[\w-]{32}$/);
  expect(await ask('')).not.toBe(fresh);
  expect(await ask(fresh, `key=${keyOf('old')}`)).toBe(fresh);
  expect(await ask('', `x=1; key=${fresh}`)).toBe(fresh);
});
