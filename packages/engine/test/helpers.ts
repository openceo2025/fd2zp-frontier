import type { Kind, Move, PromotionKind } from '../src';
import { parseSquare } from '../src';

export const S = parseSquare;
export const E = '........';
export const mv = (from: string, to: string, promotion?: PromotionKind): Move =>
  promotion ? { type: 'move', from: S(from), to: S(to), promotion } : { type: 'move', from: S(from), to: S(to) };
export const place = (at: string, kind: Kind = 'P'): Move => ({ type: 'place', at: S(at), kind });
export const PASS: Move = { type: 'pass' };
