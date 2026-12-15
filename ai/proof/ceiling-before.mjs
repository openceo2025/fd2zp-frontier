// 25手目の黒の全着手と、それぞれの後で白が選べる全ての位置・駒種を比較する。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,playTurn,opposite,applyMove,legalMoves,reversiFlips,REPLY_STUDY,
  declareChange,declineChange}=await import('@three-rules/engine');
const {reversiLegalPoints}=await import('../../packages/engine/src/reversi.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const file=n=>new URL('../reports/frontier-next/'+n+'.json',import.meta.url);
const read=n=>JSON.parse(readFileSync(file(n),'utf8'));
const prep=read('ceiling-checked').find(r=>!r.spent&&r.possible===25);
assert.equal(prep.d,1);
const cache=new Map();
let tests=0;
const deadline=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');

// 変更せずにリバーシで4手まで。置く種類による違いは色の反転、終局、置ける場所に影響しない。
// 第2種目の23手目までの例外は第1手だけなので、後のリバーシでの移行は存在しない。
function finish(b,turn,by,d) {
  const points=reversiLegalPoints(b,turn);
  if(!points.length&&!reversiLegalPoints(b,opposite(turn)).length){
    const a=b.filter(p=>p?.color===by).length;
    const z=b.filter(p=>p?.color===opposite(by)).length;
    return a>z;
  }
  if(!d)return false;
  if(!points.length)return finish(b,opposite(turn),by,d-1);
  if(turn!==by&&d===1)return false;
  const wants=turn===by;
  for(const at of points){
    const t=b.slice();
    t[at]={color:turn};
    for(const k of reversiFlips(b,at,turn))t[k]={color:turn};
    if(finish(t,opposite(turn),by,d-1)===wants)return wants;
  }
  return !wants;
}

function forced(s) {
  if(s.stage!=='change')return 0;
  if((tests++%200)===0&&(Date.now()>deadline||existsSync(new URL('../models/stop',import.meta.url))))throw Error('Paused');
  const by=s.turn;
  const t=declareChange(s,'reversi');
  assert.equal(t.turn,opposite(by));
  const key=by+t.board.map(c=>c?.color??'.').join('');
  if(!cache.has(key))cache.set(key,finish(t.board,t.turn,by,4));
  if(!cache.get(key))return 1;
  let n=0;
  for(const m of legalMoves(t)){
    const a=applyMove(t,m);
    if(a.stage!=='change')continue;
    n++;
    const p=declareChange(a,'chess');
    if(!legalMoves(p).some(v=>playTurn(p,v).result?.winner===by))return 2;
  }
  assert.ok(n);
  return 3;
}

let pos=newGame('go',REPLY_STUDY[0]);
for(const t of prep.opening) {
  if(pos.log.length===24 && pos.stage==='move')break;
  pos=perform(pos,t);
}
const key=prep.opening.filter(v=>v<0xc001).slice(-2);
assert.equal(notation(key[1]),'Qh8');
assert.equal(pos.turn,'B');
assert.equal(pos.mode,'go');
const records=[];
for(const first of legalMoves(pos)){
  const p=applyMove(pos,first);
  const lead=forced(p);
  const held=p.stage==='change'?declineChange(p):p;
  assert.equal(held.turn,'W');
  const outcomes=[0,0,0,0],opponent=[];
  for(const m of legalMoves(held)){
    const q=applyMove(held,m);
    const level=forced(q);
    outcomes[level]++;
    if(level===3)opponent.push(token(m));
  }
  records.push({first:token(first),lead,outcomes,opponent});
}
const first=[0,1,2,3].map(level=>records.filter(q=>q.lead===level).length);
const counts=first.map((_,j)=>records.reduce((a,r)=>a+r.outcomes[j],0));
const traps=records.filter(r=>r.opponent.length);
assert.equal(records.length,201);
assert.ok(traps.find(r=>r.first===key[0])?.opponent.includes(key[1]));
const summary={first,counts,traps:traps.length,tests,unique:cache.size};
console.log(summary);
for(const t of traps.slice(0,10))console.log(notation(t.first),t.opponent.map(notation));
const cons=read('window-probe').results[1].cons.map(q=>{
  let p=newGame('go',REPLY_STUDY[0]);
  for (const k of q.line.slice(0,-1)){
    if(k===0xc001&&p.stage==='move')continue;
    p=perform(p,k);
  }
  const t=declareChange(p,'reversi');
  const relative=c=>t.board.flatMap((s,i)=>s?.color===c?[i]:[]);
  const player=relative(t.turn),other=relative(p.turn);
  assert.equal(player.length+other.length,t.board.filter(Boolean).length);
  return {id:q.id,stage:forced(p),turn:t.turn,player,other,empty:64-player.length-other.length};
});
const doc={summary,key,records};
if(existsSync(file('ceiling-cons')))assert.deepEqual(read('ceiling-cons'),cons);
else if(process.argv.includes('--save'))writeFileSync(file('ceiling-cons'),JSON.stringify(cons)+'\n',{flag:'wx'});
const name='ceiling-before';
if(existsSync(file(name)))assert.deepEqual(doc,read(name));
else if(process.argv.includes('--save'))writeFileSync(file(name),JSON.stringify(doc)+'\n',{flag:'wx'});
