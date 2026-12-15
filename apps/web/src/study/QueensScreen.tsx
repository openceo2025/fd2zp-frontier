import { useMemo, useRef, useState } from 'react';
import { ANSWER15_ID, type GameState, type Move } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { t } from '../i18n';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { StudyTurn } from './StudyTurn';
import { after, attacks, demonstration, examine, firstDifference, pawnInstead, type Play } from './two-queens';
import { token, notation } from './study-move';
import { useDuel } from './useDuel';
import './two-queens.css';

type Section='white'|'black'|'duel';
type Props={profiles:Profiles; problem?:string|null; onBack:()=>void};
const tc=TIME_CONTROLS[1]!.tc;
const text=(p:Play)=>notation(token(p.move))+(p.change?t('からチェスへ'):'');

export function QueensScreen({profiles,problem,onBack}:Props) {
  const [tab,choose]=useState<Section>(problem==='3'?'duel':problem==='2'?'black':'white');
  const [solved,mark]=useState<Set<Section>>(new Set());
  const [tryFrom,setFrom]=useState<GameState>();
  const [view,update]=useState(0);
  const top=useRef<HTMLDivElement>(null);
  const boards=useMemo(demonstration,[]);
  const tabs:Record<Section,string>={white:t('白の3手'),black:t('黒の守り'),duel:t('A50に挑む')};
  function open(x:Section,position?:GameState) {
    choose(x);
    setFrom(position);
    update(v=>v+1);
    top.current?.scrollTo({top:0});
  }
  const done=()=>mark(s=>new Set([...s,tab]));
  const [rules,setRules]=useState(false);
  const [sims,setSims]=useState<64|256>(256);
  const challenge={id:WEB_LARGE,sims};
  const {seq,setSeq,status,begin}=useDuel(challenge);
  const [from,setAt]=useState(0);
  const game=boards[from]!;
  if(seq) return <>
    <LocalGame key={seq} profiles={profiles} practice cpu tc={tc} challenge={challenge} edition={ANSWER15_ID}
      resume={{game,cpu:true,near:'W',tc,challenge,clocks:{W:tc.base,B:tc.base}}}
      onRestart={()=>setSeq(n=>n+1)} onRules={()=>setRules(true)} onExit={()=>setSeq(0)}
      studyResult={s=><button className="btn" onClick={()=>{setSeq(0);open('duel',s);}}>
        {t('手本との分岐を見る')}
      </button>}/>
    {rules&&<RulesScreen edition={ANSWER15_ID} onClose={()=>setRules(false)}/>}
  </>;
  return <div ref={top} className="page trial-study trial-tempo trial-find trial-both two-queens">
    <PageHead title={t('二枚のクイーン')} onBack={onBack}/>
    <div className="queen-nav">
      {(['white','black','duel'] as Section[]).map(id=>
        <button key={id} disabled={status==='waiting'} aria-pressed={id===tab} onClick={()=>open(id)}>
          {solved.has(id)&&<span aria-hidden>✓ </span>}{tabs[id]}
        </button>)}
    </div>
    {tab==='white'&&<Attack key={view} root={tryFrom??boards[11]!} done={done} open={open}/>}
    {tab==='black'&&<Defend key={view} root={boards[10]!} done={done} open={open}/>}
    {tab==='duel'&&<Duel key={view} boards={boards} last={tryFrom} from={from}
      sims={sims} select={setSims} waiting={status==='waiting'} error={status==='error'}
      go={ply=>{setAt(ply);void begin();}}/>}
    <p className="hint">{t('研究用の応答15。チェスには各色8個以上が必要です。変更は着手の直後。次は相手の手番です。')}</p>
  </div>;
}

type Puzzle={root:GameState;done:()=>void;open:(to:Section,next?:GameState)=>void};
function Attack({root,done,open}:Puzzle) {
  const [board,setBoard]=useState(root);
  const [response,save]=useState<GameState>();
  const [checked,see]=useState<GameState>();
  const [note,tell]=useState('');
  const [proof,show]=useState(false);
  const [pawn,switchPiece]=useState(false);
  if(pawn)return <Escape root={root} close={()=>switchPiece(false)}/>;
  const first=board===root;
  const king=!board.result && board.turn==='B';
  function submit(move:Move,change:boolean){
    const p={move,change};
    if(first){
      const choice=examine(board,p);
      if (!choice.forced) {
        tell(choice.reply?t('{white}には、黒が{black}と応じると14手目で白は勝てません。',{white:text(p),black:text(choice.reply)}):
          t('その選択では3手で勝てません。'));
        see(choice.state);
        return;
      }
      save(choice.state);
      setBoard(after(board,p));
    } else {
      const s=after(board,p);
      if(s.result?.winner!=='W'){
        tell(t('{move}では詰みません。',{move:text(p)}));
        return;
      }
      setBoard(s);done();
    }
    see(undefined);tell('');show(false);
  }
  const shown=proof ? checked! : board;
  return <>
    <div className="study-title" aria-live="polite">
      <strong>{proof?t('黒の応手後'):board.result?t('14手目　チェックメイト'):
        first?t('12手目　白のリバーシ'):king?t('13手目　黒の受けは一つ'):t('14手目　白の一手詰め')}</strong>
      <p>{proof?t('この盤から白が1手で勝つ方法はありません。'):
        board.result?t('二枚のクイーンが王になり、白のルークが仕留めました。'):
        first?t('黒が{move}と置きました。白、黒、白の3手で勝つには？',{move:notation(token(root.log.at(-1)!.move))}):
        king?t('白のh1と黒のh3が王に。g2の白ポーンが王手をかけています。'):
        t('黒はg3のルークでg2のポーンを取りました。最後の一手を指してください。')}</p>
    </div>
    <StudyTurn key={String(shown.log.length)+'-'+proof} state={shown} owner="W"
      canPlay={!proof&&!king&&!board.result} choose={first&&!proof} measurement="balance" submit={submit}/>
    {note&&<p className="both-hint queen-note" aria-live="polite">{note}</p>}
    {checked&&<button className="btn" onClick={()=>show(!proof)}>{proof?t('白の手を選び直す'):t('黒の応手後を盤で見る')}</button>}
    {king&&<button className="btn gold" onClick={()=>setBoard(response!)}>{t('黒の応手を見る')}</button>}
    {board.result&&<>
      <p className="both-hint">{t('置き方は36通り。変更と温存を分けた64通りで、3手勝ちはこの一つです。')}</p>
      <button className="btn gold" onClick={()=>switchPiece(true)}>{t('同じf5にポーンなら？')}</button>
      <p className="both-hint">{t('2手読みのAIはこの一手を逃し、3手読みで発見しました。A50は白を持つと64探索で見逃し、256探索で見つけました。')}</p>
      <button className="btn" onClick={()=>open('black')}>{t('一手前の黒を持つ')}</button>
      <button className="btn" onClick={()=>open('duel')}>{t('初手からA50に挑む')}</button>
    </>}
    {!first&&<button className="both-guide" onClick={()=>open('white',root)}>{t('12手目からもう一度')}</button>}
    {first&&!proof&&<details className="both-rules">
      <summary>{t('最初の一手を見る')}</summary>
      <p>{t('白はナイトをf5に置いてチェスへ。f4のルークが白に戻ります。')}</p>
    </details>}
  </>;
}

function Escape({root,close}:{root:GameState;close:()=>void}) {
  const position=useMemo(()=>pawnInstead(root),[root]);
  const [tried,remember]=useState<Set<string>>(new Set());
  const [board,view]=useState(position);
  function answer(move:Move) {
    remember(old=>new Set([...old,notation(token(move))]));
    view(after(position,{move,change:false}));
  }
  return <>
    <div className="study-title" aria-live="polite">
      <strong>{t('同じf5にポーンなら？')}　{tried.size}/2</strong>
      <p>{board===position?t('白のルークがh4に。今度は詰みません。黒王を動かしてください。'):
        t('黒は{move}で王手を逃れました。',{move:notation(token(board.log.at(-1)!.move))})}</p>
    </div>
    <StudyTurn key={board.log.length} state={board} owner="W" canPlay={board===position} choose={false} submit={answer}/>
    <p className="both-hint">{tried.size?t('f5のナイトはg3もh4も押さえます。ポーンに替えると両方の利きが消えます。'):
      t('手本と違うのは白が12手目に置いた駒の種類だけ。盤は白が手前のままです。')}</p>
    {board!==position&&<button className="btn" onClick={()=>view(position)}>{t('もう一つの逃げ方を探す')}</button>}
    <button className="btn gold" onClick={close}>{t('ナイトの詰みに戻る')}</button>
  </>;
}

function Defend({root,open,done}:Puzzle) {
  const [attempt,show]=useState<{board:GameState; move:Move; lost:boolean}>();
  const [showing,setView]=useState(false);
  function respond(move:Move) {
    const board=after(root,{move,change:false});
    const lost=!!attacks(board).length;
    if(!lost)done();
    show({board,move,lost});setView(true);
  }
  return <>
    <div className="study-title" aria-live="polite">
      <strong>{t('11手目　黒のリバーシ')}</strong>
      <p>{!showing?t('白がh1へクイーンを置いた直後。次の3手で負けない場所を探そう。'):
        attempt?.lost?t('{move}は白に3手勝ちを許します。',{move:notation(token(attempt.move))}):
        t('{move}なら14手目までに決められません。先の勝敗はまだ不明です。',{move:notation(token(attempt!.move))})}</p>
    </div>
    <StudyTurn key={String(showing)} state={showing?attempt!.board:root} owner="B" canPlay={!showing} choose={false} submit={respond}/>
    {showing&&<>
      {attempt?.lost&&<button className="btn gold" onClick={()=>open('white',attempt.board)}>{t('この続きで白を持つ')}</button>}
      <button className="btn" onClick={()=>setView(false)}>{t('別の受けを探す')}</button>
      <details className="both-rules"><summary>{t('28通りの検査結果')}</summary>
        <p>{t('d6に置く4通りだけが、白の3手勝ちを許します。他の24通りでは防げます。')}</p>
        <p>{t('黒を持ったA50は64探索でも256探索でもd6を選びました。1手後、白を持たせると256探索で勝ち筋を発見します。')}</p>
      </details>
    </>}
  </>;
}

function Duel({boards,last,from,sims,select,go,waiting,error}:{
  boards:GameState[]; last?:GameState; from:number; sims:64|256; select:(n:64|256)=>void;
  go:(ply:number)=>void; waiting:boolean; error:boolean;
}) {
  const diff=last?firstDifference(last):null;
  const [view,look]=useState<number|null>(last ? Math.min(diff??last.log.length,14) : null);
  const [mine,compare]=useState(!!last);
  const n=view??0;
  const end=last?Math.min(last.log.length,14):14;
  const board=mine&&last ? humanBoard(boards[0]!,last,n) : boards[n]!;
  const move=board.log.at(-1);
  return <>
    <div className="study-title" aria-live="polite">
      <strong>{last ? diff?t('最初の分岐は{n}手目',{n:diff}):t('指した手は手本と一致'):t('あなたは白。黒は端末AIのA50です。')}</strong>
      <p>{view===null?t('初手から黒が自分で考えます。白で14手の決着を再現できますか？'):
        move?t('{n}手目　{move}',{n,move:text({move:move.move,change:!!move.change})}):t('リバーシの初期配置')}</p>
    </div>
    <StudyTurn key={mine?'mine':'sample'} state={board} owner="W" canPlay={false} choose={false} submit={()=>{}}/>
    {view!==null&&<>
      {last&&<div className="queen-nav queen-vs">
        <button aria-pressed={mine} onClick={()=>compare(true)}>{t('実戦')}</button>
        <button aria-pressed={!mine} onClick={()=>compare(false)}>{t('手本')}</button>
      </div>}
      <div className="study-nav queen-history">
        <button disabled={n===0} aria-label={t('1手前')} onClick={()=>look(n-1)}>‹</button>
        <input type="range" aria-label={t('表示する手数')} min={0} max={end} value={n}
          onChange={e=>look(Number(e.target.value))}/>
        <button disabled={n===end} aria-label={t('1手先')} onClick={()=>look(n+1)}>›</button>
      </div>
      <p className="both-hint">{mine?t('表示しているのはあなたの直前の対局です。'):
        n===12?t('白のナイトがf4のルークを取り戻し、両方のクイーンが王に。'):
        n===14?t('ナイトがh4を守っているので、黒王はそのルークを取れません。'):
        t('手本では、2手目の白だけを調査のため指定。以降の白はB40の64探索です。')}</p>
    </>}
    <div className="queen-nav queen-ai">
      <button disabled={waiting} onClick={()=>{compare(false);look(view===null?Math.min(end,1):null);}}>{view===null?t('手本を見る'):t('手本を閉じる')}</button>
      {([64,256] as const).map(x=><button key={x} disabled={waiting} aria-pressed={x===sims} onClick={()=>select(x)}>{t('{n}回探索',{n:x})}</button>)}
    </div>
    <button className="btn gold" disabled={waiting} onClick={()=>go(0)}>{waiting&&!from?t('AIを準備しています'):t('初手からA50に挑む')}</button>
    <button className="btn" disabled={waiting} onClick={()=>go(10)}>{waiting&&from?t('AIを準備しています'):t('10手目まで進めて挑む')}</button>
    {error&&<p role="alert" className="hint">{t('AIを準備できませんでした')}</p>}
    <p className="hint">{t('実戦ではAIに手順を教えません。手本の勝ちは相手の応手次第です。')}</p>
    <p className="hint">{t('5分＋毎手5秒。練習用です。成績に残らず、棋譜は送信しません。')}</p>
  </>;
}

/** 対局の最初の14手だけを、宣言を含めて同じエンジンで再生する。 */
function humanBoard(start:GameState,s:GameState,n:number){
  return s.log.slice(0,n).reduce((v,e)=>after(v,{move:e.move,change:!!e.change}),start);
}
