// オフライン集計専用。ファイルは読み取り専用で開く。プレイヤーの名前、回答原文、識別子は出力しない。
import { DatabaseSync } from 'node:sqlite';
import { assignedScores, type Allocation } from './assigned.ts';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Color, Mode } from '@three-rules/engine';
import type { BetaReply, GameRecord, TimeControl } from '@three-rules/protocol';
import type { BetaTiming } from './room';

const modes = ['chess', 'go', 'reversi'] as const;
const colors = ['W', 'B'] as const;
type Timing = BetaTiming & { seek: boolean; abandoned: boolean; tc: TimeControl };
export type Row = {
  at?: number;
  game: Pick<GameRecord, 'modes'|'turns'|'result'|'edition'>;
  time: Timing;
  replies: Partial<Record<Color, BetaReply>>;
  // DB 内の番号は対局者数・同じ組の反復の集計にのみ使う。
  seats: Partial<Record<Color, number>>;
};
type Short = { edition: string; start: Mode; reason: string; n: number };
type Nullable = number | null | undefined;

export function stat(values: Nullable[]) {
  const v = values.filter((n): n is number => n != null && Number.isFinite(n)).sort((a,b) => a-b);
  const q = (f: number) => {
    if (!v.length) return null;
    const i = (v.length - 1) * f;
    return v[Math.floor(i)]! + (v[Math.ceil(i)]! - v[Math.floor(i)]!) * (i % 1);
  };
  return { n: v.length, missing: values.length - v.length,
    mean: v.length ? v.reduce((a,b) => a+b,0)/v.length : null,
    q10: q(.1), q25: q(.25), median: q(.5), q75: q(.75), q90: q(.9) };
}

export function ratings(v: Nullable[]) {
  return { ...stat(v), histogram: [1,2,3,4,5].map((s) => v.filter((x) => x === s).length) };
}

function group<T>(items: T[], key: (x: T) => string) {
  const groups: Record<string, T[]> = Object.create(null);
  for (const item of items) (groups[key(item)] ??= []).push(item);
  return groups;
}
export function by<T, R>(items: T[], key: (x: T) => string, fn: (items: T[]) => R): Record<string, R> {
  return Object.fromEntries(Object.entries(group(items, key)).map(([k,x]) => [k,fn(x)]));
}

const first = (x: Row) => x.game.modes[0] === 'chess' ? 'W' : 'B';
const score = (x: Row, c: Color = first(x)) => x.game.result.winner === null ? .5 : Number(x.game.result.winner === c);
const pairKey = (x: Row) => Object.values(x.seats).sort((a,b) => a-b).join('/');
const control = (x: Row) => [pairKey(x),x.time.tc.base,x.time.tc.inc,x.time.tc.byo,Number(x.time.seek)].join('/');
const freelyChosen = (x: Row) => !x.time.autoStart && x.time.reverseOf == null && !x.time.assigned;
const finished = (x: Row) => !x.time.abandoned && x.game.result.reason !== 'timeout';

/** 1局目が自由選択、2局目はその直後に両者が合意した先後交替。続けて交替した3局目は再利用しない。 */
export function reversePairs(rows: Row[]) {
  const index = new Map(rows.filter(x => x.at != null).map(x => [x.at!,x]));
  const links = rows.filter(x => x.time.reverseOf != null);
  const used = new Set<Row>();
  const omitted = { invalid:0, continuation:0, automatic:0, timeoutOrDisconnect:0 };
  const games = links.flatMap(b => {
    const a = index.get(b.time.reverseOf!);
    if (!a || used.has(a) || b.at == null || b.at <= a.at! || !a.seats.W || !a.seats.B || a.seats.W === a.seats.B ||
        a.seats.W !== b.seats.B || a.seats.B !== b.seats.W || a.game.edition !== b.game.edition ||
        a.game.modes[0] !== b.game.modes[0] || control(a) !== control(b)) {
      omitted.invalid++;
      return [];
    }
    used.add(a);
    if (a.time.reverseOf != null || a.time.assigned) { omitted.continuation++; return []; }
    if (a.time.autoStart || b.time.autoStart) { omitted.automatic++; return []; }
    if (!finished(a) || !finished(b)) { omitted.timeoutOrDisconnect++; return []; }
    return [{ a, b, first:(score(a)+score(b))/2 }];
  });
  const sets = Object.values(group(games, x => control(x.a)));
  const byStart = modes.map(mode => {
    const pairs = sets.map(s => s.filter(x => x.a.game.modes[0] === mode)).filter(s => s.length);
    const data = pairs.flat();
    return { mode, sets:data.length, first:stat(data.map(x => x.first)),
      equalPair:stat(pairs.map(s => stat(s.map(x => x.first)).mean)),
      original:stat(data.map(x => score(x.a))), reversed:stat(data.map(x => score(x.b))),
      samePersonWonBoth:data.filter(({a,b}) => Math.abs(score(a)-score(b)) === 1).length,
      withDraw:data.filter(({a,b}) => score(a) === .5 || score(b) === .5).length,
      firstWonBoth:data.filter(x => x.first === 1).length, secondWonBoth:data.filter(x => x.first === 0).length };
  });
  const matched = sets.map(s => modes.map(m =>
    stat(s.filter(x => x.a.game.modes[0] === m).map(x => x.first)).mean)).filter(s => s.every(x => x != null));
  const rates = modes.map((_,i) => stat(matched.map(s => s[i])).mean);
  return { returns:links.length, complete:games.length, omitted, byStart, allStarts:matched.length,
    rates, gapPoints:matched.length ? (Math.max(...rates as number[])-Math.min(...rates as number[]))*100 : null };
}

/** 自由選択の偏りの検査。同じ組と持ち時間の中で、先手を固定して開始を変えた場合と、
 * 開始を固定して先後を入れ替えた場合を分ける。比較のない人は推定で補わない。 */
export function matchedStarts(rows: Row[]) {
  const sample = rows.filter(x => x.seats.W && x.seats.B && freelyChosen(x) && finished(x));
  const sessions = Object.values(group(sample,x => control(x)+'/'+x.seats[first(x)]));
  const cells = sessions.map(xs => modes.map(m => stat(xs.filter(x => x.game.modes[0]===m).map(x => score(x)))));
  const all = cells.filter(s => s.every(v => v.n>0));
  const rates = modes.map((_,i) => stat(all.map(s => s[i]!.mean)).mean);
  const pairs = modes.flatMap((a,i) => modes.flatMap((b,j) => {
    if (j<=i) return [];
    const subjects = cells.filter(s => s[i]!.n && s[j]!.n);
    return [{ a, b, differencePoints: stat(subjects.map(s => (s[i]!.mean!-s[j]!.mean!)*100)) }];
  }));
  const swapped = modes.map(mode => {
    const series = Object.values(group(sample.filter(x => x.game.modes[0]===mode),control));
    const both = series.map(xs => Object.values(group(xs,x => String(x.seats[first(x)]))))
      .filter(sets => sets.length===2);
    return { mode, trials: both.reduce((n,sets) => n+sets.flat().length,0),
      first: stat(both.map(sets => stat(sets.map(xs => stat(xs.map(x => score(x))).mean)).mean)) };
  });
  return { eligibleGames: sample.length, sameFirstGroups: cells.length, allStarts: all.length,
    sameFirstRates: rates, gapPoints: all.length ? (Math.max(...rates as number[])-Math.min(...rates as number[]))*100 : null,
    pairs, swapped };
}

function outcomes(rows: Row[]) {
  const byStart = modes.map((mode) => {
    const sample = rows.filter((x) => x.game.modes[0] === mode);
    const both = sample.filter((x) => x.seats.B && x.seats.W);
    const pairs = Object.values(group(both,pairKey));
    const firstSeat = Object.values(group(both,(x) => String(x.seats[first(x)])));
    const avg = (r: Row[]) => stat(r.map((x) => score(x))).mean;
    return { mode, n: sample.length, first: avg(sample), pairs: pairs.length, equalPair: stat(pairs.map(avg)).mean,
      distinctFirst: firstSeat.length, equalFirst: stat(firstSeat.map(avg)).mean,
      moves: stat(sample.map((x) => x.game.turns.length)), seconds: stat(sample.map((x) => x.time.elapsedMs / 1000)),
      endingRates: Object.fromEntries(modes.map((m) => [m, stat(sample.map((x) => Number(x.game.result.mode === m))).mean])),
      abandoned: sample.filter((x) => x.time.abandoned).length, draws: sample.filter((x) => !x.game.result.winner).length,
      noSwitch: sample.filter((x) => x.game.modes.length === 1).length };
  });
  const rates = byStart.map((x) => x.first).filter((v): v is number => v !== null);
  return { n: rows.length, byStart, gapPoints: rates.length === 3 ? (Math.max(...rates) - Math.min(...rates))*100 : null,
    equalStartEndings: rates.length === 3
      ? Object.fromEntries(modes.map((m) => [m, stat(byStart.map((row) => row.endingRates[m])).mean])) : null,
    endings: Object.fromEntries(modes.map((m) => [m, rows.filter((x) => x.game.result.mode === m).length])) };
}

export function together(row: Row) {
  const { W, B } = row.replies;
  if (W?.settled == null || B?.settled == null) return { state: 'missing' };
  if (!W.settled || !B.settled) return { state: 'unsure' };
  const last = Math.max(W.settled, B.settled);
  const at = row.time.movesMs[last - 1];
  if (at == null || at > row.time.elapsedMs) return { state: 'invalid' };
  return { state: 'both', seconds: (row.time.elapsedMs - at) / 1000, moves: row.game.turns.length - last };
}

function experience(rows: Row[]) {
  const votes = rows.flatMap((x) => colors.map((c) => x.replies[c]));
  const known = votes.filter((r) => r?.behind === true);
  const endings = rows.map(together);
  const agreed = rows.flatMap((x) => {
    const { W, B } = x.replies;
    const end = together(x);
    if (end.state !== 'both' || !W?.prediction || !B?.prediction) return [];
    const same = W.prediction === B.prediction;
    const result = x.game.result.winner ?? 'draw';
    return [{ matched: !same ? 'disagree' : W.prediction === result ? 'right' : 'wrong', seconds: end.seconds }];
  });
  const changes = rows.flatMap((x) => x.game.turns.flatMap((turn, i) =>
    !turn.change ? [] : colors.map((color) => {
      const v = x.replies[color]?.changes.find((y) => y.ply === i+1);
      const actor = (i%2 === 0) === (color === first(x));
      const from = x.game.modes[x.game.modes.indexOf(turn.change!)-1];
      return { v, remaining: x.game.turns.length-i-1, route: from + '>' + turn.change + (actor ? '/actor' : '/opponent') };
    })));
  const withReply = votes.filter(Boolean).length;
  return { games: rows.length, seats: votes.length, withReply, responseRate: votes.length ? withReply/votes.length : null,
    settled: { counts: by(endings, (x) => x.state, (v) => v.length), seconds: stat(endings.filter((x) => x.state === 'both').map((x) => x.seconds)),
      moves: stat(endings.filter((x) => x.state === 'both').map((x) => x.moves)),
      twoPredictions: agreed.length, byPrediction: by(agreed, (x) => x.matched, (v) => stat(v.map((x) => x.seconds))) },
    behind: known.length, optionsWhenBehind: ratings(known.map((v) => v?.options)),
    enjoyedWhenBehind: ratings(known.map((v) => v?.enjoyed)), enjoyed: ratings(votes.map((v) => v?.enjoyed)),
    options: ratings(votes.map((v) => v?.options)), changes: by(changes, (x) => x.route, (v) => ({
      n: v.length, surprise: ratings(v.map((x) => x.v?.surprise)), clear: ratings(v.map((x) => x.v?.clear)),
      understood: by(v, (x) => String(x.v?.understood ?? 'missing'), (xs) => xs.length),
      followThrough: [2,3,5].map((h) => {
        const eligible = v.filter((x) => x.remaining >= h);
        const reported = eligible.flatMap((x) => x.v?.understood == null ? [] : [x.v.understood]);
        return { h, n: eligible.length, reported: reported.length, byThen: reported.filter((d) => d >= 0 && d <= h).length };
      }),
    })) };
}

/** 劣勢だと答えた人の低評価を、同じ組が何度遊んでも各組1票で点検する。 */
export function endingWatch(rows:Row[]) {
  const candidate = rows.filter(x=>freelyChosen(x) && finished(x)).flatMap(x=>colors.flatMap(c=>{
    const r=x.replies[c];
    if (r?.behind!==true) return [];
    const pair = x.seats.W && x.seats.B && x.seats.W!==x.seats.B ? pairKey(x) : undefined;
    return [{pair, r}];
  }));
  function inspect(k:'options'|'enjoyed') {
    const known = candidate.filter(x=>x.r[k]!=null);
    const observed = known.filter(x=>x.pair!=null);
    const pairs = Object.values(group(observed,x=>x.pair!));
    const low = (v:typeof known)=>v.filter(x=>x.r[k]!<=2).length;
    const average = pairs.length ? pairs.reduce((s,v)=>s+low(v)/v.length,0)/pairs.length : null;
    const ready = observed.length>=30 && pairs.length>=15;
    return { replies:known.length, missing:candidate.length-known.length, low:low(known),
      noPair:known.length-observed.length, pairs:pairs.length, pairAverageLow:average,
      review:ready ? average! >= 1/3 : null };
  }
  return { behind:candidate.length, options:inspect('options'), enjoyed:inspect('enjoyed') };
}


export function pace(rows: Row[]) {
  return modes.map((mode) => {
    const games = rows.filter((x) => x.game.modes[0] === mode && x.time.tc.base === 300000 &&
      x.time.tc.inc === 5000 && !x.time.tc.byo && freelyChosen(x));
    const pairs = new Set(games.filter((x) => x.seats.B && x.seats.W).map(pairKey)).size;
    const ready = games.length >= 100 && pairs >= 30;
    const seconds = stat(games.map((x) => x.time.elapsedMs / 1000));
    const over = games.filter((x) => x.time.abandoned || x.game.result.reason === 'timeout').length;
    const tail = stat(games.map(together).flatMap((x) => x.state === 'both' ? [x.seconds] : []));
    return { mode, games: games.length, pairs, ready, seconds, over, tail,
      watch: !ready ? null : { duration: seconds.q90! > 1800, timeoutOrDisconnect: over / games.length > .2,
        settled: tail.n < 30 ? null : tail.median! > 180 } };
  });
}

function summarize(rows: Row[], short: Short[], allocations: Allocation[]) {
  const chosen = rows.filter(freelyChosen);
  const played = chosen.filter(finished);
  // この版で過去に遊んだ対局数。外部ゲームの棋力や本人の実力とは別に見る。
  const history = new Map<number,number>();
  const band = new Map<Row,Record<Color,string>>();
  for (const x of rows) {
    const stage = (c: Color) => {
      const id = x.seats[c];
      if (!id) return 'unknown';
      const prior = history.get(id) ?? 0;
      history.set(id,prior+1);
      return prior < 5 ? '1-5' : prior < 19 ? '6-19' : '20+';
    };
    band.set(x, { W: stage('W'), B: stage('B') });
  }
  const matchedStage = (x: Row) => {
    const h = band.get(x)!;
    return h.W === h.B ? h.W : 'mixed';
  };
  const selfChoice = played.flatMap((x) => {
    const s = x.replies[first(x)]?.specialty;
    if (!s || s === 'mixed' || s === 'new') return [];
    return [{ stage: band.get(x)![first(x)], own: x.game.modes[0] === s, first: score(x) }];
  });
  const skills = played.flatMap((x) => {
    const a = x.replies.W?.specialty, b = x.replies.B?.specialty;
    if (!a || !b || !modes.some((k) => k === a) || !modes.some((k) => k === b) || a === b) return [];
    const white = modes.findIndex((k) => k === a) < modes.findIndex((k) => k === b);
    return [{ pair: white ? a + '/' + b : b + '/' + a, value: score(x, white ? 'W' : 'B'),
      own: x.replies[first(x)]?.specialty === x.game.modes[0], first: score(x), stage: matchedStage(x), start: x.game.modes[0] }];
  });
  return { shorterThanTwoMoves: short.map(({ start,reason,n }) => ({ start, reason, n })),
    people: new Set(rows.flatMap((x) => Object.values(x.seats))).size, all: outcomes(rows),
    chosen: outcomes(chosen), automatic: outcomes(rows.filter((x) => x.time.autoStart)),
    chosenNoDisconnectOrTimeout: outcomes(played),
    matchedStarts: matchedStarts(rows), reversePairs: reversePairs(rows),
    reversed: outcomes(rows.filter(x => x.time.reverseOf != null)),
    assigned: outcomes(rows.filter(x=>x.time.assigned)),
    assignedScores: assignedScores(rows,allocations),
    byTimeControl: by(chosen, (x) => JSON.stringify(x.time.tc), outcomes), pace: pace(chosen),
    endingWatch:endingWatch(played), endingWatchByMode:by(played,x=>x.game.result.mode,endingWatch),
    byMatch: by(chosen, (x) => x.time.seek ? 'queue' : 'invitation', outcomes),
    byEnd: by(rows, (x) => x.time.abandoned ? 'abandoned' : x.game.result.reason, (xs) => xs.length),
    switches: by(rows, (x) => x.game.modes.join('>'), (xs) => xs.length),
    reportedSpecialties: by(skills, (x) => x.pair, (xs) => stat(xs.map((x) => x.value))),
    chosenByPriorGames: by(played, matchedStage, outcomes),
    ownStartByPriorGames: by(selfChoice, (x) => x.stage, (xs) => ({
      n: xs.length, fraction: stat(xs.map((x) => Number(x.own))).mean,
      own: stat(xs.filter((x) => x.own).map((x) => x.first)),
      other: stat(xs.filter((x) => !x.own).map((x) => x.first)),
    })),
    specialtiesByStart: by(skills, (x) => x.pair, (xs) => ({
      leftScore: by(xs, (x) => x.start, (v) => stat(v.map((x) => x.value))),
      ownFirst: by(xs.filter((x) => x.own), (x) => x.stage, (v) => stat(v.map((x) => x.first))),
    })),
    experience: experience(rows), completedByFinal: by(played,(x) => x.game.result.mode, experience),
  };
}

// 読み取り専用の集計処理。検討の間はDBの読み取りロックを保持しない。
export function byEdition<R>(path: string, aggregate: (rows: Row[], short: Short[], allocations: Allocation[]) => R) {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows: Row[] = [];
  let short: Short[];
  let allocations: Allocation[] = [];
  try {
    db.exec('BEGIN');
    short = db.prepare('SELECT edition,start,reason,n FROM beta_short').all() as Short[];
    // 試験再戦を増やす前のDBも、スキーマを変更せずに読める。
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='beta_assignments'").get())
      allocations = db.prepare('SELECT edition,start,n FROM beta_assignments').all() as unknown as Allocation[];
    const query = db.prepare(`SELECT b.at, json_remove(g.record, '$.players', '$.at') AS game, b.timing,
      w.reply AS rw, k.reply AS rb, a.player AS pw, z.player AS pb
      FROM beta_games b JOIN games g USING(at)
      LEFT JOIN beta_replies w ON w.at=b.at AND w.color='W'
      LEFT JOIN beta_replies k ON k.at=b.at AND k.color='B'
      LEFT JOIN results a ON a.at=b.at AND a.color='W'
      LEFT JOIN results z ON z.at=b.at AND z.color='B'
      ORDER BY b.at`);
    for (const r of query.iterate()) {
      const game = JSON.parse(String(r.game)), time = JSON.parse(String(r.timing));
      if (!game.edition || time.movesMs.length !== game.turns.length) throw new Error('Invalid beta record');
      rows.push({ at: Number(r.at), game, time, replies: {
        ...(r.rw && { W: JSON.parse(String(r.rw)) }), ...(r.rb && { B: JSON.parse(String(r.rb)) }),
      }, seats: { ...(r.pw && { W: Number(r.pw) }), ...(r.pb && { B: Number(r.pb) }) } });
    }
  } finally { db.close(); }
  const versions = new Set([...rows.map((x) => x.game.edition!), ...short.map((x) => x.edition), ...allocations.map(x=>x.edition)]);
  return Object.fromEntries([...versions].map((s) =>
    [s, aggregate(rows.filter((x) => x.game.edition === s), short.filter((x) => x.edition === s),
      allocations.filter(x=>x.edition===s))]));
}

export function betaSummary(path:string) {
  return byEdition(path,summarize);
}

if (process.argv[1] && import.meta.url.endsWith('/beta-summary.ts') && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) throw new Error('Pass a database path to beta:summary');
  console.log(JSON.stringify(betaSummary(process.argv[2]!), null, 2));
}
