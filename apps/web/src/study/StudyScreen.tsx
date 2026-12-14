import { lazy, Suspense, useMemo, useState } from 'react';
import { type Edition, nextMode } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { tree, type Example } from './read';
import reference from './reference.json';
import { MateScreen } from './MateScreen';
import { DuelScreen } from './DuelScreen';
import { DeadlineScreen } from './DeadlineScreen';

const PuzzlesScreen = lazy(() => import('./PuzzlesScreen').then(m => ({default:m.PuzzlesScreen})));
const TempoScreen = lazy(() => import('./TempoScreen').then(m => ({default:m.TempoScreen})));

interface Props {
  profiles: Profiles;
  exercise?: 'duel' | 'deadline' | 'puzzles' | 'tempo';
  problem?: string|null;
  onBack: () => void;
}
type Pick = 'change' | 'keep';
interface Pack { edition?: Edition; cases: Example[] }
const packs: Pack[] = [{ cases: reference.cases }];
const empty = new Set<number>();
const tc = TIME_CONTROLS[1]!.tc;
const actions: Pick[] = ['change','keep'];
const name = (key: Pick) => key === 'change' ? t('今、変える') : t('温存する');

export function StudyScreen({ profiles, onBack, exercise, problem }: Props) {
  const [group,setGroup] = useState(0);
  const [index,setIndex] = useState(0);
  const [pick,setPick] = useState<Pick|null>(null);
  const [choice,setChoice] = useState<Pick>('change');
  const [ply,setPly] = useState(0);
  const [training,setTraining] = useState(0);
  const [rules,setRules] = useState(false);
  const [mate,setMate] = useState(false);
  const [takeOver,setTakeOver] = useState(exercise==='duel');
  const [deadline,setDeadline] = useState(exercise==='deadline');
  const [puzzles,setPuzzles] = useState(exercise==='puzzles');
  const [tempo,setTempo] = useState(exercise==='tempo');
  const pack = packs[group]!;
  const sample = pack.cases[index]!;
  const data = useMemo(() => tree(sample, pack.edition), [sample,pack.edition]);
  const { position, actor } = data;
  const line = data[choice];
  const end = line.length-1;
  const cursor = Math.min(ply,end);
  const frame = pick ? line[cursor]! : position;
  const last = frame.log.at(-1)!;
  const version = pack.edition ? t('試験版') : 'v1.3';
  function select(which: Pick) {
    setPick((p) => p ?? which);
    setChoice(which);
    setPly((n) => pick && n === end ? data[which].length-1 : Math.min(n,data[which].length-1));
  }
  function switchExample(i: number) {
    setIndex(i);
    setPick(null);
    setChoice('change');
    setPly(0);
  }
  if (puzzles) return <Suspense fallback={<div className="page"><PageHead title={t('実戦の3手詰め')} onBack={()=>setPuzzles(false)} /></div>}>
    <PuzzlesScreen profiles={profiles} onBack={() => setPuzzles(false)} problem={problem} />
  </Suspense>;
  if (tempo) return <Suspense fallback={<div className="page"><PageHead title={t('切るか、待つか')} onBack={()=>setTempo(false)} /></div>}>
    <TempoScreen profiles={profiles} onBack={() => setTempo(false)} problem={problem} />
  </Suspense>;
  if (deadline) return <DeadlineScreen onBack={() => setDeadline(false)} />;
  if (mate) return <MateScreen onBack={() => setMate(false)} />;
  if (takeOver) return <DuelScreen profiles={profiles} onBack={() => setTakeOver(false)} onAnswer={() => setMate(true)} />;
  const help=rules && <RulesScreen edition={pack.edition} onClose={() => setRules(false)} />;
  if (training) return <>
    <LocalGame key={training} edition={pack.edition} tc={tc} profiles={profiles} cpu practice
      resume={{ game: line[0]!, cpu: true, tc, near: actor, clocks: { W: tc.base, B: tc.base } }}
      onExit={() => setTraining(0)} onRestart={() => setTraining((p) => p+1)} onRules={() => setRules(true)} />
    {help}
  </>;
  return <>
    <div className="page trial-study" inert={rules} aria-hidden={rules}>
      <PageHead title={t('切り札の研究')} onBack={onBack} />
      <div className="study-exercises">
        <button className="study-duel-link" onClick={() => setTakeOver(true)}>{t('黒でAIに挑む')}</button>
        <button className="study-puzzle-link" onClick={() => setPuzzles(true)}>{t('実戦の3手詰め　100問')}</button>
        <button className="study-mate-link" onClick={() => setMate(true)}>{t('王を継ぐ3手詰め')}</button>
        <button className="study-due-link" onClick={() => setDeadline(true)}>{t('35手目の罠')}</button>
        <button className="study-tempo-link" onClick={() => setTempo(true)}>{t('切るか、待つか　18問')}</button>
      </div>
      <div className="study-nav">
        <button aria-label={t('前の局面')} onClick={() => switchExample((index+pack.cases.length-1)%pack.cases.length)}>‹</button>
        <span>{version}　{index+1} / {pack.cases.length}</span>
        {packs.length > 1 && <button onClick={() => { setGroup((group+1)%packs.length); switchExample(0); }}>
          {pack.edition ? 'v1.3' : t('試験版')}
        </button>}
        <button className="text-btn" onClick={() => setRules(true)}>{t('ルール')}</button>
        <button aria-label={t('次の局面')} onClick={() => switchExample((index+1)%pack.cases.length)}>›</button>
      </div>
      <div className="study-title" aria-live="polite">
        <strong>{MODE_LABEL[frame.mode]}　{t('{n}手目', { n: last.ply })}　{COLOR_LABEL[last.color]} {t(last.text)}</strong>
        {!pick ? <p>{t('あなたは{side}。今の手で{mode}に変えますか？',
          { side: COLOR_LABEL[actor], mode: MODE_LABEL[nextMode(position)!] })}</p>
          : <p>{frame.result ? t('{outcome}・{reason}', { outcome: frame.result.winner === actor ? t('勝ち') : t('負け'),
              reason: REASON_LABEL[frame.result.reason] })
            : t('分岐から{n}手　次は{side}', { n: cursor, side: COLOR_LABEL[frame.turn] })}</p>}
      </div>
      <div className="study-board" inert>
        <Board key={index + ':' + group + ':' + choice} board={frame.board} mode={frame.mode} flip={actor==='B'}
          marks={{ selected: null, targets: empty, showTargets: false, last: last.squares, check: null }} onTap={() => {}} />
      </div>
      <div className="btn-row study-path">
        {actions.map((k) => <button key={k} aria-pressed={!!pick && k===choice}
          className={'btn' + (pick && k===choice ? ' on' : '')} onClick={() => select(k)}>{name(k)}</button>)}
      </div>
      {!pick ? (
        <p className="hint">{t('先に自分で選び、そのあと二つの続きを見比べられます。成績には残りません。')}</p>
      ) : <>
        <div className="study-stops">
          {[0,2,3,5,end].map((n,i) => (
            <button key={i} aria-pressed={n===cursor} onClick={() => setPly(n)}>
              {i===0 ? t('直後') : i===4 ? t('終局') : t('{n}手', { n })}
            </button>
          ))}
        </div>
        <div className="study-steps">
          <button disabled={!cursor} aria-label={t('1手戻る')} onClick={() => setPly(cursor-1)}>−</button>
          <input type="range" min={0} max={end} value={cursor} aria-label={t('分岐後の手数')}
            onChange={(e) => setPly(e.target.valueAsNumber)} />
          <button disabled={cursor===end} aria-label={t('1手進む')} onClick={() => setPly(cursor+1)}>＋</button>
        </div>
        <div className="study-notes">
          <p>{t('最初の選択　{pick}', { pick: name(pick) })}</p>
          {frame.result && <>
            <p>{t('元のAIの選択　{pick}', { pick: name(sample.recordedChange ? 'change':'keep') })}</p>
            <p>{t('指し直して勝った選択　{pick}', { pick: name(sample.changeWon ? 'change':'keep') })}</p>
          </>}
          <button className="btn gold" onClick={() => setTraining(1)}>{t('この選択の直後からCPUと指す')}</button>
          <p className="hint">{t('相手は端末のCPUです。AI同士の続きとは違う手を指すことがあります。')}</p>
        </div>
      </>}
      <p className="hint">{t('AIの実戦から、選択によって指し直しの勝敗が分かれた局面を選びました。どちらも一例です。')}</p>
    </div>
    {help}
  </>;
}
