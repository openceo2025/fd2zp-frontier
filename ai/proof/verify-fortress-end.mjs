// 25通りをWeb版で再現する。終局の報告と短手数の強制勝ちを独立に確かめる。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setPriority, constants } from 'node:os';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({ resolve(s,ctx,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,ctx);
}});
const { newGame, declareChange, REPLY_STUDY, mustChange, playTurn, legalMoves, applyMove, nextMode }=await import('@three-rules/engine');
const { token }=await import('../../apps/web/src/study/study-move.ts');
const { deepen, initialReading, doneReading }=await import('@three-rules/engine/reading');
const { perform }=await import('../../apps/web/src/study/read.ts');

const file=n=>new URL('../reports/frontier-next/'+n+'.json',import.meta.url);
const json=name=>JSON.parse(readFileSync(file(name),'utf8'));
const doc=json('fortress-end');
assert.deepEqual(doc.opening,json('fortress').proof.path);
const root=doc.opening.reduce(perform,newGame('go',REPLY_STUDY[0]));
const actions=legalMoves(root).map(token).sort((a,b)=>a-b);
assert.equal(root.turn,'B');
assert.equal(root.log.length,26);
assert.equal(actions.length,25);
const colors=['W','B',null];
const reasons=['','kingCapture','checkmate','stalemate','threefold','fiftyMove','insufficientMaterial'];
function verify(t,win,moves,d) {
  if (t.result) {
    assert.equal(t.result.winner,win);
    assert.equal(moves.length,0);
    return 0;
  }
  assert.ok(d>0 && moves.length);
  if (t.turn===win) assert.equal(moves.length,1);
  else {
    const actions=legalMoves(t).flatMap(m=>{
      const p=applyMove(t,m);
      const a=token(m)+'/';
      return p.stage==='change' ? [...(mustChange(p)?[]:[a]),a+nextMode(p)] : [a];
    });
    assert.deepEqual(moves.map(r=>token(r.move)+'/'+(r.change??'')).sort(),actions.sort());
  }
  return 1+Math.max(...moves.map(m=>verify(playTurn(t,m.move,m.change),win,m.next,d-1)));
}


function verifyLine(pos,row){
  const end=row.path.reduce(perform,pos);
  assert.equal(end.log.length,27+row.path.length);
  assert.equal(end.log.length,row.result.ply);
  assert.deepEqual(end.result,{mode:'chess',winner:colors[row.result.winner],reason:reasons[row.result.reason]});
}
const depths=[5000,50000,200000];
assert.deepEqual(Object.keys(doc.results).map(Number),depths);
for(const n of depths)assert.deepEqual(doc.results[n].map(t=>t.token).sort((a,b)=>a-b),actions);
const readings=[];
const cap=2_000_000;
let games=0,plies=0;
for(const action of actions){
  const pos=declareChange(perform(root,action),'chess');
  assert.equal(pos.turn,'W');
  assert.equal(pos.stage,'move');
  const results=depths.map(n=>doc.results[n].find(t=>t.token===action));
  const name=results[0].placement;
  for (const t of results) {
    assert.equal(t.placement,name);
    verifyLine(pos,t);
    games++;
    plies+=t.path.length;
  }
  let a=initialReading();
  while(!doneReading(a))a=deepen(pos,a,cap);
  if(a.win)assert.equal(verify(pos,a.win.by,a.win.moves,5),a.win.plies);
  readings.push({action,name,clear:a.clear,checked:a.checked,won:a.win?.by??null,plies:a.win?.plies??null,
    limited:!!a.limited,outcomes:results.map(t=>colors[t.result.winner])});
  console.log(name,a.clear,a.checked,a.win?.by??'-',a.win?.plies??'-');
}
const report={input:createHash('sha256').update(JSON.stringify(doc)).digest('hex'),games,plies,depths,cap,readings};
const out='fortress-end-checked';
if(existsSync(file(out)))assert.deepEqual(report,json(out));
else if(process.argv.includes('--save'))writeFileSync(file(out),JSON.stringify(report,null,1)+'\n',{flag:'wx'});
console.log(games,'games',plies,'plies',readings.filter(r=>r.limited).length,'unresolved');
