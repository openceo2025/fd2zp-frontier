import { useState } from 'react';
import type { Mode } from '@three-rules/engine';
import { FIRST_COLOR, MODES } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { BOARD_ART } from '../art';
import { avatarSrc } from '../avatars';
import { Disc } from '../components/Disc';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { Profile, Seat } from '../profile';

interface Props {
  profiles: Record<Seat, Profile>;
  onProfile: (seat: Seat, p: Profile) => void;
  onStart: (m: Mode, tc: TimeControl) => void;
  /** null ならオンライン対戦を出さない */
  onOnline: (() => void) | null;
  onBack: () => void;
}

const SEATS: [Seat, string][] = [
  ['me', '先手'],
  ['guest', '後手'],
];

export function BattleScreen({ profiles, onProfile, onStart, onOnline, onBack }: Props) {
  const [time, setTime] = useState<(typeof TIME_CONTROLS)[number] | null>(null);
  const [editing, setEditing] = useState<Seat | null>(null);

  if (!time) {
    return (
      <div className="page battle">
        <PageHead title="対戦" onBack={onBack} />
        <div className="times">
          {TIME_CONTROLS.map((t) => (
            <button key={t.main} className="time" onClick={() => setTime(t)}>
              <strong>{t.main}</strong>
              <span>{t.sub}</span>
            </button>
          ))}
          <button className="time cup" disabled>
            <strong>大会</strong>
            <span>準備中</span>
          </button>
        </div>
        {onOnline && (
          <button className="btn" onClick={onOnline}>
            合言葉で友だちと対戦
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="page battle">
      <PageHead title={`${time.main} ${time.sub}`} onBack={() => setTime(null)} />
      <div className="versus">
        {SEATS.map(([seat, role]) => (
          <button key={seat} onClick={() => setEditing(seat)} aria-label={`${profiles[seat].name}の名前とアバターを変える`}>
            <img className="face" src={avatarSrc(profiles[seat].face)} alt="" />
            <strong>{profiles[seat].name}</strong>
            <span className="rank">{role}</span>
          </button>
        ))}
      </div>

      <h2 className="rule-line">最初のルールを選ぶ</h2>
      <div className="starts">
        {MODES.map((m) => (
          <button key={m} className="start" onClick={() => onStart(m, time.tc)}>
            <span className="start-art" style={{ backgroundImage: `url("${BOARD_ART[m]}")` }}>
              <Disc color="W" kind={m === 'chess' ? 'N' : 'P'} />
              <Disc color="B" kind={m === 'chess' ? 'K' : 'P'} />
            </span>
            <strong>{MODE_LABEL[m]}</strong>
            <small>{COLOR_LABEL[FIRST_COLOR[m]]}が先手</small>
          </button>
        ))}
      </div>

      {editing && (
        <div className="backdrop" onClick={() => setEditing(null)}>
          <div className="panel sheet" onClick={(e) => e.stopPropagation()}>
            <ProfileEditor seat={editing} profile={profiles[editing]} onChange={(p) => onProfile(editing, p)} />
            <button className="btn gold" onClick={() => setEditing(null)}>
              決定
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
