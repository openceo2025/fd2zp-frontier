import { useMemo, useState } from 'react';
import { BETA1_ID, inCheck, type GameState } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { followsLine, openingLine, records } from './initial';
import { GuardScreen } from './GuardScreen';
import { useDuel } from './useDuel';

const challenge = { id: WEB_LARGE, sims: 256 } as const;
const tc = TIME_CONTROLS[1]!.tc;
const empty = new Set<number>();

function lesson(index:number) {
  switch(index) {
    case 1: return t('白王はa1。b1へはa2とc2の両方から取れます。昇格を変えると、何通りの詰みがあるでしょうか。');
    case 2: return t('白王がe2に来たら、c1へ昇格。クイーンでも届かない利きはどの駒にありますか？');
    case 3: return t('h1からの斜めの反転でf3が黒に。白のナイトがe3に来たあと、取り返せる駒を探しましょう。');
    case 4: return t('白王はd3。b3のビショップで、2つの斜めのどちらからも王手がかかります。');
    case 5: return t('白王はd3。白がルークで塞いだら、d1から取り返せます。');
    case 6: return t('王手はかかっていません。白の42通りのどの手にも詰みがあり、うち3通りには詰ませる手が1つしかありません。');
    case 7: return t('白王はd2からe1に逃げるしかありません。3段目から1段目に届く黒の駒を探しましょう。');
    case 8: return t('白王がa4へ逃げた場合と、ポーンでc6を取った場合。どちらも詰みは1通りですが、使う駒が違います。');
    case 9: return t('白王はf2からe3へ。d2のナイトで、白王が逃げられない王手を探しましょう。');
    case 10: return t('d6から6枚を反転。白がd5を取ると詰みが7通り。最後の手を選び直して比べられます。');
    case 11: return t('e3からd4とc5を反転。白がナイトでd4を取り返したら、黒になったもう一方の駒を使います。');
    default: return t('白の応手のあと、次の一手で詰ませてみましょう。');
  }
}

function explanation(index:number, ply:number, pawn:boolean, record:ReturnType<typeof openingLine>) {
  const {pivot,replyCount,player,sims}=record;
  if (pawn) return t('ポーンを置くと黒王はc7、白王はb5。白の合法手は{n}通り。反転は同じでも王の位置が変わります。',{n:replyCount});
  if (index===0) {
    if (ply===27) return t('g6に黒王。f6が黒になり、e6の旧王はポーンに。白のナイトがf8で王を継ぎ、d8のルークの王手です。');
    if (ply===28) return t('白はd7からe8にビショップを挟む一手。黒王がf7への逃げ道をふさいでいます。');
    if (ply===29) return t('黒はd8のルークで取って詰み。c8のクイーンが守るため、白王はルークを取れません。');
    if (ply===26) return t('同じg6へ、キングとポーンを置いてチェスへ。次の白の応手を比べてみましょう。');
  }
  if (ply===pivot-1) return t('次が黒の勝負手です。どこへ、どの駒を置きますか？');
  if (ply>=pivot) return lesson(index);
  return t('白はA50の256回探索。黒は初手を指定し、3〜{n}手目を{player}の{sims}回探索で指しました。',{n:pivot-2,player,sims});
}

interface Props { profiles:Profiles; onBack:()=>void; problem?:string|null; defend?:boolean }

export function InitialScreen({problem,profiles,onBack,defend=false}:Props) {
  const [white,setWhite]=useState<'direct'|boolean>(defend?'direct':false);
  const [index,setIndex]=useState(()=>{
    const n=Number(problem);
    return Number.isInteger(n) && n>0 && n<=records.length ? n-1 : 0;
  });
  if (white) return <GuardScreen key={index} index={index} setIndex={setIndex} profiles={profiles}
    onBack={white==='direct' ? onBack : ()=>setWhite(false)} onAttack={()=>setWhite(false)}/>;
  return <RecordScreen key={index} index={index} setIndex={setIndex} guard={()=>setWhite(true)} profiles={profiles} onBack={onBack}/>;
}

function RecordScreen({profiles,onBack,index,setIndex,guard}:Props & {index:number;setIndex:(n:number)=>void;guard:()=>void}) {
  const record=useMemo(()=>openingLine(index),[index]);
  const {frames,pawn,pivot,end,tree,black,white}=record;
  const before=pivot-1;
  const {seq,setSeq,status,begin} = useDuel(challenge);
  const [help,setHelp] = useState(false);
  const [start,setStart] = useState(before);
  const [read,setRead] = useState(false);
  const [ply,setPly] = useState(before);
  const [compare,setCompare] = useState(false);
  const [branch,setBranch] = useState(0);
  const [finish,setFinish] = useState(0);
  const {after,mates}=tree[branch]!;
  const variation=!!branch || !!finish;
  const line=variation ? [...frames.slice(0,pivot+1),after,mates[finish]!] : frames;
  const frame=compare && pawn ? pawn : line[ply]!;
  const last=frame.log.at(-1);
  const waiting=status==='waiting';
  // 終局時の turn は最後に指した側のまま。
  const defender=frame.result?.winner==='B' ? 'W' : frame.turn;
  const checked=frame.mode==='chess' && inCheck(frame,defender);
  const square=checked ? frame.board.findIndex(p=>p?.color===defender && p.kind==='K') : null;
  function go(n:number,alt=false) {
    setPly(n);
    setCompare(alt);
  }
  function review(open:boolean) {
    setSeq(0);
    setBranch(0);
    setFinish(0);
    go(before);
    setRead(open);
  }
  function run(from:number) {
    setStart(from);
    void begin();
  }
  function result(game:GameState) {
    const won=game.result?.winner==='B' && game.result.reason==='checkmate';
    return <>
      <p className="duel-feedback">{won
        ? (followsLine(game,frames) ? t('実戦と同じ手順で詰みました。') : t('参考棋譜とは別の順で詰みました。'))
        : t('参考棋譜では、黒の{n}手目が決め手でした。',{n:pivot})}</p>
      <button className="btn" onClick={()=>review(true)}>{t('棋譜をたどる')}</button>
    </>;
  }
  const rules = help && <RulesScreen edition={BETA1_ID} onClose={() => setHelp(false)} />;
  if (seq) return <>
    <LocalGame key={seq} profiles={profiles} edition={BETA1_ID} practice cpu tc={tc} challenge={challenge}
      resume={{ game:line[start]!, cpu:true, near:'B', tc, challenge, clocks:{ B:tc.base, W:tc.base } }}
      onExit={() => setSeq(0)} onRules={() => setHelp(true)} onRestart={() => setSeq(s => s+1)} studyResult={result} />
    {rules}
  </>;
  return <>
    <div className="page trial-study trial-duel" inert={help} aria-hidden={help}>
      <PageHead title={t('A50に挑む棋譜')} onBack={read?()=>review(false):onBack} />
      {!read && <div className="study-nav">
        <button aria-label={t('前の問題')} disabled={waiting} onClick={()=>setIndex((index+records.length-1)%records.length)}>‹</button>
        <select aria-label={t('棋譜を選ぶ')} value={index} disabled={waiting} onChange={e=>setIndex(Number(e.target.value))}>
          {records.map(({line:l},i)=><option key={i} value={i}>{t('第{n}局',{n:i+1})}　{t('{n}手目',{n:l.where})}</option>)}
        </select>
        <span>{index+1} / {records.length}</span>
        <button aria-label={t('次の問題')} disabled={waiting} onClick={()=>setIndex((index+1)%records.length)}>›</button>
      </div>}
      <div className="study-title" aria-live="polite">
        <strong>β1　{MODE_LABEL[frame.mode]}　{read ? last
          ? <>{t('{n}手目',{n:ply})}　{COLOR_LABEL[last.color]} {last.text}</> : t('初期配置')
          : t('黒番・{n}手目',{n:pivot})}</strong>
        <p>{read ? (variation ? t('変化図') : t('第{n}局',{n:index+1})) : t('黒{b}枚、白{w}枚。ここから勝てますか？',{b:black,w:white})}</p>
      </div>
      <div className="study-board" inert>
        <Board board={frame.board} mode={frame.mode} flip
          marks={{selected:null,targets:empty,showTargets:false,last:last?.squares??[],check:square}} onTap={() => {}} />
      </div>
      {read ? <>
        <div className="study-steps">
          <button disabled={!ply} aria-label={t('1手戻る')} onClick={()=>go(ply-1)}>‹</button>
          <input type="range" aria-label={t('手数')} min={0} max={end} value={ply} onChange={e=>go(Number(e.target.value))}/>
          <span>{ply} / {end}</span>
          <button disabled={ply===end || compare} aria-label={t('1手進む')} onClick={()=>go(ply+1)}>›</button>
        </div>
        <div className="study-stops">
          <button aria-pressed={ply===before} onClick={()=>go(before)}>{t('{n}手目',{n:before})}</button>
          <button aria-pressed={ply===pivot && !compare} onClick={()=>go(pivot)}>{frames[pivot]!.log.at(-1)!.text}</button>
          {pawn ? <button aria-pressed={compare} onClick={()=>go(pivot,true)}>P@g6</button>
            : <button aria-pressed={ply===pivot+1} onClick={()=>go(pivot+1)}>{t('白の受け')}</button>}
          <button aria-pressed={ply===end} onClick={()=>go(end)}>{t('詰み')}</button>
        </div>
        {tree.length>1 && <div className="study-nav">
          <select aria-label={t('相手の応手')} disabled={waiting} value={branch} onChange={e=>{
            setBranch(Number(e.target.value));setFinish(0);go(pivot+1);
          }}>
            {tree.map((r,i)=><option key={i} value={i}>{i===0?'A50':i+1}　{r.after.log.at(-1)!.text}　{t('詰み{n}通り',{n:r.mates.length})}</option>)}
          </select>
          <span>{branch+1} / {tree.length}</span>
        </div>}
        {ply===end && mates.length>1 && <div className="study-nav">
          <select aria-label={t('詰みの手を選ぶ')} value={finish} disabled={waiting} onChange={e=>setFinish(Number(e.target.value))}>
            {mates.map((r,i)=><option key={i} value={i}>{t('詰み')}　{r.log.at(-1)!.text}</option>)}
          </select>
          <span>{finish+1} / {mates.length}</span>
        </div>}
        <p className="initial-notes" aria-live="polite">{explanation(index,ply,compare,record)}</p>
        {ply%2===0 && <button className="btn gold" disabled={waiting} onClick={()=>run(ply)}>
          {waiting ? t('AIを準備しています') : t('{n}手目から指す',{n:ply+1})}
        </button>}
        <button className="btn" onClick={()=>review(false)} disabled={waiting}>{t('挑戦に戻る')}</button>
        <p className="hint">{pawn ? t('黒の27手目は変更できる42手を調べました。チェスへ変えて3手で詰むのは1手だけ。初手からの必勝を示す棋譜ではありません。')
          : t('白の実戦手はA50の256回探索。黒は{n}手目から全応手を調べました。初手からの必勝を示す棋譜ではありません。',{n:pivot})}</p>
        <div className="initial-record">{line.slice(1).map((s,i)=>{
          const entry=s.log.at(-1)!;
          return <button key={entry.ply} aria-pressed={!compare && ply===i+1}
            onClick={e=>{go(i+1);e.currentTarget.closest('.page')?.scrollTo({top:0});}}>
            {entry.ply}　{COLOR_LABEL[entry.color]} {entry.text}{entry.change?' → ♔':''}
          </button>;
        })}</div>
      </> : <>
        <p className="duel-brief">{t('あなたは黒。両者とも切り札あり。')}
          <br />{t('使うなら、駒を置く前に変更先を押します。')}</p>
        <button className="btn gold" disabled={waiting} onClick={()=>run(before)}>
          {waiting && start===before ? t('AIを準備しています') : t('{n}手目から指す',{n:pivot})}
        </button>
        <button className="btn" disabled={waiting} onClick={()=>run(0)}>
          {waiting && start===0 ? t('AIを準備しています') : t('初手からA50に挑む')}
        </button>
        <button className="btn" disabled={waiting} onClick={guard}>{t('一手前を白で守る')}</button>
        <div className="study-stops">
          <button onClick={()=>setHelp(true)}>{t('ルール')}</button>
          <button disabled={waiting} onClick={()=>review(true)}>{t('棋譜をたどる')}</button>
        </div>
        <p className="hint">{t('白はA50、基本256回探索。')}{' '}{t('各5分＋1手5秒。練習中の棋譜は保存せず、成績も変わりません。')}
          {' '}{t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')}</p>
      </>}
      {status==='error' && <p role="alert" className="hint">{t('AIの準備ができません。解説だけでも試せます。')}</p>}
    </div>
    {rules}
  </>;
}
