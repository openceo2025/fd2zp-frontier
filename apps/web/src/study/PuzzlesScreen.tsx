import { useMemo, useState } from 'react';
import {
  chessMoves, findKing, inCheck, opposite, placementTargets, squareName, type ChessMove, type Square,
} from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { chess, notation } from './mate';
import { depths, missed, problemIndex, problems, startPosition, tryPlacement, winningSquares, type Puzzle } from './problems';
import { RetryScreen } from './RetryScreen';

interface Props {
  profiles: Profiles;
  problem?: string|null;
  onBack: () => void;
}
type Line = NonNullable<ReturnType<typeof tryPlacement>>;

export function PuzzlesScreen({ profiles, onBack, problem }: Props) {
  const [index, setIndex] = useState(() => problemIndex(problem ?? null));
  const [solved, setSolved] = useState<ReadonlySet<number>>(new Set());
  const [play, setPlay] = useState(false);
  const start = useMemo(() => startPosition(problems[index]!),[index]);
  const total = problems.length;
  const nextMiss = missed.find(i=>i>index) ?? missed[0];
  return <><div className="page trial-study trial-puzzles" hidden={play}>
    <PageHead title={t('実戦の3手詰め')} onBack={onBack} />
    <div className="study-nav">
      <button aria-label={t('前の問題')} onClick={() => setIndex((index+total-1)%total)}>‹</button>
      <select aria-label={t('問題を選ぶ')} value={index} onChange={e => setIndex(Number(e.target.value))}>
        {problems.map((q,i) => <option key={q.history} value={i}>
          {solved.has(i) ? '✓ ' : ''}{t('第{n}問', {n:i+1})}　{COLOR_LABEL[q.side?'B':'W']}　{t('{n}手目',{n:q.ply})}
        </option>)}
      </select>
      <span>{solved.size} / {total}</span>
      <button aria-label={t('次の問題')} onClick={() => setIndex((index+1)%total)}>›</button>
    </div>
    <Exercise key={index} q={problems[index]!} start={start} onPlay={()=>setPlay(true)}
      onSolve={() => setSolved(new Set([...solved,index]))} onNext={() => setIndex((index+1)%total)} />
    {nextMiss!==undefined && nextMiss!==index &&
      <button className="btn" onClick={()=>setIndex(nextMiss)}>
        {t('両AIが256回で逃した3手詰めへ')}
      </button>}
  </div>
  {play && <RetryScreen Game={LocalGame} profiles={profiles} frame={start} near={start.turn} onBack={()=>setPlay(false)} />}
  </>;
}

function Exercise({ q, start, onPlay, onSolve, onNext }: {
  q:Puzzle; start:ReturnType<typeof startPosition>; onPlay:()=>void; onSolve:()=>void; onNext:()=>void;
}) {
  const [line, setLine] = useState<Line|null>(null);
  const [branch, setBranch] = useState(-1);
  const [selected, setSelected] = useState<Square|null>(null);
  const [choices, setChoices] = useState<ChessMove[]>([]);
  const [correct, setCorrect] = useState<Record<number,ChessMove>>({});
  const [shown, setShown] = useState(false);
  const [message, setMessage] = useState('');
  const me=start.turn, other=opposite(me);
  const reply=line?.replies[branch];
  const end=correct[branch];
  const n=Object.keys(correct).length;
  const done=!!line && n===line.replies.length;
  const frame=reply ? end ? chess(reply.next,end) : reply.next : line?.state ?? start;
  const available=selected===null ? [] : chessMoves(frame).filter(m=>m.from===selected);
  const targets=new Set(!line ? placementTargets(start) : available.map(m=>m.to));
  const last=reply ? frame.log.at(-1)!.squares : line ? [line.at,findKing(frame.board,me),findKing(frame.board,other)] : [];
  const check=line && inCheck(frame,other) ? findKing(frame.board,other) : null;
  const nextOpen=line?.replies.findIndex((_,i)=>!correct[i]) ?? -1;
  function switchTo(i: number) {
    setBranch(i);
    setSelected(null);
    setChoices([]);
    setMessage('');
  }
  function reset() {
    setCorrect({});
    setLine(null);
    setShown(false);
    switchTo(-1);
  }
  function mate(m: ChessMove) {
    setSelected(null);
    setChoices([]);
    if (!reply?.mates.some(v=>notation(v)===notation(m))) {
      setMessage(t('{move} では詰みません。',{move:notation(m)}));
      return;
    }
    setCorrect({ ...correct, [branch]:m });
    setMessage('');
    if (n+1===line!.replies.length) onSolve();
  }
  function tap(at: Square) {
    if (!line) {
      if (!targets.has(at)) return setMessage(t('印のあるマスにポーンを置きます。'));
      const attempt=tryPlacement(start,at);
      if (!attempt) return setMessage(t('その手ではチェスに変えられません。'));
      if (attempt.refutation) return setMessage(t('{at} には {move}。その次の一手では詰みません。',
        {at:squareName(at),move:notation(attempt.refutation.move)}));
      setLine(attempt);
      switchTo(-1);
      return;
    }
    if (!reply || end) return;
    const moves=available.filter(v=>v.to===at);
    if (moves.length>1) return setChoices(moves);
    if (moves[0]) return mate(moves[0]);
    setMessage('');
    setChoices([]);
    setSelected(frame.board[at]?.color===me && selected!==at ? at : null);
  }
  function reveal(at: Square) {
    const solution=tryPlacement(start,at)!;
    setLine(solution);
    setCorrect(Object.fromEntries(solution.replies.map((r,i)=>[i,r.mates[0]!])));
    setShown(true);
    switchTo(line?.at===at && branch>=0 ? branch : 0);
  }
  const hint=!line ? t('ポーンを置いてチェスへ。相手がどう指しても次で詰む場所は？')
    : !reply ? t('白王 {white}　黒王 {black}',{white:squareName(findKing(frame.board,'W')), black:squareName(findKing(frame.board,'B'))})
    : end ? t('{move} で詰み',{move:notation(end)}) : t('駒を選び、移動先を押してください。');
  const title=done ? shown ? t('詰みの手順') : t('正解！　全ての応手を詰ませました')
    : !line ? t('{side}番　リバーシから3手',{side:COLOR_LABEL[me]})
    : !reply ? t('チェスに変更。相手の応手を選びます') : end ? t('詰み！　残り{n}通り',{n:line.replies.length-n})
    : t('{side}番　あと1手',{side:COLOR_LABEL[me]});
  return <>
    <div className="study-title" aria-live="polite"><strong>{title}</strong><p>{hint}</p></div>
    <div className="study-board">
      <Board board={frame.board} mode={frame.mode} flip={me==='B'}
        marks={{selected,targets,showTargets:true,last,check}} onTap={tap} />
    </div>
    {line && <div className="study-stops branches">
      <button aria-pressed={branch<0} onClick={()=>switchTo(-1)}>{t('直後')}</button>
      {line.replies.length<=3 ? line.replies.map((r,i)=>
        <button key={i} aria-pressed={branch===i} onClick={()=>switchTo(i)}>
          {correct[i]?'✓ ':''}{notation(r.move)}
        </button>)
        : <select aria-label={t('相手の応手')} value={branch} onChange={e=>switchTo(Number(e.target.value))}>
          <option value={-1}>{t('応手を選ぶ')}</option>
          {line.replies.map((r,i)=><option key={i} value={i}>{correct[i]?'✓ ':''}{notation(r.move)}</option>)}
        </select>}
      <span>{n}/{line.replies.length}</span>
    </div>}
    {choices.length>0 && <div className="study-stops" role="group" aria-label={t('昇格する駒')}>
      {choices.map(m=><button key={m.promotion} onClick={()=>mate(m)}>{m.promotion}</button>)}
    </div>}
    {message && <p role="status" className="mate-message">{message}</p>}
    {nextOpen>=0 && (!reply || end) && <button className="btn gold" onClick={()=>switchTo(nextOpen)}>
      {t('次の応手を試す')}</button>}
    <div className="btn-row study-path">
      <button className="btn" onClick={reset}>{t('初手に戻る')}</button>
      {done ? <button className="btn gold" onClick={onNext}>{t('次へ')}</button>
        : <button className="btn" onClick={()=>reveal(line?.at ?? winningSquares(q)[0]!)}>{t('答えを見る')}</button>}
    </div>
    {done && <>
      <div className="study-stops puzzles-answers">
        {winningSquares(q).map(sq=><button key={sq} aria-pressed={line.at===sq} onClick={()=>reveal(sq)}>
          P {squareName(sq)}</button>)}
      </div>
      {([['B40',q.attempts],['A50',q.large]] as const).map(([model,attempts])=>
        <section className="puzzles-scores" key={model} aria-label={model}>
        <strong>{t('同じ局面で{model}が選んだ手',{model})}</strong>
        {attempts.map((a,i)=><p key={i}>
          <span>{t('{n}回',{n:depths[i]!})}</span>
          <span>{'KQRBNP'[(a.move>>6)&7]} {squareName(a.move & 63)}　{a.to===0?t('変更'):t('温存')}</span>
          <b>{a.complete ? t('全て詰み') : a.choice==='found' ? t('一部見逃し') : t('別の選択')}</b>
        </p>)}
      </section>)}
      <p className="hint">{t('どちらのAIにも詰みがあることを知らせていません。別の選択でも、もっと長い手順で勝てる可能性があります。')}</p>
    </>}
    <button className="btn" onClick={onPlay}>{t('出題図からAIと対局')}</button>
    <p className="hint">{t('β1の実戦から。初手はポーンで解けます。対局では好きな駒を使えます。')}</p>
  </>;
}
