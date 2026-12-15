import { test, expect } from 'vitest';
import { BETA1_ID, newGame, playTurn, type Color, type GameState } from '@three-rules/engine';
import {
  compareWins, deepen, doneReading, initialReading, type Reply, type Reading,
} from '../src/study/short-win';
import { start } from '../src/study/hold';
import { choice, puzzles } from '../src/study/double';
import { cases } from '../src/study/versus';
import { turns, token } from './proof';

function verify(s: GameState, by: Color, moves: Reply[], depth: number): number {
  if (s.result) {
    expect(moves).toHaveLength(0);
    expect(s.result.winner).toBe(by);
    return 0;
  }
  expect(depth).toBeGreaterThan(0);
  if (s.turn !== by) {
    const actions = Array.from(turns(s), t => t.tokens[0] + '/' + t.state.log.at(-1)!.change?.to);
    expect(moves.map(r => token(r.move)+'/'+r.change).sort()).toEqual(actions.sort());
  } else expect(moves).toHaveLength(1);
  return 1+Math.max(...moves.map(r=>verify(playTurn(s,r.move,r.change),by,r.next,depth-1)));
}

test('65手目で切ると白に1手、温存すると黒に4手。2種類の受けにも応じる', () => {
  const { fire,hold }=start();
  const updates: Reading[]=[];
  const r=compareWins({change:fire,keep:hold},a=>updates.push(a.keep),60000,Infinity);
  expect(r.change.win).toMatchObject({by:'W',plies:1});
  expect(r.keep.win).toMatchObject({by:'B',plies:4});
  expect(updates.map(v=>v.clear)).toEqual([0,1,2,3,3]);
  expect(verify(hold,'B',r.keep.win!.moves,4)).toBe(4);
  expect(verify(fire,'W',r.change.win!.moves,1)).toBe(1);
});

test('読めた深さの上限。探索の打切りと強制勝ちがないことは別', () => {
  const state=newGame('go',BETA1_ID);
  const one=deepen(state,initialReading(),100);
  expect(one).toEqual({clear:1,checked:0});
  const cut=deepen(state,one,10);
  expect(cut).toEqual({clear:1,checked:10,limited:true});
  expect(deepen(state,one,100,()=>true)).toEqual({clear:1,checked:0,limited:true});
  expect(doneReading(cut)).toBe(true);
  expect(()=>deepen(state,cut,100)).toThrow();
  const passed=playTurn(state,{type:'pass'});
  const v=deepen(passed,initialReading(),100);
  expect(v.win).toMatchObject({by:'W',plies:1,moves:[{move:{type:'pass'}}]});
  expect(verify(passed,'W',v.win!.moves,1)).toBe(1);
});

test('研究用C++が読み切った35問70局面を手順の指定なしで解く', () => {
  const all=[...puzzles,...cases];
  expect(all).toHaveLength(35);
  for (const sample of all) {
    const {paths,winners}=choice(sample);
    for (const j of [0,1] as const) {
      const s=paths[j].state;
      let a=initialReading();
      while (!doneReading(a)) a=deepen(s,a,60000);
      expect(a.win?.by).toBe(winners[j]);
      expect(verify(s,a.win!.by,a.win!.moves,4)).toBe(a.win!.plies);
    }
  }
},30000);
