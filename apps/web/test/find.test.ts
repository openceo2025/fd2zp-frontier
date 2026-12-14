import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { squareName } from '@three-rules/engine';
import { choice, firstIndex, puzzles as prior } from '../src/study/double';
import { before, cases, declareChoice, levels, models, sameCases, scores } from '../src/study/versus';
import { describe, pool, hit, match, selection, solution } from '../src/study/find';
import data from '../../../ai/reports/frontier-next/playfind.json';
import results from '../../../ai/reports/frontier-next/blind-results.json';
import { check, turns, couldWinWithoutChanging } from './proof';


import { perform } from '../src/study/read';

test('先に固定した20問。既出と重ならず、温存には宣言の権利が必要。双方の応手に抜けがない',()=>{
  expect(cases).toHaveLength(20);
  expect(firstIndex('20',cases.length)).toBe(19);
  const questions=new Set([...prior,...cases].map(q=>{
    const {position}=choice(q);
    return JSON.stringify([position.turn,position.board.map(d=>d?[d.color,d.kind]:null)]);
  }));
  expect(questions.size).toBe(35);
  expect(sameCases(results.histories.slice(1))).toBe(false);
  let count=0;
  for(const [i,q] of cases.entries()) {
    const {position,paths,winners,answer}=choice(q);
    expect(answer).not.toBe(2);
    for (const k of [0,1] as const) count+=check(paths[k],winners[k]!);
    if(answer===1) {
      const block=q.routes[1].refute!;
      const t=Array.from(turns(paths[1].state)).find(m=>m.tokens.join(',')===block.join(','));
      expect(couldWinWithoutChanging(t!.state,position.turn,3)).toBe(false);
    }
    const same=match(i,q.prefix.at(-1)!,answer===0);
    expect(same).toBeDefined();
    expect(hit(i,same!)).toBe(true);
    for(const level of levels) for(const name of models)
      expect(declareChoice(name,level,i)).toBe(answer);
  }
  expect(count).toBe(142);
},30000);

test('着手から選ぶ全669通り。全応手・全勝ち筋の終局とAIの指し手を検算する',()=>{
  let n=0, win=0, lose=0, unknown=0, end=0;
  for(const [i,q] of cases.entries()) {
    const s=before(q);
    const legal=Array.from(turns(s),v=>v.tokens.join()).sort();
    expect(pool(i).all.map(b=>b.tokens.join()).sort()).toEqual(legal);
    expect(data.options[i]).toHaveLength(legal.length);
    for(const [move,fire,z] of data.options[i]!) {
      const k=match(i,move!,fire===1)!;
      const b=pool(i).all[k]!;
      expect(hit(i,k)).toBe(z!>0);
      const m=describe(i,k);
      expect(m.notation).toBe(m.kind+squareName(move!&63));
      const root=solution(s,i,k);
      expect(root.state.log.length).toBe(q.ply);
      if ('winner' in b) {
        expect(z).not.toBe(0);
        const target=b.winner?'B':'W';
        expect(target===s.turn).toBe(z!>0);
        if(target===s.turn)win++; else lose++;
        end+=check(root,target);
      } else {
        expect(z).toBe(0);
        expect(root.count).toBe(0);
        expect(root.moves.length).toBe(root.state.result ? 0:1);
        unknown++;
      }
      n++;
    }
    for (const name of models) for(const level of levels) {
      const record=data.models[name][level];
      expect(hit(i,selection(name,level,i))).toBe(record.codes[i]!>0);
    }
  }
  expect([n,win,lose,unknown,end]).toEqual([669,99,161,409,690]);
},45000);

test('参加した問題のみを採点。AIの3通りの読みも同じ出題数',()=>{
  const chosen=new Set([2,8,14,17]);
  const picks=Object.fromEntries(Array.from(chosen,i=>[i,pool(i).answers[0]!]));
  for(const level of levels) {
    const counts=scores(picks,hit,selection,level);
    expect(counts.answered).toBe(4);
    expect(counts.me).toBe(4);
    for(const name of models)
      expect(counts[name]).toBe(data.models[name][level].codes.filter((x,i)=>x>0&&chosen.has(i)).length);
  }
  expect(scores({},hit,selection,'64')).toEqual({me:0,a50:0,b40:0,answered:0});
});

// 端末にはこの証明書を配布しない。3手目の全合法手への受けを読み、5手目に即勝ちがないか再探索する。
test('5手で勝てない409通り。指定の応手と第3手への受け11,375通り',()=>{
  type Guard=[number[],[number[],number[]][]];
  const guards=JSON.parse(readFileSync(new URL('../../../ai/reports/frontier-next/playfind-guards.json',import.meta.url),'utf8')) as Guard[][];
  let count=0,checked=0;
  for (const [i,q] of cases.entries()) {
    const s=before(q);
    const first=guards[i]!;
    const legal=pool(i).all.filter(b=>'guard' in b).map(b=>b.tokens.join()).sort();
    expect(first.map(([m])=>m.join()).sort()).toEqual(legal);
    for(const [tokens,replies] of first) {
      const k=pool(i).all.findIndex(b=>b.tokens.join()===tokens.join());
      const root=solution(s,i,k);
      const t=root.moves[0]?.to.state??root.state;
      const options=new Map(replies.map(([a,b])=>[a.join(),b]));
      expect(options.size).toBe(replies.length);
      for(const {tokens:attempt,state:u} of turns(t)) {
        const response=options.get(attempt.join());
        if(!response) throw Error('第3手に応答がありません');
        options.delete(attempt.join());
        const v=response.length ? response.reduce(perform,u):u;
        if(!response.length && !u.result || v.stage==='change') throw Error('受けが不完全です');
        if(v.result?.winner===s.turn) throw Error('勝ちを見落としています');
        if(!v.result) for(const final of turns(v)) {
          if(final.state.result?.winner===s.turn) throw Error('最終手で勝てます');
        }
        checked++;
      }
      expect(options.size).toBe(0);
      count++;
    }
  }
  expect([count,checked]).toEqual([409,11375]);
},180000);
