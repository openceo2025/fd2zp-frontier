// 3手の各枝について、C++の入れ子になった最小・最大と位置数をウェブ版で再計算する。
// 甲の3手目は全て王の最低枚数を免除して判定。実際のE3とは各手でも照合する。
import {setPriority,constants} from 'node:os';
import {registerHooks} from 'node:module';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,applyMove,EVEN3_ID,countOnBoard,opposite,declareChange,initModeState,succession}
  =await import('@three-rules/engine');
const {perform}=await import('../../apps/web/src/study/read.ts');
const read=s=>JSON.parse(readFileSync(new URL('../reports/frontier-next/'+s+'.json',import.meta.url),'utf8'));
const inf=65;
const gap=(s,c)=>countOnBoard(s.board,c)-countOnBoard(s.board,opposite(c));
const rate=(rows,fn)=>Array.from({length:6},(_,i)=>fn(...rows.map(a=>a[i])));
const min=v=>rate(v,Math.min),max=v=>rate(v,Math.max);
const restrict=(rows,fn)=>{
  const k=fn(...rows.map(a=>a.k));
  return rows.filter(a=>a.k===k);
};
const work=[0,0,0,0];
const branches=(s,n)=>legalMoves(s).map(move=>{
  work[n]++;
  const t=applyMove(s,move);
  const k=countOnBoard(s.board,opposite(s.turn))-countOnBoard(t.board,opposite(s.turn));
  return {move,t,k};
});
function solve(r){
  const start=r.line.reduce(perform,newGame('go',EVEN3_ID));
  assert.equal(start.mode,'reversi');
  assert.equal(start.modes.length,2);
  const who=start.turn;
  const bad=(s)=>[inf,inf,inf,inf,inf,s.result?.winner===who||s.result?.winner===null?-inf:inf];
  const third=s=>{
    if(s.result)return bad(s);
    assert.equal(s.turn,who);
    const values=branches(s,2).map(({t,k})=>{
      if(t.result)return bad(t);
      const d=gap(t,who);
      const pair=succession(t.board,who,1,false);
      assert.equal(t.stage==='change',Boolean(pair&&d<=0));
      if(!pair)return bad(t);
      const chess={...t,turn:opposite(who),mode:'chess',stage:'move',board:pair.board,modes:[...t.modes,'chess']};
      initModeState(chess,false);
      if(t.stage==='change')assert.deepEqual(declareChange(t,'chess').board,pair.board);
      const unsafe=legalMoves(chess).some(m=>{
        work[3]++;
        return applyMove(chess,m).result?.winner===opposite(who);
      });
      if(unsafe)return [d,...bad(t).slice(1)];
      return [d,d,gap(s,who),k||inf,k===1?-inf:d,d];
    });
    return min(values);
  };
  const before=work.slice();
  const roots=branches(start,0).map(({t,move,k})=>{
    if(t.result)return {k,move,values:[bad(t),bad(t),bad(t)]};
    assert.equal(t.turn,opposite(who));
    const b=branches(t,1).map(x=>({...x,y:third(x.t)}));
    return {k,move,values:[b,restrict(b,Math.min),restrict(b,Math.max)].map(list=>max(list.map(x=>x.y)))};
  });
  const a=[roots,restrict(roots,Math.min),restrict(roots,Math.max)].map(list=>min(list.map(x=>x.values[0])));
  for(const j of [1,2])a.push(min(roots.map(x=>x.values[j])));
  const points=ok=>new Set(roots.filter(x=>ok(x.values[0])).map(x=>x.move.at)).size;
  const out=[...a.flat(),Number(who==='B'),gap(start,who),points(()=>true),points(x=>x[1]<=0),
    points(x=>x[3]===1),points(x=>x[4]<=0),...work.slice(0,3).map((v,i)=>v-before[i])];
  assert.deepEqual(out,r.want,'入口 '+r.index+' の3手読みが異なります');
}
const tags=process.argv.slice(2);
assert.ok(tags.length);
for(const tag of tags){
  assert.ok(['even','pure'].includes(tag));
  const {src,checks}=read('gate-checks-'+tag);
  assert.equal(read('gate-'+tag).src,src);
  for(const r of checks)solve(r);
  console.log('OK',tag,checks.length,'boards, cumulative turns',work);
}
