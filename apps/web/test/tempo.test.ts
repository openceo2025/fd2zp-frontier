import { expect, test } from 'vitest';
import { atNumber, solution, tempoCases, timingLines } from '../src/study/tempo';

test('β1の18問は異なる盤で、全54本が本当に終局し、選択が勝敗と合う',()=>{
  const boards = new Set<string>();
  const counts=[0,0,0];
  for (const q of tempoCases) {
    const { position, lines }=timingLines(q);
    boards.add(position.board.map(x=>x?.color??'.').join(''));
    const wins=lines.map(l=>l.at(-1)!.result!.winner===position.turn);
    expect(wins[0]||wins[1]).toBe(true);
    expect(wins[2] && !wins[1]).toBe(false);
    const pick=solution(q);
    expect(pick).toBe(wins[0] && wins[1] ? 2 : wins[0] ? 0 : 1);
    counts[pick]++;
    for (const l of lines) {
      expect(l.at(-1)!.result).toBeTruthy();
      for (const [i,s] of l.entries()) {
        expect(s.log.length).toBe(q.ply+i);
        expect(s.edition).toBe('frontier-b1');
      }
    }
    if (q.fork) {
      const [b,c]=lines.slice(1);
      for (let j=0;j<q.fork;j++) expect(b[j].log).toEqual(c[j].log);
      expect(b[q.fork].board).toEqual(c[q.fork].board);
      expect(b[q.fork].mode).toBe('reversi');
      expect(c[q.fork].mode).toBe('go');
      expect(wins.slice(1)).toEqual([true,false]);
    }
  }
  expect(counts).toEqual([6,6,6]);
  expect(boards.size).toBe(18);
});
test('出題番号、配信AIとの比較、得点の異なる3枝の検証',()=>{
  for (const v of [undefined,null,'-1','1.5','19','a','']) expect(atNumber(v)).toBe(0);
  expect(atNumber('18')).toBe(17);
  expect(tempoCases[0].estimates).toEqual([true,true,true]);
  expect(tempoCases[0].results).toEqual([0,1,-1]);
  expect(()=>timingLines({...tempoCases[0],results:[1,1,-1]})).toThrow();
});
