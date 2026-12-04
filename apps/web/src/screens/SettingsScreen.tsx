import { useState } from 'react';
import type { Account } from '@three-rules/protocol';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { setSound, soundOn } from '../sound';

interface Props {
  profile: Account;
  onProfile: (p: Account) => void;
  onBack: () => void;
}

export function SettingsScreen({ profile, onProfile, onBack }: Props) {
  const [sound, setSoundState] = useState(soundOn);
  return (
    <div className="page settings">
      <PageHead title="設定" onBack={onBack} />
      <section className="panel">
        <ProfileEditor seat="me" profile={profile} onChange={onProfile} />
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
    </div>
  );
}
