import type { Color, GameState } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';

/** この端末だけで指している途中の対局 */
export interface LocalSession {
  challenge?: import('./game/lab').Challenge;
  game: GameState;
  tc: TimeControl;
  /** 画面の手前に座る色 */
  near: Color;
  /** 奥の相手がCPUか */
  cpu: boolean;
  clocks: Record<Color, number>;
}

const KEY = 'three-rules.local';

/** 画面を閉じたり読み込み直したりしても、続きから指せるように残す。null なら消す */
export function saveSession(s: LocalSession | null): void {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    // 残せなければ、続きから指せないだけ
  }
}

export function loadSession(): LocalSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LocalSession | null;
    // 終わった対局と、前の版の形のものは続けない
    return s?.near && s.game && !s.game.result ? s : null;
  } catch {
    return null;
  }
}
