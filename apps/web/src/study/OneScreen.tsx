import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BETA1_ID, MODES, hasChange, newGame, type GameState, type Mode, type Move,
} from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { challengeMove, type Challenge } from '../game/lab';
import { WEB_LARGE, WEB_OPPONENT } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { StudyTurn } from './StudyTurn';
import { SpotScreen } from './SpotScreen';
import { perform } from './read';
import { notation, token } from './study-move';
import samples from './frontier-b1.json';
import {
  STOP, finished, followOne, identical, mateAfterSwitch, playable, score, startOne, verdict,
  type Choice, type Comparison, type Prediction,
} from './one';

const setups: Challenge[] = [WEB_OPPONENT,WEB_LARGE].flatMap(id=>
  ([8,64,256] as const).map(sims=>({id,sims})));
const rivals: Choice[]=['you','ai'];
const predictions: Prediction[]=['you','ai','tie','unsure'];
const exampleOrder=[2,0,1,3,4,5];
const short=5;
function examples() {
  return [
    ...exampleOrder.map(i=>{
      const v=samples.cases[i]!;
      return v.before.slice(0,-1).reduce(perform,newGame(v.start as Mode,BETA1_ID));
    }),
    ...MODES.map(m=>newGame(m,BETA1_ID)),
  ];
}

function turnText(s: GameState) {
  const last=s.log.at(-1)!;
  return (last.move.type==='pass'?t('パス'):notation(token(last.move)))+
    (last.change?' → '+MODE_LABEL[last.change.to]:'');
}
function headline(pair: Comparison) {
  const pick=verdict(pair);
  if (pick===null) return t('手数上限で比較を終了');
  if (identical(pair)) return t('AIと同じ一手でした');
  if (pick==='tie') return t('違う一手で同じ結果');
  const side=pair.you[0]!.turn;
  if (pick==='ai') return t('今回はAIの一手が上');
  return score(pair.you,side)===.5?t('負けを引き分けに変えました'):
    score(pair.ai,side)===.5?t('引き分けを勝ちに変えました'):t('AIの負けを勝ちに変えました');
}
function outcome(side: GameState['turn'], path: GameState[]) {
  const value=score(path,side);
  if (value===null) return path.at(-1)!.log.length>=STOP?t('未決着'):
    path.length===2?t('1手|一手'):t('{n}手',{n:path.length-1});
  return value===.5?t('引き分け'):value?t('勝ち|一手'):t('負け|一手');
}
interface Props {
  source?: GameState[];
  cursor?: number;
  problem?: string|null;
  onBack: ()=>void;
}

export function OneScreen({source, cursor, problem, onBack}:Props) {
  const [search,setSearch]=useState(false);
  const frames=useMemo(()=>source?source.slice(0,-1).filter(playable):examples(),[source]);
  const size=frames.length;
  const [ix,setIndex]=useState(()=>{
    const p=source?(cursor??size-1):Number(problem)-1;
    return Number.isInteger(p)&&p>=0?(source?Math.min(size-1,p):p<size?p:0):0;
  });
  const [level,selectLevel]=useState(0);
  const challenge=setups[level]!;
  const [run,setRun]=useState(0);
  const root=frames[ix]!;
  const [pair,show]=useState<Comparison>();
  const [choice,select]=useState<Choice>('you');
  const [branch,explore]=useState<number>();
  const [cursorAt,seek]=useState(0);
  const [status,setStatus]=useState<'ready'|'short'|'full'|'wait'|'error'>('ready');
  const [goal,setGoal]=useState(short);
  const [prediction,predict]=useState<Prediction>();
  const task=useRef<AbortController|null>(null);
  const page=useRef<HTMLDivElement>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const busy=status==='short'||status==='full';
  const done=pair&&finished(pair);
  const same=!!pair&&identical(pair);
  const limit=pair?Math.max(pair.you.length,pair.ai.length)-1:0;
  const here=pair?Math.min(cursorAt,pair[choice].length-1):0;
  const path=pair?.[choice];
  const proof=useMemo(()=>done&&path?mateAfterSwitch(path):null,[done,path]);
  const opt=proof&&branch!==undefined?proof.branches[branch]:undefined;
  const alternate=proof&&opt&&here>proof.index&&!opt.actual;
  const board=proof&&opt&&here>proof.index?(here===proof.index+1?opt.reply:opt.finish):path?.[here]??root;
  const valid=typeof Worker!=='undefined'&&typeof WebAssembly!=='undefined';
  const label={you:t('あなた'),ai:challenge.id,tie:t('同じ'),unsure:t('まだ不明')};
  const scrollTop=()=>page.current?.scrollTo(0,0);
  function reset(n:number) {
    task.current?.abort();
    setRun(k=>k+1); setIndex(n); show(undefined); seek(0); explore(undefined);
    setStatus('ready'); select('you'); setGoal(short); predict(undefined);
    scrollTop();
  }
  function pause() {
    task.current?.abort();
    setStatus('wait');
  }
  async function advance(pos:Comparison,target:number,player=challenge) {
    task.current?.abort();
    const ctrl=new AbortController();
    task.current=ctrl;
    setStatus(target===short?'short':'full');
    setGoal(target);
    show(pos);
    try {
      await followOne(pos,target,ctrl.signal,
        (s,signal)=>challengeMove(player,s,signal), current=>{
          show(current);
          seek(Math.max(current.you.length,current.ai.length)-1);
        });
      if (!ctrl.signal.aborted) setStatus('ready');
    } catch {
      if (!ctrl.signal.aborted) setStatus('error');
    }
  }
  function start(move:Move,cut:boolean) {
    const entry=startOne(root,move,cut);
    select('you'); seek(1); scrollTop();
    void advance(entry,short);
  }
  function again(other:number) {
    const sameMove=pair!.you[1]!;
    selectLevel(other); explore(undefined);
    select('you'); seek(1); predict(undefined); scrollTop();
    void advance({you:[root,sameMove],ai:[root]},short,setups[other]);
  }
  const targetTitle=(s: GameState,i:number)=>{
    const begin=!source?(i>=exampleOrder.length?t('初期配置'):t('実戦 {n}',{n:i+1}))+'　':'';
    return begin+MODE_LABEL[s.mode]+'　'+t('{n}手目',{n:s.log.length+1})+'　'+COLOR_LABEL[s.turn];
  };
  const last=board.log.at(-1);
  const result=pair&&verdict(pair);
  if (search&&source) return <SpotScreen source={source} cursor={root.log.length} onBack={()=>setSearch(false)}/>;
  return <div ref={page} className="page trial-study trial-one">
    <PageHead title={t('一手でAIに挑む')} onBack={onBack} />
    {!pair?<nav className="study-nav">
      <button disabled={ix===0} aria-label={t('前の局面')} onClick={()=>reset(ix-1)}>‹</button>
      <select aria-label={t('一手を指す局面')} value={ix} onChange={e=>reset(+e.target.value)}>
        {frames.map((s,i)=><option key={i} value={i}>{targetTitle(s,i)}</option>)}
      </select>
      <button disabled={ix===size-1} aria-label={t('次の局面')} onClick={()=>reset(ix+1)}>›</button>
    </nav>:<div className="one-paths">
      {rivals.map(k=><button key={k} aria-pressed={choice===k} disabled={!pair[k][1]} onClick={()=>{select(k);explore(undefined)}}>
        <span>{t('{name}の一手',{name:label[k]})}<b>{outcome(root.turn,pair[k])}</b></span>
        <strong>{pair[k][1]?turnText(pair[k][1]!):t('考え中')}</strong>
      </button>)}
    </div>}
    {!pair?<div className="one-intro">
      <strong>{t('あなたは{side}',{side:COLOR_LABEL[root.turn]})}</strong>
      <span>{t('あなたが指すのは最初の一手だけ。')}</span>
    </div>:<div className="one-watch">
      <strong>{MODE_LABEL[board.mode]}　{here===1?t('1手後|一手'):here?t('{n}手後',{n:here}):t('元の盤')}</strong>
      <span>{alternate&&t('別の受け')+'　'}{here&&last?COLOR_LABEL[last.color]+' '+turnText(board):t('次は{side}',{side:COLOR_LABEL[root.turn]})}</span>
    </div>}
    <StudyTurn key={run+'-'+ix+'-'+!!pair} state={board} owner={root.turn}
      canPlay={!pair&&valid} choose={hasChange(root)} compare submit={start}/>
    {!pair?<>{valid?<label className="one-level">{t('対局するAI')}
      <select aria-label={t('一手勝負のAI')} value={level} onChange={e=>selectLevel(+e.target.value)}>
        {setups.map((a,i)=><option value={i} key={i}>{a.id}　{t('探索{n}回',{n:a.sims})}</option>)}
      </select>
    </label>:<p role="alert">{t('この端末ではAIを使えません。')}</p>}
    <p className="hint">{t('あなたの一手とAIの一手。どちらの続きも同じAIで、まず5手先まで、次に終局まで指します。')}</p>
    {source&&hasChange(root)&&typeof Worker!=='undefined'&&<button className="btn" onClick={()=>setSearch(true)}>
      {t('着手前から3手勝ちを探す')}</button>}
    <details className="both-rules">
      <summary>{t('比べ方と通信量')}</summary>
      <p>{t('手番の側が勝てるかを比べます。両方の続きで先手と後手に同じAIと探索回数を使います。同じ一手なら続きも共通です。')}</p>
      <p>{t('初回はB40が約2.8MB、A50が約6.1MB。端末内で計算し、棋譜は送信しません。400手に達しても続く場合は未決着です。')}</p>
      {!source&&<p>{t('β1の実戦例は、切るか待つかで結果が分かれた6局から。今回のAIが同じように指すとは限りません。')}</p>}
    </details></>:<>
      <div className="study-steps">
        <button disabled={busy||here<=0} onClick={()=>seek(here-1)} aria-label={t('1手戻る')}>‹</button>
        <input aria-label={t('一手勝負の手数')} type="range" min={0} max={pair[choice].length-1}
          value={here} disabled={busy} onChange={e=>seek(+e.target.value)} />
        <button disabled={busy||here>=pair[choice].length-1} onClick={()=>seek(here+1)} aria-label={t('1手進む')}>›</button>
      </div>
      {!busy&&<div className="study-stops">
        {[0,1,2,3,5].map(i=><button key={i} disabled={i>=pair[choice].length} aria-pressed={here===i}
          aria-label={i?t('{n}手目',{n:i}):t('元の盤')}
          onClick={()=>seek(i)}>{i?t('{n}手|目盛',{n:i}):t('元の盤')}</button>)}
        {limit>short&&<button onClick={()=>seek(limit)}>{t('最後へ')}</button>}
      </div>}
      {board.result&&<p className="one-end">{board.result.winner?
        t('{color}の勝ち',{color:COLOR_LABEL[board.result.winner]}):t('引き分け')}　{REASON_LABEL[board.result.reason]}</p>}
      {busy?<button className="btn" onClick={pause}>
        {status==='short'?t('5手先を読んでいます'):t('終局まで指しています')}　{t('一時停止')}</button>:
        done?<section className="one-verdict" role="status">
          <strong>{headline(pair)}</strong>
          {prediction&&result&&<p>{t('5手目の予想　{choice}',{choice:label[prediction]})}</p>}
          <p>{t('{name}が探索{n}回で指した一例です。最善手の証明ではありません。',{name:challenge.id,n:challenge.sims})}</p>
        </section>:status==='wait'||status==='error'?<>
          {status==='error'&&<p className="hint" role="alert">{t('続きを読めませんでした。接続と端末の空きを確認してください。')}</p>}
          <button className="btn gold" onClick={()=>void advance(pair,goal)}>{t('ここから再開')}</button>
        </>:<>
          {same?<p className="one-end">{t('AIと同じ一手でした')}</p>:<div className="one-guess">
            <p>{t('最後に、どちらの一手が良い結果になる？')}</p>
            <div className="study-stops">{predictions.map(p=><button key={p} aria-pressed={prediction===p}
              onClick={()=>predict(prediction===p?undefined:p)}>{label[p]}</button>)}</div>
          </div>}
          <button className="btn gold" onClick={()=>void advance(pair,STOP)}>{t('終局まで見る')}</button>
        </>}
      {done&&path&&path.some((s,i)=>i>0&&s.log.at(-1)?.change)&&<div className="study-stops one-switch">
        {path.map((s,i)=>i>0&&s.log.at(-1)?.change?<button key={i} aria-pressed={here===i}
          onClick={()=>{seek(i);explore(undefined);scrollTop()}}>
          {t('{n}手目の変更へ',{n:s.log.length})}　{MODE_LABEL[s.mode]}
        </button>:null)}
      </div>}
      {proof&&<section className="one-proof">
        <strong>{t('変更後の受けは{n}通り。全て次の一手で詰み。',{n:proof.branches.length})}</strong>
        {proof.branches.map(({reply,finish,actual},j)=><button key={j} aria-pressed={j===branch}
          onClick={()=>{explore(j);seek(proof.index+1);scrollTop()}}>
          <span>{actual?t('本譜'):t('別の受け')}</span>
          {turnText(reply)} → {turnText(finish)}
        </button>)}
        <p>{t('受けを選び、1手進めると詰みを確認できます。')}</p>
      </section>}
      {!busy&&done&&<button className="btn gold" onClick={()=>again((level+3)%6)}>
        {t('同じ一手を{model}でも試す',{model:setups[(level+3)%6]!.id})}</button>}
      {!busy&&<div className="btn-row">
        <button className="btn" onClick={()=>reset(ix)}>{t('別の手を試す')}</button>
        {ix<size-1&&<button className="btn" onClick={()=>reset(ix+1)}>{t('次の局面')}</button>}
      </div>}
      <p className="hint">{t('あなたは{side}',{side:COLOR_LABEL[root.turn]})}　{challenge.id}　{t('探索{n}回',{n:challenge.sims})}
        {busy&&'　'+t('2通りの進行を上のボタンで切り替えられます。')}</p>
    </>}
  </div>;
}
