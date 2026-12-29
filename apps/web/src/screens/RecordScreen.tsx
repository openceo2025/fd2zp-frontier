import { useEffect, useState } from 'react';
import { MODES, OFFICIAL_ID, opposite } from '@three-rules/engine';
import type { Account, GameRecord, Outcome, Tally } from '@three-rules/protocol';
import { PLACEMENT_GAMES, TIERS, seasonOf, seasonSpan, tierOf } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { Badge, Emblem, tierLabel, tierName } from '../components/Emblem';
import { ModeIcon } from '../components/ModeIcon';
import { PageHead } from '../components/PageHead';
import { MODE_LABEL, REASON_LABEL } from '../labels';
import { type GameServer, ONLINE } from '../online/useServer';
import { loadRecords, outcomeOf, winRate } from '../records';
import { ReplayScreen } from './ReplayScreen';
import { locale, nameOf, t } from '../i18n';

const OUTCOME: Record<Outcome, string> = { win: t('勝'), loss: t('負'), draw: t('分') };
const day = new Intl.DateTimeFormat(locale(), { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const NONE = { win: 0, loss: 0, draw: 0 };

interface Props {
  profile: Account;
  server: GameServer;
  onBack: () => void;
}

export function RecordScreen({ profile, server, onBack }: Props) {
  const { ready, games, loadGames } = server;
  const [local] = useState(loadRecords);
  const [tab, setTab] = useState<'online' | 'ranking' | 'local'>(ONLINE ? 'online' : 'local');
  const [shown, setShown] = useState<GameRecord | null>(null);
  useEffect(() => {
    if (ready) loadGames();
  }, [ready]);
  useEffect(() => {
    if (ready && tab === 'ranking') server.loadRanking();
  }, [ready, tab]);
  const tabs = ONLINE ? (local.length > 0 ? (['online', 'ranking', 'local'] as const) : (['online', 'ranking'] as const)) : [];
  const TAB_LABEL = { online: t('オンライン'), ranking: t('ランキング'), local: t('CPU・1台で2人') };

  const list = tab === 'online' ? games?.list : local;
  return (
    <>
      <div className="page record" inert={!!shown} aria-hidden={!!shown}>
        <PageHead title={t('成績')} onBack={onBack} />
        {tabs.length > 1 && (
          <div className="btn-row tabs" role="tablist">
            {tabs.map((id) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                className={`btn${tab === id ? ' on' : ''}`}
                onClick={() => setTab(id)}
              >
                {TAB_LABEL[id]}
              </button>
            ))}
          </div>
        )}
        {tab === 'ranking' ? (
          <Ranking server={server} profile={profile} />
        ) : (
          <>
            {tab === 'online' && <Summary profile={profile} tally={games?.tally} />}

            <h2 className="rule-line">{t('対局の記録')}</h2>
            {!list?.length && (
              <p className="muted empty">
                {list ? t('対局が終わると、ここから棋譜を見られます。') : t('サーバーにつないでいます。')}
              </p>
            )}
            <ol className="games">
              {list?.map((r) => (
                <GameRow key={r.at} record={r} onOpen={() => setShown(r)} />
              ))}
            </ol>
            {tab === 'online' && games?.more && (
              <button className="btn" onClick={() => loadGames(games.list.at(-1)!.at)}>
                {t('もっと見る')}
              </button>
            )}
            {tab === 'online' && <Tiers profile={profile} />}
          </>
        )}
      </div>
      {shown && (
        <div className="cover">
          <ReplayScreen record={shown} profile={profile} onBack={() => setShown(null)} />
        </div>
      )}
    </>
  );
}

function Summary({ profile, tally }: { profile: Account; tally?: Tally }) {
  const rows = MODES.map((m) => tally?.[m] ?? NONE);
  const all = rows.reduce((a, b) => ({ win: a.win + b.win, loss: a.loss + b.loss, draw: a.draw + b.draw }));
  return (
    <>
      <section className="panel summary">
        <img className="face" src={avatarSrc(profile.face)} alt="" />
        <div>
          <strong>{nameOf(profile.name)}</strong>
          <Badge profile={profile} />
          {profile.peak !== null && (
            <small className="peak">{t('今シーズンの最高: {tier}', { tier: tierLabel(tierOf(profile.peak)) })}</small>
          )}
        </div>
        <dl>
          <div>
            <dt>{t('レーティング')}</dt>
            <dd>{profile.rating !== null && profile.games >= PLACEMENT_GAMES ? profile.rating : '−'}</dd>
          </div>
          <div>
            <dt>{t('勝率')}</dt>
            <dd>{winRate(all)}</dd>
          </div>
        </dl>
        <p>{t('{w}勝 {l}敗 {d}分', { w: all.win, l: all.loss, d: all.draw })}</p>
      </section>

      <section className="panel by-mode">
        <h2 className="rule-line">{t('決着したルール')}</h2>
        <table>
          <tbody>
            {MODES.map((m, i) => (
              <tr key={m}>
                <th scope="row">
                  <ModeIcon mode={m} />
                  {MODE_LABEL[m]}
                </th>
                <td>{t('{w}勝 {l}敗 {d}分', { w: rows[i]!.win, l: rows[i]!.loss, d: rows[i]!.draw })}</td>
                <td>{winRate(rows[i]!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** クラスの一覧。自分のクラスに印を付ける */
function Tiers({ profile }: { profile: Account }) {
  const mine = profile.rating !== null && profile.games >= PLACEMENT_GAMES ? tierOf(profile.rating).id : null;
  return (
    <section className="panel tiers">
      <h2 className="rule-line">{t('クラス')}</h2>
      <p className="hint">
        {t('登録した人どうしで、相手を自動で探した対局だけで決まります。初めの{n}局は認定戦です。', { n: PLACEMENT_GAMES })}
      </p>
      <ol>
        {[...TIERS].reverse().map((tier) => (
          <li key={tier.id} className={tier.id === mine ? 'on' : ''}>
            <Emblem tier={tier.id} />
            <strong>{tierName(tier)}</strong>
            <small>{tier.en}</small>
            <span>{Number.isFinite(tier.from) ? `${tier.from}〜` : ''}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function GameRow({ record: r, onOpen }: { record: GameRecord; onOpen: () => void }) {
  const o = outcomeOf(r);
  const rival = r.players[opposite(r.me)];
  return (
    <li>
      <button onClick={onOpen}>
        <b className={`mark ${o}`}>{OUTCOME[o]}</b>
        <img className="face" src={avatarSrc(rival.face)} alt="" />
        <span className="game-who">
          <strong>{nameOf(rival.name)}</strong>
          <small>
            {r.edition !== OFFICIAL_ID && t('旧棋譜・')}{REASON_LABEL[r.result.reason]}・{t('{n}手', { n: r.turns.length })}
          </small>
        </span>
        <span className="game-when">
          <span>
            {r.modes.map((m) => (
              <ModeIcon key={m} mode={m} />
            ))}
          </span>
          <small>{day.format(r.at)}</small>
        </span>
      </button>
    </li>
  );
}

/** シーズンの名前と期間 */
export function seasonLabel(season: number): string {
  const { from, to } = seasonSpan(season);
  return t('シーズン{n}（{fy}年{fm}月〜{ty}年{tm}月）', { n: season, fy: from.year, fm: from.month, ty: to.year, tm: to.month });
}

/** 認定戦を終えた人の、レーティングの高い順 */
function Ranking({ server, profile }: { server: GameServer; profile: Account }) {
  const { ranking } = server;
  return (
    <section className="panel ranking">
      <h2 className="rule-line">{seasonLabel(ranking?.season ?? seasonOf(Date.now()))}</h2>
      <p className="hint">
        {t('認定戦を終え、90日以内に対局した人の上位100人です。レーティングはシーズンをまたいで引き継ぎます。')}
      </p>
      {ranking && (
        <p className="my-rank">
          {ranking.me !== null
            ? t('あなたは{n}位です', { n: ranking.me })
            : profile.kind === 'member'
              ? t('認定戦を終えると、ランキングに載ります')
              : t('Googleでログインすると、ランキングに載れます')}
        </p>
      )}
      {!ranking && <p className="muted">{t('サーバーにつないでいます。')}</p>}
      {ranking?.list.length === 0 && <p className="muted">{t('まだ誰も載っていません')}</p>}
      <ol className="ranks">
        {ranking?.list.map((r) => (
          <li key={r.rank} className={r.name === profile.name ? 'on' : ''}>
            <b>{r.rank}</b>
            <img className="face" src={avatarSrc(r.face)} alt="" />
            <strong>{nameOf(r.name)}</strong>
            <span className="tier">
              <Emblem tier={tierOf(r.rating).id} />
              {tierLabel(tierOf(r.rating))}
            </span>
            <em>{r.rating}</em>
          </li>
        ))}
      </ol>
    </section>
  );
}
