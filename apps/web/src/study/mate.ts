import {
  applyMove, chessMoves, diagramForReplay, initModeState, placementTargets, playTurn, squareName, succession,
  type ChessMove, type GameState, type Square,
} from '@three-rules/engine';

// wave/c8h19n0 0-0-000-02, uid 7279。公開版に依存せず、当時の試作案の条件を固定した局面問題。
// 原棋譜と全応手は ai/reports/frontier-next/mate-wave-c8h19n0.json を参照。
export const position = diagramForReplay([
  'NRPPPprk',
  'PPBBPpkr',
  'PPNPNPpp',
  'PPppPPPp',
  'BpPPPPPP',
  'PNPPP.Pp',
  'R.P.P..p',
  '.PP.P..b',
], {
  mode: 'reversi', modes: ['go','reversi'], changedBy: ['W'], turn: 'B', ply: 60,
  kingPlaced: { W: true, B: true },
});
export const placements = new Set(placementTargets(position));
export const notation = (m: ChessMove) => squareName(m.from)+'–'+squareName(m.to)+(m.promotion ? '='+m.promotion : '');
export const chess = (s: GameState, m: ChessMove) => playTurn(s, { type: 'move', from: m.from, to: m.to,
  ...(m.promotion && { promotion: m.promotion }) });

/** 初手は黒ポーンに限定。変更後は3番目のルールなので、双方の宣言権は使い切っている。 */
export function switchAt(at: Square) {
  if (!placements.has(at)) return null;
  const placed = applyMove(position,{type:'place',kind:'P',at});
  if (placed.result) return null;
  const entry = succession(placed.board,'B',8,false);
  if (!entry) return null;
  const state: GameState = { ...placed, stage: 'move', turn: 'W', mode: 'chess', modes: ['go','reversi','chess'],
    board: entry.board, log: placed.log.map((m,i) => i===60 ? { ...m, change: { to: 'chess', removed: [] } } : m) };
  initModeState(state,false);
  const responses = chessMoves(state).map(move => {
    const next = chess(state,move);
    const mates = chessMoves(next).filter(m => chess(next,m).result?.reason === 'checkmate');
    return { move, next, mates };
  });
  return { at, entry, placed, state, responses, forced: responses.length > 0 && responses.every(r => r.mates.length > 0) };
}
