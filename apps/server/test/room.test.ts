import { describe, expect, test } from 'vitest';
import { parseSquare as S } from '@three-rules/engine';
import { MAX_LAG_COMPENSATION, Room } from '../src/room';

const tc = { base: 60_000, inc: 1_000, byo: 0 };
const e4 = { move: { type: 'move', from: S('e2'), to: S('e4') } } as const;
const e5 = { move: { type: 'move', from: S('e7'), to: S('e5') } } as const;

describe('フィッシャー時計', () => {
  test('使った時間を引き、1手ごとに加算する', () => {
    const r = new Room('T', 'chess', tc);
    r.begin(0);
    expect(r.play('W', 0, e4, 5_000, 0)).toMatchObject({ ok: true, clocks: { W: 56_000, B: 60_000 } });
    expect(r.play('B', 1, e5, 5_400, 0)).toMatchObject({ ok: true, clocks: { W: 56_000, B: 60_600 } });
  });

  test('通信の往復時間は持ち時間から引かない（上限あり）', () => {
    const a = new Room('T', 'chess', tc);
    a.begin(0);
    expect(a.play('W', 0, e4, 1_000, 40)).toMatchObject({ clocks: { W: 60_040 } });
    const b = new Room('T', 'chess', tc);
    b.begin(0);
    expect(b.play('W', 0, e4, 1_000, 5_000)).toMatchObject({ clocks: { W: 60_000 + MAX_LAG_COMPENSATION } });
  });

  test('往復時間より速く指しても時間は増えない', () => {
    const r = new Room('T', 'chess', tc);
    r.begin(0);
    expect(r.play('W', 0, e4, 10, 100)).toMatchObject({ clocks: { W: 61_000 } });
  });

  test('0を過ぎた手は受け付けず時間切れ負け', () => {
    const r = new Room('T', 'chess', tc);
    r.begin(0);
    expect(r.play('W', 0, e4, 60_001, 0)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(r.state.result).toMatchObject({ winner: 'B', reason: 'timeout' });
  });
});

describe('秒読み', () => {
  const byoyomi = { base: 60_000, inc: 0, byo: 30_000 };

  test('持ち時間を使い切っても、1手ごとに秒読みの時間まで使える', () => {
    const r = new Room('T', 'chess', byoyomi);
    r.begin(0);
    expect(r.play('W', 0, e4, 85_000, 0)).toMatchObject({ ok: true, clocks: { W: 0 } });
    expect(r.play('B', 1, e5, 86_000, 0)).toMatchObject({ ok: true, clocks: { W: 0, B: 59_000 } });
    const d4 = { move: { type: 'move', from: S('d2'), to: S('d4') } } as const;
    expect(r.play('W', 2, d4, 115_000, 0)).toMatchObject({ ok: true, clocks: { W: 0 } });
  });

  test('秒読みを過ぎたら時間切れ負け', () => {
    const r = new Room('T', 'chess', byoyomi);
    r.begin(0);
    expect(r.play('W', 0, e4, 90_001, 0)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(r.state.result).toMatchObject({ winner: 'B', reason: 'timeout' });
  });
});

describe('不正な手', () => {
  test('相手の手番・古い手数・非合法手を拒否し、盤面は変わらない', () => {
    const r = new Room('T', 'chess', tc);
    expect(r.play('W', 0, e4, 0, 0).ok).toBe(false); // 相手がまだいない
    r.begin(0);
    expect(r.play('B', 0, e5, 1, 0).ok).toBe(false);
    expect(r.play('W', 1, e4, 1, 0).ok).toBe(false);
    expect(r.play('W', 0, { move: { type: 'move', from: S('e2'), to: S('e5') } }, 1, 0).ok).toBe(false);
    expect(r.play('W', 0, { ...e4, change: 'go' }, 1, 0).ok).toBe(false); // ルールチェンジは20手目から
    expect(r.turns).toHaveLength(0);
    expect(r.play('W', 0, e4, 1, 0).ok).toBe(true);
  });
});
