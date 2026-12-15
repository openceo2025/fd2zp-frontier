import { useMemo, useRef, useState } from 'react';
import { countOnBoard, squareName, type GameState, type Square } from '@three-rules/engine';
import type { DiscChoice } from '@three-rules/engine/reading';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RetryScreen } from './RetryScreen';
import { discProblem, discExample, matches, finish, type StudyDisc } from './discs';
import { token, notation, pass } from './study-move';
import examples from './discs.json';
import './discs.css';

interface Props {
  profiles:Profiles;
  onBack:()=>void;
  problem?:string|null;
  source?:GameState[];
  history?:GameState[];
}

const point=(at:Square|null)=>at===null?t('パス'):squareName(at);
const delta=(v:number)=>v>0?'+'+v:v<0?'−'+Math.abs(v):'±0';
const safe=(c:DiscChoice)=>c.replies.filter(r=>r.margin>=0);
const bestReply=(c:DiscChoice)=>Math.max(0,c.replies.findIndex(r=>r.margin===c.margin));

export function DiscsScreen({profiles,onBack,problem,source,history}:Props) {
  const n=source?.length??examples.length;
  const [i,jump]=useState(()=>Number.isInteger(Number(problem))&&Number(problem)>0&&Number(problem)<=n?Number(problem)-1:0);
  const p=useMemo(()=>{
    const s=source?.[i];
    if(!s) return discExample(examples[i]!);
    const entry=history?.[s.log.length+1]?.log[s.log.length];
    return discProblem(s,undefined,entry&&token(entry.move));
  },[i,source,history]);
  const [practice,retry]=useState<GameState|null>(null);
  const trial=practice&&<RetryScreen profiles={profiles} Game={LocalGame} frame={practice} near={p.root.turn}
    initialModel={WEB_LARGE} initialSims={256} onBack={()=>retry(null)}/>;
  return <>{trial}<div className="page trial-study trial-fork disc-lab" style={practice?{display:'none'}:undefined}>
    <PageHead title={t('一手のすき')} onBack={onBack}/>
    <div className="study-nav">
      <button aria-label={t('前の局面')} disabled={!i} onClick={()=>jump(i-1)}>‹</button>
      <select aria-label={t('終盤の局面')} value={i} onChange={e=>jump(Number(e.target.value))}>
        {(source??examples).map((_,j)=><option value={j} key={j}>
          {source?t('本譜の{n}手目',{n:source[j]!.log.length+1}):t('第{n}問',{n:j+1})}　/　{n}
        </option>)}
      </select>
      <button aria-label={t('次の局面')} disabled={i===n-1} onClick={()=>jump(i+1)}>›</button>
    </div>
    <Puzzle key={i} p={p} retry={retry}/>
  </div></>;
}

function Puzzle({p,retry}:{p:StudyDisc; retry:(s:GameState)=>void}) {
  const board=useRef<HTMLDivElement>(null);
  const look=()=>board.current?.scrollIntoView({block:'nearest'});
  const [picks,set]=useState<Set<Square|null>>(new Set());
  const [shown,show]=useState(false);
  const [index,pick]=useState(0);
  const [aiCode,setCode]=useState<number>();
  const [other,reply]=useState(bestReply(p.choices[0]!));
  const [cursor,seek]=useState(0);
  const c=p.choices[index]!;
  const frames=useMemo(()=>shown?finish(p,c,other,aiCode):[p.root],[p,c,other,aiCode,shown]);
  const s=frames[cursor]!;
  const last=s.log.at(-1);
  const move=(i:number)=>{
    const v=p.choices[i]!;
    if(shown) {
      setCode(undefined); pick(i); reply(bestReply(v)); seek(1); look();
    } else {
      const q=new Set(picks);
      if(q.has(v.at)) q.delete(v.at); else q.add(v.at);
      set(q);
    }
  };
  function reveal() {
    const idx=Math.max(0,p.choices.findIndex(v=>picks.has(v.at)));
    pick(idx); reply(bestReply(p.choices[idx]!)); show(true);
  }
  const active=p.choices.filter(x=>picks.has(x.at));
  const selected=picks.size?active.map(x=>point(x.at)).join(' · '):t('なし');
  const answer=p.answer.map(point).join(' · ')||t('なし');
  const lastStep=cursor===frames.length-1;
  const mission=p.example?.only
    ?t('最善なら負け。相手の応手は複数でも、勝ちを守る受けが一つしかない場所をすべて選ぼう。')
    :p.trap
    ?t('最善なら負け。相手の次の一手次第で引き分け以上になる場所をすべて選ぼう。')
    :t('相手がどう受けても、引き分け以上を残せる場所をすべて選ぼう。');
  return <>
    <div className="disc-turn">
      <b>{t('{color}の手を読む',{color:COLOR_LABEL[p.root.turn]})}</b>
      <span>{t('白 {w}　黒 {b}',{w:countOnBoard(s.board,'W'),b:countOnBoard(s.board,'B')})}</span>
      <span>{t('空き {n}',{n:s.board.filter(x=>!x).length})}</span>
    </div>
    <div className="disc-summary" aria-live="polite">
      {!shown?mission:<>
        <b>{matches(p.answer,picks)?t('正解'):t('答え')}　{answer}</b>
        <span>{t('あなたの選択　{v}',{v:selected})}</span>
      </>}
    </div>
    <div className="study-board" ref={board}>
      <Board board={s.board} mode="reversi" flip={p.root.turn==='B'}
        marks={{selected:null,targets:new Set(!shown||!cursor?p.choices.flatMap(v=>v.at===null?[]:[v.at]):[]),
          showTargets:!shown||!cursor,last:last?.squares??[],check:null}}
        onTap={at=>{const i=p.choices.findIndex(v=>v.at===at); if(i>=0&&!cursor) move(i);}}/>
    </div>
    {!shown?<div className="study-stops disc-picks">
      {p.choices.map((v,i)=><button key={i} onClick={()=>move(i)} aria-pressed={picks.has(v.at)}>
        {picks.has(v.at)?'✓ ':''}{point(v.at)}
      </button>)}
    </div>:<div className="disc-result">
      <strong>{cursor&&last?COLOR_LABEL[last.color]+' '+t(last.text):t('出題図')}</strong>
      <span>{s.result?(s.result.winner?t('{color}の勝ち',{color:COLOR_LABEL[s.result.winner]}):t('引き分け')):
        t('次は{side}',{side:COLOR_LABEL[s.turn]})}</span>
    </div>}
    {!shown?<><button className="btn gold" onClick={reveal}>{picks.size?t('答え合わせ'):t('該当なしで答える')}</button>
      <p className="hint">{t('変更権は双方とも使い終えました。リバーシの石数だけで決まります。置けないときはパスです。')}</p>
    </>:<>
      <div className="study-steps">
        <button aria-label={t('前の手')} disabled={!cursor} onClick={()=>seek(cursor-1)}>‹</button>
        <input aria-label={t('棋譜の手数')} type="range" min={0} max={frames.length-1} value={cursor}
          onChange={e=>seek(Number(e.target.value))}/>
        <button aria-label={t('次の手')} disabled={lastStep} onClick={()=>seek(cursor+1)}>›</button>
      </div>
      <div className="study-stops">
        <button onClick={()=>seek(0)}>{t('出題図')}</button>
        <button onClick={()=>seek(1)}>{t('自分の手')}</button>
        <button onClick={()=>seek(frames.length-1)}>{t('終局')}</button>
      </div>
      <p className="disc-instruction">{t('{color}の手と、その後の最終石差',{color:COLOR_LABEL[p.root.turn]})}</p>
      <div className="study-stops disc-branches">
        {p.choices.map((v,i)=><button key={i} onClick={()=>move(i)} aria-pressed={i===index}>
          {point(v.at)}　{delta(v.margin)}
        </button>)}
      </div>
      <p className="disc-instruction">{t('{at}に対する受け',{at:point(c.at)})}
        {c.replies.length>0&&<span>{t('引き分け以上は {n}/{m}',{n:safe(c).length,m:c.replies.length})}</span>}
      </p>
      {c.replies.length?<div className="study-stops disc-branches">
        {c.replies.map((v,i)=><button key={i} onClick={()=>{if(p.trap)setCode(undefined);reply(i);seek(2);look();}} aria-pressed={i===other}>
          {point(v.at)}　{delta(v.margin)}
        </button>)}
      </div>:<p className="hint">{t('この手で終局します。')}</p>}
      <p className="hint">{t('数字はすべて出題側から見た最終石差。手を選ぶと相手の最善の受けに戻ります。受けを選ぶと、その後は互いに石差を最大にします。')}</p>
      {p.original!=null&&<p>{t('本譜の手')}　{point(p.original===pass?null:p.original&63)}</p>}
      {p.example&&<Answers p={p} select={(i,q,code)=>{setCode(code);pick(i);reply(q);seek(p.trap?2:1);look();}}/>}
      <button className="btn gold" onClick={()=>retry(p.root)}>{t('出題図からAIに挑む')}</button>
      <button className="btn" disabled={!!s.result} onClick={()=>retry(s)}>{t('表示中の盤からAIに挑む')}</button>
    </>}
  </>;
}

function Answers({p,select}:{p:StudyDisc;select:(i:number,q:number,code:number)=>void}) {
  const {attack,answers}=p.example!;
  const anchor=attack!==null?p.choices.findIndex(v=>v.at===(attack&63)):-1;
  return <section className="disc-answers">
    <strong>{attack!==null?t('AIが{move}にどう応じたか',{move:notation(attack)}):t('同じ盤でAIが選んだ手')}</strong>
    <p className="hint">{t('対局用AIは探索回数別、学習なしのAIは読んだ手数別。押すとその手を盤に表示します。')}</p>
    {['A50','B40','depth'].map(id=><div key={id} className="study-stops">
      <b>{id==='depth'?t('学習なし'):id}</b>
      {(id==='depth'?[2,3,5]:[8,64,256]).map(n=>{
        const code=answers[id==='depth'?'depth'+n:id+'-'+n]!;
        const at=code===pass?null:code&63;
        const i=anchor<0?p.choices.findIndex(v=>v.at===at):anchor;
        const c=p.choices[i]!;
        const q=anchor<0?bestReply(c):c.replies.findIndex(v=>v.at===at);
        const margin=anchor<0?c.margin:c.replies[q]!.margin;
        return <button key={n} onClick={()=>select(i,q,code)}>
          <small>{id==='depth'?t('{n}手',{n}):t('{n}回',{n})}</small>
          <span>{point(at)}　{delta(margin)}</span>
        </button>;
      })}
    </div>)}
    <p className="hint">{t('石差は出題側から見た値です。AIがその後も最善で指すとは限りません。')}</p>
  </section>;
}
