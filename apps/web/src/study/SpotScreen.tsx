import { useEffect, useMemo, useState } from 'react';
import { applyMove, findKing, nextMode, squareName, type GameState, type Move } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { assess, solution, spots, type Spot } from './spot';
import { StudyTurn } from './StudyTurn';
import { notation, token } from './study-move';
import type { SwitchSearch } from './switch-search';

interface Props {
  source?: GameState[];
  cursor?: number;
  problem?: string|null;
  onBack: ()=>void;
}

const label=(m:Move)=>m.type==='pass'?t('パス'):notation(token(m));
function title({root, budget}:Spot) {
  if (budget) return 'A50・'+t('探索{n}回',{n:budget})+'　'+t('{n}手目',{n:root.log.length+1});
  return t('{n}手目',{n:root.log.length+1})+'　'+COLOR_LABEL[root.turn]+'　'+MODE_LABEL[root.mode];
}

export function SpotScreen({source,cursor,problem,onBack}:Props) {
  const entries=useMemo(()=>spots(source),[source]);
  const [index,select]=useState(()=>{
    if (source) {
      const target=cursor??source.length-1;
      return Math.max(0,entries.findLastIndex(x=>x.root.log.length<=target));
    }
    const n=Number(problem);
    return Number.isInteger(n)&&n>=1&&n<=entries.length?n-1:0;
  });
  return <div className="page trial-study trial-one trial-spot">
    <PageHead title={t('切り札で3手勝ち')} onBack={onBack}/>
    {entries[index]?<>
      <nav className="study-nav">
        <button disabled={index===0} aria-label={t('前の局面')} onClick={()=>select(index-1)}>‹</button>
        <select value={index} onChange={e=>select(+e.target.value)} aria-label={t('3手勝ちを探す局面')}>
          {entries.map((item,i)=><option key={i} value={i}>{title(item)}</option>)}
        </select>
        <button disabled={index===entries.length-1} aria-label={t('次の局面')} onClick={()=>select(index+1)}>›</button>
      </nav>
      <SpotTurn key={index} spot={entries[index]}/>
    </>:<p className="hint">{t('この棋譜には調べられる局面がありません。')}</p>}
  </div>;
}

function SpotTurn({spot:{root,played,budget}}:{spot:Spot}) {
  const [result,receive]=useState<SwitchSearch>();
  const [failed,fail]=useState(false);
  const [guess,attempt]=useState<Move>();
  const [show,reveal]=useState(false);
  const [ix,pick]=useState(0);
  const [reply,respond]=useState(0);
  const [ply,setPly]=useState(1);
  const [lastTry,finish]=useState<Move>();
  const [myEnd,showEnd]=useState<GameState>();
  function walk(n:number) {setPly(n);finish(undefined);showEnd(undefined);}
  useEffect(()=>{
    let task:Worker|undefined;
    try {
      task=new Worker(new URL('./switch-search.worker.ts',import.meta.url),{type:'module'});
      task.onmessage=({data}:MessageEvent<SwitchSearch>)=>{task?.terminate();receive(data);};
      task.onerror=()=>{task?.terminate();fail(true);};
      task.postMessage(root);
    } catch {task?.terminate();fail(true);}
    return ()=>task?.terminate();
  },[root]);

  const attemptInfo=result&&guess?assess(root,result,token(guess)):null;
  const answered=attemptInfo?.kind==='win';
  const visible=show||answered;
  const selected=answered&&!show?attemptInfo.index:ix;
  const win=visible?result?.wins[selected]:undefined;
  const proof=useMemo(()=>win?solution(root,win,reply):[root],[root,win,reply]);
  const step=Math.min(ply,proof.length-1);
  const s=myEnd??proof[step]!;
  const finalTurn=!!win && step===2 && !s.result;
  const refute=result&&guess?result.stops.find(x=>token(x.move)===token(guess))?.reply:undefined;
  function completeLine(m:Move) {
    const end=applyMove(s,m);
    if(end.result?.winner===root.turn) { setPly(3);showEnd(end);finish(undefined); }
    else finish(m);
  }
  const last=s.log.at(-1);
  const to=nextMode(root)!;
  const proved=result?.wins.length??0;
  const complete=result&&result.options===result.tested;
  const original=result&&played.change?assess(root,result,token(played.move)):null;
  function reset() {attempt(undefined);reveal(false);walk(1);pick(0);respond(0);}
  return <>
    <div className="one-intro" aria-live="polite">
      <strong>{win?(s.result?t('{side}の勝ち',{side:COLOR_LABEL[root.turn]}):
        step?t('{n}手後',{n:step}):t('元の盤')):t('あなたは{side}',{side:COLOR_LABEL[root.turn]})}</strong>
      <span>{win&&step&&last?COLOR_LABEL[last.color]+' '+label(last.move)+'　'+MODE_LABEL[s.mode]:
        t('{mode}に変えて3手以内に勝てる？',{mode:MODE_LABEL[to]})}</span>
    </div>
    <StudyTurn key={step+':'+visible} state={s} owner={root.turn} canPlay={(!visible&&!failed)||finalTurn}
      choose={!finalTurn} compare={!finalTurn} switchOnly={!finalTurn} submit={finalTurn?completeLine:m=>attempt(m)}/>
    {failed?<p className="hint" role="alert">{t('この端末で読み切りを続けられませんでした。')}</p>:
    !result?<p role="status" className="hint">{t('着手と宣言、その後の応手を確認中')}</p>:
    visible?<>{win&&<>
      {step===1&&s.mode==='chess'&&<p className="both-hint both-kings">
        <b>{t('変更後の王')}</b>
        <span>{COLOR_LABEL.B} {squareName(findKing(s.board,'B')!)}</span>
        <span>{COLOR_LABEL.W} {squareName(findKing(s.board,'W')!)}</span>
      </p>}
      <div className="study-stops double-controls">
        <button aria-label={t('1手戻る')} disabled={step===0} onClick={()=>walk(step-1)}>‹</button>
        {win.proof.moves.length>1&&step===1?<select aria-label={t('受け手の応手')} value={reply}
          onChange={e=>respond(+e.target.value)}>
          {win.proof.moves.map((r,i)=><option value={i} key={i}>{i+1}/{win.proof.moves.length}　{label(r.move)}
            {r.change?' → '+MODE_LABEL[r.change]:''}</option>)}
        </select>:<span>{s.result?REASON_LABEL[s.result.reason]:step===1?t('応手は1通り'):
          step===0?label(win.move)+' → '+MODE_LABEL[to]:t('あなたの手番')}</span>}
        {s.result?<button onClick={()=>walk(1)}>{t('直後へ')}</button>:
          <button onClick={()=>walk(step+1)}>{finalTurn?t('手本を見る'):t('指す')}</button>}
      </div>
      {lastTry&&<p role="status" className="spot-feedback">{label(lastTry)}　{t('この手では決まりません。別の手を試してみよう。')}</p>}
      {proved>1&&<label className="one-level">{t('勝てる初手')}
        <select aria-label={t('勝てる初手')} value={selected} onChange={e=>{
          pick(+e.target.value);reveal(true);walk(1);respond(0);
        }}>{result.wins.map(({move},i)=><option key={i} value={i}>{label(move)}</option>)}</select>
      </label>}
    </>}
      <div className="spot-outcome" role="status">
        <strong>{myEnd?t('決まりました！'):answered?t('正解。どの応手にも勝てます。'):proved?
          t('3手以内に勝てる手が見つかりました'):complete?t('変更して3手以内に勝てる手はありません'):t('判定保留')}</strong>
        <p>{t('調べた手 {n}/{total}　変更可能 {fire}　3手勝ち {wins}',{
          n:result.tested,total:result.options,fire:result.switches,wins:proved})}</p>
        {!complete&&<p>{t('計算の上限に達しました。残りは未判定です。')}</p>}
        <p>{t('本譜')}　{label(played.move)} {played.change?'→ '+MODE_LABEL[played.change.to]:t('変更なし')}
          {original?.kind==='win'?'　'+t('勝ち筋の一つ'):''}</p>
      </div>
      <button className="btn" onClick={reset}>{t('自分で指し直す')}</button>
    </>:<>
      {attemptInfo&&guess&&<p className="spot-feedback" role="status">{label(guess)}　{attemptInfo.kind==='unknown'?
        t('この手は未判定です'):refute?t('この手には{move}で3手勝ちを防げます。',{
          move:label(refute.move)+(refute.change?' → '+MODE_LABEL[refute.change]:''),
        }):t('相手に3手勝ちを防ぐ手があります')}</p>}
      <button className="btn" onClick={()=>reveal(true)}>{t('検算結果と本譜を見る')}</button>
    </>}
    <p className="hint">{t('宣言までで1手。相手のどの応手にも次の一手までに勝てるか、端末で調べます。温存や4手目以降は判定しません。')}</p>
    {budget&&<p className="hint">{t('黒は学習なしの3手読み、白はA50。最初の21手が同じ2局を比べられます。')}</p>}
  </>;
}
