import { useMemo, useState } from 'react';
import { findKing, inCheck, legalMoves, squareName } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { compareTwins, replayTwin } from './kind-pair';
import cues from './cue-cases.json';
import { reason } from './kind-notes';
import data from './kind-pair.json';
import { QuickerMate } from './QuickerMate';
import { RetryScreen } from './RetryScreen';
import { ShortWinScreen } from './ShortWinScreen';
import { notation, token } from './study-move';

const none = new Set<number>();
const count = data.length+cues.length;
function task(index:number) {
  if (index<data.length) return compareTwins(data[index]!);
  const twins=cues[index-data.length]!.map(replayTwin);
  return {twins,different:[],swaps:[]};
}
const name = (f:boolean) => f ? t('今チェスへ') : t('温存する');
const letters = ['A','B'];
type Props = {profiles:Profiles;problem?:string|null;onBack:()=>void};
type Choice = 'play'|'proof'|'mate'|null;
type Entry = {pick:(boolean|null)[];done:boolean};

export function KindPairScreen({profiles,problem,onBack}:Props) {
  const [index,choose] = useState(()=>/^[1-7]$/.test(problem??'') ? Number(problem)-1:0);
  const [which,select]=useState(0);
  const [slot,focus]=useState(2);
  const [answers,set]=useState<Record<number,Entry>>({});
  const [sub,open]=useState<Choice>(null);
  const {twins,different,swaps}=useMemo(()=>task(index),[index]);
  const related=swaps.length===2;
  const {s,frames,chess,change,calls}=twins[which]!;
  const {pick,done} = answers[index]??{pick:[null,null],done:false};
  const ply=s.log.length;
  const points=related?[...swaps,ply]:[s.log.find(e=>e.change)!.ply,ply-1,ply];
  const frame=slot===3?chess:frames[points[slot]!]!;
  const stamp=frame.log.at(-1)!;
  const kings=chess.log.at(-1)!.change!.crown!.kings;
  const mark=slot===2&&related?different:slot===3?[kings.W,kings.B]:stamp.squares;
  const correct=twins.filter((u,i)=>u.change===pick[i]).length;
  const back=()=>open(null);
  if (sub==='proof') return <ShortWinScreen s={s} near={s.turn} initial={pick[which]?'change':'keep'} onBack={back}/>;
  if (sub==='play') return <RetryScreen Game={LocalGame} profiles={profiles} frame={frames[ply-1]!} near={s.turn} onBack={back}/>;
  if (sub==='mate') return <QuickerMate s={twins.find(q=>!q.change)!.s} onBack={back}/>;
  function jump(n:number) {
    choose(n); focus(2); select(0);
  }
  function decide(fire:boolean) {
    const next=pick.map((v,i)=>i===which?fire:v);
    set({...answers,[index]:{pick:next,done:false}});
    if (next[1-which]===null) { select(1-which); focus(2); }
  }
  return <div className="page trial-study trial-fork trial-kind">
    <PageHead title={related?t('駒の違いを読む'):t('王手と切り札')} onBack={onBack}/>
    <div className="study-nav">
      <button disabled={!index} aria-label={t('前の問題')} onClick={()=>jump(index-1)}>‹</button>
      <span>β1　{t('第{n}問',{n:index+1})} / {count}　{t('あなたは{color}',{color:COLOR_LABEL[s.turn]})}</span>
      <button disabled={index===count-1} aria-label={t('次の問題')} onClick={()=>jump(index+1)}>›</button>
    </div>
    <div className="study-stops kind-tabs">
      {twins.map(({s:pos,change:right},i)=><button key={i} aria-pressed={which===i} onClick={()=>select(i)}>
        <strong>{letters[i]}　{related?different.map(x=>pos.board[x]!.kind+squareName(x)).join(' '):
          t('{n}手目',{n:pos.log.length})+' '+notation(token(pos.log.at(-1)!.move))}</strong>
        <small>{done?(pick[i]===right?'✓ ':'× '):''}{pick[i]==null?t('未回答'):name(pick[i]!)}</small>
      </button>)}
    </div>
    <div className="study-board" inert aria-hidden>
      <Board key={which+'-'+slot} board={frame.board} mode={frame.mode} flip={s.turn==='B'} onTap={()=>{}}
        marks={{selected:null,targets:none,showTargets:false,last:mark,
          check:frame.mode==='chess'&&inCheck(frame)?findKing(frame.board,frame.turn):null}}/>
    </div>
    <div className="kind-status" aria-live="polite">
      <b>{letters[which]}</b>　{MODE_LABEL[frame.mode]}　{slot===3 ?
        t('白王 {w}　黒王 {b}',{w:squareName(kings.W),b:squareName(kings.B)}) :
        <>{t('{n}手目',{n:stamp.ply})}　{COLOR_LABEL[stamp.color]} {notation(token(stamp.move))}</>}
    </div>
    <div className="study-stops kind-time">
      {points.map((n,i)=><button key={i} aria-pressed={slot===i} onClick={()=>focus(i)}>{t('{n}手目',{n})}</button>)}
      <button aria-pressed={slot===3} onClick={()=>focus(3)}>{t('変更後')}</button>
    </div>
    {!related&&slot===3&&<p className="kind-prompt" role="status">{inCheck(chess)?
      t('今は王手　受けは{n}通り',{n:legalMoves(chess).length}):
      t('王手なし　応手は{n}通り',{n:legalMoves(chess).length})}</p>}
    {done?<div className="kind-record" role="status">
      <strong>{t('正解 {n} / 2',{n:correct})}　{letters[which]}　{t('勝ち筋は「{call}」',{call:name(change)})}</strong>
      <p>{reason(index,which)}</p>
    </div>:<>
      <p className="kind-prompt">{related?t('{n}手目の直後。AとB、それぞれどうする？',{n:ply}):
        t('最後の手のあと、AとBでどうする？')}</p>
      <div className="study-stops kind-choices">
        {[true,false].map(f=><button key={Number(f)} aria-pressed={pick[which]===f}
          onClick={()=>decide(f)}>{letters[which]}　{name(f)}</button>)}
      </div>
    </>}
    {!done?<button className="btn gold short-start" disabled={pick.includes(null)}
      onClick={()=>{focus(2);select(0);set({...answers,[index]:{pick,done:true}});}}>{t('両方の答えを確かめる')}</button>:<>
      {index===1 && <button className="btn gold short-start" onClick={()=>open('mate')}>{t('AIより短く詰ます')}</button>}
      <div className="study-stops">
        <button onClick={()=>open('proof')}>{letters[which]}　{t('全応手を見る')}</button>
        <button onClick={()=>open('play')}>{t('{n}手目を指し直す',{n:ply})}</button>
      </div>
      <p className="hint">{t('AIの宣言　8・64・256回探索の順')}</p>
      {calls.map((row,i)=><div className="kind-ai" key={i}><b>{i===0?'A50':'B40'}</b>
        {row.map((v,j)=><span key={j}>{name(v)}</span>)}</div>)}
    </>}
    {done && index===2 && <button className="btn gold short-start" onClick={()=>jump(index+1)}>{t('次は王手と切り札')}</button>}
    <p className="hint">{related?<>{t('囲碁の{a}手目と{b}手目に置く駒を交換しました。リバーシの石の色と空きは同じです。',{a:swaps[0]!,b:swaps[1]!})}
      {t('「変更後」で王の位置を確認できます。')}</>:t('実戦の局面から、最後の着手を指定した問題です。「変更後」で王手と応手の数を確かめられます。')}</p>
    {done && <button className="btn short-start" onClick={()=>{jump(index);set({...answers,[index]:{pick:[null,null],done:false}});}}>{t('もう一度考える')}</button>}
  </div>;
}
