// Webと同じ2種類のWASMに、王を選ぶ4局面の全ての応手と詰みを渡す。
//   node browser/twin.mjs  （ai/ から）
import {registerHooks} from 'node:module';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({
  resolve(s,c,next){ if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts'; return next(s,c); },
  load(url,c,next){
    if (!url.endsWith('.json')) return next(url,c);
    return {format:'module',shortCircuit:true,source:'export default '+readFileSync(new URL(url),'utf8')};
  },
});

const {newGame,MODES,TRIALS,GUARD_STUDY_ID,playTurn,playQuietKing,legalMoves}=await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const {kingCases,readKings}=await import('../../apps/web/src/study/choose-king.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {trialStart,positions}=await import('../../apps/web/src/study/trial-room.ts');
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;

const load=(net,s)=>{
  const history=s.log.map(e=>[token(e.move),e.change?.crown?.alternate ? 3 : e.change ? MODES.indexOf(e.change.to):null]);
  net.load(TRIALS[s.edition],MODES.indexOf(s.modes[0]),history,!!s.result);
};
const play=(s,t)=>{
  const m=legalMoves(s).find(m=>token(m)===t.move);
  assert.ok(m,notation(t.move));
  assert.ok(t.to===3||t.to===null||MODES[t.to]);
  return t.to===3 ? playQuietKing(s,m) : playTurn(s,m,t.to===null?undefined:MODES[t.to]);
};
for(const name of ['a50','b40']){
  const model=bytes(name+'.bin');
  const net=await mobilePlayer(bytes('twin-'+name+'.wasm'),model);
  const old=await mobilePlayer(bytes(name==='a50'?'a50.wasm':'player.wasm'),model);
  const c={roots:0,choices:0,paths:0,replies:0,mates:0,early:0};
  const reply=(s,engine,sims)=>{
    load(engine,s);
    const t=engine.reply(sims);
    const next=play(s,t);
    load(engine,next);
    c.replies++;
    return [notation(t.move),t.to];
  };
  for(const row of kingCases){
    const a=[...row.prefix,...row.moves.slice(0,-1)].reduce(perform,newGame('go',GUARD_STUDY_ID));
    const q=readKings(row);
    assert.throws(()=>load(old,a));
    const choices=[];
    for(const sims of [8,64,256]) choices.push(reply(a,net,sims));
    c.roots++;
    for(const alt of [0,1]){
      const s=play(a,{move:row.moves.at(-1),to:alt?3:0});
      assert.deepEqual(s.board,q.boards[alt].board);
      assert.equal(!!s.log.at(-1).change.crown.alternate,!!alt);
      c.choices++;
      for(const m of legalMoves(s)){
        const b=playTurn(s,m);
        load(net,b);
        c.paths++;
        if(b.result){if(b.result.reason==='checkmate')c.mates++;continue;}
        for(const r of legalMoves(b)){
          const y=playTurn(b,r);
          if(!y.result || y.result.winner!==s.log.at(-1).color)continue;
          load(net,y);c.mates++;
        }
      }
      const ai=[];
      for(const sims of [8,64,256])ai.push(reply(s,net,sims));
      if(c.roots===1)console.log(name,alt?'next':'usual',ai.map(x=>x[0]));
    }
    console.log(name,c.roots,'change',choices.map(([m,t])=>m+(t==null?'':t===3?'*':'+')));
  }
  for(let i=0;i<positions.length;i++){
    const p=positions[i];
    const s=trialStart(i,p.recommended,p.start);
    if(p.recommended==='answer')for(const sims of [8,64,256]){reply(s,old,sims);c.early++;}
  }
  assert.equal(c.choices,8);
  assert.ok(c.mates>0);
  console.log(name,c);
}
