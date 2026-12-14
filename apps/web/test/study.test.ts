import { expect, test } from 'vitest';
import { tree } from '../src/study/read';
import reference from '../src/study/reference.json';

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
