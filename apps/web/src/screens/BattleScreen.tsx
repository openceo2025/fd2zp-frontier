import { useState } from 'react';
import type { Mode } from '@three-rules/engine';
import { FIRST_COLOR, MODES } from '@three-rules/engine';
import type { Account, TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { BOARD_ART } from '../art';
import { avatarSrc } from '../avatars';
import { Disc } from '../components/Disc';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import { ONLINE, type Wish } from '../online/useServer';
import type { Profiles, Seat } from '../profile';

interface Props {
  profiles: Profiles;
  onProfile: (seat: Seat, p: Account) => void;
  /** 持ち時間ごとの、相手を待っている人の数 */
  waiting: number[];
  /** この端末だけで指す。相手はCPUか、いっしょに遊ぶ人 */
  onLocal: (start: Mode, tc: TimeControl, vsCpu: boolean) => void;
  onOnline: (w: Wish) => void;
  onBack: () => void;
}

const ALL_TABS = [
  ['seek', 'オンライン'],
  ['create', '友だち'],
  ['cpu', 'CPU'],
  ['local', '1台で2人'],
] as const;
const TABS = ONLINE ? ALL_TABS : ALL_TABS.slice(2);
const SEATS: [Seat, string][] = [
  ['me', '先手'],
  ['guest', '後手'],
];

export function BattleScreen({ profiles, onProfile, waiting, onLocal, onOnline, onBack }: Props) {
  const [tab, setTab] = useState(TABS[0]![0]);
  const [time, setTime] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [editing, setEditing] = useState<Seat | null>(null);

  if (time === null) {
    return (
      <div className="page battle">
        <PageHead title="対戦" onBack={onBack} />
        <div className="btn-row tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`btn${tab === id ? ' on' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="times">
          {TIME_CONTROLS.map((t, i) => (
            <button key={t.main} className="time" onClick={() => setTime(i)}>
              <strong>{t.main}</strong>
              <span>
                {t.sub}
                {tab === 'seek' && waiting[i]! > 0 && <em>{waiting[i]}人が待っています</em>}
              </span>
            </button>
          ))}
          {tab !== 'create' && (
            <button className="time cup" disabled>
              <strong>大会</strong>
              <span>準備中</span>
            </button>
          )}
        </div>
        {tab === 'create' && (
          <form
            className="panel join"
            onSubmit={(e) => {
              e.preventDefault();
              onOnline({ t: 'join', code });
            }}
          >
            <h2 className="rule-line">合言葉をもらったとき</h2>
            <div className="btn-row">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))}
                placeholder="5文字"
                aria-label="合言葉"
                autoCapitalize="characters"
                autoComplete="off"
              />
              <button className="btn gold" disabled={code.length !== 5}>
                参加する
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  const { main, sub, tc } = TIME_CONTROLS[time]!;
  return (
    <div className="page battle">
      <PageHead title={`${main} ${sub}`} onBack={() => setTime(null)} />
      {tab === 'local' && (
        <div className="versus">
          {SEATS.map(([seat, role]) => (
            <button key={seat} onClick={() => setEditing(seat)} aria-label={`${profiles[seat].name}の名前とアバターを変える`}>
              <img className="face" src={avatarSrc(profiles[seat].face)} alt="" />
              <strong>{profiles[seat].name}</strong>
              <span className="rank">{role}</span>
            </button>
          ))}
        </div>
      )}

      <h2 className="rule-line">最初のルールを選ぶ</h2>
      {tab === 'seek' && <p className="hint">先手は抽選です。あなたが先手なら、選んだルールで始まります。</p>}
      {tab === 'create' && <p className="hint">あなたが先手です。</p>}
      {tab === 'cpu' && <p className="hint">先手と後手は抽選です。</p>}
      <div className="starts">
        {MODES.map((m) => (
          <button key={m} className="start" onClick={() => (tab === 'cpu' || tab === 'local' ? onLocal(m, tc, tab === 'cpu') : onOnline({ t: tab, start: m, time }))}>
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
