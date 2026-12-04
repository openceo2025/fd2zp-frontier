import { useEffect, useState } from 'react';
import type { Color, GameState, Mode } from '@three-rules/engine';
import { loseOnTime, newGame, opposite, playTurn, resign } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';
import { clockAfterTurn, outOfTime } from '@three-rules/protocol';
import { type LocalSession, hot } from '../hot';
import type { Profile, Seat } from '../profile';
import { GameScreen } from './GameScreen';

interface Props {
  start: Mode;
  tc: TimeControl;
  /** 続きから始める対局 */
  resume: LocalSession | null;
  profiles: Record<Seat, Profile>;
  onExit: () => void;
  onRestart: () => void;
  onRules: () => void;
}

/** 1台で2人対戦 */
export function LocalGame({ start, tc, resume, profiles, ...rest }: Props) {
  const [state, setState] = useState<GameState>(() => resume?.game ?? newGame(start));
  const [clocks, setClocks] = useState<Record<Color, number>>(resume?.clocks ?? { W: tc.base, B: tc.base });
  const over = state.stage === 'over';

  useEffect(() => {
    if (over) return;
    const color = state.turn;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      // 画面を閉じていた時間は引かない
      const dt = Math.min(1_000, now - last);
      last = now;
      setClocks((c) => ({ ...c, [color]: c[color] - dt }));
    }, 100);
    return () => clearInterval(id);
  }, [state.turn, over]);

  const flagged = !over && outOfTime(tc, clocks[state.turn]);
  useEffect(() => {
    if (flagged) setState((s) => (s.result ? s : loseOnTime(s, s.turn)));
  }, [flagged]);

  useEffect(() => {
    hot.session = { game: state, tc, clocks };
    return () => {
      hot.session = null;
    };
  }, [state, tc, clocks]);

  // 先手が手前に座る
  const players = { [state.first]: profiles.me, [opposite(state.first)]: profiles.guest } as Record<Color, Profile>;
  return (
    <GameScreen
      state={state}
      me={null}
      players={players}
      clocks={clocks}
      tc={tc}
      onTurn={(move, change) => {
        setState(playTurn(state, move, change));
        setClocks({ ...clocks, [state.turn]: clockAfterTurn(tc, clocks[state.turn]) });
      }}
      onResign={(color) => setState((s) => resign(s, color))}
      {...rest}
    />
  );
}
