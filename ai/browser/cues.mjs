// 実戦の着手だけでなく、同じ手番の別の手も検査する。宣言は両側の結果が確定したときだけ採点。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
import {
  base,newGame,legalMoves,BETA1,inCheck,declineChange,declareChange,opposite,perform,check,
} from './short-proof.mjs';

const read=name=>JSON.parse(readFileSync(new URL(name,base),'utf8'));
const questions=read('cue-questions.json');
const scores=read('cues-pure-wave.json');
const hash=x=>createHash('sha256').update(Buffer.from(x)).digest('hex');
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
function active(){
  if (Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url))) throw Error('Paused');
}

const main=questions.map(({line,i,ans},j)=>{
  active();
  assert.equal(i,j);
  const f=scores.records[i];
  const s=line.reduce(perform,newGame('go',BETA1.id));
  const cut=declareChange(s,'chess'), wait=declineChange(s);
  assert.equal(f.cut,ans);
  assert.equal(f.move,line.at(-1));
  assert.equal(s.turn,f.actor?'B':'W');
  assert.equal(inCheck(cut),f.check);
  assert.equal(legalMoves(cut).length,f.replies);
  const crown=cut.log.at(-1).change.crown;
  assert.deepEqual([crown.kings.W,crown.kings.B],f.kings);
  const fireProof=check(cut,ans?s.turn:opposite(s.turn));
  const waitProof=check(wait,ans?opposite(s.turn):s.turn);
  assert.equal(f.mate,ans&&fireProof.proof.plies<=2);
  const record=({proof,paths,checked})=>({win:proof.by,plies:proof.plies,paths,checked});
  return {fire:record(fireProof),wait:record(waitProof)};
});
assert.equal(main.length,scores.all.rows);
console.log('verified',main.length,Math.max(...main.flatMap(q=>[q.fire.checked,q.wait.checked])));
if (!process.argv.includes('--models')) process.exit(0);

const models=[];
for (const [name,binary,weight] of [['A50','a50.wasm','a50.bin'],['B40','player.wasm','b40.bin']]) {
  const wasm=bytes(binary), weights=bytes(weight);
  const ai=await mobilePlayer(wasm,weights);
  const answers=[];
  for (const {line,i,ans} of questions) {
    const history=[];
    for (const n of line.slice(0,-1)) {
      if (n<=0xc000) history.push([n,null]);
      else if (n>0xc001) history.at(-1)[1]=n-0xc002;
    }
    const results=[8,64,256].map(sims=>{
      active();
      ai.load(BETA1,1,history);
      const call=ai.verify(sims,line.at(-1)).move;
      assert.ok(call===0xc001 || call===0xc002);
      ai.load(BETA1,1,history);
      const free=ai.reply(sims);
      return {sims,free,fire:call===0xc002,right:(call===0xc002)===ans};
    });
    answers.push(results);
    if ((i+1)%16===0) console.log(name,i+1);
  }
  models.push({name,binary:hash(wasm),weights:hash(weights),answers});
}
for (const {name,answers} of models) for (const s of [0,1,2]) {
  const misses=questions.filter(({i})=>!answers[i][s].right).map(q=>q.i);
  const picked=questions.filter(({line,i})=>answers[i][s].free.move===line.at(-1));
  const good=picked.filter(({i,ans})=>(answers[i][s].free.to===0)===ans);
  console.log(name,answers[0][s].sims,'miss',misses,'same',picked.length,'sameCorrect',good.length);
}
const report={trial:BETA1,digest:hash(JSON.stringify(questions)),main,models};
const pairs=[[18,0],[59,17],[43,44],[37,25]];
const exercises=pairs.map(p=>p.map(i=>{
  const {line,ans}=questions[i];
  const calls=models.map(m=>m.answers[i].map(k=>k.fire));
  return {i,line,change:ans,calls};
}));
for (const [url,q] of [[new URL('cue-models.json',base),report],
  [new URL('../../apps/web/src/study/cue-cases.json',import.meta.url),exercises]]) {
  if (existsSync(url)) assert.deepEqual(JSON.parse(readFileSync(url,'utf8')),q);
  else if (process.argv.includes('--save')) writeFileSync(url,JSON.stringify(q)+'\n',{flag:'wx'});
  else throw Error('Run --save first');
}
