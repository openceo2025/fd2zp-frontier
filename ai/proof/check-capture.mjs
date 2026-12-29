// 全初手と応手から、相手に一番うまく守られたときに一手で取れる石の数を確かめる。
import { registerHooks } from 'node:module';
import { setPriority,constants } from 'node:os';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next) {
  if (id==='@three-rules/engine') return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,ctx);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {perform}=await import('../../apps/web/src/study/read.ts');
const {gameForReplay,legalMoves,declareChange,applyMove,MODES}=await import('../../packages/engine/src/index.ts');
const token=m=>m.from+(m.to<<6)+(m.promotion?'KQRBNP'.indexOf(m.promotion)<<12:0);
const counts={positions:0,positives:0,legal:0,replies:0,continuations:0};
const checked=[];
function capture(s) {
  const other=s.turn==='W'?'B':'W';
  const n=s.board.reduce((n,p)=>n+Number(p?.color===other),0);
  let best=0;
  for(const m of legalMoves(s)){
    if(m.type==='pass')continue;
    counts.continuations++;
    const t=applyMove(s,m);
    const got=n-t.board.reduce((n,p)=>n+Number(p?.color===other),0);
    if(got>best)best=got;
  }
  return best;
}
function solve(after){
  const s=declareChange(after,'go');
  const moves=legalMoves(s);
  let value=Infinity;
  const pass=moves.findIndex(m=>m.type==='pass');
  assert.notEqual(pass,-1);
  // 保証0個の証明には、1手でも防げれば足りる。
  for(const m of [moves[pass],...moves.filter((_,i)=>i!==pass)]) {
    counts.replies++;
    const t=applyMove(s,m);
    if(t.stage!=='move')return 0;
    value=Math.min(value,capture(t));
    if(value===0)break;
  }
  return value;
}
for await(const raw of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const {history,source,edition,start,prefix,expected:r,recorded}=JSON.parse(raw);
  const s=prefix.reduce(perform,gameForReplay(MODES[start],edition||undefined));
  assert.equal(s.mode,'chess',source);
  assert.equal(s.turn,['W','B'][r.who]);
  assert.equal(s.log.length+1,r.ply);
  const all=legalMoves(s);
  assert.equal(all.length,r.moves,source);
  const values={};
  for(const m of all) {
    const t=applyMove(s,m);
    if(t.stage!=='change')continue;
    values[token(m)]=solve(t);
    counts.legal++;
  }
  assert.equal(Object.keys(values).length,r.legal,source);
  assert.equal(values[recorded]??0,r.actual,source);
  assert.equal(Math.max(...Object.values(values)),r.best,source);
  const answers=Object.keys(values).map(Number).filter(a=>r.best>0&&values[a]===r.best);
  assert.equal(answers.length,r.ties,source);
  if(r.best>0){
    assert.ok(answers.includes(r.move),source);
    counts.positives++;
  }
  const board=s.turn+s.board.map(p=>p?(p.color==='W'?p.kind:p.kind.toLowerCase()):'.').join('');
  counts.positions++;
  checked.push({history,board,answers});
  if(counts.positions===1||counts.positions%80===0)console.error(source,r.best,answers,counts.positions);
}
console.log(JSON.stringify({counts,checked}));
