import { generateKeyPairSync, sign } from 'node:crypto';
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

// Googleのふりをする鍵
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const googleKeys = async () => ({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }], maxAge: 60_000 });
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
function token(sub: string, claims: object = {}) {
  const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: 'https://accounts.google.com', aud: 'test-client', sub, exp: Date.now() / 1000 + 600, ...claims })}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
}

async function start(opts: Options = {}) {
  server = createGameServer({ toss: () => true, googleClientId: 'test-client', googleKeys, ...opts });
  await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
}
beforeEach(() => start());
afterEach(() => server.close());

const address = () => `127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const keyOf = (name: string) => name.padEnd(32, '0');

/** つないで名乗る。member なら Google で登録して「名前さん」というアカウント名にする */
async function client(name: string, member = true, key = keyOf(name)) {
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
  send({ t: 'hello', v: PROTOCOL_VERSION, key, face: 'luna' });
  const welcome = await next('welcome');
  if (member && welcome.me.kind === 'guest') {
    send({ t: 'google', credential: token(`g-${name}`) });
    await next('account');
    send({ t: 'name', name: `${name}さん` });
    expect((await next('named')).error).toBeNull();
  }
  return { ws, send, next, welcome };
}
type Client = Awaited<ReturnType<typeof client>>;

/** 合言葉で対局を始める。a が先手 */
async function friends(a: Client, b: Client, mode: Mode = 'chess') {
  a.send({ t: 'create', time: 0 });
  const { code } = (await a.next('match')).snap;
  b.send({ t: 'join', code });
  await choose(a, b, mode);
  return code;
}
/** 先手の a が最初のルールを選び、対局が始まる。a と b の色を返す */
async function choose(a: Client, b: Client, mode: Mode) {
  expect((await a.next('match')).snap).toMatchObject({ running: false, choose: expect.any(Number) });
  await b.next('match');
  a.send({ t: 'choose', start: mode });
  const [ma, mb] = [await a.next('match'), await b.next('match')];
  expect(ma.snap).toMatchObject({ running: true, choose: null, start: mode });
  expect(mb.color).not.toBe(ma.color);
  return ma;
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
  a.send({ t: 'seek', time: 1 });
  c.send({ t: 'seek', time: 2 });
  b.send({ t: 'seek', time: 1 });
  const { color, snap } = await choose(a, b, 'reversi');
  // リバーシは黒が先手
  expect(color).toBe('B');
  expect(snap).toMatchObject({ rated: true, tc: { base: 300_000 }, players: { W: { name: 'bさん', face: 'luna', kind: 'member', rating: 1500, games: 0 } } });
});

test('ルールを選べるのは先手だけで、選ばなければ自動で決まる', async () => {
  server.close();
  await start({ chooseMs: 150 });
  const [a, b] = [await client('a'), await client('b')];
  a.send({ t: 'seek', time: 0 });
  a.send({ t: 'ping' });
  await a.next('pong');
  b.send({ t: 'seek', time: 0 });
  await b.next('match');
  b.send({ t: 'choose', start: 'go' });
  // 選ぶあいだは抜けられない
  b.send({ t: 'leave' });
  b.send({ t: 'ping' });
  await b.next('pong');
  const { snap } = await b.next('match');
  expect(snap).toMatchObject({ running: true, choose: null });
});

test('探すのをやめた人とは組まれない', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  a.send({ t: 'seek', time: 0 });
  a.send({ t: 'leave' });
  a.send({ t: 'ping' });
  await a.next('pong');
  b.send({ t: 'seek', time: 0 });
  c.send({ t: 'seek', time: 0 });
  const { snap } = await b.next('match');
  expect([snap.players.W!.name, snap.players.B!.name].sort()).toEqual(['bさん', 'cさん']);
});

test('相手を待っている人の数が、持ち時間ごとに分かる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  a.send({ t: 'seek', time: 1 });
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
  expect(snap).toMatchObject({ ended: { reason: 'timeout', loser: 'B' }, players: { W: { name: 'aさん' } }, peer: { away: 0 } });
});

test('招待した人が席を外していても、戻ってから始まる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  a.send({ t: 'create', time: 0 });
  const { code } = (await a.next('match')).snap;
  a.ws.terminate();
  // サーバーが切断に気づくまで待つ
  while (((await (await fetch(`http://${address()}/health`)).json()) as { connections: number }).connections > 1);
  b.send({ t: 'join', code });
  expect((await b.next('match')).snap.running).toBe(false);
  await choose(await client('a'), b, 'go');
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
  a.send({ t: 'seek', time: 0 });
  a.send({ t: 'ping' });
  await a.next('pong');
  b.send({ t: 'seek', time: 0 });
  const [w, l] = [a, b];
  await choose(w, l, 'chess');
  await play(w, l, 'e2e4 e7e5');
  l.send({ t: 'resign' });
  const [we, le] = [(await w.next('end')).me, (await l.next('end')).me];
  expect(we).toMatchObject({ rating: 1662, games: 1 });
  expect(le).toMatchObject({ rating: 1338, games: 1 });

  l.send({ t: 'games' });
  const { list, more, tally } = await l.next('games');
  expect(more).toBe(false);
  expect(list).toMatchObject([{ me: 'B', modes: ['chess'], turns: [step('e2e4'), step('e7e5')], result: { winner: 'W', reason: 'resign' } }]);
  expect(tally.chess).toEqual({ win: 0, loss: 1, draw: 0 });
});

test('合言葉の対局はレーティングが動かない。もう一度指すときも、先手を決め直す', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  a.send({ t: 'resign' });
  expect((await b.next('end')).me.rating).toBe(1500);
  b.send({ t: 'again' });
  expect((await a.next('peer')).again).toBe(true);
  a.send({ t: 'again' });
  expect((await choose(b, a, 'go')).snap).toMatchObject({ turns: [], players: { B: { name: 'bさん' } } });
});

test('アバターは持っているものだけ。アカウント名は登録した人だけが、決まりに合うものに変えられる', async () => {
  const a = await client('a', false);
  a.send({ t: 'profile', face: 'secret' });
  a.send({ t: 'name', name: 'たろう' });
  expect((await a.next('named')).error).toMatch(/ログイン/);
  a.send({ t: 'google', credential: token('g-a') });
  expect((await a.next('account')).me).toMatchObject({ kind: 'member', named: false, face: 'luna' });
  a.send({ t: 'name', name: '運営です' });
  expect((await a.next('named')).error).toMatch(/使えません/);
  a.send({ t: 'name', name: 'たろう' });
  expect((await a.next('named')).error).toBeNull();
  expect((await a.next('account')).me).toMatchObject({ name: 'たろう', named: true });
});

test('Googleのトークンが正しくなければ、ログインできない', async () => {
  const a = await client('a', false);
  for (const credential of [token('x', { aud: 'other' }), token('x', { exp: 1 }), token('x', { iss: 'evil' }), `${token('x')}A`, 'abc']) {
    a.send({ t: 'google', credential });
    expect((await a.next('error')).code).toBe('auth');
  }
});

test('別の端末で同じGoogleアカウントに入ると、つなぎ直してそのアカウントで遊べる', async () => {
  await client('a');
  const other = await client('z', false);
  other.send({ t: 'google', credential: token('g-a') });
  await other.next('switched');
  await new Promise((r) => other.ws.on('close', r));
  const again = await client('z', false);
  expect(again.welcome.me).toMatchObject({ name: 'aさん', kind: 'member' });
});

test('ゲストがいる対局は、相手を自動で探してもレーティングが動かない', async () => {
  const [a, b] = [await client('a'), await client('b', false)];
  a.send({ t: 'seek', time: 0 });
  a.send({ t: 'ping' });
  await a.next('pong');
  b.send({ t: 'seek', time: 0 });
  expect((await choose(a, b, 'chess')).snap.rated).toBe(false);
});

test('おかしな通信を送っても、ほかの人の対局は続く', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  await friends(a, b);
  for (const text of ['{"t":"turn","n":0,"move":{"type":"place","at":999,"kind":"P"}}', 'not json', '{"t":"seek","time":3}']) {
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
  // ログアウト
  expect(await ask('new', `key=${fresh}`)).not.toBe(fresh);
  expect(await ask('', `x=1; key=${fresh}`)).toBe(fresh);
});
