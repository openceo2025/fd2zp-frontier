import { describe, expect, it } from 'vitest';
import type { Move } from '@three-rules/engine';
import { MODES, newGame, parseSquare, playTurn } from '@three-rules/engine';
import { think } from '../src/game/cpu';

const move = (from: string, to: string): Move => ({ type: 'move', from: parseSquare(from), to: parseSquare(to) });

describe('CPU', () => {
  it.each(MODES)('%s から始めて、指せる手だけで終局まで進む', { timeout: 60_000 }, (start) => {
    let s = newGame(start);
    while (!s.result) {
      const t = think(s);
      s = playTurn(s, t.move, t.change);
      expect(s.log.at(-1)!.change?.to).toBe(t.change); // 期限の手でも、変えることを自分で宣言する
    }
    expect(s.stage).toBe('over');
  });

  it('1手で詰むときは詰ませる', () => {
    const opening = [move('f2', 'f3'), move('e7', 'e5'), move('g2', 'g4')];
    const s = opening.reduce((x, m) => playTurn(x, m), newGame('chess'));
    expect(think(s).move).toMatchObject(move('d8', 'h4'));
  });

  it('囲碁で、パスすれば勝ちならパスする', () => {
    const stone: Move = { type: 'place', at: parseSquare('d4'), kind: 'P' };
    const s = playTurn(playTurn(newGame('go'), stone), { type: 'pass' });
    expect(think(s)).toEqual({ move: { type: 'pass' } });
  });
});
