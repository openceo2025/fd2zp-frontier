import { useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RetryScreen } from './RetryScreen';
import { atNumber, solution, tempoCases, timingLines, visits, type Answer } from './tempo';

interface Props {
  profiles: Profiles;
  problem?: string|null;
  onBack: () => void;
}
const none=new Set<number>();
const options=[0,1,2] as const;
function prediction(k:Answer) {
  return [t('今切る方だけ'), t('待つ方だけ'), t('どちらも勝つ')][k];
}
function route(k:Answer) {
  return [t('今切る'),t('今は待つ'),t('使わず進む')][k];
}
function result(score:number) {
  return score===1 ? t('勝ち') : score===-1 ? t('負け') : t('引き分け');
}

export function TempoScreen({ profiles, problem, onBack }: Props) {
  const [index, setIndex]=useState(()=>atNumber(problem));
  const [answers, setAnswers]=useState<Record<number,Answer>>({});
  const [path, setPath]=useState<Answer>(0);
  const [ply, setPly]=useState(0);
  const [retry,setRetry]=useState(false);
  const page=useRef<HTMLDivElement>(null);
  const q=tempoCases[index];
  const {position,lines}=useMemo(()=>timingLines(q),[q]);
  const length=tempoCases.length;
  const mark=answers[index];
  const answered=mark!==undefined;
  const actor=position.turn;
  const line=lines[path];
  const end=line.length-1;
  const step=Math.min(ply,end);
  const frame=answered?line[step]:position;
  const last=frame.log.at(-1)!;
  const solved=tempoCases.filter((item,i)=>answers[i]===solution(item)).length;
  function pick(k:Answer) {
    if (answered) return;
    setPath(k===2 ? 0:k);
    setAnswers({...answers,[index]:k});
  }
  function go(n:number) {
    setIndex((n+length)%length);
    setPath(0);
    setPly(0);
    page.current?.scrollTo({ top:0 });
  }
  function switchPath(k:Answer) {
    setPly(step===end ? lines[k].length-1 : step);
    setPath(k);
  }
  const goToFork=path>0 && q.fork>0;
  return <>
    <div ref={page} className="page trial-study trial-tempo" hidden={retry}>
      <PageHead title={t('切るか、待つか')} onBack={onBack} />
      <div className="study-nav">
        <button aria-label={t('前の問題')} onClick={()=>go(index-1)}>‹</button>
        <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>go(Number(e.target.value))}>
          {tempoCases.map((item,i)=><option key={item.id} value={i}>
            {answers[i]===undefined?'':answers[i]===solution(item)?'✓ ':'× '}
            {t('第{n}問',{n:i+1})}
          </option>)}
        </select>
        <span>{t('正解 {n}',{n:solved})} / {length}</span>
        <button aria-label={t('次の問題')} onClick={()=>go(index+1)}>›</button>
      </div>
      <div className="study-title" aria-live="polite">
        <strong>{MODE_LABEL[frame.mode]}　{t('{n}手目',{n:last.ply})}　{COLOR_LABEL[last.color]} {t(last.text)}</strong>
        {answered ? <p className={mark===solution(q)?'tempo-good':''}>
          {mark===solution(q)?t('正解です'):t('不正解')}　{t('答えは「{answer}」',{answer:prediction(solution(q))})}
        </p> : <p>{t('あなたは{side}。勝ちを確定できるのは？',{side:COLOR_LABEL[actor]})}</p>}
      </div>
      <div className="study-board" inert>
        <Board key={index+':'+path} mode={frame.mode} board={frame.board} flip={actor==='B'}
          marks={{selected:null,targets:none,showTargets:false,last:last.squares,check:null}} onTap={()=>{}} />
      </div>
      {!answered ? <>
        <div className="tempo-options">
          {options.map(k=><button key={k} onClick={()=>pick(k)}>{prediction(k)}</button>)}
        </div>
        <div className="tempo-guide">
          <p><b>{route(0)}</b>{t('　直前の手でリバーシに変更。')}</p>
          <p><b>{route(1)}</b>{t('　囲碁を続行。あとで変えてもかまいません。')}</p>
          <p className="hint">{t('β1の実戦。白に2目半のコミ。どちらも最善を尽くすと考えます。回答は端末の外に送りません。')}</p>
        </div>
      </> : <>
        <div className="tempo-options">
          {options.map(k=><button key={k} onClick={()=>switchPath(k)} aria-pressed={path===k}>
            {route(k)}<b>{result(q.results[k])}</b>
          </button>)}
        </div>
        <div className="study-stops">
          <button aria-pressed={!step} onClick={()=>setPly(0)}>{t('直後')}</button>
          {goToFork && <button aria-pressed={step===q.fork} onClick={()=>setPly(q.fork)}>{t('分かれ目')}</button>}
          <button aria-pressed={step===end} onClick={()=>setPly(end)}>{t('終局')}</button>
        </div>
        <div className="study-steps">
          <button aria-label={t('1手戻る')} disabled={!step} onClick={()=>setPly(step-1)}>−</button>
          <input type="range" min={0} max={end} value={step} onChange={e=>setPly(e.target.valueAsNumber)} aria-label={t('分岐後の手数')} />
          <span>{step} / {end}</span>
          <button aria-label={t('1手進む')} disabled={step===end} onClick={()=>setPly(step+1)}>＋</button>
        </div>
        <div className="tempo-guide">
          {frame.result?.score && <strong>
            {COLOR_LABEL.B} {frame.result.score.B}　{COLOR_LABEL.W} {frame.result.score.W}
          </strong>}
          {q.fork>0 ? <p>{t('ここで見送り、{n}手後に切れるかが分かれ目。「今は待つ」と「使わず進む」を同じ手まで進めてみよう。',{n:q.fork})}</p>
            : <p>{q.results[0]===1?t('この手を逃すと、あとで変更できても相手に勝ち筋があります。')
              :t('今は囲碁を続ければ、変更権を使わなくても勝ち切れます。')}</p>}
          <p>{t('最初の選択　{pick}',{pick:prediction(mark)})}</p>
          {q.estimates && <p className="tempo-prediction">B40　{q.estimates.map((v,i)=>
            <span key={i}>{visits[i]}　{v?route(0):route(1)}</span>)}</p>}
          <p className="hint">{t('勝敗は全応手を検算済み。表示した手順と点差は一例です。「使わず進む」はこの先も一度も変えない場合です。')}</p>
        </div>
        <div className="study-notes">
          {path!==2 && <button className="btn gold" onClick={()=>setRetry(true)}>{t('この選択の直後からB40と指す')}</button>}
          <button className="btn" onClick={()=>go(index+1)}>{t('次の問題へ')}</button>
        </div>
      </>}
    </div>
    {retry && <RetryScreen Game={LocalGame} profiles={profiles} frame={line[0]} near={actor} onBack={()=>setRetry(false)} />}
  </>;
}
