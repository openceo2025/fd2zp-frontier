import { loseOnTime, newGame, resign, playTurn, type Color } from '@three-rules/engine';
import { type AiStudy, clockAfterTurn, TICK_MS, TIME_CONTROLS, unpackStudy } from '@three-rules/protocol';

/** 端末で完結した対局の自己申告。合法性は全手再生し、時間は丸めの範囲で検査する。
 * 誰が指したか、端末時計の正しさは保証できない。対人戦の成績からは分離する。 */
export function replayAiStudy(study: AiStudy) {
  const turns = unpackStudy(study.line);
  const tc = TIME_CONTROLS[study.time]?.tc;
  if (!turns || !tc) return null;
  const left = { W:tc.base, B:tc.base };
  const error = { W:0, B:0 };
  const tick = (color:Color, ticks:number) => {
    left[color] -= ticks*TICK_MS;
    error[color] += TICK_MS / 2;
    return left[color] + tc.byo;
  };
  try {
    let game = newGame(study.start,study.edition);
    for (const { move, change, ticks } of turns) {
      const color = game.turn;
      if (game.result || tick(color,ticks) < -error[color]) return null;
      left[color] = clockAfterTurn(tc,left[color]);
      game = playTurn(game,move,change);
      // 自動宣言を省略した棋譜も受け付けず、保存する列と実際の宣言を一致させる。
      if (game.log.at(-1)?.change?.to !== change) return null;
    }
    if (study.ending === 'board') {
      if (!game.result || study.tail) return null;
    } else {
      if (game.result) return null;
      const c = game.turn;
      const time = tick(c,study.tail);
      if (study.ending === 'timeout') {
        if (time > error[c] || time < -1000-error[c]) return null;
        game = loseOnTime(game,c);
      } else {
        if (time < -error[c]) return null;
        game = resign(game,study.me);
      }
    }
    const r = study.reply;
    if (r?.settled != null && r.settled > turns.length) return null;
    if (r?.changes.some(x => !turns[x.ply-1]?.change || (x.understood != null && x.understood + x.ply > turns.length))) return null;
    return { game, turns };
  } catch {
    return null;
  }
}
