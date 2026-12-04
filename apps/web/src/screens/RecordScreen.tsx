import { useState } from 'react';
import { MODES, opposite } from '@three-rules/engine';
import { avatarSrc } from '../avatars';
import { ModeIcon } from '../components/ModeIcon';
import { PageHead } from '../components/PageHead';
import { MODE_LABEL, REASON_LABEL } from '../labels';
import type { Profile } from '../profile';
import { type GameRecord, type Outcome, loadRecords, outcomeOf, tally } from '../records';

const OUTCOME: Record<Outcome, string> = { win: '勝', loss: '負', draw: '分' };
const day = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });

interface Props {
  profile: Profile;
  onOpen: (r: GameRecord) => void;
  onBack: () => void;
}

export function RecordScreen({ profile, onOpen, onBack }: Props) {
  const [records] = useState(loadRecords);
  const all = tally(records);
  return (
    <div className="page record">
      <PageHead title="成績" onBack={onBack} />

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
            <dd>{all.rate === null ? '−' : `${all.rate}%`}</dd>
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
            {MODES.map((m) => {
              const t = tally(records.filter((r) => r.result.mode === m));
              return (
                <tr key={m}>
                  <th scope="row">
                    <ModeIcon mode={m} />
                    {MODE_LABEL[m]}
                  </th>
                  <td>
                    {t.win}勝 {t.loss}敗 {t.draw}分
                  </td>
                  <td>{t.rate === null ? '−' : `${t.rate}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <h2 className="rule-line">対局の記録</h2>
      {records.length === 0 && <p className="muted empty">対局が終わると、ここから棋譜を見られます。</p>}
      <ol className="games">
        {records.map((r) => {
          const o = outcomeOf(r);
          const rival = r.players[opposite(r.me)];
          return (
            <li key={r.at}>
              <button onClick={() => onOpen(r)}>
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
        })}
      </ol>
    </div>
  );
}
