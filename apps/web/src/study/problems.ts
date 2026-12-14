import {
  BETA1_ID, allowedKinds, applyMove, chessMoves, declareChange, newGame, placementTargets,
  type GameState, type Square,
} from '@three-rules/engine';
import report from '../../../../ai/reports/frontier-next/puzzles-frontier-b1.json';
import comparison from '../../../../ai/reports/frontier-next/a50-frontier-b1.json';
import { perform } from './read';
import { chess } from './mate';

export interface Puzzle {
  history: string;
  ply: number;
  side: number;
  prefix: number[];
  first: number[];
  minReplies: number;
  attempts: { move: number; to: number | null; choice: string; complete?: boolean }[];
  large: Puzzle['attempts'];
}

export const depths = report.depths;
if (comparison.trees !== report.trees || comparison.depths.join(',') !== depths.join(','))
  throw Error('Unmatched exercises');
const attemptsByHistory=new Map(comparison.cases.map(c=>[c.history,c.attempts]));
// 読む必要のある応手の少ない順。同じ番号を配信後も使えるよう同数時の順を固定。
export const problems = report.cases.map(({history,ply,side,prefix,answers,attempts}):Puzzle => ({
  history,ply,side,prefix,attempts,large:attemptsByHistory.get(history)!,first:Object.keys(answers).map(Number),
  minReplies:Math.min(...Object.values(answers).map(r=>Object.keys(r!).length)),
})).sort((a,b) =>
  a.minReplies - b.minReplies || a.first.length - b.first.length ||
  a.ply - b.ply || (a.history < b.history ? -1 : a.history > b.history ? 1 : 0));

export const missed = problems.flatMap((q,i) =>
  q.attempts.at(-1)!.choice !== 'found' && q.large.at(-1)!.choice !== 'found' ? [i] : []);

export function problemIndex(raw: string|null) {
  const i=Number(raw);
  return Number.isInteger(i) && i >= 1 && i <= problems.length ? i-1 : 0;
}

export function startPosition(q: Puzzle) {
  const s=q.prefix.reduce(perform, newGame('go',BETA1_ID));
  if (s.log.length+1 !== q.ply || s.mode !== 'reversi' || s.stage !== 'move' ||
      s.turn !== (q.side ? 'B' : 'W') || !allowedKinds(s).includes('P')) throw new Error('Invalid problem');
  return s;
}

/** 100局の初手は、全駒種を調べてもすべてポーン。実戦での駒種選択は通常どおり。 */
export function winningSquares(q: Puzzle) {
  return q.first.map(key => {
    if ((key >> 6) !== (0x8000 >> 6) + 5) throw Error('Unexpected winning piece');
    return key & 63;
  }).sort((a,b)=>a-b);
}

export function tryPlacement(s: GameState, at: Square) {
  if (!placementTargets(s).includes(at)) return null;
  const after=applyMove(s,{type:'place',at,kind:'P'});
  if (after.stage!=='change') return null;
  const state=declareChange(after,'chess');
  const replies=chessMoves(state).map(move => {
    const next=chess(state,move);
    const mates=next.result ? [] : chessMoves(next).filter(m => {
      const end=chess(next,m).result;
      return end?.reason==='checkmate' && end.winner===s.turn;
    });
    return {move,next,mates};
  });
  if (!replies.length) throw Error('Terminal chess entry');
  return { state,at,replies,refutation:replies.find(r=>r.mates.length===0) };
}
