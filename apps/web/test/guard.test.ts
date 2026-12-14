import { expect, test } from 'vitest';
import { legalMoves, parseSquare, playTurn, squareName, type Move } from '@three-rules/engine';
import { openingLine, records } from '../src/study/initial';
import { examine, safeMoves, threats } from '../src/study/guard';

test('A50の一手前から調べる。置く場所だけでなく種類も違えば別の受けになる',()=>{
  const counts=[[18,10],[5,4],[7,3],[9,0],[7,6],[50,12],[9,4],[27,24],[39,26],[30,10],[15,2],[10,7]];
  expect(records.length).toBe(counts.length);
  for(const [i] of records.entries()) {
    const {frames,pivot}=openingLine(i);
    const q=frames[pivot-2]!;
    expect(q.turn).toBe('W');
    const options=legalMoves(q);
    const good=safeMoves(q);
    if (counts[i]) expect([options.length,good.length]).toEqual(counts[i]);
    expect(good).not.toContainEqual(frames[pivot-1]!.log.at(-1)!.move);
    expect(threats(frames[pivot-1]!).wins.some(w=>w.entry.log.at(-1)!.text===frames[pivot]!.log.at(-1)!.text))
      .toBe(true);
    for(const m of options) expect(playTurn(q,m).mode).toBe('reversi');
  }
},30000);

test('第7局の白。角とe2を先に占める受けのどちらにも違う勝負手がある',()=>{
  const q=openingLine(6).frames[29]!;
  const put=(s:string):Move=>({type:'place',kind:'P',at:parseSquare(s)});
  const a=examine(q,put('a1')), b=examine(q,put('e2'));
  expect(a.declarations).toBe(13);
  expect(a.wins).toHaveLength(1);
  expect(a.wins[0]!.entry.log.at(-1)!.text).toBe('P@e2');
  expect(a.wins[0]!.replies).toHaveLength(42);
  expect(b.wins.map(r=>r.entry.log.at(-1)!.text)).toEqual(['P@g4']);
  expect(safeMoves(q).map(m=>m.type==='place'?squareName(m.at):'').sort()).toEqual(['b1','d7','e7','g2']);
});
