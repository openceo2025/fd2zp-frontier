// 王手応答の研究専用。Webが配る実物のWasm 2種で両方の分岐を読み込む。
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  const result=next(s,c);
  return s.endsWith('.json')?{...result,importAttributes:{type:'json'}}:result;
}});
const E=await import('@three-rules/engine');
const {trialStart,positions,available,twoPaths}=await import('../../apps/web/src/study/trial-room.ts');
const {token,playCode}=await import('../../apps/web/src/study/study-move.ts');
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const rule=E.TRIALS[E.CHECK_REPLY_ID], prior=E.TRIALS[E.ANSWER15_ID];
const turns=s=>s.log.map(e=>[token(e.move),e.change?E.MODES.indexOf(e.change.to):null]);
const load=(net,s)=>net.load(rule,E.MODES.indexOf(s.modes[0]),turns(s),!!s.result);
const state=trialStart(11,'check','reversi');
const chess=playCode(state,2804), go=playCode(state,2804|((E.MODES.indexOf('go')+1)<<16));
const mate=playCode(chess,2722);
assert.equal(mate.result.winner,'W');
assert.equal(go.mode,'go');
const long=JSON.parse(readFileSync(new URL('../reports/frontier-next/long-game.json',import.meta.url),'utf8'));
const starts=JSON.parse(readFileSync(new URL('../reports/frontier-next/web-starts-frontier-b1.json',import.meta.url),'utf8'));
const history=starts.starts[40].turns.concat(long.row.line);
assert.equal(history.length,400);
for(const name of ['a50','b40']){
  const model=bytes(name+'.bin');
  const net=await mobilePlayer(bytes('check-'+name+'.wasm'),model);
  const original=await mobilePlayer(bytes(name==='a50'?'a50.wasm':'player.wasm'),model);
  assert.throws(()=>net.load(prior,2,[]),/Incompatible check/);
  assert.throws(()=>original.load(rule,2,[]),/Incompatible check/);
  original.load(prior,2,turns(mate),true);
  assert.throws(()=>original.load(prior,2,turns(go)),/Position mismatch/);
  for(const start of E.MODES) load(net,trialStart(0,'check',start));
  for(const [i,p] of positions.entries()) if(available(p,'check')) load(net,trialStart(i,'check',p.start));
  const stories=twoPaths();
  for(const s of [...stories.actual,...stories.chess]) load(net,s);
  assert.equal(stories.actual.at(-1).result.winner,'B');
  assert.equal(stories.chess.at(-1).result.winner,'W');
  console.log(name,'g5',stories.actual.at(-1).result.score,'vs mate OK');
  load(net,mate);
  for(const s of [state,chess,go]){
    load(net,s);
    const {move,to}=net.reply(64);
    const next=playCode(s,move|((to===null?0:to+1)<<16));
    load(net,next);
    console.log(name,s.log.length,s.mode,move,to,next.result?.reason??next.mode);
  }
  net.load(rule,1,history);
  const {move,to}=net.reply(8);
  net.load(rule,1,history.concat([[move,to]]));
  console.log(name,'check reply, mate, switch, 401 plies OK');
}
