import { expect, test } from 'vitest';
import { choice, firstIndex, puzzles, walk } from '../src/study/double';
import { check, turns, couldWinWithoutChanging } from './proof';

test('切り札の二択。15問の両側から勝ちが強制され、受け手の宣言・パス・昇格も網羅する',()=>{
  expect(puzzles).toHaveLength(15);
  const bases=new Set<string>();
  let count=0;
  for(const q of puzzles) {
    const {position,paths,winners,answer}=choice(q);
    bases.add(JSON.stringify([position.turn,position.board.map(d=>d?[d.color,d.kind]:null)]));
    expect(q.variant).toBe(answer);
    for(const k of [0,1] as const) {
      count+=check(paths[k],winners[k]!);
      expect(walk(paths[k],[0])[1]).toBe(paths[k].moves[0]!.to);
    }
    if (answer!==0) {
      const block=q.routes[1].refute!;
      const t=Array.from(turns(paths[1].state)).find(m=>m.tokens.join(',')===block.join(','));
      expect(t).toBeDefined();
      expect(couldWinWithoutChanging(t!.state,position.turn,3)).toBe(false);
    }
  }
  expect(bases.size).toBe(puzzles.length);
  expect(count).toBe(121);
},30000);

test('切り札の二択の番号、裏付けと異なる答え、不完全な終局',()=>{
  expect(firstIndex(null)).toBe(0);
  expect(firstIndex('15')).toBe(14);
  expect(firstIndex('16')).toBe(0);
  const q=puzzles[0]!;
  expect(()=>choice({...q,variant:0})).toThrow();
  expect(()=>choice({...q,routes:[{winner:0,paths:[[]]},q.routes[1]]})).toThrow();
});
