import { useState } from 'react';
import type { Account, TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { ONLINE, type Wish } from '../online/useServer';
import type { Profiles, Seat } from '../profile';

interface Props {
  profiles: Profiles;
  onProfile: (seat: Seat, p: Account) => void;
  /** 持ち時間ごとの、相手を待っている人の数 */
  waiting: number[];
  /** この端末だけで指す。相手はCPUか、いっしょに遊ぶ人 */
  onLocal: (tc: TimeControl, cpu: boolean) => void;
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
  ['guest', '奥'],
  ['me', '手前'],
];

export function BattleScreen({ profiles, onProfile, waiting, onLocal, onOnline, onBack }: Props) {
  const [tab, setTab] = useState(TABS[0]![0]);
  /** 1台で2人のときだけ、持ち時間のあとに名前を確かめる */
  const [time, setTime] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [editing, setEditing] = useState<Seat | null>(null);

  const pick = (i: number) => {
    if (tab === 'local') setTime(i);
    else if (tab === 'cpu') onLocal(TIME_CONTROLS[i]!.tc, true);
    else onOnline({ t: tab, time: i });
  };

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
            <button key={t.main} className="time" onClick={() => pick(i)}>
              <strong>{t.main}</strong>
              <span>
                {t.sub}
                {tab === 'seek' && waiting[i]! > 0 && <em>{waiting[i]}人が待っています</em>}
              </span>
            </button>
          ))}
          {tab === 'seek' && profiles.me.kind !== 'member' && (
            <p className="hint">ゲストの対局では、レーティングは動きません。設定からGoogleでログインできます。</p>
          )}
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
      <div className="versus">
        {SEATS.map(([seat, place]) => (
          <button key={seat} onClick={() => setEditing(seat)} aria-label={`${profiles[seat].name}の名前とアバターを変える`}>
            <img className="face" src={avatarSrc(profiles[seat].face)} alt="" />
            <strong>{profiles[seat].name}</strong>
            <span className="rank">{place}</span>
          </button>
        ))}
      </div>
      <p className="hint">端末をはさんで向かい合って座ります。先手はコイントスで決めます。</p>
      <button className="btn gold" onClick={() => onLocal(tc, false)}>
        始める
      </button>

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
