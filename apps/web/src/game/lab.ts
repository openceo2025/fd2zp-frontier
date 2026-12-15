import { trialSettings, legalMoves, MODES, playQuietKing, playTurn, type GameState, type Move } from '@three-rules/engine';
import type { CpuLevel } from './cpu';
import { compute, ready, WEB_OPPONENT, isLocalModel, type LocalModel, type PortableRules } from './portable';

export interface Challenge { id: string; sims: 8 | 64 | 256 }
const depth: Record<CpuLevel, Challenge['sims']> = { easy: 8, normal: 64, hard: 256 };

export function localAI(level: CpuLevel, model: LocalModel = WEB_OPPONENT): Challenge | undefined {
  if (typeof window === 'undefined') return;
  const id = (window.location.hostname === '127.0.0.1' &&
    document.querySelector<HTMLMetaElement>('meta[name="frontier-lab"]')?.content)
    || (typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && model);
  return id ? { id, sims: depth[level] } : undefined;
}

async function ask(challenge: Challenge, args: object, signal: AbortSignal) {
  if (challenge.id !== localAI('normal')?.id) throw Error('Opponent unavailable');
  const response = await fetch('/practice/move', { method: 'POST', signal, credentials: 'omit',
    cache: 'no-store', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...challenge, ...args }) });
  if (!response.ok) throw Error('No reply');
  return await response.json();
}

export async function warm(challenge: Challenge, signal: AbortSignal, expanded: PortableRules = false) {
  if (isLocalModel(challenge.id)) {
    await ready(challenge.id,signal,expanded);
    return;
  }
  if (!(await ask(challenge, { hello: true }, signal)).ready) throw Error('No model');
}

function encode(m: Move) {
  const kinds = 'KQRBNP';
  if (m.type === 'pass') return 0xc000;
  if (m.type === 'place') return 0x8000 | m.at | (kinds.indexOf(m.kind) << 6);
  return m.from | (m.to << 6) | ((m.promotion ? kinds.indexOf(m.promotion) : 0) << 12);
}

export async function challengeMove(challenge: Challenge, s: GameState, signal: AbortSignal) {
  const rule = trialSettings(s.edition);
  if (!rule) throw Error('Trial only');
  const start = MODES.indexOf(s.modes[0]!);
  const turns = s.log.map((x): [number,number|null] => [encode(x.move), x.change?.crown?.alternate ? 3 : x.change ? MODES.indexOf(x.change.to) : null]);
  const { move, to } = isLocalModel(challenge.id)
    ? await compute(challenge.id, rule, start, turns, challenge.sims, signal)
    : await ask(challenge, { edition:s.edition, start, turns }, signal);
  const m = legalMoves(s).find((x) => encode(x) === move);
  if (to === 3 && rule.quietKing && m) return playQuietKing(s, m);
  if (!m || ![0,1,2,null].includes(to)) throw Error('Invalid reply');
  return playTurn(s,m,to == null ? undefined : MODES[to]);
}
