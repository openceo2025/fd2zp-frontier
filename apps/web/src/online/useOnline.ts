// 対局サーバーとの接続。自分の手は返事を待たずに盤へ反映し、サーバーの判定とずれたら合わせ直す。

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Color, GameState, Mode, Move } from '@three-rules/engine';
import { loseOnTime, newGame, playTurn, resign } from '@three-rules/engine';
import { clockAfterTurn } from '@three-rules/protocol';
import type { ClientMessage, Clocks, ServerMessage, Snapshot, TimeControl } from '@three-rules/protocol';

export interface Match {
  code: string;
  me: Color;
  tc: TimeControl;
  state: GameState;
  /** サーバーが確定した手数 + 自分が先に反映した手数 */
  turns: number;
  clocks: Clocks;
  /** clocks を受け取った時刻 */
  at: number;
  running: boolean;
  opponentOnline: boolean;
}

const SESSION_KEY = 'three-rules.session';
interface Session {
  code: string;
  token: string;
}
function loadSession(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
  } catch {
    return null;
  }
}
function saveSession(s: Session | null) {
  try {
    if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // 保存できない環境では、再読み込み後に対局へ戻れないだけ
  }
}

function socketUrl(): string {
  const u = new URL('ws', location.href.replace(/[?#].*$/, ''));
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.href;
}

function fromSnapshot(me: Color, s: Snapshot): Match {
  let state = newGame(s.start);
  for (const t of s.turns) state = playTurn(state, t.move, t.change);
  if (s.ended) state = s.ended.reason === 'timeout' ? loseOnTime(state, s.ended.loser) : resign(state, s.ended.loser);
  return {
    code: s.code,
    me,
    tc: s.tc,
    state,
    turns: s.turns.length,
    clocks: s.clocks,
    at: performance.now(),
    running: s.running,
    opponentOnline: s.opponentOnline,
  };
}

export function useOnline() {
  const [match, setMatch] = useState<Match | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  const session = useRef<Session | null>(null);
  const retry = useRef<{ timer: number; delay: number }>({ timer: 0, delay: 300 });

  const receive = useCallback((m: ServerMessage) => {
    const at = performance.now();
    switch (m.t) {
      case 'joined':
        session.current = { code: m.snap.code, token: m.token };
        saveSession(session.current);
        setBusy(false);
        setError(null);
        return setMatch(fromSnapshot(m.color, m.snap));
      case 'reject':
        setError(m.message);
        return setMatch((x) => x && fromSnapshot(x.me, m.snap));
      case 'begin':
        return setMatch((x) => x && { ...x, running: true, clocks: m.clocks, at });
      case 'peer':
        return setMatch((x) => x && { ...x, opponentOnline: m.online });
      case 'turn':
        return setMatch((x) => {
          if (!x) return x;
          if (m.n < x.turns) return { ...x, clocks: m.clocks, at }; // 自分が先に反映した手
          const state = playTurn(x.state, m.move, m.change);
          return { ...x, state, turns: m.n + 1, clocks: m.clocks, at, running: state.stage !== 'over' };
        });
      case 'end':
        return setMatch((x) => {
          if (!x || x.state.stage === 'over') return x;
          const state = m.reason === 'timeout' ? loseOnTime(x.state, m.loser) : resign(x.state, m.loser);
          return { ...x, state, clocks: m.clocks, at, running: false };
        });
      case 'error':
        setBusy(false);
        setError(m.message);
        if (m.code === 'notFound' || m.code === 'replaced') {
          session.current = null;
          saveSession(null);
        }
    }
  }, []);

  const connect = useCallback(
    (first: ClientMessage) => {
      clearTimeout(retry.current.timer);
      ws.current?.close();
      const sock = new WebSocket(socketUrl());
      ws.current = sock;
      sock.onopen = () => {
        retry.current.delay = 300;
        setConnected(true);
        sock.send(JSON.stringify(first));
      };
      sock.onmessage = (e) => receive(JSON.parse(String(e.data)) as ServerMessage);
      sock.onclose = () => {
        if (ws.current !== sock) return;
        setConnected(false);
        const s = session.current;
        if (!s) {
          setBusy(false);
          return setError((x) => x ?? '対局サーバーにつながりません');
        }
        // 対局中に切れたら自動でつなぎ直す
        retry.current.timer = window.setTimeout(() => connect({ t: 'resume', ...s }), retry.current.delay);
        retry.current.delay = Math.min(3_000, retry.current.delay * 2);
      };
    },
    [receive],
  );

  useEffect(() => {
    const s = loadSession();
    if (s) {
      session.current = s;
      setBusy(true);
      connect({ t: 'resume', ...s });
    }
    return () => {
      clearTimeout(retry.current.timer);
      const sock = ws.current;
      ws.current = null;
      sock?.close();
    };
  }, [connect]);

  const send = (m: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  };
  const begin = (m: ClientMessage) => {
    session.current = null;
    setError(null);
    setBusy(true);
    connect(m);
  };

  return {
    match,
    error,
    connected,
    busy,
    create: (start: Mode, tc: TimeControl) => begin({ t: 'create', start, tc }),
    join: (code: string) => begin({ t: 'join', code }),
    turn: (move: Move, change?: Mode) => {
      if (!match || !connected || !match.running) return;
      const at = performance.now();
      const state = playTurn(match.state, move, change);
      const left = match.clocks[match.me] - (at - match.at);
      setMatch({
        ...match,
        state,
        turns: match.turns + 1,
        clocks: { ...match.clocks, [match.me]: clockAfterTurn(match.tc, left) },
        at,
        running: state.stage !== 'over',
      });
      send(change === undefined ? { t: 'turn', n: match.turns, move } : { t: 'turn', n: match.turns, move, change });
    },
    resign: () => send({ t: 'resign' }),
    leave: () => {
      if (match?.running) send({ t: 'resign' });
      session.current = null;
      saveSession(null);
    },
  };
}

/** 表示用の残り時間。手番側だけ減らす */
export function useOnlineClocks(match: Match | null): Clocks {
  const [now, setNow] = useState(() => performance.now());
  const ticking = !!match?.running;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [ticking]);
  if (!match) return { W: 0, B: 0 };
  const clocks = { ...match.clocks };
  if (ticking) clocks[match.state.turn] -= Math.max(0, now - match.at);
  return clocks;
}

