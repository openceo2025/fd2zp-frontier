import { expect, test } from 'vitest';
import { BETA1_ID, legalMoves, parseSquare, playTurn, squareName } from '@three-rules/engine';
import { followsLine, openingLine, records } from '../src/study/initial';

test('A50の全応手を含むβ1の一局。反転が同じg6でも、白の王と応手は違う',()=>{
  const {frames,pawn,replyCount}=openingLine();
  if (!pawn) throw new Error('Missing g6 variation');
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

test('A50への実戦譜。白の全応手とその後の黒の全即詰みをWebの合法手から独立に照合する',()=>{
  const text=(s:ReturnType<typeof openingLine>['frames'][number])=>s.log.at(-1)!.text;
  expect(records.length).toBeGreaterThanOrEqual(7);
  for (const [i] of records.entries()) {
    const {frames,pivot,end,tree}=openingLine(i);
    const at=frames[pivot]!;
    expect(at.mode).toBe('chess');
    expect(at.turn).toBe('W');
    expect(frames).toHaveLength(end+1);
    expect(tree[0]!.after).toEqual(frames[pivot+1]);
    expect(tree[0]!.mates[0]).toEqual(frames[end]);
    expect(tree.map(r=>text(r.after)).sort()).toEqual(legalMoves(at).map(m=>text(playTurn(at,m))).sort());
    for (const {after,mates} of tree) {
      const wins=legalMoves(after).map(m=>playTurn(after,m))
        .filter(g=>g.result?.winner==='B' && g.result.reason==='checkmate');
      expect(mates.length).toBeGreaterThan(0);
      expect(mates.map(text).sort()).toEqual(wins.map(text).sort());
      for(const s of mates) expect(s.result).toMatchObject({winner:'B',reason:'checkmate'});
    }
  }
  const last=openingLine(6);
  expect(last.tree).toHaveLength(42);
  expect(last.tree.filter(r=>r.mates.length===1)).toHaveLength(3);
  expect(last.tree.filter(r=>r.mates.some(m=>text(m)==='Ne3-g4'))).toHaveLength(40);
  expect(last.tree.filter(r=>!r.mates.some(m=>text(m)==='Ne3-g4')).map(r=>text(r.after)).sort())
    .toEqual(['Qg6-h5','Qh7-h5']);
  const firstNine=records.slice(0,9).flatMap((_,i)=>openingLine(i).tree);
  expect(firstNine).toHaveLength(51);
  expect(firstNine.flatMap(r=>r.mates)).toHaveLength(200);
  const all=records.flatMap((_,i)=>openingLine(i).tree);
  expect(all).toHaveLength(54);
  expect(all.flatMap(r=>r.mates)).toHaveLength(209);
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
