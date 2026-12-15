// C++の全手読みで付けた正解を、棋譜の開始からWeb用のTSだけで再計算する。
// 読み手の着手は元の実測値を使い、合法性・勝敗・盤面を検算する。
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { setPriority,constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
const hook=registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const {newGame,BETA1_ID,legalMoves}=await import('@three-rules/engine');
const {token,playCode}=await import('../../apps/web/src/study/study-move.ts');
const {readDiscs}=await import('@three-rules/engine/reading');
hook.deregister();
const data=JSON.parse(readFileSync(new URL('../reports/frontier-next/endplay.json',import.meta.url),'utf8'));
const tests=JSON.parse(readFileSync(new URL('../../apps/web/src/study/discs.json',import.meta.url),'utf8'));
assert.equal(data.meta.spec.edition.id,BETA1_ID);
const actions=([m,to])=>m+(to===null?0:((to+1)<<16));
let turns=0,pairs=0,branches=0,seen=0;
const compute=[];
for(const [i,r] of data.questions.entries()){
  const moves=r.turns.map(actions);
  let s=newGame('chess',BETA1_ID);
  const set=tests.find(q=>q.number===i);
  if(set) {
    seen++;
    assert.deepEqual(set.position,r.attack?moves.slice(0,-1):moves);
    assert.equal(set.attack,r.attack?r.attack[0]:null);
    assert.deepEqual(set.answers,r.answers);
  }
  for(const [j,m] of moves.entries()) {
    if(r.attack&&j===moves.length-1) {
      const a=readDiscs(s).find(v=>v.at===(m&63));
      assert.ok(a && a.margin<0);
      assert.deepEqual([a.margin,a.replies.length,a.replies.filter(v=>v.margin>=0).length,
                        a.replies.filter(v=>v.margin>0).length],r.attack[1]);
      pairs++;
    }
    s=playCode(s,m);turns++;
  }
  assert.equal(s.turn,r.side?'B':'W');
  const t=performance.now();
  const candidates=readDiscs(s);
  compute.push(performance.now()-t);
  assert.deepEqual(Object.fromEntries(candidates.map(x=>[String(x.at),x.margin])),r.options);
  const valid=legalMoves(s).map(token);
  assert.equal(Object.keys(r.answers).length,9);
  for(const m of Object.values(r.answers))assert.ok(valid.includes(m));
  branches+=candidates.length;
}
assert.equal(seen,16);
console.log('OK',data.questions.length,'positions',turns,'moves',branches,'branches',pairs,'after one move',
  seen,'published positions',Math.round(Math.max(...compute)),'ms slowest');
