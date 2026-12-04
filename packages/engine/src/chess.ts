// チェスモード: 通常チェスの移動規則 + 本作の特則（RULEBOOK 第6章）
// - 相手キングの直接捕獲を合法手とし、捕獲した時点で勝利（自キングがチェック中でも優先可）
// - 移行チェス（native=false）ではキャスリング・ポーン2マス前進・アンパッサン禁止
// - 移行時点で最終段にいるポーンは昇格せず、動けないポーンとして残る

import type { Board, CastlingRights, ChessState, Color, Piece, PromotionKind, Square } from './types';
import { ALL_DIRECTIONS, DIAGONAL, ORTHOGONAL, fileOf, onBoard, opposite, rankOf, sq } from './board';

export interface ChessMove {
  from: Square;
  to: Square;
  promotion?: PromotionKind;
  castle?: 'K' | 'Q';
  enPassant?: boolean;
  doubleStep?: boolean;
}

export const PROMOTION_KINDS: readonly PromotionKind[] = ['Q', 'R', 'B', 'N'];

const KNIGHT_STEPS: ReadonlyArray<readonly [number, number]> = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

export const pawnDirection = (c: Color): number => (c === 'W' ? 1 : -1);
export const promotionRank = (c: Color): number => (c === 'W' ? 7 : 0);
const pawnStartRank = (c: Color): number => (c === 'W' ? 1 : 6);
const homeRank = (c: Color): number => (c === 'W' ? 0 : 7);

export function findKing(board: Board, color: Color): Square {
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.color === color && p.kind === 'K') return i;
  }
  return -1;
}

function slideHits(
  board: Board,
  f: number,
  r: number,
  dirs: ReadonlyArray<readonly [number, number]>,
  by: Color,
  kind: 'R' | 'B',
): boolean {
  for (const [df, dr] of dirs) {
    let nf = f + df;
    let nr = r + dr;
    while (onBoard(nf, nr)) {
      const p = board[sq(nf, nr)];
      if (p) {
        if (p.color === by && (p.kind === kind || p.kind === 'Q')) return true;
        break;
      }
      nf += df;
      nr += dr;
    }
  }
  return false;
}

/** target のマスが by 側の駒に利かされているか */
export function isAttacked(board: Board, target: Square, by: Color): boolean {
  const f = fileOf(target);
  const r = rankOf(target);
  const pr = r - pawnDirection(by);
  for (const df of [-1, 1]) {
    const pf = f + df;
    if (onBoard(pf, pr)) {
      const p = board[sq(pf, pr)];
      if (p && p.color === by && p.kind === 'P') return true;
    }
  }
  for (const [df, dr] of KNIGHT_STEPS) {
    if (!onBoard(f + df, r + dr)) continue;
    const p = board[sq(f + df, r + dr)];
    if (p && p.color === by && p.kind === 'N') return true;
  }
  for (const [df, dr] of ALL_DIRECTIONS) {
    if (!onBoard(f + df, r + dr)) continue;
    const p = board[sq(f + df, r + dr)];
    if (p && p.color === by && p.kind === 'K') return true;
  }
  return slideHits(board, f, r, ORTHOGONAL, by, 'R') || slideHits(board, f, r, DIAGONAL, by, 'B');
}

function isOwnRook(p: Piece | null, color: Color): boolean {
  return !!p && p.color === color && p.kind === 'R';
}

function pseudoMoves(board: Board, color: Color, cs: ChessState): ChessMove[] {
  const out: ChessMove[] = [];
  const opp = opposite(color);

  const steps = (from: Square, list: ReadonlyArray<readonly [number, number]>) => {
    const f = fileOf(from);
    const r = rankOf(from);
    for (const [df, dr] of list) {
      if (!onBoard(f + df, r + dr)) continue;
      const to = sq(f + df, r + dr);
      const t = board[to];
      if (!t || t.color === opp) out.push({ from, to });
    }
  };
  const slides = (from: Square, list: ReadonlyArray<readonly [number, number]>) => {
    const f = fileOf(from);
    const r = rankOf(from);
    for (const [df, dr] of list) {
      let nf = f + df;
      let nr = r + dr;
      while (onBoard(nf, nr)) {
        const to = sq(nf, nr);
        const t = board[to];
        if (t) {
          if (t.color === opp) out.push({ from, to });
          break;
        }
        out.push({ from, to });
        nf += df;
        nr += dr;
      }
    }
  };

  for (let from = 0; from < 64; from++) {
    const p = board[from];
    if (!p || p.color !== color) continue;
    const f = fileOf(from);
    const r = rankOf(from);
    switch (p.kind) {
      case 'P': {
        const dir = pawnDirection(color);
        const r1 = r + dir;
        // 最終段にいるポーンは前方が盤外なので動けない（自動昇格もしない）
        if (r1 < 0 || r1 > 7) break;
        const promo = r1 === promotionRank(color);
        const push = (to: Square, extra: Partial<ChessMove> = {}) => {
          if (promo) for (const k of PROMOTION_KINDS) out.push({ from, to, promotion: k, ...extra });
          else out.push({ from, to, ...extra });
        };
        const one = sq(f, r1);
        if (!board[one]) {
          push(one);
          if (cs.native && r === pawnStartRank(color)) {
            const two = sq(f, r + 2 * dir);
            if (!board[two]) out.push({ from, to: two, doubleStep: true });
          }
        }
        for (const df of [-1, 1]) {
          const cf = f + df;
          if (cf < 0 || cf > 7) continue;
          const to = sq(cf, r1);
          const t = board[to];
          if (t && t.color === opp) push(to);
          else if (!t && cs.native && cs.epSquare === to) out.push({ from, to, enPassant: true });
        }
        break;
      }
      case 'N':
        steps(from, KNIGHT_STEPS);
        break;
      case 'B':
        slides(from, DIAGONAL);
        break;
      case 'R':
        slides(from, ORTHOGONAL);
        break;
      case 'Q':
        slides(from, ALL_DIRECTIONS);
        break;
      case 'K': {
        steps(from, ALL_DIRECTIONS);
        const home = homeRank(color);
        if (cs.native && from === sq(4, home) && !isAttacked(board, from, opp)) {
          const kSide = color === 'W' ? cs.castling.WK : cs.castling.BK;
          const qSide = color === 'W' ? cs.castling.WQ : cs.castling.BQ;
          if (
            kSide &&
            isOwnRook(board[sq(7, home)], color) &&
            !board[sq(5, home)] &&
            !board[sq(6, home)] &&
            !isAttacked(board, sq(5, home), opp)
          ) {
            out.push({ from, to: sq(6, home), castle: 'K' });
          }
          if (
            qSide &&
            isOwnRook(board[sq(0, home)], color) &&
            !board[sq(1, home)] &&
            !board[sq(2, home)] &&
            !board[sq(3, home)] &&
            !isAttacked(board, sq(3, home), opp)
          ) {
            out.push({ from, to: sq(2, home), castle: 'Q' });
          }
        }
        break;
      }
    }
  }
  return out;
}

export interface AppliedChessMove {
  board: Board;
  captured: { square: Square; piece: Piece } | null;
}

/** 盤面だけに着手を適用する（合法性は検証しない） */
export function applyChessMove(board: Board, m: ChessMove): AppliedChessMove {
  const b = board.slice();
  const p = b[m.from];
  if (!p) throw new Error('移動元に駒がありません');
  let captured: AppliedChessMove['captured'] = null;
  const target = b[m.to];
  if (target) captured = { square: m.to, piece: target };
  if (m.enPassant) {
    const capSq = sq(fileOf(m.to), rankOf(m.from));
    const capPiece = b[capSq];
    if (capPiece) captured = { square: capSq, piece: capPiece };
    b[capSq] = null;
  }
  b[m.to] = m.promotion ? { ...p, kind: m.promotion } : p;
  b[m.from] = null;
  if (m.castle) {
    const home = rankOf(m.from);
    const [rf, rt] = m.castle === 'K' ? [7, 5] : [0, 3];
    b[sq(rt, home)] = b[sq(rf, home)];
    b[sq(rf, home)] = null;
  }
  return { board: b, captured };
}

/**
 * 指してよい手か。相手キングを捕獲する手は自キングの安全に関係なく合法（第6.3節）。
 * それ以外の手は着手後に自キングが利かされていないことを要求する。
 */
function isLegal(board: Board, color: Color, m: ChessMove): boolean {
  const opp = opposite(color);
  const target = board[m.to];
  if (target && target.color === opp && target.kind === 'K') return true;
  const nb = applyChessMove(board, m).board;
  const k = findKing(nb, color);
  return k < 0 || !isAttacked(nb, k, opp);
}

/** 合法手。only を渡すと、その移動元と移動先の手だけ */
export function legalChessMoves(
  board: Board,
  color: Color,
  cs: ChessState,
  only?: Pick<ChessMove, 'from' | 'to'>,
): ChessMove[] {
  return pseudoMoves(board, color, cs).filter(
    (m) => (!only || (m.from === only.from && m.to === only.to)) && isLegal(board, color, m),
  );
}

export function hasChessMove(board: Board, color: Color, cs: ChessState): boolean {
  return pseudoMoves(board, color, cs).some((m) => isLegal(board, color, m));
}

export function isInCheck(board: Board, color: Color): boolean {
  const k = findKing(board, color);
  return k >= 0 && isAttacked(board, k, opposite(color));
}

export function initialCastling(board: Board, native: boolean): CastlingRights {
  if (!native) return { WK: false, WQ: false, BK: false, BQ: false };
  const is = (s: Square, color: Color, kind: 'K' | 'R') => {
    const p = board[s];
    return !!p && p.color === color && p.kind === kind;
  };
  const wk = is(sq(4, 0), 'W', 'K');
  const bk = is(sq(4, 7), 'B', 'K');
  return {
    WK: wk && is(sq(7, 0), 'W', 'R'),
    WQ: wk && is(sq(0, 0), 'W', 'R'),
    BK: bk && is(sq(7, 7), 'B', 'R'),
    BQ: bk && is(sq(0, 7), 'B', 'R'),
  };
}

/** 着手後のチェス状態（反復カウントは呼び出し側で更新する） */
export function nextChessState(cs: ChessState, m: ChessMove, mover: Piece, captured: boolean): ChessState {
  const castling = { ...cs.castling };
  if (mover.kind === 'K') {
    if (mover.color === 'W') castling.WK = castling.WQ = false;
    else castling.BK = castling.BQ = false;
  }
  for (const s of [m.from, m.to]) {
    if (s === sq(0, 0)) castling.WQ = false;
    if (s === sq(7, 0)) castling.WK = false;
    if (s === sq(0, 7)) castling.BQ = false;
    if (s === sq(7, 7)) castling.BK = false;
  }
  return {
    native: cs.native,
    castling,
    epSquare: m.doubleStep ? (m.from + m.to) / 2 : null,
    halfmoveClock: mover.kind === 'P' || captured ? 0 : cs.halfmoveClock + 1,
    repetition: { ...cs.repetition },
  };
}

function epCapturable(board: Board, ep: Square, toMove: Color): boolean {
  const r = rankOf(ep) - pawnDirection(toMove);
  for (const df of [-1, 1]) {
    const f = fileOf(ep) + df;
    if (!onBoard(f, r)) continue;
    const p = board[sq(f, r)];
    if (p && p.color === toMove && p.kind === 'P') return true;
  }
  return false;
}

/** 反復判定用の局面キー（駒配置・手番・キャスリング権・実際に取れるアンパッサン） */
export function chessPositionKey(board: Board, toMove: Color, cs: ChessState): string {
  let s = '';
  for (const c of board) s += c ? (c.color === 'W' ? c.kind : c.kind.toLowerCase()) : '.';
  const c = cs.castling;
  const castle = `${c.WK ? 'K' : ''}${c.WQ ? 'Q' : ''}${c.BK ? 'k' : ''}${c.BQ ? 'q' : ''}`;
  const ep = cs.epSquare !== null && epCapturable(board, cs.epSquare, toMove) ? String(cs.epSquare) : '-';
  return `${s} ${toMove} ${castle} ${ep}`;
}

/** 駒不足（どちらもチェックメイトできない）: K対K、K+小駒1個対K、同色マスのビショップのみ */
export function insufficientMaterial(board: Board): boolean {
  const others: { kind: string; square: Square }[] = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.kind !== 'K') others.push({ kind: p.kind, square: i });
  }
  if (others.length === 0) return true;
  if (others.length === 1 && (others[0]!.kind === 'B' || others[0]!.kind === 'N')) return true;
  if (others.every((o) => o.kind === 'B')) {
    const shade = (s: Square) => (fileOf(s) + rankOf(s)) % 2;
    const first = shade(others[0]!.square);
    if (others.every((o) => shade(o.square) === first)) return true;
  }
  return false;
}
