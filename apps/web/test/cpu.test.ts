import { describe, expect, it, vi } from 'vitest';
import type { Move } from '@three-rules/engine';
import { MODES, applyMove, diagramForReplay, legalMoves, mustChange, newGame, parseSquare, playTurn } from '@three-rules/engine';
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

  it('旧版の再現。読み始めに時間を使い切っても、期限で強制される変更を返す', () => {
    const e = '........';
    const s = diagramForReplay(['.......k', e, e, '...pP...', '...Pp...', e, e, 'K.......'], {
      mode:'reversi', modes:['go','reversi'], changedBy:['B'], turn:'W', ply:35,
      reserves:{ W:{ K:0 }, B:{ K:0 } },
    });
    expect(mustChange(s)).toBe(true);
    expect(legalMoves(s).every(m => applyMove(s, m).stage === 'change')).toBe(true);
    const now = vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(1000);
    try {
      const t = think(s);
      expect(t.change).toBe('chess');
      expect(playTurn(s, t.move, t.change).mode).toBe('chess');
      // 同じ期限でも、両王が隣り合っている盤は切り替えない。
      const blocked = diagramForReplay([e, e, e, '...pP...', '...Pp...', e, e, 'Kk......'], {
        mode:'reversi', modes:['go','reversi'], changedBy:['B'], turn:'W', ply:35,
        reserves:{ W:{ K:0 }, B:{ K:0 } },
      });
      now.mockReturnValueOnce(0);
      const still = think(blocked);
      expect(still.change).toBeUndefined();
      expect(playTurn(blocked, still.move, still.change).mode).toBe('reversi');
    } finally {
      now.mockRestore();
    }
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
