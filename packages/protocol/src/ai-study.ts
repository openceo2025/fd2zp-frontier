import { MODES, type Color, type Edition, type Mode, type Move } from '@three-rules/engine';
import type { BetaReply } from './index';

/** 終局後に本人が送信を選んだ端末内AIの対局。対局者名・端末の鍵・絶対時刻は含めない。 */
export interface AiStudy {
  edition: Edition;
  start: Mode;
  me: Color;
  model: 'A50' | 'B40';
  sims: 8 | 64 | 256;
  time: number;
  line: string;
  ending: 'board' | 'resign' | 'timeout';
  /** 最後の着手から投了・時間切れまで（100ミリ秒単位）。 */
  tail: number;
  interrupted: boolean;
  reply?: BetaReply;
}

export const AI_STUDY_LIMIT = 400;
export const MAX_TICKS = 16383;
export const TICK_MS = 100;
const pieces = ['K', 'Q', 'R', 'B', 'N', 'P'] as const;
const promotion = ['Q', 'R', 'B', 'N'] as const;
const UNIT = 0x40000;
export interface StudyTurn {
  move: Move;
  change?: Mode;
  ticks: number;
}

/** 通常の通信の上限内で400手と回答を送る。1手を7文字とし、着手16・変更2・時間14ビット。 */
export function packStudyTurn({ move, change, ticks }: StudyTurn): string {
  if (!Number.isInteger(ticks) || ticks < 0 || ticks > MAX_TICKS) throw Error('Invalid elapsed time');
  const op = move.type === 'pass' ? 0xc000
    : move.type === 'place' ? 0x8000 | (pieces.indexOf(move.kind) << 6) | move.at
    : move.from | (move.to << 6) | ((move.promotion ? pieces.indexOf(move.promotion) : 0) << 12);
  const rule = change ? MODES.indexOf(change) + 1 : 0;
  return (op + rule * 65536 + ticks * UNIT).toString(36).padStart(7, '0');
}

export function unpackStudy(line: string): StudyTurn[] | null {
  if (line.length < 14 || line.length > 7 * AI_STUDY_LIMIT || line.length % 7 || !/^[0-9a-z]+$/.test(line))
    return null;
  const turns: StudyTurn[] = [];
  for (let i = 0; i < line.length; i += 7) {
    const code = parseInt(line.slice(i, i + 7), 36);
    if (code > 0xffffffff) return null;
    const op = code & 0xffff;
    const change = MODES[((code >>> 16) & 3) - 1];
    let move: Move;
    if (op === 0xc000) move = { type:'pass' };
    else if (op >= 0x8000 && op < 0x8180) move = { type:'place', at:op & 63, kind:pieces[(op >>> 6) & 7]! };
    else if (op < 0x5000) {
      const kind = promotion[(op >>> 12) - 1];
      move = { type:'move', from:op & 63, to:(op >>> 6) & 63, ...(kind && { promotion:kind }) };
    } else return null;
    turns.push({ move, ...(change && { change }), ticks:code >>> 18 });
  }
  return turns;
}
