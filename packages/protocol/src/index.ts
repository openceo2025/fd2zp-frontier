// オンライン対戦の通信形式。サーバーとブラウザの両方が使う。
// 1手 = 「着手 + 任意のルールチェンジ」を1メッセージで送る。両端が同じルールエンジンで再生するので盤面は送らない。

import type { Color, Mode, Move } from '@three-rules/engine';
import { KINDS, MODES } from '@three-rules/engine';

export const PROTOCOL_VERSION = 2;

/** 持ち時間（ミリ秒） */
export interface TimeControl {
  base: number;
  /** 1手ごとの加算 */
  inc: number;
  /** 使い切ったあと、1手ごとに使える秒読み */
  byo: number;
}

/** 対戦で選べる持ち時間（2026-12-03 ユーザー決定） */
export const TIME_CONTROLS: readonly { main: string; sub: string; tc: TimeControl }[] = [
  { main: '10分', sub: '秒読み30秒', tc: { base: 600_000, inc: 0, byo: 30_000 } },
  { main: '5分', sub: '1手ごとに5秒追加', tc: { base: 300_000, inc: 5_000, byo: 0 } },
  { main: '3分', sub: '切れ負け', tc: { base: 180_000, inc: 0, byo: 0 } },
];
export const DEFAULT_TIME_CONTROL = TIME_CONTROLS[0]!.tc;

/**
 * 時計の値は「持ち時間 − 使った時間」。秒読みに入ると負になり、−byo で時間切れ。
 * 一手指したあとの値を返す。
 */
export const clockAfterTurn = (tc: TimeControl, left: number): number => Math.max(0, left) + tc.inc;
export const outOfTime = (tc: TimeControl, left: number): boolean => left <= -tc.byo;

export interface Turn {
  move: Move;
  change?: Mode;
}

export type Clocks = Record<Color, number>;

export interface Snapshot {
  code: string;
  start: Mode;
  tc: TimeControl;
  turns: Turn[];
  clocks: Clocks;
  /** 両者がそろって時計が動いているか */
  running: boolean;
  /** 盤上以外の理由での終局 */
  ended: { reason: 'resign' | 'timeout'; loser: Color } | null;
  opponentOnline: boolean;
}

export type ClientMessage =
  | { t: 'create'; start: Mode; tc: TimeControl }
  | { t: 'join'; code: string }
  | { t: 'resume'; code: string; token: string }
  | ({ t: 'turn'; n: number } & Turn)
  | { t: 'resign' }
  | { t: 'ping'; c: number };

export type ServerMessage =
  | { t: 'joined'; color: Color; token: string; snap: Snapshot }
  | { t: 'begin'; clocks: Clocks }
  /** n は何手目か（0始まり）。clocks は加算後の残り時間 */
  | ({ t: 'turn'; n: number; clocks: Clocks } & Turn)
  | { t: 'end'; reason: 'resign' | 'timeout'; loser: Color; clocks: Clocks }
  | { t: 'peer'; online: boolean }
  /** 手が受け付けられなかった。snap で盤面を合わせ直す */
  | { t: 'reject'; message: string; snap: Snapshot }
  | { t: 'error'; code: 'notFound' | 'full' | 'busy' | 'bad' | 'replaced'; message: string }
  | { t: 'pong'; c: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSquare = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;
const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);

function parseMove(v: unknown): Move | null {
  if (!isObj(v)) return null;
  if (v.type === 'pass') return { type: 'pass' };
  if (v.type === 'place') {
    const kind = KINDS.find((k) => k === v.kind);
    return isSquare(v.at) && kind ? { type: 'place', at: v.at, kind } : null;
  }
  if (v.type === 'move' && isSquare(v.from) && isSquare(v.to)) {
    if (v.promotion === undefined) return { type: 'move', from: v.from, to: v.to };
    const promotion = (['Q', 'R', 'B', 'N'] as const).find((k) => k === v.promotion);
    return promotion ? { type: 'move', from: v.from, to: v.to, promotion } : null;
  }
  return null;
}

const inRange = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/** 受信データを検査して型のついたメッセージにする。不正なら null */
export function parseClientMessage(text: string): ClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  switch (v.t) {
    case 'create':
      return isMode(v.start) && isObj(v.tc) && inRange(v.tc.base, 10_000, 3_600_000) && inRange(v.tc.inc, 0, 60_000) && inRange(v.tc.byo, 0, 120_000)
        ? { t: 'create', start: v.start, tc: { base: v.tc.base, inc: v.tc.inc, byo: v.tc.byo } }
        : null;
    case 'join':
      return typeof v.code === 'string' && v.code.length <= 12 ? { t: 'join', code: v.code.toUpperCase() } : null;
    case 'resume':
      return typeof v.code === 'string' && typeof v.token === 'string' && v.code.length <= 12 && v.token.length <= 64
        ? { t: 'resume', code: v.code.toUpperCase(), token: v.token }
        : null;
    case 'turn': {
      const move = parseMove(v.move);
      if (!move || !inRange(v.n, 0, 100_000) || (v.change !== undefined && !isMode(v.change))) return null;
      return v.change === undefined ? { t: 'turn', n: v.n, move } : { t: 'turn', n: v.n, move, change: v.change as Mode };
    }
    case 'resign':
      return { t: 'resign' };
    case 'ping':
      return typeof v.c === 'number' ? { t: 'ping', c: v.c } : null;
    default:
      return null;
  }
}
