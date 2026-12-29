import { useEffect, useState } from 'react';
import { BETA, BETA_ID } from '@three-rules/engine';
import { localAI, warm, type Challenge } from '../game/lab';
import { isLocalModel, portableRules, WEB_LARGE, WEB_OPPONENT, type LocalModel } from '../game/portable';
import { ModelPicker } from '../components/ModelPicker';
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
  beta: boolean;
  invite: string;
  onBeta: (active: boolean) => void;
  onRules: () => void;
  profiles: Profiles;
  onProfile: (seat: Seat, p: Account) => void;
  /** 持ち時間ごとの、相手を待っている人の数 */
  waiting: number[];
  /** この端末だけで指す。相手はCPUか、いっしょに遊ぶ人 */
  onLocal: (tc: TimeControl, cpu: boolean, challenge?: Challenge) => void;
  onOnline: (w: Wish) => void;
  /** いま行われている対局を観戦する */
  onLive: () => void;
  onStudy: () => void;
  onTrial: () => void;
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

export function BattleScreen({ profiles, onProfile, waiting, onLocal, onOnline, onLive, onStudy, onTrial, onBack, beta, invite, onBeta, onRules }: Props) {
  const aiLink = beta && new URLSearchParams(location.search).get('ai');
  const directAI = aiLink === '1' || aiLink === '2';
  const [model, setModel] = useState<LocalModel>(aiLink === '2' ? WEB_LARGE : WEB_OPPONENT);
  const [tab, setTab] = useState<(typeof ALL_TABS)[number][0]>(ONLINE && invite ? 'create' : directAI ? 'cpu' : TABS[0]![0]);
  const [level, setLevel] = useState(loadCpuLevel);
  /** 1台で2人のときだけ、持ち時間のあとに名前を確かめる */
  const [time, setTime] = useState<number | null>(null);
  const [code, setCode] = useState(invite);
  const [editing, setEditing] = useState<Seat | null>(null);
  const [learned, setLearned] = useState(false);
  const [loading, setLoading] = useState<'loading' | 'ready' | 'error'>('loading');
  const available = tab === 'cpu' && beta ? localAI(level, model) : undefined;
  const challenge = learned && available ? available : undefined;
  const id = challenge?.id;
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    setLoading('loading');
    warm({ id, sims: 64 },abort.signal,portableRules(BETA,0)).then(() => {
      if (!abort.signal.aborted) setLoading('ready');
    },() => { if (!abort.signal.aborted) setLoading('error'); });
    return () => abort.abort();
  },[id]);

  const pick = (i: number) => {
    if (tab === 'local') setTime(i);
    else if (tab === 'cpu') onLocal(TIME_CONTROLS[i]!.tc, true, challenge);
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
          <section className={'trial-choice' + (beta ? ' selected' : '')}>
            <div>
              <label>
                <input type="checkbox" checked={beta} onChange={(e) => onBeta(e.target.checked)} />
                <span>{t('試験版で遊ぶ')}</span>
                <small className="trial-tag">β{BETA_ID.split('-b')[1]}</small>
              </label>
              <button className="text-btn" onClick={onRules}>{t('ルール')}</button>
            </div>
            {beta && <p className="beta-version">{t('確定ルール v1.4')} · {t('王の継承')}</p>}
            {beta && (
              <p>{tab === 'seek' || tab === 'create'
                ? t('レート対象外。棋譜と手ごとの経過時間をルール改善に利用します。感想の送信は任意です。')
                : available?.id === WEB_OPPONENT ? t('自己対局AIは初回に約2.8MBを読み込み、この端末で考えます。棋譜は自動送信しません。')
                : available?.id === WEB_LARGE ? t('大型AIは初回に約6.1MBを読み込み、この端末で考えます。棋譜は自動送信しません。')
                : challenge ? t('このPC内のAIに手順だけを渡します。棋譜は外部へ送りません。')
                  : t('この端末で試せます。棋譜と感想は送信しません。')}</p>
            )}
            {available && <>
              {isLocalModel(available.id) && <ModelPicker model={model} onChange={value => {
                if (value !== model) {
                  setLoading('loading');
                  setModel(value);
                }
              }} />}
              <label className="local-opponent">
                <input type="checkbox" checked={learned} onChange={(e) => setLearned(e.target.checked)} />
                {t('自己対局AIに挑む')}　{available.id}
              </label>
              {challenge && <p role="status">{loading === 'ready'
                ? t('着手は基本{n}回探索。最後まで同じAIが指します。', { n: available.sims })
                : loading === 'loading' ? t('この端末でAIを起動中…') : t('AIを起動できません。チェックを外すと通常のCPUで遊べます。')}</p>}
            </>}
          </section>
          {beta && tab !== 'create' && (
            <button className="trial-study-link" onClick={onStudy}>
              <strong>{t('切り札の研究')}</strong>
              <span>{t('AIの実戦から出題')}</span>
              <b aria-hidden>›</b>
            </button>
          )}
          {beta && tab === 'cpu' && (
            <button className="trial-study-link" onClick={onTrial}>
              <strong>{t('試案で一局')}</strong>
              <span>{t('変更条件の違いを指し比べる')}</span>
              <b aria-hidden>›</b>
            </button>
          )}
          {TIME_CONTROLS.map((c, i) => (
            <button key={c.main} className="time" onClick={() => pick(i)} disabled={!!challenge && loading !== 'ready'}>
              <strong>{t(c.main)}</strong>
              <span>
                {t(c.sub)}
                {tab === 'seek' && waiting[i]! > 0 && <em>{t('{n}人が待っています', { n: waiting[i]! })}</em>}
              </span>
            </button>
          ))}
          {tab === 'seek' && !beta && profiles.me.kind !== 'member' && (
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
