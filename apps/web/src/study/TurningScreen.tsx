import { useMemo, useRef, useState } from 'react';
import { SINGLE3_ID, squareName, type Move } from '@three-rules/engine';
import { t } from '../i18n';
import { COLOR_LABEL, KIND_LABEL, MODE_LABEL } from '../labels';
import { PageHead } from '../components/PageHead';
import { StudyTurn } from './StudyTurn';
import { notation, token } from './study-move';
import {
  tales, computerLine, completed, readThrough, line, trail, stamp, steps, emptyPlay, example,
  type Tale, type Play, type Tally, type Milestone,
} from './turning';
import './turning.css';

interface Props { problem?:string|null; onBack:()=>void }
const fresh:Tally=new Set();

export function TurningScreen({problem,onBack}:Props) {
  const [index,select]=useState(problem==='2'?1:0);
  const [tally,setTally]=useState<Tally[]>([]);
  const top=useRef<HTMLDivElement>(null);
  const q=tales[index]!;
  const done=tally[index]??fresh;
  const jump=()=>top.current?.scrollTo({top:0});
  function go(i:number){
    select(i);
    jump();
  }
  function save(key:string){
    setTally(old=>{
      const next=old.slice();
      next[index]=new Set([...(old[index]??fresh),key]);
      return next;
    });
  }
  return <div className="page trial-study trial-tempo trial-find trial-both turning" ref={top}>
    <PageHead title={t('50手目の一撃')} onBack={onBack}/>
    <div className="turning-tabs">
      {tales.map((p,i)=><button type="button" key={p.index} aria-pressed={index===i} onClick={()=>go(i)}>
        <small>0{i+1}</small> {i?t('枚数の条件'):t('1枚返し')}
        <span>{p.replies.filter(x=>readThrough(x,tally[i]??fresh)).length}/{p.replies.length}</span>
      </button>)}
    </div>
    <TryIt finish={problem==='3'} key={index} q={q} done={done} save={save} jump={jump} next={()=>go(1-index)}/>
  </div>;
}

function TryIt({q,done,save,jump,next,finish}:{
  q:Tale; finish:boolean; done:Tally; save:(k:string)=>void; jump:()=>void; next:()=>void;
}) {
  const root=useMemo(()=>steps(q),[q]);
  const attempt=useMemo(()=>computerLine(q),[q]);
  const [run,setRun]=useState<Play>(()=>finish&&attempt?{...attempt,last:undefined}:emptyPlay);
  const atMiss=!!attempt&&attempt.b===run.b&&attempt.third===run.third&&attempt.d===run.d;
  const [guide,showGuide]=useState(false);
  const [past,look]=useState<number>();
  const {frames,stage,here}=useMemo(()=>line(q,run,root),[q,run,root]);
  const single=root.edition===SINGLE3_ID;
  const won=stage==='won';
  const story=useMemo(()=>won?trail(here):[],[won,here]);
  const now=past===undefined?undefined:story[past];
  const shown=now?.state??here;
  const canPlay=stage==='first'||stage==='third'||stage==='fifth';
  const b=q.replies[run.b]!;
  const third=b.attacks.find(c=>c.put===run.third);
  const other=third?.mates.length??0;
  const unlabeled=third?.mates.findIndex(x=>!done.has(stamp(b.answer,third.put,x.reply)))??-1;
  const nextB=q.replies.findIndex(r=>!readThrough(r,done));
  const same=unlabeled>=0 && !readThrough(b,done);
  const first=run.first===q.first;
  const last=shown.log.at(-1)!;
  const number=shown.log.length;
  function start(p:Play,demo=false) {
    setRun(p);showGuide(demo);look(undefined);jump();
  }
  const choose=(i:number)=>start({first:q.first,b:i,d:0});
  const face=(i:number)=>start({...run,last:undefined,d:i});
  const answer=()=>start(example(q,run.b,third?.put,third?run.d:0),true);
  function submit(move:Move,cut:boolean) {
    const v=token(move);
    if(stage==='first')start({...emptyPlay,first:v});
    if(stage==='third'&&cut){
      const c=b.attacks.find(a=>a.put===v);
      const pos=c?.mates.findIndex(x=>!done.has(stamp(b.answer,c.put,x.reply)))??-1;
      start({...run,third:v,d:Math.max(0,pos)});
    }
    if(stage==='fifth'){
      const p={...run,last:v};
      if(third!.mates[p.d]!.ends.includes(v))save(completed(q,p));
      start(p);
    }
  }
  function retry(){
    if(stage==='denied')start(emptyPlay);
    else if(stage==='missed')face(run.d);
    else choose(run.b);
  }
  function message(){
    if(now)return describe(now);
    if(won)return guide?t('手本の詰み'):t('5手でチェックメイト');
    if(stage==='denied')return t('黒のこの手で、狙いが外れます。');
    if(stage==='escape')return t('この応手には、あと1手で詰みません。');
    if(stage==='missed'&&guide)return t('A50はこの手で詰みを逃しました。');
    if(stage==='missed')return t('この手では詰みません。');
    if(stage==='first')return t('白の5手詰め。最初にどこへ置く？');
    if(stage==='third')return single?t('1枚だけ返して、チェスへ。'):t('白が黒と同数以下になる手で、チェスへ。');
    if(atMiss)return t('A50が逃した詰み。白の一手は？');
    return t('あと1手。黒王を詰ませよう。');
  }
  return <>
    <div className="both-stage">
      <span><span className="both-current">{MODE_LABEL[shown.mode]}</span><span className="both-future">{t('チェスの予告図')}</span></span>
      <span>{t('白を担当')}</span>
      <span>{now?t('{n}手目',{n:number}):canPlay?t('{n}手目 / 5',{n:frames.length}):t('{n}手後 / 5',{n:frames.length-1})}</span>
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{message()}</strong>
      <p>{now?describePiece(now):stage==='first'?(single?
        t('3手目に1枚だけ返すと、チェスに変えられます。'):
        t('3手目に白が黒と同数以下なら、チェスに変えられます。')):
        t('{n}手目　{side} {move}',{n:number,side:COLOR_LABEL[last.color],move:notation(token(last.move))})}</p>
    </div>
    <StudyTurn key={JSON.stringify([run,past,stage])} state={shown} owner="W" focus={now?.at} canPlay={canPlay}
      choose={stage==='third'} switchOnly={stage==='third'} measurement={single?'flip':'balance'} submit={submit}/>
    {won?<div className="turning-after">
      {!now?<button className="btn gold" onClick={()=>{look(0);jump()}}>{t('最後に動かした駒の来た道')}</button>:<>
        <div className="turning-history">
          {story.map((v,j)=><button key={j} aria-pressed={past===j} onClick={()=>{look(j);jump()}}>
            <span>{t('{n}手目',{n:v.state.log.length})}</span>
            <b>{squareName(v.at)} {v.piece.kind}</b>
          </button>)}
        </div>
        <button className="both-guide" onClick={()=>{look(undefined);jump()}}>{t('詰み上がりに戻る')}</button>
      </>}
      <div className="tempo-options double-routes">
        <button onClick={()=>same?face(unlabeled):nextB<0?start(emptyPlay):choose(nextB)}>
          {same?t('別の受けを詰ます'):nextB<0?t('もう一度指す'):t('残りの応手に挑む')}
        </button>
        <button onClick={next}>{single?t('次の問題'):t('1枚返しに戻る')}</button>
      </div>
    </div>:!canPlay?<div className="tempo-options double-routes">
      <button onClick={retry}>{t('もう一度考える')}</button>
      <button onClick={answer}>{t('手本を見る')}</button>
    </div>:null}
    {first&&!now&&<div className="turning-choices">
      <label>{t('黒の2手目')}
        <select value={run.b} onChange={e=>choose(Number(e.target.value))}>
          {q.replies.map((r,k)=><option key={r.answer} value={k}>{readThrough(r,done)?'✓ ':''}{notation(r.answer)}</option>)}
        </select>
      </label>
      {other>1&&<label>{t('黒の4手目')}
        <select value={run.d} onChange={e=>face(Number(e.target.value))}>
          {third!.mates.map((r,k)=><option key={r.reply} value={k}>
            {done.has(stamp(b.answer,third!.put,r.reply))?'✓ ':''}{notation(r.reply)}
          </option>)}
        </select>
      </label>}
      {canPlay&&<button className="both-guide" onClick={answer}>{t('手本を見る')}</button>}
    </div>}
    {stage==='first'&&<button className="both-guide" onClick={answer}>{t('手本を見る')}</button>}
    {attempt&&won&&!now&&<button className="both-guide turning-challenge"
      onClick={()=>atMiss?start(attempt,true):start({...attempt,last:undefined})}>
      {atMiss?t('A50の5手目を見る'):t('A50が逃した一手に挑む')}
    </button>}
    {attempt&&atMiss&&<button className="both-guide" onClick={()=>start(emptyPlay)}>{t('最初の一手から考える')}</button>}
    {won&&<details className="both-rules">
      <summary>{t('AIの初手と読み比べる')}</summary>
      <p>{t('同じ盤で初手を選び、黒のどの応手にも5手で勝ち切れるかを検査しました。')}</p>
      <table><thead><tr><th>{t('読み手')}</th><th>{t('初手')}</th><th>{t('全応手に勝ち')}</th></tr></thead>
        <tbody>{q.ai.map(([who,depth,m,yes])=><tr key={who+depth}>
          <td>{who==='reader'?t('{n}手読み',{n:depth}):who.toUpperCase()+' · '+depth}</td>
          <td>{notation(m)}{m===q.first?' ✓':''}</td>
          <td>{yes?t('成功'):t('未達')}</td>
        </tr>)}</tbody></table>
      <p>{t('A50とB40の数字は探索回数です。試案を読めるようにした検証用AIの記録です。')}</p>
    </details>}
    <details className="both-rules">
      <summary>{t('この問題のルールと得点')}</summary>
      <p>{t('研究用の2問です。黒が囲碁からリバーシに変更した直後、白だけが切り札を持っています。')}</p>
      <p>{single?t('第1問では、リバーシの3手目から1枚だけ返した手で早く切り返せます。'):
        t('第2問では、リバーシの3手目から着手後の白の枚数が黒以下なら早く切り返せます。')}</p>
      <p>{t('3手目でチェスに変え、5手目で詰ませてください。王の安全と継承はβ1と同じです。')}</p>
      <p>{t('同じ3手目で黒の全ての受けを詰ますと、2手目の応手に印が付きます。手本は数えません。画面を離れると記録は消えます。')}</p>
    </details>
  </>;
}

function describe(m:Milestone) {
  if(!m.before)return t('{n}手目に置かれた駒です。',{n:m.state.log.length});
  if(m.state.result)return t('この駒を動かして、詰み。');
  if(m.before.color!==m.piece.color)return t('{from}から{to}に裏返りました。',{
    from:COLOR_LABEL[m.before.color],to:COLOR_LABEL[m.piece.color],
  });
  return m.state.mode==='chess'?t('王が決まり、チェスが始まります。'):t('リバーシが始まります。');
}

function describePiece({piece,at}:Milestone) {
  return t('{at}の{color}{name}',{at:squareName(at),color:COLOR_LABEL[piece.color],name:KIND_LABEL[piece.kind]});
}
