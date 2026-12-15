// C++とは別に、E3または1枚返しで勝ちが見つかった全ての入口で両規則の全初手を検査。
// 3手目でのみ変更する。以後はチェスだけで両者に残る変更権はない。
import {setPriority,constants} from 'node:os';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {strict as assert} from 'node:assert';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,applyMove,EVEN3_ID,SINGLE3_ID,countOnBoard,opposite,declareChange,initModeState,succession}
  =await import('@three-rules/engine');
const {legalChessMoves,applyChessMove,nextChessState,isInCheck,hasChessMove,insufficientMaterial}
  =await import('../../packages/engine/src/chess.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const read=s=>readFileSync(new URL(s,import.meta.url),'utf8').trim();
const hash=s=>createHash('sha256').update(s).digest('hex');
function write(file,data){
  const path=new URL(file,import.meta.url);
  if(!existsSync(path))writeFileSync(path,data+'\n',{flag:'wx'});
  assert.equal(hash(read(file)),hash(data));
}
const input=read('../data/fifth/verify.json');
const samples=JSON.parse(input);
const totals={first:0,second:0,third:0,chess:0,fourth:0,fifth:0};
const starts=new Set();
for(const tag of ['pure','even']){
  const ref=JSON.parse(read('../reports/frontier-next/fifth-'+tag+'.json'));
  for(const [key,{all:t}] of Object.entries(ref.table)) {
    const sub=samples.filter(r=>r.tag===tag&&r.game[2]===key);
    assert.ok(sub.every(r=>r.source===ref.source));
    const cases=t.compare.both+t.compare.onlyOne+t.compare.onlyE3;
    assert.equal(sub.length,cases);
    for(const r of sub) starts.add(r.tag+'-'+r.index);
  }
}
assert.equal(starts.size,samples.length);
const move=m=>token({...m,type:'move'});
const proof=(board,opp)=>{
  // 最初の2手。新たに始まったので50手則・三回同形は起こらない。
  const s={board,mode:'chess',turn:opp};
  initModeState(s,false);
  const win=[],actor=opposite(opp);
  const defenses=legalChessMoves(board,opp,s.chess);
  assert.ok(defenses.length);
  totals.chess++;
  for(const d of defenses){
    totals.fourth++;
    const u=applyChessMove(board,d);
    if(insufficientMaterial(u.board))return null;
    const state=nextChessState(s.chess,d,board[d.from],!!u.captured);
    const finishes=[];
    for(const m of legalChessMoves(u.board,actor,state)){
      totals.fifth++;
      const v=applyChessMove(u.board,m);
      if(!isInCheck(v.board,opp))continue;
      if(!hasChessMove(v.board,opp,nextChessState(state,m,u.board[m.from],!!v.captured)))finishes.push(move(m));
    }
    if(!finishes.length)return null;
    win.push([move(d),...finishes]);
  }
  return win;
};
function last(s,actor) {
  const opts=[[],[]],opp=opposite(actor);
  if(s.result)return opts;
  assert.equal(s.turn,actor);
  for(const m of legalMoves(s)) {
    totals.third++;
    const t=applyMove(s,m);
    if(t.result){
      if(t.result.winner===actor)for(const rows of opts)rows.push([token(m),[]]);
      continue;
    }
    const study=applyMove({...s,edition:SINGLE3_ID},m);
    const equal=countOnBoard(t.board,actor)<=countOnBoard(t.board,opp);
    const one=t.log.at(-1).flipped.length===1;
    if(!one)assert.notEqual(study.stage,'change');
    if(!(equal||one))continue;
    const p=succession(t.board,actor,1,false);
    assert.equal(t.stage==='change',Boolean(p&&equal));
    assert.equal(study.stage==='change',Boolean(p&&one));
    if(!p)continue;
    if(one)assert.deepEqual(declareChange(study,'chess').board,p.board);
    if(equal)assert.deepEqual(declareChange(t,'chess').board,p.board);
    const moves=proof(p.board,opp);
    if(!moves)continue;
    if(equal)opts[0].push([token(m),moves]);
    if(one)opts[1].push([token(m),moves]);
  }
  return opts;
}
function solve(r){
  const s=r.prefix.reduce(perform,newGame('go',EVEN3_ID));
  assert.equal(s.mode,'reversi');
  assert.equal(s.log.at(-1).change.to,'reversi');
  const alt=r.prefix.reduce(perform,newGame('go',SINGLE3_ID));
  assert.deepEqual(s,{...alt,edition:EVEN3_ID});
  const actor=s.turn;
  const answer=[[],[]];
  const first=legalMoves(s);
  assert.equal(first.length,r.n);
  for(const a of first) {
    totals.first++;
    const u=applyMove(s,a);
    const twin=applyMove(alt,a);
    assert.deepEqual(u,{...twin,edition:EVEN3_ID});
    assert.notEqual(u.stage,'change');
    const second=legalMoves(u);
    const paths=second.map(b=>{
      totals.second++;
      const v=applyMove(u,b);
      assert.deepEqual(v,{...applyMove(twin,b),edition:EVEN3_ID});
      assert.notEqual(v.stage,'change');
      return {b:token(b),place:b.at,win:v.result?.winner===actor,opts:last(v,actor)};
    });
    for(const [i,rows] of answer.entries()){
      const stop=paths.filter(p=>!p.win&&!p.opts[i].length);
      const decided=u.result?.winner===actor;
      const won=u.result?decided:stop.length===0;
      const mate=!u.result && paths.every(p=>p.opts[i].some(x=>x[1].length>0));
      const tight=new Set(paths.map(p=>p.place)).size>1 && new Set(stop.map(p=>p.place)).size===1;
      const possible=decided || paths.some(p=>p.win||p.opts[i].length);
      const flags=[won,mate,tight,!!possible];
      const line=won?paths.map(p=>[p.b,p.opts[i]]):[];
      rows.push({a:token(a),flags,stop:stop.map(p=>p.b),line});
    }
  }
  for(const [i,rows] of answer.entries()){
    const count=[0,1,2,3].map(k=>rows.filter(t=>t.flags[k]).length);
    assert.deepEqual(count,r.answer[i].slice(0,4));
    for(let k=0;k<3;k++){
      const sample=r.answer[i][k+4];
      if(sample)assert.ok(rows.some(t=>t.flags[k]&&t.a===sample));
      else assert.equal(count[k],0);
    }
  }
  return {tag:r.tag,index:r.index,key:r.game[2],actor,prefix:r.prefix,answer};
}
const out=[];
for(const r of samples) {
  try{out.push(solve(r));}catch(e){console.error(r.tag,r.index);throw e;}
  if(out.length%10===0)console.log(out.length,samples.length,totals.fifth);
}
const text=JSON.stringify(out);
write('../data/fifth/traces.json',text);
const summary={n:out.length,input:hash(input),output:hash(text),totals};
write('../reports/frontier-next/fifth-checked.json',JSON.stringify(summary,null,2));
console.log('OK',summary);
