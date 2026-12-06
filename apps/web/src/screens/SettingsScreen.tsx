import { useState } from 'react';
import type { Account } from '@three-rules/protocol';
import { PLACEMENT_GAMES } from '@three-rules/protocol';
import { Badge } from '../components/Emblem';
import { GoogleButton } from '../components/GoogleButton';
import { NameSheet } from '../components/NameSheet';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { type GameServer, ONLINE } from '../online/useServer';
import { setSound, soundOn } from '../sound';

interface Props {
  profile: Account;
  server: GameServer;
  onProfile: (p: Account) => void;
  onBack: () => void;
}

export function SettingsScreen({ profile, server, onProfile, onBack }: Props) {
  const [sound, setSoundState] = useState(soundOn);
  const [renaming, setRenaming] = useState(false);
  const member = profile.kind === 'member';
  return (
    <div className="page settings">
      <PageHead title="設定" onBack={onBack} />
      {ONLINE && (
        <section className="panel account">
          <h2 className="rule-line">アカウント</h2>
          {member ? (
            <>
              <div className="account-who">
                <strong>{profile.name}</strong>
                <Badge profile={profile} />
              </div>
              <button className="item" onClick={() => setRenaming(true)}>
                アカウント名を変える
              </button>
              <button className="item" onClick={() => void server.signOut()}>
                ログアウト
              </button>
            </>
          ) : (
            <>
              <p>
                いまはゲストです。Googleでログインすると、アカウント名を決めて、クラスとレーティングが付く対戦ができます。ほかの端末でも、同じアカウントで遊べます。
              </p>
              <p className="hint">ゲストのあいだの成績は、ログインしたアカウントに引き継ぎます。クラスは、ログインしてからの{PLACEMENT_GAMES}局の認定戦で決まります。</p>
              {server.googleId ? (
                <GoogleButton clientId={server.googleId} onCredential={server.signIn} />
              ) : (
                <p className="hint">{server.ready ? 'ログインは準備中です' : 'サーバーにつないでいます'}</p>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel">
        <ProfileEditor seat="me" profile={profile} onChange={onProfile} nameEditable={!ONLINE} />
      </section>
      <section className="panel">
        <button
          className="item"
          role="switch"
          aria-checked={sound}
          onClick={() => {
            setSound(!sound);
            setSoundState(!sound);
          }}
        >
          効果音<b>{sound ? 'オン' : 'オフ'}</b>
        </button>
      </section>
      {renaming && <NameSheet server={server} current={profile.name} onClose={() => setRenaming(false)} />}
    </div>
  );
}
