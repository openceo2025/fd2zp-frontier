// 盤、席、探索量を固定して変更を分ける。ユーザーの棋譜や対局サーバーは使わない。
// node ai/browser/even.mjs [--save|--verify]
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hook=registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { applyMove,playTurn,legalMoves,TRIALS,MODES,BETA1_ID,EVEN3_ID }=await import('@three-rules/engine');
const { example,compareFrom,samples }=await import('../../apps/web/src/study/even.ts');
const { token,notation }=await import('../../apps/web/src/study/study-move.ts');
hook.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);

const save=process.argv.includes('--save'), verify=process.argv.includes('--verify');
assert.ok(!(save&&verify));
const dir=new URL('../reports/frontier-next/',import.meta.url);
const out=new URL('../data/browser/even/',import.meta.url);
const report=new URL('web-even.json',dir);
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=b=>createHash('sha256').update(typeof b==='string'?b:new Uint8Array(b)).digest('hex');
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const reference=json(new URL('web-match-frontier-b1.json',dir)).spec;
const actors=['a50','b40'];
const spec={samples,editions:[TRIALS[BETA1_ID],TRIALS[EVEN3_ID]],assets:{},sims:[8,64,256],limit:400};
const engines={};
for (const id of actors){
  const src=json(new URL('transfer-e3-'+id+'.json',dir));
  assert.deepEqual(src.trial,TRIALS[EVEN3_ID]);
  const weights=bytes(id+'.bin');
  spec.assets[id+'.bin']=hash(weights);
  assert.equal(spec.assets[id+'.bin'],src.artifact[id+'.bin']);
  assert.equal(spec.assets[id+'.bin'],reference.assets[id+'.bin']);
  for(const [profile,file] of [['e3','reply-'+id+'.wasm'],['beta',id==='a50'?'a50.wasm':'player.wasm']]){
    const data=bytes(file);
    spec.assets[file]=hash(data);
    assert.equal(spec.assets[file],(profile==='beta'?reference.assets:src.artifact)[file]);
    if(!verify)engines[id+profile]=await mobilePlayer(data,weights);
  }
}
const fixed=hash(JSON.stringify(spec));
const actions=['e3-play','e3-hold','beta-hold','e3-auto','beta-auto'];
const submitted=verify?json(report):null;
if(verify)assert.deepEqual(submitted.spec,spec);
if(save)mkdirSync(out,{recursive:true});

function replay(s) {return s.log.map(m=>[token(m.move),m.change?MODES.indexOf(m.change.to):null]);}
function play(i,id,sims,branch,prior){
  const [profile,forced]=branch.split('-');
  const card=samples[i];
  const entry=compareFrom(example(i))[profile];
  const side=entry.turn;
  let s=entry;
  const game=replay(s),start=MODES.indexOf(s.modes[0]),turns=[];
  while (!s.result&&s.log.length<spec.limit) {
    if(existsSync(new URL('../models/stop',import.meta.url)))throw Error('study stopped');
    const now=turns.length;
    let action;
    if(!now&&forced!=='auto'){
      action=[card.turn,forced==='play'?(start+2)%3:null];
    }else if(prior){
      action=prior.turns[now];
    }else{
      const agent=engines[id+profile];
      agent.load(TRIALS[s.edition],start,game);
      const {move,to}=agent.reply(sims);
      action=[move,to];
    }
    const [move,to]=action;
    const m=legalMoves(s).find(a=>token(a)===move);
    assert.ok(m);
    assert.ok(to===null||MODES[to]);
    if(!now&&forced!=='auto')assert.equal(applyMove(s,m).stage,profile==='beta'?'move':'change');
    s=playTurn(s,m,to===null?undefined:MODES[to]);
    turns.push(action);
    game.push(action);
  }
  assert.deepEqual(replay(s),game);
  const score=!s.result?null:s.result.winner===null ? 0.5 : Number(side===s.result.winner);
  return {sample:card.id,id,sims,branch,side,turns,move:notation(turns[0][0]),score,
          ply:s.log.length,reason:s.result?.reason??'cut',final:s.mode};
}

const rows=[];
for(const sims of spec.sims) for(const id of actors) for(const [i,caseInfo] of samples.entries()){
  for(const b of actions){
    const file=new URL(fixed+'-'+caseInfo.id+'-'+sims+'-'+id+'-'+b+'.json',out);
    const prior=verify?submitted.rows[rows.length]:save&&existsSync(file)?json(file):null;
    if(verify)assert.ok(prior);
    const row=play(i,id,sims,b,prior);
    if(prior)assert.deepEqual(row,prior);
    if(save&&!prior) {
      const tmp=new URL(file.href+'.pending');
      writeFileSync(tmp,JSON.stringify(row));
      renameSync(tmp,file);
    }
    rows.push(row);
    if(save)console.log(rows.length,caseInfo.id,id,sims,b,row.move,row.score,row.ply);
  }
}
assert.equal(rows.length,90);
const distinct=new Set(rows.map(r=>JSON.stringify([r.sample,r.turns]))).size;
const output={spec,actions,distinct,rows};
if(existsSync(report))assert.deepEqual(output,json(report));
else if(save)writeFileSync(report,JSON.stringify(output,null,1)+'\n',{flag:'wx'});
console.log('complete',rows.length,'distinct lines',distinct);
