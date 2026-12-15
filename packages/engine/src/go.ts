// 囲碁モード（RULEBOOK 第4章・第9.1節）
// 呼吸点・連結は縦横のみ。駒種は石としての性質に影響しない。
// 実装上の仮定（IMPLEMENTATION_NOTES 第5章の未規定事項）:
//   - 反復はポジショナル・スーパーコウ（色配置のみで判定、フェーズ内）
//   - 終局後の死石合意は行わず、盤上の石はすべて生きとして面積を数える（Tromp-Taylor式）

import type { Board, Color, GameResult, Piece, Square } from './types';
import { colorKey, neighbors4, opposite } from './board';

export interface Group {
  stones: Square[];
  liberties: number;
}

export function groupAt(board: Board, start: Square): Group {
  const first = board[start];
  if (!first) return { stones: [], liberties: 0 };
  const seen = new Set<Square>([start]);
  const libs = new Set<Square>();
  const stack = [start];
  const stones: Square[] = [];
  while (stack.length) {
    const s = stack.pop()!;
    stones.push(s);
    for (const n of neighbors4(s)) {
      const c = board[n];
      if (!c) libs.add(n);
      else if (c.color === first.color && !seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
  }
  return { stones, liberties: libs.size };
}

export interface GoPlacement {
  board: Board;
  captured: { square: Square; piece: Piece }[];
}

/** 配置を試す。占有点・自殺手は null。反復（コウ）は呼び出し側で判定する。 */
export function goPlace(board: Board, at: Square, piece: Piece): GoPlacement | null {
  if (board[at]) return null;
  const b = board.slice();
  b[at] = piece;
  const opp = opposite(piece.color);
  const captured: GoPlacement['captured'] = [];
  for (const n of neighbors4(at)) {
    const c = b[n];
    if (!c || c.color !== opp) continue;
    const g = groupAt(b, n);
    if (g.liberties > 0) continue;
    for (const s of g.stones) {
      const p = b[s];
      if (p) {
        captured.push({ square: s, piece: p });
        b[s] = null;
      }
    }
  }
  if (groupAt(b, at).liberties === 0) return null;
  return { board: b, captured };
}

const PROBE_ID = -1;

export function goLegalPoints(board: Board, color: Color, seen: readonly string[]): Square[] {
  const seenSet = new Set(seen);
  const out: Square[] = [];
  const probe: Piece = { id: PROBE_ID, color, kind: 'P' };
  for (let at = 0; at < 64; at++) {
    if (board[at]) continue;
    const r = goPlace(board, at, probe);
    if (r && !seenSet.has(colorKey(r.board))) out.push(at);
  }
  return out;
}

/** 囲碁への移行時: 同一の元盤面から呼吸点0の全集団（白黒とも）を抽出する。 */
export function zeroLibertyStones(board: Board): Square[] {
  const done = new Set<Square>();
  const out: Square[] = [];
  for (let s = 0; s < 64; s++) {
    if (!board[s] || done.has(s)) continue;
    const g = groupAt(board, s);
    for (const st of g.stones) done.add(st);
    if (g.liberties === 0) out.push(...g.stones);
  }
  return out.sort((a, b) => a - b);
}

/** 中国式面積（コミ抜き）: 盤上の自色石 + 自色だけに囲まれた空点 */
export function goArea(board: Board): { W: number; B: number } {
  const score = { W: 0, B: 0 };
  const visited = new Set<Square>();
  for (let s = 0; s < 64; s++) {
    const c = board[s];
    if (c) {
      score[c.color]++;
      continue;
    }
    if (visited.has(s)) continue;
    const region: Square[] = [];
    const borders = new Set<Color>();
    const stack = [s];
    visited.add(s);
    while (stack.length) {
      const x = stack.pop()!;
      region.push(x);
      for (const n of neighbors4(x)) {
        const nc = board[n];
        if (nc) borders.add(nc.color);
        else if (!visited.has(n)) {
          visited.add(n);
          stack.push(n);
        }
      }
    }
    if (borders.size === 1) score[[...borders][0]!] += region.length;
  }
  return score;
}

/** 整数コミを比較する研究局では、面積とコミの合計が同じ場合は持碁。 */
export function goResult(board: Board, komi: number): GameResult {
  const area = goArea(board);
  const score = { B: area.B, W: area.W + komi };
  const winner = score.B === score.W ? null : score.B > score.W ? 'B' : 'W';
  return { winner, reason: 'goScore', mode: 'go', score };
}
