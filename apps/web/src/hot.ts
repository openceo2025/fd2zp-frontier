import type { Color, GameState } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';

/** この端末だけで指している途中の対局 */
export interface LocalSession {
  game: GameState;
  tc: TimeControl;
  /** CPUが持つ色。なければ1台で2人対戦 */
  cpu?: Color;
  clocks: Record<Color, number>;
}

interface HotBridge {
  snapshot: (f: () => unknown) => void;
  ready?: (start: (data: unknown) => void) => void;
  data?: unknown;
}

/** アーティファクトとして公開したとき、画面を更新しても対局が消えないように渡す */
export const hot: { session: LocalSession | null } = { session: null };

export function boot(start: (session: LocalSession | null) => void): void {
  const bridge = (window as { claude?: { hot?: HotBridge } }).claude?.hot;
  const run = (data: unknown) => start((data as typeof hot | undefined)?.session ?? null);
  bridge?.snapshot(() => ({ session: hot.session }));
  if (bridge?.ready) bridge.ready(run);
  else run(bridge?.data);
}
