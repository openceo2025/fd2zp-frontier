// リバーシから動けない終盤の解析。色だけで判定できる局面に限り、8空き以下を読む。
// 盤を埋める必要はなく、置けなければパス。最終石差は分析を始めた人から見る。
import { opposite } from './board';
import { nextMode } from './game';
import { reversiFlips, reversiLegalPoints } from './reversi';
import type { Board, Color, GameState, Piece, Square } from './types';

export interface DiscReply {
  at: Square | null;
  margin: number;
}
export interface DiscChoice extends DiscReply {
  replies: DiscReply[];
}

export function canReadDiscs(s: GameState) {
  return s.mode === 'reversi' && s.stage === 'move' && !s.result && nextMode(s) === null
    && s.board.filter(cell => !cell).length <= 8;
}

export function readDiscs(s: GameState): DiscChoice[] {
  if (!canReadDiscs(s)) throw new RangeError('Not a fixed Reversi endgame');
  const vacancies = s.board.flatMap((cell, at) => cell ? [] : [at]);
  const w: Piece = { color:'W', kind:'P', id:1 };
  const b: Piece = { color:'B', kind:'P', id:2 };
  const played = (board: Board, side: Color, at: Square, flips: Square[]) => {
    // この関数内だけの探索盤。棋譜・記号を伴う実際の着手には applyMove を使う。
    const copy = board.slice();
    const piece = side === 'W' ? w : b;
    copy[at] = piece;
    for (const sq of flips) copy[sq] = piece;
    return copy;
  };

  // ここから下の値は手番側から見た石差。パスは手番を替え、二人とも置けなければ終了。
  function solve(board: Board, side: Color, margin: number, passed = false, low = -65, high = 65): number {
    let best = -65;
    for (const at of vacancies) {
      if (board[at]) continue;
      const flips = reversiFlips(board,at,side);
      if (!flips.length) continue;
      const after = played(board,side,at,flips);
      const v = -solve(after,opposite(side),-margin-1-2*flips.length,false,-high,-low);
      best = Math.max(best,v);
      low = Math.max(low,best);
      if (low>=high) break;
    }
    if (best!==-65) return best;
    return passed ? margin : -solve(board,opposite(side),-margin,true,-high,-low);
  }

  // 一手目とその受けはすべて残す。終局と強制パスを分ける。
  const points = (board: Board, side: Color): (Square|null)[] => {
    const allowed = reversiLegalPoints(board,side);
    if (allowed.length) return allowed;
    return reversiLegalPoints(board,opposite(side)).length ? [null] : [];
  };
  const place = (board: Board, side: Color, at: Square|null) =>
    at===null ? board : played(board,side,at,reversiFlips(board,at,side));
  const difference = (board: Board) =>
    board.reduce((n,p) => n+(p ? p.color===s.turn ? 1 : -1 : 0),0);
  const other = opposite(s.turn);
  return points(s.board,s.turn).map(at=>{
    const first = place(s.board,s.turn,at);
    const replies = points(first,other).map(square=>{
      const after = place(first,other,square);
      return {at:square, margin:solve(after,s.turn,difference(after)) || 0};
    });
    const margin = replies.length ? Math.min(...replies.map(r=>r.margin)) : difference(first);
    return {at,margin,replies};
  });
}
