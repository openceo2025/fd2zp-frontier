import { useMemo, useState } from 'react';
import {
  findKing, playTurn, type GameState,
} from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { KIND_LABEL } from '../labels';
import { chessMoves, lastPuzzle, type ChessMove } from './kind-pair';
import { notation, token } from './study-move';

/** 解答前に手本を出さない。通常対局の宣言・昇格とは別の検討用。 */
export function QuickerMate({s,onBack}:{s:GameState;onBack:()=>void}) {
  const {frame,mates}=useMemo(()=>lastPuzzle(s),[s]);
  const [selected,select]=useState<number|null>(null);
  const [promote,setPromote]=useState<ChessMove[]>([]);
  const [used,setUsed]=useState<ChessMove[]>([]);
  const [msg,note]=useState('');
  const [won,end]=useState<ChessMove>();
  const [show,reveal]=useState(false);
  const moves=won?[]:chessMoves(frame).filter(m=>m.from===selected);
  const view=won?playTurn(frame,won):frame;
  const hand=(m:ChessMove)=>notation(token(m));
  function reset() {
    setPromote([]); select(null); end(undefined); note('');
  }
  function attempt(m:ChessMove) {
    reset();
    if (mates.some(q=>token(q)===token(m))) {
      if (!used.some(q=>token(q)===token(m))) setUsed([...used,m]);
      end(m);
    } else note(t('{move} では詰みません。',{move:hand(m)}));
  }
  function tap(at:number) {
    if (won) return;
    note('');
    const a=moves.filter(m=>m.to===at);
    if (a.length===1) return attempt(a[0]!);
    setPromote(a);
    if (!a.length) select(frame.board[at]?.color==='B' && selected!==at ? at : null);
  }
  return <div className="page trial-study trial-kind">
    <PageHead title={t('AIより短く詰ます')} onBack={onBack}/>
    <div className="study-title">
      <strong>{won?t('黒 {move} で詰み',{move:hand(won)}):t('黒番　あと1手')}</strong>
      <p>{t('白 Pf8、黒 Pe7でチェスへ。白 Ke1xe2。')}</p>
    </div>
    <div className="study-board">
      <Board board={view.board} mode="chess" flip onTap={tap}
        marks={{selected,targets:new Set(moves.map(m=>m.to)),showTargets:true,
          last:view.log.at(-1)!.squares,check:won?findKing(view.board,'W'):null}}/>
    </div>
    {promote.length>0 && <div className="study-stops" role="group" aria-label={t('昇格する駒')}>
      {promote.map(m=><button key={m.promotion} onClick={()=>attempt(m)} aria-label={KIND_LABEL[m.promotion!]}>{m.promotion}</button>)}
    </div>}
    <div aria-live="polite" className="kind-record">
      <strong>{t('見つけた詰み')}　{used.length} / {mates.length}</strong>
      <p>{msg || (show?mates.map(hand).join('　'):used.length?used.map(hand).join('　'):t('黒の駒を選び、移動先を押してください。'))}</p>
    </div>
    <div className="study-stops">
      <button onClick={reset}>{t('もう一度指す')}</button>
      <button onClick={()=>{reset(); reveal(!show);}}>{show?t('答えを隠す'):t('答えを見る')}</button>
    </div>
    <p className="hint">{won||show?t('A50もB40も、ここでナイトをe4からg3へ。白の応手のあとに詰ませました。黒は今、1手で詰ますことができます。'):
      t('Web版のA50とB40はここから3手。あなたは1手で詰ませられますか。')}</p>
  </div>;
}
