import { expect, test } from 'vitest';
import { Store, newRating, rankOf } from '../src/store';

test('段級位は10級から始まり、九段まで上がる', () => {
  expect([1400, 1500, 1519, 1520, 1699, 1700, 1750, 2100, 2500].map(rankOf)).toEqual([
    '10級', '10級', '10級', '9級', '1級', '初段', '二段', '九段', '九段',
  ]);
});

test('レーティングは、強い相手に勝つほど大きく上がる', () => {
  expect(newRating(1500, 1500, 1, 0)).toBe(1520);
  expect(newRating(1500, 1500, 0.5, 0)).toBe(1500);
  expect(newRating(1500, 1900, 1, 0)).toBe(1536);
  expect(newRating(1900, 1500, 0, 20)).toBe(1882);
});

test('段級位は下がらず、対局は20局ずつ新しい順に読める', () => {
  const store = new Store();
  const [a, b] = [store.login('a'), store.login('b')];
  expect(store.login('a')).toBe(a);
  const finish = (winner: 'W' | 'B') => {
    const players = { W: store.profile(a), B: store.profile(b) };
    store.finish({ W: a, B: b }, { modes: ['go'], turns: [], players, result: { winner, reason: 'goScore', mode: 'go' } }, true);
  };
  for (let i = 0; i < 5; i++) finish('W');
  const best = store.profile(a);
  for (let i = 0; i < 20; i++) finish('B');
  expect(store.profile(a).rating).toBeLessThan(best.rating);
  expect(store.profile(a).rank).toBe(best.rank);

  const first = store.games(a);
  expect(first).toMatchObject({ more: true, tally: { go: { win: 5, loss: 20, draw: 0 } } });
  const rest = store.games(a, first.list.at(-1)!.at);
  expect([first.list.length, rest.list.length, rest.more]).toEqual([20, 5, false]);
  expect(rest.list.at(-1)!.at).toBeLessThan(rest.list[0]!.at);
});
