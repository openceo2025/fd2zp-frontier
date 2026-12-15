// 952局面に至る直前の全合法手。逃れを認定した手は、新条件の全ての詰ませ方を検査する。
import { setPriority,constants } from 'node:os';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { readFileSync,writeFileSync,existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { newGame,legalMoves,applyMove,declineChange,BETA1_ID,EVEN3_ID,declareChange,phasePly }=
  await import('@three-rules/engine');
const { perform }=await import('../../apps/web/src/study/read.ts');
const { token }=await import('../../apps/web/src/study/study-move.ts');
const url=relative=>new URL('../'+relative+'.json',import.meta.url);
const inputFile=key=>readFileSync(url('data/material/'+key+'-lines'),'utf8').trim();
const hash=data=>createHash('sha256').update(data).digest('hex');
const raw=inputFile('rescue'),moves=inputFile('backstep');
const records=JSON.parse(raw),evidence=JSON.parse(moves);
const expected=JSON.parse(readFileSync(url('reports/frontier-next/backstep'),'utf8'));
assert.equal(hash(raw),expected.input);
assert.equal(records.length,evidence.length);

function replay(r) {
  let s=newGame('go',EVEN3_ID);
  for(const v of r.line.slice(0,-1)){
    if(s.stage==='change'&&v<=0xc000)s=declineChange(s);
    s=perform(s,v);
  }
  if(s.stage==='change')s=declineChange(s);
  assert.equal(s.log.length+2,r.ply);
  assert.equal(s.mode,'reversi');
  assert.equal(phasePly(s)+2,r.step);
  assert.notEqual(s.turn,r.who?'B':'W');
  return s;
}
function mate(t){
  const chess=declareChange(t,'chess');
  const replies=legalMoves(chess);
  assert(replies.length>0);
  const answers=[];
  for(const m of replies){
    const next=applyMove(chess,m);
    if(next.result)return null;
    const win=legalMoves(next).find(a=>applyMove(next,a).result?.winner===t.turn);
    if(!win)return null;
    answers.push([token(m),token(win)]);
  }
  return answers;
}

function checked(s,proof,legacy){
  const start=legacy?{...s,edition:BETA1_ID}:s;
  if(proof>=0) {
    const t=perform(start,proof);
    assert.equal(t.stage,'change');
    const answers=mate(t);
    assert.ok(answers);
    return {at:proof,answers};
  }
  if(legacy&&phasePly(s)+1<23)return null;
  for(const m of legalMoves(start)){
    const t=applyMove(start,m);
    if(t.stage==='change')assert.equal(mate(t),null);
  }
  return null;
}
function verify(r,tests) {
  const s=replay(r);
  const seen=new Map(tests.map(v=>[v[0],v]));
  const legal=legalMoves(s);
  assert.equal(seen.size,tests.length);
  assert.equal(seen.size,legal.length);
  const complete=[];
  for(const move of legal){
    const t=applyMove(s,move);
    const [key,now,old,end]=seen.get(token(move));
    if(t.result){
      assert.equal(end,t.result.winner? t.result.winner===s.turn?1:-1:2);
      assert.equal(now,-1);
      assert.equal(old,-1);
      complete.push({key,end});
    }else{
      assert.equal(end,0);
      assert.equal(t.stage,'move');
      const reply=checked(t,now,false);
      checked(t,old,true);
      complete.push({key,reply});
    }
  }
  return complete;
}
const visited=new Set(),forced=[];
let total=0,lost=0;
const sorted=records.map((r,i)=>({r,i})).sort((a,b)=>a.r.ply-b.r.ply||a.r.game-b.r.game);
const proof=createHash('sha256');
for(const [j,{r,i}] of sorted.entries()){
  const checkedReplies=verify(r,evidence[i]);
  if(!visited.has(r.game)&&checkedReplies.every(t=>t.end===-1||t.reply)){
    forced.push({game:r.game,start:r.start,lost:r.lost,ply:r.ply-1,step:r.step-1,
      prefix:r.line.slice(0,-1),defenses:checkedReplies});
    if(r.lost)lost++;
  }
  proof.update(JSON.stringify(checkedReplies));
  visited.add(r.game);
  total+=checkedReplies.length;
  if((j+1)%100===0)console.log(j+1,total);
}
assert.equal(forced.length,expected.first.without);
assert.equal(lost,expected.lost_first.without);
assert.equal(total,expected.every.moves);
assert.equal(visited.size,expected.first.n);
const report={n:records.length,total,input:hash(raw),claims:hash(moves),proof:proof.digest('hex'),games:visited.size,lost,forced};
const file=url('reports/frontier-next/backstep-checked');
if(existsSync(file))assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),report);
else if(process.argv.includes('--save'))writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log('OK',total,'defenses, forced',forced.length,'lost',lost);
