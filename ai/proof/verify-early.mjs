// 公開設定には触れず、このプロセスの試験用定数だけを3枚・3手にして4手目までの詰みを全検査。
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { setPriority,constants } from 'node:os';
import { readFileSync,writeFileSync,existsSync } from 'node:fs';
const edition=new URL('../../packages/engine/src/edition.ts',import.meta.url);
const spec=readFileSync(edition,'utf8');
const both=process.argv.includes('--both');
const trial=spec.replace(/(chessMinimum:\s*)13\b/,'$1 3').replace(/(secondFrom:\s*)23\b/,'$1 3');
const ONLY=both?trial.replace(/bothSafe:\s*false/,'bothSafe: true'):trial;
const hook=registerHooks({
  resolve(id,ctx,next) {
    if(id==='@three-rules/engine')return {url:new URL('../../packages/engine/src/index.ts',import.meta.url).href,shortCircuit:true};
    if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
    return next(id,ctx);
  },
  load(url,ctx,next) {
    if(url===edition.href)return {format:'module-typescript',source:ONLY,shortCircuit:true};
    return next(url,ctx);
  }
});
setPriority(0,constants.priority.PRIORITY_LOW);
const {newGame,legalMoves,playTurn,BETA1,BETA1_ID,squareName,inCheck}=await import('../../packages/engine/src/index.ts');
const {threats}=await import('../../apps/web/src/study/guard.ts');
hook.deregister();
assert.deepEqual([BETA1.chessMinimum,BETA1.firstFrom,BETA1.secondFrom,BETA1.bothSafe],[3,0,3,both]);
const base=new URL('../reports/frontier-next/',import.meta.url);
const census=JSON.parse(readFileSync(new URL('early-4.json',base),'utf8'));
const expected=census.results[both?'both':'own'].k3a1;
assert.ok(!census.subset);
const labels=new Set((both?census.winsBoth:census.wins).map(seq=>seq.join(',')));
const steps=s=>s.log.map(m=>m.text);
const token=m=>0x8000+(('KQRBNP'.indexOf(m.kind))<<6)+m.at;
const levels=Array.from({length:4},()=>({lines:0,offers:0,mates:0}));
let checked=0,winCount=0,answers=0,quiet=0;
const examples=[];
function scan(s,depth=0){
  const opps=legalMoves(s);
  const {declarations,wins}=threats(s);
  const row=levels[depth];
  row.lines+=opps.length;
  row.offers+=declarations;
  row.mates+=wins.length;
  if(++checked%1500===0)console.log(checked,winCount,answers);
  for(const w of wins){
    const path=w.entry.log.map(m=>token(m.move)).join(',');
    assert.ok(labels.delete(path),path);
    const check=inCheck(w.entry);
    if(!check)quiet++;
    answers+=w.replies.length;
    winCount++;
    if(examples.length<3 || !check)examples.push({path,check,line:steps(w.entry),
        answers:w.replies.map(q=>steps(q.mate).slice(-2))});
  }
  if(depth===3 || process.argv.includes('--quick') && depth===1)return;
  for(const m of opps)scan(playTurn(s,m),depth+1);
}
scan(newGame('reversi',BETA1_ID));
if(!process.argv.includes('--quick')){
  for(const [i,r] of levels.entries()){
    const v=expected.byDepth[i];
    assert.deepEqual(r,{lines:v.lines,offers:v.offers,mates:v.forcesMate});
  }
  assert.equal(labels.size,0);
  // 両王安全を求めると別の駒が王になることがあり、詰みの集合は単純な部分集合にはならない。
  assert.equal(quiet,expected.byDepth[3].quietMate);
  const result={settings:BETA1,checked,winCount,answers,quiet,levels,examples};
  const p=new URL(both?'early-4-both.json':'early-4-checked.json',base);
  if(existsSync(p))assert.deepEqual(JSON.parse(readFileSync(p,'utf8')),result);
  else if(process.argv.includes('--save'))writeFileSync(p,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
}
console.log({levels,checked,winCount,answers,quiet});
