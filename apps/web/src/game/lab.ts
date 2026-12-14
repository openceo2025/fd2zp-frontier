import { legalMoves, MODES, playTurn, type GameState, type Move } from '@three-rules/engine';
import type { CpuLevel } from './cpu';

export interface Challenge { id: string; sims: 8 | 64 | 256 }
const depth: Record<CpuLevel, Challenge['sims']> = { easy: 8, normal: 64, hard: 256 };

export function localAI(level: CpuLevel): Challenge | undefined {
  if (typeof window === 'undefined' || window.location.hostname !== '127.0.0.1') return;
  const id = document.querySelector<HTMLMetaElement>('meta[name="frontier-lab"]')?.content;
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

export async function warm(challenge: Challenge, signal: AbortSignal) {
  if (!(await ask(challenge, { hello: true }, signal)).ready) throw Error('No model');
}

function encode(m: Move) {
  const kinds = 'KQRBNP';
  if (m.type === 'pass') return 0xc000;
  if (m.type === 'place') return 0x8000 | m.at | (kinds.indexOf(m.kind) << 6);
  return m.from | (m.to << 6) | ((m.promotion ? kinds.indexOf(m.promotion) : 0) << 12);
}

export async function challengeMove(challenge: Challenge, s: GameState, signal: AbortSignal) {
  if (!s.edition) throw Error('Trial only');
  const { move, to } = await ask(challenge, {
    edition: s.edition, start: MODES.indexOf(s.modes[0]!),
    turns: s.log.map((x) => [encode(x.move), x.change ? MODES.indexOf(x.change.to) : null]),
  }, signal);
  const m = legalMoves(s).find((x) => encode(x) === move);
  if (!m || ![0,1,2,null].includes(to)) throw Error('Invalid reply');
  return playTurn(s,m,to == null ? undefined : MODES[to]);
}
