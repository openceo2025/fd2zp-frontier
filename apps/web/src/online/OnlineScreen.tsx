import { useEffect, useState } from 'react';
import type { Color } from '@three-rules/engine';
import { MODES, opposite } from '@three-rules/engine';
import { DEFAULT_TIME_CONTROL, TIME_CONTROLS } from '@three-rules/protocol';
import { BOARD_ART } from '../art';
import { GameScreen } from '../game/GameScreen';
import { COLOR_LABEL, MODE_LABEL } from '../labels';
import { ONLINE_OPPONENT, type Profile } from '../profile';
import { useOnline, useOnlineClocks } from './useOnline';

const codeFromLink = () => /^#([A-Z0-9]{5})$/i.exec(location.hash)?.[1]?.toUpperCase() ?? '';

interface Props {
  profile: Profile;
  onExit: () => void;
  onRules: () => void;
}

export function OnlineScreen({ profile, onExit, onRules }: Props) {
  const online = useOnline();
  const { match, error, busy } = online;
  const clocks = useOnlineClocks(match);
  const [tc, setTc] = useState(DEFAULT_TIME_CONTROL);
  const [code, setCode] = useState(codeFromLink);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (match) history.replaceState(null, '', location.pathname);
  }, [match]);

  const exit = () => {
    online.leave();
    onExit();
  };

  if (match && (match.running || match.state.result)) {
    const notice = !online.connected
      ? '接続が切れました。つなぎ直しています'
      : match.running && !match.opponentOnline
        ? '相手の接続が切れています'
        : null;
    return (
      <GameScreen
        state={match.state}
        me={match.me}
        players={{ [match.me]: profile, [opposite(match.me)]: ONLINE_OPPONENT } as Record<Color, Profile>}
        clocks={clocks}
        tc={match.tc}
        notice={match.state.result ? null : notice}
        onTurn={online.turn}
        onResign={online.resign}
        onExit={exit}
        onRules={onRules}
      />
    );
  }

  if (match) {
    const link = `${location.origin}${location.pathname}#${match.code}`;
    return (
      <div className="page lobby">
        <section className="panel">
          <h1>相手を待っています</h1>
          <p>この合言葉を相手に伝えてください。</p>
          <div className="code">{match.code}</div>
          <button
            className="btn gold"
            onClick={() => {
              navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false));
            }}
          >
            {copied ? 'コピーしました' : '招待リンクをコピー'}
          </button>
          <p>
            {MODE_LABEL[match.state.mode]}で開始。あなたは{COLOR_LABEL[match.me]}（先手）です。
          </p>
        </section>
        <button className="btn" onClick={exit}>
          やめる
        </button>
      </div>
    );
  }

  return (
    <div className="page lobby">
      <h1>友だちとオンライン対戦</h1>
      {error && <p className="error">{error}</p>}

      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          online.join(code);
        }}
      >
        <h2>合言葉で参加（後手）</h2>
        <div className="btn-row">
          <input
            id="join-code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))}
            placeholder="5文字"
            aria-label="合言葉"
            autoCapitalize="characters"
            autoComplete="off"
          />
          <button className="btn gold" disabled={code.length !== 5 || busy}>
            参加
          </button>
        </div>
      </form>

      <section className="panel">
        <h2>対局を作る（先手）</h2>
        <div className="btn-row times" role="radiogroup" aria-label="持ち時間">
          {TIME_CONTROLS.map((t) => (
            <button
              key={t.main}
              role="radio"
              aria-checked={t.tc.base === tc.base}
              className={`btn${t.tc.base === tc.base ? ' on' : ''}`}
              onClick={() => setTc(t.tc)}
            >
              {t.main}
              <small>{t.sub}</small>
            </button>
          ))}
        </div>
        <div className="starts">
          {MODES.map((m) => (
            <button key={m} className="start" disabled={busy} onClick={() => online.create(m, tc)}>
              <span className="start-art" style={{ backgroundImage: `url("${BOARD_ART[m]}")` }} />
              <strong>{MODE_LABEL[m]}</strong>
            </button>
          ))}
        </div>
      </section>

      <button className="btn" onClick={exit}>
        トップへ
      </button>
    </div>
  );
}
