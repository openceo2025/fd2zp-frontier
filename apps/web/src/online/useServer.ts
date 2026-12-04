// 対局サーバーとの接続。ゲームを開いているあいだつなぎ続け、切れたら自動でつなぎ直す。
// 自分の手は返事を待たずに盤へ反映し、サーバーの判定とずれたら合わせ直す。

import { useEffect, useRef, useState } from 'react';
import type { Color, GameState, Mode, Move } from '@three-rules/engine';
import { loseOnTime, newGame, playTurn, resign } from '@three-rules/engine';
import type { Account, ClientMessage, Clocks, Peer, ServerMessage, Snapshot } from '@three-rules/protocol';
import { PROTOCOL_VERSION, clockAfterTurn } from '@three-rules/protocol';
import { DEFAULT_PROFILES } from '../profile';

/** 対局サーバーにつなげる環境か（アーティファクト版では外部通信ができない） */
export const ONLINE = import.meta.env.VITE_ONLINE !== 'off';

/** 対局に入りたいという希望。つながりしだい送り、つなぎ直したら送り直す */
export type Wish = Extract<ClientMessage, { t: 'seek' | 'create' | 'join' }>;

export interface Match extends Pick<Snapshot, 'code' | 'tc' | 'players' | 'rated' | 'running'> {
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
}

type Games = Omit<Extract<ServerMessage, { t: 'games' }>, 't'>;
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

/** 招待リンクの最後に付いた合言葉 */
function invitation(): Wish | null {
  const code = /^#([A-Z0-9]{5})$/i.exec(location.hash)?.[1];
  return ONLINE && code ? { t: 'join', code } : null;
}

const ending = (s: GameState, e: Snapshot['ended']): GameState =>
  !e || s.result ? s : e.reason === 'timeout' ? loseOnTime(s, e.loser) : resign(s, e.loser);

function fromSnapshot(me: Color, s: Snapshot, after: Account | null = null): Match {
  const at = performance.now();
  const { code, tc, players, rated, running, clocks, peer, turns } = s;
  const state = turns.reduce((x, t) => playTurn(x, t.move, t.change), newGame(s.start));
  return { code, tc, players, rated, running, me, state: ending(state, s.ended), turns: turns.length, clocks, at, peer, peerAt: at, after };
}

export function useServer(me: Account, onAccount: (me: Account) => void) {
  const [ready, setReady] = useState(false);
  const [wish, setWish] = useState(invitation);
  const [match, setMatch] = useState<Match | null>(null);
  const [games, setGames] = useState<Games | null>(null);
  const [waiting, setWaiting] = useState<number[]>([]);
  const [error, setError] = useState<ServerError | null>(null);

  // 接続の処理から、いつも最新の値を見る
  const latest = useRef({ me, onAccount, wish, busy: false });
  latest.current = { me, onAccount, wish, busy: !!wish || !!match?.running };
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
        latest.current.onAccount(m.me);
        if (m.game) {
          setWish(null);
          return setMatch(fromSnapshot(m.game.color, m.game.snap, m.me));
        }
        // 終わった対局は、見ているあいだ残しておく
        setMatch((x) => (x?.state.result ? { ...x, peer: { away: 0, again: false } } : null));
        if (latest.current.wish) send(latest.current.wish);
        return;
      case 'match':
        setWish(null);
        return setMatch(fromSnapshot(m.color, m.snap));
      case 'reject':
        return setMatch((x) => x && fromSnapshot(x.me, m.snap));
      case 'peer':
        return setMatch((x) => x && { ...x, peer: { away: m.away, again: m.again }, peerAt: at });
      case 'turn':
        return setMatch((x) => {
          if (!x) return x;
          if (m.n < x.turns) return { ...x, clocks: m.clocks, at }; // 自分が先に反映した手
          const state = playTurn(x.state, m.move, m.change);
          return { ...x, state, turns: m.n + 1, clocks: m.clocks, at, running: !state.result };
        });
      case 'end':
        latest.current.onAccount(m.me);
        return setMatch((x) => x && { ...x, state: ending(x.state, m.ended), clocks: m.clocks, at, running: false, after: m.me });
      case 'games':
        // 新しい順。続きを読んだときは後ろにつなぎ、読み直したときは入れ替える
        return setGames((g) => ({ ...m, list: [...(g?.list ?? []).filter((r) => r.at > (m.list[0]?.at ?? 0)), ...m.list] }));
      case 'waiting':
        return setWaiting(m.waiting);
      case 'error':
        if (m.code === 'bad') return console.warn(m.message);
        setWish(null);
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
          const { name, face } = latest.current.me;
          const named = name !== DEFAULT_PROFILES.me.name || face !== DEFAULT_PROFILES.me.face;
          send({ t: 'hello', v: PROTOCOL_VERSION, key, ...(named && { name, face }) });
        };
        ws.onmessage = (e) => {
          const m = JSON.parse(String(e.data)) as ServerMessage;
          clearTimeout(timer);
          delay = 300;
          heard = true;
          if (m.t === 'error' && (m.code === 'old' || m.code === 'replaced')) stopped = true;
          receive(m);
        };
        ws.onclose = () => ws === sock.current && retry();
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

  // 名前を打ち終わってから送る
  const { name, face } = me;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => send({ t: 'profile', name, face }), 600);
    return () => clearTimeout(t);
  }, [ready, name, face]);

  return {
    /** サーバーとつながっているか */
    ready,
    wish,
    match,
    games,
    /** 持ち時間ごとの、相手を待っている人の数 */
    waiting,
    error,
    closeError: () => setError(null),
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
    loadGames: (before?: number) => send({ t: 'games', ...(before && { before }) }),
  };
}
export type GameServer = ReturnType<typeof useServer>;
