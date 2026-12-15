// Web版で、着手から解答の終局まで、受けの手と変更を省かずに再確認する。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
const hooks = registerHooks({resolve(id,context,next){
  if (id==='@three-rules/engine') return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if (id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,context);
}});
export const { newGame, playTurn, legalMoves, BETA1, inCheck, applyMove, declineChange, declareChange, nextMode, mustChange, opposite } =
  await import('../../packages/engine/src/index.ts');
export const { deepen, initialReading } = await import('../../packages/engine/src/reading.ts');
export const { compareTwins } = await import('../../apps/web/src/study/kind-pair.ts');
export const { perform }=await import('../../apps/web/src/study/read.ts');
export const { token } = await import('../../apps/web/src/study/study-move.ts');
hooks.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
export const base = new URL('../reports/frontier-next/',import.meta.url);

export function children(s) {
  return legalMoves(s).flatMap(move=>{
    const a = applyMove(s,move);
    if (a.stage!=='change') return [{move}];
    const to = nextMode(a);
    return mustChange(a) ? [{move,change:to}] : [{move},{move,change:to}];
  });
}
// 短手数の解だけでなく、相手の合法な応手がすべて証明木に載っていることを検査。
export function check(root,winner) {
  let r = initialReading();
  while (r.clear<4 && !r.win && !r.limited) r = deepen(root,r,2000000);
  assert.equal(r.win?.by,winner);
  let paths=0;
  const pair = q=>[token(q.move),q.change??null];
  const walk = (s,moves,d)=>{
    if (s.result) {
      assert.equal(moves.length,0);
      assert.equal(s.result.winner,winner);
      paths++;
      return;
    }
    assert.ok(moves.length && d>0);
    const legal = children(s).map(pair);
    for (const q of moves) assert.ok(legal.some(a=>a[0]===pair(q)[0] && a[1]===pair(q)[1]));
    if (s.turn!==winner) assert.deepEqual(moves.map(pair).sort(),legal.sort());
    for (const q of moves) walk(playTurn(s,q.move,q.change),q.next,d-1);
  };
  walk(root,r.win.moves,r.win.plies);
  return {proof:r.win,paths,checked:r.checked};
}
