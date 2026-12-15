// 変更権が残っていても、空きが41あるまま終局する実例。Webルールだけで全応手を列挙。
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
const hook=registerHooks({resolve(id,context,next){
  if(id.startsWith('./') && !id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {newGame,legalMoves,applyMove,declareChange,declineChange,phasePly,succession,BETA1_ID,squareName}=
  await import('../../packages/engine/src/index.ts');
hook.deregister();

const {results}=JSON.parse(readFileSync(new URL('../reports/frontier-next/entry-openhand.json',import.meta.url),'utf8'));
const examples=results.k3h3.never;
assert.deepEqual(examples.map(x=>x.index),[1522,1602,2057,4049]);
for(const {index,moves} of examples){
  let s=newGame('go',BETA1_ID);
  for (const m of moves){
    if (m===0xc001) s=declineChange(s);
    else if(m===0xc004) s=declareChange(s,'reversi');
    else {
      assert.ok(m>=0x8000 && m<=0xc000);
      s=applyMove(s,m===0xc000?{type:'pass'}:{type:'place',kind:'KQRBNP'[m>>6&7],at:m&63});
    }
  }
  assert.equal(s.mode,'reversi');
  assert.equal(phasePly(s),0);
  const [at,winner]=index===2057?['e6','W']:index===4049?['a3','B']:['f1',null];
  const counters=legalMoves(s);
  assert.ok(counters.length);
  let leaves=0;
  for (const m of counters) {
    const t=applyMove(s,m);
    // 枚数3、初手解禁なら、どの手にもチェスへの進路がある。
    assert.ok(succession(t.board,s.turn,3,false));
    const reply=legalMoves(t).find(z=>z.type==='place' && z.kind==='P' && squareName(z.at)===at);
    assert.ok(reply);
    const u=applyMove(t,reply);
    if (u.result) {
      assert.equal(index,4049);
      assert.equal(phasePly(u),2);
      assert.equal(u.result.winner,winner);
      leaves++;
      continue;
    }
    assert.ok(legalMoves(u).length);
    for(const q of legalMoves(u)){
      const w=applyMove(u,q);
      assert.equal(phasePly(w),3);
      assert.equal(w.result.winner,winner);
      if(index===2057) {
        assert.equal(w.board.filter(x=>x?.color==='B').length,11);
        assert.equal(w.board.filter(x=>x?.color==='W').length,12);
      }
      leaves++;
    }
  }
  if(index===2057) {
    assert.equal(counters.length,15);
    assert.equal(leaves,84);
  }
  console.log({index,actor:s.turn,counters:counters.length,reply:at,leaves,winner});
}
