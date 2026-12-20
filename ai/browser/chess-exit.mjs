// チェスを続けるか。第2種目の条件を分けて、最初の変更かチェスの終局までを検査。
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {constants,setPriority} from 'node:os';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.{1,2}\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,playTurn,BETA1_ID,ANSWER15_ID,TRIALS}=await import('@three-rules/engine');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const verify=process.argv.includes('--verify');
const report=new URL('../reports/frontier-next/',import.meta.url);
const output=new URL('chess-exit.json',report);
const cache=new URL('../data/chess-exit/',import.meta.url);
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const beta=read(new URL('web-match-frontier-b1.json',report));
const reply=read(new URL('same-start.json',report));
const file=new URL('web-starts-frontier-b1.json',report);
const {starts}=read(file);
const old=existsSync(output)?read(output):null;
if(verify)assert.ok(old);
else mkdirSync(cache,{recursive:true});
assert.equal(hash(readFileSync(file,'utf8').replace(/\r?\n/g,'\r\n')),beta.spec.starts);
assert.deepEqual(beta.spec,reply.spec);
assert.deepEqual(beta.spec.trial,TRIALS[BETA1_ID]);
assert.deepEqual(reply.settings,TRIALS[ANSWER15_ID]);
const settings={
  plain23:TRIALS[BETA1_ID],
  plain15:{...TRIALS[BETA1_ID],secondFrom:15},
  reply23:{...TRIALS[ANSWER15_ID],secondFrom:23},
  reply15:TRIALS[ANSWER15_ID]
};
const spec={settings,assets:beta.spec.assets,starts:beta.spec.starts,reads:64,limit:400};
const models={};
const bytes=name=>{
  const b=readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url));
  assert.equal(hash(b),spec.assets[name]);
  return Uint8Array.from(b).buffer;
};
for(const name of ['a50','b40']){
  const wasm=bytes(name==='a50'?'a50.wasm':'player.wasm'),model=bytes(name+'.bin');
  if(!verify)models[name]=await mobilePlayer(wasm,model);
}
function apply(s,[move,to]){
  assert.equal(s.mode,'chess');
  assert.ok(to===null||to===1);
  const found=legalMoves(s).find(m=>token(m)===move);
  assert.ok(found);
  return playTurn(s,found,to===null?undefined:'go');
}
function trace(r,prefix,players,line){
  // 1回目の移行までの合法手は4条件共通。生成は各条件のWASM、照合はTS版。
  const at=prefix.findIndex(([,change])=>change!==null);
  if(at>=0){
    const end=prefix.slice(0,at+1).reduce(apply,newGame('chess',BETA1_ID));
    assert.equal(end.mode,'go');
    return {result:'switch',ply:at+1,fixed:true,line:[]};
  }
  let s=prefix.reduce(apply,newGame('chess',BETA1_ID));
  const turns=prefix.slice(),tail=[];
  while(s.mode==='chess'&&!s.result&&turns.length<spec.limit){
    let action;
    if(line)action=line[tail.length];
    else {
      assert.ok(!verify);
      if(existsSync(new URL('../models/stop',import.meta.url))||
         Date.now()>=Date.parse(process.env.FRONTIER_UNTIL_UTC??''))process.exit(75);
      const model=models[players[+(s.turn!==s.first)]];
      model.load(r,0,turns);
      const {move,to}=model.reply(spec.reads);
      action=[move,to];
    }
    assert.ok(action);
    s=apply(s,action);
    turns.push(action);
    tail.push(action);
  }
  const result=s.mode==='go'?'switch':s.result?'stay':'cut';
  return {result,ply:turns.length,line:tail};
}

const data=[];
for(const [j,start] of starts.entries()){
  if(start.start!==0)continue;
  assert.equal(start.turns.length,6);
  const i=j+3;
  for(const seat of [0,1]){
    const players=seat?['b40','a50']:['a50','b40'];
    const b=beta.matches['64-64'].rows[i*2+seat];
    assert.deepEqual([b.i,b.seat,b.start],[i,seat,0]);
    const fixed={plain23:b.line,reply15:reply.games['64-'+i+'-'+seat].line};
    const row={i,seat};
    for(const [id,r] of Object.entries(settings)){
      const run=line=>trace(r,start.turns,players,line);
      if(fixed[id]){
        row[id]=run(fixed[id]);
        if(!verify&&data.length<2)assert.deepEqual(run(),row[id]);
        continue;
      }
      const path=new URL([id,i,seat].join('-')+'.json',cache);
      const sig=hash(JSON.stringify([spec,id,i,seat]));
      if(old)row[id]=run(old.data[data.length][id].line);
      else if(existsSync(path)){
        const entry=read(path);
        assert.equal(entry.sig,sig);
        row[id]=run(entry.line);
        assert.deepEqual(entry.line,row[id].line);
      }else{
        row[id]=run();
        const pending=new URL(path.href+'.pending');
        writeFileSync(pending,JSON.stringify({sig,line:row[id].line}));
        renameSync(pending,path);
      }
    }
    data.push(row);
  }
  console.log(data.length,'/64',new Date().toISOString());
}
assert.equal(data.length,64);
const counts={},pairs={};
const n=fn=>data.filter(fn).length;
for(const id of Object.keys(settings)){
  counts[id]={stay:n(d=>d[id].result==='stay'),cut:n(d=>d[id].result==='cut')};
}
assert.equal(counts.plain23.stay,11);
assert.equal(counts.reply15.stay,48);
for(const [a,b] of [['plain23','plain15'],['reply23','reply15'],['plain23','reply23'],['plain15','reply15']]){
  pairs[a+'-'+b]={
    newStay:n(d=>d[a].result==='switch'&&d[b].result==='stay'),
    newSwitch:n(d=>d[a].result==='stay'&&d[b].result==='switch'),
    incomplete:n(d=>d[a].result==='cut'||d[b].result==='cut')
  };
}
const fixed=n(d=>d.plain23.fixed);
assert.equal(fixed,4);
const result={spec,counts,pairs,fixed,data};
if(old)assert.deepEqual(result,old);
else writeFileSync(output,JSON.stringify(result)+'\n',{flag:'wx'});
console.log(JSON.stringify({counts,pairs}));
