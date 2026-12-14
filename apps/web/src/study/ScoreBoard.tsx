import { t } from '../i18n';
import { levels, models, scores, type Guess, type Hit, type Level, type Picks } from './versus';

interface Props {
  i:number;
  picks:Picks;
  level:Level;
  onLevel:(level:Level)=>void;
  hit:Hit;
  guess:Guess;
  label:(k:number)=>string;
  inspecting:number;
  onInspect:(choice:number)=>void;
}

export function ScoreBoard({i,picks,level,onLevel,hit,guess,label,inspecting,onInspect}:Props) {
  if (picks[i]===undefined) return null;
  const total=scores(picks,hit,guess,level);
  return <div className="trial-scores">
    <div className="score-head">
      <strong>{t('答えた{n}問の正解数',{n:total.answered})}</strong>
      <label>{t('AIの探索')}
        <select value={level} onChange={e=>onLevel(e.target.value as Level)}>
          {levels.map(v=><option key={v} value={v}>{v}</option>)}
        </select>
      </label>
    </div>
    <div className="score-picks">
      {(['me',...models] as const).map(who=>{
        const k=who==='me'?picks[i]!:guess(who,level,i);
        const name=who==='me'?t('あなた'):who.toUpperCase();
        return <button key={who} type="button" aria-pressed={inspecting===k} onClick={()=>onInspect(k)}>
          <span>{name} <strong>{total[who]}</strong></span>
          <b className={hit(i,k)?'tempo-good':''}>{hit(i,k)?'✓':'×'} {label(k)}</b>
        </button>;
      })}
    </div>
  </div>;
}
