import { useMemo, useState } from 'react';
import { BETA1_ID, legalMoves, type Color, type GameState, type Move } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { choices, kingF6, make, moves, positions, winningEntry } from './d7';
import { notation, token } from './study-move';
import { StudyTurn } from './StudyTurn';
import { useDuel } from './useDuel';

const challenge={id:WEB_LARGE,sims:64} as const;
const tc=TIME_CONTROLS[1]!.tc;
type Task='mate'|'defend'|'plan'|'replay';
interface Props {profiles:Profiles;problem?:string|null;onBack:()=>void}

function Report() {
  return <section className="both-ai eleven-report">
    <strong>{t('黒の25手目をAIに任せると')}</strong>
    <table>
      <thead><tr><th>{t('探索回数')}</th><th>8</th><th>64</th><th>256</th></tr></thead>
      <tbody>{(['A50','B40'] as const).map(model=><tr key={model}>
        <th>{model}</th>{choices[model].map((n,i)=><td key={i}>{notation(n)}</td>)}
      </tr>)}</tbody>
    </table>
    <p>{t('A50は3段階とも黒で同じ罠に入りました。次の局面で白を持たせると、3段階とも詰みを発見。')}</p>
    <table>
      <thead><tr><th>{t('読みの深さ')}</th>{[2,3,5].map(n=><th key={n}>{t('{n}手',{n})}</th>)}</tr></thead>
      <tbody><tr><th>{t('学習なし')}</th>{choices.short.map((n,i)=><td key={i}>{notation(n)}</td>)}</tr></tbody>
    </table>
    <p>{t('候補を絞った5手読みは黒でPg6を選び、この詰みを防ぎました。探索回数と読みの深さは別の単位です。')}</p>
  </section>;
}

export function D7Screen({profiles,problem,onBack}:Props) {
  const path=useMemo(positions,[]);
  const [task,select]=useState<Task>(problem==='2'?'defend':problem==='3'?'plan':problem==='4'?'replay':'mate');
  const [ply,setPly]=useState(25);
  const [message,say]=useState('');
  const [black,mark]=useState<number>();
  const [king,useKing]=useState<boolean>();
  const [answer,reveal]=useState(false);
  const [help,rules]=useState(false);
  const [from,startAt]=useState<GameState>();
  const {status,seq,setSeq,begin}=useDuel(challenge);
  const waiting=status==='waiting';
  const root=path[23]!;
  const prior=path[24]!;
  const defense=task==='defend';
  const plan=task==='plan';
  const replay=task==='replay';
  const chosen=defense ? black!==undefined : plan ? king!==undefined : false;
  const origin=plan ? (king==null ? root : king?make(root,kingF6):prior) : prior;
  const board=replay||task==='mate'?path[ply]!:black==null?origin:make(origin,black);
  const owner:Color=defense?'B':'W';
  const canMove=defense?!chosen:task==='mate'&&(ply===25||ply===27);
  const trap=black==null?undefined:winningEntry(black,king);
  const done=task==='mate'&&ply===28;
  const last=board.log.at(-1);
  const returnTop=()=>document.querySelector('.trial-d7')?.scrollTo(0,0);
  function reset(to:Task,go=25){
    mark(undefined);useKing(undefined);select(to);setPly(go);say('');reveal(false);
    returnTop();
  }
  function submit(m:Move,change:boolean){
    if (!canMove)return;
    const n=token(m);
    if (defense) {mark(n);return;}
    if (ply===25 && (n!==moves[25] || !change)){
      say(n===moves[25]?t('置く場所と駒は合っています。宣言のタイミングを考えてみてください。')
        :t('その手だと黒に受けが残ります。白の次の一手で詰む形を探しましょう。'));
      return;
    }
    if (ply===27 && n!==moves[27]){
      say(t('まだ詰みません。黒の王はf7です。'));
      return;
    }
    say('');setPly(ply+1);returnTop();
  }
  function startAI(s:GameState){startAt(s);void begin();}
  function heading(){
    if (replay) return t('黒はA50、白は学習なしの5手読み');
    if (plan) return chosen?king?t('Kを使うと、次の詰みが消えます。'):t('Pを置けば王を温存できます。'):
      t('白番。f6にどちらを置いて誘う？');
    if (defense) return chosen?trap?t('この手には白の3手詰めがあります。'):t('この3手詰めを防ぎました。'):
      t('黒番。白の次の3手詰めを防ぐには？');
    if (ply===25)return t('白番。ここから3手で詰ませよう。');
    if (ply===26)return t('王手。黒の応手は1通り。');
    if (ply===27)return t('白番。最後の一手をどうぞ。');
    return answer?t('白の3手詰めを確認しました。'):t('正解。白の3手詰めです。');
  }
  if(seq&&from)return <>
    <LocalGame key={seq} profiles={profiles} edition={BETA1_ID} practice cpu challenge={challenge} tc={tc}
      resume={{game:from,cpu:true,near:owner,tc,challenge,clocks:{W:tc.base,B:tc.base}}}
      onRestart={()=>setSeq(n=>n+1)} onExit={()=>setSeq(0)} onRules={()=>rules(true)}/>
    {help&&<RulesScreen edition={BETA1_ID} onClose={()=>rules(false)}/>}
  </>;
  return <div className="page trial-study trial-both trial-hold trial-eleven trial-d7">
    <PageHead title={t('A50が逃した受け')} onBack={onBack}/>
    <div className="study-stops d7-tabs">
      {([['mate',t('白で詰ます')],['defend',t('黒で防ぐ')],['plan',t('白で誘う')],['replay',t('棋譜')]] as const)
        .map(([id,label])=><button key={id} disabled={waiting} aria-pressed={id===task}
        onClick={()=>reset(id,id==='replay'?0:25)}>{label}</button>)}
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{heading()}</strong>
      <p>β1　{last?t('{n}手目',{n:last.ply})+'　'+COLOR_LABEL[last.color]+' '+t(last.text)+
        (last.change?' → '+t('チェス'):''):t('リバーシの初期配置')}</p>
    </div>
    <fieldset disabled={waiting} className="fort-field">
      <StudyTurn state={board} owner={owner} key={task+board.log.length} canPlay={canMove} choose={task==='mate'&&ply===25}
        focus={plan&&king==null?45:undefined} submit={submit}/>
      {message&&<p className="both-hint" role="status">{message}</p>}
      {task==='mate'&&<>
        {ply===26&&<>
          <p className="fort-brief">{t('d7の白王を狙う黒のルークが、f7で王を継ぎます。e6の白ポーンがその王に王手。')}</p>
          <button className="btn gold" onClick={()=>setPly(27)}>{t('黒の応手を見る')}</button>
        </>}
        {canMove&&<button className="both-guide" onClick={()=>{reveal(true);say('');setPly(ply+1);returnTop();}}>{t('この一手を教えて')}</button>}
        {done&&<>
          <p className="fort-brief">{t('白はd7で6枚を反転。黒のナイトがe6の王手を外しても、d5のポーンが取り返して詰みです。')}</p>
          <button className="btn gold" onClick={()=>reset('defend')}>{t('1手戻って黒で防ぐ')}</button>
        </>}
        {ply>25&&<button className="both-guide" onClick={()=>reset('mate')}>{t('もう一度解く')}</button>}
      </>}
      {plan&&<>
        <div className="study-stops d7-kind">
          {([false,true] as const).map(k=><button key={String(k)} aria-pressed={k===king} onClick={()=>{useKing(k);mark(undefined);returnTop();}}>
            {k?t('Kをf6に置く'):t('Pをf6に置く')}</button>)}
        </div>
        <p className="fort-brief">{!chosen?t('どちらもe5を白に返せます。黒が応じた後、白がチェスに変えて3手で詰ませる機会が残るのは？')
          :king?t('黒の手は10通り。どの手でも、白が次にチェスに変えて3手で詰ませることはできません。')
          :t('黒の10手のうち4手で白に3手詰めが生まれます。ほかの6手で黒はしのげます。')}</p>
      </>}
      {defense&&!chosen&&<p className="fort-brief">{t('黒の候補は5マス、各2種類。ここではリバーシを続ける手だけが合法です。')}</p>}
      {chosen&&<>
        {black!=null&&<p className="fort-brief" role="status">{trap?
          t('黒の{move}には白の{win}からチェスに変更。',{move:notation(black),win:notation(trap)}):
          t('黒の{move}からはこの詰みを防げます。その先の勝敗は分かりません。',{move:notation(black)})}</p>}
        <div className="d7-grid">{legalMoves(origin).map(m=>{
          const n=token(m);
          return <button key={n} aria-pressed={black===n} onClick={()=>{mark(n);returnTop();}}>
            <strong>{notation(n)}</strong><span>{winningEntry(n,king)?t('詰みあり'):t('防ぐ')}</span>
          </button>;
        })}</div>
        {defense&&<button className="btn gold" onClick={()=>reset('plan')}>{t('もう1手戻って白で誘う')}</button>}
        {plan&&<button className="btn gold" onClick={()=>reset('replay',23)}>{t('実戦の残り5手を見る')}</button>}
      </>}
      {replay&&<>
        <div className="study-stops d7-tabs">
          <button onClick={()=>setPly(0)} disabled={ply===0}>{t('初期配置')}</button>
          <button onClick={()=>setPly(ply-1)} disabled={!ply}>{t('1手戻る')}</button>
          <button onClick={()=>setPly(ply+1)} disabled={ply===28}>{t('1手進む')}</button>
          <button onClick={()=>setPly(23)} disabled={ply===23}>{t('残り5手')}</button>
        </div>
        <input type="range" min={0} max={28} value={ply} aria-label={t('手数')} onChange={e=>setPly(Number(e.target.value))}/>
        <p className="fort-brief">{ply===28?t('28手で白の勝ち。黒の25手目には6通りの受けがありました。')
          :t('β1・64回探索のA50との一局です。白は学習せず、指す場所を絞って5手先まで読んでいます。')}</p>
      </>}
      {(done||chosen||replay)&&<>
        <div className="eleven-practice">
          {!board.result&&<button className="btn" onClick={()=>startAI(board)}>
            {defense?t('この局面から黒でA50に挑む'):t('この局面から白でA50に挑む')}</button>}
          {!defense&&<button className="btn" onClick={()=>startAI(path[0]!)}>{t('初手から白でA50に挑む')}</button>}
          <p className="hint">{waiting?t('AIを準備しています'):t('相手はA50の64回探索。成績に残らない練習です。')}
             {' '}{t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')}</p>
          {status==='error'&&<p role="alert" className="hint">{t('AIの準備ができません。解説だけでも試せます。')}</p>}
        </div>
        {(defense||replay)&&<Report/>}
      </>}
    </fieldset>
  </div>;
}
