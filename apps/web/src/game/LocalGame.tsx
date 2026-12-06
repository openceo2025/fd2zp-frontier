import { useEffect, useRef, useState } from 'react';
import type { Color, GameState, Mode, Move } from '@three-rules/engine';
import { CHANGE_FROM, FIRST_COLOR, MODES, loseOnTime, newGame, opposite, playTurn, resign } from '@three-rules/engine';
import type { Profile, TimeControl } from '@three-rules/protocol';
import { clockAfterTurn, outOfTime } from '@three-rules/protocol';
import { type LocalSession, saveSession } from '../hot';
import { type Profiles, cpuProfile } from '../profile';
import { useSaveRecord } from '../records';
import { GameScreen } from './GameScreen';
import { Opening, TOSS_MS } from './Opening';
import { FLIP_MS } from './TileFlip';
import { loadCpuLevel, think } from './cpu';
import { t } from '../i18n';

/** CPUが指すまでの間。自分の指した手を見る時間をとる */
const CPU_MS = 800;
/** 対局の始まりに、先手か後手かの知らせが消えるまで */
const INTRO_MS = 2400;
/** 「ルールチェンジ解禁」の知らせを読む間 */
const UNLOCK_MS = 1400;
/** 先手のCPUが最初のルールを選ぶまでの間 */
const CHOOSE_MS = 1400;

interface Props {
  tc: TimeControl;
  /** 相手はCPUか。違えば1台で2人対戦 */
  cpu: boolean;
  /** 続きから始める対局 */
  resume: LocalSession | null;
  profiles: Profiles;
  onExit: () => void;
  onRestart: () => void;
  onRules: () => void;
}

/** この端末だけで指す対局。相手はCPUか、いっしょに遊ぶ人 */
export function LocalGame(props: Props) {
  const { cpu, resume, profiles } = props;
  const [nearFirst] = useState(() => Math.random() < 0.5);
  const [start, setStart] = useState<Mode | null>(resume?.game.modes[0] ?? null);
  const far = cpu ? cpuProfile(profiles.me) : profiles.guest;
  const cpuChooses = cpu && !nearFirst && !start;
  useEffect(() => {
    if (!cpuChooses) return;
    const id = setTimeout(() => setStart(MODES[Math.floor(Math.random() * MODES.length)]!), TOSS_MS + CHOOSE_MS);
    return () => clearTimeout(id);
  }, [cpuChooses]);

  if (!start) return <Opening near={profiles.me} far={far} nearFirst={nearFirst} shared={!cpu} onChoose={setStart} />;
  const first = FIRST_COLOR[start];
  return <Play {...props} start={start} near={resume?.near ?? (nearFirst ? first : opposite(first))} far={far} />;
}

function Play({
  start,
  near,
  far,
  tc,
  cpu,
  resume,
  profiles,
  onRestart,
  ...rest
}: Props & { start: Mode; near: Color; far: Profile }) {
  const [state, setState] = useState<GameState>(() => resume?.game ?? newGame(start));
  const [level] = useState(loadCpuLevel);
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

  // 時計は100ミリ秒ごとに動くので、残すのは手が進んだときと、画面を離れるときだけ
  const latest = useRef<LocalSession>(null!);
  latest.current = { game: state, tc, near, cpu, clocks };
  useEffect(() => {
    const save = () => saveSession(latest.current.game.result ? null : latest.current);
    save();
    addEventListener('pagehide', save);
    return () => removeEventListener('pagehide', save);
  }, [state]);
  useEffect(() => () => saveSession(null), []);

  function play(move: Move, change?: Mode) {
    setState(playTurn(state, move, change));
    setClocks((c) => ({ ...c, [state.turn]: clockAfterTurn(tc, c[state.turn]) }));
  }
  useEffect(() => {
    if (over || !cpu || state.turn === near) return;
    const last = state.log.at(-1);
    const id = setTimeout(
      () => {
        const turn = think(state, level);
        play(turn.move, turn.change);
      },
      !last ? INTRO_MS : CPU_MS + (last.change ? FLIP_MS : 0) + (state.log.length === CHANGE_FROM - 1 ? UNLOCK_MS : 0),
    );
    return () => clearTimeout(id);
  }, [state]);

  const players = { [near]: profiles.me, [opposite(near)]: far } as Record<Color, Profile>;
  useSaveRecord(state, players, near);
  return (
    <GameScreen
      state={state}
      me={cpu ? near : null}
      near={near}
      players={players}
      clocks={clocks}
      tc={tc}
      onTurn={play}
      onResign={(color) => setState((s) => resign(s, color))}
      {...rest}
    >
      <button className="btn gold" onClick={onRestart}>
        {t('もう一度')}
      </button>
    </GameScreen>
  );
}
