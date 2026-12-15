// 短い読みの試合で、チェスと石数の両方が必要な5手勝ちを対戦用の合法手だけで再検査。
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
const {newGame,legalMoves,playTurn,declareChange,declineChange,applyMove,STUDY3,STUDY3_ID,phasePly}=
  await import('../../packages/engine/src/index.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
hook.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);

const base=new URL('../reports/frontier-next/',import.meta.url);
const input=JSON.parse(readFileSync(new URL('intro-adjacent-k3h3.json',base),'utf8'));
const p=input.spec;
assert.deepEqual([p.crown,p.hold1,p.hold2,p.safe-1,p.komi,p.nocheck,p.spark,p.limit2,p.heirs],
  [STUDY3.chessMinimum,STUDY3.firstFrom,STUDY3.secondFrom,STUDY3.reversiPoints,STUDY3.komi,0,0,0,0]);
assert.ok(!STUDY3.bothSafe&&!STUDY3.earlyFlip&&!STUDY3.natural);

const kind=k=>'KQRBNP'.indexOf(k);
const code=m=>m.type==='pass'?0xc000:m.type==='place'?0x8000|(kind(m.kind)<<6)|m.at:
  m.from|(m.to<<6)|(m.promotion?kind(m.promotion)<<12:0);
let tested=0;
function play(s,m) {
  ++tested;
  return playTurn(s,m);
}

// 3手目を指した直後。4手目の全応手に、少なくとも1つずつ勝つ手があるか。
function two(s,us) {
  if(s.result)return s.result.winner===us?{proof:[]}:{stop:-1};
  const proof=[];
  assert.notEqual(s.turn,us);
  const defenses=legalMoves(s);
  assert.ok(defenses.length);
  for(const reply of defenses){
    const t=play(s,reply);
    if(t.result){
      if(t.result.winner!==us)return {stop:code(reply)};
      proof.push([code(reply),-1]);
      continue;
    }
    assert.equal(t.turn,us);
    const answer=legalMoves(t).find(m=>play(t,m).result?.winner===us);
    if(!answer)return {stop:code(reply)};
    proof.push([code(reply),code(answer)]);
  }
  return {proof};
}

function third(s,us,detail) {
  if(s.result)return {cut:false,hold:s.result.winner===us,options:[]};
  assert.equal(s.turn,us);
  const options=[];
  let cut=false,hold=false;
  for(const m of legalMoves(s)) {
    ++tested;
    const after=applyMove(s,m);
    const can=after.stage==='change';
    const stay=can?declineChange(after):after;
    if(detail||!hold){
      const test=two(stay,us);
      if(test.proof)hold=true;
      if(detail)options.push({move:code(m),change:false,...test});
    }
    if(can&&(detail||!cut)){
      const test=two(declareChange(after,'chess'),us);
      if(test.proof)cut=true;
      if(detail)options.push({move:code(m),change:true,...test});
    }
    if(!detail&&cut&&hold)break;
  }
  return {cut,hold,options};
}

function solve(r) {
  const root=r.prefix.reduce(perform,newGame('go',STUDY3_ID));
  assert.ok(root.mode==='reversi'&&phasePly(root)===0);
  const us=root.turn;
  assert.equal(us,r.owner?'B':'W');
  const history=root.log.map(q=>code(q.move));
  const firsts=legalMoves(root);
  assert.equal(firsts.length,r.moves);
  const guards=[],wins=[];
  for(const a of firsts){
    const first=code(a);
    const t=play(root,a);
    assert.ok(!t.result);
    const replies=[];
    let bad=false;
    for(const b of legalMoves(t)){
      const second=code(b);
      const u=play(t,b);
      const v=third(u,us,r.force===1&&first===r.win_first);
      if(!v.cut&&!v.hold){
        guards.push([first,second]);
        bad=true;
        break;
      }
      replies.push({second,...v});
    }
    if(!bad) {
      assert.ok(replies.length>0 && replies.some(v=>!v.cut) && replies.some(v=>!v.hold));
      wins.push({first,replies});
    }
  }
  assert.equal(wins.length,r.force);
  assert.ok(wins.some(b=>b.first===r.win_first));
  assert.equal(guards.length+wins.length,firsts.length);
  if(r.force!==1)return;
  assert.ok(wins[0].replies.every(v=>v.options.length>0));
  return {game:r.file,row:r.row,owner:us,history,guards,...wins[0]};
}
const positions=input.records.filter(x=>x.force>0&&!x.mate&&!x.disc);
const report={trial:STUDY3,solver:input.solver,hash:createHash('sha256').update(JSON.stringify(positions)).digest('hex'),
  checked:positions.length,tasks:[]};
let seen=0;
for(const r of positions){
  const task=solve(r);
  if(task)report.tasks.push(task);
  console.log(++seen,r.file,r.row,tested,report.tasks.length);
  if(process.argv.includes('--quick')&&task)break;
}
if(!process.argv.includes('--quick')){
  assert.equal(report.tasks.length,8);
  report.tested=tested;
  const path=new URL('fork-verified.json',base);
  if(existsSync(path))assert.deepEqual(report,JSON.parse(readFileSync(path,'utf8')));
  else if(process.argv.includes('--save'))writeFileSync(path,JSON.stringify(report)+'\n',{flag:'wx'});
}
