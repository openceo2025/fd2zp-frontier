// リバーシモード（RULEBOOK 第5章・第9.2節）
// 反転で変わるのは色だけ。位置・駒種・id は維持する。

import type { Board, Color, Square } from './types';
import { ALL_DIRECTIONS, fileOf, onBoard, opposite, rankOf, sq } from './board';

/** at に color を置いたときに反転する相手駒のマス。空配列なら非合法。 */
export function reversiFlips(board: Board, at: Square, color: Color): Square[] {
  if (board[at]) return [];
  const opp = opposite(color);
  const f0 = fileOf(at);
  const r0 = rankOf(at);
  const flips: Square[] = [];
  for (const [df, dr] of ALL_DIRECTIONS) {
    const line: Square[] = [];
    let f = f0 + df;
    let r = r0 + dr;
    let closed = false;
    while (onBoard(f, r)) {
      const c = board[sq(f, r)];
      if (!c) break;
      if (c.color === opp) {
        line.push(sq(f, r));
        f += df;
        r += dr;
        continue;
      }
      closed = true;
      break;
    }
    if (closed && line.length > 0) flips.push(...line);
  }
  return flips;
}

export function reversiLegalPoints(board: Board, color: Color): Square[] {
  const out: Square[] = [];
  for (let at = 0; at < 64; at++) {
    if (!board[at] && reversiFlips(board, at, color).length > 0) out.push(at);
  }
  return out;
}
