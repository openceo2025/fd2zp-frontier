import { it,expect } from 'vitest';
import { legalMoves, STUDY3, STUDY3_ID } from '@three-rules/engine';
import { tasks, token, position, nextDefense, play, preview, solution, tryMove, empty } from '../src/study/fork';
import results from '../../../ai/reports/frontier-next/fork-models.json';

it('両にらみ8問で、全ての着手と応手の例を対戦用の判定で最後まで再生できる',()=>{
  let attacks=0, alternatives=0, won=0, ends=0, replies=0;
  expect(tasks).toHaveLength(8);
  for(const q of tasks) {
    const s=position(q);
    expect(s.edition).toBe(STUDY3_ID);
    const check=play(q,s,empty);
    expect(check.step).toBe('start');
    expect(legalMoves(s).map(token).sort()).toEqual([q.first,...q.guards.map(g=>g[0])].sort());
    for(const [bad] of q.guards) {
      const st=play(q,s,{...empty,first:bad});
      expect(st.step).toBe('wrongFirst');
      expect(st.frames).toHaveLength(3);
      attacks++;
    }
    expect(legalMoves(tryMove(s,q.first)).map(token).sort()).toEqual(q.replies.map(b=>b.second).sort());
    expect(q.replies.some(t=>t.cut&&!t.hold)).toBe(true);
    expect(q.replies.some(t=>t.hold&&!t.cut)).toBe(true);
    for(const [defense,b] of q.replies.entries()){
      const flow={...empty,first:q.first,defense};
      const st=play(q,s,flow);
      expect(st.step).toBe('choose');
      replies++;
      const next=q.replies[nextDefense(q,defense,[defense])]!;
      if(b.cut!==b.hold)expect(next.cut!==next.hold&&b.cut!==next.cut).toBe(true);
      expect(play(q,s,solution(q,defense)).step).toBe('won');
      const valid=legalMoves(st.now).flatMap(m=>{
        const a=preview(st.now,m);
        return a.fire?[token(m)*2,token(m)*2+1]:[token(m)*2];
      });
      expect(b.options.map(o=>2*o.move+Number(o.change)).sort()).toEqual(valid.sort());
      for(const third of b.options) {
        ++alternatives;
        const v=play(q,s,{...flow,third});
        if(!third.proof) {
          expect(v.step).toBe('wrongThird');
          continue;
        }
        ++won;
        expect(legalMoves(v.frames[3]!).map(token).sort()).toEqual(third.proof.map(([x])=>x).sort());
        for(let h=0;h<Math.max(1,third.proof.length);++h) {
          const test=play(q,s,solution(q,defense,third,h));
          expect(test.step).toBe('won');
          expect(test.now.result?.winner).toBe(q.owner);
          expect(test.now.mode).toBe(third.change?'chess':'reversi');
          expect(test.frames.length).toBeLessThanOrEqual(6);
          ends++;
        }
      }
    }
  }
  expect([attacks,replies,alternatives,won,ends]).toEqual([141,82,1617,269,347]);
},25000);

it('3手目が合っていても5手目で勝たなければ未達。最後の手は一例以外でも判定する',()=>{
  const q=tasks[0]!, root=position(q);
  const n=q.replies.findIndex(r=>r.cut&&!r.hold);
  const run=solution(q,n);
  const t=play(q,root,{...run,last:undefined});
  expect(t.step).toBe('finish');
  const choices=legalMoves(t.now).map(m=>play(q,root,{...run,last:token(m)}).step);
  expect(choices).toContain('won');
  expect(choices).toContain('wrongLast');
});

it('配布AIが選んだ手を、独立に確定した出題図と正解の組に照合する',()=>{
  expect(results.trial).toEqual(STUDY3);
  for(const model of Object.values(results.models))for(const guesses of Object.values(model.answers)){
    for(const [i,r] of guesses.entries()){
      const q=tasks[i]!;
      expect(r.hit).toBe(r.first[0]===q.first);
      expect(r.responses.length).toBe(q.replies.length);
      for(const [k,g] of r.responses.entries()) {
        const a=q.replies[k]!.options.find(o=>o.move===g.answer[0]&&o.change===(g.answer[1]===0));
        expect(a).toBeDefined();
        expect(g.won).toBe(!!a?.proof);
      }
    }
  }
});
