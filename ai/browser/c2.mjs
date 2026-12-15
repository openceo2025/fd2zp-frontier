// 白の22手目から、どの手で変更付き3手詰みを防げたか。node ai/browser/c2.mjs [--save]
import { registerHooks } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_LOW);
const hook=registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { legalMoves, playTurn, MODES }=await import('@three-rules/engine');
const { playExample, solution }=await import('../../apps/web/src/study/spot.ts');
const { findSwitchWins }=await import('../../apps/web/src/study/switch-search.ts');
const { token,notation,preview }=await import('../../apps/web/src/study/study-move.ts');
hook.deregister();
const dir=new URL('../reports/frontier-next/',import.meta.url);
const { games }=JSON.parse(readFileSync(new URL('cold.json',dir),'utf8'));
const label=m=>notation(token(m));
const moves=s=>legalMoves(s).map(label);
const act=(s,name)=>preview(s,legalMoves(s).find(m=>label(m)===name));
const branches=s=>{
  if (s.result) return [];
  return legalMoves(s).flatMap(m=>{
    const {stay,fire}=preview(s,m);
    return fire?[stay,fire]:[stay];
  });
};
const path=t=>t.log.at(-1).change?label(t.log.at(-1).move)+'→'+t.mode:label(t.log.at(-1).move);
function three(s) {
  assert.equal(s.mode,'reversi');
  assert.equal(s.turn,'B');
  const seen=findSwitchWins(s,1000000);
  assert.equal(seen.options,seen.tested);
  const proofs={};
  let allowed=0;
  // 検討画面の読みに依存せず、各変更・白の各応手から黒の詰みを探す。反証1件で棄却できる。
  for (const m of legalMoves(s)) {
    const {fire}=preview(s,m);
    if(!fire) continue;
    allowed++;
    const checks={};
    const replies=branches(fire);
    assert.ok(replies.length);
    let won=true;
    for (const reply of replies) {
      const finish=reply.mode==='chess'&&!reply.result?legalMoves(reply).filter(b=>{
        const t=playTurn(reply,b);
        return t.result?.reason==='checkmate'&&t.result.winner==='B';
      }).map(label):[];
      if(!finish.length) { won=false; break; }
      checks[path(reply)]=finish;
    }
    if(won)proofs[label(m)]=checks;
  }
  assert.equal(allowed,seen.switches);
  assert.deepEqual(Object.keys(proofs),seen.wins.map(a=>label(a.move)));
  for(const win of seen.wins) {
    const byMove=proofs[label(win.move)];
    assert.deepEqual(win.proof.moves.map((_,i)=>path(solution(s,win,i)[2])),Object.keys(byMove));
    win.proof.moves.forEach((_,i)=>{
      const line=solution(s,win,i);
      assert.ok(byMove[path(line[2])].includes(path(line[3])));
    });
  }
  return {legal:seen.options,allowed,proofs};
}
function defend(s) {
  const replies=branches(s);
  assert.ok(replies.every(x=>!x.result&&x.mode==='reversi'));
  const all=Object.fromEntries(replies.map(q=>[path(q),three(q)]));
  const safe=Object.keys(all).filter(k=>!Object.keys(all[k].proofs).length);
  return {n:replies.length,safe,all};
}
const study={};
for (const [budget,i] of [[64,3],[256,21]]){
  const p=playExample(budget);
  const g=games[i];
  assert.equal(g.model,'A50');assert.equal(g.sims,budget);assert.equal(g.depth,3);
  assert.deepEqual(p.at(-1).log.map(t=>[token(t.move),t.change?MODES.indexOf(t.change.to):null]),g.entry.line);
  const w24=defend(p[23]),w26=defend(p[25]),w28=defend(p[27]);
  const b25=w24.all.Ra1;
  assert.deepEqual(w24.safe,['Bf3','Rg4','Rg7','Ng7']);
  assert.deepEqual(b25,{legal:54,allowed:54,proofs:{Rh4:{'h6–g5':['h4–h5']}}});
  assert.equal(w26.n,budget===64?6:8);
  assert.equal(w26.safe.length,w26.n);
  study[budget]={w24,w26,w28};
  console.log(budget,w24.safe,w26.n,w28.n,w28.safe);
}
const a=playExample(64),b=playExample(256);
assert.deepEqual(a[21],b[21]);
assert.equal(moves(a[25]).includes('Rf3'),false);
assert.equal(moves(b[25]).includes('Rf3'),true);
assert.deepEqual(study[256].w28.safe,['Bh7','Nh7','Ph7']);
assert.deepEqual(Object.keys(study[256].w28.all.Nc6.proofs),['Rg4','Pg4','Rh5','Ph5']);
// 白の置いた駒だけを差し替え、黒白とも次は同じ升・同じ種類で指す。分岐を混ぜない。
const paired={};
for(const f of ['Rc2','Bc2','Nc2','Pc2']){
  const q=['Ph8','Ra1','Pg7'].reduce((s,m)=>act(s,m).stay,act(a[21],f).stay);
  const responses=moves(q);
  const attempt=line=>{
    let s=q;
    for(const m of line){
      if(!moves(s).includes(m))return {blocked:m,ply:s.log.length+1};
      s=act(s,m).stay;
    }
    return three(s);
  };
  const afterNg4=attempt(['Ng4','Kc6','Bb6']),afterRf3=attempt(['Rf3','Kd7','Nc6']);
  paired[f]={responses,afterNg4,afterRf3};
  console.log(f,responses.length,...[afterNg4,afterRf3].map(t=>t.blocked||Object.keys(t.proofs)));
}
const file=new URL('c2.json',dir);
const report={study,paired};
if(process.argv.includes('--save'))writeFileSync(file,JSON.stringify(report,null,2)+'\n');
else assert.deepEqual(report,JSON.parse(readFileSync(file,'utf8')));
