import { useState } from 'react';
import { MODES, opposite } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { HeroBoard } from '../components/HeroBoard';
import { ModeIcon } from '../components/ModeIcon';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import { useWakeLock } from '../wakeLock';
import type { GameServer, Match, Wish } from './useServer';

type Seek = Extract<Wish, { t: 'seek' }>;

/** 相手を探しているあいだと、合言葉の相手が来るまでの画面 */
export function WaitingScreen({ server, onCpu }: { server: GameServer; onCpu: (w: Seek) => void }) {
  const { match, wish, ready } = server;
  useWakeLock(true);
  return (
    <div className="page lobby">
      <HeroBoard />
      <section className="panel">
        {match ? <Room match={match} /> : wish && ready ? <Seeking wish={wish} /> : <h1>サーバーにつないでいます</h1>}
      </section>
      {wish?.t === 'seek' && (
        <>
          <button className="btn" onClick={() => onCpu(wish)}>
            待たずにCPUと対局する
          </button>
          <button className="btn" onClick={() => server.enter({ ...wish, t: 'create' })}>
            待たずに友だちを招待する
          </button>
        </>
      )}
      <button className="btn" onClick={server.leave}>
        やめる
      </button>
    </div>
  );
}

function Seeking({ wish }: { wish: Wish }) {
  return (
    <>
      <h1>{wish.t === 'seek' ? '相手を探しています' : '対局に入っています'}</h1>
      <div className="seeking">
        {MODES.map((m) => (
          <ModeIcon key={m} mode={m} />
        ))}
      </div>
      {wish.t === 'seek' && (
        <p>
          {TIME_CONTROLS[wish.time]!.main} {TIME_CONTROLS[wish.time]!.sub}・先手なら{MODE_LABEL[wish.start]}
        </p>
      )}
    </>
  );
}

function Room({ match: { code, me, state, players } }: { match: Match }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}${location.pathname}#${code}`;
  const invite = () => {
    if (navigator.share) void navigator.share({ title: document.title, url }).catch(() => {});
    else void navigator.clipboard?.writeText(url).then(() => setCopied(true));
  };
  const rival = players[opposite(me)];
  return (
    <>
      <h1>{rival ? `${rival.name}がもどるのを待っています` : '友だちを待っています'}</h1>
      <p>合言葉</p>
      <div className="code">{code}</div>
      <button className="btn gold" onClick={invite}>
        {copied ? 'リンクをコピーしました' : '招待リンクを送る'}
      </button>
      <p>
        {MODE_LABEL[state.mode]}から始めます。あなたは{me === state.first ? '先手' : '後手'}（{COLOR_LABEL[me]}）です
      </p>
    </>
  );
}
