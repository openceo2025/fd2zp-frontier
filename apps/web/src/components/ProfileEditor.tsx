import { avatarSrc, ownedAvatars } from '../avatars';
import { DEFAULT_PROFILES, NAME_MAX, type Profile, type Seat } from '../profile';

interface Props {
  seat: Seat;
  profile: Profile;
  onChange: (p: Profile) => void;
}

/** 名前とアバター。変えるとすぐ保存される */
export function ProfileEditor({ seat, profile, onChange }: Props) {
  return (
    <div className="profile">
      <img className="face" src={avatarSrc(profile.face)} alt="" />
      <label>
        名前
        <input
          value={profile.name}
          maxLength={NAME_MAX}
          autoComplete="off"
          onChange={(e) => onChange({ ...profile, name: e.target.value })}
          onBlur={() => profile.name.trim() || onChange({ ...profile, name: DEFAULT_PROFILES[seat].name })}
        />
      </label>
      <h2 className="rule-line">持っているアバター</h2>
      <div className="face-grid" role="radiogroup" aria-label="アバター">
        {ownedAvatars().map((id, i) => (
          <button
            type="button"
            key={id}
            role="radio"
            aria-checked={profile.face === id}
            aria-label={`アバター${i + 1}`}
            onClick={() => onChange({ ...profile, face: id })}
          >
            <img className={`face${profile.face === id ? ' on' : ''}`} src={avatarSrc(id)} alt="" />
          </button>
        ))}
      </div>
    </div>
  );
}
