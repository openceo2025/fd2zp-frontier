// 正式ルール v1.0 と同じ条件だった準決勝の棋譜を再生する。凍結した研究データには書き込まない。
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { constants, setPriority } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0, constants.priority.PRIORITY_LOW);
registerHooks({ resolve(spec, context, next) {
  return next(/^\.\.?\/[^.]+$/.test(spec) ? spec + '.ts' : spec, context);
} });
const { OFFICIAL, MODES, newGame } = await import('@three-rules/engine');
const { perform } = await import('../../apps/web/src/study/read.ts');
const { token } = await import('../../apps/web/src/study/study-move.ts');
const ai = path => fileURLToPath(new URL('../' + path, import.meta.url));
const asset = name => Uint8Array.from(readFileSync(ai('../apps/web/src/game/portable/' + name))).buffer;
const players = await Promise.all(['a50', 'b40'].map(id =>
  mobilePlayer(asset('check-' + id + '.wasm'), asset(id + '.bin'))));
const rows = JSON.parse(execFileSync(ai('.venv/Scripts/python.exe'), ['-X', 'utf8', '-B', '-c', String.raw`
from frontier.service_results import verified
from frontier import service_plan as p
from frontier.edition import edition, game_rules
import numpy as np, json, sys
stage = 'semi48'
variant = 'entry6-check'
assert p.sha(p.REPORT/(stage+'.json')) == p.read(p.REPORT/'verified.json')['reports'][stage+'.json']
info,_ = verified(stage)
assert info['rules'][variant] == game_rules(edition(sys.argv[1]))
idx = list(info['rules']).index(variant)
out = []
for file,_ in p.BY_NAME[stage].blocks():
    with np.load(p.GAMES/p.BY_NAME[stage].tag/file, allow_pickle=False) as f:
        x,off,m = f['x'],f['offsets'],f['moves']
        for i in np.flatnonzero(x[:,0] == idx):
            out.append([file,int(i),*map(int,x[i,[1,3,4,5,7,8]]),m[off[i]:off[i+1]].tolist()])
print(json.dumps(out, separators=(',',':')))
`, OFFICIAL.id], { cwd: ai(''), encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024,
  env: { ...process.env, FRONTIER_REPLY: '1', CUDA_VISIBLE_DEVICES: '-1', OPENBLAS_NUM_THREADS: '1' } }));
assert.equal(rows.length, 6000);
const reasons = [null, 'kingCapture', 'checkmate', 'stalemate', 'threefold', 'fiftyMove',
  'insufficientMaterial', 'goScore', 'reversiCount'];
const stats = { games: [0,0,0], points: [0,0,0], plies: 0, cuts: 0, switches: 0 };
for (const [file,i,opening,score,reason,ending,phases,plies,line] of rows) {
  try {
    const start = newGame(MODES[opening], OFFICIAL.id);
    const end = line.reduce(perform, start);
    assert.equal(end.log.length, plies);
    assert.equal(end.mode, MODES[ending]);
    assert.equal(end.modes.length, phases);
    if (reason === 9) {
      // 研究だけの打ち切り。実際のサービスでは続く。
      assert.equal(plies, 400);
      assert.equal(end.result, null);
      assert.equal(score, 0);
      stats.cuts++;
    } else {
      assert.ok(end.result);
      assert.equal(end.result.reason, reasons[reason]);
      const winner = end.result.winner;
      assert.equal(winner ? (winner === start.turn ? 1 : -1) : 0, score);
    }
    const steps = end.log.map(e => [token(e.move), e.change ? MODES.indexOf(e.change.to) : null]);
    for (const player of players) player.load(OFFICIAL, opening, steps, reason !== 9);
    stats.games[opening]++;
    stats.points[opening] += (score + 1) / 2;
    stats.plies += plies;
    stats.switches += phases - 1;
  } catch (error) {
    console.error(file, i, MODES[opening]);
    throw error;
  }
}
assert.deepEqual(stats.games, [2000,2000,2000]);
console.log(OFFICIAL.id, 'semi48 entry6-check', JSON.stringify(stats));
