// 通常の継承と、次の候補に替えて王手をかけない継承を対照。自分の王の位置だけを選択できる。
// 出口や5手勝ちを新たに保証できる全入口をC++から独立に、Web側で応手ごとにたどる。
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
const {newGame,legalMoves,applyMove,declareChange,opposite,countOnBoard,GUARD_STUDY_ID,tryQuietChange}
  =await import('@three-rules/engine');
const {legalChessMoves,applyChessMove,nextChessState,isInCheck,hasChessMove,insufficientMaterial}
  =await import('../../packages/engine/src/chess.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const file=n=>new URL(n,import.meta.url);
const read=n=>readFileSync(file(n),'utf8').trim().replaceAll('\r','');
const hash=s=>createHash('sha256').update(s).digest('hex');
function save(n,data){
  if(!existsSync(file(n)))writeFileSync(file(n),data+'\n',{flag:'wx'});
  assert.equal(hash(read(n)),hash(data));
}
const input=read('../data/regent/guard-both.json');
const samples=JSON.parse(input);
assert.equal(new Set(samples.map(r=>r.tag+'-'+r.index)).size,samples.length);
for(const tag of ['pure','even']){
  const doc=JSON.parse(read('../reports/frontier-next/regent-quiet-'+tag+'.json'));
  for(const [key,info] of Object.entries(doc.results)){
    const rows=samples.filter(r=>r.tag===tag&&r.key===key);
    assert.ok(rows.every(r=>r.src===doc.source));
    for(const [i,name] of ['safe','won'].entries()){
      const [lo,hi]=info.plus3[name];
      assert.equal(rows.filter(r=>r.counts[0][i]===0&&r.counts[1][i]>0).length,hi-lo);
    }
  }
}
const totals={first:0,second:0,third:0,chess:0,fourth:0,fifth:0,offered:0,choice:0};
const move=m=>token({...m,type:'move'});
function chess(s) {
  assert.equal(s.stage,'move');
  assert.equal(s.mode,'chess');
  const board=s.board,opp=s.turn,actor=opposite(opp);
  const defenses=legalChessMoves(board,opp,s.chess);
  assert.ok(defenses.length);
  const lose=[],ends=[];
  let forced=true,refute=null;
  totals.chess++;
  for(const d of defenses){
    totals.fourth++;
    const after=applyChessMove(board,d);
    const state=nextChessState(s.chess,d,board[d.from],!!after.captured);
    if(isInCheck(after.board,actor)&&!hasChessMove(after.board,actor,state))lose.push(move(d));
    if(!forced)continue;
    const mates=[];
    if(!insufficientMaterial(after.board)){
      for(const r of legalChessMoves(after.board,actor,state)){
        totals.fifth++;
        const last=applyChessMove(after.board,r);
        if(isInCheck(last.board,opp)&&!hasChessMove(last.board,opp,
           nextChessState(state,r,after.board[r.from],!!last.captured)))mates.push(move(r));
      }
    }
    if(mates.length)ends.push([move(d),...mates]);
    else {forced=false;refute=move(d);}
  }
  if(forced)assert.equal(lose.length,0);
  return {k:s.log.at(-1).change.crown.kings,check:isInCheck(board,opp),lose,
          wins:forced?ends:[],refute};
}

function test(row){
  const s=row.prefix.reduce(perform,newGame('go',GUARD_STUDY_ID)),actor=s.turn;
  const choices=[],counts=[[0,0,0,0,0],[0,0,0,0,0]],solutions=[[],[]],work=[0,0,0];
  for(const a of legalMoves(s)){
    const u=applyMove(s,a);
    assert.notEqual(u.stage,'change');
    work[0]++;
    const middle=[];
    for(const b of legalMoves(u)){
      const v=applyMove(u,b);
      assert.notEqual(v.stage,'change');
      work[1]++;
      const options=[];
      for(const m of legalMoves(v)){
        const t=applyMove(v,m);
        work[2]++;
        if(t.result){if(t.result.winner===actor)options.push({m:token(m),won:true});continue;}
        if(t.stage!=='change')continue;
        assert.equal(t.turn,actor);
        assert.ok(t.log.at(-1).flipped.length===1||countOnBoard(t.board,actor)<=countOnBoard(t.board,opposite(actor)));
        const normal=chess(declareChange(t,'chess')),other=tryQuietChange(t);
        const second=other?chess(other):null;
        totals.offered++;
        if(second){
          totals.choice++;
          assert.equal(second.check,false);
          assert.notEqual(second.k[actor],normal.k[actor]);
          if((second.lose.length!==0)!==(normal.lose.length!==0) ||
             (normal.wins.length>0)!==(second.wins.length>0)){
            choices.push({moves:[token(a),token(b),token(m)],normal,second});
          }
        }
        options.push({m:token(m),normal,second});
      }
      middle.push({m:token(b),at:b.at,win:v.result?.winner===actor,options});
    }
    const spots=new Set(middle.map(q=>q.at));
    for(const [j,c] of counts.entries()){
      const good=[],evade=new Set();
      for(const q of middle){
        const ok=q.options.filter(t=>!t.won&&(!t.normal.lose.length || (j&&t.second&&!t.second.lose.length)));
        const mate=q.options.filter(t=>!t.won&&(t.normal.wins.length || (j&&t.second?.wins.length)));
        const w=q.win||mate.length>0||q.options.some(t=>t.won);
        if(!w)evade.add(q.at);
        good.push({win:w,mate:!!mate.length,safe:!!ok.length});
      }
      const safe=good.length>0&&good.every(r=>r.safe);
      const checkmate=good.length>0&&good.every(r=>r.mate);
      const early=u.result?.winner===actor;
      const win=early||good.length>0&&good.every(r=>r.win);
      if(safe)c[0]++;
      if(win)c[1]++;
      if(checkmate)c[2]++;
      if(spots.size>1&&evade.size===1)c[3]++;
      if(early||good.some(r=>r.win))c[4]++;
      if(safe||win)solutions[j].push([token(a),safe,win]);
    }
  }
  assert.deepEqual(counts,row.counts);
  assert.deepEqual(work,row.work);
  totals.first+=work[0];totals.second+=work[1];totals.third+=work[2];
  console.log(row.tag,row.index,actor,s.log.length,choices.length,counts[1][1]);
  return {tag:row.tag,index:row.index,actor,choices,solutions};
}
const text=JSON.stringify(samples.map(test));
save('../data/regent/checked.json',text);
save('../reports/frontier-next/regent-checked.json',JSON.stringify({
  n:samples.length,input:hash(input),output:hash(text),totals
},null,2));
