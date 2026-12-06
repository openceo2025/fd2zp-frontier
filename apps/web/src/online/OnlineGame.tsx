import { useEffect, useState } from 'react';
import type { Color } from '@three-rules/engine';
import { opposite } from '@three-rules/engine';
import type { Profile } from '@three-rules/protocol';
import { PLACEMENT_GAMES, tierOf } from '@three-rules/protocol';
import { GameScreen } from '../game/GameScreen';
import { Opening } from '../game/Opening';
import type { GameServer, Match } from './useServer';

interface Props {
  server: GameServer;
  match: Match;
  /** 次の相手を探す */
  onNext: () => void;
  onExit: () => void;
  onRules: () => void;
}

/** 100ミリ秒ごとに進む時刻 */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

const OFFLINE = '接続が切れました。つなぎ直しています';

/** 対局の始まり。選ぶ段階では、仮に先手が白の席にいる */
export function OnlineOpening({ server, match }: { server: GameServer; match: Match }) {
  const { me, at, peer } = match;
  const players = match.players as Record<Color, Profile>;
  const now = useNow(true);
  return (
    <Opening
      near={players[me]}
      far={players[opposite(me)]}
      nearFirst={me === 'W'}
      shared={false}
      left={Math.max(0, match.choose! - Math.max(0, now - at))}
      notice={!server.ready ? OFFLINE : peer.away !== null ? '相手の接続が切れました' : null}
      onChoose={server.choose}
    />
  );
}

export function OnlineGame({ server, match, onNext, onExit, onRules }: Props) {
  const { me, state, running, peer, after } = match;
  const players = match.players as Record<Color, Profile>;
  const [asked, setAsked] = useState(false);

  const now = useNow(running);
  const clocks = { ...match.clocks };
  if (running) clocks[state.turn] -= Math.max(0, now - match.at);

  let notice = null;
  if (running && !server.ready) notice = OFFLINE;
  else if (running && peer.away !== null) {
    const left = Math.max(0, peer.away - (now - match.peerAt));
    notice = `相手の接続が切れました（あと${Math.ceil(left / 1000)}秒で勝ち）`;
  }

  const gone = !server.ready || peer.away !== null;
  const before = players[me];
  const moved = match.rated && after?.rating != null && before.rating !== null;
  const gain = moved ? after.rating! - before.rating! : 0;
  /** クラスが変わった知らせ */
  let promoted = null;
  if (moved && after.games >= PLACEMENT_GAMES) {
    const [was, now] = [tierOf(before.rating!), tierOf(after.rating!)];
    if (before.games < PLACEMENT_GAMES) promoted = `認定戦が終わりました。${now.label}です`;
    else if (was.label !== now.label) promoted = `${now.label}に${after.rating! > before.rating! ? '上がりました' : '下がりました'}`;
  }
  return (
    <GameScreen
      state={state}
      me={me}
      near={me}
      players={players}
      clocks={clocks}
      tc={match.tc}
      notice={notice}
      onTurn={server.turn}
      onResign={server.resign}
      onExit={state.result ? onExit : undefined}
      onRules={onRules}
    >
      {moved && after.games < PLACEMENT_GAMES && (
        <p className="gain">
          認定戦<b>
            {after.games}/{PLACEMENT_GAMES}
          </b>
        </p>
      )}
      {moved && after.games >= PLACEMENT_GAMES && (
        <p className="gain">
          レーティング<b>{after.rating}</b>
          <span>{gain < 0 ? `−${-gain}` : `+${gain}`}</span>
        </p>
      )}
      {promoted && <p className="promoted">{promoted}</p>}
      {!match.rated && <p className="muted">この対局では、レーティングは動きません</p>}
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
