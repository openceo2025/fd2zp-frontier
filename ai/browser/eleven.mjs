// 11手以内の詰みを示す黒の手順を固定し、白にブラウザのAIを使って最後まで指す。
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
const {TRIALS,legalMoves,REPLY_STUDY,newGame,playTurn}=await import('../../packages/engine/src/index.ts');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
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

const source=JSON.parse(readFileSync(new URL('mate.json',base),'utf8'));
const {answers,qb7}=JSON.parse(readFileSync(new URL('mate-checked.json',base),'utf8'));
const replies={};
for(const [id,binary,model] of [['a50','a50.wasm','a50.bin'],['b40','player.wasm','b40.bin']]){
  const ai=await mobilePlayer(bytes(binary),bytes(model));
  replies[id]={};
  for(const sims of [64,8,256]){
    const turns=[...start,[qb7,0]];
    let game=step(baseGame,qb7,'chess');
    let i;
    const line=[];
    while(!game.result){
      if(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))throw Error('Paused');
      let m;
      if(game.turn==='W'){
        ai.load(trial,1,turns);
        const {move,to}=ai.reply(sims);
        assert.equal(to,null);
        m=move;
        if(!line.length){
          assert.equal(m,answers[id][sims]);
          i=source.choices.find(q=>q.token===move).root;
        } else {
          const options=source.tree[i];
          const k=options.findIndex((t,n)=>n%2===0&&t===move);
          assert.ok(k>=0);
          i=options[k+1];
        }
      }else{
        const pair=source.tree[i];
        assert.equal(pair.length,2);
        [m,i]=pair;
      }
      game=step(game,m);
      turns.push([m,null]);
      line.push(m);
      assert.ok(line.length<=12);
    }
    assert.equal(i,-1);
    assert.equal(game.result.reason,'checkmate');
    assert.equal(game.result.winner,'B');
    console.log(id,sims,line.length-1,line.map(notation).join(' '));
    replies[id][sims]=line;
  }
}
const target=new URL('eleven-lines.json',base);
if(existsSync(target))assert.deepEqual(JSON.parse(readFileSync(target,'utf8')),replies);
else if(process.argv.includes('--save'))writeFileSync(target,JSON.stringify(replies)+'\n',{flag:'wx'});
