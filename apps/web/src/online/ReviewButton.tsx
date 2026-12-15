import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GameState } from '@three-rules/engine';
import type { AiStudy, BetaReply } from '@three-rules/protocol';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import type { GameServer } from './useServer';

function Rating({ title, value, change }: { title: string; value: number | null; change: (v: number | null) => void }) {
  return (
    <div className="trial-score" role="group" aria-label={title}>
      <span>{title}</span>
      <div>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => change(value === n ? null : n)}>{n}</button>
        ))}
      </div>
    </div>
  );
}

/** 一つの棋譜に各色一つ。回答しない操作を 0 点や否定の回答として送らない。 */
export function ReviewButton({ state, at, server, study }: { state: GameState; at: number; server: GameServer; study?: AiStudy }) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [late, setLate] = useState(false);
  const [reply, setReply] = useState<BetaReply>(() => ({
    settled: null, behind: null, enjoyed: null, options: null, specialty: null,
    changes: state.log.filter((l) => l.change).map(({ ply }) => ({ ply, surprise: null, clear: null })),
  }));
  const saved = study ? (server.aiSaved?.id === at ? server.aiSaved : null)
    : server.betaSaved?.at === at ? server.betaSaved : null;
  useEffect(() => {
    if (saved || !server.ready) setSending(false);
    if (saved?.ok) setOpen(false);
    if (!sending) return;
    const timer = setTimeout(() => { setSending(false); setLate(true); }, 6000);
    return () => clearTimeout(timer);
  }, [saved, server.ready, sending]);
  if (saved?.ok) return <p className="muted" role="status">{study
    ? t('この1局を受け取りました。ありがとうございます') : t('感想を受け取りました。ありがとうございます')}</p>;
  const fill = (args: Partial<BetaReply>) => setReply((old) => ({ ...old, ...args }));
  const rate = (ply: number, key: 'clear' | 'surprise' | 'understood') => (v: number | null) => {
    fill({ changes: reply.changes.map((c) => c.ply === ply ? { ...c, [key]: v } : c) });
  };
  const answered = reply.settled !== null || reply.behind !== null || reply.enjoyed !== null ||
    reply.options !== null || reply.specialty !== null || reply.changes.some((c) => c.surprise !== null || c.clear !== null || c.understood != null);
  const ready = server.ready && !sending && (study || answered);
  return <>
    <button className="btn" onClick={() => setOpen(true)}>{study ? t('棋譜を提供（任意）') : t('感想を残す（任意）')}</button>
    {open && createPortal(
      <div className="backdrop top trial-overlay">
        <div className="panel sheet trial-review" role="dialog" aria-modal="true" aria-label={t('対局の振り返り')}>
          <h2>{t('対局の振り返り')}</h2>
          {study ? <>
            <strong>AI {study.model} · {study.sims}　{MODE_LABEL[study.start]}　{t('{n}手', {n:state.log.length})}</strong>
            <p className="hint">{t('下の送信ボタンを押すと、この1局の棋譜と結果、手ごとの時間、中断の有無、対局条件をプレイヤー番号にひも付けて運営に送ります。ルールとAIの改善に使い、ほかの人には表示しません。')}</p>
            <p className="hint">{t('感想は空欄でも送れます。閉じるだけなら何も送りません。')}</p>
          </> : <p className="hint">{t('一つだけでも送れます。相手には表示されません。')}</p>}
          <p className="hint">{t('1 は「まったく」、5 は「とても」。もう一度押すと取り消せます。')}</p>
          <strong>{t('最後のルール　{mode}', { mode: MODE_LABEL[state.mode] })}</strong>
          <Rating title={t('最後のルールを指すのは楽しかった')} value={reply.enjoyed} change={(enjoyed) => fill({ enjoyed })} />
          <Rating title={t('試したい手が複数あった')} value={reply.options} change={(options) => fill({ options })} />
          <label>
            {t('最後のルールに入ったとき')}
            <select value={reply.behind === null ? '' : String(reply.behind)}
              onChange={(e) => fill({ behind: e.target.value === '' ? null : e.target.value === 'true' })}>
              <option value="">{t('分からない・未回答')}</option>
              <option value="true">{t('自分が劣勢だった')}</option>
              <option value="false">{t('互角か自分が優勢だった')}</option>
            </select>
          </label>
          <label>
            {t('最後に「もう勝負は決まった」と思った手')}
            <select value={reply.settled ?? ''} onChange={(e) => fill({ settled: e.target.value === '' ? null : Number(e.target.value), prediction: undefined })}>
              <option value="">{t('分からない・未回答')}</option>
              <option value="0">{t('最後まで分からなかった')}</option>
              {state.log.map((l) => <option key={l.ply} value={l.ply}>
                {t('{n}手目', { n: l.ply })} {COLOR_LABEL[l.color]} {t(l.text)} {l.change ? '→ ' + MODE_LABEL[l.change.to] : ''}
              </option>)}
            </select>
          </label>
          {!!reply.settled && <label>
            {t('その時に予想した結果')}
            <select value={reply.prediction ?? ''} onChange={(e) => fill({ prediction: e.target.value as BetaReply['prediction'] || undefined })}>
              <option value="">{t('未回答')}</option>
              <option value="W">{t('白の勝ち')}</option>
              <option value="B">{t('黒の勝ち')}</option>
              <option value="draw">{t('引き分け')}</option>
            </select>
          </label>}
          {reply.changes.map((c, i) => (
            <section key={c.ply}>
              <strong>{t('{n}手目', { n: c.ply })}　{MODE_LABEL[state.modes[i]!]} → {MODE_LABEL[state.modes[i + 1]!]}</strong>
              <Rating title={t('変わった直後の展開に驚いた')} value={c.surprise} change={rate(c.ply, 'surprise')} />
              <Rating title={t('数手進むと、変えた狙いに納得できた')} value={c.clear} change={rate(c.ply, 'clear')} />
              <label>
                {t('切り替えの意味が分かったのは？')}
                <select value={c.understood ?? ''} onChange={(e) => rate(c.ply,'understood')(e.target.value === '' ? null : Number(e.target.value))}>
                  <option value="">{t('未回答')}</option>
                  <option value="-1">{t('最後まで分からなかった')}</option>
                  <option value="0">{t('直後')}</option>
                  {[1,2,3,4,5,6].filter((n) => n+c.ply <= state.log.length).map((n) => <option key={n} value={n}>
                    {n === 6 ? t('6手以上あと') : t('{n}手あと', { n })}
                  </option>)}
                </select>
              </label>
            </section>
          ))}
          <label>
            {t('得意なゲーム')}
            <select value={reply.specialty ?? ''} onChange={(e) => fill({ specialty: e.target.value as BetaReply['specialty'] || null })}>
              <option value="">{t('未回答')}</option>
              {Object.entries(MODE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              <option value="mixed">{t('複数・同じくらい')}</option>
              <option value="new">{t('どれも初めてに近い')}</option>
            </select>
          </label>
          {(!server.ready || saved || late) && <p role="alert">{t('送信を確認できません。閉じても対局結果は残ります。')}</p>}
          <div className="btn-row">
            <button className="btn" onClick={() => setOpen(false)}>{t('閉じる')}</button>
            <button className="btn gold" disabled={!ready} onClick={() => {
              setSending(true); setLate(false);
              if (study) server.shareAI(at, answered ? { ...study, reply } : study);
              else server.betaReply(at, reply);
            }}>{sending ? t('送っています') : study ? t('この1局を送る') : t('感想を送る')}</button>
          </div>
        </div>
      </div>, document.getElementById('root')!,
    )}
  </>;
}
