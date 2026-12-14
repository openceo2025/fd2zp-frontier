import { useState } from 'react';
import { chessMoves, parseSquare, squareName, type ChessMove, type Square } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { chess, notation, placements, position, switchAt } from './mate';

type Line = NonNullable<ReturnType<typeof switchAt>>;
const title = () => t('王を継ぐ3手詰め');
export function MateScreen({ onBack }: { onBack: () => void }) {
  const [line,setLine] = useState<Line|null>(null);
  const [branch,setBranch] = useState<number|null>(null);
  const [selected,setSelected] = useState<Square|null>(null);
  const [promote,setPromote] = useState<ChessMove[]>([]);
  const [solved,setSolved] = useState<Record<number,ChessMove>>({});
  const [message,setMessage] = useState('');
  const [answer,setAnswer] = useState(false);
  const reply = branch===null ? null : line?.responses[branch];
  const mate = branch===null ? null : solved[branch];
  const done = !!line && Object.keys(solved).length===line.responses.length;
  const frame = reply ? (mate ? chess(reply.next,mate) : reply.next) : line?.state ?? position;
  const available = selected===null ? [] : chessMoves(frame).filter(m => m.from===selected);
  const squares = !line ? placements : new Set(available.map(m => m.to));
  function changeReply(idx: number|null) {
    setBranch(idx);
    setSelected(null);
    setPromote([]);
    setMessage('');
  }
  function reset() {
    setLine(null);
    setAnswer(false);
    setSolved({});
    changeReply(null);
  }
  function attempt(move: ChessMove) {
    if (!reply || branch===null) return;
    setSelected(null);
    setPromote([]);
    if (reply.mates.some(m => notation(m)===notation(move))) {
      setSolved({ ...solved, [branch]: move });
      setMessage('');
    } else setMessage(t('{move} では詰みません。', { move: notation(move) }));
  }
  function tap(at: Square) {
    if (!line) {
      if (!placements.has(at)) return setMessage(t('印のあるマスに黒のポーンを置けます。'));
      const trial = switchAt(at);
      if (!trial) return setMessage(t('その手ではチェスに変えられません。'));
      if (!trial.forced) {
        const reply = trial.responses.find(r => !r.mates.length)!;
        return setMessage(t('{at} には白 {move}。次の一手では詰みません。', { at:squareName(at), move:notation(reply.move) }));
      }
      setLine(trial);
      changeReply(null);
      return;
    }
    if (mate || !reply) return;
    const moves = available.filter(m => m.to===at);
    if (moves.length>1) return setPromote(moves);
    if (moves[0]) return attempt(moves[0]);
    setMessage('');
    setPromote([]);
    setSelected(at!==selected && frame.board[at]?.color==='B' ? at : null);
  }
  function reveal() {
    const result = switchAt(parseSquare('f2'))!;
    setLine(result);
    setSolved(Object.fromEntries(result.responses.map((r,i) => [i,r.mates[0]!])));
    setAnswer(true);
    changeReply(branch ?? 0);
  }
  const marked = reply ? frame.log.at(-1)!.squares : line ? [line.at,line.entry.kings.W] : [];
  return <div className="page trial-study trial-mate">
    <PageHead title={title()} onBack={onBack} />
    <div className="study-title" aria-live="polite">
      <strong>{!line ? t('試作時の実戦　黒番・61手目') : done ? (answer ? t('詰みの手順') : t('正解！　全ての応手を詰ませました'))
        : !reply ? t('王の継承　白王はe1へ') : mate ? t('詰み！　もう一方の応手も試そう') : t('黒番　あと1手')}</strong>
      <p>{!line ? t('黒のポーンを置いてチェスへ。白がどう指しても次で詰む場所は？')
        : !reply ? t('白の応手を選んでください。') : mate ? t('黒 {move} で詰み', { move:notation(mate) })
        : t('黒の駒を選び、移動先を押してください。')}</p>
    </div>
    <div className="study-board">
      <Board board={frame.board} mode={frame.mode} flip
        marks={{ selected, targets:squares, showTargets:true, last:marked,
                 check:line && (!reply || mate) ? (mate ? reply!.move.to : line.entry.kings.W) : null }}
        onTap={tap} />
    </div>
    {line && <div className="study-stops mate-lines">
      <button aria-pressed={branch===null} onClick={() => changeReply(null)}>{t('直後')}</button>
      {line.responses.map((r,i) => <button key={i} aria-pressed={branch===i} onClick={() => changeReply(i)}>
        {solved[i] ? '✓ ' : ''}{t('白')} {notation(r.move)}
      </button>)}
    </div>}
    {promote.length>0 && <div className="study-stops" role="group" aria-label={t('昇格する駒')}>
      {promote.map(m => <button key={m.promotion} onClick={() => attempt(m)}>{m.promotion}</button>)}
    </div>}
    {message && <p role="status" className="mate-message">{message}</p>}
    {done && <p className="hint mate-note">{t('黒のf2がe3とd4を反転。白王がe1で王手を受けます。d1にはf1でクイーンかルークに昇格。f1にはh1のビショップをg2へ。実戦のAIは初手にg2を選び、94手目に負けました。')}</p>}
    {done && <p className="hint">{t('B40に黒を持たせると、β1で基本64回探索ではf3、256回ではb2を選び、どちらも変更を見送りました。20回ではf2から変更。読みを増やすほど良くなるとは限らない一例です。')}</p>}
    <div className="btn-row study-path">
      <button className="btn" onClick={reset}>{t('初手に戻る')}</button>
      {!done ? <button className="btn" onClick={reveal}>{t('答えを見る')}</button>
        : <button className="btn gold" onClick={onBack}>{t('切り札の研究')}</button>}
    </div>
    <p className="hint">{t('この問題は試作案のルールです。双方8枚以上で王を継承できます。黒の王はh8に残り、g7の王はポーンに。白は自陣の最奥、中央寄りの駒が王になります。')}</p>
  </div>;
}
