import { BETA1_ID, newGame } from '@three-rules/engine';
import bank from '../../../../ai/reports/frontier-next/blind-pure-wave.json';
import results from '../../../../ai/reports/frontier-next/blind-results.json';
import { color, type Puzzle } from './double';
import { perform } from './read';

export const cases=bank.puzzles as unknown as Puzzle[];
export const levels=['8','64','256'] as const;
export type Level=typeof levels[number];
export const models=['a50','b40'] as const;
export type Model=typeof models[number];

export function sameCases(histories:string[]) {
  return histories.length===cases.length && histories.every((h,i)=>h===cases[i]!.history);
}
if (!sameCases(results.histories)) throw Error('Wrong question order');

export function before(q:Puzzle) {
  const base=newGame(q.start===1?'go':'reversi',BETA1_ID);
  const s=q.prefix.slice(0,-1).reduce(perform,base);
  if (s.mode!=='reversi' || s.turn!==color(q.actor) || s.stage!=='move' || s.log.length!==q.ply-1)
    throw Error('Wrong decision point');
  return s;
}

export const declareChoice=(model:Model,level:Level,i:number)=>results.models[model][level].choices[i]!;

export type Picks=Partial<Record<number,number>>;
export type Guess=(model:Model,level:Level,i:number)=>number;
export type Hit=(i:number,value:number)=>boolean;

/** 自分で決めた問題だけを分母に入れる。途中で飛ばしてもAIの答えを先に見せない。 */
export function scores(picks:Picks,hit:Hit,guess:Guess,level:Level) {
  const played=cases.map((_,i)=>i).filter(i=>picks[i]!==undefined);
  const total=(fn:(i:number)=>number)=>played.filter(i=>hit(i,fn(i))).length;
  return {
    answered:played.length, me:total(i=>picks[i]!),
    a50:total(i=>guess('a50', level,i)), b40:total(i=>guess('b40', level,i)),
  };
}
