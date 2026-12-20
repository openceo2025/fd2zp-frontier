// 端末版の応答15とβ1。ai/ で node browser/same-start.mjs、続いて --verify。
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {constants,setPriority} from 'node:os';
import {createHash} from 'node:crypto';
import {readFileSync,existsSync,mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,playTurn,ANSWER15_ID,ANSWER23_ID,BETA1_ID,MODES,TRIALS}=await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const later=process.argv.includes('--reply23');
const fresh=process.argv.includes('--fresh');
assert.ok(!(later&&fresh));
const replyId=later?ANSWER23_ID:ANSWER15_ID;
const folder=new URL(fresh?'../data/web-fresh/':later?'../data/web-reply23/':'../data/web-same-start/',import.meta.url);
const reports=new URL('../reports/frontier-next/',import.meta.url);
const source=new URL(fresh?'web-starts-frontier-b1-fresh.json':'web-starts-frontier-b1.json',reports);
const target=new URL(fresh?'fresh-pair.json':later?'same-start-23.json':'same-start.json',reports);
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const verify=process.argv.includes('--verify');
const previous=existsSync(target)?read(target):null;
if(verify) assert.ok(previous);
else mkdirSync(folder,{recursive:true});
const {trial,starts}=read(source);
const {spec,matches}=read(new URL('web-match-frontier-b1.json',reports));
assert.deepEqual(trial,spec.trial);
assert.deepEqual(trial,TRIALS[BETA1_ID]);
const openingHash=hash(readFileSync(source,'utf8').replace(/\r?\n/g,'\r\n'));
if(fresh)spec.starts=openingHash;
else assert.equal(openingHash,spec.starts);
assert.equal(new Set(starts.map(s=>s.rank)).size,96);
assert.equal(starts.length,96);
const engines={};
function bytes(name) {
  const b=readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url));
  assert.equal(hash(b),spec.assets[name]);
  return Uint8Array.from(b).buffer;
}
for(const name of ['a50','b40']) {
  const wasm=bytes(name==='a50'?'a50.wasm':'player.wasm'),model=bytes(name+'.bin');
  if(!verify) engines[name]=await mobilePlayer(wasm,model);
}
const settings=fresh?[TRIALS[ANSWER15_ID],TRIALS[ANSWER23_ID]]:TRIALS[replyId];
const early=later?read(new URL('chess-exit.json',reports)):null;
if(later)assert.deepEqual({...early.spec.settings.reply23,id:replyId},settings);
const key=hash(JSON.stringify({settings,spec}));
function checkTime(){
  if(existsSync(new URL('../models/stop',import.meta.url)) ||
    Date.now()>=Date.parse(process.env.FRONTIER_UNTIL_UTC??''))process.exit(75);
}
function step(s,[id,to]){
  const m=legalMoves(s).find(x=>token(x)===id);
  assert.ok(m,notation(id));
  assert.ok(to===null||MODES[to]);
  return playTurn(s,m,to===null?undefined:MODES[to]);
}
function game(edition,start,prefix,players,reads,cap,replay){
  const turns=prefix.slice();
  let s=turns.reduce(step,newGame(MODES[start],edition));
  while(!s.result&&turns.length<cap){
    let turn;
    if(replay&&turns.length===400&&replay.length===400-prefix.length)break;
    if(replay) turn=replay[turns.length-prefix.length];
    else {
      assert.ok(!verify);
      checkTime();
      const side=+(s.turn!==s.first);
      const net=engines[players[side]];
      // rules.hpp の MAXPLY。端末の両モジュールで打切りを検証し、勝敗に含めない。
      if(turns.length===400){
        for(const model of Object.values(engines))model.load(TRIALS[edition],start,turns,true);
        console.log('Engine limit',start,players,reads,turns.length);
        break;
      }
      try{ net.load(TRIALS[edition],start,turns); }
      catch(err){
        console.log('Load failed',start,players,reads,turns.length);
        writeFileSync(new URL('unexpected-line.json',folder),JSON.stringify({edition,start,turns}));
        throw err;
      }
      const {move,to}=net.reply(reads[side]);
      turn=[move,to];
    }
    assert.ok(turn);
    s=step(s,turn);
    turns.push(turn);
  }
  const line=turns.slice(prefix.length);
  if(replay)assert.deepEqual(line,replay);
  if(!s.result)assert.equal(turns.length,400);
  const switches=turns.flatMap((t,j)=>t[1]===null?[]:[j+1]);
  const first=!s.result ? null : s.result.winner===null ? 0.5 : +(s.result.winner===s.first);
  return {first,switches,end:s.result?s.mode:null,ply:turns.length,reason:s.result?.reason??'cut',line};
}
function saved(id,args){
  const file=new URL(id+'.json',folder);
  const sig=hash(JSON.stringify([key,...args]));
  if(!verify&&existsSync(file)){
    const item=read(file);
    assert.equal(item.sig,sig);
    const v=game(...args,item.value.line);
    assert.deepEqual(v,item.value);
    return v;
  }
  const value=game(...args,previous?.games[id]?.line);
  if(!verify){
    const pending=new URL(file.href+'.pending');
    writeFileSync(pending,JSON.stringify({sig,value}));
    renameSync(pending,file);
  }
  return value;
}
const games={};
if(!later&&!fresh){
const deflect=read(new URL('deflect.json',reports));
assert.deepEqual(deflect.rule,settings);
const base=deflect.opening.slice(0,3).map(m=>[m,null]);
assert.deepEqual(base.map(t=>notation(t[0])),['Rc4','Pc3','Kc2']);
for(const m of ['Bf4','Qb2']){
  const x=deflect.all[1].cases.find(v=>v.move===m).x;
  assert.equal(notation(x),m);
  for(const level of [64,256]) for(const white of ['a50','b40']){
    const id=[m,level,white].join('-');
    const r=saved(id,[ANSWER15_ID,2,[...base,[x,null]],['b40',white],[level,64],400]);
    games[id]=r;
    console.log(id,r.first,r.ply,r.end,r.switches);
  }
}
}
const mean=xs=>xs.reduce((t,x)=>t+x,0)/xs.length;
function summarize(rows){
  const covered=rows.filter(r=>r.first!==null);
  const n=rows.length,cut=n-covered.length;
  const changed=covered.filter(r=>r.switches.length);
  const score=covered.reduce((t,r)=>t+r.first,0);
  return {n,cut,score,bounds:[score/n,(score+cut)/n],final:MODES.map(m=>covered.filter(r=>r.end===m).length),
    switches:[0,1,2].map(k=>covered.filter(r=>r.switches.length===k).length),
    fast:changed.filter(r=>r.ply-r.switches.at(-1)<=5).length,changed:changed.length,
    meanPly:covered.length?mean(covered.map(r=>r.ply)):null};
}
function compare(pairs){
  const rows=pairs.flat(),a=summarize(rows.map(r=>r.a)),b=summarize(rows.map(r=>r.b));
  const bounds=[b.bounds[0]-a.bounds[1],b.bounds[1]-a.bounds[0]];
  let interval=null;
  if(!a.cut&&!b.cut&&pairs.length>=2){
    const d=pairs.map(pair=>mean(pair.map(({a,b})=>b.first-a.first)));
    const avg=mean(d);
    const h=1.96*Math.sqrt(mean(d.map(v=>(v-avg)**2))/(d.length-1));
    interval=[avg-h,avg+h];
  }
  return {beta:a,reply:b,bounds,interval};
}
const order=MODES.map((_,m)=>starts.map((s,j)=>s.start===m?j:-1).filter(j=>j>=0));
for(const indices of order)assert.equal(indices.length,32);
const comparisons={};
if(fresh){
  const groups=[[],[],[]];
  for(let k=0;k<32;k++)for(let m=0;m<3;m++){
    const j=order[m][k],trunk=starts[j].turns;
    assert.equal(trunk.length,6);
    groups[m].push([0,1].map(seat=>{
      const players=seat?['b40','a50']:['a50','b40'];
      return [ANSWER15_ID,ANSWER23_ID].map(edition=>{
        const id=[edition,j,seat].join('-');
        return games[id]=saved(id,[edition,m,trunk,players,[64,64],400]);
      });
    }));
    if(m===2&&k%2===1)console.log(k+1,'/32',new Date().toISOString());
  }
  for(const [name,choice] of Object.entries({reply15:[0,0,0],reply23:[1,1,1],byMode:[1,0,0]})){
    const byStart=groups.map((pairs,m)=>summarize(pairs.flat().map(row=>row[choice[m]])));
    const all=summarize(groups.flatMap((pairs,m)=>pairs.flat().map(row=>row[choice[m]])));
    comparisons[name]={byStart,all};
  }
  const stayed=g=>g.first===null?null:+(g.switches.length===0);
  const limits=groups[0].map(pair=>pair.map(([x,y])=>[stayed(x),stayed(y)]));
  const values=[0,1].map(side=>limits.map(pair=>mean(pair.map(([a,b])=>(a??side)-(b??(1-side))))));
  const bounds=values.map(mean);
  let interval=null;
  if(bounds[0]===bounds[1]){
    const x=bounds[0],h=1.96*Math.sqrt(mean(values[0].map(d=>(d-x)**2))/(limits.length-1));
    interval=[x-h,x+h];
  }
  comparisons.chessStay15Minus23={bounds,interval};
  console.log(JSON.stringify(comparisons.chessStay15Minus23));
}
else for(const level of [8,64]) {
  const pairs=[[],[],[]];
  const archive=matches[level+'-'+level].rows;
  for(let k=0;k<32;k++)for(let m=0;m<3;m++){
    const j=order[m][k],i=j+3,trunk=starts[j].turns;
    assert.equal(trunk.length,6);
    const pair=[0,1].map(seat=>{
      const players=seat?['b40','a50']:['a50','b40'];
      const old=archive[2*i+seat],sims=[level,level];
      assert.deepEqual([old.seat,old.start,old.i,old.sims],[seat,m,i,sims]);
      const args=[m,trunk,players,sims,512];
      const a=game(BETA1_ID,...args,old.line);
      assert.equal(a.first,old.score===null?null:seat?1-old.score:old.score);
      assert.deepEqual([a.ply,a.reason],[old.ply,old.reason]);
      if(a.end) assert.equal(a.end,old.end);
      if(k===0&&!verify)assert.deepEqual(game(BETA1_ID,...args),a);
      const id=[level,i,seat].join('-');
      const b=saved(id,[replyId,...args]);
      if(later&&m===0&&level===64){
        const prev=early.data.find(d=>d.i===i&&d.seat===seat).reply23;
        assert.deepEqual(b.line.slice(0,prev.line.length),prev.line);
        assert.equal(b.switches[0]??b.ply,prev.ply);
        assert.equal(b.switches.length>0,prev.result==='switch');
      }
      games[id]=b;
      return {a,b};
    });
    pairs[m].push(pair);
    if(m===2&&k%4===3) console.log(level,k+1,'/32',new Date().toISOString());
  }
  comparisons[level]={byStart:pairs.map(compare),all:compare(pairs.flat())};
  console.log(level,JSON.stringify(comparisons[level].all));
}
const report={spec,settings,games,comparisons};
if(previous)assert.deepEqual(report,previous);
else writeFileSync(target,JSON.stringify(report)+'\n',{flag:'wx'});
