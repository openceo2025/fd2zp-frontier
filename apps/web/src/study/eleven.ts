import type { GameState } from '@three-rules/engine';
import source from '../../../../ai/reports/frontier-next/mate.json';
import checked from '../../../../ai/reports/frontier-next/mate-checked.json';
import actual from '../../../../ai/reports/frontier-next/eleven-lines.json';
import { opening, fortress, replay } from './fortress';
import { perform } from './read';
import { token } from './study-move';

interface White {
  token: number;
  move: string;
  root?: number;
  upper?: number;
}

export interface Step {
  board: GameState;
  node: number;
}

export const guesses = checked.answers;
export const answers: White[] = source.choices;
export const promotion = answers.find(t=>t.move==='e7e8q')!;

/** ここまで同じ手順をたどったときに限り、実際に端末のA50が指した白の手を出す。 */
export function recorded(line:Step[]) {
  const record = actual.a50['64'];
  if (line.at(-1)?.board.turn!=='W'||line.length>=record.length) return;
  if (line.some((item,i)=>token(item.board.log.at(-1)!.move)!==record[i]))return;
  return record[line.length];
}

export function start() {
  const r = fortress.rows.find(t=>t.token===checked.qb7)!;
  return replay(opening().at(-1)!,r,2)[0]!;
}

export function take(s: GameState, row: White): Step {
  return { board:perform(s,row.token), node:row.root ?? -2 };
}

export function replies(step: Step) {
  return step.node<0 ? [] : source.tree[step.node]!.filter((_,i)=>i%2===0);
}

/** 詰ませる側の1手、受ける側の全ての合法手。負の値は終局(-1)か逃れ(-2)。 */
export function advance(step: Step, t: number): Step {
  const i = replies(step).indexOf(t);
  if (i<0) throw Error('Move not in proof');
  const node = source.tree[step.node]![2*i+1]!;
  const board = perform(step.board,t);
  if ((node===-1)!==!!board.result || (board.result&&board.result.winner!=='B')) throw Error('Invalid proof');
  return {board,node};
}

export function first(step: Step, n = 1): Step {
  for(let j=0;j<n;j++)step = advance(step,replies(step)[0]!);
  return step;
}
