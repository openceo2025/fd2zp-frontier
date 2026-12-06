// 運営の画面。運営する人（日本語で使う）だけが開くので、言葉は訳さない。
// 通報とお問い合わせを見て対応し、アカウントを探して名前を戻したり止めたりする。

import { useEffect, useState } from 'react';
import type { AdminPlayer, ContactKind, ReportReason } from '@three-rules/protocol';
import { opposite } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import type { GameServer } from '../online/useServer';

const when = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const REASON: Record<ReportReason, string> = { name: '名前', stall: '時間稼ぎ', other: 'そのほか' };
const KIND: Record<ContactKind, string> = { bug: '不具合', name: '通報', delete: '削除', idea: '要望', other: 'そのほか' };

export function AdminScreen({ server, onBack }: { server: GameServer; onBack: () => void }) {
  const { ready, admin, adminDo } = server;
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<AdminPlayer | null>(null);
  useEffect(() => {
    if (ready) adminDo({ op: 'overview' });
  }, [ready]);

  const actions = (p: AdminPlayer) => (
    <span className="btn-row">
      <button className="btn small" onClick={() => adminDo({ op: 'rename', id: p.id })} disabled={p.kind !== 'member'}>
        名前を戻す
      </button>
      <button className={`btn small${p.banned ? '' : ' red'}`} onClick={() => adminDo({ op: 'ban', id: p.id, on: !p.banned })}>
        {p.banned ? '止めるのをやめる' : '止める'}
      </button>
      <button
        className="btn small"
        onClick={() => {
          setPicked(p);
          adminDo({ op: 'games', id: p.id });
        }}
      >
        対局
      </button>
    </span>
  );
  const who = (p: AdminPlayer) => (
    <span className="admin-who">
      <strong>{p.name}</strong>
      <small>
        {p.kind === 'member' ? `登録 ${p.rating}・${p.games}局` : 'ゲスト'}
        {!p.named && p.kind === 'member' && '・名前未決定'}
        {p.banned && '・停止中'}
        {p.strikes > 0 && `・途中で抜けた${p.strikes}回`}・最終 {when.format(p.seen)}
      </small>
    </span>
  );

  if (!admin) {
    return (
      <div className="page admin">
        <PageHead title="運営" onBack={onBack} />
        <p className="muted">{ready ? '読み込んでいます' : 'サーバーにつないでいます'}</p>
      </div>
    );
  }
  const { stats } = admin;
  return (
    <div className="page admin">
      <PageHead title="運営" onBack={onBack} />
      <section className="panel">
        <h2 className="rule-line">いま</h2>
        <p>
          つないでいる人 {stats.online}・対局中 {stats.playing}・アカウント {stats.players}（登録 {stats.members}）・対局{' '}
          {stats.games}（24時間 {stats.today}）
        </p>
        <button className="btn small" onClick={() => adminDo({ op: 'overview' })}>
          読み直す
        </button>
      </section>

      <section className="panel">
        <h2 className="rule-line">通報（{admin.reports.length}）</h2>
        {admin.reports.length === 0 && <p className="muted">ありません</p>}
        <ul className="admin-list">
          {admin.reports.map((r) => (
            <li key={r.id}>
              {who(r.target)}
              <small>
                {REASON[r.reason]}・{r.by} から・{when.format(r.at)}
              </small>
              {actions(r.target)}
              <button className="btn small" onClick={() => adminDo({ op: 'done', kind: 'report', id: r.id })}>
                対応済み
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2 className="rule-line">お問い合わせ（{admin.inquiries.length}）</h2>
        {admin.inquiries.length === 0 && <p className="muted">ありません</p>}
        <ul className="admin-list">
          {admin.inquiries.map((m) => (
            <li key={m.id}>
              <strong>
                {KIND[m.kind]}・{m.from}
              </strong>
              <small>
                {when.format(m.at)}
                {m.reply && `・返事先 ${m.reply}`}
              </small>
              <p className="admin-body">{m.body}</p>
              <button className="btn small" onClick={() => adminDo({ op: 'done', kind: 'inquiry', id: m.id })}>
                対応済み
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2 className="rule-line">アカウントを探す</h2>
        <form
          className="btn-row"
          onSubmit={(e) => {
            e.preventDefault();
            adminDo({ op: 'find', q });
          }}
        >
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前" aria-label="名前" />
          <button className="btn gold">探す</button>
        </form>
        <ul className="admin-list">
          {admin.found.map((p) => (
            <li key={p.id}>
              {who(p)}
              {actions(p)}
            </li>
          ))}
        </ul>
        {picked && admin.games && (
          <>
            <h3>{picked.name} の対局（新しい順）</h3>
            {admin.games.length === 0 && <p className="muted">ありません</p>}
            <ul className="admin-list">
              {admin.games.map((g) => (
                <li key={g.at}>
                  <small>
                    {when.format(g.at)}・相手 {g.players[opposite(g.me)].name}・
                    {g.result.winner === null ? '引き分け' : g.result.winner === g.me ? '勝ち' : '負け'}・{g.result.reason}・
                    {g.turns.length}手
                  </small>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel">
        <h2 className="rule-line">画面のエラー（新しい30件）</h2>
        {admin.errors.length === 0 && <p className="muted">ありません</p>}
        <ul className="admin-list">
          {admin.errors.map((e, i) => (
            <li key={i}>
              <small>
                {when.format(e.at)}・{e.where}
              </small>
              <code>{e.message}</code>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
