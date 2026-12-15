// 5手勝ちが確定した入口。初手を当てるだけでなく全応手に勝ち切れるかを検算する。
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,applyMove,trialSettings,declareChange,declineChange,EVEN3_ID,SINGLE3_ID}
  =await import('@three-rules/engine');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const path=s=>new URL(s,import.meta.url);
const data=path('../data/fifth/');
const reports=path('../reports/frontier-next/');
const models=path('../../apps/web/src/game/portable/');
const hash=b=>createHash('sha256').update(Buffer.from(b)).digest('hex');
const buffer=u=>Uint8Array.from(readFileSync(u)).buffer;
const read=u=>JSON.parse(readFileSync(u,'utf8'));
const book=read(new URL('traces.json',data));
const proof=read(new URL('fifth-checked.json',reports)).output;
assert.equal(proof,hash(JSON.stringify(book)));
const players=['a50','b40'];
const root=new URL('../data/frontier-next-20261214/one/',import.meta.url);
const dir=new URL('attempt/',data);
mkdirSync(dir,{recursive:true});
const model=process.argv[2];
assert.ok(players.includes(model));
const binary=buffer(new URL('one-'+model+'.wasm',root)), weights=buffer(new URL(model+'.bin',models));
const current=buffer(new URL('reply-'+model+'.wasm',models));
const player=await mobilePlayer(binary,weights);
const prior=await mobilePlayer(current,weights);
const source={version:hash(readFileSync(path('./fifth.mjs'))),model,proof,weights:hash(weights),wasm:hash(binary),prior:hash(current)};
const write=(u,r)=>{
  if(!existsSync(u))writeFileSync(u,JSON.stringify(r,null,2)+'\n',{flag:'wx'});
  assert.deepEqual(read(u),r);
};
function position(r,j) {
  const id=j?SINGLE3_ID:EVEN3_ID;
  const rule=trialSettings(id);
  const s=r.prefix.reduce(perform,newGame('go',id));
  assert.equal(s.turn,r.actor);
  const history=s.log.map(e=>[token(e.move),e.change?2:null]);
  return {s,rule,history};
}

function play(state,pair) {
  const [m,c]=pair;
  const u=perform(state,m);
  if(c===0)return declareChange(u,'chess');
  assert.equal(c,null);
  return u.stage==='change'?declineChange(u):u;
}

function answer(ai,s,rule,history,n) {
  ai.load(rule,1,history);
  const {move,to}=ai.reply(n);
  const value=[move,to];
  return [value,play(s,value)];
}

const expect=(s,moves)=>assert.deepEqual(legalMoves(s).map(token).sort((a,b)=>a-b),moves.slice().sort((a,b)=>a-b));
function run(r,j,n) {
  const {s,rule,history}=position(r,j);
  expect(s,r.answer[j].map(q=>q.a));
  const [[a,to],u]=answer(player,s,rule,history,n);
  if(j===0)assert.deepEqual(answer(prior,s,rule,history,n)[0],[a,to]);
  assert.equal(to,null);
  const plan=r.answer[j].find(p=>p.a===a);
  const steps=[];
  const score={first:a,correct:plan.flags[0],success:false,steps};
  if(!score.correct)return score;
  expect(u,plan.line.map(x=>x[0]));
  if(!plan.line.length)assert.equal(u.result?.winner,r.actor);
  for(const [b,choices] of plan.line){
    const v=play(u,[b,null]);
    if(v.result){assert.equal(v.result.winner,r.actor);continue;}
    const hist=[...history,[a,null],[b,null]];
    const [[c,change],w]=answer(player,v,rule,hist,n);
    const last=[];
    steps.push([b,c,change,last]);
    const option=choices.find(([k,def])=>k===c && change===(def.length?0:null));
    if(!option)return score;
    const replies=option[1];
    expect(w,replies.map(x=>x[0]));
    if(!replies.length)assert.equal(w.result?.winner,r.actor);
    for(const [d,...wins] of replies) {
      const x=play(w,[d,null]);
      const [[e,next],y]=answer(player,x,rule,[...hist,[c,change],[d,null]],n);
      assert.equal(next,null);
      last.push([d,e]);
      assert.equal(y.result?.winner===r.actor,wins.includes(e));
      if(!wins.includes(e))return score;
    }
  }
  score.success=true;
  return score;
}
const trials=[];
for(const [j,label] of ['e3','one'].entries()){
  const rows=book.filter(r=>r.answer[j].some(a=>a.flags[0]));
  for(const n of [8,64,256]){
    let picks=0,success=0;
    for(const r of rows){
      if(Date.now()>until||existsSync(path('../models/stop')))throw Error('Paused before the next position');
      const u=new URL([model,label,n,r.tag,r.index].join('-')+'.json',dir);
      const info={tag:r.tag,index:r.index,label,n};
      const result=existsSync(u)?read(u).result:run(r,j,n);
      write(u,{source,info,result});
      picks+=+result.correct;
      success+=+result.success;
      trials.push({...info,...result});
    }
    console.log(model,label,n,rows.length,picks,success);
  }
}
write(new URL('fifth-'+model+'.json',reports),{source,trials});
