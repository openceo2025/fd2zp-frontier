// AIで実際に指した棋譜。実装の異なるWeb版に決定を一つずつ渡し、終局と点差を照合する。
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
registerHooks({resolve(path,ctx,next){
  if (path.startsWith('./')&&!path.endsWith('.ts')) path+='.ts';
  return next(path,ctx);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {gameForReplay,applyMove,declareChange,declineChange,trialSettings}=await import('../../packages/engine/src/index.ts');
const modes=['chess','go','reversi'];
const reasons=['','kingCapture','checkmate','stalemate','threefold','fiftyMove',
  'insufficientMaterial','goScore','reversiCount'];
const k='KQRBNP', pass=0xc000;
function step(s,m) {
  if(m===pass+1) return declineChange(s);
  if(m>=pass+2) {
    assert.ok(m<pass+5);
    return declareChange(s,modes[m-pass-2]);
  }
  if(m===pass) return applyMove(s,{type:'pass'});
  if(m&0x8000) return applyMove(s,{type:'place',kind:k[(m>>6)&7],at:m&63});
  return applyMove(s,{type:'move',from:m&63,to:(m>>6)&63,...(m>>12 && {promotion:k[m>>12]})});
}
const totals={};
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const [name,edition,block,index,start,result,reason,final,phases,plies,diff,moves]=JSON.parse(line);
  const t=totals[name]??={games:0,decisions:0,plies:0,cut:0,score:0,byMode:[0,0,0],whiteHalf:[0,0,0]};
  if (edition) assert.equal(trialSettings(edition).id,edition);
  let s=gameForReplay(modes[start],edition||undefined);
  let i=0;
  try{
    for (const m of moves) {
      s=step(s,m);
      i++;
    }
    assert.equal(s.log.length,plies);
    assert.equal(s.modes.length,phases);
    assert.equal(s.mode,modes[final]);
    if(reason===9) {
      assert.equal(plies,400);
      assert.equal(s.result,null);
      t.cut++;
    } else {
      assert.equal(s.stage,'over');
      const first=start===0?'W':'B';
      assert.equal(s.result.winner,result===0?null:result===1?first:first==='W'?'B':'W');
      assert.equal(s.result.reason,reasons[reason]);
      assert.equal(s.result.mode,modes[final]);
      t.byMode[final]++;
      if(final!==0) {
        const v=s.result.score.W-s.result.score.B;
        assert.equal(v,diff);
        if(final===1&&v===.5) t.whiteHalf[start]++;
        t.score++;
      }
    }
    t.games++;t.decisions+=i;t.plies+=plies;
  } catch(e) {
    console.error(JSON.stringify({name,edition,block,index,decision:i,move:moves[i],stage:s.stage,mode:s.mode,
      expected:[result,reason,final,phases,plies,diff],actual:s.result}));
    throw e;
  }
}
console.log(JSON.stringify(totals));
