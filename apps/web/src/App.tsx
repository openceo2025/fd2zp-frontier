import { useState } from 'react';
import { BETA_ID } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { NameSheet } from './components/NameSheet';
import { LocalGame } from './game/LocalGame';
import type { Challenge } from './game/lab';
import type { LocalSession } from './hot';
import { OnlineGame, OnlineOpening, WatchGame } from './online/OnlineGame';
import { type Wish, betaLink, inviteCode, useServer } from './online/useServer';
import './trial.css';
import { WaitingScreen } from './online/WaitingScreen';
import { useProfiles } from './profile';
import { BattleScreen } from './screens/BattleScreen';
import { HomeScreen } from './screens/HomeScreen';
import { RecordScreen } from './screens/RecordScreen';
import { RulesScreen } from './screens/RulesScreen';
import { StudyScreen } from './study/StudyScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { AdminScreen } from './screens/AdminScreen';
import { LiveScreen } from './screens/LiveScreen';
import { TutorialScreen } from './screens/TutorialScreen';
import { t } from './i18n';

type Page = 'home' | 'battle' | 'record' | 'settings' | 'admin' | 'live' | 'tutorial' | 'study';
type Screen = { name: Page; exercise?: 'duel' | 'deadline' | 'puzzles' | 'tempo' | 'branches' | 'initial'; problem?: string|null } | { name: 'game'; tc: TimeControl; cpu: boolean; seq: number; resume: LocalSession | null; challenge?: Challenge };

export function App({ resume }: { resume: LocalSession | null }) {
  const exercise = betaLink && !inviteCode && new URLSearchParams(location.search).get('challenge');
  const [screen, setScreen] = useState<Screen>(
    resume ? { name: 'game', tc: resume.tc, cpu: resume.cpu, seq: 0, resume, challenge: resume.challenge }
      : exercise==='6' ? { name:'study', exercise:'initial' }
      : exercise==='5' ? { name:'study', exercise:'branches', problem:new URLSearchParams(location.search).get('problem') }
      : exercise==='3' || exercise==='4' ? { name:'study', exercise:exercise==='3'?'puzzles':'tempo', problem:new URLSearchParams(location.search).get('problem') }
      : exercise==='1' || exercise==='2' ? { name:'study', exercise:exercise==='1' ? 'duel' : 'deadline' }
      : { name: betaLink ? 'battle' : 'home' },
  );
  const [beta, setBeta] = useState(resume ? Boolean(resume.game.edition) : betaLink);
  const edition = beta ? BETA_ID : undefined;
  const localEdition = screen.name === 'game' && screen.resume ? screen.resume.game.edition : edition;
  const [profiles, setProfile] = useProfiles();
  const server = useServer(profiles.me, (me) => setProfile('me', me));
  /** 最後に相手を探したときの条件 */
  const [sought, setSought] = useState<Wish | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const open = (name: Page) => () => setScreen({ name });
  const openRules = () => setRulesOpen(true);
  const startGame = (tc: TimeControl, cpu: boolean, challenge?: Challenge) =>
    setScreen({ name: 'game', tc, cpu, seq: Date.now(), resume: null, challenge });
  const enter = (w: Wish) => {
    if (w.t === 'seek') setSought(w);
    server.enter(w);
  };
  const { match, wish, error, watching, penalty } = server;

  let page;
  if (watching && !match && !wish) {
    page = (
      <WatchGame
        key={watching.code}
        server={server}
        match={watching}
        onExit={() => {
          server.stopWatching();
          setScreen({ name: 'live' });
        }}
        onRules={openRules}
      />
    );
  } else if (match && (match.running || match.state.result)) {
    const exit = (to: Page) => {
      server.leave();
      setScreen({ name: to });
    };
    page = (
      <OnlineGame
        key={match.code + match.me}
        server={server}
        match={match}
        onNext={() => (sought ? enter(sought) : exit('battle'))}
        onExit={() => exit('home')}
        onRules={openRules}
      />
    );
  } else if (match && match.choose !== null) {
    page = <OnlineOpening key={match.code} server={server} match={match} />;
  } else if (match || wish) {
    page = (
      <WaitingScreen
        server={server}
        onCpu={(w) => {
          server.leave();
          startGame(TIME_CONTROLS[w.time]!.tc, true);
        }}
      />
    );
  } else if (screen.name === 'game') {
    page = (
      <LocalGame
        edition={localEdition}
        key={screen.seq}
        tc={screen.tc}
        cpu={screen.cpu}
        challenge={screen.challenge}
        resume={screen.resume}
        profiles={profiles}
        onExit={open('home')}
        onRestart={() => startGame(screen.tc, screen.cpu, screen.challenge)}
        onRules={openRules}
      />
    );
  } else if (screen.name === 'battle') {
    page = (
      <BattleScreen
        profiles={profiles}
        onProfile={setProfile}
        waiting={beta ? server.betaWaiting : server.waiting}
        beta={beta}
        onBeta={setBeta}
        onRules={openRules}
        invite={betaLink && beta ? inviteCode : ''}
        onLocal={startGame}
        onOnline={(w) => enter(edition ? { ...w, edition } : w)}
        onLive={open('live')}
        onStudy={open('study')}
        onBack={open('home')}
      />
    );
  } else if (screen.name === 'study') {
    page = <StudyScreen profiles={profiles} onBack={open('battle')} exercise={screen.exercise} problem={screen.problem} />;
  } else if (screen.name === 'live') {
    page = <LiveScreen server={server} onBack={open('battle')} />;
  } else if (screen.name === 'admin') {
    page = <AdminScreen server={server} onBack={open('settings')} />;
  } else if (screen.name === 'tutorial') {
    page = <TutorialScreen onDone={open('home')} onPlay={() => startGame(TIME_CONTROLS[0]!.tc, true)} />;
  } else if (screen.name === 'record') page = <RecordScreen profile={profiles.me} server={server} onBack={open('home')} />;
  else if (screen.name === 'settings') {
    page = (
      <SettingsScreen
        profile={profiles.me}
        server={server}
        onProfile={(p) => setProfile('me', p)}
        onAdmin={open('admin')}
        onBack={open('home')}
      />
    );
  } else {
    page = (
      <HomeScreen
        profile={profiles.me}
        onBattle={open('battle')}
        onRecord={open('record')}
        onSettings={open('settings')}
        onRules={openRules}
        onTutorial={open('tutorial')}
      />
    );
  }

  return (
    <>
      <div style={{ display: 'contents' }} inert={rulesOpen} aria-hidden={rulesOpen}>{page}</div>
      {rulesOpen && <RulesScreen edition={match || watching ? (match ?? watching)!.state.edition
        : screen.name === 'home' ? undefined : localEdition} onClose={() => setRulesOpen(false)} />}
      {/* Googleで登録したら、まずアカウント名を決めてもらう */}
      {server.ready && profiles.me.kind === 'member' && !profiles.me.named && (
        <NameSheet server={server} current={profiles.me.name} />
      )}
      {penalty && (
        <div className="backdrop top">
          <div className="panel sheet" role="alertdialog" aria-label={t('お知らせ')}>
            <p>
              {t('途中で抜けた対局が続いたため、あと{n}分は相手を探せません。CPUや友だちとの対局はできます。', {
                n: Math.ceil(penalty.left / 60_000),
              })}
            </p>
            <button className="btn gold" onClick={server.closePenalty}>
              {t('閉じる')}
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="backdrop top">
          <div className="panel sheet" role="alertdialog" aria-label={t('お知らせ')}>
            <p>{t(error.message)}</p>
            {error.code === 'room' || error.code === 'auth' || error.code === 'banned' ? (
              <button className="btn gold" onClick={server.closeError}>
                {t('閉じる')}
              </button>
            ) : (
              <button className="btn gold" onClick={() => location.reload()}>
                {error.code === 'replaced' ? t('この画面で続ける') : t('読み込み直す')}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
