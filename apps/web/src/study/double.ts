import { BETA1_ID, newGame, type Color, type GameState } from '@three-rules/engine';
import data from '../../../../ai/reports/frontier-next/double-15-pure-wave.json';
import { perform } from './read';

export type Pick = 0 | 1 | 2;
export type Route = 0 | 1;
export interface Solution {
  winner: number;
  paths: number[][];
  /** 相手がこの手で応じると、今後自分から切らない限り5手以内の勝ちは強制できない。 */
  refute?: number[];
}
export interface Puzzle {
  history: string;
  variant: Pick;
  actor: number;
  start: 1 | 2;
  historical: boolean;
  ply: number;
  prefix: number[];
  routes: [Solution, Solution];
}
export interface Step {
  state: GameState;
  moves: { tokens: number[]; to: Step }[];
  count: number;
}
export const puzzles = data.puzzles as unknown as Puzzle[];
export const color = (v:number):Color => v ? 'B':'W';
export const firstIndex = (q?:string|null, length=puzzles.length) => {
  const n=Number(q);
  return Number.isInteger(n) && n>0 && n<=length ? n-1:0;
};
const KEEP=0xc001, TO=0xc002;

// 勝つ方の指し手は一例。受ける方の合法手はその手の直後の宣言を含めてすべて収録する。
export function readProof(position:GameState, proof:Solution):Step {
  const root:Step={state:position,moves:[],count:0};
  for (const path of proof.paths) {
    let part=root;
    part.count++;
    for (let i=0;i<path.length;) {
      const token=path[i++]!;
      if (token>=KEEP) throw Error('Expected a board move');
      const tokens=[token];
      if (i<path.length && path[i]!>=KEEP) tokens.push(path[i++]!);
      let link=part.moves.find(m=>m.tokens[0]===token && m.tokens[1]===tokens[1]);
      if (!link) {
        const state=tokens.reduce(perform,part.state);
        if (state.stage==='change') throw Error('Incomplete turn');
        link={tokens,to:{state,moves:[],count:0}};
        part.moves.push(link);
      }
      part=link.to;
      part.count++;
    }
    if (part.count!==1 || part.state.result?.winner!==color(proof.winner) ||
      part.state.log.length-position.log.length>4) throw Error('Incorrect ending in double choice');
  }
  if (!root.count) throw Error('Empty proof');
  return root;
}

export function choice(q:Puzzle) {
  const position=q.prefix.reduce(perform,newGame(q.start===1?'go':'reversi', BETA1_ID));
  if (position.stage!=='change' || position.mode!=='reversi' || position.log.length!==q.ply ||
    position.turn!==color(q.actor)) throw Error('Expected a decision in Reversi');
  const paths=[readProof(perform(position,TO),q.routes[0]), readProof(perform(position,KEEP),q.routes[1])] as const;
  const winners=q.routes.map(s=>color(s.winner));
  const answer=winners[0]===position.turn ? (winners[1]===position.turn ? 2:0) : (winners[1]===position.turn ? 1:-1);
  if (q.variant!==answer) throw Error('Answer does not match both lines');
  return { position, paths, winners, answer:q.variant };
}

export function walk(root:Step, choices:number[]) {
  const steps=[root];
  for(const index of choices) steps.push(steps.at(-1)!.moves[index]!.to);
  return steps;
}
