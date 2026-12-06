import { expect, test } from 'vitest';
import { FRESH, rate } from '../src/glicko';
import { Store } from '../src/store';

test('レーティング（Glicko-2）: 初めは大きく動き、強い相手に勝つほど上がる', () => {
  const win = rate(FRESH, FRESH, 1);
  // Glickman の論文と同じ式。1500・350 どうしで勝つと約1662
  expect(win.r).toBeCloseTo(1662.3, 0);
  expect(win.rd).toBeLessThan(FRESH.rd);
  expect(rate(FRESH, FRESH, 0.5).r).toBeCloseTo(1500, 5);
  const settled = { r: 1500, rd: 60, vol: 0.06 };
  const strong = { r: 1900, rd: 60, vol: 0.06 };
  expect(rate(settled, strong, 1).r - 1500).toBeGreaterThan(rate(settled, settled, 1).r - 1500);
  // 対局を重ねた人は、あまり動かない
  expect(rate(settled, settled, 1).r - 1500).toBeLessThan(win.r - 1500);
});

const store = () => new Store();

test('ゲストはレーティングを持たず、Googleで登録すると付く。成績は引き継ぐ', () => {
  const s = store();
  const a = s.login('a'.repeat(32));
  expect(s.account(a)).toMatchObject({ kind: 'guest', rating: null, named: false });
  expect(s.account(a).name).toMatch(/^ゲスト\d{4}$/);
  expect(s.setName(a, 'たろう')).toMatch(/ログイン/);
  expect(s.linkGoogle(a, 'a'.repeat(32), 'g-a')).toBe('linked');
  expect(s.linkGoogle(a, 'a'.repeat(32), 'g-a')).toBe('same');
  expect(s.account(a)).toMatchObject({ kind: 'member', rating: 1500, games: 0, named: false });
});

test('別の端末から同じGoogleアカウントで入ると、その端末も同じアカウントになる', () => {
  const s = store();
  const [k1, k2] = ['1'.repeat(32), '2'.repeat(32)];
  const a = s.login(k1);
  s.linkGoogle(a, k1, 'g');
  s.setName(a, 'たろう');
  const guest = s.login(k2);
  expect(s.linkGoogle(guest, k2, 'g')).toBe('switched');
  expect(s.login(k2)).toBe(a);
  // 登録済みの端末で、別のGoogleアカウントに入ると、新しいアカウントになる
  expect(s.linkGoogle(a, k1, 'h')).toBe('switched');
  const b = s.login(k1);
  expect(b).not.toBe(a);
  expect(s.account(b)).toMatchObject({ kind: 'member', named: false });
});

test('アカウント名は決まりに合うものだけで、ほかの人と同じ名前は使えない', () => {
  const s = store();
  const [a, b] = [s.login('a'.repeat(32)), s.login('b'.repeat(32))];
  s.linkGoogle(a, 'a'.repeat(32), 'ga');
  s.linkGoogle(b, 'b'.repeat(32), 'gb');
  expect(s.setName(a, 'Taro_01')).toBeNull();
  expect(s.account(a)).toMatchObject({ name: 'Taro_01', named: true });
  expect(s.setName(b, 'ｔａｒｏ＿０１')).toMatch(/使われています/);
  expect(s.setName(b, 'TARO-01')).toMatch(/使われています/);
  expect(s.setName(a, 'Taro_01')).toBeNull();
});

test('レーティングは登録した人どうしの対局で動き、対局は20局ずつ新しい順に読める', () => {
  const s = store();
  const [a, b] = [s.login('a'.repeat(32)), s.login('b'.repeat(32))];
  expect(s.members(a, b)).toBe(false);
  s.linkGoogle(a, 'a'.repeat(32), 'ga');
  s.linkGoogle(b, 'b'.repeat(32), 'gb');
  expect(s.members(a, b)).toBe(true);
  const finish = (winner: 'W' | 'B') => {
    const players = { W: s.profile(a), B: s.profile(b) };
    s.finish({ W: a, B: b }, { modes: ['go'], turns: [], players, result: { winner, reason: 'goScore', mode: 'go' } }, true);
  };
  for (let i = 0; i < 5; i++) finish('W');
  expect(s.profile(a)).toMatchObject({ games: 5 });
  expect(s.profile(a).rating!).toBeGreaterThan(1600);
  for (let i = 0; i < 20; i++) finish('B');
  expect(s.profile(a).rating!).toBeLessThan(s.profile(b).rating!);

  const first = s.games(a);
  expect(first).toMatchObject({ more: true, tally: { go: { win: 5, loss: 20, draw: 0 } } });
  const rest = s.games(a, first.list.at(-1)!.at);
  expect([first.list.length, rest.list.length, rest.more]).toEqual([20, 5, false]);
  expect(rest.list.at(-1)!.at).toBeLessThan(rest.list[0]!.at);
});
