// 囲碁からリバーシへの短い決着。対局用TSで4マス以上の全候補を再検査し、同一手順を別集計する。
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
const hook=registerHooks({resolve(id,context,next){
  if (id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {newGame,legalMoves,applyMove,playTurn,switchMode,declareChange,phasePly,succession,BETA1_ID,squareName}=
  await import('../../packages/engine/src/index.ts');
const {reversiLegalPoints}=await import('../../packages/engine/src/reversi.ts');
hook.deregister();
const base=new URL('../reports/frontier-next/',import.meta.url);
const move=m=>m===0xc000?{type:'pass'}:{type:'place',kind:'KQRBNP'[m>>6&7],at:m&63};
const place=m=>m.type==='pass'?64:m.at;
const notation=i=>i===64?'pass':squareName(i);
const width=t=>Math.min(...['W','B'].map(c=>reversiLegalPoints(t.board,c).length));
let nodes=0;
function step(t,m){
  ++nodes;
  return applyMove(t,m);
}
function moves(t){
  const map=new Map();
  for(const m of legalMoves(t)){
    const k=place(m);
    if(!map.has(k))map.set(k,m);
  }
  assert.ok(map.size);
  return [...map.values()];
}
function forced(t,actor,n=0){
  if(t.result)return t.result.winner===actor;
  if(n===3)return false;
  assert.equal(phasePly(t),n);
  const my=t.turn===actor;
  for (const m of moves(t))if(forced(step(t,m),actor,n+1)===my)return my;
  return !my;
}
function instant(t){
  for(const m of legalMoves(t)){
    const u=step(t,m);
    if(!u.result && succession(u.board,t.turn,3,false))return true;
  }
  return false;
}

for(const tag of process.argv.slice(2).filter(s=>!s.startsWith('--'))){
  assert.match(tag,/^[a-z0-9-]+$/);
  const input=readFileSync(new URL('shore-'+tag+'.json',base),'utf8');
  const {results,examples}=JSON.parse(input);
  const report={tag,entries:examples.length,
    hash:createHash('sha256').update(JSON.stringify(examples)).digest('hex'),
    summary:{},tasks:[],checked:0};
  const before=nodes;
  const counts={};
  for(let i=4;i<=7;i++)counts[i]={contexts:0,actions:0,escapeAll:0,types:0};
  for(const x of examples) {
    let s=newGame('go',BETA1_ID);
    for(const m of x.moves)s=playTurn(s,move(m));
    assert.equal(s.turn,x.side?'B':'W');
    assert.equal(s.log.length+1,x.ply);
    const prev=moves(s);
    assert.equal(prev.length,x.sites);
    const wins=[];
    const options=[];
    for(const m of prev){
      const t=step(s,m);
      const w=width(t);
      if(t.result || w<4)continue;
      // 4か所の案だけは通常版の5か所条件をここで置き換える。
      const u=w<5?switchMode(t,'reversi'):declareChange(t,'reversi');
      options.push({at:place(m),w});
      if(!forced(u,s.turn))continue;
      const alternatives=legalMoves(s).filter(q=>place(q)===place(m));
      const withEscape=alternatives.filter(q=>instant(switchMode(step(s,q),'reversi'))).length;
      wins.push({at:place(m),width:w,kinds:alternatives.length,withEscape});
    }
    assert.equal(wins.length,x.wins);
    assert.equal(options.length,x.offer);
    const chosen=wins.find(z=>z.at===place(move(x.example)));
    assert.ok(chosen);
    assert.equal(chosen.width,x.width);
    for(let h=4;h<=7;h++) {
      const w=wins.filter(k=>k.width>=h);
      if(w.length){
        counts[h].contexts++;
        counts[h].actions+=w.length;
        for(const z of w){
          counts[h].escapeAll+=z.withEscape;
          counts[h].types+=z.kinds;
        }
      }
    }
    const answers=wins.filter(k=>k.width>=5);
    if(answers.length)report.tasks.push({file:x.file,row:x.row,key:x.key,history:x.moves,actor:s.turn,ply:x.ply,
      historical:!!x.actual,options:options.filter(k=>k.w>=5).length,answers,notation:answers.map(k=>notation(k.at))});
  }
  for(let i=4;i<=7;i++) {
    assert.equal(counts[i].contexts,results[i].contexts);
    assert.equal(counts[i].actions,results[i].actions);
  }
  report.summary=counts;
  report.checked=nodes-before;
  const out=new URL('shore-checked-'+tag+'.json',base);
  if(existsSync(out))assert.deepEqual(JSON.parse(readFileSync(out,'utf8')),report);
  else if(process.argv.includes('--save'))writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(tag,report.checked,counts);
}
