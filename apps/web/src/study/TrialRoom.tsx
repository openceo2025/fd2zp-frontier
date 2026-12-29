import { useCallback, useEffect, useMemo, useState } from 'react';
import { MODES, findKing, inCheck, opposite, squareName, type Mode, type GameState } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { LocalGame } from '../game/LocalGame';
import type { Challenge } from '../game/lab';
import { WEB_LARGE, WEB_OPPONENT, type LocalModel } from '../game/portable';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profiles } from '../profile';
import { RulesScreen } from '../screens/RulesScreen';
import { options } from './even';
import { available, plans, positions, trialStart, twoPaths, whitePuzzle, type Variant } from './trial-room';
import { useDuel } from './useDuel';
import { SixthPoint } from './SixthPoint';
import { FirstChance } from './FirstChance';
import './trial-room.css';

const tc = TIME_CONTROLS[1]!.tc;

function labels() {
  return [
    t('初手から指す'), t('69手目　黒王の行方'), t('2手目　黒のRc4を受ける'),
    t('6手目　白の分岐点'), t('17手目　4枚返された直後'), t('16手目　駒を取られた直後'),
    t('34手目　二人の王が変わる'), t('4手目　黒のキングを受ける'),
    t('19手目　両隅の王'), t('64手目　残り二マス'), t('17手目　白の置き土産'),
    t('23手目　王の逃げ道'), t('19手目　一手で二枚'), t('10手目　六つ目の入り口'),
    t('18手目　白の48択'), t('11手目　黒の先回り'),
  ];
}

function advice(index: number, plan: Variant) {
  switch (index) {
    case 1: return t('チェスへの変更を予約して、ポーンをg4に。黒王をどちらに置きますか？');
    case 2: return t('黒のルークにどう応じる？　白の置き場所は3か所。種類を替えると18通りです。');
    case 3: return t('Rc4、Pc3、Kc2、Qb2、Pd3。黒の攻めが続く前に白で流れを変えよう。');
    case 4: return plan==='answer'||plan==='later'||plan==='check'||plan==='six'
      ? t('白が4枚返しました。次の黒の手でチェスに変えるか、まだ待つか。')
      : t('応答15なら、4枚返された今が切り返すチャンス。この版ではどうでしょう？');
    case 5: return t('黒に駒を取られました。囲碁への変更を予約すると、変えられる手に印が付きます。');
    case 6: return t('チェスへの変更を予約してポーンをb5に。自分の王を替えると黒王も変わります。');
    case 7: return t('黒がc2にキング。6か所に6種類、白の36通りから受けを探そう。');
    case 8: return t('黒の次の一手で、白の逃げ道を一つに絞れます。白の応手を含めて3手で詰ませよう。');
    case 9: return plan==='beta'
      ? t('β1では切り返しが間に合いません。応答23に替えて、同じ盤から指し比べてみよう。')
      : t('黒が一度に10枚返しました。残りは二マス。白が勝つにはどうしますか？');
    case 10: return t('白が置いたばかりの駒に注目。256回探索の実戦で黒が逃した3手詰めを探そう。');
    case 11: return plan==='check'
      ? t('白のクイーンが王手。黒の逃げ道は一つです。白の次の狙いを読んで、どうしのぎますか？')
      : t('応答15で黒王を逃がして、白の次の一手を探そう。「切り返し」ならどう変わるでしょう？');
    case 12: return plan==='check'
      ? t('黒王が王手を受けています。次の一手で白い駒を二枚消せますか？')
      : t('黒王が逃げた後、白が詰ませる手は一つです。「切り返し」と指し比べてみよう。');
    case 14: return t('チェスへの変更を予約して白で3手詰め。初手は一つ。端末のAIはどちらも256回探索で見逃しました。');
    default: return '';
  }
}

function TwoPaths({flip,close,white}:{flip:boolean;close:()=>void;white:boolean}) {
  const paths=useMemo(()=>white ? whitePuzzle() : {...twoPaths(),capture:null},[white]);
  const [actual,choose]=useState(false);
  const [capture,take]=useState(false);
  const [at,seek]=useState(0);
  const line=actual ? paths.actual : capture && paths.capture ? paths.capture : paths.chess;
  const last=line.length-1;
  const s=line[at]!;
  const entry=s.log.at(-1)!;
  const comment=()=>{
    if (white) {
      if (!at) return t('黒がc1にナイトを置き、c2のキングが黒に。白のキングは盤にありません。');
      if (actual) {
        if (at===1) return t('白はh4にキングを置き、黒のクイーンを含む5枚を返して王手。ところが黒王はb2へ逃げられます。');
        if (at===2) return t('黒王がb2に逃げました。1枚返しの同じ手数と比べて、白王の位置を見てみよう。');
        return t('白はg4のクイーンをg2へ。詰みません。実戦は109手目、囲碁で黒が勝ちました。');
      }
      if (at===1) return t('白はd3にビショップを置き、c3だけを返します。a3のポーンが白王を継ぎ、黒王の逃げ道のb2を押さえます。');
      if (at===2) return t('黒王はc3のポーンを取る一手。a5のクイーンと黒王の間にいる白い駒を動かしてみよう。');
      return capture
        ? t('b4のポーンでc5のルークを取ります。a5のクイーンからc3へ斜めの利きが通り、詰みです。')
        : t('b4のポーンをb5へ。a5のクイーンからc3へ斜めの利きが通り、詰みです。');
    }
    if (!at) return t('白のクイーンがc4からf1へ。黒王の逃げ道は一つです。');
    if (at===1) return actual
      ? t('「切り返し」で囲碁を予約し、黒王でe5を取ります。d5の白も上下左右を黒に囲まれ、消えます。')
      : t('黒王がf5からe5のポーンを取ります。白のルークに注目。');
    if (!actual) return t('白のルークがg1からg5へ。黒王は詰みです。同じ手数で囲碁の実戦と比べてみよう。');
    if (at===2) return t('白が最初に置いた石もg5。もう王手にはなりません。');
    if (s.result) return t('黒もパス。白のコミ2.5目を加えて黒{black}目、白{white}目。黒の3.5目勝ちです。',
      {black:s.result.score!.B,white:s.result.score!.W});
    if (entry.move.type==='pass') return t('白がパスしました。黒がパスすれば終局です。');
    return t('{color}が{at}に置きました。',{color:COLOR_LABEL[entry.color],at:squareName(entry.squares[0]!)});
  };
  const defender=s.result?.reason==='checkmate'&&s.result.winner ? opposite(s.result.winner) : s.turn;
  const check=inCheck(s,defender) ? findKing(s.board,defender) : null;
  return <div className="page trial-study trial-fork trial-even trial-room">
    <PageHead title={white?t('18手目　白の48択'):t('二つのg5')} onBack={close}/>
    <div className="even-desk two-paths">
      <div className="royal-tabs">
        <button aria-pressed={!actual} onClick={()=>{seek(Math.min(at,paths.chess.length-1));choose(false);}}>{white?t('1枚返しの詰み'):t('チェスを続けたら')}</button>
        <button aria-pressed={actual} onClick={()=>choose(true)}>{white?t('5枚返しの実戦'):t('囲碁に変えた実戦')}</button>
      </div>
      <div className="path-label"><b>{t('{n}手目の盤面',{n:entry.ply})}</b><span>{MODE_LABEL[s.mode]}</span></div>
      <div className="study-board" inert aria-hidden>
        <Board key={actual?'actual':'chess'} board={s.board} mode={s.mode} flip={flip} marks={{selected:null,targets:new Set(),showTargets:false,
          last:entry.squares,check}} onTap={()=>{}}/>
      </div>
      <div className="path-steps">
        <button disabled={!at} onClick={()=>seek(0)}>{t('起点')}</button>
        <button disabled={!at} onClick={()=>seek(at-1)}>{t('前の手')}</button>
        <button disabled={at===last} onClick={()=>seek(at+1)}>{t('次の手')}</button>
        <button disabled={at===last} onClick={()=>seek(last)}>{t('最後')}</button>
      </div>
      <p className="even-condition" aria-live="polite">{comment()}</p>
      {white&&!actual&&at===last&&<button className="path-answer" onClick={()=>take(!capture)}>
        {capture?t('b5へ進める詰みを見る'):t('c5を取る詰みを見る')} ›
      </button>}
      <button className="btn" onClick={close}>{t('問題に戻る')}</button>
      <p className="hint">{white ? t('実戦と端末用AIの2種類は、いずれもh4を選びました。h4が必ず負けるとは限りません。') : t('囲碁の続きはAIが指した一例です。この局面からの黒の必勝を示すものではありません。')}</p>
    </div>
  </div>;
}

function End({game,store,swap}:{game:GameState;store:(s:GameState)=>void;swap:()=>void}) {
  useEffect(()=>store(game),[game,store]);
  return <button className="btn" onClick={swap}>{t('白黒を入れ替えて再戦')}</button>;
}

interface Props {profiles: Profiles; onBack:()=>void; problem?:string|null}

export function TrialRoom({profiles,onBack,problem}:Props) {
  const [index,pick] = useState(()=>positions[Number(problem)-1] ? Number(problem)-1 : 0);
  const position = positions[index]!;
  const [plan,select] = useState<Variant>(position.recommended);
  const [start,choose] = useState<Mode>(position.start);
  const [opposing,swap] = useState(false);
  const [model,chooseModel] = useState<LocalModel|'pair'>(WEB_LARGE);
  const [sims,chooseDepth] = useState<Challenge['sims']>(64);
  const [help,rules] = useState(false);
  const [replay,showReplay] = useState(false);
  const [results,record] = useState<Record<string,string>>({});
  const names = {twin:t('王の二択'),answer:t('応答15'),later:t('応答23'),check:t('切り返し'),six:t('6か所'),beta:'β1'};
  const descriptions = {
    twin:t('2番目の3手目から、自分の駒が同数以下か、1枚だけ返した手で早く変更。チェスに切り返すときは王を選べる場合があります。'),
    answer:t('2番目は15手目から。駒を取られた直後か、4枚以上返された直後なら早く切れます。チェスには各色8個以上。'),
    later:t('2番目は23手目から。駒を取られた直後か、4枚以上返された直後なら早く切れます。チェスには各色8個以上。'),
    check:t('チェックの切り返しルールチェンジを応答15に追加。リバーシに入る条件は双方5か所です。'),
    six:t('応答15と違うのは、囲碁からリバーシへ変える条件だけ。黒と白がそれぞれ6か所以上に置ける必要があります。'),
    beta:t('β1は2番目の23手目から変更できます。チェスに入るには白黒それぞれ13個以上が必要です。'),
  };
  const from = useMemo(()=>trialStart(index,plan,start),[index,plan,start]);
  const mark = useMemo(()=>options(from),[from]);
  const near = opposing ? opposite(from.turn) : from.turn;
  const cpu = model!=='pair';
  const challenge = {id:model,sims};
  const {seq,setSeq,status,begin} = useDuel(challenge,plan==='check' ? 'check' : plan==='twin' ? 'twin' : false);
  const waiting = status==='waiting';
  const key = [index,from.modes[0],model,cpu?sims:0,near].join('/');
  const remember = useCallback((s: GameState)=>{
    if (!s.result) return;
    const w=s.result.winner;
    const score = w ? cpu ? w===near ? t('勝ち') : t('負け') : t('{color}の勝ち',{color:COLOR_LABEL[w]}) : t('引き分け');
    record(r=>({...r,[key+plan]:score}));
  },[cpu,near,key,plan]);
  function open(i:number) {
    pick(i);
    select(positions[i]!.recommended);
    swap(false);
  }
  const guide = help && <RulesScreen edition={from.edition} onClose={()=>rules(false)}/>;
  if (replay) return <TwoPaths white={index===14} flip={near==='B'} close={()=>showReplay(false)}/>;
  if (seq) return <>
    <LocalGame key={seq} profiles={profiles} practice cpu={cpu} tc={tc} challenge={cpu ? challenge : undefined} edition={from.edition}
      resume={{game:from,cpu,near,tc,challenge:cpu ? challenge : undefined,clocks:{W:tc.base,B:tc.base}}}
      onRules={()=>rules(true)} onRestart={()=>setSeq(n=>n+1)} onExit={()=>setSeq(0)}
      studyResult={game=><End game={game} store={remember} swap={()=>{swap(v=>!v);setSeq(n=>n+1);}}/>}/>
    {guide}
  </>;
  return <div className="page trial-study trial-fork trial-even trial-room">
    <PageHead title={t('試案で一局')} onBack={onBack}/>
    <fieldset disabled={waiting} className="even-desk">
      <div className="study-nav">
        <button disabled={!index} aria-label={t('前の局面')} onClick={()=>open(index-1)}>‹</button>
        <select aria-label={t('指し始める局面')} value={index} onChange={e=>open(Number(e.target.value))}>
          {labels().map((label,i)=><option value={i} key={i}>{label}</option>)}
        </select>
        <button disabled={index+1===positions.length} aria-label={t('次の局面')} onClick={()=>open(index+1)}>›</button>
      </div>
      <div className="room-controls" role="group" aria-label={t('指し比べるルール')}>
        {plans.filter(id=>index<13||available(position,id)).map(id=><button key={id} type="button" aria-pressed={plan===id} disabled={!available(position,id)}
          title={id==='check'?t('チェックの切り返しルールチェンジ'):undefined} onClick={()=>select(id)}>
          {names[id]}
          {results[key+id]&&<small>{t('前の対局　{score}',{score:results[key+id]!})}</small>}
        </button>)}
      </div>
      {index===0 ? <div className="room-controls room-starts" role="group" aria-label={t('最初のルール')}>
        {MODES.map(m=><button type="button" key={m} aria-pressed={start===m} onClick={()=>choose(m)}>{MODE_LABEL[m]}</button>)}
      </div> : null}
      <div className="even-turn" aria-live="polite">
        <span>{index===15?t('研究'):t('{color}番',{color:COLOR_LABEL[from.turn]})}</span>
        <b>{index===15 ? t('先にチェスに変えるには') : index===13 ? t('囲碁からリバーシへ') : index ? t('変更できる手　{n}通り',{n:mark.turns.length}) : t('{mode}の初期配置',{mode:MODE_LABEL[start]})}</b>
        <button onClick={()=>rules(true)}>{t('遊び方')}</button>
      </div>
      {index===15 ? <FirstChance from={from} flip={near==='B'}/> : index===13 ? <SixthPoint from={from} flip={near==='B'}/> : <>
      <div className="study-board" inert aria-hidden>
        <Board board={from.board} mode={from.mode} flip={near==='B'}
          marks={{selected:null,targets:mark.at,showTargets:index>0,last:from.log.at(-1)?.squares??[],check:null}}
          onTap={()=>{}} />
      </div>
      <p className="even-condition" aria-live="polite">{index ? advice(index,plan) : descriptions[plan]}</p>
      </>}
      <div className="even-settings">
        <button onClick={()=>swap(!opposing)}>{cpu?t('あなたは{color}',{color:COLOR_LABEL[near]}):t('手前は{color}',{color:COLOR_LABEL[near]})} ⇄</button>
        <select aria-label={t('対局相手')} value={model} onChange={e=>chooseModel(e.target.value as typeof model)}>
          {[WEB_LARGE,WEB_OPPONENT].map(m=><option key={m}>{m}</option>)}
          <option value="pair">{t('2人')}</option>
        </select>
        <select aria-label={t('AIの読み')} disabled={!cpu} value={sims} onChange={e=>chooseDepth(Number(e.target.value) as Challenge['sims'])}>
          {[8,64,256].map(n=><option key={n} value={n}>{cpu?t('{n}回探索',{n}):'—'}</option>)}
        </select>
      </div>
      <button className="btn gold even-start" onClick={()=>cpu ? void begin() : setSeq(1)}>
        {waiting?t('AIを準備しています'):cpu?t('{version}で{model}と指す',{version:names[plan],model}):t('この端末で2人で指す')}
      </button>
      {index===8&&<details className="corner-solution">
        <summary>{t('両隅の王の答えを見る')}</summary>
        <p>{t('チェスへの変更を予約して、黒のナイトをc2に置きます。白王はa1からb1に逃げるしかありません。黒のクイーンでc3からb2を取ると、a3の黒ポーンが支えて詰みです。')}</p>
        <p>{t('ほかの詰みもあります。ナイトで裏返したd2のポーンをd1かe1へ進めて、クイーンかルークに昇格させてみよう。')}</p>
        <p>{t('同じc2でも、ルーク、ビショップ、ポーンで王を替えずに宣言すると、白のクイーンがg2を取って黒が詰みます。')}</p>
        <p>{t('この局面でA50とB40は、どちらも64回と256回の探索でこの3手詰めを逃しました。')}</p>
      </details>}
      {index===9&&<details className="corner-solution">
        <summary>{t('残り二マスの答えを見る')}</summary>
        <p>{t('応答23では、チェスへの変更を予約して、白のポーンをe1かf1に置きます。10枚返された直後なので、15手目でも切り返せます。')}</p>
        <p>{t('黒はf6のポーンでg5を取る一手。白はh8のビショップでg7を取ると、h6の黒王が詰みます。このビショップは囲碁の10手目に白が置いた駒です。')}</p>
        <p>{t('変更しないと、黒が残りのマスを埋めて白は29対35か23対41で負けます。応答15でも同じ詰みがあり、β1では変更できません。')}</p>
      </details>}
      {index===10&&<details className="corner-solution">
        <summary>{t('白の置き土産の答えを見る')}</summary>
        <p>{t('チェスへの変更を予約し、d2に黒のビショップを置きます。e2のルークと、たった今白がf2に置いたナイトが黒に返ります。')}</p>
        <p>{t('白王はe3からe2に逃げる一手。f2のナイトをg4、h3、d1、d3のどこに跳ねても、g2のルークの利きが通って詰みます。')}</p>
        <p>{t('実戦では黒はc8にルークを置いて温存し、26手目に白に詰まされました。')}</p>
      </details>}
      {index===11&&<details className="corner-solution">
        <summary>{t('王の逃げ道の答えを見る')}</summary>
        <p>{t('黒王をe7からd6へ逃がす一手です。そのままチェスを続けると、白がルークをc5からc6へ上げて詰みます。')}</p>
        <p>{t('「切り返し」なら、囲碁への変更を予約してから王をd6へ。次は白が石を置く番です。詰みは消えますが、黒が勝てるとは限りません。')}</p>
      </details>}
      {index===14&&<details className="corner-solution">
        <summary>{t('白の48択のヒント')}</summary>
        <p>{t('白王を自分で置かずにチェスへ変えたら、どの駒が王になるでしょう。その王も黒王の逃げ道を塞げます。')}</p>
      </details>}
      {index===15&&<details className="corner-solution">
        <summary>{t('先回りのヒント')}</summary>
        <p>{t('12手目に盤上の駒は16枚。白が先に変えるには、白黒ちょうど8枚ずつにする必要があります。白が必ず1枚以上返すことを利用しよう。')}</p>
        <p>{t('仮置きはポーンで試します。白の応手の集計には全ての駒種を含めています。対局は仮置き前の11手目から始まります。')}</p>
      </details>}
      {(index===12||index===14)&&<button className="path-answer" onClick={()=>showReplay(true)}>
        {t('答えと実戦の続きを盤で見る')} ›
      </button>}
      {index===13&&<details className="corner-solution">
        <summary>{t('六つ目の入り口の答えを見る')}</summary>
        <p>{t('白をe4へ。黒はe3から縦に、f3から斜めに白を挟めます。白もc6から斜めにd5の黒を挟めるようになり、双方ちょうど6か所。')}</p>
        <p>{t('応答15ならc4、c5、c6、e4、e6、e7の6か所。双方6か所を満たせるのはe4だけです。仮置きしたまま上のルールを切り替えてみよう。')}</p>
        <p>{t('準決勝の実戦では白がe4で変更し、50手目に白42対黒0で勝ちました。同じ一手で必ず勝てるとは限りません。')}</p>
      </details>}
      {cpu && status==='error'&&<p role="alert" className="hint">{t('AIを準備できませんでした')}</p>}
      <p className="hint">{t('5分＋毎手5秒。練習用です。成績に残らず、棋譜は送信しません。')}</p>
      {index>0&&<p className="hint">{descriptions[plan]} {mark.pass&&t('この局面はパスでも変更できます。')}</p>}
      {cpu&&<p className="hint">{t('初回に約{size}MBを読み込み、AIはこの端末で考えます。',{size:model===WEB_LARGE?'6.1':'2.8'})}</p>}
    </fieldset>
    {guide}
  </div>;
}
