// C++で見つけた全ての新しい3手勝ちを、Web版で棋譜の先頭から検算する。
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
const {newGame,legalMoves,applyMove,declineChange,evenReply,countOnBoard,opposite,
       BETA1_ID,EVEN3_ID,declareChange,phasePly}=await import('@three-rules/engine');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const data=readFileSync(new URL('../data/material/rescue-lines.json',import.meta.url),'utf8').trim();
const records=JSON.parse(data);
const file=new URL('../reports/frontier-next/rescue-checked.json',import.meta.url);
const input=createHash('sha256').update(data).digest('hex');
const expected=JSON.parse(readFileSync(new URL('../reports/frontier-next/rescue.json',import.meta.url),'utf8'));
assert.equal(records.length,expected.plans.even3.extra);
assert.equal(new Set(records.map(r=>r.line.join(','))).size,records.length);

function replay(r,id) {
  assert.equal(r.start,1);
  let s=newGame('go',id);
  for(const v of r.line){
    if(s.stage==='change'&&v<=0xc000)s=declineChange(s);
    s=perform(s,v);
  }
  if(s.stage==='change')s=declineChange(s);
  assert.equal(s.log.length+1,r.ply);
  assert.equal(s.mode,'reversi');
  assert.equal(s.turn,r.who?'B':'W');
  assert.equal(s.stage,'move');
  assert.equal(phasePly(s)+1,r.step);
  return s;
}

function verify(r) {
  const s=replay(r,EVEN3_ID);
  const old=replay(r,BETA1_ID);
  assert.deepEqual(s.board,old.board);
  assert.notEqual(perform(old,r.move).stage,'change');
  const last=perform(s,r.move);
  assert.ok(evenReply(last));
  const own=countOnBoard(last.board,s.turn);
  const other=countOnBoard(last.board,opposite(s.turn));
  assert(own<=other);
  const chess=declareChange(last,'chess');
  const replies=legalMoves(chess);
  assert(replies.length>0);
  const proof=[];
  for(const defense of replies){
    const next=applyMove(chess,defense);
    assert.equal(next.stage,'move');
    assert.equal(next.turn,s.turn);
    const mate=legalMoves(next).find(move=>{
      const end=applyMove(next,move);
      return end.result?.reason==='checkmate'&&end.result.winner===s.turn;
    });
    assert.ok(mate);
    proof.push([token(defense),token(mate)]);
  }
  return {own,other,proof};
}

let n=0,max=0,eq=0,exempt=0,passes=0;
const all=createHash('sha256');
const examples=[];
for(const r of records){
  const stats=verify(r);
  const {own,other,proof}=stats;
  n+=proof.length;
  max=Math.max(max,proof.length);
  if(own===other)eq++;
  if(own<13)exempt++;
  if(r.move===0xc000)passes++;
  all.update(JSON.stringify(stats));
  if(r.lost) examples.push({...r,...stats});
}
const select=(rows)=>rows.toSorted((a,b)=>a.ply-b.ply||a.game-b.game)[0];
const shortest=select(examples);
const tied=select(examples.filter(t=>t.other===t.own));
const many=select(examples.filter(t=>t.proof.length===max));
const out={input,proof:all.digest('hex'),positions:records.length,games:new Set(records.map(t=>t.game)).size,
           lost:new Set(examples.map(t=>t.game)).size,defenses:n,max,equal:eq,exempt,passes,shortest,tied,many};
assert.equal(out.games,expected.plans.even3.new[1]);
assert.equal(out.lost,expected.plans.even3.lost[1]);
const plain=JSON.parse(JSON.stringify(out));
if (existsSync(file))assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),plain);
else if(process.argv.includes('--save'))writeFileSync(file,JSON.stringify(out,null,2)+'\n',{flag:'wx'});
console.log('OK',records.length,'defenses',n,'max',max,'tie',eq,'<13',exempt,'pass',passes);
const label=t=>t===0xc001?'·':t>=0xc002?['→C','→G','→R'][t-0xc002]:notation(t);
console.log('Shortest',shortest.line.map(label).join(' '),notation(shortest.move),shortest.proof.map(p=>p.map(notation)));
