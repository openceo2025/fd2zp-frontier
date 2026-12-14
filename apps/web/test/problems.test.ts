import { describe, expect, it } from 'vitest';
import { BETA1_ID, parseSquare } from '@three-rules/engine';
import { problems, problemIndex, startPosition, tryPlacement, winningSquares } from '../src/study/problems';
import { notation } from '../src/study/mate';

describe('β1で詰む全100局面', () => {
  it('どの問題にも移れ、範囲外の指定で止まらない', () => {
    expect(problems).toHaveLength(100);
    expect(problems.map(p=>p.history)).toHaveLength(new Set(problems.map(p=>p.history)).size);
    expect(['1','93','100','101','4.2','-1','','a',null].map(problemIndex)).toEqual([0,92,99,0,0,0,0,0,0]);
  });

  it('原譜と全ての正解をWebの盤で再生できる', {timeout:30000}, () => {
    for (const q of problems) {
      const start=startPosition(q);
      expect(start.edition).toBe(BETA1_ID);
      expect(start.log).toHaveLength(q.ply-1);
      const lines=winningSquares(q).map(at=>tryPlacement(start,at));
      expect(lines.every(x=>x && !x.refutation && x.replies.every(y=>y.mates.length>0))).toBe(true);
      expect(Math.min(...lines.map(x=>x!.replies.length))).toBe(q.minReplies);
      expect(tryPlacement(start,start.board.findIndex(x=>!!x))).toBeNull();
    }
  });

  it('93問目は黒番。どちらの応手にもナイト昇格だけが詰みになる', () => {
    const q=problems[92]!;
    expect(q.history.startsWith('c143962da')).toBe(true);
    const start=startPosition(q);
    expect(start.turn).toBe('B');
    const line=tryPlacement(start,parseSquare('g2'))!;
    expect(line.replies.map(r=>notation(r.move)).sort()).toEqual(['d2–e3','f2–e3']);
    expect(line.replies.map(r=>r.mates.map(notation))).toEqual([['g2–f1=N'],['g2–f1=N']]);
    expect(q.attempts.some(a=>a.choice==='found')).toBe(false);
  });
});
