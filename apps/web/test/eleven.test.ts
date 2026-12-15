import { expect, it } from 'vitest';
import { inCheck, legalMoves } from '@three-rules/engine';
import { advance, answers, first, guesses, promotion, replies, start, take } from '../src/study/eleven';
import { notation, token } from '../src/study/study-move';
import verified from '../../../ai/reports/frontier-next/mate-checked.json';
import escapes from '../../../ai/reports/frontier-next/mate-defenses.json';
import other from '../../../ai/reports/frontier-next/mate-alternatives.json';

it('Qb7の後の白の13手とAIが実際に選んだ手を照合する',()=>{
  const p=start();
  const sort=(a:number,b:number)=>a-b;
  expect(p.turn).toBe('W');
  expect(p.log).toHaveLength(27);
  expect(legalMoves(p).map(token).sort(sort)).toEqual(answers.map(a=>a.token));
  expect(answers).toHaveLength(13);
  expect(answers.filter(a=>a.root===undefined).map(a=>a.token)).toEqual(escapes.checks.map(t=>t.token));
  expect(escapes.checks).toHaveLength(3);
  for (const a of answers){
    const ex=verified.report.find(v=>v.token===a.token);
    expect(ex?.upper).toBe(a.upper);
    const step=take(p,a);
    if (a.root===undefined) expect(step.node).toBe(-2);
    else {
      let s=step,n=0;
      while(!s.board.result&&n<11){
        if(s.board.turn==='W'){
          expect(replies(s).sort(sort)).toEqual(legalMoves(s.board).map(token).sort(sort));
        }
        s=first(s);n++;
      }
      expect(n).toBeLessThanOrEqual(a.upper!);
      expect(s.board.result?.winner).toBe('B');
      expect(s.node).toBe(-1);
    }
  }
  expect(Object.values(guesses.a50).every(t=>t===promotion.token)).toBe(true);
  for(const n of Object.values(guesses.b40))expect(answers.find(a=>a.token===n)?.upper).toBeDefined();
});

it('王手から王の一歩まで、11手以内の詰みを残す唯一の3手',()=>{
  const step=take(start(),promotion);
  const after=first(step);
  const later=first(after);
  const ready=first(later);
  expect(replies(step).map(notation)).toEqual(['b7–b5']);
  expect(legalMoves(after.board).map(token).map(notation)).toEqual(['a4–a3']);
  expect(replies(later).map(notation)).toEqual(['d5–c4']);
  for(const [s,d] of [[step,10],[later,8]] as const){
    const missed=legalMoves(s.board).map(token).filter(t=>!replies(s).includes(t));
    expect(new Set(missed)).toEqual(new Set(other.checks.filter(m=>m.depth===d).map(m=>m.token)));
    expect(()=>advance(s,missed[0]!)).toThrow();
  }
  expect(inCheck(ready.board,'W')).toBe(false);
  expect(replies(ready).length).toBe(14);
  for(const t of replies(ready)){
    const s=advance(ready,t);
    expect(s.board.turn).toBe('B');
    expect(replies(s).length).toBe(1);
  }
});

it('A50と同じ手順をたどったときだけ実戦の続きを選べる',async()=>{
  const { recorded }=await import('../src/study/eleven');
  const line=[take(start(),promotion)];
  for(let i=0;i<3;i++)line.push(first(line.at(-1)!));
  const p=line.at(-1)!;
  const a=recorded(line)!;
  expect(notation(a)).toBe('a3–a2');
  const b=replies(p).find(n=>a!==n)!;
  const other=advance(p,b);
  expect(recorded([...line,other,first(other)])).toBeUndefined();
  for(let i=0;i<8;i++){
    const s=line.at(-1)!;
    const action=recorded(line);
    expect(action!==undefined).toBe(s.board.turn==='W');
    line.push(action===undefined?first(s):advance(s,action));
  }
  expect(line.at(-1)?.board.result?.reason).toBe('checkmate');
});
