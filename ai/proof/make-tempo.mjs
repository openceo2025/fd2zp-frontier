// 独立検算済みの手順から対局画面用の3本を作成する。勝つ側は必勝手、応手は合法手の一例。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setPriority, constants } from 'node:os';
import { discs } from './discs.mjs';

registerHooks({resolve(id,context,next){
  if(id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,context);
}});
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
const {newGame,applyMove,declareChange,declineChange,legalMoves,opposite}=
  await import('../../packages/engine/src/index.ts');
const source=readFileSync(new URL('../reports/frontier-next/tempo-frontier-b1.json',import.meta.url));
const {rows,edition,depths}=JSON.parse(source);
const digest=v=>createHash('sha256').update(v).digest('hex');
const KEEP=0xc001,TO=KEEP+1,INTO=TO+2;
const token=m=>m.type==='pass'?0xc000:m.type==='place'
  ? 0x8000|('KQRBNP'.indexOf(m.kind)<<6)|m.at
  : m.from | m.to<<6 | (m.promotion?'KQRBNP'.indexOf(m.promotion)<<12:0);
function next(s,m) {
  if (m===KEEP) return declineChange(s);
  if (m>=TO) return declareChange(s,['chess','go','reversi'][m-TO]);
  const a=legalMoves(s).find(v=>token(v)===m);
  assert.ok(a);
  return applyMove(s,a);
}
function strategy(start,goal,proof,free) {
  // 勝つ側の指し手だけを、いまの局面までの全履歴で引く。
  const book=new Map();
  let i=0;
  const visit=(s,path)=>{
    if (s.mode==='reversi'||s.result) return;
    let actions=s.stage==='change'?[KEEP,INTO]:legalMoves(s).map(token).sort((x,y)=>x-y);
    if (!free&&s.stage==='change') actions=[KEEP];
    else if (s.turn===goal) {
      const chosen=proof.steps[i++];
      assert.ok(actions.includes(chosen));
      book.set(path.join(),chosen);
      actions=[chosen];
    }
    for (const m of actions) visit(next(s,m),[...path,m]);
  };
  visit(start,[]);
  assert.equal(i,proof.steps.length);
  return book;
}
function final(s) {
  const out=[];
  while (!s.result) {
    assert.equal(s.mode,'reversi');
    let best=-66,b;
    for (const a of legalMoves(s)) {
      const t=applyMove(s,a);
      const v=t.result? t.result.score[s.turn]-t.result.score[opposite(s.turn)]:-discs(t);
      if (v>best) { best=v; b=a; }
    }
    assert.ok(b);
    out.push(token(b));
    s=applyMove(s,b);
  }
  return out;
}

function examples(row) {
  const s=row.prefix.reduce(next,newGame('chess',edition));
  assert.equal(s.stage,'change');
  assert.equal(s.turn,row.side);
  const holder=s.turn;
  const start=next(s,KEEP);
  const winner=score=>score===1?holder:score===-1?opposite(holder):null;
  const B=strategy(start,winner(row.B.score),row.B,true);
  const C=strategy(start,winner(row.C.score),row.C,false);
  const duel=row.B.score===1&&row.C.score===-1;
  function path(pick) {
    const line=[];
    let t=next(s,pick==='A'?INTO:KEEP);
    while (t.mode==='go'&&!t.result) {
      const book=duel ? t.turn===holder?B:C : pick==='B'?B:C;
      const choices=t.stage==='change'?[KEEP,INTO]:legalMoves(t).map(token).sort((a,b)=>a-b);
      let chosen=book.get(line.join());
      if (t.stage==='change'&&pick==='C') chosen=KEEP;
      if (chosen===undefined) {
        // 防ぐ側の合法手の一例。Cで分かれた後は相手の勝ち筋を再生する。
        const own=pick==='B'?row.B.score:row.C.score;
        assert.notEqual(t.turn,winner(own));
        chosen=choices[0];
      }
      line.push(chosen);
      t=next(t,chosen);
    }
    return [pick==='A'?INTO:KEEP,...line,...final(t)];
  }
  const tracks=['A','B','C'].map(path);
  const results=[row.A,row.B.score,row.C.score];
  const margins=tracks.map((line,i)=>{
    let t=s;
    for (const m of line) t=next(t,m);
    assert.equal(t.result.winner,winner(results[i]));
    assert.ok(t.result.score);
    return t.result.score[holder]-t.result.score[opposite(holder)];
  });
  let fork=0;
  if (duel) {
    let j=0;
    while(tracks[1][j]===tracks[2][j]&&j<tracks[1].length) j++;
    assert.equal(tracks[1][j],INTO);
    assert.equal(tracks[2][j],KEEP);
    fork=tracks[1].slice(0,j).filter(k=>k<KEEP).length;
  }
  return {id:row.id,prefix:row.prefix,actor:holder,ply:row.ply,tracks,results,margins,fork,
    estimates:row.played,proof:row.checkB};
}

// 1問目と最後は意図的にB40が宣言を見落とした図。選抜後のこの18問でAIの正答率を測らない。
const first=rows.find(r=>r.id===233),last=rows.find(r=>r.id===228);
const order=r=>digest(Uint16Array.from(r.prefix));
const taken=new Set([first.history,last.history]);
const board=r=>r.prefix.reduce(next,newGame('chess',edition)).board.map(x=>x?.color??'.').join('');
const seen=new Set([board(first),board(last)]);
const sample=(a,b,c,n)=>{
  const group=rows.filter(r=>r.A===a&&r.B.score===b&&r.C.score===c)
    .sort((x,y)=>order(x)<order(y)?-1:order(x)===order(y)?0:1);
  const items=[];
  for (const r of group) {
    if (seen.has(board(r))||taken.has(r.history)) continue;
    items.push(r);
    seen.add(board(r));
    taken.add(r.history);
    if (items.length===n) break;
  }
  assert.equal(items.length,n);
  return items;
};
const pool=[...sample(1,1,-1,6),...sample(-1,1,1,5),...sample(1,-1,-1,5)];
pool.sort((a,b)=>order(a)<order(b)?-1:1);
const book={source:digest(source),edition,depths,examples:[first,...pool,last].map(examples)};
console.table(book.examples.map(({id,actor,ply,results,margins,fork})=>({id,actor,ply,results:results.join(),margins:margins.join(),fork})));
const url=new URL('../../apps/web/src/study/tempo-frontier-b1.json',import.meta.url);
if (process.argv.includes('--refresh')) writeFileSync(url,JSON.stringify(book)+'\n');
else if (existsSync(url)) assert.deepEqual(book,JSON.parse(readFileSync(url)));
else if(process.argv.includes('--save')) writeFileSync(url,JSON.stringify(book)+'\n');
