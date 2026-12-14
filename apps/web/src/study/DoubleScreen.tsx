import { useMemo, useRef, useState } from 'react';
import { findKing, inCheck, opposite, type GameState } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { choice, firstIndex, puzzles, walk, type Pick, type Route } from './double';
import { RetryScreen } from './RetryScreen';
import { cases, declareChoice, type Level } from './versus';
import { ScoreBoard } from './ScoreBoard';

interface Props {
  profiles: Profiles;
  problem?: string|null;
  versus?: boolean;
  onBack: () => void;
}
const none=new Set<number>();
const routes=[0,1] as const;
const guesses=[0,1,2] as const;
const prediction=(v:Pick)=>[t('今切る方だけ'),t('待つ方だけ'),t('どちらも勝つ')][v];
const route=(v:Route)=>[t('今切る'),t('今は待つ')][v];
function label(s:GameState) {
  const last=s.log.at(-1)!;
  return t(last.text)+(last.change?' → '+MODE_LABEL[last.change.to]:'');
}

export function DoubleScreen({profiles,onBack,problem,versus}:Props) {
  const bank=versus?cases:puzzles;
  const [level,setLevel]=useState<Level>('64');
  const [index,setIndex]=useState(()=>firstIndex(problem,bank.length));
  const [picks,setPicks]=useState<Partial<Record<number,Pick>>>({});
  const [branch,setBranch]=useState<Route>(0);
  const [turns,setTurns]=useState<number[]>([]);
  const [next,setNext]=useState(0);
  const [retry,setRetry]=useState(false);
  const page=useRef<HTMLDivElement>(null);
  const q=bank[index]!;
  const {position,paths,answer,winners}=useMemo(()=>choice(q),[q]);
  const actor=position.turn;
  const correct=bank.filter((p,i)=>picks[i]===p.variant).length;
  const pick=picks[index];
  const solved=pick!==undefined;
  const root=paths[branch];
  const steps=walk(root,turns);
  const head=steps.at(-1)!;
  const frame=solved?head.state:position;
  const last=frame.log.at(-1)!;
  const defender=frame.result?opposite(last.color):frame.turn;
  const check=frame.mode==='chess' && inCheck(frame,defender) ? findKing(frame.board,defender) : null;
  const upcoming=head.moves[next]?.to;
  function view(b:Route) {
    setBranch(b); setTurns([]); setNext(0);
  }
  function answerNow(v:Pick) {
    setPicks({...picks,[index]:v}); view(v===1?1:0);
  }
  function go(i:number) {
    setIndex((i+bank.length)%bank.length);
    view(0);
    page.current?.scrollTo({top:0});
  }
  function step() {
    if (!upcoming) return;
    setTurns([...turns,next]); setNext(0);
  }
  function previous() {
    if(!turns.length) return;
    setNext(turns.at(-1)!); setTurns(turns.slice(0,-1));
  }
  const result=frame.result;
  const critical=branch===1 && q.routes[1].refute;
  const shown=critical && !turns.length && head.moves[next]?.tokens.join()===critical.join();
  return <>
    <div ref={page} className="page trial-study trial-tempo trial-double" hidden={retry}>
      <PageHead title={versus?t('AIと二択勝負'):t('切り札の二択')} onBack={onBack} />
      <div className="study-nav">
        <button aria-label={t('前の問題')} onClick={()=>go(index-1)}>‹</button>
        <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>go(Number(e.target.value))}>
          {bank.map((p,i)=><option key={p.history} value={i}>
            {picks[i]===undefined?'':picks[i]===p.variant?'✓ ':'× '}{t('第{n}問',{n:i+1})}
          </option>)}
        </select>
        <span>{t('正解 {n}',{n:correct})} / {bank.length}</span>
        <button aria-label={t('次の問題')} onClick={()=>go(index+1)}>›</button>
      </div>
      <div className="study-title" aria-live="polite">
        <strong>{t('{n}手目',{n:last.ply})}　{COLOR_LABEL[last.color]} {label(frame)}</strong>
        {!solved ? <p>{t('あなたは{side}。勝ちを確定できるのは？',{side:COLOR_LABEL[actor]})}</p>
          :result ? <p className="tempo-good">{t('{side}の勝ち',{side:COLOR_LABEL[result.winner!]})}
            {result.reason==='checkmate'?'　'+t('詰み'):''}</p>
          :<p className={pick===answer?'tempo-good':''}>{pick===answer?t('正解です'):t('不正解')}　{t('答えは「{answer}」',{answer:prediction(answer)})}</p>}
      </div>
      <div className="study-board" inert>
        <Board key={index+':'+branch} mode={frame.mode} board={frame.board} flip={actor==='B'}
          marks={{selected:null,targets:none,showTargets:false,last:last.squares,check}} onTap={()=>{}}/>
      </div>
      {!solved ? <>
        <div className={versus?'tempo-options double-routes':'tempo-options'}>
          {(versus?routes:guesses).map(v=><button key={v} onClick={()=>answerNow(v)}>{versus?route(v as Route):prediction(v)}</button>)}
        </div>
        <div className="tempo-guide">
          {versus && <p>{t('β1・二択編。回答後、同じ局面でのA50とB40の判断を見られます。')}</p>}
          <p>{t('今、石を置き終えました。チェスに変えれば、相手が先に動きます。')}</p>
          <p>{t('待つとリバーシで相手の番。次の自分の手で切ってもかまいません。')}</p>
          <p className="hint">{t('ここから4手以内。相手のどの応手にも勝てる方を選びます。')}</p>
        </div>
      </> : <>
        <div className="tempo-options double-routes">
          {routes.map(b=><button key={b} aria-pressed={branch===b} onClick={()=>view(b)}>
            {route(b)} <b>{t('{side}の勝ち',{side:COLOR_LABEL[winners[b]!]})}</b>
          </button>)}
        </div>
        <div className="study-stops double-controls">
          <button disabled={!turns.length} aria-label={t('1手戻る')} onClick={previous}>‹</button>
          {head.moves.length>1 ?
            <select aria-label={t('受け手の応手')} value={next} onChange={e=>setNext(Number(e.target.value))}>
              {head.moves.map(({to},i)=><option key={i} value={i}>{i+1}/{head.moves.length}　{label(to.state)}</option>)}
            </select> : <span>{upcoming ? COLOR_LABEL[frame.turn]+' '+label(upcoming.state):t('終局')}</span>}
          {result ? <button onClick={()=>view(branch)}>{t('直後')}</button>
            :<button aria-label={t('1手進む')} onClick={step}>{t('指す')} ›</button>}
        </div>
        {versus && <ScoreBoard i={index} picks={picks} level={level} onLevel={setLevel}
          hit={(j,k)=>bank[j]!.variant===k} guess={declareChoice} label={k=>route(k as Route)}
          inspecting={branch} onInspect={k=>view(k as Route)} />}
        <div className="tempo-guide">
          <strong>{t('検算した終局　{n}通り',{n:root.count})}　{MODE_LABEL[frame.mode]}</strong>
          {shown && <p>{t('この応手には、次に切る権利が必要です。使わないと4手以内の勝ちは保証できません。')}</p>}
          {head.moves.length>1 && <p>{t('受けを選び直せます。勝つ側の手は一例です。')}</p>}
          <p>{t('最初の選択　{pick}',{pick:prediction(pick)})}</p>
        </div>
        <div className="study-notes">
          <button className="btn gold" onClick={()=>setRetry(true)}>{t('この選択の直後からAIと指す')}</button>
          <button className="btn" onClick={()=>go(index+1)}>{t('次の問題へ')}</button>
        </div>
      </>}
      {(!versus || solved) && <p className="hint">{q.historical?t('β1の対局で指された手です。'):t('β1の対局で、最後の一手だけを別の合法手に替えた問題です。')}</p>}
      <p className="hint">{t('回答は端末の外に送りません。')}</p>
    </div>
    {retry && <RetryScreen Game={LocalGame} profiles={profiles} frame={root.state} near={actor} onBack={()=>setRetry(false)} />}
  </>;
}
