import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Color, GameState, Mode, Move } from '@three-rules/engine';
import { FIRST_COLOR, MODES, loseOnTime, newGame, opposite, playQuietKing, playTurn, resign } from '@three-rules/engine';
import type { Profile, TimeControl } from '@three-rules/protocol';
import { clockAfterTurn, outOfTime } from '@three-rules/protocol';
import { type LocalSession, saveSession } from '../hot';
import { type Profiles, cpuProfile } from '../profile';
import { useSaveRecord } from '../records';
import { GameScreen } from './GameScreen';
import { Opening, TOSS_MS } from './Opening';
import { FLIP_MS } from './TileFlip';
import { loadCpuLevel, think } from './cpu';
import { challengeMove, type Challenge } from './lab';
import { t } from '../i18n';
import { review } from '../study/review';
import { ReviewScreen } from '../study/ReviewScreen';
import { ReviewButton } from '../online/ReviewButton';
import type { GameServer } from '../online/useServer';
import { localStudy } from './share';

/** CPUが指すまでの間。自分の指した手を見る時間をとる */
const CPU_MS = 800;
/** 対局の始まりに、先手か後手かの知らせが消えるまで */
const INTRO_MS = 2400;
/** 先手のCPUが最初のルールを選ぶまでの間 */
const CHOOSE_MS = 1400;

interface Props {
  studyServer?: GameServer;
  edition: GameState['edition'];
  practice?: boolean;
  studyResult?: (game: GameState) => ReactNode;
  challenge?: Challenge;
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
  if (cpu && props.challenge) far.name = 'AI ' + props.challenge.id + ' · ' + props.challenge.sims;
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
  studyServer,
  start,
  edition,
  practice,
  studyResult,
  challenge,
  near,
  far,
  tc,
  cpu,
  resume,
  profiles,
  onRestart,
  ...rest
}: Props & { start: Mode; near: Color; far: Profile }) {
  const [state, setState] = useState<GameState>(() => resume?.game ?? newGame(start, edition));
  const [level] = useState(loadCpuLevel);
  const [clocks, setClocks] = useState<Record<Color, number>>(resume?.clocks ?? { W: tc.base, B: tc.base });
  const over = state.stage === 'over';
  const [failed,setFailed] = useState(false);
  const canReview = !!(studyServer && challenge && cpu && !practice && !resume && edition);
  const [studyId] = useState(() => {
    if (!canReview) return 0;
    const bits = crypto.getRandomValues(new Uint16Array(3));
    return bits.reduce((n,digit) => n * 65536 + digit, 0);
  });
  const elapsed = useRef<number[]>([]);
  const interrupted = useRef(false);
  useEffect(() => {
    if (!canReview || over) return;
    const mark = () => { if (document.hidden) interrupted.current = true; };
    mark();
    document.addEventListener('visibilitychange',mark);
    return () => document.removeEventListener('visibilitychange',mark);
  }, [canReview,over]);

  useEffect(() => {
    if (over || failed) return;
    const color = state.turn;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      // 画面を閉じていた時間は引かない
      const dt = Math.min(1_000, now - last);
      if (canReview) {
        if (dt === 1000) interrupted.current = true;
        const ply = state.log.length;
        elapsed.current[ply] = (elapsed.current[ply] ?? 0) + dt;
      }
      last = now;
      setClocks((c) => ({ ...c, [color]: c[color] - dt }));
    }, 100);
    return () => clearInterval(id);
  }, [state.turn, state.log.length, over, failed, canReview]);

  const flagged = !over && outOfTime(tc, clocks[state.turn]);
  useEffect(() => {
    if (flagged) setState((s) => (s.result ? s : loseOnTime(s, s.turn)));
  }, [flagged]);

  // 時計は100ミリ秒ごとに動くので、残すのは手が進んだときと、画面を離れるときだけ
  const latest = useRef<LocalSession>(null!);
  latest.current = { game: state, tc, near, cpu, clocks, challenge };
  useEffect(() => {
    if (practice) return;
    const save = () => saveSession(latest.current.game.result ? null : latest.current);
    save();
    addEventListener('pagehide', save);
    return () => removeEventListener('pagehide', save);
  }, [state, practice]);
  useEffect(() => () => { if (!practice) saveSession(null); }, [practice]);

  function play(move: Move, change?: Mode, alternate?: boolean) {
    setState(alternate && practice && change === 'chess' ? playQuietKing(state, move) : playTurn(state, move, change));
    setClocks((c) => ({ ...c, [state.turn]: clockAfterTurn(tc, c[state.turn]) }));
  }
  useEffect(() => {
    if (over || !cpu || state.turn === near || failed) return;
    const last = state.log.at(-1);
    const ctrl = new AbortController();
    const id = setTimeout(
      () => {
        if (challenge) {
          challengeMove(challenge, state, ctrl.signal).then((next) => {
            if (ctrl.signal.aborted) return;
            setState((s) => s === state ? next : s);
            setClocks((c) => ({ ...c, [state.turn]: clockAfterTurn(tc,c[state.turn]) }));
          }, () => { if (!ctrl.signal.aborted) setFailed(true); });
          return;
        }
        const turn = think(state, level);
        play(turn.move, turn.change);
      },
      !last ? INTRO_MS : CPU_MS + (last.change ? FLIP_MS : 0),
    );
    return () => { ctrl.abort(); clearTimeout(id); };
  }, [state, failed]);

  const players = { [near]: profiles.me, [opposite(near)]: far } as Record<Color, Profile>;
  useSaveRecord(state, players, near, !practice);
  const [studying, setStudying] = useState(false);
  const study = useMemo(() => canReview && over && challenge
    ? localStudy(state, near, challenge, tc, elapsed.current, interrupted.current)
    : undefined, [canReview,over,challenge,state,near,tc]);
  const data = useMemo(() => over && !practice && state.edition
    ? review(state, near, state.log.map(e => ({ move:e.move, change:e.change?.to })))
    : null, [state, near, over, practice]);
  if (studying && data) return <ReviewScreen data={data} Game={LocalGame} profiles={profiles} onBack={() => setStudying(false)} />;
  return (
    <>
    <GameScreen
      state={state}
      me={cpu ? near : null}
      near={near}
      players={players}
      clocks={clocks}
      tc={tc}
      onTurn={play}
      onResign={(color) => setState((s) => resign(s, color))}
      practice={practice}
      {...rest}
    >
      {data && <button className="btn" onClick={() => setStudying(true)}>{t('切り札を振り返る')}</button>}
      {study && studyServer && <ReviewButton study={study} server={studyServer} state={state} at={studyId} />}
      {practice && over && studyResult?.(state)}
      <button className="btn gold" onClick={onRestart}>
        {t('もう一度')}
      </button>
    </GameScreen>
    {failed && !over && <div className="backdrop top trial-overlay">
      <div className="panel sheet trial-review" role="alertdialog" aria-modal="true">
        <p>{t('対局AIの応答がありません。時計を止めました。')}</p>
        <button className="btn gold" onClick={() => setFailed(false)}>{t('もう一度試す')}</button>
        <button className="btn" onClick={rest.onExit}>{t(practice ? '研究に戻る' : 'トップに戻る')}</button>
      </div>
    </div>}
    </>
  );
}
