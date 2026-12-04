// 1対局分の状態。通信も実時間も持たず、現在時刻は引数で受け取る（テストできるように）。

import type { Color, GameState, Mode } from '@three-rules/engine';
import { RuleError, loseOnTime, newGame, opposite, playTurn, resign } from '@three-rules/engine';
import type { Clocks, Snapshot, TimeControl, Turn } from '@three-rules/protocol';
import { clockAfterTurn, outOfTime } from '@three-rules/protocol';

/** 通信の遅れとして持ち時間から差し引かない上限（ミリ秒）。遅延を装った時間稼ぎを防ぐ */
export const MAX_LAG_COMPENSATION = 150;

export type TurnOutcome =
  | { ok: true; turn: Turn; n: number; clocks: Clocks }
  | { ok: false; reason: 'timeout' | 'illegal'; message: string };

export class Room {
  readonly code: string;
  readonly start: Mode;
  readonly tc: TimeControl;
  state: GameState;
  readonly turns: Turn[] = [];
  readonly clocks: Clocks;
  ended: Snapshot['ended'] = null;
  /** 手番の時計が動き始めた時刻。対局前と終局後は null */
  private since: number | null = null;

  constructor(code: string, start: Mode, tc: TimeControl) {
    this.code = code;
    this.start = start;
    this.tc = tc;
    this.state = newGame(start);
    this.clocks = { W: tc.base, B: tc.base };
  }

  get running(): boolean {
    return this.since !== null;
  }
  get over(): boolean {
    return this.state.stage === 'over';
  }

  begin(now: number): void {
    if (this.since === null && !this.over) this.since = now;
  }

  /** 手番側の時計の値（秒読み中は負）。lag はその人の通信の往復時間 */
  remaining(now: number, lag = 0): number {
    const left = this.clocks[this.state.turn];
    if (this.since === null) return left;
    return left - Math.max(0, now - this.since - Math.min(lag, MAX_LAG_COMPENSATION));
  }

  play(color: Color, n: number, turn: Turn, now: number, lag: number): TurnOutcome {
    if (this.over) return { ok: false, reason: 'illegal', message: '対局は終了しています' };
    if (this.since === null) return { ok: false, reason: 'illegal', message: '相手の参加を待っています' };
    if (color !== this.state.turn || n !== this.turns.length) {
      return { ok: false, reason: 'illegal', message: 'あなたの手番ではありません' };
    }
    const left = this.remaining(now, lag);
    if (outOfTime(this.tc, left)) {
      this.timeout(now);
      return { ok: false, reason: 'timeout', message: '時間切れです' };
    }
    try {
      this.state = playTurn(this.state, turn.move, turn.change);
    } catch (e) {
      if (e instanceof RuleError) return { ok: false, reason: 'illegal', message: e.message };
      throw e;
    }
    this.turns.push(turn);
    this.clocks[color] = this.over ? left : clockAfterTurn(this.tc, left);
    this.since = this.over ? null : now;
    return { ok: true, turn, n, clocks: { ...this.clocks } };
  }

  /** 手番側を時間切れ負けにする */
  timeout(_now: number): void {
    const loser = this.state.turn;
    this.clocks[loser] = 0 - this.tc.byo;
    this.state = loseOnTime(this.state, loser);
    this.ended = { reason: 'timeout', loser };
    this.since = null;
  }

  resign(color: Color, now: number): boolean {
    if (this.over || this.since === null) return false;
    this.clocks[this.state.turn] = this.remaining(now);
    this.state = resign(this.state, color);
    this.ended = { reason: 'resign', loser: color };
    this.since = null;
    return true;
  }

  snapshot(now: number, opponentOnline: boolean): Snapshot {
    const clocks = { ...this.clocks };
    if (this.since !== null) clocks[this.state.turn] = this.remaining(now);
    return {
      code: this.code,
      start: this.start,
      tc: this.tc,
      turns: this.turns,
      clocks,
      running: this.running,
      ended: this.ended,
      opponentOnline,
    };
  }

  static seatOf(room: Room, role: 'first' | 'second'): Color {
    return role === 'first' ? room.state.first : opposite(room.state.first);
  }
}
