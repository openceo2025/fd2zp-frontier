// オフラインの任意提供対局だけ。IDや局面を返さず、配布したAIとの一致件数を集計する。
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setPriority, constants } from 'node:os';
import assert from 'node:assert/strict';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
const hook=registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { MODES, TRIALS, BETA1_ID, BETA_ID, OFFICIAL_ID, newGame, playTurn, parseSquare }=await import('@three-rules/engine');
const { packStudyTurn }=await import('@three-rules/protocol');
const { replayAiStudy }=await import('../../apps/server/src/ai-study.ts');
const { token }=await import('../../apps/web/src/study/study-move.ts');
hook.deregister();
const cache=new Map();
const hashes={};
async function player(model,trial,ply) {
  const file=trial.checkReply?'check-'+model.toLowerCase()+'.wasm'
    :ply>=399?'long-'+model.toLowerCase()+'.wasm':model==='A50'?'a50.wasm':'player.wasm';
  if(cache.has(file)) return cache.get(file);
  assert.ok(model==='B40' || model==='A50');
  const asset=f=>{
    const bytes=readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url));
    hashes[f]=createHash('sha256').update(bytes).digest('hex');
    return Uint8Array.from(bytes).buffer;
  };
  const p=await mobilePlayer(asset(file),asset(model.toLowerCase()+'.bin'));
  cache.set(file,p);
  return p;
}

async function verify(s){
  const rep=replayAiStudy(s);
  if(!rep) return {status:'invalid',checked:0};
  const trial=TRIALS[s.edition];
  if(!trial) return {status:'unknown',checked:0};
  const moves=[];
  let checked=0;
  for(const entry of rep.game.log){
    const m=token(entry.move), change=entry.change?MODES.indexOf(entry.change.to):null;
    if(entry.color!==s.me){
      const p=await player(s.model,trial,moves.length);
      p.load(trial,MODES.indexOf(s.start),moves);
      const ai=p.reply(s.sims);
      checked++;
      if(ai.move!==m || ai.to!==change) return {status:'different',checked};
    }
    moves.push([m,change]);
  }
  return {status:'matched',checked};
}
async function inspect(db) {
  const counts=Object.create(null);
  for(const row of db.prepare('SELECT study FROM beta_ai').iterate()){
    const s=JSON.parse(row.study);
    const {status,checked}=await verify(s);
    const k=[s.edition,s.model,s.sims,s.ending].join('/');
    const v=counts[k]??={checked:0,invalid:0,different:0,unknown:0,matched:0,matchedWins:0,matchedDraws:0};
    v.checked+=checked;
    v[status]++;
    if(status==='matched'){
      const winner=replayAiStudy(s).game.result.winner;
      if(winner===s.me) v.matchedWins++;
      if(winner===null) v.matchedDraws++;
    }
  }
  return counts;
}
if(process.argv.length!==3) throw Error('Pass --test or a private read-only database path');
if(process.argv[2]==='--test'){
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE beta_ai(study TEXT NOT NULL)');
    const first={type:'move',from:parseSquare('e2'),to:parseSquare('e4')};
    const { legalMoves }=await import('@three-rules/engine');
    for(const edition of [BETA1_ID,BETA_ID,OFFICIAL_ID]) for(const model of ['A50','B40']){
      const pos=playTurn(newGame('chess',edition),first);
      const p=await player(model,TRIALS[edition],1);
      p.load(TRIALS[edition],MODES.indexOf('chess'),[[token(first),null]]);
      const {move,to}=p.reply(64);
      for(const match of [true,false]){
        const response=legalMoves(pos).find(m=>(token(m)===move)===match);
        const line=packStudyTurn({move:first,ticks:30})+packStudyTurn({move:response,
          change:match&&to!=null?MODES[to]:undefined,ticks:33});
        const game={edition,model,start:'chess',me:'W',sims:64,time:0,ending:'resign',tail:12,line};
        db.prepare('INSERT INTO beta_ai VALUES (?)').run(JSON.stringify(game));
      }
    }
    const counts=await inspect(db);
    assert.equal(Object.keys(counts).length,6);
    for(const v of Object.values(counts)) {
      assert.equal(v.different,1);
      assert.equal(v.matched,1);
      assert.equal(v.checked,2);
    }
    console.log('OK frontier-v1 and archived beta1/beta2 A50/B40 official moves and legal alternatives recognized');
  }finally{db.close()}
}else{
  const db=new DatabaseSync(process.argv[2],{readOnly:true});
  try{console.log(JSON.stringify({counts:await inspect(db),hashes},null,2))}
  finally{db.close()}
}
