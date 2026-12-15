// 端末版WASM、Web側のルールエンジンで再検査。白番の手を覚えれば必勝、というものではない。
// ai/ から node browser/queens.mjs --report
import {registerHooks} from 'node:module';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';return next(s,c);}});
const {ANSWER15_ID,TRIALS,MODES,legalMoves}=await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const {demonstration,allTurns,attacks,examine,winsInOne}=await import('../../apps/web/src/study/two-queens.ts');
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const digest=x=>createHash('sha256').update(Buffer.from(x)).digest('hex');
const rule=TRIALS[ANSWER15_ID],sample=demonstration(),end=sample.at(-1);
const path=end.log.map(x=>[token(x.move),x.change?MODES.indexOf(x.change.to):null]);
assert.equal(end.result.winner,'W');assert.equal(end.result.reason,'checkmate');
const show=p=>[notation(token(p.move)),p.change];
const defenses=[];
for(const black of allTurns(sample[10])){
  assert.ok(!black.change&&!black.state.result);
  const win=attacks(black.state).map(show);
  defenses.push({black:show(black),whiteCandidates:Array.from(allTurns(black.state)).length,win});
}
const trap=defenses.filter(q=>q.win.length);
console.log('before',defenses.length,'immediate threat',trap);
assert.equal(defenses.length,28);assert.equal(trap.length,4);
assert.deepEqual(trap.map(q=>q.black[0]).sort(),['Bd6','Nd6','Pd6','Rd6']);
for(const q of trap)assert.deepEqual(q.win,[['Nf5',true]]);
const rows=[];
for(const p of allTurns(sample[11])){
  const {state,forced,reply,lines}=examine(sample[11],p);
  assert.ok(reply);
  rows.push({white:show(p),forced,lines,reply:show(reply),mates:winsInOne(state).map(show)});
}
assert.equal(legalMoves(sample[11]).length,36);assert.equal(rows.length,64);
assert.deepEqual(rows.filter(r=>r.forced),[{
  white:['Nf5',true],forced:true,lines:1,reply:['g3–g2',false],mates:[['f4–h4',false]],
}]);
const runs=[];
for(const name of ['a50','b40']){
  const binary=bytes(name==='a50'?'a50.wasm':'player.wasm'),model=bytes(name+'.bin');
  const player=await mobilePlayer(binary,model);
  player.load(rule,2,path,true);
  for(const sims of [8,64,256]){
    const moves=[];
    // 黒の応手が一度でも異なれば、それ以降は同じ手本の途中局面からの検査。
    for(const [i,[m,n]] of path.entries()){
      player.load(rule,2,path.slice(0,i));
      const {move,to}=player.reply(sims);
      assert.ok([...allTurns(sample[i])].some(p=>token(p.move)===move&&
        (p.change?MODES.indexOf(p.state.mode):null)===to));
      moves.push({ply:i+1,move:notation(move),to,matched:move===m&&to===n});
    }
    const by=(turn)=>moves.filter((_,i)=>i%2===turn).find(v=>!v.matched)?.ply??null;
    if(name==='a50'&&sims>=64)assert.equal(by(0),null);
    // Pe3（白の最初の着手）は全18候補を試す実験で指定。B40の判断は4手目から。
    if(name==='b40'&&sims===64)assert.ok(moves.every(v=>v.ply<4||v.ply%2||v.matched));
    const run={name,sims,blackDeviation:by(0),whiteDeviation:by(1),moves,wasm:digest(binary),model:digest(model)};
    console.log(name,sims,by(0),by(1),moves.slice(10).map(v=>v.move+(v.to==null?'':'+')));
    runs.push(run);
  }
}
if(process.argv.includes('--report')){
  const file=new URL('../reports/frontier-next/queens.json',import.meta.url);
  const text=JSON.stringify({rule,path,defenses,rows,runs},null,2)+'\n';
  if(existsSync(file))assert.equal(readFileSync(file,'utf8').replaceAll('\r',''),text);
  else writeFileSync(file,text);
}
