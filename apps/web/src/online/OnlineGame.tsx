import { useEffect, useState } from 'react';
import type { Color } from '@three-rules/engine';
import type { Profile } from '@three-rules/protocol';
import { GameScreen } from '../game/GameScreen';
import type { GameServer, Match } from './useServer';

interface Props {
  server: GameServer;
  match: Match;
  /** 次の相手を探す */
  onNext: () => void;
  onExit: () => void;
  onRules: () => void;
}

export function OnlineGame({ server, match, onNext, onExit, onRules }: Props) {
  const { me, state, running, peer, after } = match;
  const players = match.players as Record<Color, Profile>;
  const [asked, setAsked] = useState(false);

  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [running]);
  const clocks = { ...match.clocks };
  if (running) clocks[state.turn] -= Math.max(0, now - match.at);

  let notice = null;
  if (running && !server.ready) notice = '接続が切れました。つなぎ直しています';
  else if (running && peer.away !== null) {
    const left = Math.max(0, peer.away - (now - match.peerAt));
    notice = `相手の接続が切れました（あと${Math.ceil(left / 1000)}秒で勝ち）`;
  }

  const gone = !server.ready || peer.away !== null;
  const gain = after ? after.rating - players[me].rating : 0;
  return (
    <GameScreen
      state={state}
      me={me}
      players={players}
      clocks={clocks}
      tc={match.tc}
      notice={notice}
      onTurn={server.turn}
      onResign={server.resign}
      onExit={state.result ? onExit : undefined}
      onRules={onRules}
    >
      {match.rated && after && (
        <p className="gain">
          レーティング<b>{after.rating}</b>
          <span>{gain < 0 ? `−${-gain}` : `+${gain}`}</span>
        </p>
      )}
      {after && after.rank !== players[me].rank && <p className="promoted">{after.rank}に上がりました</p>}
      {match.rated ? (
        <button className="btn gold" onClick={onNext}>
          次の相手を探す
        </button>
      ) : (
        <button
          className="btn gold"
          disabled={gone || asked}
          onClick={() => {
            setAsked(true);
            server.again();
          }}
        >
          {gone ? '相手は帰りました' : asked ? '相手の返事を待っています' : peer.again ? 'もう一度（相手が待っています）' : 'もう一度'}
        </button>
      )}
    </GameScreen>
  );
}
