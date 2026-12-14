import { useEffect, useRef, useState } from 'react';
import { nextMode } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { challengeMove } from '../game/lab';
import { WEB_OPPONENT } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { alternatives, compareLines, nearest, LIMIT, type Review, type Lines } from './review';
import { RetryScreen, type Practice } from './RetryScreen';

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
  const cache = useRef(new Map<number, Lines>());
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const fork = data.forks[index]!;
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
  function select(at: number) {
    job.current?.abort();
    setIndex(at);
    setBusy(false);
    setError(false);
    setComplete(cache.current.has(at));
    setChoice('actual');
    setDepth(0);
    setLines(cache.current.get(at) ?? alternatives(data.forks[at]!));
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
        (s, signal) => challengeMove({ id: WEB_OPPONENT, sims:64 }, s, signal), setLines);
      if (ctrl.signal.aborted) return;
      cache.current.set(index,result);
      setComplete(true);
      setDepth(2);
    } catch {
      if (!ctrl.signal.aborted) setError(true);
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  if (retry) return <RetryScreen Game={Game} profiles={profiles} frame={frame} before={data.actual[fork.ply-1]!}
    near={data.near} onBack={() => setRetry(false)} />;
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
    {!complete && possible && <button className="btn gold" disabled={busy} onClick={start}>
      {busy ? t('両方の続きを読んでいます') : t('B40で両方の続きを5手読む')}
    </button>}
    {possible && <button className={'btn' + (complete ? ' gold' : '')} disabled={busy}
      onClick={() => setRetry(true)}>{t('B40と指し直す')}</button>}
    {error && <p role="alert" className="hint">{t('続きを読めませんでした。本譜と直後の盤面は比較できます。')}</p>}
    {possible && <p className="hint">{complete ? t('本譜は実際の対局です。変更と温存の続きは両側ともB40が指した一例です。') :
      t('AIは初回に約2.8MBを読み込みます。棋譜は送信しません。')}</p>}
  </div>;
}
