import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeOption, Color, GameState, Kind, Mode, Move, PromotionKind, Square } from '@three-rules/engine';
import {
  PROMOTION_KINDS,
  allowedKinds,
  canPass,
  changeDeadline,
  changeOption,
  chessMoves,
  countOnBoard,
  earlyCount,
  findKing,
  hasChange,
  inCheck,
  checkReply,
  mustChange,
  nextMode,
  opensIn,
  opposite,
  phasePly,
  placementTargets,
  playTurn,
  previewMove,
  squareName,
  OFFICIAL_ID, trialSettings,
  tryQuietChange,
} from '@three-rules/engine';
import type { Profile, TimeControl } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { ChangeIcon } from '../components/ChangeIcon';
import { Disc } from '../components/Disc';
import { ModeIcon } from '../components/ModeIcon';
import { nameOf, t } from '../i18n';
import { COLOR_LABEL, KIND_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { playFor, playStart, setSound, soundOn } from '../sound';
import { useWakeLock } from '../wakeLock';
import { Board, type BoardMarks } from './Board';
import { ModeTrail, PieceTray, RuleChange } from './Controls';
import { Clock, PlayerBar, changeState } from './PlayerBar';
import { FLIP_MS } from './TileFlip';

const PASS: Move = { type: 'pass' };
/** 置けないとき、相手の手を見せてから自動でパスするまでの間 */
const AUTO_PASS_MS = 1000;

interface Props {
  state: GameState;
  /** この端末で操作する色。null なら両方（1台で2人対戦） */
  me: Color | null;
  /** 画面の手前に座る色 */
  near: Color;
  players: Record<Color, Profile>;
  clocks: Record<Color, number>;
  tc: TimeControl;
  /** 接続状態などの知らせ */
  notice?: string | null;
  /** 一手と、その直後のルールチェンジ（任意） */
  onTurn: (move: Move, change?: Mode, alternate?: boolean) => void;
  onResign: (color: Color) => void;
  /** トップに戻る。対局の途中で抜けられないときは渡さない */
  onExit?: () => void;
  onRules: () => void;
  /** 結果に添えるもの */
  children: ReactNode;
  /** 観戦。盤に触れず、投了もできない */
  watch?: boolean;
  practice?: boolean;
  /** メニューに足す項目 */
  menu?: ReactNode;
  /** 盤の下に出す知らせ（相手からの引き分けの申し込みなど） */
  dock?: ReactNode;
  /** 色ごとの、送られてきた決まった言葉 */
  said?: Partial<Record<Color, string>>;
}

export function GameScreen(props: Props) {
  const { state, me, near, players, clocks, tc, notice, onTurn, onResign, onExit, onRules, children, watch, practice, menu, dock, said } =
    props;
  const [selected, setSelected] = useState<Square | null>(null);
  const [kindPref, setKindPref] = useState<Kind>('P');
  const [promoting, setPromoting] = useState<{ from: Square; to: Square } | null>(null);
  const [reservation, setReservation] = useState<Mode | null>(null);
  const [crown, setCrown] = useState<{
    move: Move; kings: string; board: GameState['board']; squares: number[];
    choices: string[]; alternate: boolean; opponentMoves: boolean;
    swaps: { at: string; from: Kind; to: Kind; color: Color }[];
  } | null>(null);
  const [ask, setAsk] = useState<'change' | 'end' | null>(null);
  const [passed, setPassed] = useState<{ color: Color; ply: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'menu' | 'log' | 'resign' | null>(null);
  const [resultOpen, setResultOpen] = useState(true);
  const [sound, setSoundState] = useState(soundOn);
  /** 最後にルールが変わった手数。盤が裏返っている間は自動パスを待つ */
  const [turnedAt, setTurnedAt] = useState(0);

  // 盤面が進んだら（自分の手でも相手の手でも）、描画する前に選択を消す。古い選択を新しい盤に当てると壊れる
  const [shown, setShown] = useState(state);
  if (shown !== state) {
    const last = state.log.at(-1);
    setShown(state);
    setSelected(null);
    setPromoting(null);
    setAsk(null);
    setCrown(null);
    setKindPref('P');
    // 相手の手番のあいだに押した予約は、自分の手番まで残す
    if (state.mode !== shown.mode || state.result || me === null || last?.color === me) setReservation(null);
    if (state.mode !== shown.mode) setTurnedAt(state.log.length);
    if (last?.move.type === 'pass' && !last.change && state.log.length > shown.log.length) {
      setPassed({ color: last.color, ply: last.ply });
    }
    if (state.result) {
      setSheet(null);
      setResultOpen(true);
    }
  }

  const mover = state.turn;
  const myTurn = !watch && state.stage === 'move' && (me === null || me === mover);
  const far = opposite(near);
  const isChess = state.mode === 'chess';
  useWakeLock(!state.result);

  const kinds = useMemo(() => (myTurn ? allowedKinds(state) : []), [state, myTurn]);
  const kind = kinds.includes(kindPref) ? kindPref : kinds.includes('P') ? 'P' : (kinds[0] ?? null);
  const cMoves = useMemo(() => (myTurn ? chessMoves(state) : []), [state, myTurn]);
  const points = useMemo(() => (myTurn ? placementTargets(state) : []), [state, myTurn]);
  const forcedPass = useMemo(() => myTurn && state.mode === 'reversi' && canPass(state), [state, myTurn]);
  /** いま指せる手。囲碁とリバーシでは、選んでいる駒を置く手 */
  const moves: Move[] = useMemo(
    () =>
      isChess
        ? cMoves.map((m) => ({ type: 'move', from: m.from, to: m.to, promotion: m.promotion }))
        : points.map((at) => ({ type: 'place', at, kind: kind! })),
    [isChess, cMoves, points, kind],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!passed) return;
    const t = setTimeout(() => setPassed(null), 1500);
    return () => clearTimeout(t);
  }, [passed]);

  const heard = useRef(state);
  useEffect(() => {
    if (me !== null && !state.log.length) playStart();
  }, []);
  useEffect(() => {
    if (heard.current === state) return;
    heard.current = state;
    playFor(state);
  }, [state]);

  // ------------------------------------------------ ルールチェンジ
  /** ボタンを使う色。1台で2人のときは手番の人、オンラインでは相手の手番中でも自分（先に予約できる） */
  const viewer = me ?? mover;
  const canReserve = !watch && hasChange(state, viewer);
  /** 変える期限の手まで、あと何手か */
  const deadline = changeDeadline(state);
  const trial = trialSettings(state.edition);
  const from = state.modes.length === 2 && trial?.evenFrom;
  const evenIn = from ? Math.max(1, from - phasePly(state)) : 0;
  /** 変える期限の手番。予約しなくても、変えられる手ならルールが変わる */
  const due = myTurn && mustChange(state);

  /** この手のあとで、次のルールに変えられるか。この手で終局するなら null */
  function changeAfter(move: Move): ChangeOption | null {
    const after = previewMove(state, move);
    return after && !after.result ? changeOption(after, mover) : null;
  }
  /** 次のルールに変えられる手があるか。囲碁とリバーシでは、置く駒を k として調べる */
  function works(k?: Kind): boolean {
    const list = forcedPass ? [PASS] : moves.map((m) => (m.type === 'place' && k ? { ...m, kind: k } : m));
    return list.some((m) => changeAfter(m)?.available) || (state.mode === 'go' && !!changeAfter(PASS)?.available);
  }
  const option: ChangeOption | null = useMemo(() => {
    const o = canReserve ? changeOption(state, viewer) : null;
    // 相手の手番のあいだは、相手が指すまで分からない
    if (!o || (opensIn(state) > 1 && !earlyCount(state) && evenIn !== 1)) return o;
    if (!myTurn || works(kinds.at(-1)) || kinds.some((k) => k !== kinds.at(-1) && works(k)))
      return { mode: o.mode, available: true };
    return { mode: o.mode, available: false, reason: (evenIn===1 ? null : o.reason) ?? '次の一手では、どう指しても変えられません' };
  }, [state, myTurn, canReserve, evenIn]);
  /** 印を付ける手。予約したときと期限の手番では、ルールが変わる手だけ。期限の手番で変わる手がなければ、全部の手 */
  const fit = useMemo(() => {
    if (reservation) return moves.filter((m) => changeAfter(m)?.available !== false);
    const changing = due ? moves.filter((m) => changeAfter(m)?.available) : [];
    return changing.length ? changing : moves;
  }, [moves, reservation, due]);
  /** 期限の手番で、選んでいる駒のまま変えられる手がある */
  const forced = due && (forcedPass ? option!.available : fit.some((m) => changeAfter(m)?.available));

  function reserve(o: ChangeOption) {
    if (!o.available) return setToast(t(o.reason!));
    if (myTurn && !works()) {
      const possible = kinds.find((k) => works(k));
      if (possible) setKindPref(possible);
    }
    setReservation(o.mode);
  }
  // 相手の番のあいだにした予約は、自分の番になったときに確かめる
  useLayoutEffect(() => {
    if (!myTurn || !reservation || !option) return;
    if (!option.available) setReservation(null);
    reserve(option);
  }, [state]);

  // ------------------------------------------------ 着手
  function commitChange(move: Move, to: Mode, alternate = false) {
    if (!state.edition || to !== 'chess') return onTurn(move, to);
    const after = previewMove(state, move)!;
    const usual = playTurn(state, move, to);
    const other = practice && trial?.quietKing ? tryQuietChange(after) : null;
    const into = alternate && other ? other : usual;
    const choices = other ? [usual, other].map(s=>s.log.at(-1)!.change!.crown!.kings) : [];
    const pair = into.log.at(-1)!.change!.crown!;
    const swaps = [
      ...pair.crowned.map((s) => ({ at: squareName(s), from: after.board[s]!.kind, to: 'K' as const, color: after.board[s]!.color })),
      ...pair.retired.map((s) => ({ at: squareName(s), from: 'K' as const, to: 'P' as const, color: after.board[s]!.color })),
    ];
    setAsk(null);
    setCrown({
      move, alternate,
      choices: choices.map(pair=>squareName(pair[mover])),
      opponentMoves: choices.length===2 && choices[0]![opposite(mover)]!==choices[1]![opposite(mover)],
      board: into.board,
      squares: [pair.kings.W,pair.kings.B],
      kings: t('白王 {white}　黒王 {black}', { white: squareName(pair.kings.W), black: squareName(pair.kings.B) }),
      swaps,
    });
  }

  function play(move: Move) {
    const to = reservation || due ? changeAfter(move) : null;
    if (to?.available) return commitChange(move, to.mode);
    // 予約したルールに変えられない手は、指さずに理由を見せる
    if (to && reservation) {
      if (evenIn===1 && opensIn(state)>1) {
        const after=previewMove(state,move)!;
        const mine=countOnBoard(after.board,mover), theirs=countOnBoard(after.board,opposite(mover));
        if (mine>theirs && !(state.mode==='reversi' && trial?.singleFrom && after.log.at(-1)?.flipped.length===1))
          return setToast(t('この手だと自分が{mine}個、相手が{theirs}個。今は切り返せません。',{mine,theirs}));
      }
      return setToast(t(to.reason!));
    }
    onTurn(move);
  }

  function pass() {
    const after = previewMove(state, PASS);
    if (!after) return;
    if (state.mode === 'go') return after.result ? setAsk('end') : play(PASS);
    const wish = reservation || due ? changeAfter(PASS) : null;
    // リバーシのパスの直後だけは、ルールを変えるかどうかを聞く
    if (after.stage === 'change' && !wish?.available) return setAsk('change');
    if (wish?.available) return commitChange(PASS, wish.mode);
    onTurn(PASS);
  }

  const autoPass = useRef(pass);
  autoPass.current = pass;
  useEffect(() => {
    if (!forcedPass) return;
    const wait = AUTO_PASS_MS + (turnedAt > 0 && turnedAt === state.log.length ? FLIP_MS : 0);
    const t = setTimeout(() => autoPass.current(), wait);
    return () => clearTimeout(t);
  }, [forcedPass, state, turnedAt]);

  const marks: BoardMarks = useMemo(() => {
    const king = isChess && !state.result && inCheck(state) ? findKing(state.board, mover) : -1;
    // ルールを変えられない手もあるときは、チェスなら動かす駒に、囲碁でも置けるマスに印を付ける
    const limited = fit.length < moves.length;
    const targets = fit.flatMap((m) => {
      if (m.type !== 'move') return m.type === 'place' ? m.at : [];
      return m.from === selected ? m.to : selected === null && limited ? m.from : [];
    });
    return {
      selected,
      targets: new Set(targets),
      showTargets: state.mode !== 'go' || limited,
      last: state.log.at(-1)?.squares ?? [],
      check: king >= 0 ? king : null,
    };
  }, [state, selected, moves, fit]);

  function onTap(s: Square) {
    if (!myTurn) return;
    const move = moves.find((m) => (m.type === 'place' ? m.at === s : m.type === 'move' && m.from === selected && m.to === s));
    if (!move) return setSelected(isChess && state.board[s]?.color === mover && s !== selected ? s : null);
    if (move.type === 'move' && move.promotion) return setPromoting({ from: move.from, to: s });
    play(move);
  }

  function promote(promotion: PromotionKind) {
    if (promoting) play({ type: 'move', ...promoting, promotion });
    setPromoting(null);
  }

  const bar = (color: Color) => (
    <PlayerBar
      color={color}
      profile={players[color]}
      clock={{ left: clocks[color], byo: tc.byo }}
      active={state.stage !== 'over' && mover === color}
      change={changeState(state, color)}
      stones={state.mode === 'reversi' ? countOnBoard(state.board, color) : null}
      said={said?.[color] ?? null}
    />
  );
  const winner = state.result?.winner;

  return (
    <div className="game">
      <div className="area-far">{bar(far)}</div>

      {/* 押す機会が少なく重い決定なので、指が届きにくい盤の上に置く */}
      <div className="area-actions lines">
        <div>
          <ModeTrail state={state} />
          <strong className="ply-now">
            {state.edition && state.edition !== OFFICIAL_ID && <small className="trial-tag" title={trial?.checkReply ? t('チェックの切り返しルールチェンジ') : undefined}>{state.edition.startsWith('frontier-b')
              ? 'β'+state.edition.split('-b')[1] : trial?.quietKing ? t('二択') : trial?.checkReply ? t('切り返し')
              : trial?.reversiPoints===6 ? t('6か所') : trial?.earlyFlip && trial.secondFrom===23 ? t('応23') : trial?.earlyFlip ? t('応15') : state.edition.split('-').at(-1)?.toUpperCase()}</small>}
            {state.log.length + (state.result ? 0 : 1)}
            <small>{t('手目')}</small>
          </strong>
          {!watch && !state.result && state.mode === 'go' && (
            <button className="pass" disabled={!myTurn} onClick={pass}>
              {t('パス')}
            </button>
          )}
          {!watch && !state.result && (
            <button className="pass" onClick={() => setSheet('resign')}>
              {t('投了')}
            </button>
          )}
          <button className="menu-btn" onClick={() => setSheet('menu')} aria-label={t('メニュー')}>
            <i />
          </button>
        </div>
        {state.result ? (
          <button className="rc-off open" onClick={() => setResultOpen(true)}>
            {t('結果を見る')}
          </button>
        ) : canReserve ? (
          <RuleChange
            option={option!}
            reserved={reservation !== null}
            due={due}
            forced={forced}
            some={fit.length < moves.length}
            deadline={deadline}
            opens={opensIn(state)}
            early={earlyCount(state)}
            evenIn={evenIn}
            single={!!trial?.quietKing && state.mode==='reversi'}
            counterCheck={checkReply(state)}
            answer={!!trial && trial.earlyResponse===1 && state.modes.length===2 &&
              phasePly(state)+1<trial.secondFrom && opensIn(state)===0 && myTurn && !!option?.available}
            onToggle={() => (reservation ? setReservation(null) : reserve(option!))}
          />
        ) : (
          <div className="rc-off">
            <span className="rc-head">
              {nextMode(state) && <ChangeIcon />}
              {nextMode(state) ? t('ルールチェンジ') : t('最後のルール')}
            </span>
            <small>
              {!nextMode(state)
                ? t('{mode}で決着', { mode: MODE_LABEL[state.mode] })
                : deadline === null
                  ? state.modes.length===1 ? t('2人とも使えます')
                    : t('変更権は{color}だけ', {color:COLOR_LABEL[hasChange(state,'B')?'B':'W']})
                  : t(watch ? 'あと{n}手までに変える' : '相手があと{n}手までに変える', { n: deadline })}
            </small>
          </div>
        )}
      </div>

      <div className="area-board">
        <Board board={state.board} mode={state.mode} marks={marks} flip={near === 'B'} onTap={onTap} />
        {me !== null && !state.log.length && !state.result && (
          <div className="reveal intro" role="status">
            <small>{me === state.first ? t('あなたが先手') : t('あなたは後手')}</small>
            <strong>{MODE_LABEL[state.mode]}</strong>
          </div>
        )}
        {passed && (
          <div key={passed.ply} className={`pass-flash pass-${passed.color}`} role="status">
            {t('パス')}
          </div>
        )}
        {promoting && (
          <div className="veil" onClick={() => setPromoting(null)}>
            <div className="panel picker">
              {PROMOTION_KINDS.map((k) => (
                <button key={k} onClick={() => promote(k)} aria-label={KIND_LABEL[k]}>
                  <Disc color={mover} kind={k} />
                </button>
              ))}
            </div>
          </div>
        )}
        {toast && <div className="toast">{toast}</div>}
        {notice && <div className="toast notice">{notice}</div>}
      </div>

      <div className="area-tray">
        {!isChess && !state.result && !watch ? (
          <PieceTray state={state} color={me ?? mover} allowed={kinds} selected={kind} onSelect={setKindPref} />
        ) : (
          <button className="recent" onClick={() => setSheet('log')} aria-label={t('棋譜を開く')}>
            {state.log.length === 0 && <span className="muted">{t('{color}から始めます', { color: COLOR_LABEL[mover] })}</span>}
            {state.log.slice(-4).map((e) => (
              <span key={e.ply}>
                <i className={`dot dot-${e.color}`} />
                {t(e.text)}
              </span>
            ))}
          </button>
        )}
      </div>

      {crown && (
        <div className="backdrop top">
          <div className="panel sheet trial-confirm" role="dialog" aria-modal="true" aria-label={t('チェスに変える')}>
            <h2>{t('チェスに変える')}</h2>
            {crown.choices.length>0 && <div className="royal-tabs" role="group" aria-label={t('自分の王を選ぶ')}>
              {crown.choices.map((at,i)=><button type="button" key={at} aria-pressed={crown.alternate===!!i}
                onClick={()=>commitChange(crown.move,'chess',!!i)}>
                {i===0 ? t('通常の王 {at}',{at}) : t('次の王 {at}',{at})}
              </button>)}
            </div>}
            <div className="trial-king-board" inert>
              <Board board={crown.board} mode="chess" flip={near === 'B'} onTap={() => {}}
                marks={{ selected: null, targets: new Set(), showTargets: false, last: crown.squares, check: null }} />
            </div>
            <p aria-live="polite">{crown.kings}</p>
            {crown.opponentMoves && <small>{t('王を替えると、相手の王の位置も変わります。')}</small>}
            {crown.swaps.length ? <div className="trial-heirs">
              {crown.swaps.map((v) => (
                <span key={v.at}><i aria-label={COLOR_LABEL[v.color]} className={`dot dot-${v.color}`} />{v.at} {v.from} → {v.to}</span>
              ))}
            </div> : <p className="muted">{t('今のキングが残ります')}</p>}
            <Clock left={clocks[state.turn]} byo={tc.byo} />
            <div className="btn-row">
              <button className="btn" onClick={() => { setCrown(null); if (crown.move.type === 'pass') setAsk('change'); }}>
                {t('戻る')}
              </button>
              <button className="btn gold" onClick={() => { setCrown(null); onTurn(crown.move, 'chess', crown.alternate || undefined); }}>
                {t('確定する')}
              </button>
            </div>
          </div>
        </div>
      )}
      {ask && (
        <div className="dock">
          <div className="panel" role="dialog" aria-label={t('パス')}>
            {/* 相手側の名前の段に重なるので、手番の時計はここに出す */}
            <p className="active">
              {ask === 'change' ? t('パスです。ルールを変えますか？') : t('続けてパスすると終局します')}
              <Clock left={clocks[state.turn]} byo={tc.byo} />
            </p>
            <div className="btn-row">
              {ask === 'change' ? (
                <>
                  <button className="gem" onClick={() => commitChange(PASS, option!.mode)}>
                    <ModeIcon mode={option!.mode} />
                    {MODE_LABEL[option!.mode]}
                  </button>
                  <button className="btn" onClick={() => onTurn(PASS)}>
                    {t('変えない')}
                  </button>
                </>
              ) : (
                <>
                  <button className="btn" onClick={() => setAsk(null)}>
                    {t('戻る')}
                  </button>
                  <button className="btn gold" onClick={() => onTurn(PASS)}>
                    {t('終局する')}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {dock && !ask && <div className="dock">{dock}</div>}

      <div className="area-near">{bar(near)}</div>

      {state.result && resultOpen && (
        <div className="backdrop late">
          <div className="panel sheet result">
            {winner && <img className="face" src={avatarSrc(players[winner].face)} alt="" />}
            <h2>
              {!winner
                ? t('引き分け')
                : me === null
                  ? t('{name}の勝ち', { name: nameOf(players[winner].name) })
                  : winner === me
                    ? t('勝ち')
                    : t('負け')}
            </h2>
            <p>
              {MODE_LABEL[state.result.mode]}・{REASON_LABEL[state.result.reason]}
            </p>
            {state.result.score && (
              <div className="score">
                <Disc color="B" kind="P" />
                <b>{state.result.score.B}</b>
                <i>−</i>
                <b>{state.result.score.W}</b>
                <Disc color="W" kind="P" />
              </div>
            )}
            {children}
            <div className="btn-row">
              <button className="btn" onClick={() => setResultOpen(false)}>
                {t('盤面を見る')}
              </button>
              <button className="btn" onClick={onExit}>
                {practice ? t('研究に戻る') : t('トップへ')}
              </button>
            </div>
          </div>
        </div>
      )}

      {sheet && (
        <div className="backdrop" onClick={() => setSheet(null)}>
          <div className="panel sheet" onClick={(e) => e.stopPropagation()}>
            {sheet === 'menu' && (
              <>
                <h2>{t('メニュー')}</h2>
                {menu}
                <button className="item" onClick={onRules}>
                  {t('遊び方')}
                </button>
                <button className="item" onClick={() => setSheet('log')}>
                  {t('棋譜')}
                </button>
                <button
                  className="item"
                  role="switch"
                  aria-checked={sound}
                  onClick={() => {
                    setSound(!sound);
                    setSoundState(!sound);
                  }}
                >
                  {t('効果音')}
                  <b>{sound ? t('オン') : t('オフ')}</b>
                </button>
                {onExit && (
                  <button className="item" onClick={onExit}>
                    {practice ? t('研究に戻る') : watch ? t('観戦をやめる') : t('トップに戻る')}
                  </button>
                )}
              </>
            )}
            {sheet === 'resign' && (
              <>
                <h2>{me === null ? t('{name}が投了しますか？', { name: nameOf(players[mover].name) }) : t('投了しますか？')}</h2>
                <div className="btn-row">
                  <button className="btn" onClick={() => setSheet(null)}>
                    {t('続ける')}
                  </button>
                  <button className="btn red" onClick={() => onResign(me ?? mover)}>
                    {t('投了する')}
                  </button>
                </div>
              </>
            )}
            {sheet === 'log' && (
              <>
                <h2>{t('棋譜')}</h2>
                <ol className="log">
                  {state.log.length === 0 && <li className="muted">{t('まだ手がありません')}</li>}
                  {state.log.map((e) => (
                    <li key={e.ply}>
                      <span className="ply">{e.ply}</span>
                      <i className={`dot dot-${e.color}`} />
                      <span>{t(e.text)}</span>
                      {e.flipped.length > 0 && <small>{t('反転{n}', { n: e.flipped.length })}</small>}
                      {e.captured.length > 0 && <small>{t('取{n}', { n: e.captured.length })}</small>}
                      {e.change && (
                        <em>
                          {t('{mode}へ', { mode: MODE_LABEL[e.change.to] })}
                          {e.change.removed.length > 0 ? t('（{n}個除去）', { n: e.change.removed.length }) : ''}
                          {e.change.crown && ' ' + t('白王 {white}　黒王 {black}', {
                            white: squareName(e.change.crown.kings.W), black: squareName(e.change.crown.kings.B),
                          })}
                        </em>
                      )}
                    </li>
                  ))}
                </ol>
                <button className="btn" onClick={() => setSheet(null)}>
                  {t('閉じる')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
