import { expect, test } from 'vitest';
import { tree } from '../src/study/read';
import reference from '../src/study/reference.json';
import { BETA1_ID } from '@three-rules/engine';
import trialOne from '../src/study/frontier-b1.json';

test('切り札の研究は、同じ局面から切っても温存しても実際の終局まで再生できる', () => {
  const samples = reference.cases;
  expect(new Set(samples.map((x) => x.fromMode)).size).toBe(3);
  expect(new Set(samples.map((x) => x.changeWon)).size).toBe(2);
  for (const sample of samples) {
    const { position, change, keep } = tree(sample);
    expect(position.modes.length).toBeLessThan(3);
    expect(keep[0]!.board).toEqual(position.board);
    expect(change[0]!.log.length).toBe(keep[0]!.log.length);
    for (const frames of [change,keep]) {
      expect(frames.length).toBeGreaterThan(5);
      expect(frames.at(-1)!.result).toBeTruthy();
      for(const n of [0,2,3,5]) expect(frames[n]!.log.length).toBe(sample.ply+n);
    }
  }
});

test('β1の6組は変更前の同一局面から分かれ、両方の合法手を再現できる', () => {
  expect(trialOne.edition).toBe(BETA1_ID);
  expect(trialOne.cases).toHaveLength(6);
  expect(new Set(trialOne.cases.map(q=>q.fromMode+q.changeWon)).size).toBe(6);
  for(const sample of trialOne.cases) {
    const { position,change,keep,actor }=tree(sample,BETA1_ID);
    expect(change.at(-1)!.result?.winner===actor).toBe(sample.changeWon);
    expect(keep.at(-1)!.result?.winner===actor).toBe(!sample.changeWon);
    expect(keep[0]!.board).toEqual(position.board);
    for(const n of [0,2,3,5])for(const line of [keep,change]){
      expect(line[n]!.log.length).toBe(sample.ply+n);
      expect(line[n]!.edition).toBe(BETA1_ID);
    }
  }
});
