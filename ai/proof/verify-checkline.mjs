// 研究用の3枚・3手目の定数を使って、白の王手と2手後までの全手段を独立に計算する。
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
const hook=registerHooks({resolve(id,context,next){
  if(id.startsWith('./')&&!id.endsWith('.ts'))id+='.ts';
  return next(id,context);
}});
const {newGame,legalMoves,playTurn,applyMove,declareChange,inCheck,STUDY3,STUDY3_ID,squareName}=
  await import('../../packages/engine/src/index.ts');
hook.deregister();
setPriority(0,constants.priority.PRIORITY_LOW);

const base=new URL('../reports/frontier-next/',import.meta.url);
const raw=readFileSync(new URL('checkline-plan.json',base),'utf8').replaceAll('\r\n','\n');
const {version:p,table,metrics}=JSON.parse(raw);
assert.deepEqual([p.crown,p.hold1,p.hold2,p.safe-1,p.komi,p.nocheck,p.spark,p.limit2,p.heirs],
  [STUDY3.chessMinimum,STUDY3.firstFrom,STUDY3.secondFrom,STUDY3.reversiPoints,STUDY3.komi,0,0,0,0]);
assert.ok(!STUDY3.bothSafe&&!STUDY3.natural&&!STUDY3.earlyFlip);
const name=m=>m.kind+'@'+squareName(m.at);
const kind=k=>'KQRBNP'.indexOf(k);
const code=m=>0x8000|(kind(m.kind)<<6)|m.at;
const sorted=s=>legalMoves(s).sort((a,b)=>code(a)-code(b));
const cost={K:0,Q:9,R:5,B:3,N:3,P:1};
let count=0,replies=0,answers=0,can=0,num=0;
function score(s){
  if(s.result)return s.result.winner==='W'?100:s.result.winner==='B'?-100:0;
  return s.board.reduce((z,a)=>a?z+(a.color==='W'?1:-1)*cost[a.kind]:z,0);
}

function fourth(s){
  let best=null;
  for(const m of sorted(s)){
    ++count;
    const t=applyMove(s,m);
    if(t.stage!=='change')continue;
    const a=declareChange(t,'chess');
    can++;
    if(!inCheck(a))continue;
    ++num;
    const possible=legalMoves(a);
    let point=101,safe=0;
    for(const b of possible){
      replies++;
      const u=applyMove(a,b);
      assert.notEqual(u.stage,'change');
      let top=-101;
      if(u.result)top=score(u);
      else for(const w of legalMoves(u)){
        ++answers;
        const v=applyMove(u,w);
        assert.notEqual(v.stage,'change');
        top=Math.max(top,score(v));
      }
      assert.ok(top>=-100);
      if(top<100)++safe;
      point=Math.min(point,top);
    }
    const rank=point*1024-possible.length;
    if(!best||best.rank<rank)best={move:m,rank,point,replies:possible.length,safe};
  }
  return best;
}

const s=newGame('reversi',STUDY3_ID);
const lines=new Map(table.map(r=>[r.moves.slice(0,3).join('/'),r]));
assert.equal(lines.size,table.length);
const proof=[];
let nSecond=0,nThird=0;
for(const first of sorted(s)){
  const a=applyMove(s,first);
  assert.equal(a.stage,'move');
  let best=null;
  for(const second of sorted(a)){
    const b=playTurn(a,second);
    const rows=[];
    let min=Infinity;
    for(const third of sorted(b)){
      const c=applyMove(b,third);
      assert.equal(c.stage,'move');
      const v=fourth(c);
      if(!v)continue;
      nThird++;
      rows.push({third,v});
      min=Math.min(v.rank,min);
    }
    if(rows.length!==legalMoves(b).length)continue;
    nSecond++;
    if(!best||min>best.min)best={min,second,rows};
  }
  assert.ok(best);
  let point=101;
  for(const {third,v} of best.rows){
    const path=[first,best.second,third].map(name);
    const key=path.join('/');
    const r=lines.get(key);
    assert.ok(r,key);
    lines.delete(key);
    assert.deepEqual(r.moves,[...path,name(v.move)]);
    assert.deepEqual([r.replies,r.point,r.safe,r.otherReplies],[v.replies,v.point,v.safe,best.rows.length]);
    assert.deepEqual(r.branches.A,[code(v.move),0xc002]);
    const prefix=[code(first),code(best.second)];
    if(applyMove(a,best.second).stage==='change')prefix.push(0xc001);
    assert.deepEqual(r.prefix,[...prefix,code(third)]);
    point=Math.min(point,v.point);
  }
  proof.push({black:name(first),white:name(best.second),responses:best.rows.length,point});
  console.log(name(first),name(best.second),best.rows.length,point);
}
assert.equal(lines.size,0);
assert.deepEqual([proof.length,nSecond,nThird,num],metrics.k3a1.check);
assert.equal(can,metrics.k3a1.can[3]);
const out={source:createHash('sha256').update(raw).digest('hex'),proof,count,can,num,replies,answers,nSecond,nThird};
const file=new URL('checkline-verified.json',base);
if(existsSync(file))assert.deepEqual(out,JSON.parse(readFileSync(file,'utf8')));
else if(process.argv.includes('--save'))writeFileSync(file,JSON.stringify(out,null,2)+'\n');
console.log('verified',count,can,num,replies,answers);
