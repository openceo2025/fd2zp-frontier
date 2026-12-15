import { BETA1_ID, declareChange, declineChange, legalMoves, newGame, playTurn, type GameState, type Move } from '@three-rules/engine';
import { perform } from './read';

export type ChessMove = Extract<Move,{type:'move'}>;
export const chessMoves = (s:GameState)=>legalMoves(s).filter((m):m is ChessMove=>m.type==='move');

export function lastPuzzle(s: GameState) {
  // 第2問の温存側。白Pf8、黒Pe7から宣言、白王がe2を取ったところ。
  const frame = [33149,33140,0xc002,772].reduce(perform,declineChange(s));
  const mates = chessMoves(frame).filter(m=>playTurn(frame,m).result?.reason==='checkmate');
  return { frame, mates };
}

export interface KindTwin {
  line: number[];
  change: boolean;
  // Web版AIの候補手。順にA50、B40。各8、64、256探索で実際に選んだ宣言。
  calls: boolean[][];
}

export function replayTwin(item: KindTwin) {
  let s = newGame('go',BETA1_ID);
  const frames: GameState[] = [s];
  for (const t of item.line) {
    s = perform(s,t);
    frames[s.log.length] = s;
  }
  if (s.mode !== 'reversi' || s.stage !== 'change') throw Error('Missing decision');
  return {s,frames,chess:declareChange(s,'chess'),...item};
}

export function compareTwins(pair: KindTwin[]) {
  if (pair.length!==2 || pair[0]!.change===pair[1]!.change) throw Error('Invalid pair');
  const twins = pair.map(replayTwin);
  const a=twins[0]!.s, b=twins[1]!.s;
  if (a.turn!==b.turn || a.log.length!==b.log.length ||
    a.board.some((p,x)=>p?.color!==b.board[x]?.color)) throw Error('Invalid position');
  const different = a.board.flatMap((p,x)=>p?.kind!==b.board[x]?.kind ? [x] : []);
  const swaps = a.log.flatMap(({move,color,ply,change},i)=>{
    const y = b.log[i]!;
    if (color!==y.color || move.type!==y.move.type || change?.to!==y.change?.to)
      throw Error('Only swap two placements');
    if (move.type==='place' && y.move.type==='place') {
      if (move.at!==y.move.at) throw Error('Different square');
      if (move.kind!==y.move.kind) return [ply];
    }
    return [];
  });
  if (!different.length || swaps.length!==2) throw Error('Missing swap');
  return {twins,different,swaps,ply:a.log.length};
}
