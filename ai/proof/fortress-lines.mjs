// 表示に必要な着手と結果だけを配布する。評価値、解析手順、個人の情報を含めない。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
const file=n=>new URL('../reports/frontier-next/'+n+'.json',import.meta.url);
const json=name=>JSON.parse(readFileSync(file(name),'utf8'));
const source=json('fortress-end');
const {proof}=json('fortress');
const checked=json('fortress-end-checked');
assert.equal(checked.input,createHash('sha256').update(JSON.stringify(source)).digest('hex'));
assert.ok(checked.readings.every(t=>t.clear===5&&!t.limited&&!t.won));
assert.deepEqual(source.opening,proof.path);
const pawn=at=>0x8000|(5<<6)|at;
const rows=source.results[checked.depths[0]].map(({token})=>{
  const [a,b]=proof.defense[token&63];
  const stay=b<0?[pawn(a)]:[pawn(a),0xc000,pawn(b)];
  const play=checked.depths.map(n=>{
    const t=source.results[n].find(r=>r.token===token);
    assert.ok(t);
    return { path:t.path, end:['W','B','D'][t.result.winner] };
  });
  return {token,stay,play};
});
assert.equal(rows.length,25);
const out={opening:proof.path,depths:checked.depths,rows};
const name='fortress-lines';
if(existsSync(file(name)))assert.deepEqual(out,json(name));
else if(process.argv.includes('--save'))writeFileSync(file(name),JSON.stringify(out)+'\n',{flag:'wx'});
console.log(rows.length,'choices',checked.games,'games',JSON.stringify(out).length,'bytes');
