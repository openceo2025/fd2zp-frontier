import type { Account } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { DEFAULT_PROFILES, type Seat } from '../profile';
import { t } from '../i18n';

interface Props {
  seat: Seat;
  profile: Account;
  onChange: (p: Account) => void;
  /** 名前をここで変えられるか。オンラインのアカウント名は、決まりを確かめる別の画面で変える */
  nameEditable?: boolean;
}

/** 名前とアバター。変えるとすぐ保存される */
export function ProfileEditor({ seat, profile, onChange, nameEditable = true }: Props) {
  return (
    <div className="profile">
      <img className="face" src={avatarSrc(profile.face)} alt="" />
      {nameEditable && (
        <label>
          {t('名前')}
          <input
            value={profile.name}
            maxLength={12}
            autoComplete="off"
            onChange={(e) => onChange({ ...profile, name: e.target.value })}
            onBlur={() => profile.name.trim() || onChange({ ...profile, name: DEFAULT_PROFILES[seat].name })}
          />
        </label>
      )}
      <h2 className="rule-line">{t('持っているアバター')}</h2>
      <div className="face-grid" role="radiogroup" aria-label={t('アバター')}>
        {profile.avatars.map((id, i) => (
          <button
            type="button"
            key={id}
            role="radio"
            aria-checked={profile.face === id}
            aria-label={t('アバター{n}', { n: i + 1 })}
            onClick={() => onChange({ ...profile, face: id })}
          >
            <img className={`face${profile.face === id ? ' on' : ''}`} src={avatarSrc(id)} alt="" />
          </button>
        ))}
      </div>
    </div>
  );
}
