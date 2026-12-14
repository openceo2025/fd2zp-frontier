// 解答や元の着手は渡さず、配布するWebAssemblyの一手を記録。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
const job=JSON.parse(readFileSync(process.argv[2],'utf8'));
const bytes=name=>Uint8Array.from(readFileSync(join(job.assets,name))).buffer;
const player=await mobilePlayer(bytes(job.module),bytes(job.weights));
const replies=[];
for (const {sims,start,turns} of job.cases) {
  player.load(job.trial,start,turns);
  const {move,to}=player.reply(sims);
  if(to!==null && to!==0) throw Error('unexpected destination');
  replies.push([move,Number(to===0)]);
}
writeFileSync(process.argv[3],JSON.stringify(replies));
