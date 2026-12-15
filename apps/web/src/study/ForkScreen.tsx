import { useMemo, useRef, useState } from 'react';
import {
  type GameState, type Move,
} from '@three-rules/engine';
import { t } from '../i18n';
import { PageHead } from '../components/PageHead';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { firstIndex } from './double';
import {
  tasks, play, position, empty, nextDefense, solution, token, notation,
  type Outcome, type Run, type Task,
} from './fork';
import { StudyTurn } from './StudyTurn';
import { ForkAI } from './ForkAI';

interface Props { problem?:string|null; onBack:()=>void }
interface Record {
  initial?:number|null;
  visits:number[];
  chess:boolean;
  reversi:boolean;
}
const zero:Record={visits:[],chess:false,reversi:false};
const count=tasks.length;
const side=(s:GameState)=>COLOR_LABEL[s.turn];
const last=(s:GameState)=>{
  const q=s.log.at(-1)!;
  return COLOR_LABEL[q.color]+' '+t(q.text)+(q.change?' → '+MODE_LABEL[q.change.to]:'');
};
const choice=(x:Outcome)=>x==='start'||x==='choose'||x==='finish';
const active=(x:Outcome)=>x==='wrongFirst'?'start':x==='wrongThird'?'choose':x==='wrongLast'?'finish':x;
function order(q:Task,i:number) {
  return q.replies.findIndex(x=>i%2?x.cut&&!x.hold:x.hold&&!x.cut);
}

export function ForkScreen({problem,onBack}:Props) {
  const [index,setIndex]=useState(()=>firstIndex(problem,count));
  const [records,record]=useState<(Record|undefined)[]>([]);
  const page=useRef<HTMLDivElement>(null);
  const q=tasks[index]!;
  const stats=records[index]??zero;
  const score=records.filter((v,i)=>v?.initial===tasks[i]?.first).length;
  function jump() { page.current?.scrollTo({top:0}); }
  function go(n:number) { setIndex((n+count)%count);jump(); }
  function save(r:Record) {
    record(old=>{const all=old.slice();all[index]=r;return all});
  }
  return <div className="page trial-study trial-tempo trial-find trial-both" ref={page}>
    <PageHead title={t('両にらみの5手')} onBack={onBack}/>
    <div className="study-nav">
      <button aria-label={t('前の問題')} onClick={()=>go(index-1)}>‹</button>
      <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>go(Number(e.target.value))}>
        {tasks.map((a,i)=><option key={i} value={i}>
          {records[i]?.initial===undefined?'':records[i]!.initial===a.first?'✓ ':records[i]!.initial===null?'◇ ':'× '}
          {t('第{n}問',{n:i+1})}
        </option>)}
      </select>
      <span>{t('初手正解 {n}',{n:score})} / {count}</span>
      <button aria-label={t('次の問題')} onClick={()=>go(index+1)}>›</button>
    </div>
    <Puzzle key={index} q={q} i={index} save={save} stats={stats} jump={jump} next={()=>go(index+1)}/>
    <details className="both-rules">
      <summary>{t('この問題のルールと得点')}</summary>
      <p>{t('研究用の盤です。相手が囲碁からリバーシへ変えた直後。残る変更権はあなただけです。')}</p>
      <p>{t('3手目から各色3枚以上あれば、移れる形に限りチェスを選べます。王が足りないときは他の駒が継ぎます。王手での移行もできます。')}</p>
      <p>{t('石数勝ちは両者とも置けなくなったとき。全てのマスが埋まる必要はありません。相手の返しによって狙いを切り替えましょう。')}</p>
      <p>{t('点数は各問の最初の一答だけ。先に初手を見た問題は◇で示します。勝ち方の印は手本を使わずに試した応手の記録です。')}</p>
      <p>{t('この画面を離れると得点はリセットされます。回答は端末の外に送りません。')}</p>
    </details>
  </div>;
}

interface PuzzleProps { q:Task; i:number; save:(r:Record)=>void; stats:Record; jump:()=>void; next:()=>void }
function Puzzle({q,i,stats,save,jump,next}:PuzzleProps) {
  const root=useMemo(()=>position(q),[q]);
  const [run,setRun]=useState<Run>(empty);
  const [guide,help]=useState(false);
  const [past,view]=useState<number>();
  const {frames,step,now}=useMemo(()=>play(q,root,run),[q,root,run]);
  const frame=frames[past??frames.length-1]!;
  const done=step==='won';
  const nextTry=nextDefense(q,run.defense,stats.visits);
  const second=q.replies[run.defense]!;
  const dual=stats.chess&&stats.reversi;
  function advance(r:Run,assist=false) {
    const outcome=play(q,root,r);
    let rec=stats;
    if(stats.initial===undefined&&r.first!==undefined)rec={...rec,initial:assist?null:r.first};
    if(outcome.step==='won'&&!assist){
      const moves=[...new Set([...rec.visits,r.defense])];
      rec={...rec,visits:moves,chess:rec.chess||outcome.now.mode==='chess',
           reversi:rec.reversi||outcome.now.mode==='reversi'};
    }
    if(rec!==stats)save(rec);
    setRun(r);help(assist);view(undefined);jump();
  }
  const branch=(j:number)=>advance({...empty,first:q.first,defense:j});
  function submit(m:Move,change:boolean) {
    const a=token(m);
    if(step==='start')advance({...empty,first:a,defense:order(q,i)});
    if(step==='choose'){
      const third=second.options.find(x=>x.move===a&&x.change===change);
      if(!third)throw Error('Action differs from the verified board');
      advance({...run,third,reply:0});
    }
    if(step==='finish')advance({...run,last:a});
  }
  function retry() {
    if(active(step)==='start')advance(empty);
    else if(active(step)==='finish')advance({...run,last:undefined});
    else branch(run.defense);
  }
  function instructions() {
    if(past!==undefined)return past===0?t('最初の盤面'):last(frame);
    if(done&&guide)return t('手本を一手ずつ確認できます。');
    if(done)return now.mode==='chess'?t('詰み。チェスで勝ちました。'):t('もう置けません。石数で勝ちました。');
    if(step==='wrongFirst')return t('この返しなら、5手以内の勝ちは防がれます。');
    if(step==='wrongThird')return now.result?t('この結末では勝てません。'):t('この返しで5手勝ちが消えます。');
    if(step==='wrongLast')return now.mode==='chess'?t('この手では詰みません。'):t('この手では石数で勝てません。');
    if(step==='start')return t('どう返されても5手以内に勝つ初手は？');
    if(step==='choose')return t('この返しに、切るか、待つか。');
    return now.mode==='chess'?t('あと1手。王を詰ませよう。'):t('あと1手。石数で勝とう。');
  }
  const inspect=past!==undefined;
  const canPlay=!inspect&&choice(step);
  const afterFirst=run.first===q.first;
  const action=run.third;
  return <>
    <div className="both-stage">
      <span>{t('研究盤')}　<span className="both-current">{MODE_LABEL[frame.mode]}</span>
        <span className="both-future">{t('チェスの予告図')}</span></span>
      <span>{t('{side}を担当',{side:side(root)})}</span>
      <span>{canPlay?t('{n}手目',{n:frames.length}):t('{n}手後',{n:past??frames.length-1})} / 5</span>
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{instructions()}</strong>
      <p>{step==='start'?t('相手が囲碁から変更。切り札は自分だけ。'):
        inspect?t('手順の確認中'):last(now)}</p>
    </div>
    <StudyTurn key={[i,run.first,run.defense,run.third?.move,run.third?.change,run.reply,step,past].join(':')}
      state={frame} owner={q.owner} canPlay={canPlay} choose={step==='choose'} submit={submit}/>
    {frame.result && <div className={'both-total '+(frame.result.winner===q.owner?'tempo-good':'')}>
      {REASON_LABEL[frame.result.reason]}　{frame.result.score&&
        <span>{COLOR_LABEL.B} {frame.result.score.B}　{COLOR_LABEL.W} {frame.result.score.W}</span>}
    </div>}
    {inspect?<button className="btn" onClick={()=>view(undefined)}>{t('続きへ戻る')}</button>:
      !canPlay&&<div className="tempo-options double-routes">
        <button onClick={done?()=>branch(nextTry):retry}>
          {done?t('相手の別の手に挑む'):t('もう一度考える')}</button>
        {step==='wrongFirst'?<button onClick={()=>branch(order(q,i))}>{t('正しい初手で続ける')}</button>
          :done?<button onClick={next}>{t('次の問題')}</button>
          :<button onClick={()=>advance(solution(q,run.defense,action,run.reply),true)}>{t('手本を見る')}</button>}
      </div>}
    {step==='start'&&<>
      <div className="both-hint">{t('3手目に各色3枚以上でチェスを狙えます。リバーシのまま石数で勝っても正解です。')}</div>
      <button className="both-guide" onClick={()=>advance({...empty,first:q.first,defense:order(q,i)},true)}>
        {t('初手を教わって続ける')}</button>
    </>}
    {step!=='start'&&<div className="study-stops both-stops" aria-label={t('手順')}>
      {frames.map((_,n)=><button key={n} aria-pressed={(past??frames.length-1)===n}
        onClick={()=>view(n===frames.length-1?undefined:n)}>{n||t('元の盤')}</button>)}
    </div>}
    {afterFirst&&<>
      <div className="both-select">
        <label htmlFor="both-defense">{t('相手の2手目')}</label>
        <select id="both-defense" value={run.defense} onChange={e=>branch(Number(e.target.value))}>
          {q.replies.map((b,n)=><option key={n} value={n}>{stats.visits.includes(n)?'✓ ':''}
            {n+1}/{q.replies.length}　{notation(b.second)}</option>)}
        </select>
      </div>
      {action?.proof&&action.proof.length>0&&<div className="both-select">
        <label htmlFor="both-four">{t('相手の4手目')}</label>
        <select id="both-four" value={run.reply}
          onChange={e=>advance({...run,reply:Number(e.target.value),last:undefined},guide)}>
          {action.proof.map(([m],j)=><option key={j} value={j}>{j+1}/{action.proof!.length}　{notation(m!)}</option>)}
        </select>
      </div>}
      <div className="both-goals">
        <span className={stats.chess?'tempo-good':''}>{stats.chess?'✓ ':''}{t('詰み')}</span>
        <span className={stats.reversi?'tempo-good':''}>{stats.reversi?'✓ ':''}{t('石数')}</span>
        <strong>{dual?t('両にらみ成功'):t('両方の勝ち方に挑戦')}</strong>
      </div>
      {canPlay&&!inspect&&<button className="both-guide" onClick={()=>advance(solution(q,run.defense,action,run.reply),true)}>
        {t('この応手の手本を見る')}</button>}
      {(done||step==='wrongThird'||step==='wrongLast')&&
        <button className="both-guide" onClick={()=>branch(run.defense)}>{t('同じ返しで3手目から')}</button>}
      {done&&<p className="both-hint">{t('一例を確認しました。相手の手を切り替えて別の筋も試せます。')}</p>}
    </>}
    {step!=='start'&&<>
      <button className="both-guide" onClick={()=>advance(empty)}>{t('初手に戻る')}</button>
      <ForkAI i={i} branch={action===undefined?undefined:run.defense}/>
    </>}
  </>;
}
