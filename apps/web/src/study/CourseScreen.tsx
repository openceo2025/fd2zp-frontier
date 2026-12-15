import { useCallback, useEffect, useMemo, useState } from 'react';
import { BETA1_ID, findKing, inCheck, type Color, type GameState, type LogEntry } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE, WEB_OPPONENT, type LocalModel } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { budgets, codeFor, course, difference, opening, personal, reference, type Budget } from './course';
import { notation, token } from './study-move';
import { RetryScreen } from './RetryScreen';
import { useDuel } from './useDuel';

const tc=TIME_CONTROLS[1]!.tc;
const neither=new Set<number>();
type Props={profiles:Profiles;problem?:string|null;onBack:()=>void};

function Table({s,near}:{s:GameState;near:Color}) {
  const king=s.mode==='chess' && inCheck(s) ? findKing(s.board,s.turn) : -1;
  return <div className="study-board" inert aria-hidden>
    <Board board={s.board} mode={s.mode} flip={near==='B'} onTap={()=>{}}
      marks={{selected:null,targets:neither,showTargets:false,last:s.log.at(-1)?.squares??[],
        check:king<0?null:king}}/>
  </div>;
}

function result(s:GameState,c:Color) {
  if (!s.result) return t('打ち切り');
  return s.result.winner===c ? t('勝ち|棋譜比較') : s.result.winner ? t('負け|棋譜比較') : t('引き分け');
}

function hand(e:LogEntry) {
  const m=e.move.type==='pass'?t('パス'):notation(token(e.move));
  return e.change?m+' → '+MODE_LABEL[e.change.to]:m;
}

function Finish({game,save,compare}:{
  game:GameState;save:(s:GameState)=>void;compare:()=>void;
}) {
  useEffect(()=>save(game),[game,save]);
  return <button className="btn" onClick={compare}>{t('5手読みの棋譜と比べる')}</button>;
}

interface Comparison {
  profiles:Profiles;
  near:Color;
  start:GameState;
  end?:GameState;
  index:number;
  model:LocalModel;
  sims:Budget;
  close:()=>void;
}

function Compare({profiles,near,start,end,index,model,sims,close}:Comparison) {
  const row=course[index]!.games[codeFor(model,sims,near)]!;
  const other=useMemo(()=>reference(start,row),[start,row]);
  const mine=useMemo(()=>end&&personal(start,end),[start,end]);
  const opponentGame=other.at(-1)!;
  const fork=end&&difference(end.log,opponentGame.log);
  const [target,pick]=useState<'mine'|'other'>('other');
  const [ply,seek]=useState(fork??6);
  const [retry,repeat]=useState(false);
  const frames=target==='mine'&&mine?mine:other;
  const final=frames.at(-1)!;
  const last=final.log.length;
  const cursor=Math.min(last,ply);
  const s=frames[cursor-6]!;
  const changes=final.log.filter(e=>e.change);
  const show=(v:'mine'|'other')=>{pick(v);seek(cursor);};
  // 分岐した手そのものを試せるよう、このときは対局者とAIの共通の盤に戻す。
  const again=s.result||cursor===fork?(frames[cursor-7]??start):s;
  if (retry) return <RetryScreen profiles={profiles} Game={LocalGame} initialModel={model} initialSims={sims}
    near={again.turn} frame={again} onBack={()=>repeat(false)}/>;
  return <div className="page trial-study trial-even trial-course">
    <PageHead title={t('7手目からの棋譜')} onBack={close}/>
    <div className="course-line">
      <span>{t('第{n}局',{n:index+1})}　{COLOR_LABEL[near]}</span>
      <b>vs {model}　{t('{n}回探索',{n:sims})}</b>
    </div>
    <div className="study-stops course-tabs">
      {end&&<button aria-pressed={target==='mine'} onClick={()=>show('mine')}>
        {t('あなた')}　{result(end,near)}
      </button>}
      <button aria-pressed={target==='other'} onClick={()=>show('other')}>
        {t('5手読み')}　{result(opponentGame,near)}
      </button>
    </div>
    <Table key={target+cursor} s={s} near={near}/>
    <div className="course-caption" aria-live="polite">
      <b>{cursor===6?t('対局開始'):t('{n}手目',{n:cursor})}　{MODE_LABEL[s.mode]}</b>
      <span>{cursor===6?t('次は黒番'):COLOR_LABEL[s.log.at(-1)!.color]+' '+hand(s.log.at(-1)!)}</span>
    </div>
    <div className="study-steps">
      <button aria-label={t('前の手')} disabled={cursor===6} onClick={()=>seek(cursor-1)}>‹</button>
      <input aria-label={t('棋譜の手数')} type="range" min={6} max={last} value={cursor}
        disabled={last===6} onChange={e=>seek(Number(e.target.value))}/>
      <button aria-label={t('次の手')} disabled={cursor===last} onClick={()=>seek(cursor+1)}>›</button>
    </div>
    <div className="study-stops course-jump">
      <button onClick={()=>seek(6)}>{t('開始')}</button>
      {changes.map(e=><button key={e.ply} onClick={()=>seek(e.ply)}>
        {e.ply} → {MODE_LABEL[e.change!.to]}
      </button>)}
      <button onClick={()=>seek(last)}>{t('終局')}</button>
    </div>
    {cursor===last&&<p className="course-outcome">
      {final.result ? REASON_LABEL[final.result.reason] : t('打ち切り')}　{t('{n}手',{n:last})}
    </p>}
    {fork&&end?<button className="course-fork" onClick={()=>seek(fork)}>
      <strong>{t('最初に分かれたのは{n}手目',{n:fork})}　{COLOR_LABEL[end.log[fork-1]!.color]}</strong>
      <span>{t('あなたの対局')}　{hand(end.log[fork-1]!)}</span>
      <span>{t('5手読みの対局')}　{hand(opponentGame.log[fork-1]!)}</span>
    </button>:end&&<p className="hint">{t('短い方の棋譜の最後まで、着手と宣言が一致しました。')}</p>}
    <button className="btn gold course-read" onClick={()=>repeat(true)}>
      {t('{n}手目から自分で指す',{n:again.log.length+1})}
    </button>
    <button className="btn" onClick={close}>{t('序盤の選択に戻る')}</button>
  </div>;
}

export function CourseScreen({profiles,problem,onBack}:Props) {
  const [index,pick]=useState(()=>Number.isInteger(Number(problem))&&course[Number(problem)-1]?Number(problem)-1:0);
  const [near,side]=useState<Color>('B');
  const [model,choose]=useState<LocalModel>(WEB_LARGE);
  const [sims,budget]=useState<Budget>(64);
  const [reading,show]=useState(false);
  const [help,rules]=useState(false);
  const [records,record]=useState<Record<string,GameState>>({});
  const item=course[index]!;
  const start=useMemo(()=>opening(item),[item]);
  const key=index+'-'+codeFor(model,sims,near);
  const challenge={id:model,sims};
  const {seq,setSeq,status,begin}=useDuel(challenge);
  const waiting=status==='waiting';
  const save=useCallback((game:GameState)=>{
    if (game.result) record(r=>({...r,[key]:game}));
  },[key]);
  const end=records[key];
  const ready=!!item.games[codeFor(model,sims,near)];
  const guide=help&&<RulesScreen edition={BETA1_ID} onClose={()=>rules(false)}/>;
  if (reading) return <Compare profiles={profiles} near={near} start={start} end={end} index={index}
    model={model} sims={sims} close={()=>show(false)}/>;
  if (seq) return <>
    <LocalGame key={seq} profiles={profiles} practice cpu tc={tc} challenge={challenge} edition={BETA1_ID}
      resume={{game:start,cpu:true,near,tc,challenge,clocks:{W:tc.base,B:tc.base}}}
      onRules={()=>rules(true)} onRestart={()=>setSeq(n=>n+1)} onExit={()=>setSeq(0)}
      studyResult={game=><Finish game={game} save={save}
        compare={()=>{save(game);setSeq(0);show(true);}}/>}/>
    {guide}
  </>;
  return <div className="page trial-study trial-fork trial-even trial-course">
    <PageHead title={t('同じ序盤でAIに挑む')} onBack={onBack}/>
    <fieldset disabled={waiting} className="even-desk">
      <div className="study-nav">
        <button disabled={!index} aria-label={t('前の局面')} onClick={()=>pick(index-1)}>‹</button>
        <select aria-label={t('指し始める局面')} value={index} onChange={e=>pick(Number(e.target.value))}>
          {course.map((_,i)=><option value={i} key={i}>
            {t('第{n}局',{n:i+1})}　/　{course.length}
          </option>)}
        </select>
        <button disabled={index+1===course.length} aria-label={t('次の局面')} onClick={()=>pick(index+1)}>›</button>
      </div>
      <div className="even-turn" aria-live="polite">
        <span>β1 · {MODE_LABEL.reversi}</span>
        <b>{t('7手目・黒番')}</b>
        <button onClick={()=>rules(true)}>{t('遊び方')}</button>
      </div>
      <Table key={index} s={start} near={near}/>
      <div className="even-settings">
        <button onClick={()=>side(near==='B'?'W':'B')}>{t('あなたは{color}',{color:COLOR_LABEL[near]})} ⇄</button>
        <select aria-label={t('対局するAI')} value={model} onChange={e=>choose(e.target.value as LocalModel)}>
          {[WEB_LARGE,WEB_OPPONENT].map(m=><option key={m}>{m}</option>)}
        </select>
        <select aria-label={t('AIの読み')} value={sims} onChange={e=>budget(budgets[e.target.selectedIndex]!)}>
          {budgets.map(n=><option value={n} key={n}>{t('{n}回探索',{n})}</option>)}
        </select>
      </div>
      <button className="btn gold even-start" disabled={!ready} onClick={()=>void begin()}>
        {waiting?t('AIを準備しています'):t('{color}で{model}に挑む',{color:COLOR_LABEL[near],model})}
      </button>
      {status==='error'&&<p role="alert" className="hint">{t('AIを準備できませんでした')}</p>}
      <p className="even-condition">
        {t('6手だけ同じ。ここからは自由です。終局後、同じ相手に5手先まで読んで挑んだAIの棋譜と比べられます。')}
      </p>
      <button className="btn course-read" disabled={!ready} onClick={()=>show(true)}>
        {end?t('前の対局と5手読みを比べる'):t('先に5手読みの棋譜を見る')}
      </button>
      <p className="hint">{t('5分・1手5秒加算。練習の棋譜はこの画面にいる間だけ残ります。成績には入りません。')}</p>
      <p className="hint">{model===WEB_LARGE?t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')
        :t('AIは初回に約2.8MBを読み込みます。棋譜は送信しません。')}</p>
    </fieldset>
    {guide}
  </div>;
}
