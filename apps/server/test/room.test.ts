import { describe, expect, test } from 'vitest';
import { LEGACY_CHANGE_BY, applyMove, legalMoves, parseSquare as S } from '@three-rules/engine';
import { MAX_LAG_COMPENSATION, Room } from '../src/room';

const tc = { base: 60_000, inc: 1_000, byo: 0 };
const e4 = { move: { type: 'move', from: S('e2'), to: S('e4') } } as const;
const e5 = { move: { type: 'move', from: S('e7'), to: S('e5') } } as const;

describe('フィッシャー時計', () => {
  test('使った時間を引き、1手ごとに加算する', () => {
    const r = new Room('chess', tc);
    r.begin(0);
    expect(r.play('W', 0, e4, 5_000, 0)).toMatchObject({ ok: true, clocks: { W: 56_000, B: 60_000 } });
    expect(r.play('B', 1, e5, 5_400, 0)).toMatchObject({ ok: true, clocks: { W: 56_000, B: 60_600 } });
  });

  test('通信の往復時間は持ち時間から引かない（上限あり）', () => {
    const a = new Room('chess', tc);
    a.begin(0);
    expect(a.play('W', 0, e4, 1_000, 40)).toMatchObject({ clocks: { W: 60_040 } });
    const b = new Room('chess', tc);
    b.begin(0);
    expect(b.play('W', 0, e4, 1_000, 5_000)).toMatchObject({ clocks: { W: 60_000 + MAX_LAG_COMPENSATION } });
  });

  test('往復時間より速く指しても時間は増えない', () => {
    const r = new Room('chess', tc);
    r.begin(0);
    expect(r.play('W', 0, e4, 10, 100)).toMatchObject({ clocks: { W: 61_000 } });
  });

  test('0を過ぎた手は受け付けず時間切れ負け', () => {
    const r = new Room('chess', tc);
    r.begin(0);
    expect(r.play('W', 0, e4, 60_001, 0)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(r.state.result).toMatchObject({ winner: 'B', reason: 'timeout' });
  });
});

describe('秒読み', () => {
  const byoyomi = { base: 60_000, inc: 0, byo: 30_000 };

  test('持ち時間を使い切っても、1手ごとに秒読みの時間まで使える', () => {
    const r = new Room('chess', byoyomi);
    r.begin(0);
    expect(r.play('W', 0, e4, 85_000, 0)).toMatchObject({ ok: true, clocks: { W: 0 } });
    expect(r.play('B', 1, e5, 86_000, 0)).toMatchObject({ ok: true, clocks: { W: 0, B: 59_000 } });
    const d4 = { move: { type: 'move', from: S('d2'), to: S('d4') } } as const;
    expect(r.play('W', 2, d4, 115_000, 0)).toMatchObject({ ok: true, clocks: { W: 0 } });
  });

  test('秒読みを過ぎたら時間切れ負け', () => {
    const r = new Room('chess', byoyomi);
    r.begin(0);
    expect(r.play('W', 0, e4, 90_001, 0)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(r.state.result).toMatchObject({ winner: 'B', reason: 'timeout' });
  });
});

describe('不正な手', () => {
  test('相手の手番・古い手数・非合法手を拒否し、盤面は変わらない', () => {
    const r = new Room('chess', tc);
    expect(r.play('W', 0, e4, 0, 0).ok).toBe(false); // 相手がまだいない
    r.begin(0);
    expect(r.play('B', 0, e5, 1, 0).ok).toBe(false);
    expect(r.play('W', 1, e4, 1, 0).ok).toBe(false);
    expect(r.play('W', 0, { move: { type: 'move', from: S('e2'), to: S('e5') } }, 1, 0).ok).toBe(false);
    expect(r.play('W', 0, { ...e4, change: 'reversi' }, 1, 0).ok).toBe(false); // チェスの次は囲碁
    expect(r.turns).toHaveLength(0);
    expect(r.play('W', 0, e4, 1, 0).ok).toBe(true);
  });
});

describe('ルールチェンジ', () => {
  test('旧期限の35手目に変更可能でも、使わずに続けられる', () => {
    const r = new Room('chess', tc);
    r.begin(0);
    r.play('W', 0, { ...e4, change: 'go' }, 0, 0);
    while (r.turns.length <= LEGACY_CHANGE_BY) {
      const places = legalMoves(r.state).filter((m) => m.type === 'place' && m.kind === 'P');
      const due = r.turns.length === LEGACY_CHANGE_BY; // この手が、囲碁の35手目
      const move = due
        ? places.find((m) => applyMove(r.state, m).stage === 'change')! // リバーシに変えられる場所
        : places[(r.turns.length * 74) % places.length]!;
      if (due) expect(move).toBeDefined();
      expect(r.play(r.state.turn, r.turns.length, { move }, 0, 0).ok).toBe(true);
    }
    expect(r.state.mode).toBe('go');
    expect(r.turns.map((t) => t.change).filter(Boolean)).toEqual(['go']);
    expect(new Room('chess', tc, r.turns, r.clocks, r.state.edition, r.timing(0)).state).toEqual(r.state);
  });
});
