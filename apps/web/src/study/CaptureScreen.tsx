import { useMemo, useState } from 'react';
import { findKing, inCheck, squareName, type GameState, type Square } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL, KIND_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import {
  atProblem, chessOptions, examine, exercises, stepId, take, winning, type ChessStep, type Fork,
} from './capture';

const tc=TIME_CONTROLS[1]!.tc;
const label=(m:ChessStep)=>squareName(m.from)+'–'+squareName(m.to)+(m.promotion?'='+m.promotion:'');
interface Props { profiles:Profiles; onBack:()=>void; problem?:string|null }

export function CaptureScreen({profiles,onBack,problem}:Props) {
  const n=Number(problem);
  const [index,setIndex]=useState(Number.isInteger(n)&&n>=1&&n<=exercises.length?n-1:0);
  return <Exercise key={index} profiles={profiles} onBack={onBack} index={index} choose={setIndex}/>;
}

function Exercise({profiles,onBack,index,choose}:Props & {index:number;choose:(i:number)=>void}) {
  const q=exercises[index]!;
  const start=useMemo(()=>atProblem(q),[q]);
  const choices=useMemo(()=>chessOptions(start),[start]);
  const [from,setFrom]=useState<Square|null>(null);
  const [promote,setPromote]=useState<ChessStep[]>([]);
  const [notice,setNotice]=useState('');
  const [fork,setFork]=useState<Fork|null>(null);
  const [defense,setDefense]=useState(0);
  const [drop,setDrop]=useState<Square|null>(null);
  const [shown,setShown]=useState(false);
  const [unlocked,setUnlocked]=useState(false);
  const [tab,setTab]=useState(0);
  const [round,setRound]=useState(0);
  const [help,setHelp]=useState(false);
  const reply=fork?.replies[defense];
  const placed=useMemo(()=>reply && drop!==null?take(reply,drop):null,[reply,drop]);
  const frame=tab===3 && placed ? placed.after : tab===2 && reply ? reply.after : tab===1 && fork ? fork.into : start;
  const log=frame.log.at(-1)!;
  const actor=start.turn;
  const check=frame.mode==='chess' && inCheck(frame) ? findKing(frame.board,frame.turn) : null;
  const correct=!!fork && fork.guaranteed>=q.target;
  const solved=correct && !!placed && placed.count>=q.target;
  const all=unlocked||shown||solved;
  const targets=new Set(!fork ? choices.filter(m=>m.from===from).map(m=>m.to)
    : tab===2 && reply ? reply.takes.map(v=>v.move.at) : []);
  const locked=!!fork && tab!==2;
  function reset() {
    setFork(null);
    setFrom(null);
    setDrop(null);
    setPromote([]);
    setDefense(0);
    setNotice('');
    setTab(0);
    setShown(false);
    setUnlocked(false);
  }
  function open(m:ChessStep,reveal=false) {
    setPromote([]);
    const now=examine(start,m);
    if(!now) {
      setNotice(t('その手では囲碁に変えられません。'));
      return;
    }
    setFrom(null);
    setNotice('');
    setFork(now);
    setDefense(0);
    setDrop(null);
    setTab(2);
    if(reveal)showTake(now,0);
  }
  function showTake(branch:Fork,i:number) {
    const r=branch.replies[i]!;
    const best=r.takes.find(v=>v.count===r.points);
    if(!best)return;
    setShown(true);
    setDrop(best.move.at);
    setNotice('');
    setTab(3);
  }
  function pick(at:Square) {
    setNotice('');
    if(!fork) {
      const match=choices.filter(m=>m.from===from && m.to===at);
      setPromote([]);
      if(match.length>1) setPromote(match);
      else if(match.length) open(match[0]!);
      else if(choices.some(m=>m.from===at)) setFrom(from===at?null:at);
      else {
        setFrom(null);
        setNotice(t('動かせる自分の駒を選びます。'));
      }
      return;
    }
    if(!locked && reply){
      if(!targets.has(at)) {
        setNotice(t('そこには打てません。'));
        return;
      }
      if(correct && reply.takes.some(v=>v.move.at===at && v.count>=q.target)) setUnlocked(true);
      setShown(false);
      setDrop(at);
      setTab(3);
    }
  }
  const headline=()=>{
    if(!fork)return t('囲碁に変えて、次の一手で{n}個取ろう。',{n:q.target});
    if(tab===0)return t('最初の手　{m}',{m:label(fork.first)});
    if(tab===1)return t('変更で消えた石は{n}個。別に数えます。',{n:log.change!.removed.length});
    if(tab===2)return !correct ? t('この受けで最大{n}個に抑えられます。',{n:fork.guaranteed})
        : t('{side}の手。どこに打つと{n}個以上取れる？',{side:COLOR_LABEL[actor],n:q.target});
    if(solved)return shown?t('この一手で{n}個取れます。',{n:placed!.count}):t('正解。{n}個取りました！',{n:placed!.count});
    return t('取れたのは{n}個。目標は{need}個。',{n:placed!.count,need:q.target});
  };
  const rules=help && <RulesScreen edition={start.edition} onClose={()=>setHelp(false)}/>;
  if(round && placed) return <>
    <LocalGame key={round} profiles={profiles} edition={start.edition} practice cpu tc={tc}
      resume={{game:placed.after,near:actor,cpu:true,tc,clocks:{B:tc.base,W:tc.base}}}
      onRules={()=>setHelp(true)} onExit={()=>setRound(0)} onRestart={()=>setRound(v=>v+1)}
      studyResult={()=><button className="btn" onClick={()=>setRound(0)}>{t('問題に戻る')}</button>} />
    {rules}
  </>;
  return <>
    <div className="page trial-study trial-tempo trial-duel trial-capture" inert={help} aria-hidden={help}>
      <PageHead title={t('チェスから囲碁へ')} onBack={onBack}/>
      <div className="study-nav">
        <button aria-label={t('前の問題')} onClick={()=>choose((index+exercises.length-1)%exercises.length)}>‹</button>
        <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>choose(Number(e.target.value))}>
          {exercises.map((p,i)=><option key={p.history} value={i}>{t('第{n}問　{k}個取り',{n:i+1,k:p.target})}</option>)}
        </select>
        <span>{index+1} / {exercises.length}</span>
        <button aria-label={t('次の問題')} onClick={()=>choose((index+1)%exercises.length)}>›</button>
      </div>
      <div className="study-title" aria-live="polite">
        <strong>{q.edition?'β1':'v1.3'}　{MODE_LABEL[frame.mode]}　{tab===0
          ? t('{side}番・{n}手目',{side:COLOR_LABEL[actor],n:q.ply})
          : <>{COLOR_LABEL[log.color]} {t(log.text)}</>}</strong>
        <p className={solved && tab===3 ? 'tempo-good':''}>{headline()}</p>
      </div>
      <div className="study-board" inert={locked}>
        <Board key={tab<2 ? tab : 'reply-'+defense+'-'+stepId(fork!.first)} board={frame.board} mode={frame.mode} flip={actor==='B'} onTap={pick}
          marks={{targets,selected:from,showTargets:!fork,last:log.squares,check}}/>
      </div>
      {notice && <p role="status" className="capture-message">{notice}</p>}
      {!fork ? <>
        {!!promote.length && <div className="study-stops">
          {promote.map(m=><button key={m.promotion} onClick={()=>open(m)}>{KIND_LABEL[m.promotion!]}</button>)}
        </div>}
        <p className="duel-brief">{t('まずチェスで一手。自動で囲碁に変わり、相手が一番取りにくい応手を選びます。')}</p>
        <div className="btn-row study-path">
          <button className="btn" onClick={()=>open(winning(start,q)[0]!,true)}>{t('答えを見る')}</button>
          <button className="btn" onClick={()=>setHelp(true)}>{t('ルール')}</button>
        </div>
        <p className="hint">{t('移る前に取った駒や、移った瞬間に消えた石は数えません。勝ち負けとは別の問題です。')}</p>
      </> : <>
        <div className="study-stops">
          {[t('元の盤'),t('変更後'),t('相手の手'),t('取った後')].map((name,i)=>
            <button key={i} disabled={i===3&&!placed} aria-pressed={i===tab}
              onClick={()=>{setNotice('');setTab(i)}}>{name}</button>)}
        </div>
        {all && <div className="capture-lines">
          <span>{t('最初の手')}</span>
          <div className="study-stops">{winning(start,q).map(m=>
            <button key={stepId(m)} aria-pressed={stepId(fork.first)===stepId(m)}
              onClick={()=>open(m,true)}>{label(m)}</button>)}</div>
          <label htmlFor="capture-reply">{t('相手の応手')}</label>
          <select id="capture-reply" value={defense} onChange={e=>{
            const j=Number(e.target.value);
            setDefense(j);
            setUnlocked(true);
            setDrop(null);
            setShown(false);
            setNotice('');
            setTab(2);
          }}>
            {fork.replies.map((r,i)=><option key={i} value={i}>
              {i+1}/{fork.replies.length}　{t(r.after.log.at(-1)!.text)}
            </option>)}
          </select>
        </div>}
        <div className="btn-row study-path">
          <button className="btn" onClick={reset}>{t('初手から考える')}</button>
          {correct && placed && tab===3 && !solved
            ? <button className="btn gold" onClick={()=>{setDrop(null);setTab(2)}}>{t('打ち直す')}</button>
            : solved ? <button className="btn gold" onClick={()=>choose((index+1)%exercises.length)}>{t('次の問題')}</button>
            : <button className="btn" onClick={()=>correct?showTake(fork,defense):open(winning(start,q)[0]!,true)}>{t('答えを見る')}</button>}
        </div>
        {correct && !all && tab<2 &&
          <button className="btn" onClick={()=>setTab(2)}>{t('相手の手を見て打つ')}</button>}
        {all && <div className="study-notes">
          {tab===3 && drop===fork.first.from && placed && solved && <p className="tempo-good">{t('チェスで空けた{at}が、最後の呼吸点でした。',{at:squareName(drop)})}</p>}
          <p>{t('相手の{n}通りの応手すべてに、{k}個以上取れる手があります。',{n:fork.replies.length,k:fork.guaranteed})}</p>
          {placed && solved && tab===3 && !placed.after.result &&
            <button className="btn" onClick={()=>setRound(1)}>{t('この続きからCPUと指す')}</button>}
        </div>}
      </>}
    </div>
    {rules}
  </>;
}
