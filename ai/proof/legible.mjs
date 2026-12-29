// 試験対局の感想と照合する読み切りを、学習側から独立させて検算する。
// 標準入力は研究用対局の宣言より前の手順だけ。勝敗情報や感想は与えない。
import { setPriority, constants } from 'node:os';
import { createInterface } from 'node:readline';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({ resolve(s,ctx,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,ctx);
}});
const { gameForReplay, declareChange, declineChange, mustChange, playTurn, legalMoves, applyMove, nextMode }=await import('@three-rules/engine');
const { token }=await import('../../apps/web/src/study/study-move.ts');
const { deepen, initialReading, doneReading }=await import('@three-rules/engine/reading');
const { perform }=await import('../../apps/web/src/study/read.ts');
const { defenses }=await import('../../apps/server/src/beta-evidence.ts');
const modes=['chess','go','reversi'];

function verify(t,win,moves,d) {
  if (t.result) {
    assert.equal(t.result.winner,win);
    assert.equal(moves.length,0);
    return 0;
  }
  assert.ok(d>0 && moves.length);
  if (t.turn===win) assert.equal(moves.length,1);
  else {
    const actions=legalMoves(t).flatMap(m=>{
      const p=applyMove(t,m);
      const a=token(m)+'/';
      return p.stage==='change' ? [...(mustChange(p)?[]:[a]),a+nextMode(p)] : [a];
    });
    assert.deepEqual(moves.map(r=>token(r.move)+'/'+(r.change??'')).sort(),actions.sort());
  }
  return 1+Math.max(...moves.map(m=>verify(playTurn(t,m.move,m.change),win,m.next,d-1)));
}

function read(s,who) {
  let a=initialReading();
  while(!doneReading(a)) a=deepen(s,a,60000);
  if(a.win) assert.equal(verify(s,a.win.by,a.win.moves,5),a.win.plies);
  const answer=a.win ? a.win.plies*(a.win.by===who ? 1:-1) : 0;
  const available=defenses(s);
  if (answer>0 && answer<=3) assert.ok(['none','unresolved'].includes(available));
  if (a.clear>=3 || answer<0 || answer>3) assert.notEqual(available,'none');
  return [answer,a.clear,a.checked,['unresolved','none','one','multiple'].indexOf(available)-1];
}

for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const [id,edition,start,phase,ply,color,target,prefix]=JSON.parse(line);
  const s=prefix.reduce(perform,gameForReplay(modes[start],edition||undefined));
  assert.equal(s.log.length,ply);
  assert.equal(s.modes.length,phase);
  assert.equal(s.turn,color?'B':'W');
  assert.equal(s.stage,'change');
  assert.ok(!mustChange(s));
  const cut=declareChange(s,modes[target]),hold=declineChange(s);
  process.stdout.write(JSON.stringify([id,read(cut,s.turn),read(hold,s.turn)])+'\n');
}
