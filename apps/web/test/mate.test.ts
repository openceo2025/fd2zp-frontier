import { expect, test } from 'vitest';
import { chessMoves, parseSquare, playTurn, squareName } from '@three-rules/engine';
import { chess, notation, placements, position, switchAt } from '../src/study/mate';
import { startAt60 } from '../src/study/duel';

test('初手からβ1で再現しても全応手で勝ちが決まる', () => {
  const s = startAt60();
  expect(s.log.length).toBe(60);
  expect(s.log[19]!.change?.to).toBe('reversi');
  expect(s.turn).toBe('B');
  const key = (b:typeof s.board) => b.map(p => p && p.kind+p.color);
  expect(key(s.board)).toEqual(key(position.board));
  const next = playTurn(s, {type:'place', at:parseSquare('f2'),kind:'P'}, 'chess');
  expect(chessMoves(next).map(notation).sort()).toEqual(['e1–d1','e1–f1']);
  for (const m of chessMoves(next)) {
    const after=chess(next,m);
    const wins = chessMoves(after).map(move => chess(after,move)).filter(t => t.result?.winner==='B');
    expect(wins.length).toBe(m.to===parseSquare('d1') ? 2 : 1);
    for (const w of wins) expect(w.result?.reason).toBe('checkmate');
  }
});

test('黒ポーンを置く3手詰め。初手を全探索して各応手と詰む手を照合する', () => {
  const answers = Array.from(placements).map(switchAt).filter(x => x?.forced);
  expect(answers.map(x => squareName(x!.at))).toEqual(['f2']);
  const answer = answers[0]!;
  expect(answer.entry.kings).toEqual({ W: parseSquare('e1'), B: parseSquare('h8') });
  expect(answer.entry.retired).toEqual([parseSquare('g7')]);
  expect(answer.placed.log.at(-1)?.flipped.map(squareName).sort()).toEqual(['d4','e3']);
  expect(Object.fromEntries(answer.responses.map(r => [notation(r.move),r.mates.map(notation).sort()]))).toEqual({
    'e1–d1': ['f2–f1=Q','f2–f1=R'],
    'e1–f1': ['h1–g2'],
  });
  expect(switchAt(parseSquare('g2'))?.forced).not.toBe(true);
});
