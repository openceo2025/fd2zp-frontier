// オフライン集計専用。ファイルは読み取り専用で開く。プレイヤーの名前、回答原文、識別子は出力しない。
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Color, Mode } from '@three-rules/engine';
import type { BetaReply, GameRecord, TimeControl } from '@three-rules/protocol';
import type { BetaTiming } from './room';

const modes = ['chess', 'go', 'reversi'] as const;
const colors = ['W', 'B'] as const;
type Timing = BetaTiming & { seek: boolean; abandoned: boolean; tc: TimeControl };
type Row = {
  game: Pick<GameRecord, 'modes'|'turns'|'result'|'edition'>;
  time: Timing;
  replies: Partial<Record<Color, BetaReply>>;
  // DB 内の番号は対局者数・同じ組の反復の集計にのみ使う。
  seats: Partial<Record<Color, number>>;
};
type Short = { edition: string; start: Mode; reason: string; n: number };
type Nullable = number | null | undefined;

function stat(values: Nullable[]) {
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

function ratings(v: Nullable[]) {
  return { ...stat(v), histogram: [1,2,3,4,5].map((s) => v.filter((x) => x === s).length) };
}

function group<T>(items: T[], key: (x: T) => string) {
  const groups: Record<string, T[]> = Object.create(null);
  for (const item of items) (groups[key(item)] ??= []).push(item);
  return groups;
}
function by<T, R>(items: T[], key: (x: T) => string, fn: (items: T[]) => R): Record<string, R> {
  return Object.fromEntries(Object.entries(group(items, key)).map(([k,x]) => [k,fn(x)]));
}

const first = (x: Row) => x.game.modes[0] === 'chess' ? 'W' : 'B';
const score = (x: Row, c: Color = first(x)) => x.game.result.winner === null ? .5 : Number(x.game.result.winner === c);
const pairKey = (x: Row) => Object.values(x.seats).sort((a,b) => a-b).join('/');

/** 自由選択の偏りの検査。同じ組と持ち時間の中で、先手を固定して開始を変えた場合と、
 * 開始を固定して先後を入れ替えた場合を分ける。比較のない人は推定で補わない。 */
export function matchedStarts(rows: Row[]) {
  const sample = rows.filter(x => x.seats.W && x.seats.B && !x.time.autoStart && !x.time.abandoned &&
    x.game.result.reason !== 'timeout');
  const control = (x: Row) => [pairKey(x),x.time.tc.base,x.time.tc.inc,x.time.tc.byo,Number(x.time.seek)].join('/');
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

export function pace(rows: Row[]) {
  return modes.map((mode) => {
    const games = rows.filter((x) => x.game.modes[0] === mode && x.time.tc.base === 300000 &&
      x.time.tc.inc === 5000 && !x.time.tc.byo && !x.time.autoStart);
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

function summarize(rows: Row[], short: Short[]) {
  const chosen = rows.filter((x) => !x.time.autoStart);
  const played = chosen.filter((x) => !x.time.abandoned && x.game.result.reason !== 'timeout');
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
    matchedStarts: matchedStarts(rows),
    byTimeControl: by(chosen, (x) => JSON.stringify(x.time.tc), outcomes), pace: pace(chosen),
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

export function betaSummary(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('BEGIN');
    const short = db.prepare('SELECT edition,start,reason,n FROM beta_short').all() as Short[];
    const rows: Row[] = [];
    const query = db.prepare(`SELECT json_remove(g.record, '$.players', '$.at') AS game, b.timing,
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
      rows.push({ game, time, replies: {
        ...(r.rw && { W: JSON.parse(String(r.rw)) }), ...(r.rb && { B: JSON.parse(String(r.rb)) }),
      }, seats: { ...(r.pw && { W: Number(r.pw) }), ...(r.pb && { B: Number(r.pb) }) } });
    }
    const versions = new Set([...rows.map((x) => x.game.edition!), ...short.map((x) => x.edition)]);
    return Object.fromEntries([...versions].map((s) =>
      [s, summarize(rows.filter((x) => x.game.edition === s), short.filter((x) => x.edition === s))]));
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) throw new Error('Pass a database path to beta:summary');
  console.log(JSON.stringify(betaSummary(process.argv[2]!), null, 2));
}
