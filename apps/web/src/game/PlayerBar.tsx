import type { Color, GameState } from '@three-rules/engine';
import { hasChange } from '@three-rules/engine';
import type { Profile } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { ChangeIcon } from '../components/ChangeIcon';
import { Badge } from '../components/Emblem';
import { COLOR_LABEL, formatClock } from '../labels';
import { nameOf, t } from '../i18n';

export type ChangeState = 'left' | 'used' | null;
export const changeState = (s: GameState, color: Color): ChangeState =>
  s.log.some((e) => e.change && e.color === color) ? 'used' : hasChange(s, color) ? 'left' : null;

interface Props {
  color: Color;
  profile: Profile;
  /** 時計の値と、1手ごとの秒読み（ミリ秒）。null なら時計を出さない */
  clock: { left: number; byo: number } | null;
  /** 手番か */
  active: boolean;
  /** ルールチェンジ。left: まだ使える、used: 使った、null: 使わないまま使えなくなった */
  change: ChangeState;
  /** 盤上の石数（リバーシのときだけ） */
  stones: number | null;
  /** 送ってきた決まった言葉 */
  said?: string | null;
}

export function Clock({ left, byo }: { left: number; byo: number }) {
  const byoyomi = byo > 0 && left <= 0;
  const ms = Math.max(0, byoyomi ? byo + left : left);
  return (
    <span className={`clock${ms < (byoyomi ? 10_000 : 20_000) ? ' low' : ''}`} aria-label={t('残り時間')}>
      {byoyomi && <small>{t('秒読み')}</small>}
      {[...(byoyomi ? String(Math.ceil(ms / 1000)) : formatClock(ms))].map((ch, i) => (
        <i key={i} className={ch === ':' || ch === '.' ? 'sep' : ''}>
          {ch}
        </i>
      ))}
    </span>
  );
}

/** 名前の背景が、持っている駒の色（白＝象牙色、黒＝漆黒）になる */
export function PlayerBar({ color, profile, clock, active, change, stones, said }: Props) {
  return (
    <div
      className={`player player-${color}${active ? ' active' : ''}`}
      aria-label={`${COLOR_LABEL[color]} ${nameOf(profile.name)}`}
    >
      <img className="face" src={avatarSrc(profile.face)} alt="" />
      {said && (
        <span className="said" role="status">
          {said}
        </span>
      )}
      <div className="who">
        <strong>{nameOf(profile.name)}</strong>
        <Badge profile={profile} />
        {change && (
          <span
            className={`change-mark ${change}`}
            role="img"
            aria-label={change === 'left' ? t('ルールチェンジを使えます') : t('ルールチェンジを使いました')}
          >
            <ChangeIcon />
            {change === 'used' && <small>{t('済')}</small>}
          </span>
        )}
      </div>
      {stones !== null && (
        <span className="stones" aria-label={t('石{n}個', { n: stones })}>
          <i />
          {stones}
        </span>
      )}
      {clock && <Clock {...clock} />}
    </div>
  );
}
