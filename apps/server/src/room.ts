// 1対局分の盤面と時計。通信も実時間も持たず、現在時刻は引数で受け取る（テストできるように）。

import type { Color, GameState, Mode } from '@three-rules/engine';
import { RuleError, agreeDraw, loseOnTime, newGame, playTurn, resign } from '@three-rules/engine';
import type { Clocks, Snapshot, TimeControl, Turn } from '@three-rules/protocol';
import { clockAfterTurn, outOfTime } from '@three-rules/protocol';

/** 通信の遅れとして持ち時間から差し引かない上限（ミリ秒）。遅延を装った時間稼ぎを防ぐ */
export const MAX_LAG_COMPENSATION = 150;

export type TurnOutcome = { ok: true; clocks: Clocks } | { ok: false; reason: 'timeout' | 'illegal'; message: string };

export class Room {
  readonly start: Mode;
  readonly tc: TimeControl;
  readonly turns: Turn[];
  readonly clocks: Clocks;
  state: GameState;
  ended: Snapshot['ended'] = null;
  /** 手番の時計が動き始めた時刻。対局前と終局後は null */
  private since: number | null = null;

  /** 途中からの対局は、そこまでの手と時計を渡す */
  constructor(start: Mode, tc: TimeControl, turns: Turn[] = [], clocks: Clocks = { W: tc.base, B: tc.base }) {
    this.start = start;
    this.tc = tc;
    this.turns = turns;
    this.clocks = clocks;
    this.state = turns.reduce((s, t) => playTurn(s, t.move, t.change), newGame(start));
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

  clocksAt(now: number): Clocks {
    return { ...this.clocks, [this.state.turn]: this.remaining(now) };
  }

  play(color: Color, n: number, turn: Turn, now: number, lag: number): TurnOutcome {
    if (this.over) return { ok: false, reason: 'illegal', message: '対局は終了しています' };
    if (this.since === null) return { ok: false, reason: 'illegal', message: '相手の参加を待っています' };
    if (color !== this.state.turn || n !== this.turns.length) {
      return { ok: false, reason: 'illegal', message: 'あなたの手番ではありません' };
    }
    const left = this.remaining(now, lag);
    if (outOfTime(this.tc, left)) {
      this.timeout(color);
      return { ok: false, reason: 'timeout', message: '時間切れです' };
    }
    try {
      this.state = playTurn(this.state, turn.move, turn.change);
    } catch (e) {
      if (e instanceof RuleError) return { ok: false, reason: 'illegal', message: e.message };
      throw e;
    }
    // 変える期限の手では、宣言がなくてもルールが変わる。棋譜には変わったことを残す
    const change = this.state.log.at(-1)!.change?.to;
    this.turns.push(change ? { move: turn.move, change } : { move: turn.move });
    this.clocks[color] = this.over ? left : clockAfterTurn(this.tc, left);
    this.since = this.over ? null : now;
    return { ok: true, clocks: { ...this.clocks } };
  }

  /** 時間切れ負けにする */
  timeout(loser: Color): void {
    this.clocks[loser] = 0 - this.tc.byo;
    this.state = loseOnTime(this.state, loser);
    this.ended = { reason: 'timeout', loser };
    this.since = null;
  }

  resign(color: Color, now: number): boolean {
    if (this.since === null) return false;
    this.clocks[this.state.turn] = this.remaining(now);
    this.state = resign(this.state, color);
    this.ended = { reason: 'resign', loser: color };
    this.since = null;
    return true;
  }

  /** 合意の引き分けにする */
  draw(now: number): boolean {
    if (this.since === null) return false;
    this.clocks[this.state.turn] = this.remaining(now);
    this.state = agreeDraw(this.state);
    this.ended = { reason: 'agreement', loser: null };
    this.since = null;
    return true;
  }
}
