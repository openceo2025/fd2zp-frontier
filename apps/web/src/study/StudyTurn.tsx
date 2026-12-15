import { useMemo, useState } from 'react';
import {
  allowedKinds, countOnBoard, findKing, hasChange, inCheck, legalMoves, nextMode, opposite, squareName,
  type Color, type GameState, type Kind, type Move, type Square,
} from '@three-rules/engine';
import { t } from '../i18n';
import { Board } from '../game/Board';
import { PieceTray } from '../game/Controls';
import { COLOR_LABEL, KIND_LABEL, MODE_LABEL } from '../labels';
import { token, notation, preview } from './study-move';

interface TurnProps {
  state:GameState;
  owner:Color;
  canPlay:boolean;
  choose:boolean;
  compare?: boolean;
  switchOnly?: boolean;
  focus?: Square;
  measurement?: 'flip' | 'balance';
  submit:(m:Move,change:boolean)=>void;
}
export function StudyTurn({state:s,owner,canPlay,choose,submit,compare,focus,switchOnly,measurement}:TurnProps) {
  const moves=useMemo(()=>canPlay?legalMoves(s):[],[s,canPlay]);
  const chess=s.mode==='chess';
  const kinds=canPlay&&!chess?allowedKinds(s):[];
  const [piece,pick]=useState<Kind>(kinds.includes('P')?'P':kinds[0]??'P');
  const [sel,select]=useState<Square|null>(null);
  const [to,dest]=useState<Square|null>(null);
  const [promotion,promote]=useState<Kind>();
  const [show,reveal]=useState(false);
  const [passing,passInstead]=useState(false);
  const passMove=moves.find(m=>m.type==='pass');
  const pass=passing||moves.length===1?passMove:undefined;
  const origins=new Set(moves.flatMap(m=>m.type==='move'?[m.from]:[]));
  const targets=new Set(moves.flatMap(m=>m.type==='move'?m.from===sel?[m.to]:[]:m.type==='place'?[m.at]:[]));
  const moving=moves.filter(m=>m.type==='move'&&m.from===sel&&m.to===to);
  const action=chess?moving.find(m=>m.type==='move'&&m.promotion===promotion):
    pass??moves.find(m=>m.type==='place'&&m.at===sel&&m.kind===piece);
  const candidate=useMemo(()=>canPlay&&action&&choose?preview(s,action):undefined,[canPlay,s,action,choose]);
  const fire=show&&candidate?.fire;
  const shown=fire||s;
  const defender=shown.result?opposite(shown.log.at(-1)!.color):shown.turn;
  const check=shown.mode==='chess'&&inCheck(shown,defender)?findKing(shown.board,defender):null;
  function tap(a:Square) {
    if(!canPlay||fire)return;
    if(chess){
      if(targets.has(a)){
        dest(a);promote(undefined);
      } else if(origins.has(a)||sel===a){
        select(sel===a?null:a);dest(null);promote(undefined);
      }
    } else if(targets.has(a)) { passInstead(false);select(sel===a?null:a); }
  }
  const go=(switching:boolean)=>{ if(action)submit(action,switching); };
  const next=choose&&hasChange(s)?nextMode(s):null;
  return <>
    <div className={'study-board'+(fire?' both-preview':'')} inert={!canPlay||!!fire}>
      <Board key={shown.mode} board={shown.board} mode={shown.mode} flip={owner==='B'} onTap={tap}
        marks={{selected:fire?null:canPlay?sel:focus??null,targets:chess&&sel===null?origins:targets,showTargets:canPlay&&!fire,
          last:shown.log.at(-1)?.squares??[],check}}/>
    </div>
    {canPlay&&!chess&&targets.size>0&&kinds.length>1&&<PieceTray state={s} color={s.turn} selected={piece} allowed={kinds}
      onSelect={k=>{pick(k);reveal(false);passInstead(false)}}/>}
    {canPlay&&moving.length>1&&<div className="study-stops">
      {moving.map(m=>m.type==='move'&&m.promotion?
        <button key={m.promotion} aria-pressed={m.promotion===promotion} onClick={()=>promote(m.promotion)}>
          {m.promotion}　{KIND_LABEL[m.promotion]}</button>:null)}
    </div>}
    {canPlay&&<div className="both-choice" aria-live="polite">
      <span>{pass?t('パス'):action?notation(token(action)):chess?
        sel===null?t('動かす駒を選ぶ'):to===null?t('行き先を選ぶ'):t('昇格先を選ぶ'):
        KIND_LABEL[piece]+'　'+t('置くマスを選ぶ')}</span>
      {measurement && candidate && <span className="turn-count">
        {measurement==='flip'?t('反転 {n}枚',{n:candidate.stay.log.at(-1)!.flipped.length}):
          t('白{w} 黒{b}',{w:countOnBoard(candidate.stay.board,'W'),b:countOnBoard(candidate.stay.board,'B')})}
      </span>}
      {passMove&&moves.length>1&&<button aria-pressed={!!pass} disabled={!!fire}
        onClick={()=>{select(null);passInstead(!passing)}}>{t('パス')}</button>}
      {candidate?.fire?<button aria-pressed={show} onClick={()=>reveal(!show)}>
        {show?compare?t('元の盤に戻る'):t('置く前に戻る'):compare?t('変更後を見る'):t('チェスの盤を見る')}</button>:candidate&&
        <span>{candidate.stay.result?compare?t('この手で終局'):t('石数で決着'):t('今は切れません')}</span>}
    </div>}
    {fire&&fire.mode==='chess'&&<p className="both-hint both-kings" role="status">
      <b>{t('変更後の王')}</b>
      <span>{COLOR_LABEL.B} {squareName(findKing(fire.board,'B')!)}</span>
      <span>{COLOR_LABEL.W} {squareName(findKing(fire.board,'W')!)}</span>
      {check!==null&&<span>{t('王手')}</span>}
    </p>}
    {fire&&fire.mode!=='chess'&&<p className="both-hint" role="status">
      {t('変更後の盤　{mode}',{mode:MODE_LABEL[fire.mode]})}
    </p>}
    {canPlay&&switchOnly?<button className="btn gold" disabled={!candidate?.fire} onClick={()=>go(true)}>
      {t('この手で切り札を試す')}
    </button>:canPlay&&compare?<div className={'tempo-options double-routes one-options'+(next?'':' only')}>
      {next&&<button disabled={!candidate?.fire} onClick={()=>go(true)}>{t('{mode}に変える',{mode:MODE_LABEL[next]})}</button>}
      <button disabled={!action} onClick={()=>go(false)}>{candidate?.stay.result?t('この手で終局'):
        candidate?.fire?t('温存する'):t('この一手で勝負')}</button>
    </div>:canPlay&&(choose?<div className="tempo-options double-routes">
      <button disabled={!candidate?.fire} onClick={()=>go(true)}>{t('チェスに変える')}</button>
      <button disabled={!action} onClick={()=>go(false)}>{candidate?.stay.result?t('石数で決着'):t('リバーシを続ける')}</button>
    </div>:<button className="btn both-move" disabled={!action} onClick={()=>go(false)}>
      {pass?t('パス'):chess?t('この手を指す'):t('ここに置く')}
    </button>)}
  </>;
}
