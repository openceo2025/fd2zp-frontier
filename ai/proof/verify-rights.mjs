// C++で発見した「3手目までに切れるかリバーシ勝ち」の全3,349入口を独立に検算。
// 着手はβ1の既存設定で、3手目の継承条件だけ直接計算する。β1の23手待ち自体は変更しない。
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
const hook=registerHooks({resolve(id,context,next){
  if (id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {newGame,legalMoves,applyMove,declareChange,declineChange,phasePly,succession,BETA1_ID,squareName}=
  await import('../../packages/engine/src/index.ts');
hook.deregister();
const src=new URL('../data/door/short/check.json',import.meta.url);
const output=new URL('../reports/frontier-next/right-3-verified.json',import.meta.url);
const {positions}=JSON.parse(readFileSync(src,'utf8'));
const hash=createHash('sha256').update(JSON.stringify(positions.map(z=>z.moves))).digest('hex');
const P=0xc000;
function root(line){
  let s=newGame('go',BETA1_ID);
  for(const m of line) {
    if(m===P+1)s=declineChange(s);
    else if(m===P+4)s=declareChange(s,'reversi');
    else {
      assert.ok(m>=0x8000 && m<=P);
      const turn=m===P?{type:'pass'}:{type:'place',kind:'KQRBNP'[m>>6&7],at:m&63};
      s=applyMove(s,turn);
    }
  }
  assert.equal(s.mode,'reversi');
  assert.equal(s.stage,'move');
  assert.equal(phasePly(s),0);
  return s;
}
const token=m=>m.type==='pass'?'pass':m.kind+'@'+squareName(m.at);
let visited=0;
function step(s,m) {
  const t=applyMove(s,m);
  if(!t.result)assert.equal(t.stage,'move');
  visited++;
  return t;
}
function tree(s,full=false) {
  const actor=s.turn;
  function last(u) {
    const rows=[];
    for (const m of legalMoves(u)) {
      const v=step(u,m);
      assert.equal(phasePly(v),3);
      const value=v.result?Number(v.result.winner===actor):succession(v.board,actor,1,false)?2:0;
      rows.push({move:token(m),value});
      if(!full && value===2)break;
    }
    assert.ok(rows.length);
    return {value:Math.max(...rows.map(x=>x.value)),rows};
  }
  function middle(t) {
    const rows=[];
    for(const m of legalMoves(t)) {
      const u=step(t,m);
      const x=u.result?{value:Number(u.result.winner===actor)}:last(u);
      rows.push({move:token(m),...x});
      if(!full&&!x.value)break;
    }
    assert.ok(rows.length);
    return {value:Math.min(...rows.map(x=>x.value)),rows};
  }
  const rows=[];
  for(const m of legalMoves(s)){
    const t=step(s,m);
    const x=t.result?{value:Number(t.result.winner===actor)}:middle(t);
    rows.push({move:token(m),...x});
    if(!full&&x.value===2)break;
  }
  assert.ok(rows.length);
  return {actor,value:Math.max(...rows.map(x=>x.value)),rows};
}

const result={hash,entries:positions.length,forceOffer:0,winOrOfferOnly:0,examples:[]};
assert.equal(positions.length,3349);
for(const [i,p] of positions.entries()) {
  const s=root(p.moves);
  assert.equal(s.turn,p.owner?'B':'W');
  const t=tree(s);
  assert.ok(t.value>0);
  if(t.value===2)result.forceOffer++;
  else {
    result.winOrOfferOnly++;
    result.examples.push({index:i,source:p.key,line:p.moves,...tree(s,true)});
  }
  if(i%500===499)console.log('checked',i+1,'nodes',visited);
}
assert.equal(result.forceOffer,3348);
assert.equal(result.winOrOfferOnly,1);
const [example]=result.examples;
assert.equal(example.actor,'B');
assert.equal(example.rows.length,5);
assert.equal(example.index,652);
let ends=0;
for (const opening of example.rows) {
  assert.equal(opening.value,1);
  const denials=opening.rows.filter(z=>z.value<2);
  assert.deepEqual(denials.map(z=>z.move),['P@a3']);
  for(const z of denials[0].rows) {
    assert.equal(z.value,1);
    ends++;
  }
}
assert.equal(ends,12);
result.visited=visited;
if(existsSync(output))assert.deepEqual(JSON.parse(readFileSync(output,'utf8')),result);
else if(process.argv.includes('--save'))writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log('OK',result.forceOffer,'plus one forced choice between allowing a switch and losing',visited);
