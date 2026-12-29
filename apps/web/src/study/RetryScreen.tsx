import { useEffect, useRef, useState } from 'react';
import { trialSettings, type Color, type GameState } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import type { LocalGame } from '../game/LocalGame';
import { warm, type Challenge } from '../game/lab';
import { WEB_OPPONENT, WEB_LARGE, portableRules, type LocalModel } from '../game/portable';
import { ModelPicker } from '../components/ModelPicker';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';

export interface Practice {
  Game: typeof LocalGame;
  profiles: Profiles;
}

interface Props extends Practice {
  initialModel?: LocalModel;
  initialSims?: Challenge['sims'];
  frame: GameState;
  before?: GameState;
  near: Color;
  onBack: () => void;
}
const tc = TIME_CONTROLS[1]!.tc;
const none = new Set<number>();
const strengths = [8, 64, 256] as const;

/** 終局後の検討専用。実戦の時計を引き継がず、本譜のゲームと分けて扱う。 */
export function RetryScreen({ Game, profiles, frame, before, near, onBack, initialModel, initialSims }: Props) {
  const [rewind, setRewind] = useState(!!frame.result);
  const [side, setSide] = useState(near);
  const [sims, setSims] = useState<Challenge['sims']>(initialSims ?? 64);
  const [model, setModel] = useState<LocalModel>(initialModel ?? WEB_OPPONENT);
  const [status, setStatus] = useState<'ready'|'waiting'|'error'>('ready');
  const [round, setRound] = useState(0);
  const [help, setHelp] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const start = rewind && before ? before : frame;
  const challenge = { id: model, sims };
  const busy = status === 'waiting';
  async function begin() {
    job.current?.abort();
    const ctrl = new AbortController();
    job.current = ctrl;
    setStatus('waiting');
    try {
      const rule = trialSettings(start.edition);
      await warm(challenge, ctrl.signal, rule ? portableRules(rule,start.log.length) : false);
      if (ctrl.signal.aborted) return;
      setStatus('ready');
      setRound(1);
    } catch {
      if (!ctrl.signal.aborted) setStatus('error');
    }
  }
  if (round) return <>
    <Game key={round} profiles={profiles} practice cpu tc={tc} challenge={challenge} edition={start.edition}
      resume={{ game:start, near:side, cpu:true, tc, challenge, clocks:{ W:tc.base, B:tc.base } }}
      onRules={() => setHelp(true)} onExit={onBack} onRestart={() => setRound(n => n+1)} />
    {help && <RulesScreen edition={start.edition} onClose={() => setHelp(false)} />}
  </>;
  return <div className="page trial-study trial-retry">
    <PageHead title={t('{model}と指し直す',{ model })} onBack={onBack} />
    <div className="study-title" aria-live="polite">
      <strong>{MODE_LABEL[start.mode]}　{t('次は{side}', { side:COLOR_LABEL[start.turn] })}　{t('{n}手目', {n:start.log.length+1})}</strong>
    </div>
    <div className="study-board" inert>
      <Board key={String(rewind)+side} board={start.board} mode={start.mode} flip={side==='B'}
        marks={{ selected:null, targets:none, showTargets:false, last:start.log.at(-1)?.squares ?? [], check:null }}
        onTap={() => {}} />
    </div>
    {before && <div className="study-stops">
      <button disabled={busy || !!frame.result} aria-pressed={!rewind} onClick={() => setRewind(false)}>{t('見ていた局面から')}</button>
      <button disabled={busy} aria-pressed={rewind} onClick={() => setRewind(true)}>{t('{n}手目を指し直す', { n:before.log.length+1 })}</button>
    </div>}
    <div className="retry-options">
      <label>{t('あなたの色')}
        <select value={side} disabled={busy} onChange={e => setSide(e.target.value === 'W' ? 'W' : 'B')}>
          <option value="W">{COLOR_LABEL.W}</option>
          <option value="B">{COLOR_LABEL.B}</option>
        </select>
      </label>
      <label>{t('AIの読み')}
        <select value={sims} disabled={busy} onChange={e => setSims(strengths[e.target.selectedIndex]!)}>
          {strengths.map((v,i) => <option key={v} value={v}>{t(['やさしい','ふつう','つよい'][i]!)} · {v}</option>)}
        </select>
      </label>
    </div>
    <ModelPicker model={model} disabled={busy} onChange={value => { setModel(value); setStatus('ready'); }} />
    <button className="btn gold" disabled={busy} onClick={begin}>{busy ? t('{model}を準備中',{model}) : t('{side}で始める', {side:COLOR_LABEL[side]})}</button>
    {status==='error' && <p role="alert" className="hint">{t('{model}を読み込めませんでした。接続を確認してもう一度お試しください。',{model})}</p>}
    <p className="hint">{t('各5分＋1手5秒。練習中の棋譜は保存せず、成績も変わりません。')} {model===WEB_LARGE
      ? t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')
      : t('AIは初回に約2.8MBを読み込みます。棋譜は送信しません。')}</p>
  </div>;
}
