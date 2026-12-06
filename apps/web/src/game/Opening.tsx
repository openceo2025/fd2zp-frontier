import { useEffect, useState } from 'react';
import type { Mode } from '@three-rules/engine';
import { FIRST_COLOR, MODES } from '@three-rules/engine';
import type { Profile } from '@three-rules/protocol';
import { BOARD_ART } from '../art';
import { avatarSrc } from '../avatars';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import { playToss } from '../sound';
import { useWakeLock } from '../wakeLock';
import { nameOf, t } from '../i18n';

/** コインが落ちて、先手と後手が決まるまで */
export const TOSS_MS = 2000;

interface Props {
  near: Profile;
  far: Profile;
  /** 手前の人が先手か */
  nearFirst: boolean;
  /** 1台で2人。奥の人の側は、奥から読める向きにする */
  shared: boolean;
  /** 選べる残り時間（ミリ秒）。時間切れがなければ渡さない */
  left?: number;
  notice?: string | null;
  onChoose: (start: Mode) => void;
}

/** コイントスで先手を決め、先手が最初のルールを選ぶ */
export function Opening({ near, far, nearFirst, shared, left, notice, onChoose }: Props) {
  const [landed, setLanded] = useState(false);
  useWakeLock(true);
  useEffect(() => {
    playToss();
    const t = setTimeout(() => setLanded(true), TOSS_MS);
    return () => clearTimeout(t);
  }, []);

  const side = (seat: 'near' | 'far') => {
    const profile = seat === 'near' ? near : far;
    const first = (seat === 'near') === nearFirst;
    return (
      <section className={`side${first ? ' first' : ''}${shared && seat === 'far' ? ' turned' : ''}`}>
        <div className="side-who">
          <img className="face" src={avatarSrc(profile.face)} alt="" />
          <strong>{nameOf(profile.name)}</strong>
          <b className="order">{first ? t('先手') : t('後手')}</b>
        </div>
        {first && (seat === 'near' || shared) && (
          <div className="pick">
            <h2>
              {t('最初のルールを選ぶ')}
              {left !== undefined && t('（あと{n}秒）', { n: Math.ceil(left / 1000) })}
            </h2>
            <div>
              {MODES.map((m) => (
                <button key={m} onClick={() => onChoose(m)}>
                  <i style={{ backgroundImage: `url("${BOARD_ART[m]}")` }} />
                  <strong>{MODE_LABEL[m]}</strong>
                  <small>{t('{color}を持つ', { color: COLOR_LABEL[FIRST_COLOR[m]] })}</small>
                </button>
              ))}
            </div>
          </div>
        )}
        {first && seat === 'far' && !shared && <p className="pick">{t('最初のルールを選んでいます')}</p>}
      </section>
    );
  };
  return (
    <div className={`opening${landed ? ' landed' : ''}`}>
      {side('far')}
      <div className={`coin${nearFirst ? '' : ' up'}${!nearFirst && shared ? ' turned' : ''}`} aria-hidden>
        <div className="coin-body">
          <b>{t('先')}</b>
          <b className="back">{t('後')}</b>
        </div>
      </div>
      {side('near')}
      {notice && <div className="toast notice">{notice}</div>}
    </div>
  );
}
