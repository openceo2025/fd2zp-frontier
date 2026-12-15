// 全ての置き方に対し、温存と即時の宣言を分けて勝ち筋の一例を残す。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { readFileSync,existsSync,writeFileSync } from 'node:fs';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({ resolve(s,c,next) {
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,applyMove,playTurn,declareChange,declineChange,REPLY_STUDY}=
  await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const file=n=>new URL('../reports/frontier-next/'+n+'.json',import.meta.url);
const load=n=>JSON.parse(readFileSync(file(n),'utf8'));
const source=load('ceiling');
const base=load('fortress').proof;
const pawn=n=>0x8140|n;
function transform(n,d){
  let x=n%8,y=n>>3;
  if(d&4)[x,y]=[y,x];
  return (d&1?7-x:x)+8*(d&2?7-y:y);
}
function replay(path,d,edition){
  let s=newGame('go',edition);
  const coords=base.path.filter(t=>t<0xc001).map(t=>transform(t&63,d));
  let clean=[];
  for (const t of path){
    if(t===0xc001&&s.stage==='move')continue;
    clean.push(t);
    if(t<0xc001)assert.equal(t&63,coords[s.log.length]);
    s=perform(s,t);
  }
  assert.equal(s.log.length,26);
  assert.equal(s.mode,'reversi');
  assert.equal(s.turn,'B');
  assert.ok(s.log.slice(0,25).every(r=>!r.captured.length));
  assert.equal(s.log[25].captured.length,11);
  return {s,clean};
}
function finish(p,a,b){
  const line=[pawn(a)];
  let s=perform(p,pawn(a));
  if(b>=0){
    assert.deepEqual(legalMoves(s),[{type:'pass'}]);
    s=perform(s,0xc000);
    assert.equal(s.stage,'move');
    line.push(0xc000,pawn(b));
    s=perform(s,pawn(b));
  }
  assert.equal(s.board.filter(t=>t?.color==='B').length,0);
  assert.equal(s.result.winner,'W');
  assert.equal(s.result.mode,'reversi');
  return line;
}
const results=[];
for(const row of source.results){
  assert.equal(row.all_blocked,-1);
  if(!row.path)continue;
  const {s,clean}=replay(row.path,row.d,REPLY_STUDY[0]);
  const options=legalMoves(s);
  assert.equal(options.length,row.spent?5:25);
  const answers=[];
  for(const m of options){
    const p=applyMove(s,m);
    const item={black:token(m),stay:finish(p.stage==='change'?declineChange(p):p,...row.hold[m.at])};
    if(p.stage==='change'){
      const cut=declareChange(p,'chess');
      assert.equal(cut.turn,'W');
      item.mates=legalMoves(cut).filter(t=>playTurn(cut,t).result?.reason==='checkmate').map(token);
      assert.ok(item.mates.length);
      assert.equal(perform(cut,item.mates[0]).result.winner,'W');
    }
    answers.push(item);
  }
  const possible=answers.filter(a=>a.mates).length;
  assert.equal(possible,row.most);
  assert.ok(possible);
  results.push({d:row.d,spent:row.spent,possible,opening:clean,answers});
  console.log(row.spent,row.d,possible,options.length);
  if(!row.spent && possible===25)console.log(row.notation,notation(answers[0].mates[0]));
}
const dest='ceiling-checked';
if(existsSync(file(dest)))assert.deepEqual(load(dest),results);
else if(process.argv.includes('--save'))writeFileSync(file(dest),JSON.stringify(results)+'\n',{flag:'wx'});
console.log(results.length,'positions',results.reduce((a,t)=>a+t.possible,0),'mates');
