/** 端末内AI戦の集計専用。受け取った対局だけが分母。個々の棋譜・ID・時刻・回答は返さない。 */
import { DatabaseSync } from 'node:sqlite';
import { TICK_MS, TIME_CONTROLS, type AiStudy } from '@three-rules/protocol';
import { replayAiStudy } from './ai-study';
import { aiPerception } from './beta-evidence';
import { by, ratings, stat, type Row } from './beta-summary';

function item(player:number, s:AiStudy) {
  const replay = replayAiStudy(s);
  if (!replay?.game.result) throw Error('Invalid AI study');
  const {game,turns} = replay;
  const {me,reply} = s;
  const movesMs = turns.map(x=>x.ticks*TICK_MS);
  const elapsedMs = movesMs.reduce((a,b)=>a+b,s.tail*TICK_MS);
  const first = me === game.first;
  const row:Row = {
    game:{ edition:s.edition, modes:game.modes,turns,result:game.result! },
    replies:{[me]:reply},seats:{[me]:player},
    time:{seek:false,abandoned:false,tc:TIME_CONTROLS[s.time]!.tc,autoStart:!first,elapsedMs,movesMs},
  };
  const winner = game.result!.winner;
  const decided = reply?.settled;
  const remaining = !decided ? undefined : (elapsedMs - movesMs.slice(0,decided).reduce((a,b)=>a+b,0))/1000;
  const prediction = !reply?.prediction ? 'missing' : reply.prediction === (winner ?? 'draw') ? 'correct':'wrong';
  return { row, me, player, s, first, remaining, prediction,
    humanScore:winner === null ? .5 : Number(winner===me),
    clean:!s.interrupted && s.ending !== 'timeout' };
}
type Item = ReturnType<typeof item>;

function report(v:Item[]) {
  const scores = by(v,x=>String(x.player),a=>stat(a.map(y=>y.humanScore)).mean);
  return {
    shared:v.length, contributors:Object.keys(scores).length, withReply:v.filter(x=>x.s.reply).length,
    scores:stat(v.map(x=>x.humanScore)), equalContributorScores:stat(Object.values(scores)),
    endings:by(v,x=>x.s.ending,x=>x.length),
    humanEnjoyment:ratings(v.map(x=>x.s.reply?.enjoyed)),
    noInterruptSeconds:stat(v.filter(x=>!x.s.interrupted).map(x=>x.row.time.elapsedMs/1000)),
    settled:by(v,x=> x.s.reply?.settled==null ? 'missing' : !x.s.reply.settled ? 'unsure' : x.prediction, xs=>({
      games:xs.length, noInterruptSecondsLeft:stat(xs.filter(x=>!x.s.interrupted).map(x=>x.remaining)),
    })),
  };
}

export function analyzeAi(file:string) {
  const db = new DatabaseSync(file,{readOnly:true});
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='beta_ai' AND type='table'").get()) return {};
    const data = db.prepare('SELECT player,study FROM beta_ai').all()
      .map(r=>item(Number(r.player),JSON.parse(r.study as string)));
    return by(data,x=>x.s.edition,a=>({
      allReported:report(a),
      byChallenge:by(a,x=>[x.s.model,x.s.sims,x.s.start,x.first?'first':'second',x.s.time].join('/'),report),
      perception:aiPerception(a), noInterruptOrTimeout:aiPerception(a.filter(x=>x.clean)),
    }));
  } finally { db.close(); }
}
