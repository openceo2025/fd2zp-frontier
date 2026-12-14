import { expect, test } from 'vitest';
import { inCheck, legalMoves } from '@three-rules/engine';
import {advance, closed, code, completed, example, keys, pawn, puzzles, setup, type Progress} from '../src/study/five';
import comparison from '../../../ai/reports/frontier-next/proof-five-frontier-b1-ai.json';

test('5手詰め35題。全別解の2・4手目を完全に列挙し、連続王手を確認する',()=>{
  expect(puzzles).toHaveLength(35);
  let first=0;
  for (const q of puzzles) {
    const s=setup(q);
    expect(q.history).toHaveLength(64);
    for (const m of keys(q.answers)) {
      first++;
      expect(m).toBe(pawn(m&63));
      const a=advance(s,m);
      expect(a.mode).toBe('chess');
      expect(inCheck(a,a.turn)).toBe(true);
      const replies=q.answers[m]!;
      const answers=example(replies);
      expect(completed(replies,answers)).toBe(true);
      expect(completed(replies,{})).toBe(false);
      const defenses=legalMoves(a).map(x=>x.type==='move'?code(x):-1).sort((a,b)=>a-b);
      expect(defenses).toEqual(keys(replies));
      for (const r of keys(replies)) {
        const b=advance(a,r);
        for (const third of keys(replies[r]!)) {
          const c=advance(b,third);
          // 詰んだ時点では終局した手を指した側で手番を止める。
          expect(inCheck(c,a.turn)).toBe(true);
          const options=replies[r]![third]!;
          const p:Progress={[r]:{third,wins:{}}};
          if(c.result){
            expect(c.result.reason).toBe('checkmate');
            expect(c.result.winner).toBe(s.turn);
            expect(keys(options)).toHaveLength(0);
          }else{
            expect(legalMoves(c).map(x=>x.type==='move'?code(x):-1).sort((a,b)=>a-b)).toEqual(keys(options));
            expect(closed(replies,p,r)).toBe(false);
            for(const f of keys(options)){
              const d=advance(c,f);
              for(const w of options[f]!){
                expect(advance(d,w).result).toMatchObject({winner:s.turn,reason:'checkmate'});
                p[r]!.wins[f]=w;
              }
            }
          }
          expect(closed(replies,p,r)).toBe(true);
        }
      }
    }
  }
  expect(first).toBe(46);
});

test('13問目は両方のAIが6条件とも置く場所を当てても宣言を見送った',()=>{
  const q=puzzles[12]!;
  const entry=comparison.positions.find(p=>p.history===q.history)!;
  expect(new Set(comparison.positions.map(v=>v.history))).toEqual(new Set(puzzles.map(v=>v.history)));
  for (const model of ['A50','B40'] as const) {
    expect(entry[model]).toHaveLength(3);
    for (const a of entry[model]) {
      expect(q.answers[a.move]).toBeDefined();
      expect(a.to).toBe(null);
      expect(a.first).toBe(false);
    }
  }
});
