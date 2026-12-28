import { useMemo, useState } from 'react';
import { applyMove, findKing, inCheck, legalMoves, type GameState } from '@three-rules/engine';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { MODE_LABEL } from '../labels';
import { firstChanceReplay, firstChanceReplies } from './trial-room';

function recorded(step:number) {
  return [
    t('10手目。256回読みの実戦です。黒は次に何枚返すでしょう？'),
    t('11手目。黒はc7にビショップを置き、c6とc5の2枚を返しました。'),
    t('12手目。白はb7にクイーンを置き、c6を取り返して8対8。ここでチェスへ。'),
    t('12手目の宣言。黒はc7のビショップ、白はe3のルークが王を継ぎます。b7から王手です。'),
    t('13手目。黒王がd8へ逃げる一手。白のクイーンはどこへ動けますか？'),
    t('14手目。白のクイーンがb7からd7へ。黒王は詰みました。'),
  ][step];
}

export function FirstChance({from,flip}:{from:GameState;flip:boolean}) {
  const [line,setLine]=useState<GameState[]>([]);
  const [frame,seek]=useState<number|null>(null);
  const [invalid,setInvalid]=useState(false);
  const replay=useMemo(firstChanceReplay,[]);
  const first=line[0];
  const stats=useMemo(()=>first && firstChanceReplies(first),[first]);
  const position=line.at(-1)??from;
  const showing=frame!==null;
  const s=showing?replay[frame]!:position;
  const over=line.length===3||position.stage==='change';
  const black=s.board.filter(p=>p?.color==='B').length;
  const white=s.board.filter(p=>p?.color==='W').length;
  const pawns=useMemo(()=>{
    const squares=new Map<number,GameState>();
    if(showing||over)return squares;
    for(const m of legalMoves(position)){
      if(m.type!=='place'||m.kind!=='P')continue;
      const next=applyMove(position,m);
      if(line.length===1 && stats?.early && next.stage!=='change')continue;
      squares.set(m.at,next);
    }
    return squares;
  },[showing,over,position,line.length,stats]);
  const tap=(at:number)=>{
    const after=pawns.get(at);
    setInvalid(!after);
    if(after)setLine([...line,after]);
  };
  const back=(n:number)=>{setLine(line.slice(0,n));setInvalid(false);};
  const solved=over&&line.length===3&&s.stage==='change'&&!showing;
  const caption=()=>{
    if(showing)return recorded(frame);
    if(invalid)return t('印のついたマスを選んでください。');
    if(!stats)return t('11手目。黒のポーンを仮置きしよう。白のどの応手にも、黒が13手目に先に変えられる場所は一つです。');
    if(line.length===1)return stats.early
      ? t('白が先に変えられる手が{n}通りあります。印に白のポーンを置いて確かめよう。',{n:stats.early})
      : stats.answers===stats.total
        ? t('正解。白の全{n}通りに黒が先に変えられます。白のポーンを置いてみよう。',{n:stats.answers})
        : t('白の応手によっては、黒も変えられません。');
    if(line.length===2)return over
      ? t('白が8対8にできました。12手目に白がチェスに変えられます。黒の11手目を選び直そう。')
      : t('13手目。黒のポーンをどこへ置くと、どちらも8枚以上でチェスへ移れる？');
    return solved
      ? t('黒が先に変えられます。白の手を替えても成功するかな？　この先の勝敗はまだ分かりません。')
      : t('ここでは変えられません。「一手戻る」で別の場所を試そう。');
  };
  const check=s.mode==='chess'&&inCheck(s,'B')?findKing(s.board,'B'):null;
  return <>
    <div className="chance-count"><b>{t('黒 {black}枚　白 {white}枚',{black,white})}</b>
      <span>{showing?MODE_LABEL[s.mode]:t('ポーンで仮置き')}</span></div>
    <div className="study-board six-board" inert={showing||over}>
      <Board key={showing?'game':'try'} board={s.board} mode={s.mode} flip={flip}
        marks={{selected:null,targets:new Set(pawns.keys()),showTargets:true,last:s.log.at(-1)!.squares,check}} onTap={tap}/>
    </div>
    <p className={'even-condition chance-tip'+(solved?' solved':'')} aria-live="polite">{caption()}</p>
    <div className="six-controls chance-actions">
      {showing ? <>
        <button type="button" disabled={!frame} onClick={()=>seek(frame-1)}>{t('前の手')}</button>
        <button type="button" disabled={frame===replay.length-1} onClick={()=>seek(frame+1)}>{t('次の手')}</button>
        <button type="button" onClick={()=>seek(null)}>{t('仮置きに戻る')}</button>
      </> : <>
        <button type="button" disabled={!line.length&&!invalid} onClick={()=>back(0)}>{t('11手目から')}</button>
        <button type="button" disabled={!line.length} onClick={()=>back(line.length-1)}>{t('一手戻る')}</button>
        <button type="button" onClick={()=>{setInvalid(false);seek(0);}}>{t('AIの実戦')}</button>
      </>}
    </div>
  </>;
}
