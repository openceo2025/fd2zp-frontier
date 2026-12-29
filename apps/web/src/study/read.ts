import {
  applyMove, declareChange, declineChange, gameForReplay, nextMode,
  type Color, type Edition, type GameState, type Kind, type Mode, type Move, type PromotionKind,
} from '@three-rules/engine';

export interface Example {
  start: string;
  before: number[];
  change: number[];
  keep: number[];
  fromMode: string;
  actor: string;
  ply: number;
  recordedChange: boolean;
  changeWon: boolean;
  delta: number[];
  source: string;
  trial: number;
  sims: number;
}

const kinds = 'KQRBNP';
const modes: Mode[] = ['chess','go','reversi'];
const PASS = 0xc000, KEEP = PASS + 1, CHANGE = PASS + 2;

/** 研究用の短い表記から、Web版と同じ判定を通して一手ずつ再生する。宣言だけでは手数は増えない。 */
export function perform(s: GameState, token: number) {
  if (token === KEEP) return declineChange(s);
  if (token >= CHANGE) return declareChange(s,modes[token - CHANGE]!);
  let move: Move;
  if (token === PASS) move = { type: 'pass' };
  else if (token & 0x8000) move = { type: 'place', at: token & 63, kind: kinds[(token >> 6) & 7] as Kind };
  else {
    const promotion = token >> 12;
    move = { type: 'move', from: token & 63, to: (token >> 6) & 63,
      ...(promotion && { promotion: kinds[promotion] as PromotionKind }) };
  }
  return applyMove(s,move);
}

function path(start: GameState, line: number[]) {
  const frames: GameState[] = [];
  let s = start;
  for (const token of line) {
    s = perform(s,token);
    if (s.stage !== 'change') frames.push(s);
  }
  if (!s.result || frames.length !== s.log.length - start.log.length + 1) throw new Error('Incomplete study line');
  return frames;
}

export function tree(sample: Example, edition?: Edition) {
  const position = sample.before.reduce(perform,gameForReplay(sample.start as Mode,edition));
  if (position.mode !== sample.fromMode || position.stage !== 'change' ||
      position.turn !== sample.actor || position.log.length !== sample.ply) throw new Error('Invalid study position');
  const change = path(position,sample.change), keep = path(position,sample.keep);
  const won = (p: GameState[]) => p.at(-1)!.result!.winner === position.turn;
  if (change[0]!.mode !== nextMode(position) || keep[0]!.mode !== position.mode ||
      won(change) !== sample.changeWon || won(keep) === sample.changeWon)
    throw new Error('Game engine differs from saved study');
  return { position, change, keep, actor: position.turn as Color };
}
