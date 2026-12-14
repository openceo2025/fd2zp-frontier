// 配布モジュールが過去の勝負所で何を選ぶか。画面の説明の根拠を更新時にも照合する。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BETA1 } from '../../packages/engine/src/edition.ts';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';

const read = path => Uint8Array.from(readFileSync(new URL(path,import.meta.url))).buffer;
const hash = b => createHash('sha256').update(new Uint8Array(b)).digest('hex');
const bytes = name => read('../../apps/web/src/game/portable/'+name);
const binary = bytes('player.wasm'), model = bytes('b40.bin');
const file = read('../reports/frontier-next/mate-wave-c8h19n0.json');
const sample = JSON.parse(new TextDecoder().decode(file)).cases[0];
const moves = [];
for (const token of sample.before) {
  if (token<=0xc000) moves.push([token,null]);
  if (token>=0xc002) moves.at(-1)[1]=token-0xc002;
}
assert.equal(moves.length,60);
assert.equal(moves[19][1],2);
const ai = await mobilePlayer(binary,model);
const lines = [];
for (const [reads,at,switchTo] of [[8,'f2',null],[20,'f2',0],[64,'f3',null],[256,'b2',null]]) {
  ai.load(BETA1,1,moves);
  const {move,to} = ai.reply(reads);
  const square = (move & 63);
  const point = 'abcdefgh'[square%8] + (1 + (square>>3));
  assert.equal(point,at);
  assert.equal(to,switchTo);
  assert.equal(move>>6,0x205);
  lines.push({ reads,at,move,to });
}
ai.load(BETA1,1,[...moves,[33101,0]]);
const defense=ai.reply(256);
assert.equal(defense.move,324);
const answer=sample.answers["33101"][defense.move];
assert.deepEqual(answer,[7+14*64]);
console.log(JSON.stringify({ edition:BETA1,source:hash(file),wasm:hash(binary),model:hash(model),
  position:sample.uid, role:'black',lines,asWhite:{reads:256,defense,answer} },null,2));
