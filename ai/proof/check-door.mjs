// 同じ入口がWeb版で合法か。到達性探索の最初の層と、手順を問わず移れない十分条件を照合。
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
registerHooks({resolve(id,context,next){
  if (id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,context);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {gameForReplay,legalMoves,applyMove,declareChange,declineChange,changeOption,BETA1_ID}=
  await import('../../packages/engine/src/index.ts');
const {succession}=await import('../../packages/engine/src/crown.ts');
const {options,positions}=JSON.parse(readFileSync(process.argv[2],'utf8'));
const entries=Object.entries(options);
const P=0xc000;
const decode=m=>m===P ? {type:'pass'} : {type:'place',at:m&63,kind:'KQRBNP'[(m>>6)&7]};
function root(history) {
  let s=gameForReplay('go');
  for(const m of history) {
    if(m===P+1)s=declineChange(s);
    else if(m===P+4)s=declareChange(s,'reversi');
    else {
      assert.ok(m>=0x8000 && m<=P);
      s=applyMove(s,decode(m));
    }
  }
  assert.equal(s.mode,'reversi');
  assert.equal(s.stage,'move');
  return s;
}
function cause(s,r,empty){
  if (!r.crown){
    const k=s.board.flatMap((p,i)=>p?.kind==='K'?[i]:[]);
    if (k.length<Number(s.kingPlaced.W)+Number(s.kingPlaced.B)) return 1;
    if(k.length===2 && Math.abs((k[0]%8)-(k[1]%8))<=1 && Math.abs((k[0]>>3)-(k[1]>>3))<=1)return 2;
  }
  if (!r.spark && 2*empty<=r.hold2) return 3;
  if (!r.heirs && r.crown>=32)return 4;
  return 0;
}
function immediate(s) {
  const answers=entries.map(()=>0);
  const betaIndex=entries.findIndex(([k])=>k==='beta1');
  for(const m of legalMoves(s)){
    const u=applyMove(s,m);
    if(u.result)continue;
    const turned=u.log.at(-1).flipped.length;
    const cache=new Map();
    for(const [idx,[name,r]] of entries.entries()){
      if (answers[idx])continue;
      if (name==='classic'){
        answers[idx]=Number(u.stage==='change');
      }else if(name==='beta1'){
        answers[betaIndex]=Number(changeOption({...u,edition:BETA1_ID},s.turn).available);
      }else if (!(r.hold2>1) || (r.spark && r.response!==1 && turned>=Math.abs(r.spark))) {
        const key=[r.crown,r.nocheck,r.heirs].join(',');
        if(!cache.has(key))cache.set(key,Number(!!succession(u.board,s.turn,r.crown,!!r.nocheck,undefined,!!r.heirs)));
        answers[idx]=cache.get(key);
      }
    }
  }
  return answers;
}
for(const p of positions) {
  const s=root(p.moves);
  assert.equal(s.turn,p.owner?'B':'W');
  assert.equal(s.board.filter(c=>c==null).length,p.empty);
  assert.deepEqual(entries.map(([,r])=>cause(s,r,p.empty)),p.cause);
  assert.deepEqual(immediate(s),p.immediate);
}
console.log('OK: Web entry, structural obstruction and immediate opportunity for',positions.length,'boards x',entries.length,'rules');
