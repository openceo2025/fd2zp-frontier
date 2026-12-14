import { describe, expect, it } from 'vitest';
import { canPass, mustChange, phasePly, placementTargets, squareName } from '@three-rules/engine';
import { deadlineStart, tryDeadline } from '../src/study/deadline';

describe('35手目の罠', () => {
  it('実戦を再生し、全ての合法手で強制・延期とスコアを照合する', () => {
    const s=deadlineStart();
    expect(s.edition).toBeUndefined();
    expect(s.log).toHaveLength(55);
    expect(phasePly(s)).toBe(34);
    expect(mustChange(s)).toBe(true);
    expect(canPass(s)).toBe(true);
    const names=[...placementTargets(s).map(squareName),'pass'];
    expect(names).toHaveLength(9);
    const attempts=names.map(m=>tryDeadline(s,m)!);
    expect(attempts.filter(v=>v.row.forced).map(v=>[v.row.play,v.row.margin]))
      .toEqual([['e3',-44],['d4',-42],['e5',-46],['b8',-34],['pass',-46]]);
    for (const v of attempts) {
      if (v.row.forced) expect(v.frames.at(-1)!.result?.winner).toBe('W');
      else if (!v.canFinish) expect(v.white.length).toBeGreaterThan(0);
    }
    const win=attempts.filter(v=>v.canFinish);
    expect(win).toHaveLength(1);
    expect(win[0]!.row.play).toBe('b2');
    expect(win[0]!.frames[2]!.result).toEqual({reason:'goScore',mode:'go',winner:'B',score:{B:35,W:29.5}});
    expect(tryDeadline(s,'h4')).toBeNull();
    expect(s.log).toHaveLength(55);
  });
});
