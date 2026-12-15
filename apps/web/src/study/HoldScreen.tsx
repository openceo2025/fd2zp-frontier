import { useMemo, useState } from 'react';
import { squareName, type Move } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import { branch, choose, guide, make, record, solved, start, type Attempt } from './hold';
import { StudyTurn } from './StudyTurn';
import { ShortWinScreen } from './ShortWinScreen';
import { notation, token } from './study-move';

type Route = 'start'|'cut'|'wait';
const tab=(i:number)=>COLOR_LABEL.W+' '+squareName(record.proof[i]!.second & 63);
const levels=['8','64','256'] as const;

function Afterword() {
  const [sims,change]=useState<typeof levels[number]>('64');
  return <section className="both-ai hold-review">
    <strong>{t('同じe2、二つの結末')}</strong>
    <p>{t('白f1には黒e2でチェスへ。白e3には黒e2で温存し、切り札を使わず4石差で勝ちます。')}</p>
    <p>{t('黒が変更権を失っていたら、g2を打つ前から最善でも2石負けです。')}</p>
    <div className="both-select">
      <label htmlFor="hold-depth">{t('AIの探索')}</label>
      <select id="hold-depth" value={sims} onChange={e=>change(e.target.value as typeof sims)}>
        {levels.map(n=><option key={n}>{n}</option>)}
      </select>
    </div>
    <table>
      <thead><tr><th>AI</th><th>g2</th><th>{tab(0)}</th><th>{tab(1)}</th><th>{t('詰み')}</th></tr></thead>
      <tbody>{(['a50','b40'] as const).map(id=>{
        const row=record.models[id].answers[sims];
        const mates=row.answers.flatMap(b=>b.ends);
        return <tr key={id}><th>{id.toUpperCase()}</th>
          <td>{row.correct?t('温存'):t('変更')}</td>
          {row.answers.map((b,i)=><td key={i} className={b.hit?'tempo-good':''}>
            {squareName(b.move&63)} {b.to===0?t('変更'):t('温存')}</td>)}
          <td>{mates.filter(v=>v.won).length}/{mates.length}</td>
        </tr>;
      })}</tbody>
    </table>
    <p>{t('各場面から別々に解いた結果です。詰みは正しい手順を与えた後、白の3通りの受けに対する正解数です。')}</p>
    <p>{t('実戦では黒は65手目に別の手を指しました。この問題はg2を試した変化です。')}</p>
  </section>;
}

export function HoldScreen({onBack}:{onBack:()=>void}) {
  const root=useMemo(start,[]);
  const [route,go]=useState<Route>('start');
  const [preview,show]=useState(false);
  const [answers,set]=useState<(Attempt|undefined)[]>([]);
  const [second,at]=useState(0);
  const [reply,respond]=useState(0);
  const [past,view]=useState<number>();
  const [miss,say]=useState('');
  const [assisted,help]=useState(false);
  const [verify,setVerify]=useState(false);
  const trial=answers[second];
  const wait=route==='wait';
  const run=useMemo(()=>branch(root.hold,second,trial,reply),[root,second,trial,reply]);
  const frames=useMemo(()=>wait?run.frames:route==='cut'?
    [root.fire,make(root.fire,record.instant[reply]!)] : [preview?root.fire:root.s],
    [root,route,preview,reply,wait,run]);
  const board=frames[past??frames.length-1]!;
  const read=past!==undefined;
  const last=board.log.at(-1)!;
  const step=run.stage;
  const canPlay=wait&&!read&&(step==='place'||step==='mate');
  const done=record.proof.every((_,i)=>solved(answers[i]));
  if (verify && done) return <ShortWinScreen s={root.s} near="B" initial="keep" onBack={()=>setVerify(false)} />;
  const complete=solved(trial);
  const replies=trial?.action.replies;
  const next=replies?.findIndex(r=>!r.won && trial!.mates[r.move]===undefined)??-1;
  function refresh(j=0) {
    view(undefined);say('');show(false);respond(j);
  }
  function open(r:Route,i=0) {
    go(r);at(i);refresh();
  }
  function update(v?:Attempt,j=0) {
    const data=answers.slice();
    data[second]=v;
    set(data);
    refresh(j);
  }
  function submit(m:Move,cut:boolean) {
    const n=token(m);
    if(!canPlay)return;
    if(run.stage==='place')update(choose(second,n,cut));
    else if(run.stage==='mate'&&trial) {
      if(!run.response.finishes.includes(n))return say(t('{move} では詰みません。',{move:notation(n)}));
      update({...trial,mates:{...trial.mates,[run.response.move]:n}},reply);
    }
  }
  const title=()=>{
    if(read)return t('手順の確認中');
    if(route==='start')return preview?t('チェスの予告図'):t('黒がg2にポーンを置いた直後です。');
    if(route==='cut')return t('白の一手で詰み。黒の負けです。');
    if(step==='retry')return board.result?t('石数で白の勝ち。'):t('この受けに、次で勝つ手はありません。');
    if(step==='mate')return t('黒番　あと1手');
    if(step==='place')return t('黒の置き場所と宣言を選んでください。');
    if(done)return assisted?t('二つの勝ち筋を確認しました。'):t('正解！　白の全ての受けに勝ちました。');
    return step==='disc'?t('切り札を残したまま、黒の勝ち！'):t('黒が詰ませました。');
  };
  const first=route==='start';
  return <div className="page trial-study trial-both trial-hold">
    <PageHead title={t('65手目のジョーカー')} onBack={onBack} />
    <div className="both-stage">
      <span>β1　<span className="both-current">{MODE_LABEL[board.mode]}</span>
        <span className="both-future">{t('チェスの予告図')}</span></span>
      <span>{t('あなたは黒')}</span>
      <span>{t('{n}手目',{n:last.ply})}</span>
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{title()}</strong>
      <p>{first?t('白がどう指しても、あと4手以内に勝てますか？')
        :COLOR_LABEL[last.color]+' '+t(last.text)+(last.change?' → '+MODE_LABEL[last.change.to]:'')}</p>
    </div>
    {wait&&<div className="study-stops hold-reply">
      {record.proof.map((r,i)=><button key={r.second} aria-pressed={second===i}
        onClick={()=>open('wait',i)}>{tab(i)} {solved(answers[i])?'✓':''}</button>)}
    </div>}
    <StudyTurn key={[route,second,step,reply,past,preview].join(':')} state={board} owner="B" canPlay={canPlay}
      choose={step==='place'} submit={submit}/>
    {board.result?.score&&<div className="both-total">
      <b>{t('石数で決着')}</b>
      <span>{COLOR_LABEL.B} {board.result.score.B}　{COLOR_LABEL.W} {board.result.score.W}</span>
    </div>}
    {miss&&<p role="status" className="both-hint">{miss}</p>}
    {first?<div className="hold-opening">
      <div className="tempo-options double-routes">
        <button onClick={()=>open('cut')}>{t('チェスに変える')}</button>
        <button onClick={()=>open('wait')}>{t('温存する')}</button>
      </div>
      <button className="both-guide" aria-pressed={preview} onClick={()=>show(!preview)}>
        {preview?t('リバーシの盤に戻る'):t('チェスの盤を見る')}</button>
      <p className="hint">{t('白は囲碁からの変更に切り札を使いました。残る1回は黒だけ。宣言は手数に含めません。')}</p>
    </div>:<>
      {route==='cut'&&<div className="study-stops hold-mate">{record.instant.map((n,j)=>
        <button key={n} aria-pressed={j===reply} onClick={()=>refresh(j)}>{COLOR_LABEL.W} {notation(n)}</button>)}
      </div>}
      {wait&&trial?.action.won&&replies&&replies.length>1&&
        <div className="study-stops hold-mate">{replies.map((v,j)=><button key={v.move}
          aria-pressed={reply===j} onClick={()=>refresh(j)}>
          {notation(v.move)}{trial.mates[v.move]!==undefined?' ✓':''}</button>)}</div>}
      {read?<button className="btn" onClick={()=>view(undefined)}>{t('続きへ戻る')}</button>:
        route==='cut'?<button className="btn" onClick={()=>open('wait')}>{t('温存を試す')}</button>:
        step==='retry'?<button className="btn" onClick={()=>update()}>{t('もう一度考える')}</button>:
        step==='finish'&&next>=0?<button className="btn" onClick={()=>refresh(next)}>{t('次の応手を試す')}</button>:
        complete&&!done?<button className="btn gold" onClick={()=>open('wait',1-second)}>{t('白のもう一手に挑む')}</button>:null}
      <div className="study-stops both-stops" aria-label={t('手順')}>
        {frames.map((_,j)=><button key={j} aria-pressed={(past??frames.length-1)===j}
          onClick={()=>view(j===frames.length-1?undefined:j)}>{j||t('直後')}</button>)}
      </div>
      {wait&&step==='retry'&&!board.result&&<p className="hint">
        {t('これで負けと決まったわけではありません。今回の目標は4手以内の勝ちです。')}</p>}
      {wait&&done&&<Afterword/>}
      {wait&&done&&typeof Worker!=='undefined'&&<button className="btn short-start" onClick={()=>setVerify(true)}>
        {t('両方の勝ち筋を5手まで調べる')}
      </button>}
      <div className="hold-other">
        <button className="both-guide" onClick={()=>open('start')}>{t('65手目に戻る')}</button>
        {wait&&!complete&&!read&&<button className="both-guide" onClick={()=>{help(true);update(guide(second),reply);}}>
          {t('この応手の手本を見る')}</button>}
        {wait&&done&&<button className="both-guide" onClick={()=>open('cut')}>{t('すぐ切った場合を見る')}</button>}
      </div>
      {wait&&done&&<button className="btn" onClick={()=>{set([]);help(false);open('start')}}>{t('最初から解き直す')}</button>}
    </>}
  </div>;
}
