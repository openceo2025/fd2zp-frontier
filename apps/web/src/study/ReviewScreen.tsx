import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { nextMode } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { challengeMove } from '../game/lab';
import { WEB_OPPONENT, WEB_LARGE, type LocalModel } from '../game/portable';
import { ModelPicker } from '../components/ModelPicker';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { alternatives, compareLines, firstDifference, nearest, LIMIT, type Review, type Lines } from './review';
import { RetryScreen, type Practice } from './RetryScreen';
import { ShortWinScreen } from './ShortWinScreen';
import { playable } from './one';
import { windows } from './even';
import { discFrames } from './discs';

const OneScreen = lazy(() => import('./OneScreen').then(m=>({default:m.OneScreen})));
const EvenScreen = lazy(() => import('./EvenScreen').then(m=>({default:m.EvenScreen})));
const DiscsScreen = lazy(() => import('./DiscsScreen').then(m=>({default:m.DiscsScreen})));
const SpotScreen = lazy(() => import('./SpotScreen').then(m=>({default:m.SpotScreen})));

const none = new Set<number>();
const actions = ['actual','change','keep'] as const;
type Action = typeof actions[number];

export function ReviewScreen({ data, cursor, onBack, Game, profiles }: Practice & { data: Review; cursor?: number; onBack: () => void }) {
  const [index, setIndex] = useState(() => nearest(data, cursor));
  const [choice, setChoice] = useState<Action>('actual');
  const [depth, setDepth] = useState(0);
  const [lines,setLines] = useState(() => alternatives(data.forks[index]!));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const [complete,setComplete] = useState(false);
  const [retry,setRetry] = useState(false);
  const [verify,setVerify] = useState(false);
  const [discs,setDiscs] = useState(false);
  const endgames=discFrames(data.actual);
  const [spot,setSpot] = useState(false);
  const [one,setOne] = useState(false);
  const [even,setEven] = useState(false);
  const replays=windows(data.actual);
  const [model,setModel] = useState<LocalModel>(WEB_OPPONENT);
  const cache = useRef(new Map<string, Lines>());
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const fork = data.forks[index]!;
  const other = model===WEB_OPPONENT ? WEB_LARGE : WEB_OPPONENT;
  const comparison = cache.current.get(other+index);
  const paired = complete && comparison && choice!=='actual';
  const difference = choice!=='actual' && paired ? firstDifference(lines[choice],comparison[choice]) : null;
  const line = choice === 'actual' ? data.actual.slice(fork.ply, fork.ply + LIMIT + 1) : lines[choice];
  const n = Math.min(depth, line.length - 1);
  const frame = line[n]!;
  const last = frame.log.at(-1)!;
  const possible = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';
  const labels = { actual: t('本譜'), change: t('今、変える'), keep: t('温存する') };
  const title = (idx: number) => {
    const f = data.forks[idx]!;
    return t('{n}手目', { n:f.ply }) + '　' + COLOR_LABEL[f.actor] + ' ' +
      t(f.position.log.at(-1)!.text) + '　' + (f.changed ? t('変更') : t('温存'));
  };
  function select(at: number, selected = model) {
    job.current?.abort();
    setModel(selected);
    setIndex(at);
    setBusy(false);
    setError(false);
    const stored = cache.current.get(selected+at);
    setComplete(!!stored);
    if (index!==at) setChoice('actual');
    if (!stored || index!==at) setDepth(0);
    setLines(stored ?? alternatives(data.forks[at]!));
  }
  async function start() {
    job.current?.abort();
    const ctrl = new AbortController();
    job.current = ctrl;
    setError(false);
    setBusy(true);
    if (choice === 'actual') setChoice(fork.changed ? 'keep' : 'change');
    setDepth(0);
    try {
      const result = await compareLines(fork, ctrl.signal,
        (s, signal) => challengeMove({ id: model, sims:64 }, s, signal), setLines);
      if (ctrl.signal.aborted) return;
      cache.current.set(model+index,result);
      setComplete(true);
      setDepth(2);
    } catch {
      if (!ctrl.signal.aborted) setError(true);
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  if (even) return <Suspense fallback={<div className="page"><PageHead title={t('切り返しを指し比べる')} onBack={()=>setEven(false)} /></div>}>
    <EvenScreen profiles={profiles} source={replays} onBack={()=>setEven(false)}/>
  </Suspense>;
  if (one) return <Suspense fallback={<div className="page"><PageHead title={t('一手でAIに挑む')} onBack={()=>setOne(false)} /></div>}>
    <OneScreen source={data.actual} cursor={fork.ply-1} onBack={()=>setOne(false)}/>
  </Suspense>;
  if (retry) return <RetryScreen Game={Game} profiles={profiles} frame={frame} before={data.actual[fork.ply-1]!}
    near={data.near} initialModel={model} onBack={() => setRetry(false)} />;
  if (discs && endgames.length) return <Suspense fallback={<div className="page"><PageHead title={t('一手のすき')} onBack={()=>setDiscs(false)} /></div>}>
    <DiscsScreen profiles={profiles} source={endgames} history={data.actual} onBack={()=>setDiscs(false)}/>
  </Suspense>;
  if (spot) return <Suspense fallback={<div className="page"><PageHead title={t('切り札で3手勝ち')} onBack={()=>setSpot(false)} /></div>}>
    <SpotScreen source={data.actual} cursor={fork.ply-1} onBack={()=>setSpot(false)}/>
  </Suspense>;
  if (verify) return <ShortWinScreen s={fork.position} near={data.near}
    initial={choice === 'actual' ? fork.changed ? 'change' : 'keep' : choice} onBack={()=>setVerify(false)} />;
  return <div className="page trial-study trial-fork">
    <PageHead title={t('切り札を振り返る')} onBack={onBack} />
    <nav className="study-nav">
      <button disabled={!index} aria-label={t('前の局面')} onClick={() => select(index-1)}>‹</button>
      <select aria-label={t('切り札を使えた手')} value={index} onChange={e => select(Number(e.target.value))}>
        {data.forks.map((v,i) => <option value={i} key={v.ply}>{title(i)}</option>)}
      </select>
      <button disabled={index === data.forks.length-1} aria-label={t('次の局面')} onClick={() => select(index+1)}>›</button>
    </nav>
    <div className="study-title" aria-live="polite">
      <strong>{MODE_LABEL[fork.position.mode]} → {MODE_LABEL[nextMode(fork.position)!]}　{labels.actual}　{fork.changed ? t('変更') : t('温存')}</strong>
      <p>{MODE_LABEL[frame.mode]}　{n ? t('{n}手後', { n }) : t('直後')}　{COLOR_LABEL[last.color]} {t(last.text)}</p>
    </div>
    <div className="study-board" inert>
      <Board key={index + choice + n} board={frame.board} mode={frame.mode} flip={data.near === 'B'}
        marks={{ selected:null, targets:none, showTargets:false, last:last.squares, check:null }} onTap={() => {}} />
    </div>
    <div className="btn-row study-path">
      {actions.map(a => <button className="btn" key={a} aria-pressed={a === choice} onClick={() => setChoice(a)}>{labels[a]}</button>)}
    </div>
    <div className="study-stops">
      {Array.from({length:LIMIT+1}, (_,i) =>
        <button key={i} aria-pressed={n===i} disabled={i>=line.length}
          onClick={() => setDepth(i)}>{i ? t('{n}手', {n:i}) : t('直後')}</button>)}
    </div>
    <div className="fork-note" aria-live="polite">
      {frame.result ? <p>{frame.result.winner ? t('{color}の勝ち', { color:COLOR_LABEL[frame.result.winner] }) : t('引き分け')}
        ・{REASON_LABEL[frame.result.reason]}</p>
        : choice==='actual' && fork.ply+n===data.actual.length-1 ? <p>{t('本譜はここまで')}</p>
        : <p>{t('次は{side}', {side: COLOR_LABEL[frame.turn]})}</p>}
    </div>
    {typeof Worker !== 'undefined' && <button className="btn short-start" disabled={busy}
      onClick={()=>setVerify(true)}>{t('両方の勝ち筋を5手まで調べる')}</button>}
    {typeof Worker !== 'undefined' && <button className="btn" disabled={busy}
      onClick={()=>setSpot(true)}>{t('着手前から3手勝ちを探す')}</button>}
    {endgames.length>0&&<button className="btn" disabled={busy}
      onClick={()=>setDiscs(true)}>{t('この対局のリバーシ終盤を読み切る')}</button>}
    {possible&&playable(data.actual[fork.ply-1]!)&&<button className="btn" disabled={busy}
      onClick={()=>setOne(true)}>{t('この棋譜で一手勝負')}</button>}
    {possible&&replays.length>0&&<button className="btn" disabled={busy}
      onClick={()=>setEven(true)}>{t('この棋譜で早い切り返しを試す')}</button>}
    {possible && <ModelPicker model={model} disabled={busy} onChange={value=>select(index,value)} />}
    {paired && (difference!==null ? <button className="btn" onClick={()=>setDepth(difference)}>
      {t('2つのAIが初めて違う手を選んだ{n}手後へ',{n:difference})}
    </button> : <p className="hint">{t('ここまで2つのAIは同じ手順です。')}</p>)}
    {!complete && possible && <button className="btn gold" disabled={busy} onClick={start}>
      {busy ? t('両方の続きを読んでいます') : t('{model}で両方の続きを5手読む',{model})}
    </button>}
    {possible && <button className={'btn' + (complete ? ' gold' : '')} disabled={busy}
      onClick={() => setRetry(true)}>{t('{model}と指し直す',{model})}</button>}
    {error && <p role="alert" className="hint">{t('続きを読めませんでした。本譜と直後の盤面は比較できます。')}</p>}
    {possible && <p className="hint">{complete ? t('本譜は実際の対局です。変更と温存の続きは両側とも{model}が指した一例です。',{model}) :
      model===WEB_LARGE ? t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')
        : t('AIは初回に約2.8MBを読み込みます。棋譜は送信しません。')}</p>}
  </div>;
}
