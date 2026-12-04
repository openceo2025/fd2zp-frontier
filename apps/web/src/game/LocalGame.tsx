import { useEffect, useState } from 'react';
import type { Color, GameState, Mode, Move } from '@three-rules/engine';
import { loseOnTime, newGame, opposite, playTurn, resign } from '@three-rules/engine';
import type { Profile, TimeControl } from '@three-rules/protocol';
import { clockAfterTurn, outOfTime } from '@three-rules/protocol';
import { type LocalSession, hot } from '../hot';
import { type Profiles, cpuProfile } from '../profile';
import { useSaveRecord } from '../records';
import { GameScreen } from './GameScreen';
import { FLIP_MS } from './TileFlip';
import { think } from './cpu';

/** CPUが指すまでの間。自分の指した手を見る時間をとる */
const CPU_MS = 800;
/** 対局の始まりに、先手か後手かの知らせが消えるまで */
const INTRO_MS = 2400;

interface Props {
  start: Mode;
  tc: TimeControl;
  /** CPUが持つ色。なければ1台で2人対戦 */
  cpu?: Color;
  /** 続きから始める対局 */
  resume: LocalSession | null;
  profiles: Profiles;
  onExit: () => void;
  onRestart: () => void;
  onRules: () => void;
}

/** この端末だけで指す対局。相手はCPUか、いっしょに遊ぶ人 */
export function LocalGame({ start, tc, cpu, resume, profiles, onRestart, ...rest }: Props) {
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
    hot.session = { game: state, tc, cpu, clocks };
    return () => {
      hot.session = null;
    };
  }, [state, tc, cpu, clocks]);

  function play(move: Move, change?: Mode) {
    setState(playTurn(state, move, change));
    setClocks((c) => ({ ...c, [state.turn]: clockAfterTurn(tc, c[state.turn]) }));
  }
  useEffect(() => {
    if (over || state.turn !== cpu) return;
    const last = state.log.at(-1);
    const id = setTimeout(
      () => {
        const t = think(state);
        play(t.move, t.change);
      },
      !last ? INTRO_MS : last.change ? FLIP_MS + CPU_MS : CPU_MS,
    );
    return () => clearTimeout(id);
  }, [state]);

  // 1台で2人のときは、先手が手前に座る
  const near = cpu ? opposite(cpu) : state.first;
  const players = { [near]: profiles.me, [opposite(near)]: cpu ? cpuProfile(profiles.me) : profiles.guest } as Record<Color, Profile>;
  useSaveRecord(state, players, near);
  return (
    <GameScreen
      state={state}
      me={cpu ? near : null}
      players={players}
      clocks={clocks}
      tc={tc}
      onTurn={play}
      onResign={(color) => setState((s) => resign(s, color))}
      {...rest}
    >
      <button className="btn gold" onClick={onRestart}>
        もう一度
      </button>
    </GameScreen>
  );
}
