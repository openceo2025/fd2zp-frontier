// 問題は fork-verified.json の順に全て使う。配布係数、端末用実装、試験版設定を固定。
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
const {newGame,playTurn,legalMoves,STUDY3}=await import('../../packages/engine/src/index.ts');
hooks.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
const base=new URL('../reports/frontier-next/',import.meta.url);
const path=new URL('fork-verified.json',base);
const book=JSON.parse(readFileSync(path,'utf8'));
assert.deepEqual(book.trial,STUDY3);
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
  ai.load(STUDY3,1,turns);
  const {move,to}=ai.reply(sims);
  const answer=[move,to];
  const final=step(turns.reduce(step,newGame('go',STUDY3.id)),answer);
  return {answer,final};
}
function test(ai,t,sims){
  const history=t.history.map((m,i)=>[m,i+1===t.history.length?2:null]);
  const first=predict(ai,history,sims).answer;
  assert.equal(first[1],null);
  const hit=first[0]===t.first;
  const responses=t.replies.map(({second,options})=>{
    const prefix=history.concat([[t.first,null],[second,null]]);
    const {answer,final}=predict(ai,prefix,sims);
    assert.ok(answer[1]===0||answer[1]===null);
    const act=options.find(o=>o.move===answer[0]&&o.change===(answer[1]===0));
    assert.ok(act);
    if(!act.proof)return {answer,won:false,complete:false,ends:[]};
    assert.equal(act.proof.length,legalMoves(final).length);
    if(!act.proof.length)assert.equal(final.result?.winner,t.owner);
    const ends=act.proof.map(([reply])=>{
      const fourth=step(final,[reply,null]);
      if(fourth.result){
        assert.equal(fourth.result.winner,t.owner);
        return {reply,answer:null,won:true};
      }
      const finish=predict(ai,prefix.concat([answer,[reply,null]]),sims);
      return {reply,answer:finish.answer,won:finish.final.result?.winner===t.owner};
    });
    return {answer,won:true,complete:ends.every(q=>q.won),ends};
  });
  const allThird=responses.every(v=>v.won);
  const allFifth=responses.every(v=>v.complete);
  return {first,hit,responses,allThird,allFifth,solved:hit&&allFifth};
}

const report={trial:STUDY3,positions:hash(JSON.stringify(book)),models:{}};
for(const [tag,module,weights] of [['a50','a50.wasm','a50.bin'],['b40','player.wasm','b40.bin']]) {
  const wasm=bytes(module),w=bytes(weights);
  const player=await mobilePlayer(wasm,w);
  const result={binary:hash(wasm),weights:hash(w),answers:{}};
  for(const sims of [8,64,256]) {
    const q=book.tasks.map(t=>test(player,t,sims));
    result.answers[sims]=q;
    const branches=q.flatMap(a=>a.responses);
    const ends=branches.flatMap(a=>a.ends);
    console.log(tag,sims,q.filter(r=>r.hit).length,branches.filter(a=>a.won).length,branches.length,
      q.filter(r=>r.allThird).length,ends.filter(e=>e.won).length,ends.length,
      q.filter(r=>r.allFifth).length,q.filter(r=>r.solved).length);
  }
  report.models[tag]=result;
}
const target=new URL('fork-models.json',base);
if(existsSync(target))assert.deepEqual(report,JSON.parse(readFileSync(target,'utf8')));
else if(process.argv.includes('--save'))writeFileSync(target,JSON.stringify(report)+'\n',{flag:'wx'});
else throw Error('Run --save first');
