// ai/ で node browser/corner-tree.mjs [--save]。既知の4例を先に再生。
import {setup} from './corners.mjs';
import {strict as assert} from 'node:assert';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
const {legalMoves,MODES,TRIALS,applyMove,tryQuietChange,declineChange,declareChange,nextMode}=await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');

function* options(s){
  if(s.result)return;
  for(const m of legalMoves(s)){
    const v=applyMove(s,m);
    const move=token(m);
    if(v.stage!=='change'){
      yield {move,to:null,state:v};
      continue;
    }
    yield {move,to:null,state:declineChange(v)};
    const next=nextMode(v);
    yield {move,to:MODES.indexOf(next),state:declareChange(v,next)};
    const alt=tryQuietChange(v);
    if(alt)yield {move,to:3,state:alt};
  }
}
const label=({move,to})=>notation(move)+(to===null?'':to===3?'*':'+');
const root=setup();
assert.equal(root.log.length,18);
assert.equal(root.turn,'B');
const rows=[];
for(const action of options(root)){
  const s=action.state;
  const white=[...options(s)];
  assert.ok(white.length&&!s.result);
  const wins=white.filter(x=>x.state.result?.winner==='W').map(label);
  // 白の各応手ごとに、黒の全ての勝ち手を調べる。
  // 不成立の場合は、黒に即勝ちのない白の一手を示す。
  const proof=[];
  let escape=null;
  if(!wins.length)for(const reply of white){
    const finishes=[...options(reply.state)].filter(x=>x.state.result?.winner==='B');
    if(!finishes.length){
      escape=label(reply);
      break;
    }
    proof.push([label(reply),finishes.map(label)]);
  }
  const result=wins.length?'W20':escape?'open':'B21';
  const row={action:label(action),result,replies:white.length,wins,escape,
    proof:result==='B21'?proof:[],crown:s.log.at(-1).change?.crown};
  if(result==='B21')assert.equal(white.length,proof.length);
  rows.push(row);
}
assert.equal(new Set(rows.map(x=>x.action)).size,rows.length);
const totals={};
for(const result of ['B21','W20','open']){
  totals[result]=rows.filter(r=>r.result===result).map(r=>r.action);
  console.log(result,totals[result].length,totals[result].join(' '));
}
assert.deepEqual(totals.B21,['Nc2+']);
assert.equal(rows.find(x=>x.result==='B21').proof[0][1].length,5);
for(const k of 'RBP')assert.ok(totals.W20.includes(k+'c2+'));
const archive=root.log.map(e=>[token(e.move),e.change?MODES.indexOf(e.change.to):null]);
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const picks=[];
for(const name of ['a50','b40']){
  const net=await mobilePlayer(bytes('twin-'+name+'.wasm'),bytes(name+'.bin'));
  for(const reads of [3,64,256]){
    net.load(TRIALS[root.edition],MODES.indexOf(root.modes[0]),archive);
    const action=label(net.reply(reads));
    const result=rows.find(r=>r.action===action).result;
    console.log(name,reads,action,result);
    picks.push({name,reads,action,result});
  }
}
const report=JSON.stringify({edition:root.edition,archive,totals,picks,rows},null,2)+'\n';
const target=new URL('../reports/frontier-next/corner-tree.json',import.meta.url);
if(process.argv.includes('--save'))writeFileSync(target,report);
else assert.equal(readFileSync(target,'utf8').replaceAll(/\r\n/g,'\n'),report);
