// 端末版同士の対局。盤は毎手 TypeScript で進め、モデルは棋譜から復元する。
// node ai/browser/match.mjs [frontier-b1] [--smoke|--verify|--save]
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hook=registerHooks({resolve(s,c,next){if(s.startsWith('./')&&!s.endsWith('.ts'))s+='.ts';return next(s,c)}});
const { newGame,playTurn,legalMoves,TRIALS,MODES }=await import('../../packages/engine/src/index.ts');
hook.deregister();
setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
const smoke=process.argv.includes('--smoke');
const verify=process.argv.includes('--verify');
const save=process.argv.includes('--save');
const edition=process.argv.slice(2).find(x=>!x.startsWith('-'))??'frontier-b1';
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
assert.match(edition,/^frontier-b\d+$/);
const dir=new URL('../reports/frontier-next/',import.meta.url);
const out=new URL('../data/browser/'+edition+'/',import.meta.url);
const target=new URL('web-match-'+edition+'.json',dir);
const json=url=>JSON.parse(readFileSync(url,'utf8'));
const hash=bytes=>createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const openings=new URL('web-starts-'+edition+'.json',dir);
const {trial,starts}=json(openings);
assert.deepEqual(TRIALS[edition],trial);
assert.equal(starts.length,96);
assert.equal(new Set(starts.map(v=>v.rank)).size,96);
const list=[...MODES.map((_,start)=>({start,turns:[]})),...starts];
// 初回の実行に使ったWindows版の改行にそろえる。GitのLF正規化でも同じ序盤を検算する。
const spec={trial,starts:hash(readFileSync(openings,'utf8').replace(/\r?\n/g,'\r\n')),assets:{}};
const ai=[];
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
for(const [mod,weights] of [['a50.wasm','a50.bin'],['player.wasm','b40.bin']]) {
  const module=bytes(mod),coeff=bytes(weights);
  spec.assets[mod]=hash(module);
  spec.assets[weights]=hash(coeff);
  if(!verify) ai.push(await mobilePlayer(module,coeff));
}
if(!verify&&!smoke) mkdirSync(out,{recursive:true});
const key=hash(JSON.stringify(spec));
function code(m) {
  if(m.type==='pass') return 0xc000;
  const kind=x=>'KQRBNP'.indexOf(x);
  if(m.type==='place') return 0x8000|(kind(m.kind)<<6)|m.at;
  return m.from|(m.to<<6)|(m.promotion?kind(m.promotion)<<12:0);
}
function step(s,[move,to]) {
  const m=legalMoves(s).find(item=>code(item)===move);
  assert.ok(m);
  assert.ok([null,0,1,2].includes(to));
  return playTurn(s,m,to===null?undefined:MODES[to]);
}
function game(i,sims,seat,line) {
  const {start,turns:prefix}=list[i];
  assert.equal(prefix.length,i<3?0:6);
  let s=prefix.reduce(step,newGame(MODES[start],edition));
  assert.ok(!s.result);
  const turns=prefix.slice();
  while(!s.result && turns.length<512) {
    const side=+(s.turn!==s.first)^seat;
    let turn;
    if(line) {
      turn=line[turns.length-prefix.length];
      assert.ok(turn);
    } else {
      const model=ai[side];
      model.load(trial,start,turns);
      const {move,to}=model.reply(sims[side]);
      turn=[move,to];
    }
    s=step(s,turn);
    turns.push(turn);
  }
  if(line) assert.equal(turns.length,line.length+prefix.length);
  const score=!s.result ? null : s.result.winner===null ? .5 : Number((s.result.winner===s.first)===(seat===0));
  return {i,start,sims,seat,score,end:s.mode,reason:s.result?.reason??'cut',ply:turns.length,line:turns.slice(prefix.length)};
}
function summary(data) {
  const rows=data.filter(v=>v.i>=3);
  assert.equal(rows.length%2,0);
  const pairs=[];
  for(let j=0;j<rows.length;j+=2) {
    const a=rows[j],b=rows[j+1];
    assert.ok(a.seat===0&&b.seat===1&&a.i===b.i);
    if(a.score!=null&&b.score!=null) pairs.push((a.score+b.score)/2);
  }
  const mean=pairs.reduce((s,v)=>s+v,0)/pairs.length;
  const se=Math.sqrt(pairs.reduce((s,v)=>s+(v-mean)**2,0)/(pairs.length*Math.max(1,pairs.length-1)));
  return {wdlc:[1,.5,0,null].map(q=>rows.filter(r=>r.score===q).length),pairs:pairs.length,mean,se,
    initial:data.filter(v=>v.i<3).map(v=>v.score)};
}
const previous=existsSync(target)?json(target):null;
if(verify) assert.ok(previous);
const report={spec,matches:{}};
for(const sims of (smoke?[[8,8]]:[[8,8],[64,64],[8,64],[256,256]])) {
  const id=sims.join('-');
  const rows=[];
  for(const [i,item] of list.entries()) {
    if(smoke&&i>=4) break;
    const path=new URL(id+'-'+i+'.json',out);
    let cached;
    if(verify) cached=previous.matches[id].rows.slice(2*i,2*i+2);
    else if(!smoke&&existsSync(path)) {
      const old=json(path);
      assert.equal(old.key,key);
      cached=old.pair;
    }
    if(!verify&&(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))) throw Error('Paused');
    const pair=[0,1].map(seat=>game(i,sims,seat,cached?.[seat]?.line));
    if(cached) assert.deepEqual(pair,cached);
    else if(!smoke) {
      const tmp=new URL(path.href+'.pending');
      writeFileSync(tmp,JSON.stringify({key,pair}));
      renameSync(tmp,path);
    }
    rows.push(...pair);
    if(!verify&&(i<3||i%10===2)) console.log(new Date().toISOString(),id,i,MODES[item.start],pair.map(p=>p.ply));
  }
  const all=summary(rows);
  const byStart=MODES.map((_,n)=>summary(rows.filter(v=>v.start===n)));
  report.matches[id]={all,byStart,rows};
  console.log(id,JSON.stringify(all));
}
if(!smoke && previous) assert.deepEqual(report,previous);
if(!smoke && save && !previous) writeFileSync(target,JSON.stringify(report)+'\n',{flag:'wx'});
