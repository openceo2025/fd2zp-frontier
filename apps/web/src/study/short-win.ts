import type { GameState } from '@three-rules/engine';
import { deepen, doneReading, initialReading, type Reading } from '@three-rules/engine/reading';

export { deepen, doneReading, initialReading, type Reading, type Reply } from '@three-rules/engine/reading';

export const decisions = ['change','keep'] as const;
export type Decision = typeof decisions[number];
export type Comparison = Record<Decision, Reading>;

/** 両方を一段ずつ読む。片側に時間がかかっても、もう一方の結果は表示できる。 */
export function compareWins(positions: Record<Decision, GameState>, send: (r: Comparison) => void,
  cap = 60000, timePerSide = 2400) {
  const time = { change:0, keep:0 };
  const pair: Comparison = { change:initialReading(), keep:initialReading() };
  for (let i=0; i<5; i++) {
    for (const key of decisions) {
      if (doneReading(pair[key])) continue;
      const start = performance.now();
      pair[key] = deepen(positions[key], pair[key], cap, () => time[key]+performance.now()-start > timePerSide);
      time[key] += performance.now()-start;
      send({...pair});
    }
  }
  return pair;
}
