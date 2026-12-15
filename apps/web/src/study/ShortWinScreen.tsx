import { useEffect, useState } from 'react';
import {
  declareChange, declineChange, findKing, inCheck, nextMode, opposite, playTurn,
  type Color, type GameState,
} from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { notation, token } from './study-move';
import {
  decisions, doneReading, initialReading, type Comparison, type Decision, type Reading, type Reply,
} from './short-win';

const none = new Set<number>();
function turnLabel(r: Reply) {
  const move = r.move.type === 'pass' ? t('パス') : notation(token(r.move));
  return r.change ? move+' → '+MODE_LABEL[r.change] : move;
}

function caption(a: Reading) {
  if (a.win) return t('{n}手以内に{side}の勝ち',{n:a.win.plies,side:COLOR_LABEL[a.win.by]});
  if (a.limited) return a.clear ? t('{n}手まで確認',{n:a.clear}) : t('判定保留');
  if (!doneReading(a)) return t('{n}手目を確認中',{n:a.clear+1});
  return t('5手では決め切れない');
}

/** 終局後の棋譜と解答後の練習専用。読み切った勝ち筋を、受け手の選択ごとに検算できる。 */
export function ShortWinScreen({s,near,initial,onBack}:{
  s:GameState; near:Color; initial:Decision; onBack:()=>void;
}) {
  const [positions] = useState(() => ({
    change:declareChange(s,nextMode(s)!), keep:declineChange(s),
  }));
  const [pair,update] = useState<Comparison>({change:initialReading(),keep:initialReading()});
  const [failed,fail] = useState(false);
  const [focus,setFocus] = useState(initial);
  const [path,walk] = useState<number[]>([]);
  const [next,select] = useState(0);
  useEffect(()=>{
    let job: Worker | undefined;
    try {
      job = new Worker(new URL('./short-win.worker.ts',import.meta.url), {type:'module'});
      job.onmessage = ({data}:MessageEvent<Comparison>) => {
        update(data);
        if (decisions.every(key=>doneReading(data[key]))) job?.terminate();
      };
      job.onerror = () => { job?.terminate(); fail(true); };
      job.postMessage(positions);
    } catch {
      job?.terminate();
      fail(true);
    }
    return () => job?.terminate();
  },[positions]);
  const result = pair[focus];
  const proof = result.win;
  let frame=positions[focus];
  let moves=proof?.moves ?? [];
  for (const i of path) {
    const r=moves[i]!;
    frame=playTurn(frame,r.move,r.change);
    moves=r.next;
  }
  const from=s.log.at(-1)!;
  const last=frame.log.at(-1)!;
  const side=frame.result ? opposite(last.color) : frame.turn;
  const check=frame.mode==='chess' && inCheck(frame,side) ? findKing(frame.board,side) : null;
  const reply=moves[next];
  const labels={change:t('今、変える'),keep:t('温存する')};
  function choose(key: Decision) {
    setFocus(key); walk([]); select(0);
  }
  return <div className="page trial-study trial-tempo trial-short">
    <PageHead title={t('5手以内に勝てる？')} onBack={onBack} />
    <div className="study-title">
      <strong>{t('{n}手目',{n:from.ply})}　{COLOR_LABEL[from.color]} {t(from.text)}　{MODE_LABEL[s.mode]} → {MODE_LABEL[positions.change.mode]}</strong>
      <p aria-live="polite">{MODE_LABEL[frame.mode]}　{path.length ?
        <>{t('{n}手後',{n:path.length})}　{COLOR_LABEL[last.color]} {t(last.text)}</> : t('直後')}</p>
    </div>
    <div className="study-board" inert>
      <Board key={focus} mode={frame.mode} board={frame.board} flip={near==='B'}
        marks={{selected:null,targets:none,showTargets:false,last:last.squares,check}} onTap={()=>{}} />
    </div>
    <div className="tempo-options double-routes short-options" aria-live="polite">
      {decisions.map(key=><button key={key} aria-pressed={key===focus} onClick={()=>choose(key)}>
        {labels[key]}<b>{failed && !doneReading(pair[key]) ? t('判定保留') : caption(pair[key])}</b>
      </button>)}
    </div>
    {failed && <p role="alert" className="hint">{t('この端末で読み切りを続けられませんでした。')}</p>}
    {proof ? <>
      <div className="study-stops double-controls">
        <button disabled={!path.length} aria-label={t('1手戻る')} onClick={()=>{
          select(path.at(-1)!); walk(path.slice(0,-1));
        }}>‹</button>
        {moves.length>1 ?
          <select aria-label={t('受け手の応手')} value={next} onChange={e=>select(Number(e.target.value))}>
            {moves.map((r,i)=><option key={i} value={i}>{i+1}/{moves.length}　{COLOR_LABEL[side]} {turnLabel(r)}</option>)}
          </select> :
          reply ? <span>{COLOR_LABEL[side]} {turnLabel(reply)}</span> :
          frame.result && <span>{t('{side}の勝ち',{side:COLOR_LABEL[proof.by]})}・{REASON_LABEL[frame.result.reason]}</span>}
        {reply ? <button onClick={()=>{walk([...path,next]); select(0);}}>{t('指す')}</button>
          : <button onClick={()=>choose(focus)}>{t('直後へ')}</button>}
      </div>
      <p className="hint">{moves.length>1 ? t('どの受けを試しても勝てる手順があります。') :
        t('勝つ側は一例。受ける側は合法な手から選べます。')}</p>
    </> : doneReading(result) && <p className="hint">
      {result.clear>0 && t('{n}手以内なら、どちらも相手の勝ちを防げます。',{n:result.clear})}
      {result.limited ? t('計算の上限に達しました。残りは未判定です。') : t('6手以降の勝敗は未判定です。')}
    </p>}
    <p className="hint">{t('相手の次の手を1手目と数えます。投了と時間切れは含めません。')}</p>
  </div>;
}
