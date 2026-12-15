import { useMemo, useState } from 'react';
import { BETA1_ID, findKing, inCheck, legalMoves, playTurn, type GameState, type Kind, type Move } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { Board } from '../game/Board';
import { PieceTray } from '../game/Controls';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { PageHead } from '../components/PageHead';
import { RulesScreen } from '../screens/RulesScreen';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, KIND_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { examine, safeMoves } from './guard';
import { openingLine, records } from './initial';
import { useDuel } from './useDuel';

interface Props {
  index:number;
  setIndex:(index:number)=>void;
  profiles:Profiles;
  onBack:()=>void;
  onAttack:()=>void;
}
const tc=TIME_CONTROLS[1]!.tc;
const challenge={id:WEB_LARGE,sims:256} as const;
const name=(frame:GameState)=>frame.log.at(-1)!.text;

export function GuardScreen({index,setIndex,profiles,onBack,onAttack}:Props) {
  const {frames,pivot}=useMemo(()=>openingLine(index),[index]);
  const before=frames[pivot-2]!;
  const actual=frames[pivot-1]!;
  const legal=useMemo(()=>legalMoves(before),[before]);
  const kinds=[...new Set(legal.flatMap(m=>m.type==='place' ? [m.kind] : []))];
  const [piece,setPiece]=useState<Kind>(kinds.includes('P')?'P':kinds[0]!);
  const [trial,setTrial]=useState<ReturnType<typeof examine>|null>(null);
  const [attack,setAttack]=useState(0);
  const [reply,setReply]=useState(0);
  const [step,setStep]=useState(0);
  const [help,setHelp]=useState(false);
  const [result,setResult]=useState<Move[]|null>(null);
  const [guessNone,setGuessNone]=useState(false);
  const [busy,setBusy]=useState(false);
  const {seq,setSeq,status,begin}=useDuel(challenge);
  const locked=busy || status==='waiting';
  const choices=legal.filter(m=>m.type==='place' && m.kind===piece);
  const targets=new Set(choices.flatMap(m=>m.type==='place' ? [m.at] : []));
  const proof=trial?.wins[attack];
  const branch=proof?.replies[reply];
  const frame=trial ? (proof && branch ? [trial.played,proof.entry,branch.after,branch.mate][step]! : trial.played) : before;
  const king=frame.result?.winner==='B'?'W':frame.turn;
  const check=frame.mode==='chess' && inCheck(frame,king) ? findKing(frame.board,king) : null;
  const last=frame.log.at(-1)!;
  function choose(move:Move) {
    if (locked) return;
    setTrial(examine(before,move));
    setStep(0);
    setAttack(0);
    setReply(0);
    setGuessNone(false);
  }
  function all(none:boolean) {
    setBusy(true);
    setGuessNone(none);
    // 「防ぐ手なし」を選んだ場合も実際に全て調べる。
    window.setTimeout(()=>{
      setResult(safeMoves(before));
      setBusy(false);
    },25);
  }
  function retry() {
    setTrial(null);
    setResult(null);
    setGuessNone(false);
  }
  const rules=help && <RulesScreen edition={BETA1_ID} onClose={()=>setHelp(false)}/>;
  if(seq && trial) return <>
    <LocalGame key={seq} profiles={profiles} edition={BETA1_ID} practice cpu tc={tc} challenge={challenge}
      resume={{ game:trial.played, cpu:true, near:'W', tc, challenge, clocks:{B:tc.base,W:tc.base} }}
      onExit={()=>setSeq(0)} onRules={()=>setHelp(true)} onRestart={()=>setSeq(s=>s+1)}
      studyResult={()=> <button className="btn" onClick={()=>setSeq(0)}>{t('白の守りに戻る')}</button>}/>
    {rules}
  </>;
  return <>
    <div className="page trial-study trial-duel trial-guard" inert={help} aria-hidden={help}>
      <PageHead title={t('一手前を白で守る')} onBack={onBack}/>
      {!trial && <div className="study-nav">
        <button aria-label={t('前の問題')} disabled={locked} onClick={()=>setIndex((index+records.length-1)%records.length)}>‹</button>
        <select aria-label={t('棋譜を選ぶ')} disabled={locked} value={index} onChange={e=>setIndex(Number(e.target.value))}>
          {records.map(({line},i)=><option key={i} value={i}>{t('第{n}局',{n:i+1})}　{t('{n}手目',{n:line.where-1})}</option>)}
        </select>
        <span>{index+1} / {records.length}</span>
        <button aria-label={t('次の問題')} disabled={locked} onClick={()=>setIndex((index+1)%records.length)}>›</button>
      </div>}
      <div className="study-title" aria-live="polite">
        <strong>β1　{MODE_LABEL[frame.mode]}　{trial ? <>{t('{n}手目',{n:last.ply})} {COLOR_LABEL[last.color]} {last.text}</>
          : t('白番・{n}手目',{n:pivot-1})}</strong>
        <p>{!trial ? t('白は温存。黒の3手詰めを防げますか？')
          : !proof ? t('黒の3手詰めを防ぎました。')
          : step===3 ? t('詰み') : t('黒は{move}から詰ませられます。',{move:name(proof.entry)})}</p>
      </div>
      <div className="study-board" inert={!!trial || locked}>
        <Board board={frame.board} mode={frame.mode} flip={false} onTap={at=>{
          const m=choices.find(v=>v.type==='place' && v.at===at);
          if(m && !trial) choose(m);
        }} marks={{targets,showTargets:!trial,selected:null,last:last.squares,check}}/>
      </div>
      {!trial ? <>
        {kinds.length>1 && <PieceTray state={before} color="W" allowed={kinds} selected={piece} onSelect={setPiece}/>}
        <p className="duel-brief">{t('黒が次に置いてチェスに変え、その次の黒の一手で詰むのを防ぎます。')}
          {kinds.length===1 && t('置ける駒は{kind}だけです。',{kind:KIND_LABEL[piece]})}</p>
        {!result && <div className="btn-row study-path">
          <button className="btn" disabled={locked} onClick={()=>all(true)}>{t('防ぐ手はない')}</button>
          <button className="btn" disabled={locked} onClick={()=>all(false)}>{t('答えを見る')}</button>
        </div>}
      </> : <>
        {proof && <div className="study-stops">
          {[t('白の一手'),t('黒の変更'),t('白の受け'),t('詰み')].map((v,i)=>
            <button key={i} aria-pressed={step===i} onClick={()=>setStep(i)}>{v}</button>)}
        </div>}
        {trial.wins.length>1 && <div className="study-nav">
          <select aria-label={t('黒の変更')} value={attack} onChange={e=>{
            setAttack(Number(e.target.value));setReply(0);setStep(1);
          }}>{trial.wins.map((a,i)=><option key={i} value={i}>{name(a.entry)}</option>)}</select>
          <span>{attack+1} / {trial.wins.length}</span>
        </div>}
        {proof && proof.replies.length>1 && <div className="study-nav">
          <select aria-label={t('白の受けを選ぶ')} value={reply} onChange={e=>{setReply(Number(e.target.value));setStep(2);}}>
            {proof.replies.map((w,i)=><option value={i} key={i}>{t('白の受け')}　{name(w.after)}</option>)}
          </select>
          <span>{reply+1} / {proof.replies.length}</span>
        </div>}
        <p className="duel-brief" role="status">{t('黒は{n}通りの手でチェスへ変えられ、うち{m}通りで詰みます。',{n:trial.declarations,m:trial.wins.length})}
          {!proof && t('この3手詰めを防いだ後の勝敗は分かりません。')}</p>
        {proof ? <button className="btn gold" onClick={()=>setStep(step===3?0:step+1)}>
          {step===3 ? t('白の一手') : t('1手進む')}
        </button> : <>
          <button className="btn gold" disabled={locked} onClick={()=>void begin()}>
            {locked?t('AIを準備しています'):t('ここから白でA50と指す')}
          </button>
          <p className="hint">{t('各5分＋1手5秒。練習中の棋譜は保存せず、成績も変わりません。')}
            {' '}{t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')}</p>
        </>}
        <div className="btn-row study-path">
          <button className="btn" disabled={locked} onClick={retry}>{t('もう一度')}</button>
          <button className="btn" disabled={locked} onClick={()=>choose(actual.log.at(-1)!.move)}>{t('A50の実戦手')}</button>
        </div>
        {!result && <button className="btn" disabled={locked} onClick={()=>all(false)}>{t('答えを見る')}</button>}
      </>}
      {busy && <p role="status">{t('全ての手を確認中')}</p>}
      {result && <div className="guard-result">
        <p role="status">{guessNone && (!result.length ? t('正解！') : t('防ぐ手があります。'))}
          {t('白の{n}手のうち、防げるのは{m}手。',{n:legal.length,m:result.length})}</p>
        {result.length>0 && <div className="study-stops">
          {result.map((m,i)=><button key={i} disabled={locked} onClick={()=>choose(m)}>{name(playTurn(before,m))}</button>)}
        </div>}
        {!trial && <div className="btn-row study-path">
          <button className="btn" disabled={locked} onClick={retry}>{t('もう一度')}</button>
          <button className="btn" disabled={locked} onClick={()=>choose(actual.log.at(-1)!.move)}>{t('A50の実戦手')}</button>
        </div>}
      </div>}
      {status==='error' && <p role="alert" className="hint">{t('AIの準備ができません。解説だけでも試せます。')}</p>}
      <button className="btn" disabled={locked} onClick={onAttack}>{t('黒の挑戦に戻る')}</button>
      <p className="hint">{t('白も自分の手で変えられる場合があります。この問題ではリバーシを続ける手だけを調べます。')}</p>
    </div>
    {rules}
  </>;
}
