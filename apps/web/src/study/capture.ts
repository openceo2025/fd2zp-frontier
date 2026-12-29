import {
  applyMove, BETA1_ID, declareChange, legalMoves, MODES, gameForReplay,
  type GameState, type Move, type Square,
} from '@three-rules/engine';
import report from '../../../../ai/reports/frontier-next/verified-capture-pure.json';
import { perform } from './read';

export type ChessStep = Extract<Move,{ type:'move' }>;
export type Drop = Extract<Move,{ type:'place' }>;
export const exercises = report.examples;
export type CaptureProblem = typeof exercises[number];

export function atProblem(q:CaptureProblem) {
  if(q.edition!==null && q.edition!==BETA1_ID) throw Error('Unknown edition');
  const s=q.prefix.reduce(perform,gameForReplay(MODES[q.start]!,q.edition ?? undefined));
  if(s.mode!=='chess' || s.stage!=='move' || s.turn!==(q.side?'B':'W') || s.log.length+1!==q.ply)
    throw Error('Corrupt exercise');
  return s;
}

export function chessOptions(s:GameState) {
  return legalMoves(s).filter((m):m is ChessStep=>m.type==='move');
}

export function stepId(m:ChessStep) {
  return m.from+(m.to<<6)+(m.promotion?'KQRBNP'.indexOf(m.promotion)<<12:0);
}

export interface Reply {
  reply:Move;
  after:GameState;
  points:number;
  takes:{move:Drop; count:number}[];
}

export interface Fork {
  first:ChessStep;
  into:GameState;
  replies:Reply[];
  guaranteed:number;
}

/** 自分の次の1手で取る石だけを数える。チェスの駒取り、変更による同時取り除きは別。 */
export function examine(s:GameState,first:ChessStep):Fork|null {
  const after=applyMove(s,first);
  if(after.stage!=='change')return null;
  const into=declareChange(after,'go');
  const replies:Reply[]=legalMoves(into).map(reply=>{
    const t=applyMove(into,reply);
    // この24題は v1.3 の最終区間か、β1の2回目の解禁より前。相手はリバーシへ抜けられない。
    if(t.stage!=='move'||t.mode!=='go')throw Error('Unexpected reply');
    const takes=legalMoves(t).flatMap(move=>{
      if(move.type!=='place')return [];
      return [{move,count:applyMove(t,move).log.at(-1)!.captured.length}];
    });
    return {reply,after:t,takes,points:Math.max(0,...takes.map(v=>v.count))};
  });
  replies.sort((a,b)=>a.points-b.points ||
    b.after.log.at(-1)!.captured.length-a.after.log.at(-1)!.captured.length);
  return {first,into,replies,guaranteed:replies[0]!.points};
}

export function take(r:Reply,at:Square) {
  const v=r.takes.find(x=>x.move.at===at);
  if(!v)return null;
  return {count:v.count,after:applyMove(r.after,v.move)};
}

export function winning(s:GameState,q:CaptureProblem) {
  return chessOptions(s).filter(m=>q.answers.includes(stepId(m)));
}
