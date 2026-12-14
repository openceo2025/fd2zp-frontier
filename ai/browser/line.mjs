// 初期配置から配信AIに自力で応じさせる。配信AIに詰む予告も棋譜の続きも渡さない。
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, existsSync, mkdirSync, renameSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {strict as assert} from 'node:assert';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
const hook=registerHooks({resolve(s,c,next){if(s.startsWith('./')&&!s.endsWith('.ts'))s+='.ts';return next(s,c)}});
const {newGame,playTurn,legalMoves,applyMove,declareChange,TRIALS,MODES}=await import('../../packages/engine/src/index.ts');
hook.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);
const [edition='frontier-b1',method='a8']=process.argv.slice(2).filter(x=>!x.startsWith('--'));
const verify=process.argv.includes('--verify'), save=process.argv.includes('--save');
const smoke=process.argv.includes('--smoke');
assert.ok(TRIALS[edition]);
const trial=TRIALS[edition];
assert.match(method,/^[ab](8|64|256)$/);
const root=new URL('../data/initial/'+edition+'-'+method+'/',import.meta.url);
const output=new URL('../reports/frontier-next/line-'+edition+'-'+method+'.json',import.meta.url);
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const spec={edition,trial,method,white:'A50',sims:256,assets:{}};
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const hash=bytes=>createHash('sha256').update(Buffer.from(bytes)).digest('hex');
async function get(mod,bin){
  const m=bytes(mod),w=bytes(bin);
  spec.assets[mod]=hash(m);
  spec.assets[bin]=hash(w);
  return mobilePlayer(m,w);
}
const opponent=await get('a50.wasm','a50.bin');
const player=method[0]==='a'?opponent:await get('player.wasm','b40.bin');
const budget=Number(method.slice(1));
const start=newGame('reversi',edition);
const stop=new URL('../models/stop',import.meta.url);
const token=m=>m.type==='pass'?0xc000:m.type==='place'
  ?0x8000|('KQRBNP'.indexOf(m.kind)<<6)|m.at
  :m.from|m.to<<6|(m.promotion?'KQRBNP'.indexOf(m.promotion)<<12:0);
function tactic(s){
  const found=[];
  if(!trial.natural && s.board.filter(Boolean).length+1<2*trial.chessMinimum) return found;
  for(const m of legalMoves(s)) {
    if(m.type==='pass')continue;
    const u=applyMove(s,m);
    if(u.stage!=='change')continue;
    const a=declareChange(u,'chess');
    assert.equal(a.turn,'W');
    const lines={};
    let ok=true;
    for(const r of legalMoves(a)){
      const v=applyMove(a,r);
      if(v.stage!=='move'||v.result){ok=false;break;}
      const wins=legalMoves(v).filter(q=>{
        const res=applyMove(v,q).result;
        return res?.reason==='checkmate'&&res.winner==='B';
      });
      if(!wins.length){ok=false;break;}
      lines[token(r)]=wins.map(token);
    }
    if(ok&&Object.keys(lines).length)found.push({move:token(m),lines});
  }
  return found.sort((a,b)=>Object.keys(a.lines).length-Object.keys(b.lines).length||a.move-b.move);
}
const opening=legalMoves(start).map(token).sort((a,b)=>(a&63)-(b&63)||a-b);
assert.equal(opening.length,24);
function ask(ai,sims,turns){
  if(Date.now()>=until||existsSync(stop))throw Error('Paused');
  ai.load(trial,2,turns);
  const {move,to}=ai.reply(sims);
  return [move,to];
}
function game(first){
  let s=start,proof=null,where=null;
  const turns=[];
  while(!s.result && turns.length<128){
    if(s.mode!=='reversi'&&!proof)break;
    let step;
    if(s.turn==='W')step=ask(opponent,256,turns);
    else if(!turns.length)step=[first,null];
    else if(proof) {
      const answers=proof.lines[turns.at(-1)[0]];
      assert.ok(answers?.length);
      step=[answers[0],null];
    } else {
      const [win]=tactic(s);
      if(win){
        proof=win;
        where=turns.length+1;
        step=[win.move,0];
      }else{
        step=ask(player,budget,turns);
      }
    }
    const [move,to]=step, picked=legalMoves(s).find(q=>token(q)===move);
    assert.ok(picked);
    s=playTurn(s,picked,to===null?undefined:MODES[to]);
    turns.push(step);
  }
  if(proof){
    assert.equal(s.result?.reason,'checkmate');
    assert.equal(s.result.winner,'B');
    assert.equal(turns.length,where+2);
  }
  return {first,turns,where,proof,notation:s.log.map(r=>r.text+(r.change?'→'+r.change.to:'')),result:s.result??null};
}
const key=hash(JSON.stringify(spec));
if(verify){
  const previous=JSON.parse(readFileSync(output,'utf8'));
  assert.deepEqual(previous.spec,spec);
  assert.equal(previous.tested.length,24);
  assert.ok(previous.wins.length);
  for(const win of previous.wins){
    assert.ok(win.proof && opening.includes(win.first));
    assert.deepEqual(game(win.first),win);
    console.log('replayed',win.first,win.turns.length,'plies');
  }
}else{
  mkdirSync(root,{recursive:true});
  const tested=[],wins=[];
  for(const first of opening){
    const dest=new URL(first+'.json',root);
    let data;
    if(!smoke&&existsSync(dest)){
      const cache=JSON.parse(readFileSync(dest,'utf8'));
      assert.equal(cache.key,key);
      data=cache.data;
    }else{
      data=game(first);
      if(!smoke) {
        const tmp=new URL(first+'.pending',root);
        writeFileSync(tmp,JSON.stringify({key,data}));
        renameSync(tmp,dest);
      }
    }
    if(data.proof)wins.push(data);
    tested.push({first,n:data.turns.length,proof:!!data.proof,ending:data.result?.reason??null,last:data.notation.at(-1)});
    console.log(new Date().toISOString(),tested.length,data.notation[0],data.turns.length,!!data.proof,data.notation.at(-1));
    if(smoke)break;
  }
  const report={spec,tested,wins};
  console.log('finished',tested.length,wins.length);
  if(!smoke&&save){
    if(existsSync(output))assert.deepEqual(JSON.parse(readFileSync(output,'utf8')),report);
    else writeFileSync(output,JSON.stringify(report,null,1)+'\n',{flag:'wx'});
  }
}
