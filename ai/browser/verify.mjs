// C++/PyTorch が見たのと同じ局面で、配布するモジュールと重みをそのまま使う。
import { readFileSync, writeFileSync } from 'node:fs';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';

const bytes = (name) => Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const player = await mobilePlayer(bytes('player.wasm'),bytes('b40.bin'));
const job = JSON.parse(readFileSync(process.argv[2],'utf8'));
const floats = new Float32Array(job.cases.length * (79*64+7));
for (const [i,s] of job.cases.entries()) {
  player.load(job.trial,s.start,s.turns);
  const {evaluation,move} = player.verify(s.sims,s.last);
  const offset = i*(evaluation.length+1);
  floats.set(evaluation,offset);
  floats[offset+evaluation.length] = move;
}
writeFileSync(process.argv[3],floats);
