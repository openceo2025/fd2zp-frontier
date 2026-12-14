import { useMemo, useRef, useState } from 'react';
import {
  allowedKinds, findKing, inCheck, opposite, placementTargets, squareName,
  type GameState, type Kind, type Square,
} from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { PieceTray } from '../game/Controls';
import { LocalGame } from '../game/LocalGame';
import { t } from '../i18n';
import { COLOR_LABEL, KIND_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { firstIndex, walk } from './double';
import { describe, hit, match, pool, selection, solution } from './find';
import { RetryScreen } from './RetryScreen';
import { ScoreBoard } from './ScoreBoard';
import { before, cases, type Level, type Picks } from './versus';

interface Props { profiles:Profiles; problem?:string|null; onBack:()=>void }
const none=new Set<number>();
const symbols='KQRBNP';
const name=(i:number,k:number)=>{
  const m=describe(i,k);
  return m.notation+' '+(m.fire?t('切る'):m.optional?t('待つ'):t('置く'));
};
function label(s:GameState) {
  const last=s.log.at(-1)!;
  return t(last.text)+(last.change?' → '+MODE_LABEL[last.change.to]:'');
}

export function FindScreen({profiles,problem,onBack}:Props) {
  const [index,setIndex]=useState(()=>firstIndex(problem,cases.length));
  const [picks,setPicks]=useState<Picks>({});
  const [level,setLevel]=useState<Level>('64');
  const [resume,setResume]=useState<GameState>();
  const page=useRef<HTMLDivElement>(null);
  const q=cases[index]!;
  const start=useMemo(()=>before(q),[q]);
  const pick=picks[index];
  const count=cases.filter((_,i)=>picks[i]!==undefined && hit(i,picks[i]!)).length;
  function go(i:number) {
    setIndex((i+cases.length)%cases.length);
    page.current?.scrollTo({top:0});
  }
  function play(k:number) {
    setPicks(old=>old[index]===undefined?{...old,[index]:k}:old);
    page.current?.scrollTo({top:0});
  }
  return <>
    <div className="page trial-study trial-tempo trial-find" ref={page} hidden={!!resume}>
      <PageHead title={t('AIと5手勝負')} onBack={onBack} />
      <div className="study-nav">
        <button aria-label={t('前の問題')} onClick={()=>go(index-1)}>‹</button>
        <select aria-label={t('問題を選ぶ')} value={index} onChange={e=>go(Number(e.target.value))}>
          {cases.map((row,i)=><option key={row.history} value={i}>
            {picks[i]===undefined?'':hit(i,picks[i]!)?'✓ ':'× '}{t('第{n}問',{n:i+1})}
          </option>)}
        </select>
        <span>{t('正解 {n}',{n:count})} / {cases.length}</span>
        <button aria-label={t('次の問題')} onClick={()=>go(index+1)}>›</button>
      </div>
      {pick===undefined ? <Question key={index} i={index} start={start} play={play} />
        : <Review key={index} i={index} start={start} picks={picks} level={level} onLevel={setLevel}
            practice={setResume} nextProblem={()=>go(index+1)} />}
      <p className="hint">{t('この画面を離れると得点はリセットされます。回答は端末の外に送りません。')}</p>
    </div>
    {resume && <RetryScreen Game={LocalGame} profiles={profiles} frame={resume} before={start}
      near={start.turn} onBack={()=>setResume(undefined)} />}
  </>;
}

function Question({i,start,play}:{i:number;start:GameState;play:(k:number)=>void}) {
  const allowed=allowedKinds(start);
  const targets=new Set(placementTargets(start));
  const [piece,setPiece]=useState<Kind>(allowed.includes('P')?'P':allowed[0]!);
  const [at,setAt]=useState<Square|null>(null);
  const m=at===null?0:0x8000|(symbols.indexOf(piece)<<6)|at;
  const wait=match(i,m,false);
  const cut=match(i,m,true);
  const where=at!==null?KIND_LABEL[piece]+' '+squareName(at):null;
  const choose=(s:Square)=>{ if(targets.has(s))setAt(at===s?null:s); };
  return <>
    <div className="study-title" aria-live="polite">
      <strong>{t('{side}番　5手以内に勝つ初手は？',{side:COLOR_LABEL[start.turn]})}</strong>
      <p>{where ? where+(cut===undefined?'　'+t('今は切れません'):'')
        : t('駒の種類と置くマスを選びます。')}</p>
    </div>
    <div className="study-board">
      <Board mode={start.mode} board={start.board} flip={start.turn==='B'}
        marks={{selected:at,targets,showTargets:true,last:[],check:null}} onTap={choose}/>
    </div>
    <PieceTray state={start} color={start.turn} allowed={allowed} selected={piece} onSelect={setPiece} />
    <div className="tempo-options double-routes">
      <button disabled={cut===undefined} onClick={()=>play(cut!)}>{t('置いてチェスへ')}</button>
      <button disabled={wait===undefined} onClick={()=>play(wait!)}>{t('リバーシを続ける')}</button>
    </div>
    <div className="tempo-guide">
      <p>{t('今の一手を含む5手。相手がどう応じても勝てる手を探そう。宣言は着手と合わせて1手です。')}</p>
      <p>{t('ボタンで回答を確定すると、同じ盤面でA50とB40が選んだ手を見られます。')}</p>
      <p className="hint">{t('β1・「AIと二択勝負」の一手前から出題。')}</p>
    </div>
  </>;
}

interface ReviewProps {
  i:number; start:GameState; picks:Picks; level:Level; onLevel:(v:Level)=>void;
  nextProblem:()=>void; practice:(s:GameState)=>void;
}

function Review({i,start,picks,level,onLevel,nextProblem,practice}:ReviewProps) {
  const pick=picks[i]!;
  const [k,setK]=useState(pick);
  const [turns,setTurns]=useState<number[]>([]);
  const [next,setNext]=useState(0);
  const root=useMemo(()=>solution(start,i,k),[start,i,k]);
  const node=walk(root,turns).at(-1)!;
  const frame=node.state;
  const last=frame.log.at(-1)!;
  const actor=start.turn;
  const defender=frame.result?opposite(last.color):frame.turn;
  const check=frame.mode==='chess' && inCheck(frame,defender) ? findKing(frame.board,defender) : null;
  const upcoming=node.moves[next]?.to;
  const {answers,all}=pool(i);
  const considered=describe(i,k);
  const swap=match(i,considered.move,!considered.fire);
  const won=hit(i,k);
  const guard=root.count===0;
  const sight=frame.result ? t('{side}の勝ち',{side:COLOR_LABEL[frame.result.winner!]})
    : won ? t('5手以内に勝てます') : guard ? t('5手勝ちを防がれます') : t('相手が4手以内に勝てます');
  function view(v:number) {
    setK(v);setTurns([]);setNext(0);
  }
  function step() {
    if (!upcoming) return;
    setTurns([...turns,next]); setNext(0);
  }
  function previous() {
    if(!turns.length) return;
    setNext(turns.at(-1)!); setTurns(turns.slice(0,-1));
  }
  return <>
    <div className="study-title" aria-live="polite">
      <strong className={won?'tempo-good':''}>{name(i,k)}　{sight}</strong>
      <p>{t('{n}手目',{n:last.ply})}　{COLOR_LABEL[last.color]} {label(frame)}</p>
    </div>
    <div className="study-board" inert>
      <Board key={k} mode={frame.mode} board={frame.board} flip={actor==='B'}
        marks={{selected:null,targets:none,showTargets:false,last:last.squares,check}} onTap={()=>{}}/>
    </div>
    <div className="study-stops double-controls">
      <button disabled={!turns.length} aria-label={t('1手戻る')} onClick={previous}>‹</button>
      {node.moves.length>1 ?
        <select aria-label={t('受け手の応手')} value={next} onChange={e=>setNext(Number(e.target.value))}>
          {node.moves.map(({to},j)=><option key={j} value={j}>{j+1}/{node.moves.length}　{label(to.state)}</option>)}
        </select> : <span>{upcoming ? COLOR_LABEL[frame.turn]+' '+label(upcoming.state):frame.result?t('終局'):t('受けの一例')}</span>}
      {!upcoming ? <button onClick={()=>view(k)}>{t('直後')}</button>
        : <button aria-label={t('1手進む')} onClick={step}>{t('指す')} ›</button>}
    </div>
    <div className="study-stops find-answers">
      <span>{t('勝ち筋 {n} / {total}',{n:answers.length,total:all.length})}</span>
      <select aria-label={t('勝てる初手を選ぶ')} value={won?k:''} onChange={e=>view(Number(e.target.value))}>
        {!won && <option value="" disabled>{t('正解を見る')}</option>}
        {answers.map(v=><option key={v} value={v}>{name(i,v)}</option>)}
      </select>
    </div>
    <ScoreBoard i={i} picks={picks} level={level} onLevel={onLevel}
      hit={hit} guess={selection} label={v=>name(i,v)} inspecting={k} onInspect={view} />
    {swap!==undefined && <button className="find-alternate" onClick={()=>view(swap)}>
      {considered.fire?t('同じ一手で待つと？'):t('同じ一手で今切ると？')}
    </button>}
    <div className="study-notes">
      <button className="btn gold" onClick={nextProblem}>{t('次の問題へ')}</button>
      <button className="btn" onClick={()=>practice(frame)}>{t('ここからAIと指す')}</button>
    </div>
    <div className="tempo-guide">
      <p>{t('選手の欄を押すと、その手に戻れます。正解が複数なら、どの初手でも1点。')}</p>
      <p className="hint">{t('「待つ」は変更権を温存、「置く」はその手では変更できないことを表します。')}</p>
      {guard ? <p>{t('相手が短い勝ちを防ぐ手を示します。この先の勝敗は未確定です。')}</p>
        : <p>{t('検算した終局　{n}通り',{n:root.count})}　{t('受けを選び直せます。勝つ側の手は一例です。')}</p>}
      <p className="hint">{t('AIの手は配布版で事前に計算しました。5手の発見数を比べます。')}</p>
    </div>
  </>;
}
