import { useEffect, useRef, useState } from 'react';
import { NAME_MAX, checkName } from '@three-rules/protocol';
import type { GameServer } from '../online/useServer';
import { t } from '../i18n';

interface Props {
  server: GameServer;
  current: string;
  /** 閉じられる（あとで決めてもよい）か。登録したばかりのときは、決めるまで閉じない */
  onClose?: () => void;
}

/** アカウント名を決める。決まりに合わない名前は、送る前にその場で知らせる */
export function NameSheet({ server, current, onClose }: Props) {
  const [name, setName] = useState(onClose ? current : '');
  const [sent, setSent] = useState(false);
  const local = name.trim() ? checkName(name) : null;
  const answer = server.named;
  const asked = useRef(answer);
  useEffect(() => {
    if (!sent || answer === asked.current) return;
    setSent(false);
    if (answer?.error === null) onClose?.();
  }, [answer]);
  const error = sent ? null : (local ?? (answer !== asked.current ? answer?.error : null));

  return (
    <div className="backdrop top">
      <form
        className="panel sheet name-sheet"
        onSubmit={(e) => {
          e.preventDefault();
          if (local || !name.trim()) return;
          asked.current = answer;
          setSent(true);
          server.setName(name.trim());
        }}
      >
        <h2>{t('アカウント名を決める')}</h2>
        <p>{t('対戦相手に表示される名前です。ほかの人と同じ名前は使えません。')}</p>
        <input
          value={name}
          maxLength={NAME_MAX + 4}
          autoComplete="off"
          autoFocus
          placeholder={t('2〜{n}文字', { n: NAME_MAX })}
          aria-label={t('アカウント名')}
          aria-invalid={!!error}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="name-note" role="alert">
          {error ?? t('文字と数字、「_ - ・ ー .」が使えます')}
        </p>
        <div className="btn-row">
          {onClose && (
            <button type="button" className="btn" onClick={onClose}>
              {t('やめる')}
            </button>
          )}
          <button className="btn gold" disabled={!name.trim() || !!local || sent || !server.ready}>
            {sent ? t('確かめています') : t('決定')}
          </button>
        </div>
      </form>
    </div>
  );
}
