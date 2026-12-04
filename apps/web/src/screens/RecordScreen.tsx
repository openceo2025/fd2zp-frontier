import { useEffect, useState } from 'react';
import { MODES, opposite } from '@three-rules/engine';
import type { Account, GameRecord, Outcome, Tally } from '@three-rules/protocol';
import { avatarSrc } from '../avatars';
import { ModeIcon } from '../components/ModeIcon';
import { PageHead } from '../components/PageHead';
import { MODE_LABEL, REASON_LABEL } from '../labels';
import { type GameServer, ONLINE } from '../online/useServer';
import { loadRecords, outcomeOf, winRate } from '../records';
import { ReplayScreen } from './ReplayScreen';

const OUTCOME: Record<Outcome, string> = { win: '勝', loss: '負', draw: '分' };
const day = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const NONE = { win: 0, loss: 0, draw: 0 };

interface Props {
  profile: Account;
  server: GameServer;
  onBack: () => void;
}

export function RecordScreen({ profile, server, onBack }: Props) {
  const { ready, games, loadGames } = server;
  const [local] = useState(loadRecords);
  const [tab, setTab] = useState<'online' | 'local'>(ONLINE ? 'online' : 'local');
  const [shown, setShown] = useState<GameRecord | null>(null);
  useEffect(() => {
    if (ready) loadGames();
  }, [ready]);

  const list = tab === 'online' ? games?.list : local;
  return (
    <>
      <div className="page record">
        <PageHead title="成績" onBack={onBack} />
        {ONLINE && local.length > 0 && (
          <div className="btn-row tabs" role="tablist">
            {(['online', 'local'] as const).map((id) => (
              <button key={id} role="tab" aria-selected={tab === id} className={`btn${tab === id ? ' on' : ''}`} onClick={() => setTab(id)}>
                {id === 'online' ? 'オンライン' : 'CPU・1台で2人'}
              </button>
            ))}
          </div>
        )}
        {tab === 'online' && <Summary profile={profile} tally={games?.tally} />}

        <h2 className="rule-line">対局の記録</h2>
        {!list?.length && (
          <p className="muted empty">{list ? '対局が終わると、ここから棋譜を見られます。' : 'サーバーにつないでいます。'}</p>
        )}
        <ol className="games">
          {list?.map((r) => (
            <GameRow key={r.at} record={r} onOpen={() => setShown(r)} />
          ))}
        </ol>
        {tab === 'online' && games?.more && (
          <button className="btn" onClick={() => loadGames(games.list.at(-1)!.at)}>
            もっと見る
          </button>
        )}
      </div>
      {shown && (
        <div className="cover">
          <ReplayScreen record={shown} onBack={() => setShown(null)} />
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
          <strong>{profile.name}</strong>
          <span className="rank">{profile.rank}</span>
        </div>
        <dl>
          <div>
            <dt>レーティング</dt>
            <dd>{profile.rating}</dd>
          </div>
          <div>
            <dt>勝率</dt>
            <dd>{winRate(all)}</dd>
          </div>
        </dl>
        <p>
          {all.win}勝 {all.loss}敗 {all.draw}分
        </p>
      </section>

      <section className="panel by-mode">
        <h2 className="rule-line">決着したルール</h2>
        <table>
          <tbody>
            {MODES.map((m, i) => (
              <tr key={m}>
                <th scope="row">
                  <ModeIcon mode={m} />
                  {MODE_LABEL[m]}
                </th>
                <td>
                  {rows[i]!.win}勝 {rows[i]!.loss}敗 {rows[i]!.draw}分
                </td>
                <td>{winRate(rows[i]!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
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
          <strong>{rival.name}</strong>
          <small>
            {REASON_LABEL[r.result.reason]}・{r.turns.length}手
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
