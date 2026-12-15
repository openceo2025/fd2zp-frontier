// 65手目の宣言を伏せ、白の応手は一つずつ強制。詰みは全ての昇格を許して採点する。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hooks=registerHooks({resolve(id,context,next){
  if(id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {newGame,playTurn,legalMoves,BETA1,applyMove,declineChange,declareChange}=await import('../../packages/engine/src/index.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
hooks.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
const base=new URL('../reports/frontier-next/',import.meta.url);
const path=new URL('reserve-pure-checked.json',base);
const book=JSON.parse(readFileSync(path,'utf8'));
assert.deepEqual(book.trial,BETA1);
const hash=x=>createHash('sha256').update(Buffer.from(x)).digest('hex');
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const kind=k=>'KQRBNP'.indexOf(k);
const code=m=>m.type==='pass'?0xc000:m.type==='place'?0x8000|(kind(m.kind)<<6)|m.at:
  m.from|(m.to<<6)|(m.promotion?kind(m.promotion)<<12:0);
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
function step(s,[move,to]){
  const m=legalMoves(s).find(t=>code(t)===move);
  assert.ok(m);
  return playTurn(s,m,to===null?undefined:['chess','go','reversi'][to]);
}
function predict(ai,turns,sims) {
  if(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))throw Error('Paused');
  ai.load(BETA1,1,turns);
  const {move,to}=ai.reply(sims);
  const answer=[move,to];
  const final=step(turns.reduce(step,newGame('go',BETA1.id)),answer);
  return {answer,final};
}
const selected=book.cases[2];
const history=[];
for(const n of selected.prefix){
  if(n<=0xc000) history.push([n,null]);
  else if(n>0xc001)history.at(-1)[1]=n-0xc002;
}
const root=selected.prefix.reduce(perform,newGame('go',BETA1.id));
assert.deepEqual(history.reduce(step,newGame('go',BETA1.id)),root);
assert.equal(selected.move,33102);
assert.equal(history.length,64);
const pos=perform(root,selected.move);
const now=declareChange(pos,'chess');
const wait=declineChange(pos);
const win=s=>s.result?.winner==='B';
const cut=[...history,[selected.move,0]];
const hold=[...history,[selected.move,null]];
function mate(s) {
  return legalMoves(s).filter(m=>playTurn(s,m).result?.reason==='checkmate').map(code);
}
const instant=mate(now);
assert.ok(instant.includes(selected.immediate.move));
const proof=legalMoves(wait).map(m=>{
  const u=playTurn(wait,m);
  const acts=[];
  for(const a of legalMoves(u)){
    const after=applyMove(u,a);
    assert.equal(after.stage,'change');
    for(const to of [null,0]){
      const v=to===null?declineChange(after):declareChange(after,'chess');
      const replies=[];
      for(const w of legalMoves(v)){
        const z=playTurn(v,w);
        const finishes=z.result?[]:legalMoves(z).filter(b=>win(playTurn(z,b))).map(code);
        replies.push({move:code(w),won:win(z),finishes});
      }
      assert.ok(replies.length);
      acts.push({move:code(a),to,replies,won:replies.every(t=>t.won||t.finishes.length)});
    }
  }
  assert.equal(acts.filter(q=>q.won).length,1);
  return {second:code(m),acts};
});
assert.equal(proof.length,2);
const solution=proof.map(t=>t.acts.find(a=>a.won));
assert.deepEqual(solution.map(t=>t.move),[33100,33100]);
assert.deepEqual(solution.map(t=>t.to),[0,null]);

function test(ai,sims){
  const raw=predict(ai,history,sims).answer;
  ai.load(BETA1,1,history);
  const call=ai.verify(sims,selected.move).move;
  assert.ok([0xc001,0xc002].includes(call));
  const jump=predict(ai,cut,sims);
  const answers=proof.map(({second,acts})=>{
    const prefix=[...hold,[second,null]];
    const q=predict(ai,prefix,sims).answer;
    const attempt=acts.find(k=>k.move===q[0] && k.to===q[1]);
    assert.ok(attempt);
    const right=acts.find(a=>a.won);
    const ends=[];
    for(const r of right.replies) {
      if(r.won) continue;
      const line=[...prefix,[right.move,right.to],[r.move,null]];
      const {answer:[move],final}=predict(ai,line,sims);
      assert.equal(win(final),r.finishes.includes(move));
      ends.push({reply:r.move,move,won:win(final)});
    }
    return {move:q[0],to:q[1],hit:attempt.won,ends};
  });
  const full=call===0xc001 && answers.every(a=>a.hit&&a.ends.every(e=>e.won));
  return {raw,call,correct:call===0xc001,punish:jump.answer[0],asWhite:jump.final.result?.winner==='W',
    answers,full};
}
const report={trial:BETA1,prefix:selected.prefix,move:selected.move,hash:hash(JSON.stringify(book)),instant,proof,models:{}};
console.log('instant',instant,'choice',JSON.stringify(solution));
for(const [tag,module,weights] of [['a50','a50.wasm','a50.bin'],['b40','player.wasm','b40.bin']]) {
  const wasm=bytes(module),w=bytes(weights);
  const player=await mobilePlayer(wasm,w);
  const result={binary:hash(wasm),weights:hash(w),answers:{}};
  for(const sims of [8,64,256]) {
    const q=test(player,sims);
    result.answers[sims]=q;
    console.log(tag,sims,q.raw,q.correct,q.asWhite,q.answers.map(a=>[a.hit,a.ends.filter(x=>x.won).length]),q.full);
  }
  report.models[tag]=result;
}
const target=new URL('hold-models.json',base);
if(existsSync(target))assert.deepEqual(report,JSON.parse(readFileSync(target,'utf8')));
else if(process.argv.includes('--save'))writeFileSync(target,JSON.stringify(report)+'\n',{flag:'wx'});
else throw Error('Run --save first');
