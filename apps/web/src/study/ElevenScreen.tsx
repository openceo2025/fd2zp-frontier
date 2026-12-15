import { useMemo, useState } from 'react';
import type { Color, GameState, Move } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { t } from '../i18n';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { COLOR_LABEL } from '../labels';
import { edition } from './fortress';
import { StudyTurn } from './StudyTurn';
import { advance, answers, guesses, promotion, recorded, replies, start, take, type Step } from './eleven';
import { token, notation } from './study-move';
import { useDuel } from './useDuel';

const tc=TIME_CONTROLS[1]!.tc;
const challenge={id:WEB_LARGE,sims:64} as const;
const about=(id:number)=>{
  const a=answers.find(q=>q.token===id)!;
  return a.upper?t('{n}手以内の詰み',{n:a.upper}):t('11手をしのげる');
};
interface Props {profiles:Profiles;problem?:string|null;onBack:()=>void}

function Report({choose}:{choose:(n:number)=>void}){
  return <section className="both-ai eleven-report">
    <strong>{t('白を持ったAIの初手')}</strong>
    <table><thead><tr><th>AI</th><th>8</th><th>64</th><th>256</th></tr></thead>
      <tbody>{(['a50','b40'] as const).map(k=><tr key={k}><th>{k.toUpperCase()}</th>
        {Object.values(guesses[k]).map((n,i)=><td key={i}>{notation(n)}</td>)}
      </tr>)}</tbody>
    </table>
    <p>{t('どちらも3段階の探索すべてで、詰まされる初手を選びました。この局面だけの結果です。')}</p>
    <details>
      <summary>{t('白の13手を比べる')}</summary>
      <p>{t('11手以内の詰みを避けられる手も、その先の勝敗は分かりません。')}</p>
      {answers.map(r=><button key={r.token} className={r.upper?'':'tempo-good'} onClick={e=>{
        e.currentTarget.closest('details')!.open=false;
        choose(r.token);
      }}><span>{notation(r.token)}</span><span>{about(r.token)} ›</span></button>)}
    </details>
  </section>;
}

export function ElevenScreen({profiles,problem,onBack}:Props){
  const root=useMemo(start,[]);
  const game=useMemo(()=>take(root,promotion),[root]);
  const [white,asWhite]=useState(problem==='2');
  const [line,show]=useState<Step[]>([]);
  const [review,inspect]=useState(false);
  const [attempt,miss]=useState('');
  const [assist,assistMe]=useState(false);
  const [tryAI,setAI]=useState<{near:Color;board:GameState}>();
  const [help,rules]=useState(false);
  const {status,seq,setSeq,begin}=useDuel(challenge);
  const waiting=status==='waiting';
  const step=line.at(-1);
  const board=step?.board??(white?root:game.board);
  const count=line.length-1;
  const options=step?replies(step):[];
  const played=recorded(line);
  const firstWhite=white&&!line.length;
  const escaped=step?.node===-2;
  const proof=review&&!!step&&!escaped;
  const quiz=!white&&!review;
  const landmark=quiz&&count===3;
  const over=!!board.result;
  const who=white?'W':'B';
  const canMove=firstWhite || (quiz&&!landmark&&board.turn==='B') ||
    (proof&&!over&&board.turn==='W'&&options.length>1);
  const last=board.log.at(-1)!;
  const decided=landmark||escaped||over;
  const firstToken=line[0]&&token(line[0].board.log.at(-1)!.move);
  function reset(asW:boolean){
    asWhite(asW);show([]);inspect(false);miss('');assistMe(false);
  }
  function choose(t:number){
    asWhite(true);miss('');inspect(true);
    show([take(root,answers.find(a=>a.token===t)!)]);
  }
  function next(t?:number,tip=false){
    const cur=step??game;
    const action=t??replies(cur)[0]!;
    if(t!==undefined&&!replies(cur).includes(t)){
      miss(tBad(action));
      return;
    }
    miss('');
    if(tip)assistMe(true);
    show([...(step?line:[game]),advance(cur,action)]);
  }
  function tBad(n:number){return t('{move} では11手以内の詰みを逃します。',{move:notation(n)});}
  function submit(m:Move){
    if(!canMove)return;
    if(firstWhite)choose(token(m));
    else next(token(m));
  }
  function startAI(near:Color,from:GameState){
    setAI({near,board:from});void begin();
  }
  function heading(){
    if(over)return t('黒の勝ち・{n}手で詰み',{n:count});
    if(escaped)return t('11手以内の詰みを避けられます。');
    if(firstWhite)return t('白番。11手以内に詰まない初手は？');
    if(landmark)return assist?t('詰みにつながる3手を確認しました。'):t('正解。王の一歩で詰みが続きます。');
    if(proof)return board.turn==='B'?t('黒はここから詰ませられます。'):t('白の応手は{n}通り',{n:options.length});
    if(count===1)return t('王手。白は1手しかありません。');
    if(count===2)return t('黒の次の一手も、正解は一つ。');
    return t('黒番。11手以内の詰みを狙う初手は？');
  }
  if(seq&&tryAI)return <>
    <LocalGame key={seq} profiles={profiles} edition={edition} practice cpu challenge={challenge} tc={tc}
      resume={{game:tryAI.board,cpu:true,near:tryAI.near,tc,challenge,clocks:{W:tc.base,B:tc.base}}}
      onRestart={()=>setSeq(n=>n+1)} onExit={()=>setSeq(0)} onRules={()=>rules(true)}/>
    {help&&<RulesScreen edition={edition} onClose={()=>rules(false)}/>}
  </>;
  return <div className="page trial-study trial-both trial-hold trial-eleven">
    <PageHead title={t('A50に挑む3手')} onBack={onBack}/>
    <div className="study-stops eleven-role">
      <button disabled={waiting} aria-pressed={!white} onClick={()=>reset(false)}>{t('黒で攻める')}</button>
      <button disabled={waiting} aria-pressed={white} onClick={()=>reset(true)}>{t('白でしのぐ')}</button>
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{heading()}</strong>
      <p>{firstWhite?t('黒がQb7でチェスに変更。白の手は13通り。'):quiz&&count<1
        ?t('A50は白のポーンをe8でクイーンに。'):COLOR_LABEL[last.color]+' '+t(last.text)+'　'+t('{n}手目',{n:last.ply})}</p>
    </div>
    <fieldset disabled={waiting} className="fort-field">
      <StudyTurn key={[white,review,count,firstToken].join('-')} state={board} owner={who} canPlay={canMove}
        choose={false} submit={submit}/>
      {attempt&&<p className="both-hint" role="status">{attempt}</p>}
      {quiz&&count===1&&<button className="btn gold" onClick={()=>next()}>{t('白の応手を見る')}</button>}
      {quiz&&canMove&&<button className="both-guide" onClick={()=>next(undefined,true)}>{t('この一手を教えて')}</button>}
      {landmark&&<>
        <p className="fort-brief">{t('c4の王がb3とb4を押さえ、b5のクイーンを守ります。白の14通りの手に全て詰みが続きます。')}</p>
        <button className="btn" onClick={()=>inspect(true)}>{t('14通りの受けを試す')}</button>
      </>}
      {proof&&!over&&<>
        <div className="eleven-count">{about(firstToken!)}　{count} / {answers.find(a=>a.token===firstToken)!.upper}</div>
        <button className="btn gold" onClick={()=>next(played)}>{board.turn==='B'?t('黒の次の一手を見る')
          :options.length===1?t('白の応手を見る'):played!==undefined?t('A50の応手で進める'):t('手本の受けで進める')}</button>
        <p className="fort-brief">{board.turn==='W'&&options.length>1
          ?t('白で自由に受けてください。黒はその全てに応じます。')
          :t('黒の手は検算済みの一例です。詰みまでの手数は白の応手で変わります。')}</p>
      </>}
      {escaped&&<p className="fort-brief">{t('この先も正しく受けた場合です。白の勝ちや引き分けは保証されません。')}</p>}
      {(proof||escaped)&&<div className="study-stops">
        <button disabled={count<=0} onClick={()=>{show(line.slice(0,-1));miss('');}}>{t('1手戻る')}</button>
        <button onClick={()=>reset(white)}>{t('最初から解き直す')}</button>
      </div>}
      {decided&&<>
        <div className="eleven-practice">
          <button className="btn" onClick={()=>startAI(who,white?line[0]!.board:root)}>
            {waiting?t('AIを準備しています'):white?t('選んだ白の初手でA50に挑む'):t('黒でQb7からA50に挑む')}
          </button>
          <p className="hint">{t('相手はA50の64回探索。成績に残らない練習です。')}
            {' '}{t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')}</p>
          {status==='error'&&<p role="alert" className="hint">{t('AIの準備ができません。解説だけでも試せます。')}</p>}
        </div>
        <Report choose={n=>{document.querySelector('.trial-eleven')?.scrollTo(0,0);choose(n);}}/>
      </>}
      {(quiz&&count<1||firstWhite)&&<p className="fort-brief">{t('研究案Rの「王の封鎖を破る」から。白の初手の後、黒から数えて11手が目標です。')}</p>}
    </fieldset>
  </div>;
}
