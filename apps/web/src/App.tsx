import { useState } from 'react';
import type { Mode } from '@three-rules/engine';
import type { TimeControl } from '@three-rules/protocol';
import { LocalGame } from './game/LocalGame';
import type { LocalSession } from './hot';
import { OnlineScreen } from './online/OnlineScreen';
import { useProfiles } from './profile';
import type { GameRecord } from './records';
import { BattleScreen } from './screens/BattleScreen';
import { HomeScreen } from './screens/HomeScreen';
import { RecordScreen } from './screens/RecordScreen';
import { ReplayScreen } from './screens/ReplayScreen';
import { RulesScreen } from './screens/RulesScreen';
import { SettingsScreen } from './screens/SettingsScreen';

type Screen =
  | { name: 'home' | 'battle' | 'record' | 'settings' | 'online' }
  | { name: 'replay'; record: GameRecord }
  | { name: 'game'; start: Mode; tc: TimeControl; seq: number; resume: LocalSession | null };

/** 対局サーバーにつなげる環境か（アーティファクト版では外部通信ができない） */
const ONLINE = import.meta.env.VITE_ONLINE !== 'off';

function firstScreen(resume: LocalSession | null): Screen {
  if (resume) return { name: 'game', start: resume.game.modes[0]!, tc: resume.tc, seq: 0, resume };
  if (ONLINE) {
    try {
      if (/^#[A-Z0-9]{5}$/i.test(location.hash) || sessionStorage.getItem('three-rules.session')) return { name: 'online' };
    } catch {
      // 保存領域が使えない環境ではトップから始める
    }
  }
  return { name: 'home' };
}

export function App({ resume }: { resume: LocalSession | null }) {
  const [screen, setScreen] = useState<Screen>(() => firstScreen(resume));
  const [profiles, setProfile] = useProfiles();
  const [rulesOpen, setRulesOpen] = useState(false);
  const open = (name: 'home' | 'battle' | 'record' | 'settings' | 'online') => () => setScreen({ name });
  const startGame = (start: Mode, tc: TimeControl) => setScreen({ name: 'game', start, tc, seq: Date.now(), resume: null });
  const openRules = () => setRulesOpen(true);

  return (
    <>
      {screen.name === 'home' && (
        <HomeScreen
          profile={profiles.me}
          onBattle={open('battle')}
          onRecord={open('record')}
          onSettings={open('settings')}
          onRules={openRules}
        />
      )}
      {screen.name === 'battle' && (
        <BattleScreen
          profiles={profiles}
          onProfile={setProfile}
          onStart={startGame}
          onOnline={ONLINE ? open('online') : null}
          onBack={open('home')}
        />
      )}
      {screen.name === 'record' && (
        <RecordScreen profile={profiles.me} onOpen={(record) => setScreen({ name: 'replay', record })} onBack={open('home')} />
      )}
      {screen.name === 'replay' && <ReplayScreen record={screen.record} onBack={open('record')} />}
      {screen.name === 'settings' && (
        <SettingsScreen profile={profiles.me} onProfile={(p) => setProfile('me', p)} onBack={open('home')} />
      )}
      {screen.name === 'online' && <OnlineScreen profile={profiles.me} onExit={open('home')} onRules={openRules} />}
      {screen.name === 'game' && (
        <LocalGame
          key={screen.seq}
          start={screen.start}
          tc={screen.tc}
          resume={screen.resume}
          profiles={profiles}
          onExit={open('home')}
          onRestart={() => startGame(screen.start, screen.tc)}
          onRules={openRules}
        />
      )}
      {rulesOpen && <RulesScreen onClose={() => setRulesOpen(false)} />}
    </>
  );
}
