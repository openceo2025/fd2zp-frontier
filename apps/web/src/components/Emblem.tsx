import type { Profile, Tier, TierId, TierInfo } from '@three-rules/protocol';
import { PLACEMENT_GAMES, tierOf } from '@three-rules/protocol';
import { getLang, t } from '../i18n';

/** クラスの色: 地、明るい面、線 */
const COLORS: Record<TierId, [string, string, string]> = {
  bronze: ['#9a6232', '#d6a06a', '#4f2d14'],
  silver: ['#8f98a6', '#e4e9f0', '#4b525c'],
  gold: ['#c4952f', '#f4d98f', '#6e4f12'],
  platinum: ['#4fa89c', '#c9f1ea', '#215a53'],
  diamond: ['#4f84d8', '#d2e2ff', '#213f7a'],
  master: ['#8459cf', '#dfccff', '#3f2373'],
  legend: ['#c8503a', '#ffcdb5', '#6c1f12'],
};

const SHIELD = 'M24 4L40 10V23C40 33 33 40 24 44C15 40 8 33 8 23V10Z';
const HEX = 'M24 3L42 13.5V34.5L24 45L6 34.5V13.5Z';
const GEM = 'M14 9H34L44 20L24 44L4 20Z';

/**
 * クラスの紋章。上のクラスほど形が増える。
 * ブロンズ〜ゴールドは盾（線が1本ずつ増える）、プラチナは六角形、ダイヤモンドは宝石、マスターは翼、レジェンドは冠
 */
export function Emblem({ tier, className = 'emblem' }: { tier: TierId; className?: string }) {
  const [base, light, line] = COLORS[tier];
  const stroke = { fill: 'none', stroke: light, strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  const outline = { stroke: line, strokeWidth: 1.6, strokeLinejoin: 'round' } as const;
  const gem = (
    <>
      <path d={GEM} fill={base} {...outline} />
      <path d="M14 9L24 20L34 9M4 20H44M24 20V44" fill="none" stroke={light} strokeWidth={1.3} opacity={0.75} />
      <path d="M14 9H24L24 20H4Z" fill={light} opacity={0.35} />
    </>
  );
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      {(tier === 'bronze' || tier === 'silver' || tier === 'gold') && (
        <>
          <path d={SHIELD} fill={base} {...outline} />
          <path d="M24 4V44C15 40 8 33 8 23V10Z" fill={light} opacity={0.28} />
          {tier === 'bronze' && <circle cx={24} cy={22} r={4.5} fill={light} />}
          {tier !== 'bronze' && <path d="M15 17L24 23L33 17" {...stroke} />}
          {tier === 'gold' && <path d="M15 25L24 31L33 25" {...stroke} />}
        </>
      )}
      {tier === 'platinum' && (
        <>
          <path d={HEX} fill={base} {...outline} />
          <path d="M24 3V45L6 34.5V13.5Z" fill={light} opacity={0.28} />
          <path d="M24 13L33 18.5V29.5L24 35L15 29.5V18.5Z" {...stroke} />
        </>
      )}
      {tier === 'diamond' && gem}
      {(tier === 'master' || tier === 'legend') && (
        <>
          <path d="M8 17L1 13L3 27L11 31ZM40 17L47 13L45 27L37 31Z" fill={light} {...outline} />
          <g transform="translate(6 7) scale(0.75)">{gem}</g>
          {tier === 'legend' && <path d="M14 8L16 1L20 5L24 0L28 5L32 1L34 8Z" fill={light} {...outline} />}
        </>
      )}
    </svg>
  );
}

/** 名前の横に出す印。クラス、認定戦、ゲスト、CPU */
export function Badge({ profile }: { profile: Profile }) {
  if (profile.kind === 'cpu') return <span className="rank">CPU</span>;
  if (profile.kind !== 'member' || profile.rating === null) return <span className="rank">{t('ゲスト')}</span>;
  if (profile.games < PLACEMENT_GAMES) {
    return (
      <span className="rank">
        {t('認定戦')} {profile.games}/{PLACEMENT_GAMES}
      </span>
    );
  }
  const tier = tierOf(profile.rating);
  return (
    <span className="tier">
      <Emblem tier={tier.id} />
      {tierLabel(tier)}
    </span>
  );
}

/** 「ゴールド II」。英語の画面では「Gold II」 */
export const tierLabel = (tier: Tier): string =>
  getLang() === 'en' ? [tier.en, tier.division].filter(Boolean).join(' ') : tier.label;
/** クラスの名前だけ（段なし） */
export const tierName = (tier: TierInfo): string => (getLang() === 'en' ? tier.en : tier.name);
