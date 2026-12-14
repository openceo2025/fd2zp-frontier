import { BETA1_ID, newGame, opposite, type GameState } from '@three-rules/engine';
import book from './tempo-frontier-b1.json';
import { perform } from './read';

export const tempoCases = book.examples;
export const visits = book.depths;
export type Timing = typeof tempoCases[number];
export type Answer = 0 | 1 | 2;

export function atNumber(raw?: string|null) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= tempoCases.length ? n-1 : 0;
}

/** 正解の2は「両方」。3本目の棋譜は権利を最後まで行使しないと決めた対照。 */
export function solution(q: Timing): Answer {
  if (q.results[0]===1) return q.results[1]===1 ? 2 : 0;
  if (q.results[1]!==1) throw Error('No winning action');
  return 1;
}

export function timingLines(q: Timing) {
  const position=q.prefix.reduce(perform,newGame('chess',BETA1_ID));
  if (position.stage!=='change' || position.turn!==q.actor || position.mode!=='go' ||
      position.log.length!==q.ply || position.modes.length!==2) throw Error('Invalid timing position');
  const lines=q.tracks.map((tokens,i)=>{
    const states:GameState[]=[];
    let s=position;
    for (const token of tokens) {
      s=perform(s,token);
      if (s.stage!=='change') states.push(s);
    }
    if (states.length!==s.log.length-q.ply+1 || states[0]?.mode!==(i===0?'reversi':'go') ||
        (i===2&&s.mode!=='go') || !s.result?.score) throw Error('Incomplete timing replay');
    const c=position.turn;
    const gap=s.result.score[c]-s.result.score[opposite(c)];
    if (gap!==q.margins[i] || Math.sign(gap)!==q.results[i]) throw Error('Proof replay mismatch');
    return states;
  });
  return { position, lines };
}
