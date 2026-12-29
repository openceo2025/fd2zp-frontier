// 一手前に変えられた全着手を再生成し、守る手の有無と2つの選び方を照合する。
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
const {gameForReplay,legalMoves,declineChange,declareChange,applyMove,mustChange,MODES}=await import('../../packages/engine/src/index.ts');
const PASS=0xc000,KEEP=PASS+1,CHESS=PASS+2;
const token=m=>m.type==='pass'?PASS:0x8000+64*'KQRBNP'.indexOf(m.kind)+m.at;
const total={n:0,original:0,keep:0,entries:0,one:0,stay:0,preempt:0,no_defense:0,no_turn:0};
function select(s,original) {
  const hold=[],shift=[];
  const c=s.turn;
  for (const m of legalMoves(s)) {
    const id=token(m);
    const dist=original===PASS||id===PASS?16:
      Math.abs((id%8)-(original%8))+Math.abs((id>>3&7)-(original>>3&7));
    const weight=Number((original>>6)!==(id>>6))*100+dist;
    const move=[id];
    let t=applyMove(s,m);
    if(t.stage==='change'){
      shift.push({state:declareChange(t,'chess'),weight,move:[id,CHESS]});
      if(mustChange(t))continue;
      t=declineChange(t);
      move.push(KEEP);
    }
    total.keep++;
    if (t.result ? t.result.winner && t.result.winner!==c : threats(t,true).wins.length) continue;
    const corners=[0,7,56,63].reduce((v,i)=>v+(t.board[i]?(t.board[i].color===c?1:-1):0),0);
    const count=new Set(legalMoves(t).flatMap(q=>q.type==='place'?[q.at]:[])).size;
    hold.push({move,weight,win:t.result?.winner===c,mobility:t.result?0:count-8*corners});
  }
  const options=hold.slice();
  if(!hold.length) {
    for(const {state,weight,move} of shift){
      total.entries++;
      const replies=legalMoves(state);
      if(replies.some(m=>applyMove(state,m).result?.reason==='checkmate')){
        total.one++;
        continue;
      }
      options.push({move,weight,win:false,mobility:replies.length});
    }
  }
  if (!options.length)return {result:'no_defense',moves:[]};
  const closest=(a,b)=>Number(b.win)-Number(a.win)||a.weight-b.weight||a.move[0]-b.move[0];
  const rank=(a,b)=>Number(b.win)-Number(a.win)||a.mobility-b.mobility||closest(a,b);
  return {result:hold.length?'stay':'preempt',moves:[options.slice().sort(closest)[0].move,options.sort(rank)[0].move]};
}

for await (const text of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const {start,edition,line,moves,result,actor,source}=JSON.parse(text);
  let s=gameForReplay(MODES[start],edition||undefined),prior=null,original=null;
  for(const item of line){
    if (s.stage==='move'){
      prior=s;
      original=item;
    }
    s=perform(s,item);
  }
  assert.ok(threats(s,true).wins.length>0,source);
  total.original++;
  const answer=prior?.mode==='reversi'?select(prior,original):{result:'no_turn',moves:[]};
  if(answer.result!=='no_turn')assert.equal(prior.turn,['W','B'][actor],source);
  assert.deepEqual(answer,{result,moves},source);
  total.n++;
  total[answer.result]++;
}
console.log(JSON.stringify(total));
