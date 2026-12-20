// 研究の打切りを勝敗にせず、400手付近の端末対局の継続を別に検査する。
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const E=await import('@three-rules/engine');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const reports=new URL('../reports/frontier-next/',import.meta.url);
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const fresh=process.argv.includes('--fresh');
const target=new URL(fresh?'long-game-fresh.json':'long-game.json',reports);
const start=json(new URL(fresh?'web-starts-frontier-b1-fresh.json':'web-starts-frontier-b1.json',reports)).starts[fresh?62:40];
const tag=fresh?'frontier-study-15-62-0':'64-43-0';
const comparison=new URL(fresh?'fresh-pair.json':'same-start.json',reports);
if(fresh)assert.ok(existsSync(comparison));
const stored=existsSync(target)?json(target):null;
const row=existsSync(comparison)?json(comparison).games[tag]:
  stored?.row??json(new URL('../data/web-same-start/'+tag+'.json',import.meta.url)).value;
assert.equal(row.first,null);
assert.equal(row.ply,400);
assert.equal(start.start,1);
const rule=E.TRIALS[E.ANSWER15_ID];
const turns=start.turns.concat(row.line);
const names=['a50','b40'];
const models=[];
const replay=(s,[id,to])=>{
  const m=E.legalMoves(s).find(t=>token(t)===id);
  assert.ok(m);
  return E.playTurn(s,m,to===null?undefined:E.MODES[to]);
};
const initial=()=>E.newGame('go',E.ANSWER15_ID);
const root=turns.reduce(replay,initial());
assert.ok(!root.result);
for(const name of names){
  const model=bytes(name+'.bin');
  const old=await mobilePlayer(bytes(name==='a50'?'a50.wasm':'player.wasm'),model);
  const net=await mobilePlayer(bytes('long-'+name+'.wasm'),model);
  old.load(rule,1,turns.slice(0,399));
  assert.throws(()=>old.load(rule,1,turns),/Position mismatch/);
  old.load(rule,1,turns,true);
  for(const n of fresh?[0,18,19,65,66,399]:[0,70,73,74,120,399]){
    old.load(rule,1,turns.slice(0,n));
    net.load(rule,1,turns.slice(0,n));
    assert.deepEqual(net.verify(3).evaluation,old.verify(3).evaluation);
  }
  net.load(rule,1,turns);
  const {move,to}=net.reply(64);
  replay(root,[move,to]);
  models.push(net);
  console.log(name,'401 OK',move,to);
}
const results=[];
for(const n of [399,400]){
  const line=turns.slice(0,n);
  let s=line.reduce(replay,initial());
  while(!s.result&&line.length<1024){
    const net=models[+(s.first!==s.turn)];
    net.load(rule,1,line);
    const {move,to}=net.reply(64);
    s=replay(s,[move,to]);
    line.push([move,to]);
  }
  for(const m of models)m.load(rule,1,line,!!s.result);
  const v={from:n,continued:line.slice(n),ply:line.length,result:s.result??null};
  results.push(v);
  console.log(n,v.ply,v.result);
}
const report={tag,row,results};
if(stored)assert.deepEqual(results,stored.results);
if(stored?.row)assert.deepEqual(report,stored);
else if(process.argv.includes('--save'))writeFileSync(target,JSON.stringify(report)+'\n');
else throw Error('Missing regression fixture');
