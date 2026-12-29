// 研究当時の「双方5か所」の設定で4区画の例を通しで打つ。全列挙した図から条件別に1つ取り、並べ方と使う駒を変える。
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {setPriority,constants} from 'node:os';
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
registerHooks({resolve(s,c,next){if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';return next(s,c);}});
const {gameForReplay,playTurn,BETA1_ID,ANSWER15_ID,GUARD_STUDY_ID}=await import('@three-rules/engine');
const {reversiLegalPoints}=await import('../../packages/engine/src/reversi.ts');
const examples=JSON.parse(readFileSync(new URL('../reports/frontier-next/tiles-sample.json',import.meta.url),'utf8'));
const order=(arr,seed)=>{
  const copy=arr.slice();
  for(let i=copy.length-1;i>0;i--){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const j=seed%(i+1);
    [copy[i],copy[j]]=[copy[j],copy[i]];
  }
  return copy;
};
let total=0;
const min={W:64,B:64};
for(let n=16;n<=59;n++){
  const tiles=examples[n];
  assert.equal(tiles.length,4);
  const points=[[],[]];
  for(const [j,code]of tiles.entries()){
    let k=code;
    for(let a=0;a<16;a++){
      const color=k%3;
      if(color)points[color-1].push((j%2)*4+Math.floor(j/2)*32+(a%4)+Math.floor(a/4)*8);
      k=Math.floor(k/3);
    }
    assert.equal(k,0);
  }
  assert.deepEqual(points.map(p=>p.length),[Math.ceil(n/2),Math.floor(n/2)]);
  for(const rep of [0,1,2]){
    const coords=points.map((p,c)=>order(p,507*n+143*rep+c));
    const kinds=points.map((p,c)=>['K',...order([
      ...['QRRBBNN','','BRN'][rep],...'P'.repeat(p.length-1-([7,0,3][rep]))],561*n+rep+c)]);
    for(const id of [undefined,BETA1_ID,ANSWER15_ID,GUARD_STUDY_ID]){
      let s=gameForReplay('go',id);
      for(let ply=0;ply<n;ply++){
        const side=ply%2,j=Math.floor(ply/2);
        s=playTurn(s,{type:'place',kind:kinds[side][j],at:coords[side][j]},ply===n-1?'reversi':undefined);
      }
      assert.equal(s.log.length,n);
      assert.equal(s.removed.length,0);
      assert.equal(s.mode,'reversi');
      for(const side of ['B','W']){
        const m=reversiLegalPoints(s.board,side).length;
        min[side]=Math.min(min[side],m);
        assert.ok(m>=5);
      }
      assert.ok(!s.result);
      total++;
    }
  }
}
assert.equal(total,528);
console.log('OK',total,'games · 16–59 plies · 0 captures · minimum legal placements',min);
