import { useMemo, useState } from 'react';
import {
  applyMove, chessMoves, declareChange, findKing, inCheck, opposite, placementTargets, squareName,
  type ChessMove, type GameState, type Square,
} from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { advance, closed, code, completed, example, keys, label, pawn, puzzles, setup, type Five, type Progress } from './five';
import { chess, notation } from './mate';
import { RetryScreen } from './RetryScreen';
import comparison from '../../../../ai/reports/frontier-next/proof-five-frontier-b1-ai.json';

const attempts=new Map(comparison.positions.map(q=>[q.history,q]));
export const misses=puzzles.flatMap((q,i)=>{
  const a=attempts.get(q.history)!;
  return !a.A50.at(-1)!.first && !a.B40.at(-1)!.first?[i]:[];
});

interface Props { profiles:Profiles; problem?:string|null; onBack:()=>void }
export function FiveScreen({profiles,problem,onBack}:Props) {
  const [index,setIndex]=useState(()=>{
    const n=Number(problem);
    return Number.isInteger(n) && n>0 && n<=puzzles.length ? n-1 : 0;
  });
  const [solved,setSolved]=useState<ReadonlySet<number>>(new Set());
  const [play,setPlay]=useState(false);
  const q=puzzles[index]!;
  const start=useMemo(()=>setup(q),[q]);
  const next=()=>setIndex((index+1)%puzzles.length);
  const missed=misses.find(i=>i>index)??misses[0];
  return <>
    <div className="page trial-study trial-puzzles trial-five" hidden={play}>
      <PageHead title={t('実戦の5手詰め')} onBack={onBack}/>
      <div className="study-nav">
        <button aria-label={t('前の問題')} onClick={()=>setIndex((index+puzzles.length-1)%puzzles.length)}>‹</button>
        <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>setIndex(Number(e.target.value))}>
          {puzzles.map((p,i)=><option key={p.history} value={i}>
            {solved.has(i)?'✓ ':''}{t('第{n}問',{n:i+1})}　{COLOR_LABEL[p.side?'B':'W']}　{t('{n}手目',{n:p.ply})}
          </option>)}
        </select>
        <span>{solved.size} / {puzzles.length}</span>
        <button aria-label={t('次の問題')} onClick={next}>›</button>
      </div>
      <Question key={q.history} q={q} start={start} onPlay={()=>setPlay(true)} onNext={next}
        onSolve={()=>setSolved(new Set([...solved,index]))}/>
      {missed!==undefined && missed!==index && <button className="btn" onClick={()=>setIndex(missed)}>
        {t('両AIが256回で逃した5手詰めへ')}
      </button>}
    </div>
    {play && <RetryScreen Game={LocalGame} profiles={profiles} frame={start} near={start.turn} onBack={()=>setPlay(false)} />}
  </>;
}

function Question({q,start,onPlay,onNext,onSolve}:{
  q:Five;start:GameState;onPlay:()=>void;onNext:()=>void;onSolve:()=>void;
}) {
  const [first,setFirst]=useState<number>();
  const [second,setSecond]=useState<number>();
  const [fourth,setFourth]=useState<number>();
  const [progress,setProgress]=useState<Progress>({});
  const [ply,setPly]=useState(0);
  const [selected,setSelected]=useState<Square|null>(null);
  const [promote,setPromote]=useState<ChessMove[]>([]);
  const [message,setMessage]=useState('');
  const [shown,setShown]=useState(false);
  const replies=first===undefined?undefined:q.answers[first];
  const play=second===undefined?undefined:progress[second];
  const defenses=play?replies![second!]![play.third]:undefined;
  const fifth=fourth===undefined?undefined:play?.wins[fourth];
  const steps=[first,second,play?.third,fourth,fifth];
  const frame=steps.slice(0,ply).reduce<GameState>((s,m)=>advance(s,m!),start);
  const done=!!replies && completed(replies,progress);
  const other=opposite(start.turn);
  const available=selected===null ? [] : chessMoves(frame).filter(m=>m.from===selected);
  const targets=new Set(!ply?placementTargets(start):available.map(m=>m.to));
  const last=ply ? frame.log.at(-1)!.squares : [];
  const check=ply && inCheck(frame,other) ? findKing(frame.board,other) : null;
  const missing=replies && keys(replies).find(r=>!closed(replies,progress,r));
  const missing4=defenses && keys(defenses).find(d=>play!.wins[d]===undefined);
  const me=COLOR_LABEL[start.turn];
  function view(n:number) {
    setPly(n);setMessage('');setSelected(null);setPromote([]);
  }
  function reset() {
    setFirst(undefined);setSecond(undefined);setFourth(undefined);setProgress({});setShown(false);view(0);
  }
  function reply(r:number) {
    setSecond(r);setFourth(undefined);view(2);
  }
  function defend(f:number) {
    setFourth(f);view(4);
  }
  function choose(m:ChessMove) {
    setSelected(null);setPromote([]);
    const u=code(m);
    const p={...progress};
    if(ply===2) {
      if(!replies![second!]![u]) {
        const v=chess(frame,m);
        if(v.result || !inCheck(v,other))return setMessage(t('王手を続けてください。'));
        const escape=chessMoves(v).find(r=>{
          const d=chess(v,r);
          return d.result || !chessMoves(d).some(a=>chess(d,a).result?.reason==='checkmate');
        });
        return setMessage(escape?t('相手が{move}なら次で詰みません。',{move:notation(escape)}):t('王手を続けてください。'));
      }
      if(play?.third!==u)p[second!]={third:u,wins:{}};
      setFourth(undefined);view(3);
    }else if(ply===4) {
      if(!defenses![fourth!]!.includes(u))return setMessage(t('{move} では詰みません。',{move:notation(m)}));
      p[second!]={third:play!.third,wins:{...play!.wins,[fourth!]:u}};
      view(5);
    }else return;
    setProgress(p);
    if(!shown && completed(replies!,p))onSolve();
  }
  function tap(at:Square) {
    if(!ply){
      if(!targets.has(at))return setMessage(t('印のあるマスにポーンを置きます。'));
      if(!q.answers[pawn(at)]) {
        const u=applyMove(start,{type:'place',kind:'P',at});
        if(u.stage!=='change')return setMessage(t('その手ではチェスに変えられません。'));
        const v=declareChange(u,'chess');
        return setMessage(inCheck(v,other)?t('この王手には、5手以内の連続王手で詰まない受けがあります。')
          :t('この場所では変更後に王手がかかりません。'));
      }
      setFirst(pawn(at));view(1);return;
    }
    if(ply!==2 && ply!==4)return;
    const moves=available.filter(m=>m.to===at);
    if(moves.length>1)return setPromote(moves);
    if(moves[0])return choose(moves[0]);
    setMessage('');setPromote([]);setSelected(frame.board[at]?.color===start.turn && selected!==at ? at : null);
  }
  function reveal(m:number) {
    setShown(true);setFirst(m);setSecond(undefined);setFourth(undefined);
    setProgress(example(q.answers[m]!));view(1);
  }
  const title=!ply?t('{side}番　リバーシから5手',{side:me}):done
    ? shown?t('詰みの手順'):t('正解！　全ての応手を詰ませました')
    :frame.result?t('詰み'):ply%2 ? t('相手の応手を選んでください') : t('{side}番　あと{n}手以内',{side:me,n:6-ply});
  const hint=!ply?t('ポーンを置いてチェスへ。王手を続けて5手以内に詰ませよう。')
    :ply===1?t('白王 {white}　黒王 {black}',{white:squareName(findKing(frame.board,'W')),black:squareName(findKing(frame.board,'B'))})
    :t('{n}手目',{n:ply})+'　'+label(steps[ply-1]!)+(frame.result?'　'+t('詰み'):'');
  const scores=attempts.get(q.history)!;
  return <>
    <div className="study-title" aria-live="polite"><strong>{title}</strong><p>{hint}</p></div>
    <div className="study-board">
      <Board board={frame.board} mode={frame.mode} flip={start.turn==='B'}
        marks={{selected,targets,showTargets:!ply||selected!==null,last,check}} onTap={tap}/>
    </div>
    {replies && <div className="study-stops branches" role="group" aria-label={t('相手の2手目')}>
      <button aria-pressed={ply===1} onClick={()=>{setSecond(undefined);setFourth(undefined);view(1);}}>{t('直後')}</button>
      {keys(replies).map(r=><button key={r} aria-pressed={second===r} onClick={()=>reply(r)}>
        {closed(replies,progress,r)?'✓ ':''}{label(r)}</button>)}
    </div>}
    {play && ply>=3 && !!keys(defenses!).length &&
      <div className="study-stops branches" role="group" aria-label={t('相手の4手目')}>
        <button aria-pressed={ply===3} onClick={()=>{setFourth(undefined);view(3);}}>{t('3手目')}</button>
        {keys(defenses!).map(f=><button key={f} aria-pressed={fourth===f} onClick={()=>defend(f)}>
          {play.wins[f]!==undefined?'✓ ':''}{label(f)}</button>)}
      </div>}
    {!!promote.length && <div className="study-stops" role="group" aria-label={t('昇格する駒')}>
      {promote.map(m=><button key={m.promotion} onClick={()=>choose(m)}>{m.promotion}</button>)}
    </div>}
    {message && <p role="status" className="mate-message">{message}</p>}
    {ply===2 && play ? <button className="btn gold" onClick={()=>view(3)}>{t('3手目を再生')}</button>
      : ply===4 && fifth!==undefined ? <button className="btn gold" onClick={()=>view(5)}>{t('5手目を再生')}</button>
      : ply===1 ? <button className="btn gold" onClick={()=>reply(missing??keys(replies!)[0]!)}>{t('次の応手を試す')}</button>
      : ply%2===1 && missing4!==undefined ? <button className="btn gold" onClick={()=>defend(missing4)}>{t('次の応手を試す')}</button>
      : ply%2===1 && missing!==undefined ? <button className="btn gold" onClick={()=>reply(missing)}>{t('次の応手を試す')}</button>
      : ply===3 && defenses && keys(defenses).length>0 && <button className="btn" onClick={()=>defend(keys(defenses)[0]!)}>{t('4手目を再生')}</button>}
    <div className="btn-row study-path">
      <button className="btn" onClick={reset}>{t('初手に戻る')}</button>
      {done?<button className="btn gold" onClick={onNext}>{t('次へ')}</button>
        :<button className="btn" onClick={()=>reveal(first??keys(q.answers)[0]!)}>{t('答えを見る')}</button>}
    </div>
    {done && <>
      <div className="study-stops puzzles-answers">
        {keys(q.answers).map(m=><button key={m} aria-pressed={first===m} onClick={()=>reveal(m)}>P {squareName(m&63)}</button>)}
      </div>
      {(['B40','A50'] as const).map(model=><section key={model} className="puzzles-scores" aria-label={model}>
        <strong>{t('同じ局面で{model}が選んだ手',{model})}</strong>
        {scores[model].map((v,i)=><p key={i}><span>{t('{n}回',{n:comparison.depth[i]!})}</span>
          <span>{'KQRBNP'[(v.move>>6)&7]} {squareName(v.move&63)}　{v.to===0?t('変更'):t('温存')}</span>
          <b>{v.complete?t('全て詰み'):v.first?t('一部見逃し'):v.to===null && q.answers[v.move]
            ? t('宣言を見送り') : t('別の選択')}</b></p>)}
      </section>)}
      {(['A50','B40'] as const).every(id=>scores[id].every(a=>a.to===null && q.answers[a.move])) &&
        <p className="mate-message">{t('両AIとも全ての読みの深さで、詰む場所に置きながら変更を見送りました。')}</p>}
      <p className="hint">{t('どちらのAIにも詰みがあることを知らせていません。別の選択でも、もっと長い手順で勝てる可能性があります。')}</p>
    </>}
    <button className="btn" onClick={onPlay}>{t('出題図からAIと対局')}</button>
    <p className="hint">{t('β1の実戦から。2手目と4手目の受けを全て詰ませます。途中で詰めばその枝は完了です。')}</p>
  </>;
}
