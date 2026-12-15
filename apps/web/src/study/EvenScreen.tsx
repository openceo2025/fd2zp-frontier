import { useCallback, useEffect, useMemo, useState } from 'react';
import { MODES, opposite, phasePly, type Color, type GameState } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import type { Challenge } from '../game/lab';
import { WEB_LARGE, WEB_OPPONENT, type LocalModel } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { compareFrom, example, options, samples } from './even';
import { useDuel } from './useDuel';

const tc=TIME_CONTROLS[1]!.tc;
type Side='beta'|'e3';
type Props={profiles:Profiles;problem?:string|null;onBack:()=>void;source?:GameState[]};
const modes:Side[]=['beta','e3'];
const names={beta:'β1',e3:'E3'};

function label(s:GameState) {
  if (!s.log.length) return t('{mode}の初期配置',{mode:MODE_LABEL[s.mode]});
  return t('{n}手目　{modes}',{n:s.log.length+1,modes:s.modes.map(m=>MODE_LABEL[m]).join(' → ')});
}

function Result({game,store,next,onCompare}:{
  game:GameState;store:(game:GameState)=>void;next:Side;onCompare:()=>void;
}) {
  useEffect(()=>store(game),[game,store]);
  return <button className="btn" onClick={onCompare}>{t('同じ盤を{version}で見る',{version:names[next]})}</button>;
}

export function EvenScreen({profiles,problem,onBack,source}:Props) {
  const list=useMemo(()=>source??Array.from({length:samples.length+MODES.length},(_,i)=>example(i)),[source]);
  const [index,pick]=useState(()=>Number.isInteger(Number(problem))&&list[Number(problem)-1]?Number(problem)-1:0);
  const [edition,setEdition]=useState<Side>('e3');
  const [other,defend]=useState(false);
  const [model,chooseModel]=useState<LocalModel>(WEB_LARGE);
  const [sims,chooseDepth]=useState<Challenge['sims']>(64);
  const [help,rules]=useState(false);
  const [results,record]=useState<Record<string,string>>({});
  const pair=useMemo(()=>compareFrom(list[index]!),[index,list]);
  const counts=useMemo(()=>({beta:options(pair.beta),e3:options(pair.e3)}),[pair]);
  const from=pair[edition],mark=counts[edition];
  const near:Color=other?opposite(from.turn):from.turn;
  const challenge={id:model,sims};
  const {seq,setSeq,status,begin}=useDuel(challenge,edition==='e3');
  const waiting=status==='waiting';
  const key=[index,model,sims,near].join('/');
  const next=edition==='beta'?'e3':'beta';
  const guide=help&&<RulesScreen edition={from.edition} onClose={()=>rules(false)}/>;
  const remember=useCallback((game:GameState)=>{
    if (game.result) {
      const w=game.result.winner;
      record(r=>({...r,[key+edition]:w===near?t('勝ち'):w?t('負け'):t('引き分け')}));
    }
  },[key,edition,near]);
  if (seq) return <>
    <LocalGame key={seq} profiles={profiles} practice cpu tc={tc} challenge={challenge} edition={from.edition}
      resume={{game:from,cpu:true,near,tc,challenge,clocks:{W:tc.base,B:tc.base}}}
      onRules={()=>rules(true)} onRestart={()=>setSeq(n=>n+1)} onExit={()=>setSeq(0)}
      studyResult={game=><Result game={game} store={remember} next={next}
        onCompare={()=>{setEdition(next);setSeq(0);}}/>}/>
    {guide}
  </>;
  return <div className="page trial-study trial-fork trial-even">
    <PageHead title={t('切り返しを指し比べる')} onBack={onBack}/>
    <fieldset disabled={waiting} className="even-desk">
      <div className="study-nav">
        <button disabled={!index} aria-label={t('前の局面')} onClick={()=>pick(index-1)}>‹</button>
        <select aria-label={t('指し始める局面')} value={index} onChange={e=>pick(Number(e.target.value))}>
          {list.map((s,i)=><option value={i} key={i}>{label(s)}</option>)}
        </select>
        <button disabled={index+1===list.length} aria-label={t('次の局面')} onClick={()=>pick(index+1)}>›</button>
      </div>
      <div className="even-turn" aria-live="polite">
        <span>{t('{color}番',{color:COLOR_LABEL[from.turn]})}</span>
        <b>{t('{mode}の{n}手目',{mode:MODE_LABEL[from.mode],n:phasePly(from)+1})}</b>
        <button onClick={()=>rules(true)}>{t('遊び方')}</button>
      </div>
      <div className="study-board" inert aria-hidden>
        <Board board={from.board} mode={from.mode} flip={near==='B'}
          marks={{selected:null,targets:mark.at,showTargets:true,last:from.log.at(-1)?.squares??[],check:null}}
          onTap={()=>{}}/>
      </div>
      <div className="even-versions" role="radiogroup" aria-label={t('指し比べるルール')}>
        {modes.map(k=><button type="button" key={k} role="radio" aria-checked={k===edition}
          onClick={()=>setEdition(k)}>
          <b>{names[k]}</b>
          <span>{t('変更できる手　{n}通り',{n:counts[k].turns.length})}</span>
          {results[key+k]&&<small>{t('前の対局　{score}',{score:results[key+k]!})}</small>}
        </button>)}
      </div>
      <p className="even-condition">{edition==='e3'
        ?t('E3は2番目のルールの3手目から、指したあとに自分の駒が相手と同数以下なら、23手を待たずに切り返せます。')
        :t('β1は2番目の23手目から変更できます。チェスに入るには白黒それぞれ13個以上が必要です。')}</p>
      <div className="even-settings">
        <button onClick={()=>defend(!other)}>{t('あなたは{color}',{color:COLOR_LABEL[near]})} ⇄</button>
        <select aria-label={t('対局するAI')} value={model} onChange={e=>chooseModel(e.target.value as LocalModel)}>
          {[WEB_LARGE,WEB_OPPONENT].map(m=><option key={m}>{m}</option>)}
        </select>
        <select aria-label={t('AIの読み')} value={sims} onChange={e=>chooseDepth(Number(e.target.value) as Challenge['sims'])}>
          {[8,64,256].map(n=><option value={n} key={n}>{t('{n}回探索',{n})}</option>)}
        </select>
      </div>
      <button className="btn gold even-start" onClick={()=>void begin()}>
        {waiting?t('AIを準備しています'):t('{version}で{model}と指す',{version:names[edition],model})}
      </button>
      {status==='error'&&<p role="alert" className="hint">{t('AIを準備できませんでした')}</p>}
      <p className="hint">{mark.pass && t('この局面はパスでも変更できます。')}
        {' '}{t('印は変更できる手の置き場所、チェスでは動かす駒です。駒の種類や行き先で変わります。')}</p>
      <p className="hint">{t('E3で同数以下の条件を満たすと、各色1個以上でチェスに入れます。どちらの版でも、自分の王が安全で勝負が続く形が必要です。')}</p>
      <p className="hint">{t('成績に残らない練習です。')}
        {' '}{model===WEB_LARGE?t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')
        :t('AIは初回に約2.8MBを読み込みます。棋譜は送信しません。')}</p>
    </fieldset>
    {guide}
  </div>;
}
