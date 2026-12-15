// 各色1枚、再変更は3手から。王だけでどこまで黒を減らして囲碁に移れるか。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,applyMove,declareChange,declineChange,STUDY3_ID}=await import('@three-rules/engine');
const {succession}=await import('../../packages/engine/src/crown.ts');
const {fromDiagram}=await import('../../packages/engine/src/diagram.ts');
const {squareName}=await import('../../packages/engine/src/board.ts');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const dir=new URL('../reports/frontier-next/',import.meta.url);
const deadline=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const key=b=>b.map(p=>p?p.color==='W'?p.kind:p.kind.toLowerCase():'.').join('');
const cards=new Map();
const start=newGame('reversi',STUDY3_ID);
const all=legalMoves(start);
assert.equal(all.length,24);
for(const m of all){
  const p=applyMove(start,m);
  const q=succession(p.board,'B',1,false);
  assert.equal(q.kings.B,m.at);
  const board=key(q.board);
  assert.equal(board.replaceAll('.','').split('').sort().join(''),'Kkppp');
  const at=squareName(m.at);
  if(!cards.has(at))cards.set(at,{board,placements:[]});
  const v=cards.get(at);
  assert.equal(v.board,board);
  v.placements.push(token(m));
}
assert.equal(cards.size,4);

const memo=new Map();
let visits=0,saved=0;
function solve(p,left){
  if(++visits%5000===0&&(Date.now()>deadline||existsSync(new URL('../models/stop',import.meta.url))))throw Error('Paused');
  if(p.result){
    const c=p.result.winner;
    return {cost:c==='W'?-1:c==='B'?4:0,out:p.result.reason,pv:[]};
  }
  const sig=key(p.board)+p.stage+p.turn+p.log.length+'-'+left;
  if(memo.has(sig)){saved++;return memo.get(sig);}
  let best;
  if(p.stage==='change'){
    assert.equal(p.turn,'W');
    assert.ok(p.log.length>=4);
    const g=declareChange(p,'go');
    assert.equal(g.turn,'B');
    const cost=g.board.reduce((v,k)=>v+(!k?0:k.color==='B'?1:-1),0);
    assert.ok(cost>=0&&cost<=3);
    best={cost,out:'go',pv:['go']};
    if(left){
      const u=solve(declineChange(p),left);
      if(u.cost<best.cost)best=u;
    }
  }else if(!left){
    best={cost:4,out:'limit',pv:[]};
  }else{
    assert.equal(p.stage,'move');
    for(const m of legalMoves(p)){
      const v=solve(applyMove(p,m),left-1);
      if(!best||(p.turn==='W'?v.cost<best.cost:v.cost>best.cost)){
        best={...v,pv:[notation(token(m)),...v.pv]};
      }
      if(p.turn==='B'&&best.cost===4)break;
    }
  }
  assert.ok(best);
  if(memo.size<500000)memo.set(sig,best);
  return best;
}
const results=[];
for(const [at,q] of cards){
  assert.equal(q.placements.length,6);
  visits=saved=0;
  memo.clear();
  const p=fromDiagram(q.board.match(/.{8}/g).reverse(),{mode:'chess',modes:['reversi','chess'],changedBy:['B'],
    edition:STUDY3_ID,turn:'W',first:'B',ply:1});
  assert.equal(key(p.board),q.board);
  const depths={};
  for(const d of [3,5,7]){
    const outcomes=[];
    for(const m of legalMoves(p)){
      const v=solve(applyMove(p,m),d-1);
      outcomes.push({first:notation(token(m)),...v});
    }
    depths[d]={cost:Math.min(...outcomes.map(t=>t.cost)),outcomes};
    console.log(at,d,depths[d].cost,outcomes.map(v=>v.first+'='+v.cost));
  }
  results.push({at,...q,depths,visits,saved});
}
const path=new URL('bare.json',dir);
if(existsSync(path))assert.deepEqual(results,JSON.parse(readFileSync(path,'utf8')));
else if(process.argv.includes('--save'))writeFileSync(path,JSON.stringify(results)+'\n',{flag:'wx'});
