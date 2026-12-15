// 研究案Rで両方の宣言が終わったチェスから指し継ぐ。手順の全てをブラウザ用AIで再生。
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hooks=registerHooks({resolve(id,context,next){
  if(id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {TRIALS,legalMoves,REPLY_STUDY,newGame,playTurn}=await import('../../packages/engine/src/index.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
hooks.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
const base=new URL('../reports/frontier-next/',import.meta.url);

const data=JSON.parse(readFileSync(new URL('fortress-lines.json',base),'utf8'));
const trial=TRIALS[REPLY_STUDY[0]];
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const start=data.opening.filter(t=>t<=0xc000).map(t=>[t,null]);
start.at(-1)[1]=2;
const step=(s,id,mode)=>playTurn(s,legalMoves(s).find(m=>token(m)===id),mode);
const baseGame=start.reduce((s,[t,k])=>step(s,t,k===null?undefined:'reversi'),newGame('go',trial.id));
for (const [binary,model] of [['a50.wasm','a50.bin'],['player.wasm','b40.bin']]){
  const ai=await mobilePlayer(bytes(binary),bytes(model));
  assert.throws(()=>ai.load(trial,1,start),/immediate/);
  let count=0,queries=0;
  for(const row of data.rows){
    if(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))throw Error('Paused');
    const game=step(baseGame,row.token,'chess');
    for(const line of row.play) {
      const turns=[...start,[row.token,0]];
      let s=game;
      for (const id of line.path) {
        ai.load(trial,1,turns);
        count++;
        if (turns.length===27||turns.length===28||turns.length===26+line.path.length){
          const {move,to}=ai.reply(8);
          assert.equal(to,null);
          assert.ok(legalMoves(s).some(m=>token(m)===move));
          queries++;
        }
        s=step(s,id);
        turns.push([id,null]);
      }
      assert.equal(s.result.winner??'D',line.end);
    }
  }
  assert.equal(count,1762);
  console.log(binary,count,'positions',queries,'moves');
}
