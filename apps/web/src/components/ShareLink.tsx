import { useState } from 'react';
import { t } from '../i18n';
import type { PuzzleId } from '../study/puzzles';

type Link = { path: './cup.html' | `./?puzzle=${PuzzleId}`; label: string; title: string } | { invite: string };

/** 公開ページに合言葉・計測パラメータを含めない。招待リンクのみ合言葉を使う。 */
export function ShareLink(props: Link) {
  const privateLink = 'invite' in props;
  const { path, label, title } = privateLink
    ? { path: './#' + props.invite, label: t('招待リンクを送る'), title: document.title }
    : props;
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const url = new URL(path, location.href).href;
  async function share() {
    setStatus('idle');
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }
  return <div className="public-link">
    <button className={privateLink ? 'btn gold' : 'text-btn'} onClick={share}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <path d="M9 10.5l6-4m-6 7 6 4" />
        <circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/>
      </svg>
      <span aria-live="polite">{status === 'copied' ? t('リンクをコピーしました') : label}</span>
    </button>
    {status === 'manual' && <input readOnly value={url} aria-label={t('共有するリンク')}
      autoFocus onFocus={e => e.target.select()} onClick={e => e.currentTarget.select()} />}
  </div>;
}
