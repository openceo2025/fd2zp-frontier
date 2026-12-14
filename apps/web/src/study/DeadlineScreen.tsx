import { useMemo, useState } from 'react';
import { placementTargets, squareName } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { COLOR_LABEL } from '../labels';
import { deadlineStart, tryDeadline } from './deadline';

export function DeadlineScreen({ onBack }: { onBack: () => void }) {
  const start=useMemo(deadlineStart,[]);
  const [choice,setChoice]=useState<ReturnType<typeof tryDeadline>>(null);
  const [cursor,setCursor]=useState(0);
  const [again,setAgain]=useState(false);
  const frame=choice?.frames[cursor] ?? start;
  const last=frame.log.at(-1)!;
  const done=choice?.canFinish && cursor===2;
  const finish=choice?.canFinish && cursor===1;
  const row=choice?.row;
  const label=(name: string) => name==='pass' ? t('パス') : name;
  const targets=new Set(!choice || finish ? placementTargets(frame) : choice.white);
  const depth=choice ? choice.frames.length-1 : 0;
  function play(name: string) {
    if (finish) {
      if (name==='pass') setCursor(2);
      else setAgain(true);
    } else if (!choice) {
      const picked=tryDeadline(start,name);
      setChoice(picked);
      setCursor(picked?.canFinish ? 1 : 0);
    }
  }
  function reset() {
    setChoice(null);
    setCursor(0);
    setAgain(false);
  }
  return <div className="page trial-study trial-due">
    <PageHead title={t('35手目の罠')} onBack={onBack} />
    <div className="study-title" aria-live="polite">
      <strong>{row ? t('黒 {play}　リバーシの着手点　黒{b}・白{w}', {play:label(row.play), b:row.B, w:row.W})
        : t('v1.3の実戦　囲碁の35手目・黒番')}</strong>
      <p>{!row ? t('3手以内に、囲碁で勝てますか？')
        : done ? t('連続パスで黒の5.5目勝ち')
        : finish ? t('白はパス。黒の次の一手は？')
        : row.forced ? cursor ? t('リバーシ　{n}手目　{side} {move}',
            {n:cursor,side:COLOR_LABEL[last.color],move:last.squares.length ? squareName(last.squares[0]!) : t('パス')})
          : t('リバーシに強制変更。次は白です。')
        : t('囲碁が続きます。白にまだ手があります。')}</p>
    </div>
    <div className="study-board" inert={!!choice && !finish}>
      <Board key={row?.play ?? 'start'} board={frame.board} mode={frame.mode} flip
        marks={{ selected:null, targets, showTargets:true,
          last:finish ? choice!.frames[0]!.log.at(-1)!.squares : last.squares, check:null }}
        onTap={(at) => { if (targets.has(at)) play(squareName(at)); }} />
    </div>
    {row?.forced && <div className="study-stops">
      <button onClick={()=>setCursor(0)} disabled={!cursor}>{t('直後')}</button>
      <button onClick={()=>setCursor(cursor-1)} disabled={!cursor}>{t('1手戻る')}</button>
      <button onClick={()=>setCursor(cursor+1)} disabled={cursor===depth}>{t('1手進む')}</button>
      <button onClick={()=>setCursor(depth)} disabled={cursor===depth}>{t('終局')}</button>
    </div>}
    <div className={finish ? 'due-action' : 'btn-row'}>
      {(!choice || finish) && <button className="btn gold" onClick={()=>play('pass')}>{t('パス')}</button>}
      {choice && <button className="btn" onClick={reset}>{t('別の手を試す')}</button>}
    </div>
    <div className="due-status" aria-live="polite">
      {!row ? <>
        <p>{t('白がチェスから囲碁へ変えました。黒には切り札が残っています。')}</p>
        <p><strong>{t('この手が期限。')}</strong>{t('着手後に、リバーシで双方が5か所以上に置けると強制変更です。黒の置く場所を選ぶか、パスしてください。')}</p>
      </> : done ? <>
        <strong className="won">{t('黒35目、白はコミ込みで29.5目。')}</strong>
        <p>{t('黒の着手点を4か所に減らし、白には置く場所を残さない一手でした。最後は終局が変更より先です。')}</p>
        <p className="hint">{t('すぐリバーシに変わる5通りは、すべて白の勝ち。別の手で最善の続きを確かめられます。')}</p>
      </> : finish ? <>
        <p>{t('黒の着手点が5か所に届かず、変更は延期。白はどこにも置けません。')}</p>
        {again && <p><strong>{t('石を置くと、連続パスになりません。')}</strong></p>}
      </> : row.forced ? <>
        <strong>{t('最善同士で白の{n}石勝ち。', { n:-(row.margin!) })}</strong>
        <p>{t('このリバーシの全応手を終局まで調べました。上のボタンで最善手の一例をたどれます。')}</p>
      </> : <>
        <strong>{t('白が置ける点は{n}か所。', { n:choice!.white.length })}</strong>
        <p>{t('白が石を置けば、次の黒の手では連続パスになりません。この先の勝敗は未判定です。')}</p>
      </>}
    </div>
  </div>;
}
