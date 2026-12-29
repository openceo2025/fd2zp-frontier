import {
  applyMove, declareChange, legalMoves, mustChange, gameForReplay, parseSquare, phasePly, placementTargets,
  playTurn, reversiFlips, type GameState, type Move,
} from '@three-rules/engine';
import verified from '../../../../ai/reports/frontier-next/deadline-win.json';
import { perform } from './read';

const pass = { type:'pass' } as const;
const put = (name: string): Move => name==='pass' ? pass : { type:'place', at:parseSquare(name), kind:'P' };
export const deadlineStart = () => {
  const s = verified.before.reduce(perform, gameForReplay('chess', undefined));
  if (s.turn!=='B' || !mustChange(s) || phasePly(s)!==34 || s.mode!=='go') throw Error('Deadline record');
  return s;
};

export function tryDeadline(start: GameState, name: string) {
  const row = verified.choices.find(v=>v.play===name);
  if (!row) return null;
  const next = applyMove(start,put(name));
  const count = (c: 'B'|'W') => next.board.filter((_,i)=>reversiFlips(next.board,i,c).length>0).length;
  if (row.B!==count('B') || row.W!==count('W') || row.forced!==(next.stage==='change'))
    throw Error('Deadline counts');
  if (row.forced) {
    if (!mustChange(next) || !row.line || row.margin===undefined || row.margin>=0) throw Error('Deadline entry');
    const frames = [declareChange(next,'reversi')];
    for (const m of row.line) frames.push(playTurn(frames.at(-1)!,put(m)));
    const score = frames.at(-1)!.result?.score;
    if (!score || score.B-score.W!==row.margin) throw Error('Deadline continuation');
    return { row, frames, canFinish:false, white:[] as number[] };
  }
  const white=placementTargets(next);
  if (white.length) return { row, frames:[next], canFinish:false, white };
  if (next.turn!=='W' || legalMoves(next).length!==1) throw Error('White has another move');
  const passed = playTurn(next,pass);
  const end = playTurn(passed,pass);
  if (end.result?.winner!=='B' || end.result.reason!=='goScore' ||
      end.result.score?.B!==row.score?.B || end.result.score?.W!==row.score?.W)
    throw Error('Deadline score');
  return { row, frames:[next,passed,end], canFinish:true, white };
}
