import { useState } from 'react';
import { MODES, opposite } from '@three-rules/engine';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { HeroBoard } from '../components/HeroBoard';
import { ModeIcon } from '../components/ModeIcon';
import { useWakeLock } from '../wakeLock';
import type { GameServer, Match, Wish } from './useServer';
import { nameOf, t } from '../i18n';

type Seek = Extract<Wish, { t: 'seek' }>;

/** 相手を探しているあいだと、合言葉の相手が来るまでの画面 */
export function WaitingScreen({ server, onCpu }: { server: GameServer; onCpu: (w: Seek) => void }) {
  const { match, wish, ready } = server;
  useWakeLock(true);
  return (
    <div className="page lobby">
      <HeroBoard />
      <section className="panel">
        {match ? <Room match={match} /> : wish && ready ? <Seeking wish={wish} /> : <h1>{t('サーバーにつないでいます')}</h1>}
      </section>
      {wish?.t === 'seek' && (
        <>
          <button className="btn" onClick={() => onCpu(wish)}>
            {t('待たずにCPUと対局する')}
          </button>
          <button className="btn" onClick={() => server.enter({ ...wish, t: 'create' })}>
            {t('待たずに友だちを招待する')}
          </button>
        </>
      )}
      <button className="btn" onClick={server.leave}>
        {t('やめる')}
      </button>
    </div>
  );
}

function Seeking({ wish }: { wish: Wish }) {
  return (
    <>
      <h1>{wish.t === 'seek' ? t('相手を探しています') : t('対局に入っています')}</h1>
      <div className="seeking">
        {MODES.map((m) => (
          <ModeIcon key={m} mode={m} />
        ))}
      </div>
      {wish.t === 'seek' && (
        <p>
          {TIME_CONTROLS[wish.time]!.main} {TIME_CONTROLS[wish.time]!.sub}
        </p>
      )}
    </>
  );
}

function Room({ match: { code, me, players, state } }: { match: Match }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}${location.pathname}${state.edition ? '?beta=1' : ''}#${code}`;
  const invite = () => {
    if (navigator.share) void navigator.share({ title: document.title, url }).catch(() => {});
    else void navigator.clipboard?.writeText(url).then(() => setCopied(true));
  };
  const rival = players[opposite(me)];
  return (
    <>
      <h1>{rival ? t('{name}がもどるのを待っています', { name: nameOf(rival.name) }) : t('友だちを待っています')}</h1>
      <p>{t('合言葉')}</p>
      <div className="code">{code}</div>
      <button className="btn gold" onClick={invite}>
        {copied ? t('リンクをコピーしました') : t('招待リンクを送る')}
      </button>
      <p>{t('そろったら、コイントスで先手を決めます')}</p>
    </>
  );
}
