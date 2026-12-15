// 黒が11手以内に詰ませられない応手を、Web版のチェスで別に調べる。
// 白はただ1手選べればよい。黒は王手でない手、昇格も含む。王手への逃れは全て調べる。
// 反復・駒不足・50手による打ち切りを無視して黒に余分な手順を許す。その条件でも
// 黒が詰ませられなければ、実戦では白がその前に引き分けを得る可能性が増えるだけ。
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setPriority, constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(id,ctx,next){
  if (/^\.\.?\/[^.]+$/.test(id)) id+='.ts';
  return next(id,ctx);
}});
const {newGame,legalMoves,playTurn,REPLY_STUDY}=await import('@three-rules/engine');
const {applyChessMove,legalChessMoves,hasChessMove,nextChessState,chessPositionKey,isInCheck}=
  await import('../../packages/engine/src/chess.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const report=n=>new URL('../reports/frontier-next/'+n+'.json',import.meta.url);
const load=n=>JSON.parse(readFileSync(report(n),'utf8'));
const raw=load('mate-checked');
const start=load('fortress-lines').opening.reduce(perform,newGame('go',REPLY_STUDY[0]));
const root=playTurn(start,legalMoves(start).find(m=>token(m)===raw.qb7),'chess');
assert.equal(root.turn,'W');
assert.equal(root.modes.length,3);
let visited=0,hits=0,expired=0;
const cache=new Map();
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
function win(b,cs,side,d) {
  if (!(visited++%262144)) {
    if(Date.now()>=until||existsSync(new URL('../models/stop',import.meta.url)))throw Error('Paused');
    if(visited>1 && !((visited-1)%1048576))console.log('positions',visited,'reused',hits);
  }
  if(!d)return side==='W'&&isInCheck(b,'W')&&!hasChessMove(b,'W',cs);
  const k=chessPositionKey(b,side,cs);
  const v=cache.get(k);
  // 既に同じか短い手数で詰んでいれば勝てる。長く読んでも勝てなかったなら勝てない。
  if(v>0 && d>=v) { hits++;return true; }
  if(v<0 && d<=-v) { hits++;return false; }
  const moves=legalChessMoves(b,side,cs);
  const black=side==='B';
  if(!moves.length)return !black&&isInCheck(b,side);
  let ok=!black;
  if(d>1) {
    const weight=m=>b[m.to]?b[m.to].kind==='Q'?8:4:m.promotion?3:b[m.from].kind==='K'?1:0;
    moves.sort((a,b)=>weight(b)-weight(a));
  }
  for(const m of moves){
    const r=applyChessMove(b,m);
    if(r.captured?.piece.kind==='K')throw Error('King capture');
    if(d===1&&!isInCheck(r.board,'W'))continue;
    const t=nextChessState(cs,m,b[m.from],!!r.captured);
    const result=d===1?!hasChessMove(r.board,'W',t):win(r.board,t,black?'W':'B',d-1);
    if(black===result){ok=black;break;}
  }
  if(cache.size>650000){cache.clear();expired++;}
  cache.set(k,ok?d:-d);
  return ok;
}
const checks=[];
const black=process.argv.includes('--black');
if(black){
  // 黒の正解は、白の昇格に対してWeb版で全応手を検算した同じ手順を使う。
  const q=raw.report.find(r=>r.move==='e7e8q');
  const line=raw.tree[q.example];
  let p=perform(root,q.token), id=q.example;
  const rows=load('mate-black').rows;
  assert.equal(rows.length,2);
  for(const [i,r] of rows.entries()){
    assert.deepEqual(p,r.prefix.reduce(perform,newGame('go',REPLY_STUDY[0])));
    assert.equal(p.turn,'B');
    assert.equal(r.depth,10-2*i);
    assert.equal(r.choices.length,20+i);
    assert.deepEqual(r.choices.map(t=>t.token),legalMoves(p).map(token).sort((a,b)=>a-b));
    assert.deepEqual(r.choices.filter(t=>t.status!==0).map(t=>[t.token,t.status]),[[raw.tree[id][0],1]]);
    for(const m of r.choices.filter(t=>!t.status)){
      const s=perform(p,m.token);
      assert.equal(s.turn,'W');
      assert.equal(s.stage,'move');
      const before=visited;
      assert.equal(win(s.board,{...s.chess,repetition:{}},'W',r.depth),false,m.move);
      checks.push({token:m.token,move:m.move,depth:r.depth,nodes:visited-before});
      console.log('alternate',m.move,visited-before);
    }
    if(!i){
      p=perform(p,line[0]); id=line[1];
      assert.equal(legalMoves(p).length,1);
      p=perform(p,raw.tree[id][0]); id=raw.tree[id][1];
    }
  }
  assert.equal(checks.length,39);
}else{
for(const r of raw.report.filter(r=>!r.status)){
  const s=perform(root,r.token);
  assert.equal(s.turn,'B');
  assert.equal(s.stage,'move');
  const before=visited;
  assert.equal(win(s.board,{...s.chess,repetition:{}},'B',11),false,r.move);
  checks.push({token:r.token,move:r.move,depth:11,nodes:visited-before});
  console.log('defense',r.move,visited-before);
}
assert.equal(checks.length,3);
}
const data={checks,visited,hits,expired};
const name=black?'mate-alternatives':'mate-defenses';
if(existsSync(report(name)))assert.deepEqual(data,load(name));
else if(process.argv.includes('--save'))writeFileSync(report(name),JSON.stringify(data)+'\n',{flag:'wx'});
console.log(name,checks.length,visited,hits,expired);
