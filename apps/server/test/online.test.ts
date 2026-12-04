import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseSquare as S } from '@three-rules/engine';
import type { ClientMessage, ServerMessage } from '@three-rules/protocol';
import { WebSocket } from 'ws';
import { createGameServer } from '../src/server';

let server: ReturnType<typeof createGameServer>;
let url: string;

beforeEach(async () => {
  server = createGameServer();
  await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
  url = `ws://127.0.0.1:${(server.http.address() as AddressInfo).port}/ws`;
});
afterEach(() => server.close());

async function client() {
  const ws = new WebSocket(url);
  const queue: ServerMessage[] = [];
  const waiting: (() => void)[] = [];
  ws.on('message', (d) => {
    queue.push(JSON.parse(d.toString()));
    waiting.splice(0).forEach((f) => f());
  });
  await new Promise((r) => ws.on('open', r));
  return {
    ws,
    send: (m: ClientMessage) => ws.send(JSON.stringify(m)),
    /** 指定した種類の次のメッセージを待つ（間の別の種類は読み飛ばす） */
    async next<T extends ServerMessage['t']>(t: T): Promise<Extract<ServerMessage, { t: T }>> {
      for (;;) {
        const i = queue.findIndex((m) => m.t === t);
        if (i >= 0) return queue.splice(0, i + 1).at(-1) as Extract<ServerMessage, { t: T }>;
        await new Promise<void>((r) => waiting.push(r));
      }
    },
  };
}

const tc = { base: 60_000, inc: 1_000, byo: 0 };
/** チェスの20手。最後の手といっしょにルールを変えられる */
const MOVES = 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3 c6b8 d2d4 b8d7';

test('合言葉で参加し、着手とルールチェンジが相手に届く', async () => {
  const a = await client();
  const b = await client();
  a.send({ t: 'create', start: 'chess', tc });
  const ja = await a.next('joined');
  expect(ja.color).toBe('W');
  b.send({ t: 'join', code: ja.snap.code });
  expect((await b.next('joined')).color).toBe('B');
  await a.next('begin');

  for (const [n, m] of MOVES.split(' ').entries()) {
    const turn = {
      n,
      move: { type: 'move', from: S(m.slice(0, 2)), to: S(m.slice(2)) },
      ...(n === 19 && ({ change: 'go' } as const)),
    } as const;
    (n % 2 ? b : a).send({ t: 'turn', ...turn });
    // 指した本人にも、受け付けた知らせが届く
    expect(await a.next('turn')).toMatchObject(turn);
    expect(await b.next('turn')).toMatchObject(turn);
  }
});

test('切断しても合言葉と鍵で対局に戻れる。3人目は入れない', async () => {
  const a = await client();
  const b = await client();
  const c = await client();
  a.send({ t: 'create', start: 'go', tc });
  const ja = await a.next('joined');
  b.send({ t: 'join', code: ja.snap.code });
  const jb = await b.next('joined');
  c.send({ t: 'join', code: ja.snap.code });
  expect((await c.next('error')).code).toBe('full');

  await a.next('begin');
  a.send({ t: 'turn', n: 0, move: { type: 'place', at: S('d4'), kind: 'P' } });
  await b.next('turn');
  b.ws.terminate();
  expect((await a.next('peer')).online).toBe(false);
  const b2 = await client();
  b2.send({ t: 'resume', code: ja.snap.code, token: 'wrong' });
  expect((await b2.next('error')).code).toBe('notFound');
  b2.send({ t: 'resume', code: ja.snap.code, token: jb.token });
  expect((await b2.next('joined')).snap.turns).toHaveLength(1);
  expect((await a.next('peer')).online).toBe(true);
});

test('おかしな通信を送っても対局は続く', async () => {
  const a = await client();
  a.ws.send('{"t":"turn","n":0,"move":{"type":"place","at":999,"kind":"P"}}');
  expect((await a.next('error')).code).toBe('bad');
  a.ws.send('not json');
  expect((await a.next('error')).code).toBe('bad');
  a.send({ t: 'create', start: 'go', tc });
  expect((await a.next('joined')).snap.running).toBe(false);
});
