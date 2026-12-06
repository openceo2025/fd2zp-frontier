import { useState } from 'react';
import type { TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { NameSheet } from './components/NameSheet';
import { LocalGame } from './game/LocalGame';
import type { LocalSession } from './hot';
import { OnlineGame, OnlineOpening } from './online/OnlineGame';
import { type Wish, useServer } from './online/useServer';
import { WaitingScreen } from './online/WaitingScreen';
import { useProfiles } from './profile';
import { BattleScreen } from './screens/BattleScreen';
import { HomeScreen } from './screens/HomeScreen';
import { RecordScreen } from './screens/RecordScreen';
import { RulesScreen } from './screens/RulesScreen';
import { SettingsScreen } from './screens/SettingsScreen';

type Page = 'home' | 'battle' | 'record' | 'settings';
type Screen = { name: Page } | { name: 'game'; tc: TimeControl; cpu: boolean; seq: number; resume: LocalSession | null };

export function App({ resume }: { resume: LocalSession | null }) {
  const [screen, setScreen] = useState<Screen>(
    resume ? { name: 'game', tc: resume.tc, cpu: resume.cpu, seq: 0, resume } : { name: 'home' },
  );
  const [profiles, setProfile] = useProfiles();
  const server = useServer(profiles.me, (me) => setProfile('me', me));
  /** 最後に相手を探したときの条件 */
  const [sought, setSought] = useState<Wish | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const open = (name: Page) => () => setScreen({ name });
  const openRules = () => setRulesOpen(true);
  const startGame = (tc: TimeControl, cpu: boolean) => setScreen({ name: 'game', tc, cpu, seq: Date.now(), resume: null });
  const enter = (w: Wish) => {
    if (w.t === 'seek') setSought(w);
    server.enter(w);
  };
  const { match, wish, error } = server;

  let page;
  if (match && (match.running || match.state.result)) {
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
        key={screen.seq}
        tc={screen.tc}
        cpu={screen.cpu}
        resume={screen.resume}
        profiles={profiles}
        onExit={open('home')}
        onRestart={() => startGame(screen.tc, screen.cpu)}
        onRules={openRules}
      />
    );
  } else if (screen.name === 'battle') {
    page = (
      <BattleScreen
        profiles={profiles}
        onProfile={setProfile}
        waiting={server.waiting}
        onLocal={startGame}
        onOnline={enter}
        onBack={open('home')}
      />
    );
  } else if (screen.name === 'record') page = <RecordScreen profile={profiles.me} server={server} onBack={open('home')} />;
  else if (screen.name === 'settings') {
    page = <SettingsScreen profile={profiles.me} server={server} onProfile={(p) => setProfile('me', p)} onBack={open('home')} />;
  } else {
    page = (
      <HomeScreen
        profile={profiles.me}
        onBattle={open('battle')}
        onRecord={open('record')}
        onSettings={open('settings')}
        onRules={openRules}
      />
    );
  }

  return (
    <>
      {page}
      {rulesOpen && <RulesScreen onClose={() => setRulesOpen(false)} />}
      {/* Googleで登録したら、まずアカウント名を決めてもらう */}
      {server.ready && profiles.me.kind === 'member' && !profiles.me.named && <NameSheet server={server} current={profiles.me.name} />}
      {error && (
        <div className="backdrop top">
          <div className="panel sheet" role="alertdialog" aria-label="お知らせ">
            <p>{error.message}</p>
            {error.code === 'room' || error.code === 'auth' ? (
              <button className="btn gold" onClick={server.closeError}>
                閉じる
              </button>
            ) : (
              <button className="btn gold" onClick={() => location.reload()}>
                {error.code === 'replaced' ? 'この画面で続ける' : '読み込み直す'}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
