import type { Color } from '@three-rules/engine';
import type { Profile } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { ChangeIcon } from '../components/ChangeIcon';
import { COLOR_LABEL, formatClock } from '../labels';

interface Props {
  color: Color;
  profile: Profile;
  /** 時計の値と、1手ごとの秒読み（ミリ秒）。null なら時計を出さない */
  clock: { left: number; byo: number } | null;
  /** 手番か */
  active: boolean;
  /** ルールチェンジをまだ使えるか */
  change: boolean;
  /** 盤上の石数（リバーシのときだけ） */
  stones: number | null;
}

export function Clock({ left, byo }: { left: number; byo: number }) {
  const byoyomi = byo > 0 && left <= 0;
  const ms = Math.max(0, byoyomi ? byo + left : left);
  return (
    <span className={`clock${ms < (byoyomi ? 10_000 : 20_000) ? ' low' : ''}`} aria-label="残り時間">
      {byoyomi && <small>秒読み</small>}
      {[...(byoyomi ? String(Math.ceil(ms / 1000)) : formatClock(ms))].map((ch, i) => (
        <i key={i} className={ch === ':' || ch === '.' ? 'sep' : ''}>
          {ch}
        </i>
      ))}
    </span>
  );
}

/** 名前の背景が、持っている駒の色（白＝象牙色、黒＝漆黒）になる */
export function PlayerBar({ color, profile, clock, active, change, stones }: Props) {
  return (
    <div className={`player player-${color}${active ? ' active' : ''}`} aria-label={`${COLOR_LABEL[color]} ${profile.name}`}>
      <img className="face" src={avatarSrc(profile.face)} alt="" />
      <div className="who">
        <strong>{profile.name}</strong>
        <span className="rank">{profile.rank}</span>
        {change && (
          <span className="change-left" role="img" aria-label="ルールチェンジを使えます">
            <ChangeIcon />
          </span>
        )}
      </div>
      {stones !== null && (
        <span className="stones" aria-label={`石${stones}個`}>
          <i />
          {stones}
        </span>
      )}
      {clock && <Clock {...clock} />}
    </div>
  );
}
