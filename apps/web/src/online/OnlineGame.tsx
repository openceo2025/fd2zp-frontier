import { useEffect, useState } from 'react';
import type { Color } from '@three-rules/engine';
import { opposite } from '@three-rules/engine';
import type { Profile, ReportReason } from '@three-rules/protocol';
import { DRAW_EVERY, PHRASES, PLACEMENT_GAMES, REPORT_REASONS, tierOf } from '@three-rules/protocol';
import { tierLabel } from '../components/Emblem';
import { GameScreen } from '../game/GameScreen';
import { Opening } from '../game/Opening';
import { nameOf, t } from '../i18n';
import { MODE_LABEL } from '../labels';
import { ReviewButton } from './ReviewButton';
import type { GameServer, Match } from './useServer';

interface Props {
  server: GameServer;
  match: Match;
  /** 次の相手を探す */
  onNext: () => void;
  onExit: () => void;
  onRules: () => void;
}

/** 100ミリ秒ごとに進む時刻 */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/** 送られてきた決まった言葉を、少しのあいだ名前の横に出す */
function useSaid(server: GameServer): Partial<Record<Color, string>> {
  const { said } = server;
  const [shown, setShown] = useState<Partial<Record<Color, string>>>({});
  useEffect(() => {
    // 前の対局で届いたものは出さない
    if (!said || performance.now() - said.at > 4000) return;
    setShown((x) => ({ ...x, [said.color]: t(PHRASES[said.phrase]!) }));
    const id = setTimeout(() => setShown((x) => ({ ...x, [said.color]: undefined })), 4000);
    return () => clearTimeout(id);
  }, [said]);
  return shown;
}

const OFFLINE = '接続が切れました。つなぎ直しています';
export const REPORT_LABEL: Record<ReportReason, string> = {
  name: '名前が不適切',
  stall: '指さずに時間を稼ぐ',
  other: 'そのほかの迷惑な行い',
};

/** 対局の始まり。選ぶ段階では、仮に先手が白の席にいる */
export function OnlineOpening({ server, match }: { server: GameServer; match: Match }) {
  const { me, at, peer } = match;
  const players = match.players as Record<Color, Profile>;
  const now = useNow(true);
  return (
    <Opening
      near={players[me]}
      far={players[opposite(me)]}
      nearFirst={me === 'W'}
      shared={false}
      left={Math.max(0, match.choose! - Math.max(0, now - at))}
      notice={!server.ready ? t(OFFLINE) : peer.away !== null ? t('相手の接続が切れました') : null}
      onChoose={server.choose}
    />
  );
}

function Rematch({ server, match, at }: Pick<Props, 'server' | 'match'> & { at: number }) {
  const { peer, state, me } = match;
  if (!server.ready || peer.away !== null) return <p className="muted">{t('相手は帰りました')}</p>;
  const opening = MODE_LABEL[state.modes[0]!];
  const next = me === state.first ? t('後手') : t('先手');
  const ask = (style: 'reverse' | 'choose' | 'assign' | 'cancel') => server.betaAgain(at, style);
  return (
    <section className="trial-rematch" aria-label={t('再戦の方法')}>
      <span aria-live="polite">
        {peer.reverse ? t('相手は先後を替えて再戦を希望しています')
          : peer.assign ? t('相手は開始と先後の抽選を希望しています')
          : peer.again ? t('相手は通常の再戦を希望しています')
          : peer.requested ? t('相手の返事を待っています')
          : t('両者が同じ再戦を選ぶと始まります')}
      </span>
      <button className={peer.again || peer.assign ? 'btn' : 'btn gold'} aria-pressed={peer.requested === 'reverse'}
        disabled={peer.requested === 'reverse'} onClick={() => ask('reverse')}>
        {t('先後を替えて再戦')}
        <small>{t('{mode}から・あなたが{turn}', { mode: opening, turn: next })}</small>
      </button>
      <button className={peer.again ? 'btn gold' : 'btn'} aria-pressed={peer.requested === 'choose'}
        disabled={peer.requested === 'choose'} onClick={() => ask('choose')}>
        {t('通常の再戦（先手は抽選）')}
      </button>
      <button className={peer.assign ? 'btn gold' : 'btn'} aria-pressed={peer.requested === 'assign'}
        disabled={peer.requested === 'assign'} onClick={() => ask('assign')}>
        {t('開始種目と先後を抽選')}
        <small>{t('βの比較用・合意したらすぐに対局')}</small>
      </button>
      {peer.requested && (
        <button className="text-btn" onClick={() => ask('cancel')}>{t('再戦の申込みを取り消す')}</button>
      )}
    </section>
  );
}

export function OnlineGame({ server, match, onNext, onExit, onRules }: Props) {
  const { me, state, running, peer, after } = match;
  const players = match.players as Record<Color, Profile>;
  const rival = players[opposite(me)];
  const [asked, setAsked] = useState(false);
  const [sheet, setSheet] = useState<'say' | 'report' | 'reported' | null>(null);
  const said = useSaid(server);

  const now = useNow(running);
  const clocks = { ...match.clocks };
  if (running) clocks[state.turn] -= Math.max(0, now - match.at);

  let notice = null;
  if (running && !server.ready) notice = t(OFFLINE);
  else if (running && peer.away !== null) {
    const left = Math.max(0, peer.away - (now - match.peerAt));
    notice = t('相手の接続が切れました（あと{n}秒で勝ち）', { n: Math.ceil(left / 1000) });
  }

  const gone = !server.ready || peer.away !== null;
  const before = players[me];
  const moved = match.rated && after?.rating != null && before.rating !== null;
  const gain = moved ? after.rating! - before.rating! : 0;
  /** クラスが変わった知らせ */
  let promoted = null;
  if (moved && after.games >= PLACEMENT_GAMES) {
    const [was, now] = [tierOf(before.rating!), tierOf(after.rating!)];
    if (before.games < PLACEMENT_GAMES) promoted = t('認定戦が終わりました。{tier}です', { tier: tierLabel(now) });
    else if (was.label !== now.label) {
      promoted = t(after.rating! > before.rating! ? '{tier}に上がりました' : '{tier}に下がりました', { tier: tierLabel(now) });
    }
  }

  /** 前に申し込んでから10手たつまでは、申し込めない（サーバーと同じ決まり） */
  const [drawAt, setDrawAt] = useState(-DRAW_EVERY);
  const canOffer = running && !peer.offered && match.turns >= drawAt + DRAW_EVERY;
  const menu = (
    <>
      {running && (
        <button className="item" onClick={() => setSheet('say')}>
          {t('ひとこと送る')}
        </button>
      )}
      {running && (
        <button
          className="item"
          disabled={!canOffer && !peer.draw}
          onClick={() => {
            setDrawAt(match.turns);
            server.draw();
          }}
        >
          {peer.draw ? t('引き分けを受ける') : peer.offered ? t('引き分けを申し込みました') : t('引き分けを申し込む')}
        </button>
      )}
      <button className="item" onClick={() => setSheet('report')}>
        {t('相手を通報する')}
      </button>
    </>
  );
  const dock = running && peer.draw && (
    <div className="panel" role="dialog" aria-label={t('引き分けの申し込み')}>
      <p>{t('{name}が引き分けを申し込んでいます', { name: nameOf(rival.name) })}</p>
      <div className="btn-row">
        <button className="btn" onClick={server.noDraw}>
          {t('断る')}
        </button>
        <button className="btn gold" onClick={server.draw}>
          {t('引き分けにする')}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <GameScreen
        state={state}
        me={me}
        near={me}
        players={players}
        clocks={clocks}
        tc={match.tc}
        notice={notice}
        onTurn={server.turn}
        onResign={server.resign}
        onExit={state.result ? onExit : undefined}
        onRules={onRules}
        menu={menu}
        dock={dock || null}
        said={said}
      >
        {moved && after.games < PLACEMENT_GAMES && (
          <p className="gain">
            {t('認定戦')}
            <b>
              {after.games}/{PLACEMENT_GAMES}
            </b>
          </p>
        )}
        {moved && after.games >= PLACEMENT_GAMES && (
          <p className="gain">
            {t('レーティング')}
            <b>{after.rating}</b>
            <span>{gain < 0 ? `−${-gain}` : `+${gain}`}</span>
          </p>
        )}
        {promoted && <p className="promoted">{promoted}</p>}
        {!match.rated && <p className="muted">{t('この対局では、レーティングは動きません')}</p>}
        {state.edition && match.studyAt && (!peer.requested || gone) && (
          <ReviewButton key={match.studyAt} at={match.studyAt} state={state} server={server} />
        )}
        {match.rated ? (
          <button className="btn gold" onClick={onNext}>
            {t('次の相手を探す')}
          </button>
        ) : state.edition && match.studyAt ? (
          <Rematch server={server} match={match} at={match.studyAt} />
        ) : (
          <button
            className="btn gold"
            disabled={gone || asked}
            onClick={() => {
              setAsked(true);
              server.again();
            }}
          >
            {gone
              ? t('相手は帰りました')
              : asked
                ? t('相手の返事を待っています')
                : peer.again
                  ? t('もう一度（相手が待っています）')
                  : t('もう一度')}
          </button>
        )}
        <button className="text-btn" onClick={() => setSheet('report')}>
          {t('相手を通報する')}
        </button>
      </GameScreen>
      {sheet && (
        <div className="backdrop top" onClick={() => setSheet(null)}>
          <div className="panel sheet" onClick={(e) => e.stopPropagation()}>
            {sheet === 'say' && (
              <>
                <h2>{t('ひとこと送る')}</h2>
                {PHRASES.map((p, i) => (
                  <button
                    key={p}
                    className="item"
                    onClick={() => {
                      server.say(i);
                      setSheet(null);
                    }}
                  >
                    {t(p)}
                  </button>
                ))}
              </>
            )}
            {sheet === 'report' && (
              <>
                <h2>{t('{name}を通報する', { name: nameOf(rival.name) })}</h2>
                <p className="hint">
                  {t('運営が確かめて、名前を変えさせたり、アカウントを止めたりします。通報したことは相手に知らせません。')}
                </p>
                {REPORT_REASONS.map((r) => (
                  <button
                    key={r}
                    className="item"
                    onClick={() => {
                      server.report(r);
                      setSheet('reported');
                    }}
                  >
                    {t(REPORT_LABEL[r])}
                  </button>
                ))}
              </>
            )}
            {sheet === 'reported' && (
              <>
                <h2>{t('通報')}</h2>
                <p>
                  {server.contacted
                    ? server.contacted.error
                      ? t(server.contacted.error)
                      : t('通報を受け付けました。ありがとうございます')
                    : t('送っています')}
                </p>
              </>
            )}
            <button className="btn" onClick={() => setSheet(null)}>
              {t('閉じる')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** ほかの人の対局を観戦する */
export function WatchGame({
  server,
  match,
  onExit,
  onRules,
}: {
  server: GameServer;
  match: Match;
  onExit: () => void;
  onRules: () => void;
}) {
  const { state, running } = match;
  const players = match.players as Record<Color, Profile>;
  const said = useSaid(server);
  const now = useNow(running);
  const clocks = { ...match.clocks };
  if (running) clocks[state.turn] -= Math.max(0, now - match.at);
  return (
    <GameScreen
      state={state}
      me={null}
      near="W"
      players={players}
      clocks={clocks}
      tc={match.tc}
      notice={!server.ready ? t(OFFLINE) : null}
      onTurn={() => {}}
      onResign={() => {}}
      onExit={onExit}
      onRules={onRules}
      watch
      said={said}
    >
      <p className="muted">{t('観戦した対局です')}</p>
    </GameScreen>
  );
}
