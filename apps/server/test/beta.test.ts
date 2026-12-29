import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { OFFICIAL_ID, BETA1_ID, BETA2_ID, SIX_ENTRY_ID, parseSquare } from '@three-rules/engine';
import { parseClientMessage, type BetaReply } from '@three-rules/protocol';
import { betaSummary, matchedStarts, reversePairs, together } from '../src/beta-summary';
import { analyzeTrial } from '../src/beta-evidence';
import { Room } from '../src/room';
import { Store } from '../src/store';

const tc = { base: 300000, inc: 5000, byo: 0 };
const reply: BetaReply = {
  settled: 1, behind: true, enjoyed: 5, options: 4, specialty: 'chess', changes: [],
};
const move = (a: string, b: string) => ({
  move: { type: 'move' as const, from: parseSquare(a), to: parseSquare(b) },
});

test('試験版の通信は未知の版、不正な手数、評点、全項目未回答を受け付けない', () => {
  const message = { t: 'betaReply', at: 30, reply };
  const parse = (data: unknown) => parseClientMessage(JSON.stringify(data));
  expect(parse(message)).toEqual(message);
  const swap = { t:'betaAgain', at:30, style:'reverse' };
  expect(parse(swap)).toEqual(swap);
  expect(parse({ ...swap, style:'bad' })).toBeNull();
  expect(parse({ ...swap, at:-1 })).toBeNull();
  expect(parse({ t: 'seek', time: 0, edition: 'bad' })).toBeNull();
  expect(parse({ t: 'seek', time: 0, edition: OFFICIAL_ID })?.t).toBe('seek');
  for(const edition of [BETA1_ID,BETA2_ID,SIX_ENTRY_ID,'v1.3']){
    expect(parse({ t: 'seek', time: 0, edition })).toBeNull();
    expect(parse({ t: 'create', time: 0, edition })).toBeNull();
    expect(parse({ t: 'join', code: 'ABCDE', edition })).toBeNull();
  }
  expect(parse({t:'seek',time:0})).toEqual({t:'seek',time:0,edition:OFFICIAL_ID});
  const bad = [{ settled: -1 }, { settled: 1.2 }, { behind: 'no' }, { enjoyed: 0 }, { options: 6 },
    { specialty: 'unknown' }, { changes: [{ ply: 0, surprise: null, clear: 4 }] },
    { prediction: 'me' }, { settled: 0, prediction: 'W' }, { changes: [{ ply: 3, surprise: 3, clear: 5, understood: 7 }] },
    { changes: Array(2).fill({ ply: 1, surprise: 4, clear: 4 }) },
    { settled: null, behind: null, enjoyed: null, options: null, specialty: null }];
  for (const patch of bad) expect(parse({ ...message, reply: { ...reply, ...patch } })).toBeNull();
});

test('再起動と持ち時間加算をまたいで実時間を測る。最後まで不明は未回答と別', () => {
  expect(new Room('chess', tc).state.edition).toBe(OFFICIAL_ID);
  const a = new Room('chess', tc, [], undefined, OFFICIAL_ID);
  a.begin(500, true);
  expect(a.play('W', 0, move('e2','e4'), 1500, 125).ok).toBe(true);
  expect(a.play('W', 1, move('e4','e5'), 1600, 0).ok).toBe(false);
  const b = new Room(a.start, tc, [...a.turns], a.clocksAt(2000), OFFICIAL_ID, a.timing(2000));
  b.begin(10000);
  expect(b.play('B', 1, move('e7','e5'), 11500, 0).ok).toBe(true);
  b.resign('W', 15500);
  const clock = b.timing(15500)!;
  expect(clock).toEqual({ elapsedMs: 7000, movesMs: [1000, 3000], autoStart: true });
  const row = { game: { modes: b.state.modes, result: b.state.result!, turns: b.turns },
    time: { ...clock, tc, seek: true, abandoned: false }, replies: { W: reply }, seats: {} };
  expect(together(row).state).toBe('missing');
  const both = (settled: number | null) => together({ ...row, replies: { W: reply, B: { ...reply, settled } } });
  expect(both(0).state).toBe('unsure');
  expect(both(null).state).toBe('missing');
  expect(both(2)).toEqual({ state: 'both', seconds: 4, moves: 0 });
  expect(both(1)).toEqual({ state: 'both', seconds: 6, moves: 1 });
});

test('常連の反復を抑え、同じ相手に別の開始を選んだ場合と先後を交換した場合を区別', () => {
  function row(mode: 'chess'|'go'|'reversi', who: number, won: boolean, automatic=false) {
    const first = mode==='chess' ? 'W' : 'B', second = first==='B' ? 'W' : 'B';
    const room = new Room(mode,tc,[],undefined,OFFICIAL_ID);
    room.begin(0,automatic);
    room.resign(won ? second : first,2000);
    return { game:{ modes:room.state.modes, result:room.state.result!, turns:room.turns }, replies:{},
      time:{ ...room.timing(2000)!, tc, seek:true, abandoned:false }, seats:{ [first]:who, [second]:3-who } };
  }
  const games = [row('go',1,true),row('go',1,true),row('go',2,false),row('chess',1,false),row('reversi',1,true,true)];
  const a = matchedStarts(games);
  expect(a.allStarts).toBe(0);
  expect(a.gapPoints).toBeNull();
  expect(a.swapped[1]!.first).toMatchObject({ n:1, mean:.5 });
  const b = matchedStarts([...games,row('reversi',1,false)]);
  expect(b.sameFirstRates).toEqual([0,1,0]);
  expect(b.eligibleGames).toBe(5);
  expect(b.gapPoints).toBe(100);
  expect(b.pairs[0]!.differencePoints.mean).toBe(-100);
});

test('先後交替の2局を対にする。連続再戦、欠けた対局、時間切れ、席違いを混ぜない', () => {
  function row(mode:'chess'|'go'|'reversi', at:number, one:number, won:boolean, reverseOf?:number) {
    const first = mode==='chess' ? 'W' : 'B', second = first==='B' ? 'W' : 'B';
    const room = new Room(mode,tc,[],undefined,OFFICIAL_ID);
    room.begin(0);
    room.resign(won ? second : first,2000);
    return { at, game:{ edition:OFFICIAL_ID, modes:room.state.modes, result:room.state.result!, turns:room.turns },
      time:{ ...room.timing(2000)!, tc, seek:true, abandoned:false, reverseOf }, replies:{},
      seats:{ [first]:one, [second]:3-one } };
  }
  const games = [row('go',1,1,true),row('go',2,2,false,1),row('go',3,1,false,2),
    row('chess',4,1,false),row('chess',5,2,false,4),row('reversi',6,2,true),row('reversi',7,1,true,6)];
  const { complete, byStart, rates, allStarts, gapPoints, omitted } = reversePairs(games);
  expect(complete).toBe(3);
  expect(rates).toEqual([0,.5,1]);
  expect(allStarts).toBe(1);
  expect(gapPoints).toBe(100);
  expect(byStart[1]!.equalPair).toMatchObject({ n:1,mean:.5 });
  expect(byStart[1]).toMatchObject({ samePersonWonBoth:1,withDraw:0,firstWonBoth:0,secondWonBoth:0 });
  expect(omitted.continuation).toBe(1);
  expect(matchedStarts(games).eligibleGames).toBe(3);
  const b=row('go',9,2,true,8);
  const a=row('go',8,1,true);
  expect(reversePairs([b])).toMatchObject({ complete:0, gapPoints:null, omitted:{ invalid:1 } });
  expect(reversePairs([a,row('go',9,1,true,8)]).complete).toBe(0);
  expect(reversePairs([a,row('chess',9,2,true,8)]).complete).toBe(0);
  expect(reversePairs([a,b,b]).complete).toBe(1);
  b.time.abandoned=true;
  expect(reversePairs([a,b]).omitted.timeoutOrDisconnect).toBe(1);
  a.time.autoStart=true;
  expect(reversePairs([a,b]).omitted.automatic).toBe(1);
});

test('集計は試験版だけ。対戦者の名前と生の回答は公開せず、削除も反映', () => {
  const folder = mkdtempSync(join(tmpdir(), 'fd2zp-feedback-'));
  const db = join(folder, 'test.db');
  const store = new Store(db);
  try {
    const W = store.login('w'.repeat(32)), B = store.login('b'.repeat(32));
    const a = new Room('chess', tc, [], undefined, OFFICIAL_ID);
    a.begin(0);
    a.play('W', 0, { ...move('e2','e4'), change: 'go' }, 1000, 0);
    a.play('B', 1, { move: { type: 'pass' } }, 2000, 0);
    a.play('W', 2, { move: { type: 'pass' } }, 5000, 0);
    expect(a.state.result).toBeTruthy();
    const game = { edition: OFFICIAL_ID, players: { W: store.profile(W), B: store.profile(B) },
      modes: a.state.modes, result: a.state.result!, turns: a.turns };
    const timing = { ...a.timing(5000)!, tc, seek: false, abandoned: false };
    for(const edition of [BETA1_ID,BETA2_ID,SIX_ENTRY_ID,undefined]) {
      expect(()=>store.finish({ W, B }, {...game,edition},true,timing)).toThrow();
    }
    store.finish({ W, B }, { ...game, edition: undefined }, false);
    const at = store.finish({ W, B }, game, false, timing);
    const changes = [{ ply: 1, surprise: 4, clear: 5, understood: 2 }];
    expect(store.saveBetaReply(B, at, 'W', reply)).toBe(false);
    expect(store.saveBetaReply(W, at, 'W', { ...reply, changes: [{ ...changes[0]!, understood: 3 }] })).toBe(false);
    expect(store.saveBetaReply(W, at, 'W', { ...reply, changes, prediction: 'W' })).toBe(true);
    expect(store.saveBetaReply(B, at, 'B', { ...reply, specialty: 'go', settled: 2, prediction: 'B' })).toBe(true);
    const summary = () => betaSummary(db)[OFFICIAL_ID]!;
    const x = summary();
    expect(x.all.n).toBe(1);
    expect(x.chosen.gapPoints).toBeNull();
    expect(x.experience.settled.seconds.mean).toBe(3);
    expect(x.experience.settled.byPrediction.disagree!.n).toBe(1);
    expect(x.pace[0]!.watch).toBeNull();
    expect(x.pace[0]!.seconds.q90).toBe(5);
    expect(x.experience.changes['chess>go/actor']!.followThrough[0]!.byThen).toBe(1);
    expect(x.experience.changes['chess>go/actor']!.followThrough[1]!.n).toBe(0);
    expect(x.experience.changes['chess>go/actor']!.surprise.mean).toBe(4);
    expect(x.experience.changes['chess>go/opponent']!.surprise.mean).toBeNull();
    const analysis = analyzeTrial(db)[OFFICIAL_ID]!.all;
    expect(analysis.games).toBe(1);
    expect(analysis.changes).toBe(1);
    expect(analysis.changeByDepth.open!.byRole.actor!.surprise.mean).toBe(4);
    expect(analysis.changeByDepth.open!.byRole.opponent!.surprise.missing).toBe(1);
    expect(analysis.settled.forced!.seconds.mean).toBe(3);
    expect(analysis.settled.forced!.expectation.different).toBe(1);
    expect(analysis.final.behind!.defenses.multiple!.seats).toBe(2);
    expect(JSON.stringify(analysis)).not.toContain(game.players.W.name);
    expect(JSON.stringify(analysis)).not.toContain(String(at));
    expect(x.reportedSpecialties['chess/go']!.n).toBe(1);
    expect(x.ownStartByPriorGames['1-5']!.fraction).toBe(1);
    expect(x.specialtiesByStart['chess/go']!.ownFirst['1-5']!.n).toBe(1);
    expect(JSON.stringify(x)).not.toContain(game.players.W.name);
    expect(JSON.stringify(x)).not.toContain(String(at));
    store.deleteAccount(W);
    expect(summary().experience.withReply).toBe(1);
    expect(summary().experience.settled.counts.missing).toBe(1);
    expect(analyzeTrial(db)[OFFICIAL_ID]!.all.settled.missing!.games).toBe(1);
    store.deleteAccount(B);
    expect(betaSummary(db)).toEqual({});
    expect(analyzeTrial(db)).toEqual({});
    store.shortBeta(OFFICIAL_ID, 'chess', 'resign');
    expect(summary().shorterThanTwoMoves[0]!.n).toBe(1);
  } finally {
    store.close();
    rmSync(folder, { recursive: true });
  }
});
