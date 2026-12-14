import { expect, test } from 'vitest';
import { parseSquare, squareName } from '@three-rules/engine';
import { notation, placements, switchAt } from '../src/study/mate';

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
