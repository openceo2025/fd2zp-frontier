import { useState } from 'react';
import type { Account, TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { ONLINE, type Wish } from '../online/useServer';
import type { Profiles, Seat } from '../profile';
import { nameOf, t } from '../i18n';
import { CPU_LEVELS, type CpuLevel, loadCpuLevel, saveCpuLevel } from '../game/cpu';

interface Props {
  profiles: Profiles;
  onProfile: (seat: Seat, p: Account) => void;
  /** 持ち時間ごとの、相手を待っている人の数 */
  waiting: number[];
  /** この端末だけで指す。相手はCPUか、いっしょに遊ぶ人 */
  onLocal: (tc: TimeControl, cpu: boolean) => void;
  onOnline: (w: Wish) => void;
  /** いま行われている対局を観戦する */
  onLive: () => void;
  onBack: () => void;
}

const ALL_TABS = [
  ['seek', t('オンライン')],
  ['create', t('友だち')],
  ['cpu', 'CPU'],
  ['local', t('1台で2人')],
] as const;
const TABS = ONLINE ? ALL_TABS : ALL_TABS.slice(2);
const SEATS: [Seat, string][] = [
  ['guest', t('奥')],
  ['me', t('手前')],
];

const LEVEL_LABEL: Record<CpuLevel, string> = { easy: t('やさしい'), normal: t('ふつう'), hard: t('つよい') };

export function BattleScreen({ profiles, onProfile, waiting, onLocal, onOnline, onLive, onBack }: Props) {
  const [tab, setTab] = useState(TABS[0]![0]);
  const [level, setLevel] = useState(loadCpuLevel);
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
        <PageHead title={t('対戦')} onBack={onBack} />
        <div className="btn-row tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={`btn${tab === id ? ' on' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'cpu' && (
          <div className="btn-row levels" role="radiogroup" aria-label={t('CPUの強さ')}>
            {CPU_LEVELS.map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={level === l}
                className={`btn${level === l ? ' on' : ''}`}
                onClick={() => {
                  setLevel(l);
                  saveCpuLevel(l);
                }}
              >
                {LEVEL_LABEL[l]}
              </button>
            ))}
          </div>
        )}
        <div className="times">
          {TIME_CONTROLS.map((c, i) => (
            <button key={c.main} className="time" onClick={() => pick(i)}>
              <strong>{t(c.main)}</strong>
              <span>
                {t(c.sub)}
                {tab === 'seek' && waiting[i]! > 0 && <em>{t('{n}人が待っています', { n: waiting[i]! })}</em>}
              </span>
            </button>
          ))}
          {tab === 'seek' && profiles.me.kind !== 'member' && (
            <p className="hint">{t('ゲストの対局では、レーティングは動きません。設定からGoogleでログインできます。')}</p>
          )}
          {tab === 'seek' && (
            <button className="time live" onClick={onLive}>
              <strong>{t('観戦')}</strong>
              <span>{t('いま行われている対局を見る')}</span>
            </button>
          )}
          {tab !== 'create' && (
            <button className="time cup" disabled>
              <strong>{t('大会')}</strong>
              <span>{t('準備中')}</span>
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
            <h2 className="rule-line">{t('合言葉をもらったとき')}</h2>
            <div className="btn-row">
              <input
                value={code}
                onChange={(e) =>
                  setCode(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, 5),
                  )
                }
                placeholder={t('5文字')}
                aria-label={t('合言葉')}
                autoCapitalize="characters"
                autoComplete="off"
              />
              <button className="btn gold" disabled={code.length !== 5}>
                {t('参加する')}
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
      <PageHead title={`${t(main)} ${t(sub)}`} onBack={() => setTime(null)} />
      <div className="versus">
        {SEATS.map(([seat, place]) => (
          <button
            key={seat}
            onClick={() => setEditing(seat)}
            aria-label={t('{name}の名前とアバターを変える', { name: nameOf(profiles[seat].name) })}
          >
            <img className="face" src={avatarSrc(profiles[seat].face)} alt="" />
            <strong>{nameOf(profiles[seat].name)}</strong>
            <span className="rank">{place}</span>
          </button>
        ))}
      </div>
      <p className="hint">{t('端末をはさんで向かい合って座ります。先手はコイントスで決めます。')}</p>
      <button className="btn gold" onClick={() => onLocal(tc, false)}>
        {t('始める')}
      </button>

      {editing && (
        <div className="backdrop" onClick={() => setEditing(null)}>
          <div className="panel sheet" onClick={(e) => e.stopPropagation()}>
            <ProfileEditor seat={editing} profile={profiles[editing]} onChange={(p) => onProfile(editing, p)} />
            <button className="btn gold" onClick={() => setEditing(null)}>
              {t('決定')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
