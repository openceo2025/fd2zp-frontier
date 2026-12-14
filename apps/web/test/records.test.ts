import { expect, test } from 'vitest';
import type { Mode, Move } from '@three-rules/engine';
import { parseSquare as S } from '@three-rules/engine';
import type { GameRecord, Turn } from '@three-rules/protocol';
import { replay } from '../src/records';

const record = (modes: Mode[], turns: Turn[]) => ({ modes, turns }) as GameRecord;
const knight = (from: string, to: string): Turn => ({ move: { type: 'move', from: S(from), to: S(to) } });
const pass: Move = { type: 'pass' };

test('v1.2 までの棋譜も、記録のとおりに最後まで再生する', () => {
  // いまは変えられない向き（チェス→リバーシ）
  const old = replay(record(['chess', 'reversi'], [{ ...knight('g1', 'f3'), change: 'reversi' }, { move: pass }]));
  expect(old.map((s) => s.mode)).toEqual(['chess', 'reversi', 'reversi']);

  // 2番目の囲碁を、期限の35手を過ぎても変えていない
  const stones: Turn[] = Array.from({ length: 45 }, (_, i) => ({
    move: i % 2 ? pass : { type: 'place', at: S('a4') + (i >> 1), kind: 'P' },
  }));
  const long = replay(record(['chess', 'go'], [{ ...knight('g1', 'f3'), change: 'go' }, ...stones]));
  expect(long).toHaveLength(47);
  expect(long.at(-1)!.mode).toBe('go');
});
