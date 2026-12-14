import { expect, test } from 'vitest';
import { BETA1_ID, legalMoves, parseSquare, playTurn, squareName } from '@three-rules/engine';
import { followsLine, openingLine } from '../src/study/initial';

test('A50の全応手を含むβ1の一局。反転が同じg6でも、白の王と応手は違う',()=>{
  const {frames,pawn,replyCount}=openingLine();
  const at=(sq:string)=>parseSquare(sq);
  const from=frames[26]!,king=frames[27]!;
  expect(from.edition).toBe(BETA1_ID);
  expect(from.board.filter(s=>s?.color==='B')).toHaveLength(12);
  expect(from.board.filter(s=>s?.color==='W')).toHaveLength(18);
  expect(king.log[26]!.flipped).toEqual([at('f6')]);
  expect(pawn.log[26]!.flipped).toEqual(king.log[26]!.flipped);
  expect(king.board.map(p=>p?.color)).toEqual(pawn.board.map(p=>p?.color));
  expect(king.board[at('g6')]).toMatchObject({kind:'K',color:'B'});
  expect(king.board[at('e6')]).toMatchObject({kind:'P',color:'B'});
  expect(king.board[at('f8')]).toMatchObject({kind:'K',color:'W'});
  expect(pawn.board[at('c7')]).toMatchObject({kind:'K',color:'B'});
  expect(pawn.board[at('b5')]).toMatchObject({kind:'K',color:'W'});
  expect(replyCount).toBe(56);
  expect(legalMoves(king)).toEqual([{type:'move',from:at('d7'),to:at('e8')}]);
  expect(frames[29]!.result).toMatchObject({winner:'B',reason:'checkmate'});
  expect(followsLine(frames[29]!,frames)).toBe(true);
  expect(followsLine(pawn,frames)).toBe(false);
});

test('変えて詰む着手は42通りでただ1つ。初手の必勝とは区別する',()=>{
  const from=openingLine().frames[26]!;
  const moves=legalMoves(from);
  expect(moves).toHaveLength(42);
  const forcing=moves.filter(m=>{
    const a=playTurn(from,m,'chess');
    const replies=legalMoves(a);
    return replies.length && replies.every(r=>{
      const b=playTurn(a,r);
      return !b.result && legalMoves(b).some(q=>{
        const result=playTurn(b,q).result;
        return result?.winner==='B' && result.reason==='checkmate';
      });
    });
  });
  expect(forcing.map(m=>m.type==='place' ? m.kind+squareName(m.at) : '')).toEqual(['Kg6']);
});
