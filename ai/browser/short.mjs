// 通信なし。配布版と同じWASM・圧縮重みの一手、または対局のWeb版での再生結果だけを返す。
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { setPriority,constants } from 'node:os';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { newGame,MODES,TRIALS,BETA1_ID,playTurn,legalMoves }=await import('@three-rules/engine');
const { token }=await import('../../apps/web/src/study/study-move.ts');
const trial=TRIALS[BETA1_ID];
const asset=f=>readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url));
const wasm=asset('a50.wasm'), weights=asset('a50.bin');
const hash=b=>createHash('sha256').update(b).digest('hex');
const brain=await mobilePlayer(Uint8Array.from(wasm).buffer,Uint8Array.from(weights).buffer);
const send=v=>console.log(JSON.stringify(v));
send({wasm:hash(wasm),weights:hash(weights),trial});
for await(const line of createInterface({input:process.stdin})){
  const {start,turns,check}=JSON.parse(line);
  assert.ok(MODES[start]);
  assert.ok(Array.isArray(turns)&&turns.length<=400);
  if(!check){
    brain.load(trial,start,turns);
    const {move,to}=brain.reply(64);
    send([move,to]);
    continue;
  }
  let s=newGame(MODES[start],BETA1_ID);
  for(const [m,t] of turns){
    const action=legalMoves(s).find(a=>token(a)===m);
    assert.ok(action);
    assert.ok(t===null||MODES[t]);
    s=playTurn(s,action,t===null?undefined:MODES[t]);
  }
  send({reason:s.result?.reason??'limit',mode:MODES.indexOf(s.mode),
    winner:s.result?.winner==='W'?0:s.result?.winner==='B'?1:2,ply:s.log.length});
}
