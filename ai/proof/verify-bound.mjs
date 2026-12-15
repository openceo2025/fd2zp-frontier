// C++とは別にWeb版の反転、合法手と真偽値のみを使い、断言した勝ちを全て確認する。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {reversiFlips,reversiLegalPoints:points}=await import('../../packages/engine/src/reversi.ts');
const {squareName,opposite}=await import('../../packages/engine/src/board.ts');
const file=n=>new URL('../reports/frontier-next/'+n+'.json',import.meta.url);
const read=n=>JSON.parse(readFileSync(file(n),'utf8'));
const deadline=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const corner=k=>k===0||k===7||k===56||k===63;
const move=(board,at,turn)=>{
  const b=board.slice();
  const disk={color:turn};
  for(const k of reversiFlips(board,at,turn))b[k]=disk;
  b[at]=disk;
  return b;
};
let visits=0,passes=0,cutoff=0;
const memo=new Map();
function win(b,t,by,free,ply,moves=points(b,t)){
  if((++visits%5000)===0 && (Date.now()>deadline||existsSync(new URL('../models/stop',import.meta.url))))throw Error('Paused');
  const opp=opposite(t);
  if(!moves.length&&!points(b,opp).length){
    return b.filter(p=>p?.color===by).length>b.filter(p=>p?.color===opposite(by)).length;
  }
  // free のときは宣言側の勝ちを証明したい。第23手でリバーシが続く枝は全て失敗扱い。
  if(free&&ply>=23){cutoff++;return false;}
  if(!moves.length){
    passes++;
    return win(b,opp,by,free,ply+1);
  }
  const plays=t===by;
  const key=t+by+(free?ply:'x')+b.map(x=>x?.color??'.').join('');
  if(memo.has(key))return memo.get(key);
  const children=moves.map(k=>{
    const next=move(b,k,t);
    const other=points(next,opp);
    return {next,other,order:other.length+4*other.filter(corner).length-12*corner(k)};
  }).sort((a,z)=>a.order-z.order);
  for(const {next,other} of children){
    if(win(next,opp,by,free,ply+1,other)===plays){
      if(memo.size<500000)memo.set(key,plays);
      return plays;
    }
  }
  if(memo.size<500000)memo.set(key,!plays);
  return !plays;
}
const records=[];
const sources=read('ceiling-cons');
const out=read('bound').results;
assert.equal(out.length,sources.length);
for(const [i,p] of sources.entries()){
  visits=passes=cutoff=0;
  memo.clear();
  const a=out[i];
  for(const k in p)assert.deepEqual(p[k],a[k]);
  const b=Array(64).fill(null);
  for(const at of p.player)b[at]={color:p.turn};
  for(const at of p.other)b[at]={color:opposite(p.turn)};
  const root=points(b,p.turn);
  for(const name of ['stay','free'])assert.deepEqual(root,a[name].map(q=>q.move));
  const wins=[];
  for(const [j,k] of root.entries()){
    const score=a.stay[j].score;
    assert.equal(score,a.free[j].score);
    assert.equal(Math.abs(score),1);
    const by=score>0?p.turn:opposite(p.turn);
    assert.equal(win(move(b,k,p.turn),opposite(p.turn),by,score<0,1),true);
    if(score>0)wins.push(squareName(k));
  }
  records.push({id:p.id,turn:p.turn,moves:root.length,wins,visits,passes,cutoff});
  console.log(records.at(-1));
}
const name='bound-checked';
if(existsSync(file(name)))assert.deepEqual(records,read(name));
else if(process.argv.includes('--save'))writeFileSync(file(name),JSON.stringify(records)+'\n',{flag:'wx'});
