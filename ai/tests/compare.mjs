// 公式エンジン（packages/engine）でランダムに対局し、各局面の合法手と結果を書き出す。
// 使い方: node tests/compare.mjs <局数> <出力>   → そのあと compare.py が C++ 版と照らし合わせる
import { writeFileSync } from 'node:fs';
import { applyMove, changeOptions, declareChange, declineChange, legalMoves, newGame } from '../data/engine.mjs';

const K = 'KQRBNP', MODES = ['chess', 'go', 'reversi'];
const code = (m) =>
  m.type === 'pass' ? 0xc000
  : m.type === 'place' ? 0x8000 | m.at | (K.indexOf(m.kind) << 6)
  : m.from | (m.to << 6) | ((m.promotion ? K.indexOf(m.promotion) : 0) << 12);
let x = 12345;
const rnd = (n) => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) % n;
const board = (b) => b.map((c) => (c ? (c.color === 'W' ? c.kind : c.kind.toLowerCase()) : '.')).join('');

const games = [];
for (let g = 0; g < +process.argv[2]; g++) {
  let s = newGame(MODES[g % 3]);
  const rate = [3, 12, 40, 1000][rnd(4)]; // 変更しやすさを対局ごとに変える
  const steps = [];
  while (s.stage !== 'over' && steps.length < 380) {
    if (s.stage === 'change') {
      const opts = changeOptions(s).filter((o) => o.available).map((o) => MODES.indexOf(o.mode));
      const pick = rnd(rate) === 0 ? opts[rnd(opts.length)] : -1;
      steps.push([board(s.board), 1, [0xc001, ...opts.map((o) => 0xc002 + o)], pick < 0 ? 0xc001 : 0xc002 + pick]);
      s = pick < 0 ? declineChange(s) : declareChange(s, MODES[pick]);
    } else {
      const ms = legalMoves(s);
      const m = ms[rnd(ms.length)];
      steps.push([board(s.board), 0, ms.map(code), code(m), s.turn === 'W' ? 0 : 1, MODES.indexOf(s.mode)]);
      s = applyMove(s, m);
    }
  }
  games.push({ start: g % 3, steps, board: board(s.board), end: s.result && [s.result.winner === 'W' ? 0 : s.result.winner === 'B' ? 1 : 2, s.result.reason, s.result.score ?? null] });
}
writeFileSync(process.argv[3], JSON.stringify(games));
