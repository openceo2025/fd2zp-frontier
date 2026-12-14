import { useEffect } from 'react';
import { Badge } from '../components/Emblem';
import { ModeIcon } from '../components/ModeIcon';
import { PageHead } from '../components/PageHead';
import { avatarSrc } from '../avatars';
import { nameOf, t } from '../i18n';
import type { GameServer } from '../online/useServer';

/** いま行われている、相手を自動で探した対局。押すと観戦する */
export function LiveScreen({ server, onBack }: { server: GameServer; onBack: () => void }) {
  const { ready, live } = server;
  useEffect(() => {
    if (!ready) return;
    server.loadLive();
    const id = setInterval(server.loadLive, 10_000);
    return () => clearInterval(id);
  }, [ready]);
  return (
    <div className="page live">
      <PageHead title={t('観戦')} onBack={onBack} />
      <p className="hint">{t('相手を自動で探した対局を見られます。友だちとの対局は出ません。')}</p>
      {!live && <p className="muted">{t('サーバーにつないでいます。')}</p>}
      {live?.length === 0 && <p className="muted empty">{t('いま行われている対局はありません')}</p>}
      <ol className="games">
        {live?.map((g) => (
          <li key={g.code}>
            <button onClick={() => server.watch(g.code)}>
              <span className="live-pair">
                {(['W', 'B'] as const).map((c) => (
                  <span key={c} className="live-who">
                    <img className="face" src={avatarSrc(g.players[c].face)} alt="" />
                    <strong>{nameOf(g.players[c].name)}</strong>
                    <Badge profile={g.players[c]} />
                  </span>
                ))}
              </span>
              <span className="game-when">
                <ModeIcon mode={g.mode} />
                <small>{g.edition && 'β '}{t('{n}手', { n: g.turns })}</small>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
