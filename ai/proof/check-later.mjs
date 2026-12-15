// 独立した証明。相手（切り札を使った側）はリバーシで勝つか、変更された直後に詰ます。
// 変更権を残した側の全着手・宣言・見送りを含める。探索の上限に当たったら報告を作らない。
import {setPriority,constants} from 'node:os';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {strict as assert} from 'node:assert';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';
  return next(s,c);
}});
const {newGame,legalMoves,phasePly,applyMove,declareChange,declineChange,opposite,
       SINGLE3_ID,EVEN3_ID}=await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const source=n=>new URL('../reports/frontier-next/later-'+n+'.json',import.meta.url);
const digest=str=>createHash('sha256').update(str).digest('hex');
const more=process.argv.includes('--extended');
const raw=readFileSync(source(more?'lines':'witness'),'utf8').trim();
const inputs=JSON.parse(raw).cases;
const result=[];
let work=0;
const fail=null;
let union=false;
// 「1枚または同数以下」は2つの研究版の宣言の和集合。どちらも盤上の一手と継承優先順は同じ。
function change(s,m){
  const a=applyMove(s,m);
  if(!union||a.stage==='change'||a.result)return a;
  const b=applyMove({...s,edition:s.edition===SINGLE3_ID?EVEN3_ID:SINGLE3_ID},m);
  return b.stage==='change'?b:a;
}
function prove(s,holder){
  if(s.result){
    assert.equal(s.mode,'reversi');
    if(s.result.winner===holder||!s.result.winner)return fail;
    assert.equal(s.result.winner,opposite(holder));
    return [];
  }
  assert.equal(s.mode,'reversi');
  assert.equal(s.stage,'move');
  const has=s.turn===holder;
  const choices=legalMoves(s).map(m=>{
    const t=change(s,m);
    return {t,m,k:t.log.at(-1).flipped?.length??0};
  });
  if((work+=choices.length)>4_000_000)throw Error('Too many tests');
  assert.ok(choices.length>0);
  choices.sort((a,b)=>a.k-b.k||token(a.m)-token(b.m));
  const all=[];
  for(const {m,t} of choices){
    let decline=t,mate=null;
    if(t.stage==='change'){
      assert.ok(has);
      const v=declareChange(t,'chess');
      assert.equal(v.turn,opposite(holder));
      const answer=legalMoves(v).find(r=>applyMove(v,r).result?.winner===v.turn);
      if(!answer)return fail;
      mate=token(answer);
      decline=declineChange(t);
    }
    const next=prove(decline,holder);
    if(next===fail) {
      if(has)return fail;
    } else {
      all.push([token(m),mate,next]);
      if(!has)return all;
    }
  }
  return has?all:fail;
}

function verify(s,holder,proof,stats,path=[]){
  if(s.result){
    assert.deepEqual(proof,[]);
    assert.equal(s.mode,'reversi');
    assert.equal(s.result.winner,opposite(holder));
    stats.ended++;
    stats.max=Math.max(stats.max,path.length);
    stats.min=Math.min(stats.min,path.length);
    return;
  }
  const legal=legalMoves(s);
  assert.ok(legal.length>0);
  if(s.turn!==holder)assert.equal(proof.length,1);
  else assert.deepEqual(proof.map(z=>z[0]).sort(),legal.map(token).sort());
  for(const [x,mate,next] of proof){
    stats.moves++;
    let t=perform(s,x);
    if(union){
      const a=perform({...s,edition:EVEN3_ID},x);
      const b=perform({...s,edition:SINGLE3_ID},x);
      assert.deepEqual(a.board,b.board);
      assert.deepEqual(a.result,b.result);
      t=a.stage==='change'?a:b;
    }
    const p=path.concat(x);
    if(t.stage==='change'){
      assert.equal(s.turn,holder);
      assert.ok(Number.isInteger(mate));
      const end=perform(declareChange(t,'chess'),mate);
      assert.equal(end.result.reason,'checkmate');
      assert.equal(end.result.winner,opposite(holder));
      stats.mates++;
      if(!stats.sample || p.length<stats.sample.length-1)stats.sample=p.concat(mate);
      verify(declineChange(t),holder,next,stats,p);
    } else {
      assert.equal(mate,null);
      verify(t,holder,next,stats,p);
    }
  }
}

for(const row of inputs){
  for(const [name,id] of [['one3',SINGLE3_ID],more?['plus3',SINGLE3_ID]:['even3',EVEN3_ID]]) {
    union=name==='plus3';
    if(row.results[name].at(-1)[2]!==0)continue;
    const s=row.line.reduce(perform,newGame('go',id));
    assert.equal(s.mode,'reversi');
    assert.equal(phasePly(s),0);
    work=0;
    const proof=prove(s,s.turn);
    assert.notEqual(proof,fail);
    const stats={moves:0,mates:0,ended:0,max:0,min:999};
    verify(s,s.turn,proof,stats);
    if(stats.sample)stats.line=stats.sample.map(notation);
    const answer={index:row.index,name,owner:s.turn,ply:s.log.length,empty:s.board.filter(x=>!x).length,
      first:proof.map(([m,,a])=>[notation(m),a.length?notation(a[0][0]):'end']),
      stats,work,fingerprint:digest(JSON.stringify(proof))};
    result.push(answer);
    console.log(row.index,name,work,stats.moves,stats.mates,stats.ended,stats.line?.join(' '));
  }
}
assert.ok(result.length>=inputs.length&&inputs.length>0);
const dest=source(more?'checked-extended':'checked'),text=JSON.stringify({input:digest(raw),result},null,2)+'\n';
if(!existsSync(dest))writeFileSync(dest,text);
assert.equal(readFileSync(dest,'utf8').replaceAll('\r',''),text);
