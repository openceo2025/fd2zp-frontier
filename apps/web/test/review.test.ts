import { expect, test } from 'vitest';
import { OFFICIAL_ID, legalMoves, newGame, parseSquare as at, playTurn, resign, type GameState } from '@three-rules/engine';
import { alternatives, compareLines, firstDifference, nearest, review } from '../src/study/review';

function match() {
  const initial = newGame('chess', OFFICIAL_ID);
  const first = playTurn(initial, { type: 'move', from:at('e2'), to:at('e4') });
  const second = playTurn(first, { type:'move', from:at('g7'), to:at('g6') }, 'go');
  const played = playTurn(second, { type:'pass' });
  const end = resign(played, played.turn);
  const turns = end.log.map(e => ({ move:e.move, change:e.change?.to }));
  return { initial, first, second, played, end, turns };
}
test('見送った手と実際に切った手を両方復元できる。対局中や違う版の棋譜は検討しない', () => {
  const { first, played, end, turns } = match();
  expect(review(played, 'B', turns)).toBeNull();
  expect(review({...end, edition:undefined}, 'B', turns)).toBeNull();
  expect(review(end,'B', [{move:{type:'pass'}}])).toBeNull();
  const data = review(end,'B',turns)!;
  expect(data.forks.map(f => [f.ply,f.actor,f.changed])).toEqual([[1,'W',false],[2,'B',true]]);
  expect(nearest(data)).toBe(1);
  expect(nearest(data,0)).toBe(0);
  const lines = alternatives(data.forks[0]!);
  expect(lines.keep[0]).toEqual(first);
  expect(lines.change[0]!.turn).toBe('B');
  expect(lines.change[0]!.mode).toBe('go');
  expect(data.actual.at(-1)).toEqual(played);
});
test('同じ盤の分岐を5手進め、一方が早く終局したらそこまで。元の棋譜に書き込まない', async () => {
  const { end, turns } = match();
  const data = review(end,'W',turns)!;
  const before = structuredClone(data);
  const lengths:number[][] = [];
  const think = async (s:GameState) => playTurn(s, s.mode==='go' ? {type:'pass'} : legalMoves(s)[0]!);
  const result = await compareLines(data.forks[0]!,new AbortController().signal,think,
    p => lengths.push([p.keep.length-1,p.change.length-1]));
  expect(lengths).toEqual([[1,1],[2,2],[3,2],[4,2],[5,2]]);
  expect(result.change[2]!.result?.reason).toBe('goScore');
  expect(data).toEqual(before);
});
test('局面を移ったら前の局面の応答は捨てる', async () => {
  const {end,turns}=match();
  const ctrl=new AbortController();
  let notify = 0;
  const task=compareLines(review(end,'W',turns)!.forks[0]!,ctrl.signal,
    async s => { ctrl.abort(); return s; }, () => notify++);
  await expect(task).rejects.toThrow();
  expect(notify).toBe(0);
});
test('AIの比較は宣言、駒種、同じ手順を区別する', () => {
  const {first,second,played}=match();
  const keep=playTurn(first,{type:'move',from:at('g7'),to:at('g6')});
  expect(firstDifference([first,second],[first,keep])).toBe(1);
  const pawn=playTurn(played,{type:'place',at:at('e3'),kind:'P'});
  const twin=structuredClone(pawn);
  expect(firstDifference([second,played,pawn],[second,played,twin])).toBeNull();
  const other=playTurn(played,{type:'place',at:at('d4'),kind:'P'});
  expect(firstDifference([second,played,pawn],[second,played,other])).toBe(2);
  const empty=newGame('go',OFFICIAL_ID);
  const a=playTurn(empty,{type:'place',at:at('d4'),kind:'P'});
  const b=playTurn(empty,{type:'place',at:at('d4'),kind:'B'});
  expect(firstDifference([empty,a],[empty,b])).toBe(1);
});
