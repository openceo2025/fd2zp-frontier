// 各モードの基本規則とチェスの手生成の正しさ
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src';
import {
  allowedKinds,
  applyMove,
  canPass,
  chessMoves,
  declareChange,
  declineChange,
  fromDiagram,
  legalMoves,
  newGame,
  placementTargets,
} from '../src';
import { E, PASS, S, mv, place } from './helpers';

function perft(s: GameState, depth: number): number {
  const moves = chessMoves(s);
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) {
    let next = applyMove(s, m.promotion ? { type: 'move', from: m.from, to: m.to, promotion: m.promotion } : { type: 'move', from: m.from, to: m.to });
    if (next.stage === 'change') next = declineChange(next);
    n += perft(next, depth - 1);
  }
  return n;
}

describe('チェスの手生成（perft）', () => {
  it('初期局面: 20 / 400 / 8902 / 197281', () => {
    const s = newGame('chess');
    expect(perft(s, 1)).toBe(20);
    expect(perft(s, 2)).toBe(400);
    expect(perft(s, 3)).toBe(8902);
    expect(perft(s, 4)).toBe(197281);
  });

  it('Kiwipete（キャスリング・アンパッサン・昇格を含む）: 48 / 2039 / 97862', () => {
    const s = fromDiagram(
      ['r...k..r', 'p.ppqpb.', 'bn..pnp.', '...PN...', '.p..P...', '..N..Q.p', 'PPPBBPPP', 'R...K..R'],
      { mode: 'chess', turn: 'W' },
    );
    expect(perft(s, 1)).toBe(48);
    expect(perft(s, 2)).toBe(2039);
    expect(perft(s, 3)).toBe(97862);
  });
});

describe('チェス', () => {
  it('同一局面3回で引き分け', () => {
    let s = fromDiagram(['k.......', E, E, E, E, E, '.......R', '....K...'], {
      mode: 'chess',
      modes: ['go', 'reversi', 'chess'],
      turn: 'W',
    });
    const cycle = [mv('e1', 'f1'), mv('a8', 'b8'), mv('f1', 'e1'), mv('b8', 'a8')];
    for (let i = 0; i < 2; i++) for (const m of cycle) s = applyMove(s, m);
    expect(s.result).toMatchObject({ winner: null, reason: 'threefold' });
  });

  it('チェスにパスはない', () => {
    expect(() => applyMove(newGame('chess'), PASS)).toThrow(/パス/);
  });
});

describe('囲碁', () => {
  const PHASE3 = { mode: 'go' as const, modes: ['chess', 'reversi', 'go'] as ('chess' | 'reversi' | 'go')[] };

  it('自殺手は打てない', () => {
    const s = fromDiagram([E, E, E, E, E, E, 'P.......', '.P......'], { ...PHASE3, turn: 'B' });
    expect(placementTargets(s)).not.toContain(S('a1'));
    expect(() => applyMove(s, place('a1'))).toThrow(/自殺/);
  });

  it('取りながら打つ手は自殺手ではない', () => {
    // a3が空なら黒a2は取れないので、白a1は自殺手
    const s = fromDiagram([E, E, E, E, E, E, 'pP......', '.p......'], { ...PHASE3, turn: 'W' });
    expect(placementTargets(s)).not.toContain(S('a1'));
    // a3に白があれば、白a1で黒a2を取れるので合法
    const t = fromDiagram([E, E, E, E, E, 'P.......', 'pP......', '.p......'], { ...PHASE3, turn: 'W' });
    const after = applyMove(t, place('a1'));
    expect(after.board[S('a2')]).toBeNull();
    expect(after.board[S('a1')]).toMatchObject({ color: 'W' });
  });

  it('コウ（同一局面の反復）は打てない', () => {
    let s = fromDiagram([E, E, E, E, '.pP.....', 'pP.P....', '.pP.....', E], { ...PHASE3, turn: 'B' });
    s = applyMove(s, place('c3')); // 黒がb3の白を取る
    expect(s.board[S('b3')]).toBeNull();
    expect(placementTargets(s)).not.toContain(S('b3'));
    expect(() => applyMove(s, place('b3'))).toThrow(/コウ/);
  });

  it('ほかの駒を使い切っても、ポーンはいつまでも置ける', () => {
    const s = fromDiagram([E, E, E, E, E, E, E, E], {
      ...PHASE3,
      turn: 'B',
      reserves: { B: { K: 0, Q: 0, R: 0, B: 0, N: 0 } },
    });
    expect(allowedKinds(s)).toEqual(['P']);
    expect(allowedKinds(applyMove(applyMove(s, place('d4')), { type: 'pass' }))).toEqual(['P']);
  });

  it('置いた駒種の在庫が減る', () => {
    const s = applyMove(newGame('go'), place('d4', 'Q'));
    expect(s.reserves.B.Q).toBe(0);
    expect(s.board[S('d4')]).toMatchObject({ color: 'B', kind: 'Q' });
  });
});

describe('リバーシ', () => {
  it('置ける場所があるのにパスはできない', () => {
    const s = newGame('reversi');
    expect(canPass(s)).toBe(false);
    expect(() => applyMove(s, PASS)).toThrow(/パス/);
    expect(placementTargets(s).sort((a, b) => a - b)).toEqual([S('d3'), S('c4'), S('f5'), S('e6')].sort((a, b) => a - b));
  });

  it('キングを置く番でも、置けるならパスできない', () => {
    const s = fromDiagram([E, E, E, '...pP...', '...Pp...', E, E, 'pppppppp'], { mode: 'reversi', turn: 'B' });
    expect(allowedKinds(s)).toEqual(['K']);
    expect(canPass(s)).toBe(false);
    expect(() => applyMove(s, PASS)).toThrow(/パス/);
  });

  it('成立する全方向の挟んだ駒を反転し、挟めない方向は反転しない', () => {
    // 白がe4に置く: 左(d4→c4白)、上(e5→e6白)、右下(f3→g2白)は成立、右(f4→g4空)は不成立
    const s = fromDiagram([E, E, '....P...', '....p...', '..Pp.p..', '.....p..', '......P.', E], {
      mode: 'reversi',
      modes: ['chess', 'go', 'reversi'],
      turn: 'W',
    });
    const after = applyMove(s, place('e4'));
    for (const x of ['d4', 'e5', 'f3']) expect(after.board[S(x)]).toMatchObject({ color: 'W' });
    expect(after.board[S('f4')]).toMatchObject({ color: 'B' });
  });

  it('着手でどちらも置けなくなれば即終局し、ルールは変えられない', () => {
    const s = fromDiagram([E, E, E, E, E, E, E, 'Pppp....'], { mode: 'reversi', turn: 'W' });
    const after = applyMove(s, place('e1')); // 黒が全滅
    expect(after.stage).toBe('over');
    expect(after.result).toMatchObject({ winner: 'W', reason: 'reversiCount', score: { W: 5, B: 0 } });
    expect(() => declareChange(after, 'chess')).toThrow(/終局/);
  });

  it('自分だけ置けないときは終局せず、パスの直後にルールを変えられる', () => {
    const s = fromDiagram(['kpP....K', ...Array<string>(7).fill('ppP.....')], { mode: 'reversi', turn: 'W' });
    const after = applyMove(s, PASS);
    expect(after.stage).toBe('change');
    expect(declareChange(after, 'chess').mode).toBe('chess');
  });
});
