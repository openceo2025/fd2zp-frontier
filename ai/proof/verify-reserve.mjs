// β1で見送りの後の石差と、チェスの詰みを対戦用の規則だけで独立に検査。
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
const hook=registerHooks({resolve(id,context,next){
  if (id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if (id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {newGame,legalMoves,playTurn,declareChange,declineChange,applyMove,BETA1,BETA1_ID,hasChange,phasePly}=
  await import('../../packages/engine/src/index.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
hook.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);

const base=new URL('../reports/frontier-next/',import.meta.url);
const raw=readFileSync(new URL('reserve-pure.json',base),'utf8').replaceAll('\r\n','\n');
const input=JSON.parse(raw);
const p=input.rules.wave;
assert.deepEqual([p.crown,p.hold1,p.hold2,p.safe-1,p.komi,p.nocheck,p.spark,p.limit2,p.heirs],
  [BETA1.chessMinimum,BETA1.firstFrom,BETA1.secondFrom,BETA1.reversiPoints,BETA1.komi,0,0,0,0]);
assert.ok(!BETA1.bothSafe&&!BETA1.earlyFlip&&!BETA1.natural);
const kind=k=>'KQRBNP'.indexOf(k);
const code=m=>m.type==='pass'?0xc000:m.type==='place'?0x8000|(kind(m.kind)<<6)|m.at:
  m.from|(m.to<<6)|(m.promotion?kind(m.promotion)<<12:0);
let tested=0;
function play(s,m) {
  ++tested;
  return playTurn(s,m);
}
const opposite=c=>c==='B'?'W':'B';
function move(s,n){
  const m=legalMoves(s).find(x=>code(x)===n);
  assert.ok(m,n.toString());
  return m;
}
function score(s,us) {
  return s.board.reduce((z,c)=>z+(c==null?0:c.color===us?1:-1),0);
}
const memo=new Map();
function discs(s,us) {
  assert.equal(s.mode,'reversi');
  if(s.result){
    assert.equal(s.result.reason,'reversiCount');
    const margin=score(s,us);
    assert.equal(s.result.winner,margin>0?us:margin===0?null:opposite(us));
    return {margin,line:[]};
  }
  const key=us+s.turn+s.board.map(c=>c?.color??'.').join('');
  if(memo.has(key))return memo.get(key);
  // 色だけで点を比較。棋譜復元時も駒種が合法になるよう着点を記録しておく。
  const seen=new Set();
  let best=null;
  for(const m of legalMoves(s)){
    const at=m.type==='pass'?64:m.at;
    if(seen.has(at))continue;
    seen.add(at);
    const q=discs(play(s,m),us);
    if(!best || (s.turn===us?q.margin>best.margin:q.margin<best.margin))best={margin:q.margin,line:[at,...q.line]};
  }
  assert.ok(best);
  memo.set(key,best);
  return best;
}

function replay(s,plan,us){
  const line=[];
  for(const at of plan.line) {
    const m=legalMoves(s).find(m=>(m.type==='pass'?64:m.at)===at);
    assert.ok(m);
    line.push(code(m));
    s=play(s,m);
  }
  assert.equal(s.result.reason,'reversiCount');
  assert.equal(score(s,us),plan.margin);
  return {margin:plan.margin,line};
}

function finish(s,us){
  assert.equal(s.mode,'chess');
  if(s.result)return null;
  assert.equal(s.turn,us);
  for(const m of legalMoves(s)){
    const u=play(s,m);
    if(u.result?.reason==='checkmate' && u.result.winner===us)return code(m);
  }
  return null;
}
function second(s,us) {
  if(s.result)return null;
  assert.equal(s.mode,'chess');
  assert.notEqual(s.turn,us);
  const proof=[];
  for(const m of legalMoves(s)){
    const f=finish(play(s,m),us);
    if(f===null)return null;
    proof.push([code(m),f]);
  }
  assert.ok(proof.length);
  return proof;
}
function punishment(s){
  const us=s.turn;
  const one=finish(s,us);
  if(one!==null)return {move:one,proof:[]};
  for(const m of legalMoves(s)){
    const proof=second(play(s,m),us);
    if(proof)return {move:code(m),proof};
  }
  return null;
}

function threats(s,us) {
  const out=[];
  if(s.result)return out;
  assert.equal(s.turn,us);
  for(const m of legalMoves(s)){
    const a=applyMove(s,m);
    if(a.stage!=='change')continue;
    const proof=second(declareChange(a,'chess'),us);
    if(proof)out.push({move:code(m),proof});
  }
  return out;
}

function solve(r,i){
  const root=r.prefix.reduce(perform,newGame('go',BETA1_ID));
  const us=root.turn;
  assert.equal(r.key,'wave');
  assert.ok(root.mode==='reversi'&&root.stage==='move'&&root.modes.length===2);
  assert.equal(hasChange(root,us),true);
  assert.equal(hasChange(root,opposite(us)),false);
  assert.equal(phasePly(root)+1,r.action.step);
  assert.equal(us,r.action.side?'B':'W');
  assert.equal(root.board.filter(x=>!x).length,r.action.empty);
  assert.equal(legalMoves(root).length,r.action.actions);
  const pure=discs(root,us);
  assert.equal(pure.margin,r.action.pure);
  assert.equal(threats(root,us).length,r.immediate);
  const a=applyMove(root,move(root,r.action.move));
  assert.equal(+(a.stage==='change'),r.action.option);
  const wait=a.stage==='change'?declineChange(a):a;
  // 添字2で即時宣言が危険という仮説を見た後に追加した証明。チェスは完全解析しない。
  const immediate=a.stage==='change'?punishment(declareChange(a,'chess')):null;
  assert.equal(discs(wait,us).margin,r.action.floor);
  const moves=legalMoves(wait);
  assert.equal(moves.length,r.replies.length);
  const replies=r.replies.map(v=>{
    const m=move(wait,v.reply);
    const u=play(wait,m);
    const d=discs(u,us);
    assert.equal(v.margin,d.margin);
    const attacks=threats(u,us);
    assert.equal(v.attack>=0,attacks.length>0);
    assert.ok(d.margin>0||attacks.length>0);
    if(v.attack>=0)assert.equal(attacks.find(t=>t.move===v.attack)?.proof.length,v.replies);
    return {move:v.reply,discs:replay(u,d,us),attacks};
  });
  assert.equal(new Set(r.replies.map(x=>x.reply)).size,moves.length);
  assert.ok(replies.some(v=>v.discs.margin<0)&&replies.some(v=>!v.attacks.length));
  console.log(i,us,r.action.step,'margin',pure.margin,'cut punished',immediate?.move??'-',
    'replies',replies.map(v=>[v.discs.margin,v.attacks.length]));
  return {prefix:r.prefix,move:r.action.move,pure:pure.margin,immediate,replies};
}
const cases=input.examples.map(solve);
const out={trial:BETA1,hash:createHash('sha256').update(raw).digest('hex'),tested,positions:memo.size,cases};
const result=new URL('reserve-pure-checked.json',base);
if(existsSync(result))assert.deepEqual(out,JSON.parse(readFileSync(result,'utf8')));
else if(process.argv.includes('--save'))writeFileSync(result,JSON.stringify(out,null,2)+'\n');
console.log('verified',cases.length,tested,memo.size);
