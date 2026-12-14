import {
  applyMove, declareChange, legalMoves, nextMode, playTurn, type GameState, type Move,
} from '@three-rules/engine';

export interface Refutation {
  /** 相手のリバーシの着手とチェスへの宣言まで。 */
  entry: GameState;
  /** 守る側の全ての応手。各応手に対し、詰みの一例だけを保持する。 */
  replies: {after: GameState; mate: GameState}[];
}

function forcedEntry(entry:GameState) {
  if (entry.result || entry.mode!=='chess') return null;
  const replies:Refutation['replies']=[];
  for (const move of legalMoves(entry)) {
    const after=applyMove(entry,move);
    // 一手目の応手で終局、または囲碁へ切り返せるなら、次の黒手が必ずチェスの詰みとはいえない。
    if (after.stage!=='move') return null;
    let mate:GameState|undefined;
    for (const finish of legalMoves(after)) {
      const s=applyMove(after,finish);
      if (s.result?.reason==='checkmate' && s.result.winner===after.turn) {
        mate=s;
        break;
      }
    }
    if (!mate) return null;
    replies.push({after,mate});
  }
  return replies.length ? {entry,replies} : null;
}

export function threats(s:GameState,one=false) {
  const wins:Refutation[]=[];
  let declarations=0;
  if (s.mode==='reversi' && s.stage==='move' && nextMode(s)==='chess') {
    for (const move of legalMoves(s)) {
      const after=applyMove(s,move);
      if (after.stage!=='change') continue;
      declarations++;
      const found=forcedEntry(declareChange(after,'chess'));
      if (found) {
        wins.push(found);
        if (one) break;
      }
    }
  }
  return {wins,declarations};
}

export function examine(s:GameState,m:Move) {
  const played=playTurn(s,m);
  if (played.result && played.result.winner && played.result.winner!==s.turn)
    throw Error('Defense loses before the switch');
  return {played,...threats(played)};
}

export function safeMoves(s:GameState) {
  return legalMoves(s).filter(m=>{
    const t=playTurn(s,m);
    return t.result ? !t.result.winner || t.result.winner===s.turn : !threats(t,true).wins.length;
  });
}
