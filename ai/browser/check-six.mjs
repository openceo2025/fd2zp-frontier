// 6か所案。研究の棋譜と、Webで実際に配布している2種類のAIを照合する。
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {constants,setPriority} from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  const result=next(s,c);
  return s.endsWith('.json')?{...result,importAttributes:{type:'json'}}:result;
}});
const E=await import('@three-rules/engine');
const {trialStart,whitePuzzle}=await import('../../apps/web/src/study/trial-room.ts');
const {token,playCode}=await import('../../apps/web/src/study/study-move.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const rule=E.TRIALS[E.SIX_ENTRY_ID],five=E.TRIALS[E.ANSWER15_ID];
assert.deepEqual(rule,{...five,id:E.SIX_ENTRY_ID,reversiPoints:6});
assert.equal(E.isMatchEdition(rule.id),false);
const toMoves=s=>s.log.map(e=>[token(e.move),e.change?E.MODES.indexOf(e.change.to):null]);
const position=trialStart(13,'six','go');
const base=toMoves(position);
const nets=[];
const puzzle=whitePuzzle();
for (const name of ['a50','b40']) {
  const model=bytes(name+'.bin');
  for (const long of [false,true]) {
    const wasm=long?'long-'+name+'.wasm':name==='a50'?'a50.wasm':'player.wasm';
    const n=await mobilePlayer(bytes(wasm),model);
    if (!long) nets.push(n);
    n.load(rule,2,toMoves(puzzle.chess[0]));
    assert.deepEqual(n.reply(256),{move:32799,to:0});
    for (const line of [puzzle.chess,puzzle.capture])n.load(rule,2,toMoves(line.at(-1)),true);
    for (const start of [0,1,2]) n.load(rule,start,[]);
    // 白Pc4の後は双方5か所、白Pe4なら双方6か所。
    n.load(five,1,[...base,[33114,2]]);
    assert.throws(()=>n.load(rule,1,[...base,[33114,2]]),/Position mismatch/);
    n.load(rule,1,[...base,[33116,2]]);
    const s=playCode(position,33116|(3<<16));
    const {move,to}=n.reply(64);
    const next=playCode(s,move|((to===null?0:to+1)<<16));
    assert.equal(next.mode,'reversi');
    assert.equal(next.log.length,11);
    n.load(rule,1,toMoves(next));
    console.log(wasm,'Kh4 at 256, both mates, both entry checks and legal reply',move);
  }
}

if(process.argv.includes('--games')){
  const source=fileURLToPath(new URL('../',import.meta.url));
  const rows=JSON.parse(execFileSync(fileURLToPath(new URL('../.venv/Scripts/python.exe',import.meta.url)),
    ['-X','utf8','-B','-c',String.raw`
from frontier.service_results import verified
from frontier import service_plan as p
from frontier.edition import edition,game_rules
import json,numpy as np
name='entry6-ordinary'
info,_=verified('semi48')
rules=info['rules'][name]
if {name:rules}!=p.read(p.REPORT/'select-one.json')['rules'] or game_rules(edition('frontier-study-15-six'))!=rules:
    raise ValueError("selected rules differ")
stage=p.BY_NAME['semi48']; out=[]
for file,_ in stage.blocks():
    with np.load(p.GAMES/stage.tag/file,allow_pickle=False) as f:
        x,off,m=f['x'],f['offsets'],f['moves']
        for i in np.flatnonzero(x[:,0]==list(info['rules']).index(name)):
            out.append([file,int(i),*map(int,x[i,[1,3,4,5,8]]),m[off[i]:off[i+1]].tolist()])
print(json.dumps(out,separators=(',',':')))
`],{cwd:source,encoding:'utf8',windowsHide:true,maxBuffer:24*1024*1024,
      env:{...process.env,FRONTIER_REPLY:'1',CUDA_VISIBLE_DEVICES:'-1'}}));
  assert.equal(rows.length,6000);
  let plies=0;
  for (const [file,i,start,result,reason,final,length,line] of rows) {
    assert.notEqual(reason,9);
    try {
      const init=E.newGame(E.MODES[start],rule.id);
      const first=init.turn;
      const end=line.reduce(perform,init);
      assert.equal(end.log.length,length);
      assert.ok(end.result);
      assert.equal(E.MODES.indexOf(end.mode),final);
      assert.equal(end.result.winner?(end.result.winner===first?1:-1):0,result);
      const moves=toMoves(end);
      for(const net of nets) net.load(rule,start,moves,true);
      plies+=length;
    } catch (e) {console.error(file,i);throw e}
  }
  console.log('Web and both Wasm players',rows.length,'complete games',plies,'plies');
}
