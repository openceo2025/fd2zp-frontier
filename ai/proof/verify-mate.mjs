// 開始から最後までWeb版で指す。合流した証明の節も盤面の履歴を省略しない。
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hooks=registerHooks({resolve(id,context,next){
  if(id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {TRIALS,legalMoves,REPLY_STUDY,newGame,playTurn}=await import('../../packages/engine/src/index.ts');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
hooks.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
const base=new URL('../reports/frontier-next/',import.meta.url);

const data=JSON.parse(readFileSync(new URL('fortress-lines.json',base),'utf8'));
const trial=TRIALS[REPLY_STUDY[0]];
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const start=data.opening.filter(t=>t<=0xc000).map(t=>[t,null]);
start.at(-1)[1]=2;
const step=(s,id,mode)=>playTurn(s,legalMoves(s).find(m=>token(m)===id),mode);
const baseGame=start.reduce((s,[t,k])=>step(s,t,k===null?undefined:'reversi'),newGame('go',trial.id));

const load=n=>JSON.parse(readFileSync(new URL(n+'.json',base),'utf8'));
const save=(n,data)=>{
  const dst=new URL(n+'.json',base);
  if(existsSync(dst))assert.deepEqual(data,load(n));
  else if(process.argv.includes('--save'))writeFileSync(dst,JSON.stringify(data)+'\n',{flag:'wx'});
};
const raw=load('mate');
const qb7=data.rows.find(r=>notation(r.token)==='Qb7').token;
assert.deepEqual(raw.opening,[...data.opening,qb7,0xc002]);
const root=step(baseGame,qb7,'chess');
const moves=legalMoves(root).map(token).sort((a,b)=>a-b);
assert.deepEqual(raw.choices.map(r=>r.token),moves);
assert.equal(moves.length,13);
const used=new Set();
const trim=[];
const known=new Map();
function subset(id){
  if(id===-1)return id;
  if(known.has(id))return known.get(id);
  const copy=raw.tree[id].map((k,i)=>i%2===1?subset(k):k);
  const next=trim.length;
  trim.push(copy);
  known.set(id,next);
  return next;
}
function guard(){
  if(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))throw Error('Paused');
}
const report=[];
for(const {token:t,root:id,upper,runs,move} of raw.choices){
  guard();
  let leaves=0,steps=0;
  function check(s,j,d){
    assert.equal(s.mode,'chess');
    if(s.result){
      assert.equal(j,-1);
      assert.equal(s.result.reason,'checkmate');
      assert.equal(s.result.winner,'B');
      leaves++;
      return d;
    }
    assert.ok(d<upper && j>=0);
    const row=raw.tree[j];
    assert.equal(row.length%2,0);
    used.add(j);
    const ms=legalMoves(s);
    assert.equal(s.stage,'move');
    const choices=row.filter((_,k)=>k%2===0);
    if (s.turn==='W') assert.deepEqual(choices.slice().sort((a,b)=>a-b),ms.map(token).sort((a,b)=>a-b));
    else assert.equal(choices.length,1);
    let max=0;
    for(let n=0;n<row.length;n+=2){
      const action=ms.find(m=>token(m)===row[n]);
      assert.ok(action);
      if(!(++steps%8192))guard();
      max=Math.max(max,check(playTurn(s,action),row[n+1],d+1));
    }
    return max;
  }
  const status=runs.at(-1)[2];
  const item={token:t,status,move};
  assert.equal(status===1,Number.isInteger(id));
  if (status===1){
    assert.ok(upper<=11);
    const max=check(step(root,t),id,0);
    assert.equal(upper,max);
    Object.assign(item,{upper,leaves,steps});
    if (move==='e7e8q') item.example=subset(id);
  }else assert.ok(status===-1 || (status===0 && runs.at(-1)[0]===11));
  report.push(item);
  console.log(move,status,upper??'-',leaves,steps);
}
assert.equal(used.size,raw.tree.length);
const answers={};
for (const [name,binary,model] of [['a50','a50.wasm','a50.bin'],['b40','player.wasm','b40.bin']]){
  const ai=await mobilePlayer(bytes(binary),bytes(model));
  const turns=[...start,[qb7,0]];
  const guesses={};
  for(const sims of [8,64,256]){
    guard();
    ai.load(trial,1,turns);
    const {move,to}=ai.reply(sims);
    assert.equal(to,null);
    const found=report.find(q=>q.token===move);
    assert.ok(found);
    guesses[sims]=move;
    console.log(name,sims,found.move,found.upper??'-');
  }
  answers[name]=guesses;
}
console.log('trees',used.size,trim.length);
save('mate-checked',{qb7,report,answers,tree:trim});
