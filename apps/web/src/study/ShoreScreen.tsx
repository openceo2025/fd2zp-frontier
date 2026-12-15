import { useMemo, useRef, useState } from 'react';
import { squareName, type GameState } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { RetryScreen } from './RetryScreen';
import { firstInGame, investigate, modelPick, pass, points, shoreRoot, shoreTasks, tally, type Attempt } from './shore';

interface Props { profiles:Profiles; onBack:()=>void; problem?:string|null }
const name=(at:number)=>at===pass?t('パス'):squareName(at);
const count=shoreTasks.length;
const bot=(index:number,model:'a50'|'b40',reads:'8'|'64'|'256')=>{
  const p=modelPick(index,model,reads);
  return (p.move.type==='place'?p.move.kind:'')+name(p.at)+(p.fire?' → '+MODE_LABEL.reversi:'');
};

export function ShoreScreen({problem,...props}:Props) {
  const n=Number(problem);
  const [index,choose]=useState(Number.isInteger(n)&&n>=1&&n<=count?n-1:0);
  return <Exercise key={index} index={index} choose={choose} {...props} />;
}

function Exercise({profiles,index,choose,onBack}: Props & {index:number;choose:(i:number)=>void}){
  const q=shoreTasks[index]!;
  const s=useMemo(()=>shoreRoot(index),[index]);
  const [attempt,pick]=useState<Attempt>();
  const [reply,select]=useState(0);
  const [counter,respond]=useState<number>();
  const [end,finish]=useState(0);
  const [tab,view]=useState(0);
  const [message,note]=useState('');
  const [help,rules]=useState(false);
  const [solution,show]=useState(false);
  const [practice,resume]=useState<GameState>();
  const [unlocked,unlock]=useState(false);
  const [reads,setReads]=useState<'8'|'64'|'256'>('256');
  const page=useRef<HTMLDivElement>(null);
  const r=attempt?.replies[reply];
  const c=counter===undefined?undefined:r?.counters[counter];
  const last=c?.ends[end];
  const timeline=[s,attempt?.into,r?.state,c?.state,last?.state];
  const frame=timeline[tab]??s;
  const log=frame.log.at(-1)!;
  const solved=attempt?.forced && (r?.state.result?.winner===s.turn || c && c.score>0);
  const visible=unlocked||solution||solved;
  const targets=useMemo(()=>new Set(points(frame).keys()),[frame]);
  const interact=!attempt || tab===2 && !frame.result;
  const total=tally(frame);
  function go(k:number) {
    note('');
    view(k);
    if (page.current && page.current.scrollTop>80) page.current.scrollTo({top:0});
  }
  function clear() {
    pick(undefined);select(0);respond(undefined);finish(0);
    show(false);unlock(false);go(0);
  }
  function take(j:number,branch:Attempt,reveal:boolean) {
    const response=branch.replies[j]!;
    const best=response.counters[0];
    finish(0);select(j);
    show(reveal);
    respond(reveal && best?0:undefined);
    go(reveal && best?best.ends.length?4:3:2);
  }
  function open(at:number,reveal=false) {
    const branch=investigate(s,at);
    if(!branch){note(t('その手ではリバーシに変えられません。'));return}
    pick(branch);
    take(0,branch,reveal);
  }
  function tap(at:number) {
    if(!interact)return;
    if(!targets.has(at)) {note(t('そこには打てません。'));return}
    if(!attempt){open(at);return}
    const k=r!.counters.findIndex(a=>a.at===at);
    if(k<0)return;
    const move=r!.counters[k]!;
    if(attempt.forced && move.score>0)unlock(true);
    show(false);respond(k);finish(0);
    go(move.ends.length?4:3);
  }
  const title=()=>{
    if(!attempt)return t('ここで打って、リバーシの3手以内に勝とう。');
    if(!tab)return t('最初の手　{m}',{m:name(attempt.at)});
    if(tab===1)return t('両者に5か所以上。相手が先に置きます。');
    if(frame.result){
      if(!attempt.forced || c && c.score<=0)return t('別の応手も含めると、勝ちは確定しません。');
      return solution?t('この手順なら最後に両者とも置けません。'):t('正解。もう両者とも置けません！');
    }
    if(tab===2)return attempt.forced?t('{side}番。どこに返せば勝てる？',{side:COLOR_LABEL[s.turn]})
      :t('この応手で3手以内の勝ちを防がれます。');
    if(tab===3)return t('次は相手の最後の一手を確認しよう。');
    return t('相手にこの手が残り、まだ続きます。');
  };
  return <>
    <div className="page trial-study trial-tempo trial-duel trial-capture trial-shore" ref={page}
      inert={help} aria-hidden={help} hidden={!!practice}>
      <PageHead title={t('囲碁からリバーシへ')} onBack={onBack}/>
      <div className="study-nav">
        <button aria-label={t('前の問題')} onClick={()=>choose((index+count-1)%count)}>‹</button>
        <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>choose(Number(e.target.value))}>
          {shoreTasks.map((p,i)=><option key={p.game+'-'+p.ply} value={i}>
            {t('第{n}問',{n:i+1})}　{i<firstInGame?t('最初の機会'):t('同じ局の続き')}
          </option>)}
        </select>
        <span>{index+1} / {count}</span>
        <button aria-label={t('次の問題')} onClick={()=>choose((index+1)%count)}>›</button>
      </div>
      <div className="study-title" aria-live="polite">
        <strong>β1　{MODE_LABEL[frame.mode]}　{tab===0
          ?t('{side}番・{n}手目',{side:COLOR_LABEL[s.turn],n:q.ply})
          :<>{COLOR_LABEL[log.color]} {t(log.text)}</>}</strong>
        <p className={solved && frame.result?'tempo-good':''}>{title()}</p>
      </div>
      <div className="study-board" inert={!interact}>
        <Board board={frame.board} mode={frame.mode} flip={s.turn==='B'} onTap={tap}
          marks={{targets,selected:null,showTargets:interact && tab===2,last:log.squares,check:null}}/>
      </div>
      {message && <p className="capture-message" role="status">{message}</p>}
      {attempt && <div className="shore-count" aria-live="polite">
        <span>● {COLOR_LABEL.B} {total.B}</span><span>○ {COLOR_LABEL.W} {total.W}</span>
        <span>{t('空き {n}',{n:total.empty})}</span>
      </div>}
      {!attempt ? <>
        <p className="duel-brief">{t('囲碁で一手打つと、自動でリバーシに。相手のどの手にも勝てる形を作ります。')}</p>
        <div className="btn-row study-path">
          {targets.has(pass) && <button className="btn" onClick={()=>tap(pass)}>{t('パス')}</button>}
          <button className="btn" onClick={()=>open(q.answers[0]!,true)}>{t('答えを見る')}</button>
          <button className="btn" onClick={()=>rules(true)}>{t('ルール')}</button>
        </div>
        <p className="hint">{t('今回は石の色だけで決まるので、駒種は自動です。')}</p>
      </> : <>
        <div className="study-stops">
          {[t('元の盤'),t('変更後'),t('相手'),t('返し'),t('最後')].map((label,i)=>
            <button key={i} aria-pressed={tab===i} disabled={!timeline[i]} onClick={()=>go(i)}>{label}</button>)}
        </div>
        {interact && targets.has(pass) && <button className="btn" onClick={()=>tap(pass)}>{t('パス')}</button>}
        {visible && <div className="capture-lines">
          <span>{t('最初の手')}</span>
          <div className="study-stops">{q.answers.map(at=><button key={at} aria-pressed={attempt.at===at}
            onClick={()=>open(at,true)}>{name(at)}</button>)}</div>
          <label htmlFor="shore-r">{t('相手の応手')}</label>
          <select id="shore-r" value={reply} onChange={e=>{unlock(true);take(Number(e.target.value),attempt,false)}}>
            {attempt.replies.map((v,i)=><option key={v.at} value={i}>{i+1}/{attempt.replies.length}　{name(v.at)}</option>)}
          </select>
          {c && !!c.ends.length && <>
            <label htmlFor="shore-end">{t('最後の手')}</label>
            <select id="shore-end" value={end} onChange={e=>{finish(Number(e.target.value));go(4)}}>
              {c.ends.map((v,i)=><option key={v.at} value={i}>{i+1}/{c.ends.length}　{name(v.at)}</option>)}
            </select>
          </>}
        </div>}
        <div className="btn-row study-path">
          <button className="btn" onClick={clear}>{t('初手から考える')}</button>
          {solved?<button className="btn gold" onClick={()=>choose((index+1)%count)}>{t('次の問題')}</button>
            :c && attempt.forced?<button className="btn gold" onClick={()=>take(reply,attempt,false)}>{t('打ち直す')}</button>
            :<button className="btn" onClick={()=>attempt.forced?take(reply,attempt,true):open(q.answers[0]!,true)}>{t('答えを見る')}</button>}
        </div>
        {visible && <div className="study-notes">
          <p>{t('空きがあっても、どちらも挟めなければ終局です。3手目は次の変更より先に勝敗が決まります。')}</p>
          <div className="study-stops">
            {(['8','64','256'] as const).map(n=><button key={n} aria-pressed={reads===n} onClick={()=>setReads(n)}>
              {t('探索{n}',{n})}</button>)}
          </div>
          <p>{t('同じ出題図でAIが選んだ手')}<br/>A50　{bot(index,'a50',reads)}<br/>B40　{bot(index,'b40',reads)}</p>
          <p>{t('矢印がないときは囲碁を続けます。別の勝ち方があるかは未確定です。')}</p>
          <button className="btn gold" onClick={()=>resume(attempt.into)}>{t('変更直後からAIと指す')}</button>
        </div>}
        {!visible && tab!==2 && !c && <button className="btn" onClick={()=>go(2)}>{t('相手の手を見て打つ')}</button>}
      </>}
    </div>
    {help && <RulesScreen edition={s.edition} onClose={()=>rules(false)}/>}
    {practice && <RetryScreen Game={LocalGame} profiles={profiles} frame={practice} before={s}
      near={s.turn} initialModel={WEB_LARGE} onBack={()=>resume(undefined)}/>}
  </>;
}
