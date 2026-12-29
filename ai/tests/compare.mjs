// 公式エンジン（packages/engine）でランダムに対局し、各局面の合法手と結果を書き出す。
// 使い方: node tests/compare.mjs <局数> <出力>   → そのあと compare.py が C++ 版と照らし合わせる
import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(id, context, next) {
  if (id.startsWith('./') && !id.endsWith('.ts')) id += '.ts';
  return next(id,context);
} });
const { applyMove, declareChange, declineChange, legalMoves, mustChange, gameForReplay, nextMode, trialSettings, BETA_ID, OFFICIAL_ID } =
  await import('../../packages/engine/src/index.ts');
const flag = process.argv.indexOf('--edition');
const edition = flag >= 0 ? process.argv[flag+1] : process.argv.includes('--beta') ? BETA_ID : process.argv.includes('--archive-13') ? undefined : OFFICIAL_ID;
if (flag >= 0 && !edition) throw Error('Missing edition');
const stream = process.argv[3] === '-';
if (stream) console.log(JSON.stringify(trialSettings(edition) ?? null));

const K = 'KQRBNP', MODES = ['chess', 'go', 'reversi'];
const code = (m) =>
  m.type === 'pass' ? 0xc000
  : m.type === 'place' ? 0x8000 | m.at | (K.indexOf(m.kind) << 6)
  : m.from | (m.to << 6) | ((m.promotion ? K.indexOf(m.promotion) : 0) << 12);
let x = 12345;
const rnd = (n) => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) % n;
const board = (b) => b.map((c) => (c ? (c.color === 'W' ? c.kind : c.kind.toLowerCase()) : '.')).join('');

const games = [];
let forced = 0; // 期限で変えた回数
for (let g = 0; g < +process.argv[2]; g++) {
  let s = gameForReplay(MODES[g % 3], edition);
  const rate = [3, 12, 40, 1000][rnd(4)]; // 変更しやすさを対局ごとに変える
  const steps = [];
  while (s.stage !== 'over' && steps.length < 380) {
    if (s.stage === 'change') {
      const to = 0xc002 + MODES.indexOf(nextMode(s));
      const must = mustChange(s); // 変える期限の手では、変えないことは選べない
      const change = must || rnd(rate) === 0;
      steps.push([board(s.board), 1, must ? [to] : [0xc001, to], change ? to : 0xc001]);
      if (must) forced++;
      s = change ? declareChange(s, nextMode(s)) : declineChange(s);
    } else {
      const ms = legalMoves(s);
      const m = ms[rnd(ms.length)];
      steps.push([board(s.board), 0, ms.map(code), code(m), s.turn === 'W' ? 0 : 1, MODES.indexOf(s.mode)]);
      s = applyMove(s, m);
    }
  }
  games.push({ start: g % 3, steps, board: board(s.board), end: s.result && [s.result.winner === 'W' ? 0 : s.result.winner === 'B' ? 1 : 2, s.result.reason, s.result.score ?? null] });
  if (stream) console.log(JSON.stringify(games.pop()));
}
if (!stream) writeFileSync(process.argv[3], JSON.stringify(games));
console.error(`期限で変えた ${forced}回`);
