import { expect, test } from 'vitest';
import { parseSquare, squareName } from '@three-rules/engine';
import { atProblem, chessOptions, examine, exercises, stepId, take, winning } from '../src/study/capture';

test('24題の全正解をWebで再生し、パスを含む全応手のあとに保証数だけ取れる',()=>{
  expect(exercises).toHaveLength(24);
  expect(new Set(exercises.map(v=>v.history)).size).toBe(24);
  for(const q of exercises) {
    const s=atProblem(q);
    const good=winning(s,q);
    expect(good.map(stepId).sort()).toEqual([...q.answers].sort());
    for(const m of good){
      const fork=examine(s,m)!;
      expect(fork.guaranteed).toBe(q.target);
      expect(fork.replies.some(r=>r.reply.type==='pass')).toBe(true);
      for(const r of fork.replies){
        const best=r.takes.find(t=>t.count===r.points)!;
        expect(take(r,best.move.at)!.count).toBeGreaterThanOrEqual(q.target);
      }
    }
  }
},30000);

test('第24問。チェスの取りや変更時に消える石を含めず、ナイトの元のマスに打って22個',()=>{
  const q=exercises[23]!;
  const s=atProblem(q);
  expect(s.edition).toBeUndefined();
  const moves=chessOptions(s);
  const first=winning(s,q);
  expect(first.map(m=>squareName(m.from)+squareName(m.to)).sort()).toEqual(['f5d4','g6e5']);
  const a=examine(s,first.find(m=>squareName(m.from)==='f5')!)!;
  expect(a.into.log.at(-1)!.change!.removed.length).toBe(3);
  expect(a.replies).toHaveLength(7);
  for(const r of a.replies) {
    expect(take(r,parseSquare('f5'))!.count).toBe(22);
    expect(take(r,parseSquare('d4'))).toBeNull();
  }
  const all=moves.filter(m=>examine(s,m)?.guaranteed===22);
  expect(all).toEqual(first);
},30000);
