// チェス→囲碁→リバーシの「今切る・見送る・今後も使わない」の勝敗を検証。
// 各局の根からTS版で再生する。囲碁での相手の全応手、リバーシの完全応手を検査する。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
import { discs } from './discs.mjs';
registerHooks({resolve(id,context,next){
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
const {newGame,applyMove,declineChange,declareChange,allowedKinds,legalMoves,phasePly,TRIALS}=
  await import('../../packages/engine/src/index.ts');
const KEEP=0xc001, TO=KEEP+1;
const args=process.argv.slice(2);
const [path,edition='frontier-b1',study=edition]=args.filter(s=>!s.startsWith('--'));
assert.ok(Object.hasOwn(TRIALS,edition));
assert.ok(/^[a-z0-9-]+$/.test(study));
const name=new URL('../reports/frontier-next/tempo-'+study+'.json',import.meta.url);
const previous=existsSync(name)?JSON.parse(readFileSync(name,'utf8')):null;
const source=path?JSON.parse(readFileSync(path,'utf8')):previous;
const {base,conditions,config:r,start,solver}=source;
const {tag}=conditions;
const trial=TRIALS[edition];
assert.equal(r.order,1);assert.equal(r.changes,2);assert.equal(r.limit2,0);
assert.equal(r.again,0);assert.equal(r.right2,3);assert.equal(r.revkomi,0);
assert.equal(r.komi_to,0);assert.equal(r.right1,2);assert.equal(r.limit1,0);
assert.deepEqual(trial,{id:edition,firstFrom:r.hold1,secondFrom:r.hold2,chessMinimum:r.crown,
  bothSafe:!!r.nocheck,natural:!!r.heirs,earlyFlip:r.spark??0,earlyResponse:r.response??0,
  reversiPoints:r.safe-1,komi:r.komi});
const modes=['chess','go','reversi'];
const token=m=>m.type==='pass'?0xc000:m.type==='place'
  ? 0x8000|('KQRBNP'.indexOf(m.kind)<<6)|m.at
  : m.from | m.to<<6 | (m.promotion?'KQRBNP'.indexOf(m.promotion)<<12:0);
const opp=c=>c==='W'?'B':'W';
const bytes=k=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+k,import.meta.url))).buffer;
const wasm=bytes('player.wasm'),weights=bytes('b40.bin');
const hash=b=>createHash('sha256').update(Buffer.from(b)).digest('hex');
const depths=[8,64,256];
const quick=args.includes('--trees');
const net=quick?null:await mobilePlayer(wasm,weights);
const report={edition,conditions,config:r,base,start,solver,depths,wasm:hash(wasm),model:hash(weights),rows:[]};
let leaves=0,go=0,forced=0,choices=0,positions=0;
const solved=new Map();
function reverse(s,p) {
  assert.equal(s.mode,'reversi');
  assert.equal(s.modes.length,3);
  assert.equal(s.stage,'move');
  assert.equal(s.result,null);
  assert.deepEqual(allowedKinds(s),['P']);
  const k=s.turn+s.board.map(x=>x?.color??'.').join('');
  if (!solved.has(k)) {
    const onRoot=legal=>{
      const m=legalMoves(s);
      if (legal.length) assert.deepEqual(m.map(x=>x.at).sort((a,b)=>a-b),legal);
      else assert.deepEqual(m,[{type:'pass'}]);
    };
    solved.set(k,discs(s,{signOnly:true,onRoot}));
  }
  leaves++;
  return (s.turn===p?1:-1)*solved.get(k)||0;
}
function replay(row) {
  let s=newGame('chess',edition);
  const turns=[];
  for(const m of row.prefix) {
    if (m===KEEP) s=declineChange(s);
    else if (m>=TO) {
      s=declareChange(s,modes[m-TO]);
      turns.at(-1)[1]=m-TO;
    } else {
      const move=legalMoves(s).find(v=>token(v)===m);
      assert.ok(move);
      s=applyMove(s,move);
      turns.push([m,null]);
    }
  }
  assert.equal(s.log.length,row.ply);
  assert.equal(s.turn,row.side);
  assert.equal(s.mode,'go');
  assert.equal(phasePly(s),row.local);
  assert.equal(s.stage,'change');
  assert.equal(s.board.filter(x=>!x).length,row.empty);
  assert.deepEqual(s.modes,['chess','go']);
  return {s,turns};
}

function inspect(initial,who,branch,rights) {
  const {score,steps,depth}=branch;
  if (score===null) {
    assert.equal(steps.length,0);
    return null;
  }
  assert.ok([1,-1].includes(score));
  const goal=score===1?who:opp(who);
  let cursor=0,changes=0,goEnds=0,longest=0;
  const force=(s,d)=>{
    positions++;
    if (s.result) {
      assert.equal(s.result.reason,'goScore');
      assert.equal(s.result.winner,goal);
      go++;
      goEnds++;
      longest=Math.max(longest,d);
      return;
    }
    if (s.mode==='reversi') {
      assert.equal(reverse(s,goal),1);
      changes++;
      longest=Math.max(longest,d);
      return;
    }
    assert.equal(s.mode,'go');
    if (s.stage==='change' && !rights) {
      assert.equal(s.turn,who);
      return force(declineChange(s),d);
    }
    const a=s.stage==='change'
      ? [[KEEP,()=>declineChange(s)],[TO+2,()=>declareChange(s,'reversi')]]
      : legalMoves(s).map(m=>[token(m),()=>applyMove(s,m)]).sort((a,b)=>a[0]-b[0]);
    assert.ok(a.length);
    if (s.stage==='change') assert.equal(s.turn,who);
    const next=d+Number(s.stage==='move');
    assert.ok(next<=depth,'証明の手数を超えた');
    if (s.turn===goal) {
      const chosen=steps[cursor++];
      const action=a.find(([k])=>k===chosen);
      assert.ok(action,'証明に不正な手');
      choices++;
      force(action[1](),next);
    } else {
      forced+=a.length;
      for (const [,act] of a) force(act(),next);
    }
  };
  force(initial,0);
  assert.equal(cursor,steps.length);
  return {changes,goEnds,longest};
}
for (const row of source.rows) {
  const {s,turns}=replay(row);
  const p=s.turn,hold=declineChange(s);
  assert.equal(row.A,reverse(declareChange(s,'reversi'),p));
  const checkB=inspect(hold,p,row.B,true);
  const checkC=inspect(hold,p,row.C,false);
  assert.ok(row.B.score!==-1||row.C.score!==1);
  const see=row.B.score!==null && row.A!==row.B.score;
  const played=see&&!quick?depths.map(d=>{
    net.load(trial,0,turns.slice(0,-1));
    const answer=net.verify(d,turns.at(-1)[0]);
    assert.ok([KEEP,TO+2].includes(answer.move));
    return answer.move===TO+2;
  }):null;
  report.rows.push({...row,checkB,checkC,played});
}
const count=fn=>report.rows.filter(fn).length;
const strict=report.rows.filter(r=>r.A*r.B.score===-1);
const distinct=cases=>new Set(cases.map(q=>q.prefix.join(','))).size;
const correct=(r,action)=>Number(r.A===1? action: !action);
const stats={
  n:report.rows.length,stories:new Set(report.rows.map(q=>q.sample+'-'+q.game)).size,
  prefixes:distinct(report.rows),uniqueStrict:distinct(strict),
  uniqueOptions:distinct(report.rows.filter(r=>r.B.score===1&&r.C.score===-1)),
  optionStories:new Set(report.rows.filter(r=>r.B.score===1&&r.C.score===-1).map(q=>q.sample+'-'+q.game)).size,
  tookAfterPass:count(r=>r.B.score===-1&&r.A===1&&r.prefix.at(-1)===0xc000),
  verified:count(r=>r.B.score!==null),release:count(r=>r.B.score===-1&&r.A===1),
  wait:count(r=>r.B.score===1&&r.A===-1),waitOption:count(r=>r.B.score===1&&r.C.score===-1),
  onlyWait:count(r=>r.A===-1&&r.B.score===1&&r.C.score===-1),
  games:new Set(strict.map(q=>q.sample+'-'+q.game)).size,
  strict:strict.length,b40:quick?null:depths.map((d,i)=>strict.reduce((s,q)=>s+correct(q,q.played[i]),0)),
  recorded:strict.reduce((s,q)=>s+correct(q,q.took),0),
  leaves,distinct:solved.size,go,choices,forced,positions,
};
console.log(tag,edition,stats);
report.stats=stats;
if (previous&&!quick) assert.deepEqual(report,previous);
if (args.includes('--save')&&!previous&&!quick) writeFileSync(name,JSON.stringify(report)+'\n');
