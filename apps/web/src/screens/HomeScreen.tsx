import type { Profile } from '@three-rules/protocol';
import { PLACEMENT_GAMES, tierOf } from '@three-rules/protocol';
import { BOARD_ART } from '../art';
import { avatarSrc } from '../avatars';
import { Emblem, tierLabel } from '../components/Emblem';
import { HeroBoard } from '../components/HeroBoard';
import { CupBanner } from '../components/CupBanner';
import { Logo } from '../components/Logo';
import { nameOf, t } from '../i18n';
import { legalUrl } from '../legal';

interface Props {
  profile: Profile;
  onBattle: () => void;
  onRecord: () => void;
  onSettings: () => void;
  onRules: () => void;
  onTutorial: () => void;
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 100 100" aria-hidden>
    <path d={d} fillRule="evenodd" />
  </svg>
);
const TROPHY =
  'M28 12H72V20H88C88 40 80 52 67 54C63 61 58 65 54 66V76H68V88H32V76H46V66C42 65 37 61 33 54C20 52 12 40 12 20H28ZM28 28H21C22 37 25 42 30 44C28 39 28 34 28 28ZM72 28C72 34 72 39 70 44C75 42 78 37 79 28Z';
const GEAR =
  'M41.2 17.2L42.2 5.7L57.8 5.7L58.8 17.2L67.0 20.6L75.8 13.1L86.9 24.2L79.4 33.0L82.8 41.2L94.3 42.2L94.3 57.8L82.8 58.8L79.4 67.0L86.9 75.8L75.8 86.9L67.0 79.4L58.8 82.8L57.8 94.3L42.2 94.3L41.2 82.8L33.0 79.4L24.2 86.9L13.1 75.8L20.6 67.0L17.2 58.8L5.7 57.8L5.7 42.2L17.2 41.2L20.6 33.0L13.1 24.2L24.2 13.1L33.0 20.6ZM50 35A15 15 0 1 0 50 65A15 15 0 1 0 50 35Z';

/** クラスとレーティング。ゲストにはログインを勧める */
function Standing({ profile }: { profile: Profile }) {
  if (profile.kind !== 'member' || profile.rating === null) {
    return (
      <span className="rating">
        {t('ゲスト')}
        <b className="small">{t('ログイン')}</b>
      </span>
    );
  }
  if (profile.games < PLACEMENT_GAMES) {
    return (
      <span className="rating">
        {t('認定戦')}
        <b>
          {profile.games}/{PLACEMENT_GAMES}
        </b>
      </span>
    );
  }
  const tier = tierOf(profile.rating);
  return (
    <span className="standing">
      <Emblem tier={tier.id} />
      <span className="rating">
        {tierLabel(tier)}
        <b>{profile.rating}</b>
      </span>
    </span>
  );
}

export function HomeScreen({ profile, onBattle, onRecord, onSettings, onRules, onTutorial }: Props) {
  return (
    <div className="page home">
      <header>
        <HeroBoard />
        <Logo />
      </header>

      <button className="me" onClick={onSettings} aria-label={t('アカウントとアバター')}>
        <img className="face" src={avatarSrc(profile.face)} alt="" />
        <strong>{nameOf(profile.name)}</strong>
        <Standing profile={profile} />
      </button>

      <nav>
        <button className="nav-battle" onClick={onBattle}>
          {(['chess', 'go', 'reversi'] as const).map((m) => (
            <i key={m} style={{ backgroundImage: `url("${BOARD_ART[m]}")` }} />
          ))}
          <strong>{t('対戦')}</strong>
        </button>
        <button className="nav-card" onClick={onRecord}>
          <Icon d={TROPHY} />
          {t('成績')}
        </button>
        <button className="nav-card" onClick={onSettings}>
          <Icon d={GEAR} />
          {t('設定')}
        </button>
      </nav>

      <CupBanner />

      <div className="btn-row home-links">
        <button className="text-btn" onClick={onTutorial}>
          {t('チュートリアル')}
        </button>
        <button className="text-btn" onClick={onRules}>
          {t('遊び方')}
        </button>
      </div>

      <footer className="legal-links">
        <a href={legalUrl('terms')} target="_blank" rel="noopener">
          {t('利用規約')}
        </a>
        <a href={legalUrl('privacy')} target="_blank" rel="noopener">
          {t('プライバシーポリシー')}
        </a>
      </footer>
    </div>
  );
}
