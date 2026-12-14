import { useEffect, useRef, useState } from 'react';
import { BETA1_ID, type GameState } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { warm } from '../game/lab';
import { WEB_OPPONENT } from '../game/portable';
import { t } from '../i18n';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { startAt60 } from './duel';

const challenge = { id: WEB_OPPONENT, sims: 256 } as const;
const tc = TIME_CONTROLS[1]!.tc;
const empty = new Set<number>();

interface Props {
  profiles: Profiles;
  onBack: () => void;
  onAnswer: () => void;
}

/** 黒にヒントを出さずに依頼された局面を引き継ぐ。先に解答を開くこともできる。 */
export function DuelScreen({ profiles, onBack, onAnswer }: Props) {
  const [game] = useState(startAt60);
  const [seq,setSeq] = useState(0);
  const [help,setHelp] = useState(false);
  const [status,setStatus] = useState<'ready'|'waiting'|'error'>('ready');
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  async function begin() {
    job.current?.abort();
    const ctrl=new AbortController();
    job.current=ctrl;
    setStatus('waiting');
    try {
      await warm(challenge,ctrl.signal);
      if (ctrl.signal.aborted) return;
      setStatus('ready');
      setSeq(1);
    } catch {
      if (!ctrl.signal.aborted) setStatus('error');
    }
  }
  function result(state: GameState) {
    const quick = state.result?.winner==='B' && state.result.reason==='checkmate' && state.log.length===63;
    return <>
      <p className="duel-feedback">{quick ? t('3手で詰み。黒を持ったB40が見落とした勝ち筋です。')
        : t('この局面には、黒から3手で詰ませる順がありました。')}</p>
      <button className="btn" onClick={onAnswer}>{t('全ての応手を確かめる')}</button>
    </>;
  }
  const rules = help && <RulesScreen edition={BETA1_ID} onClose={() => setHelp(false)} />;
  if (seq) return <>
    <LocalGame key={seq} profiles={profiles} edition={BETA1_ID} practice cpu tc={tc} challenge={challenge}
      resume={{ game, cpu:true, near:'B', tc, challenge, clocks:{ B:tc.base, W:tc.base } }}
      onExit={() => setSeq(0)} onRules={() => setHelp(true)} onRestart={() => setSeq(s => s+1)} studyResult={result} />
    {rules}
  </>;
  return <>
    <div className="page trial-study trial-duel" inert={help} aria-hidden={help}>
      <PageHead title={t('黒でAIに挑む')} onBack={onBack} />
      <div className="study-title">
        <strong>{t('試作時の実戦　黒番・61手目')}</strong>
        <p>{t('AIが落とした一局。ここから勝てますか？')}</p>
      </div>
      <div className="study-board" inert>
        <Board board={game.board} mode={game.mode} flip
          marks={{selected:null,targets:empty,showTargets:false,last:game.log.at(-1)!.squares,check:null}} onTap={() => {}} />
      </div>
      <p className="duel-brief">{t('囲碁からリバーシへ。あなたは黒。白は切り札を使い、黒はまだ持っています。')}
        <br />{t('使うなら、駒を置く前に変更先を押します。')}</p>
      <button className="btn gold" disabled={status==='waiting'} onClick={begin}>
        {status==='waiting' ? t('AIを準備しています') : t('黒で指し継ぐ')}
      </button>
      {status==='error' && <p role="alert" className="hint">{t('AIの準備ができません。解説だけでも試せます。')}</p>}
      <div className="study-stops">
        <button onClick={() => setHelp(true)}>{t('ルール')}</button>
        <button onClick={onAnswer}>{t('解説を開く')}</button>
      </div>
      <p className="hint">{t('β1の練習対局です。白はB40、基本256回探索。成績には残りません。')}
        {' '}{t('AIは初回に約2.8MBを読み込みます。棋譜は送信しません。')}</p>
    </div>
    {rules}
  </>;
}
