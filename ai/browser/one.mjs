// 公開の端末AIが同じ盤から自由に指す場合と、棋譜の一手を入れて両方の選択をした場合。
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hooks=registerHooks({resolve(id,context,next){
  if(id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {BETA1_ID,TRIALS,MODES,legalMoves,newGame,playTurn,nextMode}=await import('../../packages/engine/src/index.ts');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
hooks.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
const base=new URL('../../apps/web/src/',import.meta.url);
const data=JSON.parse(readFileSync(new URL('study/frontier-b1.json',base),'utf8'));
const trial=TRIALS[BETA1_ID];
const bytes=name=>Uint8Array.from(readFileSync(new URL('game/portable/'+name,base))).buffer;
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const limit=400;
const replies={};
for(const [id,binary,model] of [['b40','player.wasm','b40.bin'],['a50','a50.wasm','a50.bin']]){
  const ai=await mobilePlayer(bytes(binary),bytes(model));
  replies[id]={};
  for(const sims of [8,64]){
    const entries=[];
    for(const [index,q] of data.cases.entries()){
      const root=q.before.slice(0,-1).reduce(perform,newGame(q.start,trial.id));
      assert.equal(root.turn,q.actor);
      const act=q.before.at(-1);
      assert.equal(perform(root,act).stage,'change');
      const last=nextMode(perform(root,act));
      const forced=[[act,MODES.indexOf(last)],[act,null]];
      const out=[];
      for(const branch of [null,...forced]){
        let game=root;
        const turns=root.log.map(e=>[token(e.move),e.change?MODES.indexOf(e.change.to):null]);
        const moves=[];
        while(!game.result&&game.log.length<limit){
          if(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))throw Error('Paused');
          let k;
          if(!moves.length&&branch)k=branch;
          else{
            ai.load(trial,MODES.indexOf(q.start),turns);
            const {move,to}=ai.reply(sims);
            k=[move,to];
          }
          const m=legalMoves(game).find(u=>token(u)===k[0]);
          assert.ok(m);
          game=playTurn(game,m,k[1]==null?undefined:MODES[k[1]]);
          turns.push(k);
          moves.push(k);
        }
        out.push({moves,score:game.result?!game.result.winner?0.5:
          Number(game.result.winner===root.turn):null,reason:game.result?.reason??'limit'});
      }
      for(const v of out.slice(1))if(v.moves[0].join(',')===out[0].moves[0].join(','))assert.deepEqual(v,out[0]);
      entries.push({index:index+1,ply:q.ply,actor:q.actor,lines:out});
      console.log(id,sims,index+1,out.map(v=>[notation(v.moves[0][0]),v.moves[0][1],v.score,v.moves.length].join('/')).join(' '));
    }
    replies[id][sims]=entries;
  }
}
const target=new URL('../reports/frontier-next/one-lines.json',import.meta.url);
if(existsSync(target))assert.deepEqual(JSON.parse(readFileSync(target,'utf8')),replies);
else if(process.argv.includes('--save'))writeFileSync(target,JSON.stringify(replies)+'\n',{flag:'wx'});
