// 独立のTypeScript版で10手目の盤から、全ての11手目と応手の分類を照合する。
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

registerHooks({resolve(id,ctx,next){
  if(id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,ctx);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {newGame,legalMoves,applyMove,SIX_ENTRY_ID}=await import('@three-rules/engine');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
let samples=0,actions=0,replies=0;
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const {prefix,expected}=JSON.parse(line);
  assert.equal(prefix.length,10);
  const s=prefix.reduce(perform,newGame('reversi',SIX_ENTRY_ID));
  const rows=[];
  for(const move of legalMoves(s)){
    const state=applyMove(s,move);
    assert.notEqual(state.stage,'change');
    const row=[token(move),0,0,0,0];
    for(const answer of state.result?[]:legalMoves(state)){
      const t=applyMove(state,answer);
      row[1]++;
      if(t.stage==='change') row[2]++;
      else if(t.result) row[3]++;
      else if(legalMoves(t).some(next=>applyMove(t,next).stage==='change')) row[4]++;
    }
    actions++;
    replies+=row[1];
    rows.push(row);
  }
  const byToken=(a,b)=>a[0]-b[0];
  assert.deepEqual(rows.sort(byToken),expected.sort(byToken));
  samples++;
}
console.log(JSON.stringify({samples,actions,replies}));
