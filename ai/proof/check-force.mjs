// Web版の手生成で、仕掛ける側と一手前の守備側を独立に照合する。
import { registerHooks } from 'node:module';
import { setPriority,constants } from 'node:os';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

registerHooks({resolve(id,ctx,next) {
  if (id==='@three-rules/engine') return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,ctx);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {threats}=await import('../../apps/web/src/study/guard.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {gameForReplay,legalMoves,declineChange,applyMove,mustChange,MODES}=await import('../../packages/engine/src/index.ts');
const total={};
for await(const input of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const {key,edition,source,start,history,expected,checkPrevious}=JSON.parse(input);
  let state=gameForReplay(MODES[start],edition||undefined),prior=null;
  for(const item of history){
    if(state.stage==='move')prior=state;
    state=perform(state,item);
  }
  const t=total[key]??={positions:0,mate:0,defense:0,defenseMoves:0,legal:0};
  assert.equal(state.mode,'reversi');
  assert.equal(state.stage,'move');
  const {wins,declarations}=threats(state);
  assert.equal(declarations,expected.legal,source);
  assert.equal(wins.length,expected.force,source);
  const locations=new Set();
  for(const w of wins) {
    const a=w.entry.log.at(-1).move;
    locations.add(a.type==='pass'?64:a.at);
  }
  assert.equal(locations.size,expected.squares,source);
  t.legal+=declarations;
  t.mate+=wins.length;
  t.positions++;
  if(!checkPrevious)continue;
  assert.ok(prior && prior.mode==='reversi' && expected.prev===1);
  const spots=new Set();
  let options=0,escape=0,preempt=0;
  for(const m of legalMoves(prior)) {
    let placed=applyMove(prior,m);
    if(placed.stage==='change'){
      preempt++;
      if(mustChange(placed))continue;
      placed=declineChange(placed);
    }
    options++;
    if(placed.result?(!placed.result.winner||placed.result.winner===prior.turn):!threats(placed,true).wins.length){
      escape++;
      spots.add(m.type==='pass'?64:m.at);
    }
  }
  t.defense++;
  t.defenseMoves+=options;
  assert.deepEqual([options,escape,preempt,spots.size],
    [expected.options,expected.escape,expected.preempt,expected.escape_squares],source);
}
console.log(JSON.stringify(total));
