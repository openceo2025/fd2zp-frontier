import { useMemo, useState } from 'react';
import { type Color, type Move } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { LocalGame } from '../game/LocalGame';
import { WEB_LARGE } from '../game/portable';
import { RulesScreen } from '../screens/RulesScreen';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { StudyTurn } from './StudyTurn';
import { edition, fortress, opening, replay, type Option } from './fortress';
import { token, notation } from './study-move';
import { useDuel } from './useDuel';

const challenge = { id: WEB_LARGE, sims: 64 } as const;
const tc = TIME_CONTROLS[1]!.tc;
const score = (v: string) => v === 'D' ? t('引き分け') : t('{color}の勝ち',{color:COLOR_LABEL[v==='B'?'B':'W']});
const nodes = (n: number) => t('{n}局面',{n:n.toLocaleString('en-US')});

function Steps({ply,end,go}:{ply:number;end:number;go:(v:number)=>void}) {
  return <div className="study-steps">
    <button disabled={ply===0} aria-label={t('1手戻る')} onClick={()=>go(ply-1)}>‹</button>
    <input type="range" aria-label={t('手数')} min={0} max={end} value={ply} onChange={e=>go(Number(e.target.value))}/>
    <span>{ply} / {end}</span>
    <button disabled={ply===end} aria-label={t('1手進む')} onClick={()=>go(ply+1)}>›</button>
  </div>;
}

function Table({row,select}:{row:Option;select:(r:Option,d:number)=>void}) {
  return <details className="fort-table">
    <summary>{t('25通りの結果を比べる')}</summary>
    <p>{t('黒から見たチェスの結果です。勝敗を押すとその実戦を再生できます。')}</p>
    <table>
      <thead><tr><th>{t('黒の手')}</th>{fortress.depths.map(d=><th key={d}>{nodes(d)}</th>)}</tr></thead>
      <tbody>{fortress.rows.map(r=><tr key={r.token} className={r===row?'fort-active':''}>
        <th>{notation(r.token)}</th>
        {r.play.map(({end},j)=><td key={j}><button className={'fort-'+end}
          aria-label={[notation(r.token),nodes(fortress.depths[j]!),score(end)].join(' ')}
          onClick={e=>{
            e.currentTarget.closest('details')!.open=false;
            e.currentTarget.closest('.page')?.scrollTo(0,0);
            select(r,j);
          }}>{score(end)}</button></td>)}
      </tr>)}</tbody>
    </table>
    <p>{t('Qb7では黒が2勝1分。Qf7は読む量で勝敗が変わりました。どれも5手以内の強制勝ちはありません。')}</p>
  </details>;
}

interface Props { profiles: Profiles; onBack:()=>void; problem?:string|null }
export function FortressScreen({profiles,onBack,problem}:Props) {
  const from=useMemo(opening,[]);
  const root=from.at(-1)!;
  const [past,see]=useState<number>();
  const [row,set]=useState<Option|undefined>(()=>fortress.rows[Number(problem)-1]);
  const [depth,level]=useState(2);
  const [cut,change]=useState(true);
  const [ply,go]=useState(0);
  const [near,side]=useState<Color>('B');
  const [help,rules]=useState(false);
  const {seq,setSeq,status,begin}=useDuel(challenge);
  const frames=useMemo(()=>row?replay(root,row,cut?depth:null):from,[root,row,cut,depth,from]);
  const end=frames.length-1;
  const pick=!row && past===undefined;
  const now=row?ply:past??end;
  const board=frames[now]!;
  const last=board.log.at(-1);
  const enter=(choice?:Option,d=depth,fire=true)=>{
    set(choice);level(d);change(fire);go(0);see(undefined);
  };
  function submit(m:Move,fire:boolean) {
    enter(fortress.rows.find(r=>r.token===token(m)),depth,fire);
  }
  function play(who:Color) { side(who);void begin(); }
  const result=board.result;
  const next=board.turn;
  const waiting=status==='waiting';
  if (seq) return <>
    <LocalGame key={seq} edition={edition} practice cpu profiles={profiles} tc={tc} challenge={challenge}
      resume={{ game:board, near, cpu:true, tc, challenge, clocks:{B:tc.base,W:tc.base} }}
      onExit={()=>setSeq(0)} onRestart={()=>setSeq(n=>n+1)} onRules={()=>rules(true)} />
    {help&&<RulesScreen edition={edition} onClose={()=>rules(false)}/>}
  </>;
  const title=()=>{
    if (pick) return t('白a8で黒11石が消えました。');
    if (result) return score(result.winner??'D')+'　'+REASON_LABEL[result.reason];
    if (!row) return now===26?t('白がリバーシへ変更'):t('囲碁での手順');
    if (ply===0) return cut?t('黒がチェスに切り返しました。'):t('黒が変更権を残しました。');
    return next==='W'?t('白の手番'):t('黒の手番');
  };
  return <div className="page trial-study trial-both trial-hold trial-fort">
    <PageHead title={t('王の封鎖を破る')} onBack={onBack}/>
    <div className="both-stage">
      <span>{t('研究案R')}　<span className="both-current">{MODE_LABEL[board.mode]}</span>
        <span className="both-future">{t('チェスの予告図')}</span></span>
      <span>{row?notation(row.token):t('あなたは黒')}</span>
      <span>{t('{n}手目',{n:board.log.length})}</span>
    </div>
    <div className="study-title" aria-live="polite">
      <strong>{title()}</strong>
      <p>{pick?t('黒の1手。チェスに切り返すなら今です。')
        :last?COLOR_LABEL[last.color]+' '+t(last.text)+(last.change?' → '+MODE_LABEL[last.change.to]:''):t('初期配置')}</p>
    </div>
    <fieldset className="fort-field" disabled={waiting}>
      <StudyTurn key={[pick,now,depth,cut,row?.token].join('/')} state={board} owner="B" canPlay={pick}
        choose={pick} submit={submit}/>
      {!pick&&<Steps ply={now} end={end} go={row?go:see}/>}
      {pick?<div className="fort-heir">
        <button className="both-guide" onClick={()=>see(25)}>{t('白のa8を一手前から見る')}</button>
        <p>{t('この研究案では、リバーシの初手だけ、枚数も23手の待ち時間も問わず王を継げます。')}</p>
        <p>{t('5か所に5種類の駒。チェスに変えれば駒の種類が効きます。')}</p>
      </div>:!row?<button className="btn" onClick={()=>see(undefined)}>{t('黒の27手目に戻る')}</button>:<>
        <div className="study-stops fort-routes">
          <button aria-pressed={!cut} onClick={()=>enter(row,depth,false)}>{t('温存')}</button>
          <button aria-pressed={cut} onClick={()=>enter(row,depth)}>{t('切り返す')}</button>
          <button onClick={()=>enter()}>{t('置き直す')}</button>
        </div>
        {!cut?<div className="fort-heir">
          <p>{t('このままなら白は黒を全て返せます。最終手まで進めて確かめましょう。')}</p>
          {ply===end?<p>{t('黒がどこにどの駒を置いても、温存すると最長4手で白が勝てます。')}</p>:
          <button className="both-guide" onClick={()=>go(end)}>{t('白の決め手を見る')}</button>}
        </div>:<>
          <div className="study-stops fort-depth">{row.play.map(({end},i)=>
            <button key={i} aria-pressed={depth===i} onClick={()=>enter(row,i)}>
              <small>{nodes(fortress.depths[i]!)}</small>
              <span>{score(end)}</span>
            </button>)}</div>
          <p className="fort-brief">{t('Fairy-Stockfishの実戦です。読む量ごとに黒の結果を表示します。必勝の証明ではありません。')}</p>
          <div className="hold-other">
            <button className="both-guide" disabled={now===0} onClick={()=>go(0)}>{t('宣言直後へ')}</button>
            <button className="both-guide" disabled={now===end} onClick={()=>go(end)}>{t('最終手へ')}</button>
          </div>
          {!result&&<>
            <div className="fort-label">{waiting?t('AIを準備しています'):t('この局面からA50と対戦')}</div>
            <div className="study-stops fort-play">
              <button onClick={()=>play('B')}>{t('黒で指し継ぐ')}</button>
              <button onClick={()=>play('W')}>{t('白で指し継ぐ')}</button>
            </div>
            {status==='error'&&<p role="alert" className="hint">{t('AIの準備ができません。解説だけでも試せます。')}</p>}
            <p className="hint">{t('相手はA50の64回探索。成績に残らない練習です。')}
              {' '}{t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は送信しません。')}</p>
          </>}
          <Table row={row} select={enter}/>
        </>}
      </>}
    </fieldset>
  </div>;
}
