import { useMemo, useState } from 'react';
import { applyMove, legalMoves, reversiLegalPoints, squareName, trialSettings,
  type Color, type GameState } from '@three-rules/engine';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { COLOR_LABEL } from '../labels';

/** 実戦の9手目に、毎回同じ盤から白のポーンを1個仮置き。駒は対局開始時に持ち越さない。 */
export function SixthPoint({from,flip}:{from:GameState;flip:boolean}) {
  const [at,put]=useState<number|null>(null);
  const [side,view]=useState<Color>('B');
  const [invalid,warn]=useState(false);
  const candidates=useMemo(()=>new Map(legalMoves(from).flatMap(m=>
    m.type==='place'&&m.kind==='P' ? [[m.at,m] as const] : [])),[from]);
  const move=at===null ? undefined : candidates.get(at);
  const after=move ? applyMove(from,move) : from;
  const spots={B:reversiLegalPoints(after.board,'B'),W:reversiLegalPoints(after.board,'W')};
  const min=trialSettings(from.edition)!.reversiPoints;
  const ok=after.stage==='change';
  function tap(sq:number|null){
    if (sq!==null&&!candidates.has(sq)) {warn(true);return;}
    warn(false);
    put(sq===at ? null : sq);
  }
  return <>
    <div className="study-board six-board">
      <Board board={after.board} mode="go" flip={flip} key={at??-1}
        marks={{selected:at,targets:new Set(spots[side]),showTargets:true,last:[],check:null}} onTap={tap}/>
    </div>
    <div className="six-controls" role="group" aria-label={t('リバーシの着点を表示')}>
      {(['B','W'] as const).map(c=><button type="button" key={c} aria-pressed={side===c}
        onClick={()=>{view(c);warn(false);}}>{t('{color} {n}か所',{color:COLOR_LABEL[c],n:spots[c].length})}</button>)}
      <button type="button" disabled={at===null&&!invalid} onClick={()=>tap(null)}>{t('仮置きを消す')}</button>
    </div>
    <p className={'even-condition six-tip'+(ok&&!invalid?' solved':'')} aria-live="polite">
      {invalid ? t('そこには置けません。空いたマスを選んでください。')
        : at===null ? t('白のポーンを仮置きして、双方の着点を{n}か所以上に。黒と白のボタンで印を切り替えます。',{n:min})
        : ok ? t('{at}で変更できます。実際に指すときは、リバーシを予約してから置きます。',{at:squareName(at)})
        : t('{at}では双方{n}か所に届きません。別のマスを試してみよう。',{at:squareName(at),n:min})}
    </p>
  </>;
}
