import { useEffect, useState } from 'react';
import type { Account, ContactKind } from '@three-rules/protocol';
import { CONTACT_KINDS, CONTACT_MAX, PLACEMENT_GAMES } from '@three-rules/protocol';
import { Badge } from '../components/Emblem';
import { GoogleButton } from '../components/GoogleButton';
import { NameSheet } from '../components/NameSheet';
import { PageHead } from '../components/PageHead';
import { ProfileEditor } from '../components/ProfileEditor';
import { LANGS, getLang, nameOf, setLang, t } from '../i18n';
import { legalUrl } from '../legal';
import { type GameServer, ONLINE } from '../online/useServer';
import { setSound, soundOn } from '../sound';

interface Props {
  profile: Account;
  server: GameServer;
  onProfile: (p: Account) => void;
  onAdmin: () => void;
  onBack: () => void;
}

export function SettingsScreen({ profile, server, onProfile, onAdmin, onBack }: Props) {
  const [sound, setSoundState] = useState(soundOn);
  const [sheet, setSheet] = useState<'rename' | 'contact' | 'delete' | null>(null);
  const member = profile.kind === 'member';
  return (
    <div className="page settings">
      <PageHead title={t('設定')} onBack={onBack} />
      {ONLINE && (
        <section className="panel account">
          <h2 className="rule-line">{t('アカウント')}</h2>
          {member ? (
            <>
              <div className="account-who">
                <strong>{nameOf(profile.name)}</strong>
                <Badge profile={profile} />
              </div>
              <button className="item" onClick={() => setSheet('rename')}>
                {t('アカウント名を変える')}
              </button>
              <button className="item" onClick={() => void server.signOut()}>
                {t('ログアウト')}
              </button>
            </>
          ) : (
            <>
              <p>
                {t(
                  'いまはゲストです。Googleでログインすると、アカウント名を決めて、クラスとレーティングが付く対戦ができます。ほかの端末でも、同じアカウントで遊べます。',
                )}
              </p>
              <p className="hint">
                {t(
                  'ゲストのあいだの成績は、ログインしたアカウントに引き継ぎます。クラスは、ログインしてからの{n}局の認定戦で決まります。',
                  {
                    n: PLACEMENT_GAMES,
                  },
                )}
              </p>
              {server.googleId ? (
                <>
                  <GoogleButton clientId={server.googleId} onCredential={server.signIn} />
                  <p className="hint consent">
                    {t('ログインすると、')}
                    <a href={legalUrl('terms')} target="_blank" rel="noopener">
                      {t('利用規約')}
                    </a>
                    {t('と')}
                    <a href={legalUrl('privacy')} target="_blank" rel="noopener">
                      {t('プライバシーポリシー')}
                    </a>
                    {t('に同意したものとします。')}
                  </p>
                </>
              ) : (
                <p className="hint">{server.ready ? t('ログインは準備中です') : t('サーバーにつないでいます')}</p>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel">
        <ProfileEditor seat="me" profile={profile} onChange={onProfile} nameEditable={!ONLINE} />
      </section>
      <section className="panel">
        <button
          className="item"
          role="switch"
          aria-checked={sound}
          onClick={() => {
            setSound(!sound);
            setSoundState(!sound);
          }}
        >
          {t('効果音')}
          <b>{sound ? t('オン') : t('オフ')}</b>
        </button>
        <div className="item langs" role="radiogroup" aria-label={t('言語')}>
          <span>{t('言語')} / Language</span>
          <span className="btn-row">
            {LANGS.map((l) => (
              <button
                key={l.id}
                role="radio"
                aria-checked={getLang() === l.id}
                className={`btn small${getLang() === l.id ? ' on' : ''}`}
                onClick={() => getLang() !== l.id && setLang(l.id)}
              >
                {l.label}
              </button>
            ))}
          </span>
        </div>
      </section>
      <section className="panel">
        {ONLINE && (
          <button className="item" onClick={() => setSheet('contact')}>
            {t('お問い合わせ・不具合の報告')}
          </button>
        )}
        <a className="item" href={legalUrl('terms')} target="_blank" rel="noopener">
          {t('利用規約')}
        </a>
        <a className="item" href={legalUrl('privacy')} target="_blank" rel="noopener">
          {t('プライバシーポリシー')}
        </a>
        {ONLINE && profile.admin && (
          <button className="item" onClick={onAdmin}>
            {t('運営の画面')}
          </button>
        )}
        {ONLINE && (
          <button className="item danger" onClick={() => setSheet('delete')}>
            {t('アカウントを削除する')}
          </button>
        )}
      </section>
      {sheet === 'rename' && <NameSheet server={server} current={profile.name} onClose={() => setSheet(null)} />}
      {sheet === 'contact' && <ContactSheet server={server} onClose={() => setSheet(null)} />}
      {sheet === 'delete' && <DeleteSheet server={server} member={member} onClose={() => setSheet(null)} />}
    </div>
  );
}

export const CONTACT_LABEL: Record<ContactKind, string> = {
  bug: '不具合の報告',
  name: '名前や行いの通報',
  delete: 'アカウント削除の相談',
  idea: 'ご意見・ご要望',
  other: 'そのほか',
};

/** お問い合わせ。返事がほしい人だけ、連絡先を書いてもらう */
function ContactSheet({ server, onClose }: { server: GameServer; onClose: () => void }) {
  const [kind, setKind] = useState<ContactKind>('bug');
  const [body, setBody] = useState('');
  const [reply, setReply] = useState('');
  const [sent, setSent] = useState(false);
  const answer = server.contacted;
  const done = sent && answer?.error === null;
  return (
    <div className="backdrop top">
      <form
        className="panel sheet contact-sheet"
        onSubmit={(e) => {
          e.preventDefault();
          setSent(true);
          server.contact(kind, body, reply);
        }}
      >
        <h2>{t('お問い合わせ')}</h2>
        {done ? (
          <p>{t('受け付けました。ありがとうございます。返事が必要なものは、書いていただいた連絡先にお送りします。')}</p>
        ) : (
          <>
            <select value={kind} onChange={(e) => setKind(e.target.value as ContactKind)} aria-label={t('種類')}>
              {CONTACT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(CONTACT_LABEL[k])}
                </option>
              ))}
            </select>
            <textarea
              value={body}
              maxLength={CONTACT_MAX}
              rows={6}
              placeholder={t('内容（{n}文字まで）', { n: CONTACT_MAX })}
              aria-label={t('内容')}
              onChange={(e) => setBody(e.target.value)}
            />
            <input
              value={reply}
              maxLength={200}
              type="email"
              autoComplete="email"
              placeholder={t('返事がほしいときは、メールアドレス（任意）')}
              aria-label={t('返事の宛先')}
              onChange={(e) => setReply(e.target.value)}
            />
            <p className="hint">
              {t('書いていただいた内容は、')}
              <a href={legalUrl('privacy')} target="_blank" rel="noopener">
                {t('プライバシーポリシー')}
              </a>
              {t('に沿って扱います。')}
            </p>
            {sent && answer?.error && <p className="name-note">{t(answer.error)}</p>}
          </>
        )}
        <div className="btn-row">
          <button type="button" className="btn" onClick={onClose}>
            {t('閉じる')}
          </button>
          {!done && (
            <button className="btn gold" disabled={!body.trim() || !server.ready || (sent && !answer)}>
              {t('送る')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/** アカウントを消す。もう一度確かめてから */
function DeleteSheet({ server, member, onClose }: { server: GameServer; member: boolean; onClose: () => void }) {
  const [sure, setSure] = useState(false);
  const [sent, setSent] = useState(false);
  const { error } = server;
  useEffect(() => {
    if (error) setSent(false);
  }, [error]);
  return (
    <div className="backdrop top">
      <div className="panel sheet">
        <h2>{t('アカウントを削除する')}</h2>
        <p>
          {member
            ? t('アカウント名、レーティング、クラス、対局の記録、Googleとのつながりを消します。元には戻せません。')
            : t('このゲストの対局の記録を消します。元には戻せません。')}
        </p>
        <p className="hint">
          {t('対局した相手の記録には、「退会したプレイヤー」として残ります。消したあとは、新しいゲストとして遊べます。')}
        </p>
        <label className="check">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          {t('元に戻せないことを確かめました')}
        </label>
        <div className="btn-row">
          <button className="btn" onClick={onClose}>
            {t('やめる')}
          </button>
          <button
            className="btn red"
            disabled={!sure || sent || !server.ready}
            onClick={() => {
              setSent(true);
              server.deleteAccount();
            }}
          >
            {sent ? t('削除しています') : t('削除する')}
          </button>
        </div>
      </div>
    </div>
  );
}
