// 対局サーバーとの接続。ゲームを開いているあいだつなぎ続け、切れたら自動でつなぎ直す。
// 自分の手は返事を待たずに盤へ反映し、サーバーの判定とずれたら合わせ直す。

import { useEffect, useRef, useState } from 'react';
import type { Color, GameState, Mode, Move } from '@three-rules/engine';
import { agreeDraw, loseOnTime, newGame, playTurn, resign } from '@three-rules/engine';
import type {
  Account,
  AdminData,
  AdminOp,
  BetaReply,
  AiStudy,
  ClientMessage,
  Clocks,
  ContactKind,
  LiveGame,
  Peer,
  RankRow,
  ReportReason,
  ServerMessage,
  Snapshot,
} from '@three-rules/protocol';
import { PROTOCOL_VERSION, clockAfterTurn } from '@three-rules/protocol';
import { DEFAULT_PROFILES } from '../profile';

/** 対局サーバーにつなげる環境か（VITE_ONLINE=off で作ると、端末の中だけで遊ぶ版になる） */
export const ONLINE = import.meta.env.VITE_ONLINE !== 'off';

/** 対局に入りたいという希望。つながりしだい送り、つなぎ直したら送り直す */
export type Wish = Extract<ClientMessage, { t: 'seek' | 'create' | 'join' }>;

export interface Match extends Pick<Snapshot, 'code' | 'tc' | 'players' | 'rated' | 'running' | 'choose'> {
  me: Color;
  state: GameState;
  /** サーバーが確定した手数 + 自分が先に反映した手数 */
  turns: number;
  clocks: Clocks;
  /** clocks を受け取った時刻 */
  at: number;
  peer: Peer;
  /** peer を受け取った時刻 */
  peerAt: number;
  /** 終局後の自分 */
  after: Account | null;
  studyAt?: number;
}

type Games = Omit<Extract<ServerMessage, { t: 'games' }>, 't'>;
type Ranking = { list: RankRow[]; me: number | null; season: number };
/** 送られてきた決まった言葉。at で出し分ける */
export interface Said {
  color: Color;
  phrase: number;
  at: number;
}
type ServerError = Omit<Extract<ServerMessage, { t: 'error' }>, 't'>;

const KEY = 'three-rules.key';

/** アカウントの鍵。保存領域が消されていても、サーバーがCookieの控えから返してくれる */
async function loadKey(): Promise<string> {
  let saved = '';
  try {
    saved = localStorage.getItem(KEY) ?? '';
  } catch {
    // 保存できない環境では、Cookieの控えだけを使う
  }
  const r = await fetch('key', { method: 'POST', body: saved });
  if (!r.ok) throw new Error(`key: ${r.status}`);
  const key = await r.text();
  try {
    localStorage.setItem(KEY, key);
  } catch {
    // 同上
  }
  return key;
}

/** この端末を新しいゲストにして開き直す（ログアウト、アカウントを消したとき） */
async function newKey(): Promise<void> {
  const r = await fetch('key', { method: 'POST', body: 'new' });
  if (!r.ok) return;
  try {
    localStorage.setItem(KEY, await r.text());
  } catch {
    // Cookieの控えだけで足りる
  }
  location.reload();
}

/** 招待リンクの最後に付いた合言葉 */
export const betaLink = new URLSearchParams(location.search).get('beta') === '1';
export const inviteCode = /^#([A-Z0-9]{5})$/i.exec(location.hash)?.[1]?.toUpperCase() ?? '';
function invitation(): Wish | null {
  // 試験版は招待された人にも記録の説明を見せ、参加を自分で選んでもらう。
  const code = betaLink ? '' : inviteCode;
  return ONLINE && code ? { t: 'join', code } : null;
}

const ending = (s: GameState, e: Snapshot['ended']): GameState =>
  !e || s.result
    ? s
    : e.reason === 'agreement'
      ? agreeDraw(s)
      : e.reason === 'timeout'
        ? loseOnTime(s, e.loser)
        : resign(s, e.loser);

function fromSnapshot(me: Color, s: Snapshot, after: Account | null = null): Match {
  const at = performance.now();
  const { code, tc, players, rated, running, choose, clocks, peer, turns } = s;
  const state = turns.reduce((x, t) => playTurn(x, t.move, t.change), newGame(s.start, s.edition));
  return {
    code,
    tc,
    players,
    rated,
    running,
    choose,
    me,
    state: ending(state, s.ended),
    studyAt: s.studyAt,
    turns: turns.length,
    clocks,
    at,
    peer,
    peerAt: at,
    after,
  };
}

export function useServer(me: Account, onAccount: (me: Account) => void) {
  const [ready, setReady] = useState(false);
  const [wish, setWish] = useState(invitation);
  const [match, setMatch] = useState<Match | null>(null);
  const [games, setGames] = useState<Games | null>(null);
  const [waiting, setWaiting] = useState<number[]>([]);
  const [betaWaiting, setBetaWaiting] = useState<number[]>([]);
  const [betaSaved, setBetaSaved] = useState<Extract<ServerMessage, { t: 'betaSaved' }> | null>(null);
  const [aiSaved, setAiSaved] = useState<Extract<ServerMessage, { t: 'aiSaved' }> | null>(null);
  const [error, setError] = useState<ServerError | null>(null);
  /** ログインに使う Google のクライアントID。用意されていなければ null */
  const [googleId, setGoogleId] = useState<string | null>(null);
  /** アカウント名の申し込みへの、最後の返事 */
  const [named, setNamed] = useState<{ error: string | null } | null>(null);
  /** 観戦している対局 */
  const [watching, setWatching] = useState<Match | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  /** 途中で抜けた対局が続いたため、相手を探せない残り（受け取った時刻とともに） */
  const [penalty, setPenalty] = useState<{ left: number; at: number } | null>(null);
  /** お問い合わせ・通報への、最後の返事 */
  const [contacted, setContacted] = useState<{ error: string | null } | null>(null);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const [live, setLive] = useState<LiveGame[] | null>(null);
  const [admin, setAdmin] = useState<AdminData | null>(null);

  // 接続の処理から、いつも最新の値を見る
  const latest = useRef({ me, onAccount, wish, busy: false, watching: false, deleted: false });
  latest.current = {
    me,
    onAccount,
    wish,
    busy: !!wish || !!match?.running || (match?.choose ?? null) !== null || !!watching?.running,
    watching: !!watching,
    deleted: latest.current.deleted,
  };
  const sock = useRef<WebSocket | null>(null);
  const send = (m: ClientMessage) => {
    if (sock.current?.readyState === WebSocket.OPEN) sock.current.send(JSON.stringify(m));
  };

  function receive(m: ServerMessage) {
    const at = performance.now();
    switch (m.t) {
      case 'welcome':
        setReady(true);
        setWaiting(m.waiting);
        setBetaWaiting(m.betaWaiting ?? []);
        setGoogleId(m.google);
        latest.current.onAccount(m.me);
        if (m.game) {
          setWish(null);
          return setMatch(fromSnapshot(m.game.color, m.game.snap, m.me));
        }
        // 終わった対局は、見ているあいだ残しておく
        setMatch((x) => (x?.state.result ? { ...x, peer: { away: 0, again: false, draw: false, offered: false } } : null));
        if (latest.current.wish) send(latest.current.wish);
        return;
      case 'match':
        setWish(null);
        return setMatch(fromSnapshot(m.color, m.snap));
      case 'reject':
        return setMatch((x) => x && fromSnapshot(x.me, m.snap));
      case 'watch':
        return setWatching(fromSnapshot('W', m.snap));
      case 'said':
        return setSaid({ color: m.color, phrase: m.phrase, at });
      case 'penalty':
        setWish(null);
        return setPenalty({ left: m.left, at });
      case 'contacted':
        return setContacted({ error: m.error });
      case 'deleted':
        // サーバーが接続を閉じる。この端末は新しいゲストになる
        latest.current.deleted = true;
        return;
      case 'ranking':
        return setRanking({ list: m.list, me: m.me, season: m.season });
      case 'live':
        return setLive(m.list);
      case 'admin': {
        const { t: _, ...data } = m;
        return setAdmin(data);
      }
      case 'peer':
        return setMatch(
          (x) => x && { ...x, peer: { away: m.away, again: m.again, draw: m.draw, offered: m.offered,
            requested: m.requested, reverse: m.reverse, assign: m.assign }, peerAt: at },
        );
      case 'turn': {
        const advance = (x: Match | null) => {
          if (!x) return x;
          if (m.n < x.turns) return { ...x, clocks: m.clocks, at }; // 自分が先に反映した手
          const state = playTurn(x.state, m.move, m.change);
          return { ...x, state, turns: m.n + 1, clocks: m.clocks, at, running: !state.result };
        };
        if (latest.current.watching) return setWatching(advance);
        return setMatch(advance);
      }
      case 'end': {
        if (!m.me)
          return setWatching((x) => x && { ...x, state: ending(x.state, m.ended), clocks: m.clocks, at, running: false });
        latest.current.onAccount(m.me);
        return setMatch((x) => x && { ...x, state: ending(x.state, m.ended), clocks: m.clocks, at,
          running: false, after: m.me, ...(m.studyAt && { studyAt: m.studyAt }) });
      }
      case 'games':
        // 新しい順。続きを読んだときは後ろにつなぎ、読み直したときは入れ替える
        return setGames((g) => ({ ...m, list: [...(g?.list ?? []).filter((r) => r.at > (m.list[0]?.at ?? 0)), ...m.list] }));
      case 'account':
        return latest.current.onAccount(m.me);
      case 'named':
        return setNamed({ error: m.error });
      case 'switched':
        // サーバーが接続を閉じる。つなぎ直すと、前に登録したアカウントで入る
        return;
      case 'waiting':
        setBetaWaiting(m.betaWaiting ?? []);
        return setWaiting(m.waiting);
      case 'betaSaved':
        return setBetaSaved(m);
      case 'aiSaved':
        return setAiSaved(m);
      case 'error':
        if (m.code === 'bad') return console.warn(m.message);
        setWish(null);
        if (latest.current.watching && m.code === 'room') setWatching(null);
        return setError(m);
    }
  }

  useEffect(() => {
    if (!ONLINE) return;
    history.replaceState(null, '', location.pathname);
    let timer = 0;
    let delay = 300;
    let heard = true;
    let stopped = false;

    async function connect() {
      clearTimeout(timer);
      sock.current?.close();
      sock.current = null;
      setReady(false);
      const attempt = (timer = window.setTimeout(connect, 10_000));
      try {
        const key = await loadKey();
        if (stopped || attempt !== timer) return;
        const ws = new WebSocket(new URL('ws', location.href.replace(/^http/, 'ws')));
        sock.current = ws;
        ws.onopen = () => {
          const { face } = latest.current.me;
          send({ t: 'hello', v: PROTOCOL_VERSION, key, ...(face !== DEFAULT_PROFILES.me.face && { face }) });
        };
        ws.onmessage = (e) => {
          const m = JSON.parse(String(e.data)) as ServerMessage;
          clearTimeout(timer);
          delay = 300;
          heard = true;
          if (m.t === 'error' && (m.code === 'old' || m.code === 'replaced' || m.code === 'banned')) stopped = true;
          receive(m);
        };
        ws.onclose = () => {
          if (ws !== sock.current) return;
          // アカウントを消したら、新しいゲストの鍵をもらって開き直す
          if (latest.current.deleted) return void newKey();
          retry();
        };
      } catch {
        if (attempt === timer) retry();
      }
    }
    function retry() {
      if (stopped) return;
      setReady(false);
      clearTimeout(timer);
      timer = window.setTimeout(connect, delay);
      delay = Math.min(5_000, delay * 2);
    }
    /** 携帯では、知らないうちに接続が切れていることがある。返事がなければつなぎ直す */
    function probe() {
      const ws = sock.current;
      if (stopped || document.hidden) return;
      if (ws?.readyState !== WebSocket.OPEN) {
        if (ws?.readyState !== WebSocket.CONNECTING) void connect();
        return;
      }
      heard = false;
      send({ t: 'ping' });
      setTimeout(() => !heard && ws === sock.current && !stopped && void connect(), 3_000);
    }
    const reload = () => location.reload();

    void connect();
    const beat = setInterval(() => latest.current.busy && sock.current?.readyState === WebSocket.OPEN && probe(), 5_000);
    document.addEventListener('visibilitychange', probe);
    window.addEventListener('online', probe);
    // 開いたままの画面で、別の招待リンクを開いたとき
    window.addEventListener('hashchange', reload);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(beat);
      document.removeEventListener('visibilitychange', probe);
      window.removeEventListener('online', probe);
      window.removeEventListener('hashchange', reload);
      sock.current?.close();
      sock.current = null;
    };
  }, []);

  const { face } = me;
  useEffect(() => {
    if (ready) send({ t: 'profile', face });
  }, [ready, face]);

  return {
    /** サーバーとつながっているか */
    ready,
    wish,
    match,
    games,
    /** 持ち時間ごとの、相手を待っている人の数 */
    waiting,
    betaWaiting,
    betaSaved,
    aiSaved,
    shareAI: (id: number, study: AiStudy) => {
      setAiSaved(null);
      send({ t: 'shareAI', id, study });
    },
    betaReply: (at: number, reply: BetaReply) => {
      setBetaSaved(null);
      send({ t: 'betaReply', at, reply });
    },
    error,
    closeError: () => setError(null),
    googleId,
    named,
    /** Googleから受け取ったトークンでログインする */
    signIn: (credential: string) => send({ t: 'google', credential }),
    setName: (name: string) => send({ t: 'name', name }),
    /** ログアウトする。この端末は新しいゲストになる */
    signOut: newKey,
    /** アカウントを消す。消し終わると、新しいゲストとして開き直す */
    deleteAccount: () => send({ t: 'delete' }),
    enter: (w: Wish) => {
      setMatch(null);
      setWish(w);
      if (ready) send(w);
    },
    /** 待つのをやめる。終わった対局を閉じる */
    leave: () => {
      setMatch(null);
      setWish(null);
      send({ t: 'leave' });
    },
    /** 先手が最初のルールを選ぶ */
    choose: (start: Mode) => send({ t: 'choose', start }),
    turn: (move: Move, change?: Mode) => {
      if (!ready || !match?.running) return;
      const at = performance.now();
      const state = playTurn(match.state, move, change);
      const left = match.clocks[match.me] - (at - match.at);
      const clocks = { ...match.clocks, [match.me]: clockAfterTurn(match.tc, left) };
      setMatch({ ...match, state, turns: match.turns + 1, clocks, at, running: !state.result });
      send({ t: 'turn', n: match.turns, move, ...(change && { change }) });
    },
    resign: () => send({ t: 'resign' }),
    again: () => send({ t: 'again' }),
    betaAgain: (at: number, style: 'choose' | 'reverse' | 'assign' | 'cancel') => send({ t: 'betaAgain', at, style }),
    loadGames: (before?: number) => send({ t: 'games', ...(before && { before }) }),
    /** 引き分けを申し込む。相手が申し込んでいれば受ける */
    draw: () => send({ t: 'draw' }),
    noDraw: () => send({ t: 'nodraw' }),
    said,
    say: (phrase: number) => send({ t: 'say', phrase }),
    penalty,
    closePenalty: () => setPenalty(null),
    contacted,
    contact: (kind: ContactKind, body: string, reply: string) => {
      setContacted(null);
      send({ t: 'contact', kind, body, reply });
    },
    report: (reason: ReportReason) => {
      setContacted(null);
      send({ t: 'report', reason });
    },
    ranking,
    loadRanking: () => send({ t: 'ranking' }),
    live,
    loadLive: () => send({ t: 'live' }),
    watching,
    watch: (code: string) => send({ t: 'watch', code }),
    stopWatching: () => {
      setWatching(null);
      send({ t: 'leave' });
    },
    admin,
    adminDo: (op: AdminOp) => send({ t: 'admin', ...op }),
  };
}
export type GameServer = ReturnType<typeof useServer>;
