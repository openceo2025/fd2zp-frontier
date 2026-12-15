import {
  GUARD_STUDY_ID, newGame, declareChange, tryQuietChange, opposite, countOnBoard, type Color,
  type GameState, type Square, type Move,
} from '@three-rules/engine';
import raw from './choose-king.json';
import { perform } from './read';
import { token } from './study-move';

export interface KingBranch {
  k:Record<Color,Square>;
  check:boolean;
  lose:number[];
  wins:number[][];
}
export interface KingCase {
  index:number;
  prefix:number[];
  moves:number[];
  normal:KingBranch;
  second:KingBranch;
}

export const kingCases:KingCase[]=raw;
export type Plan=0|1;

export function readKings(row:KingCase){
  const before=[...row.prefix,...row.moves].reduce(perform,newGame('go',GUARD_STUDY_ID));
  const actor=before.turn,other=opposite(actor);
  const first=declareChange(before,'chess');
  const next=tryQuietChange(before);
  if(!next || next.stage!=='move' || first.stage!=='move')throw Error('Missing king choice');
  const boards=[first,next] as const;
  const paths=[row.normal,row.second] as const;
  const squares=paths.map(t=>t.k[actor]);
  if(!paths.every((b,j)=>b.k[actor]===boards[j]!.log.at(-1)?.change?.crown?.kings[actor]) ||
    squares[0]===squares[1] || !!row.normal.lose.length===!!row.second.lose.length)throw Error('King mismatch');
  const correct:Plan=row.normal.lose.length?1:0;
  const responses=paths[correct].wins;
  const unsafe:Plan=correct?0:1;
  const shared=responses.findIndex(a=>paths[unsafe].lose.includes(a[0]!));
  const preferred=shared<0?0:shared;
  const eligible=before.log.at(-1)!.flipped.length===1 ? 'flip' :
    countOnBoard(before.board,actor)<=countOnBoard(before.board,other)?'count':null;
  if(!eligible)throw Error('Missing condition');
  return {index:row.index,before,actor,other,boards,paths,squares,correct,unsafe,preferred,responses,shared,eligible};
}

export type KingReading=ReturnType<typeof readKings>;

export function tryPosition(q:KingReading,j:Plan,r:number) {
  const start=q.boards[j],attack=q.paths[j].lose.length>0;
  const response=q.responses[r];
  // 即詰みを防ぐ2問は、もう一方の王を詰ませた手を同じ盤で試す。
  const reply=attack?undefined:response?.[0]??(!q.responses.length?q.paths[q.unsafe].lose[0]:undefined);
  const position=reply===undefined?start:perform(start,reply);
  const mates=attack?q.paths[j].lose:response?.slice(1)??[];
  return {position,reply,mates,attack};
}
export function checkKingAnswer(s:GameState,m:Move,answers:number[]){
  const move=token(m);
  const end=perform(s,move);
  const ok=answers.includes(move);
  if(ok!==(end.result?.winner===s.turn&&end.result.reason==='checkmate'))throw Error('Mate proof mismatch');
  return {end,move,ok};
}
