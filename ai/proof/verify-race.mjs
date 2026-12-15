// リバーシの最速変更の例を独立した対戦用の規則で読み直す。
import { setPriority, constants } from 'node:os';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({ resolve(s,ctx,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,ctx);
}});
const { newGame, legalMoves, applyMove }=await import('@three-rules/engine');
const { token }=await import('../../apps/web/src/study/study-move.ts');
const { perform }=await import('../../apps/web/src/study/read.ts');
const path=new URL('../reports/frontier-next/race-pure.json',import.meta.url);
const r=JSON.parse(readFileSync(path,'utf8')).rows.wave;
assert.equal(r.m,22);

let counts=[0,0,0];
const order=(a,b)=>a-b;
function claim(s) {
  for(const move of legalMoves(s)){
    counts[2]++;
    if(applyMove(s,move).stage==='change') return true;
  }
  return false;
}

for(const [name,item] of Object.entries(r.evidence)) {
  const s=item.prefix.reduce(perform,newGame('reversi','frontier-b1'));
  assert.equal(s.log.length,20);
  assert.equal(s.turn,'B');
  const status=item.status;
  const blocks=[],answers=[],opportunities=[];
  let kDenied=false;
  const legal=legalMoves(s);
  assert.equal(legal.length,status.prior);
  for(const u of legal) {
    counts[0]++;
    const t=applyMove(s,u);
    assert.notEqual(t.stage,'change');
    if(t.result) continue;
    const replies=legalMoves(t).map(v=>applyMove(t,v));
    counts[1]+=replies.length;
    assert.ok(replies.length);
    if(replies.some(p=>p.stage==='change')) {
      opportunities.push(token(u));
      continue;
    }
    if(replies.some(p=>!p.result&&['W','B'].every(c=>p.board.filter(d=>d?.color===c).length>=13))) kDenied=true;
    blocks.push(token(u));
    if(replies.every(p=>!p.result&&claim(p))) answers.push(token(u));
  }
  assert.equal(kDenied,status.king_denied);
  assert.deepEqual(answers.sort(order),status.answers.sort(order));
  assert.deepEqual(blocks.sort(order),status.blocks.sort(order));
  assert.equal(opportunities.length,status.offers);
  assert.equal(opportunities.includes(item.action),status.allowed);
  assert.equal(answers.includes(item.action),status.secured);
  assert.equal(status[name],true);
}
console.log('β1',Object.keys(r.evidence).length,counts);
