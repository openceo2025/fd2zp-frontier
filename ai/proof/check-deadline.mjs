// 期限後の勝ち筋を、実際のWeb版の実装で初手から検算する。DLLや探索用AIは読み込まない。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { existsSync,readFileSync,writeFileSync } from 'node:fs';

registerHooks({ resolve(id, context, next) {
  if (id.startsWith('./') && !id.endsWith('.ts')) id += '.ts';
  return next(id,context);
} });
const { applyMove, legalMoves, playTurn, mustChange, phasePly, allowedKinds, gameForReplay, declareChange, declineChange,
  reversiFlips, squareName } = await import('../../packages/engine/src/index.ts');

const report = new URL('../reports/frontier-next/deadline-win.json', import.meta.url);
const from = process.argv[2] && process.argv[2] !== '--save' ? JSON.parse(readFileSync(process.argv[2],'utf8')) : null;
const {scene,start,before,moves} = from ? from.candidates.find(q=>q.scene===251) : JSON.parse(readFileSync(report,'utf8'));
assert.equal(start,'chess');
const token = m => m.type==='pass' ? 0xc000 : m.type==='place'
  ? 0x8000|('KQRBNP'.indexOf(m.kind)<<6)|m.at
  : m.from | m.to<<6 | (m.promotion ? 'KQRBNP'.indexOf(m.promotion)<<12 : 0);
const text = m => m.type==='pass' ? 'pass' : m.type==='place' ? squareName(m.at) : squareName(m.from)+squareName(m.to);
let s=gameForReplay(start);
for (const q of before) {
  if (q===0xc001) s=declineChange(s);
  else if (q>=0xc002) s=declareChange(s,['chess','go','reversi'][q-0xc002]);
  else {
    const m=legalMoves(s).find(m=>token(m)===q);
    assert.ok(m);
    s=applyMove(s,m);
  }
}
assert.equal(s.turn,'B');
assert.equal(s.stage,'move');
assert.equal(s.mode,'go');
assert.equal(phasePly(s),34);
assert.equal(s.log.length,55);
assert.ok(mustChange(s));
assert.deepEqual(allowedKinds(s),['P']);

// この終盤にはチェスへの再入がなく、双方ともポーンだけを置ける。色と手番で残りが全て決まる。
// TS実装のルールで全合法手を終局まで探索。C++の石差計算と別に、分岐刈りなしで確かめる。
const memo = new Map();
function solve(game) {
  assert.equal(game.mode,'reversi');
  assert.equal(game.modes.length,3);
  const key=game.turn+game.board.map(p=>p?.color??'.').join('');
  if (game.result) {
    assert.equal(game.result.reason,'reversiCount');
    const {B,W}=game.result.score;
    return { margin:B-W, line:[] };
  }
  if (memo.has(key)) return memo.get(key);
  assert.deepEqual(allowedKinds(game),['P']);
  const turns = legalMoves(game);
  assert.ok(turns.length>0);
  let best=null;
  for (const m of turns) {
    const t=solve(playTurn(game,m));
    if (!best || (game.turn==='B' ? t.margin>best.margin : t.margin<best.margin))
      best={margin:t.margin,line:[text(m),...t.line]};
  }
  memo.set(key,best);
  return best;
}

const choices=[];
for (const move of legalMoves(s)) {
  const next=applyMove(s,move);
  const count=c=>next.board.filter((_,i)=>reversiFlips(next.board,i,c).length>0).length;
  const row={play:text(move),W:count('W'),B:count('B'),forced:next.stage==='change'};
  assert.equal(row.forced,Math.min(row.W,row.B)>=5);
  if (row.forced) {
    assert.ok(mustChange(next));
    const into=declareChange(next,'reversi');
    assert.equal(into.turn,'W');
    const result=solve(into);
    assert.ok(result.margin<0);
    Object.assign(row,result);
  } else {
    assert.equal(next.turn,'W');
    assert.equal(next.mode,'go');
    row.replies=legalMoves(next).map(text);
    if (token(move)===moves[0]) {
      assert.deepEqual(row.replies,['pass']);
      const after=playTurn(next,{type:'pass'});
      assert.equal(after.turn,'B');
      assert.ok(mustChange(after));
      const last=legalMoves(after).find(m=>token(m)===moves[1]);
      assert.equal(last.type,'pass');
      assert.equal(moves.length,2);
      const end=playTurn(after,last);
      assert.equal(end.result.reason,'goScore');
      assert.equal(end.result.winner,'B');
      row.score=end.result.score;
    } else assert.ok(row.replies.some(k=>k!=='pass'));
  }
  choices.push(row);
}
assert.equal(choices.filter(q=>q.forced).length,5);
assert.equal(choices.filter(q=>q.score).length,1);
const verified={scene,start,before,moves,choices,distinctReversi:memo.size};
console.log(choices.map(v=>[v.play,v.W,v.B,v.margin ?? (v.score ?? v.replies)]),memo.size,'nonterminal Reversi states');
if (existsSync(report)) assert.deepEqual(verified,JSON.parse(readFileSync(report,'utf8')));
else if (from && process.argv.includes('--save')) writeFileSync(report,JSON.stringify(verified,null,2)+'\n');
else throw Error('Missing report');
