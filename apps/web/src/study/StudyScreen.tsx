import { lazy, Suspense, useMemo, useState } from 'react';
import { BETA1_ID, type Edition, nextMode } from '@three-rules/engine';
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
import trialOne from './frontier-b1.json';
import { StudyIndex, type StudyTarget } from './StudyIndex';
import { MateScreen } from './MateScreen';
import { DuelScreen } from './DuelScreen';
import { DeadlineScreen } from './DeadlineScreen';

const PuzzlesScreen = lazy(() => import('./PuzzlesScreen').then(m => ({default:m.PuzzlesScreen})));
const TempoScreen = lazy(() => import('./TempoScreen').then(m => ({default:m.TempoScreen})));
const InitialScreen = lazy(() => import('./InitialScreen').then(m => ({default:m.InitialScreen})));
const FiveScreen = lazy(() => import('./FiveScreen').then(m => ({default:m.FiveScreen})));
const CaptureScreen = lazy(() => import('./CaptureScreen').then(m => ({default:m.CaptureScreen})));
const DoubleScreen = lazy(() => import('./DoubleScreen').then(m => ({default:m.DoubleScreen})));
const FindScreen = lazy(() => import('./FindScreen').then(m => ({default:m.FindScreen})));
const ShoreScreen = lazy(() => import('./ShoreScreen').then(m => ({default:m.ShoreScreen})));
const ForkScreen = lazy(() => import('./ForkScreen').then(m => ({default:m.ForkScreen})));
const HoldScreen = lazy(() => import('./HoldScreen').then(m => ({default:m.HoldScreen})));
const FortressScreen = lazy(() => import('./FortressScreen').then(m => ({default:m.FortressScreen})));
const ElevenScreen = lazy(() => import('./ElevenScreen').then(m => ({default:m.ElevenScreen})));
const OneScreen = lazy(() => import('./OneScreen').then(m => ({default:m.OneScreen})));
const D7Screen = lazy(() => import('./D7Screen').then(m => ({default:m.D7Screen})));
const EvenScreen = lazy(() => import('./EvenScreen').then(m => ({default:m.EvenScreen})));
const KindPairScreen = lazy(() => import('./KindPairScreen').then(m => ({default:m.KindPairScreen})));
const CourseScreen = lazy(() => import('./CourseScreen').then(m => ({default:m.CourseScreen})));
const QueensScreen = lazy(() => import('./QueensScreen').then(m=>({default:m.QueensScreen})));
const TrialRoom = lazy(() => import('./TrialRoom').then(m=>({default:m.TrialRoom})));
const ChooseKingScreen = lazy(() => import('./ChooseKingScreen').then(m=>({default:m.ChooseKingScreen})));
const TurningScreen = lazy(() => import('./TurningScreen').then(m=>({default:m.TurningScreen})));
const DiscsScreen = lazy(() => import('./DiscsScreen').then(m=>({default:m.DiscsScreen})));
const SpotScreen = lazy(() => import('./SpotScreen').then(m => ({default:m.SpotScreen})));

// 公開した番号と問題番号の組は配信後も固定する。
const exercises=['duel','deadline','puzzles','tempo','branches','initial','five','guard','capture','double','find','versus','shore','both','hold','fortress','eleven','one','d7','even','spot','course','kindPair','discs','turning','chooseKing','trialRoom','queens'] as const;
export type StudyExercise=(typeof exercises)[number];
export function studyExercise(raw:string|null) {
  return raw && /^[1-9]\d*$/.test(raw) ? exercises[Number(raw)-1] : undefined;
}

interface Props {
  profiles: Profiles;
  exercise?: StudyExercise | 'index';
  problem?: string|null;
  onBack: () => void;
}
type Pick = 'change' | 'keep';
interface Pack { name:string; edition?: Edition; cases: Example[] }
const packs: Pack[] = [{name:'β1',edition:BETA1_ID,cases:trialOne.cases},{name:'v1.3',cases:reference.cases}];
const stops = [2,3,5];
type Guess = Pick | 'unknown';
const empty = new Set<number>();
const tc = TIME_CONTROLS[1]!.tc;
const actions: Pick[] = ['change','keep'];
const name = (key: Pick) => key === 'change' ? t('今、変える') : t('温存する');

export function StudyScreen({ profiles, onBack, exercise, problem }: Props) {
  const [group,setGroup] = useState(0);
  const [index,setIndex] = useState(() => {
    const n = Number(problem);
    return exercise==='branches' && Number.isInteger(n) && n>=1 && n<=packs[0]!.cases.length ? n-1 : 0;
  });
  const [guesses,setGuesses] = useState<Record<number,Guess>>({});
  const [seen,setSeen] = useState(0);
  const [pick,setPick] = useState<Pick|null>(null);
  const [choice,setChoice] = useState<Pick>('change');
  const [ply,setPly] = useState(0);
  const [training,setTraining] = useState(0);
  const [rules,setRules] = useState(false);
  const [mate,setMate] = useState(false);
  const [section,setSection] = useState<StudyTarget|'index'>(exercise??'index');
  const [previous,remember] = useState<StudyTarget>();
  const backToStudy = () => {
    if (section!=='index') remember(section);
    setSection('index');
  };
  const number = exercise===section ? problem : undefined;
  const pack = packs[group]!;
  const sample = pack.cases[index]!;
  const data = useMemo(() => tree(sample, pack.edition), [sample,pack.edition]);
  const { position, actor } = data;
  const line = data[choice];
  const end = line.length-1;
  const cursor = Math.min(ply,end);
  const frame = pick ? line[cursor]! : position;
  const last = frame.log.at(-1)!;
  const version = pack.name;
  const otherPack = (group+1)%packs.length;
  const guessName = (g: Guess) => g==='unknown' ? t('まだ不明') : name(g);
  function go(n:number) {
    setSeen(v=>Math.max(n,v));
    setPly(n);
  }
  function select(which: Pick) {
    setPick((p) => p ?? which);
    setChoice(which);
    go(pick && ply === end ? data[which].length-1 : Math.min(ply,data[which].length-1));
  }
  function switchExample(i: number) {
    setIndex(i);
    setPick(null);
    setChoice('change');
    setPly(0);
    setGuesses({});
    setSeen(0);
  }
  if (section==='index') return <StudyIndex position={position} actor={actor} version={version}
    current={index+1} open={setSection} last={previous} onBack={onBack} />;
  if (section==='mate') return <MateScreen onBack={backToStudy} />;
  if (section==='hold') return <Suspense fallback={<div className="page"><PageHead title={t('65手目のジョーカー')} onBack={backToStudy} /></div>}>
    <HoldScreen onBack={backToStudy}/>
  </Suspense>;
  if (section==='deadline') return <DeadlineScreen onBack={backToStudy} />;
  if (section!=='duel' && section!=='branches') {
    const Component={
      initial:InitialScreen,guard:InitialScreen,five:FiveScreen,puzzles:PuzzlesScreen,tempo:TempoScreen,
      capture:CaptureScreen,double:DoubleScreen,find:FindScreen,versus:DoubleScreen,shore:ShoreScreen,
      both:ForkScreen,fortress:FortressScreen,eleven:ElevenScreen,one:OneScreen,d7:D7Screen,even:EvenScreen,spot:SpotScreen,course:CourseScreen,kindPair:KindPairScreen,discs:DiscsScreen,turning:TurningScreen,chooseKing:ChooseKingScreen,trialRoom:TrialRoom,queens:QueensScreen,
    }[section];
    return <Suspense fallback={<div className="page"><PageHead title={t('切り札の研究')} onBack={backToStudy} /></div>}>
      <Component profiles={profiles} onBack={backToStudy} problem={number} defend={section==='guard'} versus={section==='versus'} />
    </Suspense>;
  }
  if (mate) return <MateScreen onBack={() => setMate(false)} />;
  if (section==='duel') return <DuelScreen profiles={profiles} onBack={backToStudy} onAnswer={() => setMate(true)} />;
  const help=rules && <RulesScreen edition={pack.edition} onClose={() => setRules(false)} />;
  if (training) return <>
    <LocalGame key={training} edition={pack.edition} tc={tc} profiles={profiles} cpu practice
      resume={{ game: line[0]!, cpu: true, tc, near: actor, clocks: { W: tc.base, B: tc.base } }}
      onExit={() => setTraining(0)} onRestart={() => setTraining((p) => p+1)} onRules={() => setRules(true)} />
    {help}
  </>;
  return <>
    <div className="page trial-study" inert={rules} aria-hidden={rules}>
      <PageHead title={t('切り札の研究')} onBack={backToStudy} />
      <div className="study-nav">
        <button aria-label={t('前の局面')} onClick={() => switchExample((index+pack.cases.length-1)%pack.cases.length)}>‹</button>
        <span>{version}　{index+1} / {pack.cases.length}</span>
        {packs.length > 1 && <button className="switch-study" onClick={() => { setGroup(otherPack); switchExample(0); }}>
          {packs[otherPack]!.name}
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
            <button key={i} aria-pressed={n===cursor} onClick={() => go(n)}>
              {i===0 ? t('直後') : i===4 ? t('終局') : t('{n}手', { n })}
            </button>
          ))}
        </div>
        <div className="study-steps">
          <button disabled={!cursor} aria-label={t('1手戻る')} onClick={() => go(cursor-1)}>−</button>
          <input type="range" min={0} max={end} value={cursor} aria-label={t('分岐後の手数')}
            onChange={(e) => go(e.target.valueAsNumber)} />
          <button disabled={cursor===end} aria-label={t('1手進む')} onClick={() => go(cursor+1)}>＋</button>
        </div>
        <div className="study-notes">
          <p>{t('最初の選択　{pick}', { pick: name(pick) })}</p>
          {stops.includes(cursor) && !frame.result && cursor>=seen && seen<Math.min(data.keep.length,data.change.length)-1 &&
            <div className="study-guess">
              <p>{t('両方を見比べて、今ならどちらを選ぶ？')}</p>
              <div className="study-stops">
                {(['change','keep','unknown'] as const).map(g=>
                  <button key={g} aria-pressed={guesses[cursor]===g}
                    onClick={()=>setGuesses(v=>({...v,[cursor]:g}))}>
                    {g==='change' ? t('変更') : g==='keep' ? t('温存') : t('まだ不明')}
                  </button>)}
              </div>
              <p className="hint">{t('任意のメモです。次の問題に移ると消えます。')}</p>
            </div>}
          {stops.some(n=>guesses[n]) && <p className="study-reading">
            {stops.filter(n=>guesses[n]).map(n=>
              <span key={n}>{t('{n}手後',{n})}　{guessName(guesses[n]!)}</span>)}
          </p>}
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
