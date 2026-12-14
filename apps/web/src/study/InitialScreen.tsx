import { useState } from 'react';
import { BETA1_ID, parseSquare, type GameState } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { followsLine, openingLine } from './initial';
import { useDuel } from './useDuel';

const challenge = { id: WEB_LARGE, sims: 256 } as const;
const tc = TIME_CONTROLS[1]!.tc;
const empty = new Set<number>();

function explanation(ply:number,pawn:boolean,replies:number) {
  if (pawn) return t('ポーンを置くと黒王はc7、白王はb5。白の合法手は{n}通り。反転は同じでも王の位置が変わります。',{n:replies});
  if (ply===27) return t('g6に黒王。f6が黒になり、e6の旧王はポーンに。白のナイトがf8で王を継ぎ、d8のルークの王手です。');
  if (ply===28) return t('白はd7からe8にビショップを挟む一手。黒王がf7への逃げ道をふさいでいます。');
  if (ply===29) return t('黒はd8のルークで取って詰み。c8のクイーンが守るため、白王はルークを取れません。');
  if (ply===26) return t('同じg6へ、キングとポーンを置いてチェスへ。次の白の応手を比べてみましょう。');
  return t('白は初手からA50の256回探索。黒は初手を指定し、3〜25手目をA50の8回探索で指しました。');
}

export function InitialScreen({profiles,onBack}:{profiles:Profiles;onBack:()=>void}) {
  const [{frames,pawn,replyCount}] = useState(openingLine);
  const {seq,setSeq,status,begin} = useDuel(challenge);
  const [help,setHelp] = useState(false);
  const [start,setStart] = useState(26);
  const [read,setRead] = useState(false);
  const [ply,setPly] = useState(26);
  const [compare,setCompare] = useState(false);
  const frame=compare ? pawn : frames[ply]!;
  const last=frame.log.at(-1);
  const waiting=status==='waiting';
  function go(n:number,alt=false) {
    setPly(n);
    setCompare(alt);
  }
  function review(open:boolean) {
    setSeq(0);
    go(26);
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
        : t('参考棋譜では、黒の27手目が決め手でした。')}</p>
      <button className="btn" onClick={()=>review(true)}>{t('棋譜をたどる')}</button>
    </>;
  }
  const rules = help && <RulesScreen edition={BETA1_ID} onClose={() => setHelp(false)} />;
  if (seq) return <>
    <LocalGame key={seq} profiles={profiles} edition={BETA1_ID} practice cpu tc={tc} challenge={challenge}
      resume={{ game:frames[start]!, cpu:true, near:'B', tc, challenge, clocks:{ B:tc.base, W:tc.base } }}
      onExit={() => setSeq(0)} onRules={() => setHelp(true)} onRestart={() => setSeq(s => s+1)} studyResult={result} />
    {rules}
  </>;
  return <>
    <div className="page trial-study trial-duel" inert={help} aria-hidden={help}>
      <PageHead title={t('A50の一局')} onBack={read?()=>review(false):onBack} />
      <div className="study-title" aria-live="polite">
        <strong>β1　{MODE_LABEL[frame.mode]}　{read ? last
          ? <>{t('{n}手目',{n:ply})}　{COLOR_LABEL[last.color]} {last.text}</> : t('初期配置')
          : t('黒番・27手目')}</strong>
        <p>{read ? t('黒の一手と白の応手') : t('黒12枚、白18枚。ここから勝てますか？')}</p>
      </div>
      <div className="study-board" inert>
        <Board board={frame.board} mode={frame.mode} flip
          marks={{selected:null,targets:empty,showTargets:false,last:last?.squares??[],
            check:!compare && (ply===27 || ply===29) ? parseSquare('f8') : null}} onTap={() => {}} />
      </div>
      {read ? <>
        <div className="study-steps">
          <button disabled={!ply} aria-label={t('1手戻る')} onClick={()=>go(ply-1)}>‹</button>
          <input type="range" aria-label={t('手数')} min={0} max={29} value={ply} onChange={e=>go(Number(e.target.value))}/>
          <span>{ply} / 29</span>
          <button disabled={ply===29 || compare} aria-label={t('1手進む')} onClick={()=>go(ply+1)}>›</button>
        </div>
        <div className="study-stops">
          <button aria-pressed={ply===26} onClick={()=>go(26)}>{t('26手目')}</button>
          <button aria-pressed={ply===27 && !compare} onClick={()=>go(27)}>K@g6</button>
          <button aria-pressed={compare} onClick={()=>go(27,true)}>P@g6</button>
          <button aria-pressed={ply===29} onClick={()=>go(29)}>{t('詰み')}</button>
        </div>
        <p className="initial-notes" aria-live="polite">{explanation(ply,compare,replyCount)}</p>
        {ply%2===0 && <button className="btn gold" disabled={waiting} onClick={()=>run(ply)}>
          {waiting ? t('AIを準備しています') : t('{n}手目から指す',{n:ply+1})}
        </button>}
        <button className="btn" onClick={()=>review(false)} disabled={waiting}>{t('挑戦に戻る')}</button>
        <p className="hint">{t('黒の27手目は変更できる42手を調べました。チェスへ変えて3手で詰むのは1手だけ。初手からの必勝を示す棋譜ではありません。')}</p>
        <div className="initial-record">{frames.slice(1).map((s,i)=>{
          const entry=s.log.at(-1)!;
          return <button key={entry.ply} aria-pressed={!compare && ply===i+1}
            onClick={e=>{go(i+1);e.currentTarget.closest('.page')?.scrollTo({top:0});}}>
            {entry.ply}　{COLOR_LABEL[entry.color]} {entry.text}{entry.change?' → ♔':''}
          </button>;
        })}</div>
      </> : <>
        <p className="duel-brief">{t('あなたは黒。両者とも切り札あり。')}
          <br />{t('使うなら、駒を置く前に変更先を押します。')}</p>
        <button className="btn gold" disabled={waiting} onClick={()=>run(26)}>
          {waiting && start===26 ? t('AIを準備しています') : t('{n}手目から指す',{n:27})}
        </button>
        <button className="btn" disabled={waiting} onClick={()=>run(0)}>
          {waiting && start===0 ? t('AIを準備しています') : t('初手からA50に挑む')}
        </button>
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
