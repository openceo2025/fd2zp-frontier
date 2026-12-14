import type { TrialSettings } from '@three-rules/engine';
import { mobilePlayer } from './portable-runtime';

interface Query {
  serial: number;
  binary?: ArrayBuffer;
  model?: ArrayBuffer;
  game?: { rule: TrialSettings; start: number; turns: [number, number | null][]; sims: number };
}
let player: ReturnType<typeof mobilePlayer> | undefined;

self.onmessage = async ({ data }: MessageEvent<Query>) => {
  const { serial, binary, model, game } = data;
  try {
    if (binary && model) player = mobilePlayer(binary, model);
    if (!player) throw Error('Model not loaded');
    const ai = await player;
    if (game) {
      ai.load(game.rule, game.start, game.turns);
      self.postMessage({ serial, ...ai.reply(game.sims) });
    } else self.postMessage({ serial, ready: true });
  } catch {
    self.postMessage({ serial, failed: true });
  }
};
