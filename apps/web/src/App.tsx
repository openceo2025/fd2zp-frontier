import { useState } from 'react';
import type { Color, Mode } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import { LocalGame } from './game/LocalGame';
import type { LocalSession } from './hot';
import { OnlineGame } from './online/OnlineGame';
import { type Wish, useServer } from './online/useServer';
import { WaitingScreen } from './online/WaitingScreen';
import { useProfiles } from './profile';
import { BattleScreen } from './screens/BattleScreen';
import { HomeScreen } from './screens/HomeScreen';
import { RecordScreen } from './screens/RecordScreen';
import { RulesScreen } from './screens/RulesScreen';
import { SettingsScreen } from './screens/SettingsScreen';

type Page = 'home' | 'battle' | 'record' | 'settings';
type Screen = { name: Page } | { name: 'game'; start: Mode; tc: TimeControl; cpu?: Color; seq: number; resume: LocalSession | null };

export function App({ resume }: { resume: LocalSession | null }) {
  const [screen, setScreen] = useState<Screen>(
    resume ? { name: 'game', start: resume.game.modes[0]!, tc: resume.tc, cpu: resume.cpu, seq: 0, resume } : { name: 'home' },
  );
  const [profiles, setProfile] = useProfiles();
  const server = useServer(profiles.me, (me) => setProfile('me', me));
  /** 最後に相手を探したときの条件 */
  const [sought, setSought] = useState<Wish | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const open = (name: Page) => () => setScreen({ name });
  const openRules = () => setRulesOpen(true);
  const startGame = (start: Mode, tc: TimeControl, vsCpu: boolean) => {
    const cpu = vsCpu ? (Math.random() < 0.5 ? 'W' : 'B') : undefined;
    setScreen({ name: 'game', start, tc, cpu, seq: Date.now(), resume: null });
  };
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
  } else if (match || wish) {
    page = (
      <WaitingScreen
        server={server}
        onCpu={(w) => {
          server.leave();
          startGame(w.start, TIME_CONTROLS[w.time]!.tc, true);
        }}
      />
    );
  } else if (screen.name === 'game') {
    page = (
      <LocalGame
        key={screen.seq}
        start={screen.start}
        tc={screen.tc}
        cpu={screen.cpu}
        resume={screen.resume}
        profiles={profiles}
        onExit={open('home')}
        onRestart={() => startGame(screen.start, screen.tc, !!screen.cpu)}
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
    page = <SettingsScreen profile={profiles.me} onProfile={(p) => setProfile('me', p)} onBack={open('home')} />;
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
      {error && (
        <div className="backdrop top">
          <div className="panel sheet" role="alertdialog" aria-label="お知らせ">
            <p>{error.message}</p>
            {error.code === 'room' ? (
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
