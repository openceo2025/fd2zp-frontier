import { generateKeyPairSync, sign } from 'node:crypto';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Kind, Mode } from '@three-rules/engine';
import { OFFICIAL_ID, BETA2_ID, parseSquare as S } from '@three-rules/engine';
import type { ClientMessage, ServerMessage, Turn } from '@three-rules/protocol';
import { PROTOCOL_VERSION } from '@three-rules/protocol';
import { WebSocket } from 'ws';
import { betaSummary } from '../src/beta-summary';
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

/** つないで名乗る。member なら Google で登録して「名前さん」というアカウント名にする。ip はつないできた所 */
async function client(name: string, member = true, key = keyOf(name), ip = `ip-${name}`) {
  const ws = new WebSocket(`ws://${address()}/ws`, { headers: { 'x-real-ip': ip } });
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

test('明示した版と省略した版も同じ正式対局に組まれ、振り返りは対局者だけに一度', async () => {
  const [a, b, c, d] = [await client('a'), await client('b'), await client('c'), await client('d')];
  const edition = OFFICIAL_ID;
  const seek = { t: 'seek', time: 1 } as const;
  a.send({ ...seek, edition });
  await a.next('waiting');
  c.send(seek);
  const first = await choose(a, c, 'chess');
  expect(first.snap).toMatchObject({ edition, rated: true });
  b.send(seek);
  d.send(seek);
  const live = await choose(b, d, 'chess');
  expect(live.snap.edition).toBe(edition);
  expect(live.snap.rated).toBe(true);
  await play(a, c, 'e2e4 e7e5');
  c.send({ t: 'resign' });
  const done = await a.next('end');
  const at = done.studyAt!;
  expect(at).toBeGreaterThan(0);
  expect(done.me?.games).toBe(1);
  expect((await c.next('end')).studyAt).toBe(at);
  const reply = { settled: 1, behind: false, enjoyed: 3, options: null, specialty: null, changes: [] };
  const message = { t: 'betaReply', at, reply } as const;
  b.send(message);
  expect((await b.next('betaSaved')).ok).toBe(false);
  a.send({ ...message, reply: { ...reply, settled: 3 } });
  expect((await a.next('betaSaved')).ok).toBe(false);
  a.send({ ...message, reply: { ...reply, changes: [{ ply: 2, surprise: 4, clear: 2 }] } });
  expect((await a.next('betaSaved')).ok).toBe(false);
  for (const [p, ok] of [[a, true], [c, true], [a, false]] as const) {
    p.send(message);
    expect(await p.next('betaSaved')).toEqual({ t: 'betaSaved', at, ok });
  }
  a.send({ t: 'games' });
  const record = (await a.next('games')).list[0]!;
  expect(record.edition).toBe(edition);
  expect(record).not.toHaveProperty('timing');
  expect(record).not.toHaveProperty('reply');
  await play(b, d, 'e2e4 e7e5');
  b.send({ t: 'resign' });
  expect((await b.next('end')).studyAt).toBeGreaterThan(0);
});

test('ルール1.0で、相手の着手によるチェックを解いて囲碁へ切り返せる', async () => {
  const [black,white]=[await client('a', false), await client('b', false)];
  const seek = { t: 'seek', time: 1, edition: OFFICIAL_ID } as const;
  black.send(seek);
  await black.next('waiting');
  white.send(seek);
  const first=await choose(black,white,'reversi');
  expect(first).toMatchObject({color:'B',snap:{edition:'frontier-v1',rated:false}});
  // 実戦「王の逃げ道」。20手目に白がチェスへ。22手目に白のクイーンがチェック。
  const turns: Turn[] = 'Nd3 Pc3 Rb3 Rc5 Qf6 Rf3 Bf4 Pe3 Rg3 Pg7 Nh8 Pf5 Be6 Pf7 Kf8 Pg6 Pc4 Qg8 Ph6 Ba2'
    .split(' ').map(code=>({move:{type:'place',kind:code[0] as Kind,at:S(code.slice(1))}}));
  turns[19]!.change='chess';
  turns.push(step('f8e7'),step('g8e8'),{...step('e7d6'),change:'go'},
    {move:{type:'place',kind:'P',at:S('a1')}});
  for(const [n,turn] of turns.entries()) {
    const packet={t:'turn',n,...turn} as const;
    (n%2?white:black).send(packet);
    for(const c of [black,white]) expect(await c.next('turn')).toMatchObject(packet);
  }
});

test('正式版への招待は版の省略が可能で、再戦にも同じ版を引き継ぐ', async () => {
  const [a, b] = [await client('a', false), await client('b', false)];
  const edition = OFFICIAL_ID;
  a.send({ t: 'create', time: 0, edition });
  const { code } = (await a.next('match')).snap;
  b.send({ t: 'join', code });
  expect((await choose(a, b, 'go')).snap.edition).toBe(edition);
  for (const [n, p] of [a, b].entries()) {
    p.send({ t: 'turn', n, move: { type: 'pass' } });
    await Promise.all([a.next('turn'), b.next('turn')]);
  }
  expect((await a.next('end')).studyAt).toBeGreaterThan(0);
  await b.next('end');
  a.send({ t: 'again' });
  b.send({ t: 'again' });
  expect((await a.next('match')).snap.edition).toBe(edition);
  expect((await b.next('match')).snap.edition).toBe(edition);
});

test('双方が同じ対局で同意したときだけ先後交替。申込みの競合・撤回・前局への古い要求', async () => {
  const [a,b] = [await client('a',false), await client('b',false)];
  const edition=OFFICIAL_ID;
  a.send({ t:'create',time:1,edition });
  const { code }=(await a.next('match')).snap;
  b.send({ t:'join',code,edition });
  const first=await choose(a,b,'go');
  expect(first.color).toBe('B');
  async function passTwice(x:Client,y:Client) {
    for (const [n,p] of [x,y].entries()) {
      p.send({t:'turn',n,move:{type:'pass'}});
      await Promise.all([x.next('turn'),y.next('turn')]);
    }
    const {studyAt}=await x.next('end');
    expect((await y.next('end')).studyAt).toBe(studyAt);
    return studyAt!;
  }
  const at=await passTwice(a,b);
  const req={t:'betaAgain',at,style:'reverse'} as const;
  a.send(req);
  expect((await b.next('peer')).reverse).toBe(true);
  expect((await a.next('peer')).requested).toBe('reverse');
  b.send({...req,style:'choose'});
  expect(await a.next('peer')).toMatchObject({again:true,requested:'reverse'});
  expect(await b.next('peer')).toMatchObject({reverse:true,requested:'choose'});
  b.send({...req,style:'cancel'});
  expect((await a.next('peer')).again).toBe(false);
  expect((await b.next('peer')).requested).toBeUndefined();
  b.send(req);
  const [ma,mb]=await Promise.all([a.next('match'),b.next('match')]);
  expect(ma).toMatchObject({color:'W',snap:{code,edition,start:'go',rated:false,tc:first.snap.tc,turns:[],running:true,choose:null}});
  expect(mb.color).toBe('B');
  expect(ma.snap).not.toHaveProperty('studyAt');
  const second=await passTwice(b,a);
  expect(second).not.toBe(at);
  a.send(req);
  a.send({...req,at:second,style:'choose'});
  expect(await b.next('peer')).toMatchObject({again:true});
  b.send({...req,at:second,style:'choose'});
  expect((await a.next('match')).snap).toMatchObject({choose:expect.any(Number),running:false,edition});
});

test('同じ持ち時間を選んだ人どうしが組まれ、先手の選んだルールで始まる', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  a.send({ t: 'seek', time: 1 });
  c.send({ t: 'seek', time: 2 });
  b.send({ t: 'seek', time: 1 });
  const { color, snap } = await choose(a, b, 'reversi');
  // リバーシは黒が先手
  expect(color).toBe('B');
  expect(snap).toMatchObject({
    rated: true,
    tc: { base: 300_000 },
    players: { W: { name: 'bさん', face: 'luna', kind: 'member', rating: 1500, games: 0 } },
  });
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

test.each([[11,BETA2_ID],[PROTOCOL_VERSION,OFFICIAL_ID]] as const)(
  '通信版 %i で保存した %s の手順と計時を復元し、公式版で再戦・集計できる', async (version,storedEdition) => {
  const edition=OFFICIAL_ID;
  const db = join(tmpdir(), `frontier-beta-restart-${process.pid}.db`);
  server.close();
  await start({ db });
  try {
    const [a, b] = [await client('a',false), await client('b',false)];
    const seek = { t: 'seek', time: 1, edition: OFFICIAL_ID } as const;
    a.send(seek);
    await a.next('waiting');
    b.send(seek);
    await choose(a, b, 'chess');
    await play(a, b, 'e2e4 e7e5');
    server.close();
    // β2の中断局も、レート対象外で同じ時計を保持する。
    const previous=new DatabaseSync(db);
    try {
      const kept=previous.prepare("UPDATE tables SET data=json_set(data,'$.v',?,'$.edition',?)").run(version,storedEdition);
      expect(kept.changes).toBe(1);
    } finally { previous.close(); }
    await start({ db });
    const [a2, b2] = [await client('a', false), await client('b', false)];
    for (const c of [a2, b2]) {
      expect(c.welcome.game!.snap).toMatchObject({
        running: true, edition, rated: false, turns: [step('e2e4'), step('e7e5')],
      });
      expect(c.welcome.game!.snap).not.toHaveProperty('timing');
    }
    await play(a2, b2, 'g1f3 b8c6', 2);
    a2.send({ t: 'resign' });
    const at = (await b2.next('end')).studyAt!;
    b2.send({ t: 'betaReply', at, reply: {
      settled: 3, behind: false, enjoyed: 4, options: null, specialty: 'go', changes: [],
    } });
    expect((await b2.next('betaSaved')).ok).toBe(true);
    const summary = betaSummary(db)[edition];
    expect(summary).toMatchObject({ all: { n: 1 }, chosen: { n: 1 }, experience: { seats: 2, withReply: 1 } });
    const req = { t:'betaAgain', at, style:'reverse' } as const;
    a2.send(req);
    b2.send(req);
    const returned = await a2.next('match');
    expect(returned).toMatchObject({color:'B',snap:{rated:false,start:'chess',running:true,choose:null,edition}});
    await b2.next('match');
    await play(b2,a2,'e2e4 e7e5');
    server.close();
    await start({ db });
    const [a3,b3]=[await client('a',false),await client('b',false)];
    expect(b3.welcome.game?.color).toBe('W');
    b3.send({t:'resign'});
    await a3.next('end');
    const merged=betaSummary(db)[edition];
    expect(merged).toMatchObject({ all:{n:2}, chosen:{n:1}, reversed:{n:1}, automatic:{n:0},
      reversePairs:{returns:1, complete:1, gapPoints:null}, experience:{seats:4,withReply:1} });
    expect(merged!.reversePairs.byStart[0]).toMatchObject({mode:'chess',sets:1,secondWonBoth:1,first:{mean:0}});
    expect(JSON.stringify(merged)).not.toContain(String(at));
  } finally {
    server.close();
    for (const end of ['', '-wal', '-shm']) rmSync(db + end, { force: true });
    await start();
  }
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
  expect(list).toMatchObject([
    { me: 'B', modes: ['chess'], turns: [step('e2e4'), step('e7e5')], result: { winner: 'W', reason: 'resign' } },
  ]);
  expect(tally.chess).toEqual({ win: 0, loss: 1, draw: 0 });
});

test('合言葉の対局はレーティングが動かない。もう一度指すときも、先手を決め直す', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  a.send({ t: 'resign' });
  expect((await b.next('end')).me!.rating).toBe(1500);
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
  for (const credential of [
    token('x', { aud: 'other' }),
    token('x', { exp: 1 }),
    token('x', { iss: 'evil' }),
    `${token('x')}A`,
    'abc',
  ]) {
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
  server.close();
  await start({ crossMs: 0 });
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

// ------------------------------------------------ 公開に向けて足したもの

/** 相手を自動で探して組む。a が先に待つ。a が先手になる */
async function seek(a: Client, b: Client, mode: Mode = 'chess', time = 0) {
  a.send({ t: 'seek', time });
  a.send({ t: 'ping' });
  await a.next('pong');
  b.send({ t: 'seek', time });
  return choose(a, b, mode);
}
const OPENING = 'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6';

test('同じ所からつないだ2人の対局は、レーティングが動かない', async () => {
  const [a, b] = [await client('a', true, keyOf('a'), 'same'), await client('b', true, keyOf('b'), 'same')];
  expect((await seek(a, b)).snap.rated).toBe(false);
});

test('同じ2人のあいだでレーティングが動くのは、24時間に3局まで', async () => {
  server.close();
  await start({ wideMs: 0 });
  const [a, b] = [await client('a'), await client('b')];
  for (let i = 0; i < 4; i++) {
    const { snap } = await seek(a, b);
    expect(snap.rated).toBe(i < 3);
    await play(a, b, OPENING);
    a.send({ t: 'resign' });
    await Promise.all([a.next('end'), b.next('end')]);
  }
});

test('登録した人とゲストは、しばらく待ってから組む', async () => {
  server.close();
  await start({ crossMs: 300 });
  const [a, b] = [await client('a'), await client('b', false)];
  a.send({ t: 'seek', time: 0 });
  b.send({ t: 'seek', time: 0 });
  const at = Date.now();
  await a.next('match');
  // 組むのは、3秒ごとの見直しのとき
  expect(Date.now() - at).toBeGreaterThan(250);
});

test('相手探しで組むレーティングの差は、待つほど広がる', async () => {
  const { windowOf } = await import('../src/server');
  expect(windowOf(0)).toBe(100);
  expect(windowOf(20_000)).toBe(600);
  expect(windowOf(60_000)).toBe(Infinity);
});

test('すぐに投了するのを繰り返すと、しばらく相手を探せない', async () => {
  server.close();
  await start({ wideMs: 0 });
  const [a, b] = [await client('a'), await client('b')];
  for (let i = 0; i < 3; i++) {
    await seek(a, b);
    await play(a, b, 'e2e4 e7e5');
    a.send({ t: 'resign' });
    await Promise.all([a.next('end'), b.next('end')]);
  }
  a.send({ t: 'seek', time: 0 });
  expect((await a.next('penalty')).left).toBeGreaterThan(4 * 60_000);
  // 相手は探せる
  b.send({ t: 'seek', time: 0 });
  b.send({ t: 'leave' });
});

test('引き分けを申し込み、相手が受けると引き分けで終わる。断ることもできる', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  a.send({ t: 'draw' });
  expect(await b.next('peer')).toMatchObject({ draw: true, offered: false });
  expect(await a.next('peer')).toMatchObject({ draw: false, offered: true });
  b.send({ t: 'nodraw' });
  expect(await a.next('peer')).toMatchObject({ offered: false });
  // 断られたら、10手たつまで申し込めない
  a.send({ t: 'draw' });
  b.send({ t: 'draw' });
  expect(await a.next('peer')).toMatchObject({ draw: true });
  a.send({ t: 'draw' });
  const end = await b.next('end');
  expect(end.ended).toEqual({ reason: 'agreement', loser: null });
  b.send({ t: 'games' });
  expect((await b.next('games')).list[0]!.result).toMatchObject({ winner: null, reason: 'agreement' });
});

test('決まった言葉は、相手と観戦している人に届く', async () => {
  const [a, b, c] = [await client('a'), await client('b'), await client('c')];
  const { snap } = await seek(a, b);
  c.send({ t: 'live' });
  expect((await c.next('live')).list).toMatchObject([{ code: snap.code, turns: 0 }]);
  c.send({ t: 'watch', code: snap.code });
  expect((await c.next('watch')).snap.running).toBe(true);
  a.send({ t: 'say', phrase: 0 });
  for (const x of [a, b, c]) expect(await x.next('said')).toMatchObject({ phrase: 0 });
  await play(a, b, 'e2e4');
  expect(await c.next('turn')).toMatchObject({ n: 0 });
  b.send({ t: 'resign' });
  expect((await c.next('end')).me).toBeNull();
});

test('通報とお問い合わせは運営の画面に出て、運営は名前を戻し、アカウントを止められる', async () => {
  server.close();
  await start({ admins: ['g-boss'] });
  const [a, b] = [await client('a'), await client('b')];
  // 登録したあとに、運営の印が付く
  expect((await client('boss')).welcome.me.admin).toBe(false);
  const boss = await client('boss');
  expect(boss.welcome.me.admin).toBe(true);
  await friends(a, b);
  b.send({ t: 'report', reason: 'name' });
  expect((await b.next('contacted')).error).toBeNull();
  b.send({ t: 'contact', kind: 'bug', body: '盤が出ません', reply: '' });
  expect((await b.next('contacted')).error).toBeNull();
  await fetch(`http://${address()}/api/error`, {
    method: 'POST',
    body: JSON.stringify({ message: 'TypeError: x', where: 'app.js:1' }),
  });

  // 運営でない人には何も返さない
  a.send({ t: 'admin', op: 'overview' });
  boss.send({ t: 'admin', op: 'overview' });
  const data = await boss.next('admin');
  expect(data.reports).toMatchObject([{ by: 'bさん', reason: 'name', target: { name: 'aさん' } }]);
  expect(data.inquiries).toMatchObject([{ from: 'bさん', kind: 'bug', body: '盤が出ません' }]);
  expect(data.errors).toMatchObject([{ message: 'TypeError: x', where: 'app.js:1' }]);
  expect(data.stats).toMatchObject({ members: 3, online: 3, playing: 1 });

  const target = data.reports[0]!.target.id;
  boss.send({ t: 'admin', op: 'rename', id: target });
  expect((await a.next('account')).me).toMatchObject({ named: false, name: expect.stringMatching(/^プレイヤー\d{4}$/) });
  expect((await boss.next('admin')).reports).toEqual([]);

  boss.send({ t: 'admin', op: 'find', q: 'b' });
  const found = (await boss.next('admin')).found;
  expect(found.map((p) => p.name)).toContain('bさん');
  boss.send({ t: 'admin', op: 'ban', id: found.find((p) => p.name === 'bさん')!.id, on: true });
  await boss.next('admin');
  const ws = new WebSocket(`ws://${address()}/ws`);
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, key: keyOf('b') }));
  const [reply] = await Promise.all([
    new Promise((r) => ws.on('message', (d) => r(JSON.parse(d.toString())))),
    new Promise((r) => ws.on('close', r)),
  ]);
  expect(reply).toMatchObject({ t: 'error', code: 'banned' });
});

test('アカウントを消すと、相手の棋譜には「退会したプレイヤー」と残る', async () => {
  const [a, b] = [await client('a'), await client('b')];
  await friends(a, b);
  await play(a, b, 'e2e4 e7e5');
  // 対局中は消せない
  b.send({ t: 'delete' });
  expect((await b.next('error')).code).toBe('room');
  b.send({ t: 'resign' });
  await Promise.all([a.next('end'), b.next('end')]);
  b.send({ t: 'delete' });
  await b.next('deleted');
  await new Promise((r) => b.ws.on('close', r));
  a.send({ t: 'games' });
  expect((await a.next('games')).list[0]!.players.B).toMatchObject({ name: '退会したプレイヤー' });
  // 同じ鍵でつなぐと、新しいゲストになる
  const fresh = await client('b', false);
  expect(fresh.welcome.me).toMatchObject({ kind: 'guest', games: 0 });
});

test('合意後だけ開始と先後を抽選。再起動で抽選し直さず、2手未満の離脱も割付母数に残す', async () => {
  const db=join(tmpdir(),`frontier-assignment-${process.pid}-${Date.now()}.db`);
  const req=(at:number)=>({ t:'betaAgain',at,style:'assign' } as const);
  server.close();
  let draws=0;
  const assignedStart=():Mode=>(draws++===0?'go':'reversi');
  await start({db,assignedStart});
  try {
    const [a,b]=[await client('a',false),await client('b',false)];
    const seek={t:'seek',time:1,edition:OFFICIAL_ID} as const;
    a.send(seek); await a.next('waiting'); b.send(seek);
    await choose(a,b,'chess');
    await play(a,b,'e2e4 e7e5');
    b.send({t:'resign'});
    const at=(await a.next('end')).studyAt!;
    await b.next('end');
    a.send(req(at));
    expect(await a.next('peer')).toMatchObject({requested:'assign'});
    expect(await b.next('peer')).toMatchObject({assign:true});
    b.send({...req(at),style:'reverse'});
    expect(await a.next('peer')).toMatchObject({requested:'assign',reverse:true});
    a.send({...req(at),style:'cancel'});
    expect(await a.next('peer')).not.toHaveProperty('requested');
    b.send(req(at+1));
    expect(draws).toBe(0);
    expect(betaSummary(db)[OFFICIAL_ID]?.assignedScores.allocated).toBe(0);
    b.send(req(at));
    await a.next('peer');
    a.send(req(at));
    const first=await a.next('match');
    await b.next('match');
    expect(first).toMatchObject({color:'B',snap:{start:'go',choose:null,rated:false,running:true,edition:OFFICIAL_ID}});
    expect(draws).toBe(1);
    expect(betaSummary(db)[OFFICIAL_ID]?.assignedScores).toMatchObject({allocated:1,recorded:0,unknown:1});
    for (const [n,c] of [a,b].entries()) {
      c.send({t:'turn',n,move:{type:'place',kind:'P',at:S(n===0?'c5':'e6')}});
      await Promise.all([a.next('turn'),b.next('turn')]);
    }
    server.close();
    await start({db,assignedStart});
    const [c,d]=[await client('a',false),await client('b',false)];
    expect(c.welcome.game).toMatchObject({color:'B',snap:{start:'go',running:true}});
    d.send({t:'resign'});
    const at2=(await c.next('end')).studyAt!;
    await d.next('end');
    expect(draws).toBe(1);
    const sum=betaSummary(db)[OFFICIAL_ID]!;
    expect(sum).toMatchObject({chosen:{n:1},assigned:{n:1},reversed:{n:0},
      assignedScores:{allocated:1,unknown:0,recorded:1}});
    expect(sum.assignedScores.all.byStart[1]).toMatchObject({mode:'go',first:1,observed:{lo:1,hi:1}});
    expect(sum.assignedScores.all.observedGap).toBeNull();
    expect(sum.matchedStarts.eligibleGames).toBe(1);
    c.send(req(at2)); await d.next('peer'); d.send(req(at2));
    expect((await c.next('match')).snap.start).toBe('reversi');
    await d.next('match');
    c.send({t:'resign'});
    expect((await d.next('end')).studyAt).toBeUndefined();
    const result=betaSummary(db)[OFFICIAL_ID]!;
    expect(result.assignedScores).toMatchObject({allocated:2,recorded:1,unknown:1});
    expect(result.assignedScores.all.byStart[2]).toMatchObject({mode:'reversi',known:0,observed:{lo:0,hi:1}});
    expect(result.shorterThanTwoMoves).toContainEqual({start:'reversi',reason:'resign',n:1});
    expect(JSON.stringify(result)).not.toContain(String(at));
    expect(draws).toBe(2);
  } finally {
    server.close();
    for (const end of ['', '-wal', '-shm']) rmSync(db+end,{force:true});
    await start();
  }
},12000);
