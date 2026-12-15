import { useMemo, useRef, useState } from 'react';
import { applyMove, findKing, inCheck, legalMoves, squareName, type Move } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { t } from '../i18n';
import { COLOR_LABEL, KIND_LABEL } from '../labels';
import { Board } from '../game/Board';
import { StudyTurn } from './StudyTurn';
import { notation, token } from './study-move';
import { kingCases, readKings, tryPosition, checkKingAnswer, type Plan, type KingReading } from './choose-king';
import './choose-king.css';

interface Props { problem?:string|null; onBack:()=>void }
const choices=[0,1] as const;
type Score=Set<string>;

export function ChooseKingScreen({problem,onBack}:Props){
  const [i,select]=useState(problem&&/^[1-4]$/.test(problem)?Number(problem)-1:0);
  const [scores,mark]=useState<Score[]>([]);
  const top=useRef<HTMLDivElement>(null);
  const q=useMemo(()=>readKings(kingCases[i]!),[i]);
  function jump(){top.current?.scrollTo({top:0})}
  function go(j:number){select(j);jump()}
  function save(key:string){
    mark(s=>{
      const a=s.slice();
      a[i]=new Set([...(a[i]??[]),key]);
      return a;
    });
  }
  return <div className="page trial-study trial-tempo trial-find trial-both choose-king" ref={top}>
    <PageHead title={t('王を選ぶ')} onBack={onBack}/>
    <div className="king-pages">
      {kingCases.map((_,j)=><button key={j} aria-pressed={i===j} onClick={()=>go(j)}>
        {t('第{n}問',{n:j+1})}{scores[j]?.has('safe')&&<span aria-label={t('正解')}>✓</span>}
      </button>)}
    </div>
    <Choice key={i} q={q} score={scores[i]??new Set<string>()} save={save} jump={jump}
      last={i===kingCases.length-1} next={()=>go((i+1)%kingCases.length)}/>
  </div>;
}

function Choice({q,score,save,jump,next,last}:{q:KingReading;score:Score;save:(s:string)=>void;
    jump:()=>void;next:()=>void;last:boolean}){
  const [p,pick]=useState<Plan>(0);
  const [run,play]=useState(false);
  const [before,peek]=useState(false);
  const [r,face]=useState(q.preferred);
  const [attempt,answer]=useState<(ReturnType<typeof checkKingAnswer>&{shown:boolean})>();
  const [witness,compare]=useState(false);
  const {position,reply,mates,attack}=useMemo(()=>tryPosition(q,p,r),[q,p,r]);
  const board=q.boards[p],actor=q.actor;
  const target=squareName(q.squares[p]!);
  const prior=before?q.before:board;
  const check=prior.mode==='chess'&&inCheck(prior,prior.turn)?findKing(prior.board,prior.turn):null;
  const count=q.responses.filter(a=>score.has('mate'+a[0])).length;
  const twin=reply;
  const canCompare=twin!==undefined&&q.paths[q.unsafe].lose.includes(twin);
  const otherEnd=useMemo(()=>{
    if(!witness||!canCompare)return;
    const start=q.boards[q.unsafe];
    return applyMove(start,legalMoves(start).find(m=>token(m)===twin)!);
  },[witness,q,canCompare,twin]);
  const shown=run?(otherEnd??attempt?.end??position):prior;
  const latest=shown.log.at(-1)!;
  function reset(){
    play(false);peek(false);answer(undefined);compare(false);jump();
  }
  function start(){
    if(p===q.correct)save('safe');
    play(true);peek(false);answer(undefined);compare(false);jump();
  }
  function tryMove(m:Move,shown=false){
    const a=checkKingAnswer(position,m,mates);
    answer({...a,shown});
    if(a.ok&&!shown)save(attack?'lose'+a.move:'mate'+reply);
    jump();
  }
  function selectReply(j:number){
    face(j);answer(undefined);compare(false);jump();
  }
  function choose(v:Plan){pick(v);peek(false)}
  function question(){
    if(!run)return t('どちらの王なら一手詰みを防げる？');
    if(otherEnd)return t('同じ手で、別の王は詰み');
    if(attempt?.ok)return attempt.shown?t('手本の詰み'):t('一手でチェックメイト');
    if(attempt)return t('この手では詰みません。');
    if(attack)return t('その王は一手で詰みます。');
    return mates.length?t('正解。今度は詰ます番です。'):t('正解。一手詰みを避けました。');
  }
  function detail(){
    if(otherEnd)return t('{at}の王なら {move} で詰み',{at:squareName(q.squares[q.unsafe]!),move:notation(twin!)});
    if(!run)return before?t('リバーシの3手目。ここでチェスへ。'):
      t('{side}の王を選んで、変更後の盤を見比べよう。',{side:COLOR_LABEL[actor]});
    if(attempt)return COLOR_LABEL[position.turn]+'　'+notation(attempt.move);
    if(attack)return t('相手の{side}を持って、詰ます手を探そう。',{side:COLOR_LABEL[q.other]});
    if(reply!==undefined&&!mates.length)return t('{side}の {move} でも詰みません。',{side:COLOR_LABEL[q.other],move:notation(reply)});
    if(reply!==undefined)return t('{side}の {move} に、どう返す？',{side:COLOR_LABEL[q.other],move:notation(reply)});
    return t('その先の勝敗は分かりません。');
  }
  return <>
    <div className="king-tags">
      <span>{t('{n}手目',{n:latest.ply})}　{COLOR_LABEL[latest.color]}</span>
      <span>{t('リバーシ → チェス')}</span>
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{question()}</strong><p>{detail()}</p>
    </div>
    {!run?<div className="study-board">
      <Board board={prior.board} mode={prior.mode} flip={actor==='B'}
        marks={{check,selected:before?null:q.squares[p]!,showTargets:true,
          targets:new Set(before?q.squares:[q.squares[1-p]!]),last:before?q.before.log.at(-1)!.squares:[]}}
        onTap={a=>{const n=q.squares.indexOf(a);if(n===0||n===1)choose(n)}}/>
    </div>:<StudyTurn key={p+'-'+r+'-'+String(!!attempt)+'-'+String(!!otherEnd)}
      state={shown} owner={actor} canPlay={!!mates.length&&!attempt&&!otherEnd}
      choose={false} submit={m=>tryMove(m)}/>}
    {!run?<div className="king-pick">
      <div className="king-pair">
        {choices.map(j=>{
          const at=q.squares[j]!,kind=q.before.board[at]!.kind;
          return <button type="button" key={j} aria-pressed={!before&&j===p} onClick={()=>choose(j)}>
            <b>{squareName(at)}</b>
            <span>{j?t('次の候補'):t('通常の王')}<small>{KIND_LABEL[kind]}{kind==='K'?'':' → K'}</small></span>
          </button>;
        })}
      </div>
      <button className="btn gold" onClick={start} disabled={before}>
        {t('{at}を王にしてチェスへ',{at:target})}
      </button>
      <button className="both-guide" onClick={()=>peek(!before)}>
        {before?t('変更後の盤に戻る'):t('変更前の盤を見る')}
      </button>
    </div>:<div className="king-result">
      {(otherEnd||attempt?.ok||(!attack&&!mates.length))&&<p className="king-insight">
        {q.index===2522&&!attack&&r!==q.preferred?
          t('f6–g7を選ぶと、その一手が別の王を詰ませる様子を見比べられます。'):insight(q)}
      </p>}
      {!attack&&q.responses.length>1&&<label>
        <span>{t('相手の応手')}　{count}/{q.responses.length}</span>
        <select value={r} onChange={e=>selectReply(Number(e.target.value))}>
          {q.responses.map(([m],j)=><option key={m} value={j}>
            {notation(m!)}{score.has('mate'+m)?' ✓':''}
          </option>)}
        </select>
      </label>}
      {!attack&&canCompare&&<button className="both-guide" onClick={()=>{compare(!witness);jump()}}>
        {witness?t('元の応手に戻る'):t('同じ {move} を別の王で見る',{move:notation(twin!)})}
      </button>}
      {!otherEnd&&(attempt?<button className="both-guide" onClick={()=>{answer(undefined);jump()}}>
        {t('もう一度考える')}
      </button>:mates.length>0&&<button className="both-guide"
        onClick={()=>tryMove(legalMoves(position).find(m=>token(m)===mates[0])!,true)}>
        {t('詰ます一手を見る')}
      </button>)}
      <div className="king-again">
        <button onClick={reset}>{t('王を選び直す')}</button>
        <button onClick={next}>{last?t('第1問に戻る'):t('次の問題')}</button>
      </div>
    </div>}
    <details className="king-rule">
      <summary>{t('この問題での王の選び方')}</summary>
      <p>{t('研究用の4問です。自分の王だけ、次の候補にも替えられます。替えて相手に王手はかけられません。相手の王は自動で決まります。')}</p>
      <p>{q.eligible==='flip'?t('直前に1枚だけ返したので、早くチェスに移れます。'):
        t('自分の駒が相手と同数以下なので、早くチェスに移れます。')}</p>
      <p>{t('王を選んだ後も盤の向きは同じです。手本を見た手は正解の数に入りません。')}</p>
      <p>{t('直前の3手')}　{q.before.log.slice(-3).map(e=>notation(token(e.move))).join(' → ')}</p>
    </details>
  </>;
}

function insight(q:KingReading) {
  switch(q.index){
    case 2522:return t('白のポーンがf6からg7へ進むと、斜め先のf8は詰み。g6には届きません。黒は空いたf6にナイトを跳ねて詰ませ返せます。');
    case 55:return t('黒がf1でナイトになるとh2には王手。g1には利きません。クイーンへの昇格ではh2を詰ませられません。');
    case 219:return t('黒のルークがa3からb3へ。b2の王は逃げ場がありません。a1ならこの王手を受けずにすみます。');
    case 475:return t('白王をe6に残すと、黒王はg8になり王手です。黒はビショップで合駒するしかありません。白王をc1に替えると、逆に黒のナイトで詰みます。');
    default:return '';
  }
}
