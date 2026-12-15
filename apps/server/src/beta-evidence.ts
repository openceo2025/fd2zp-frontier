// 既存のネットβを終局後にオフラインで調べる。サービスや対局中のAPIからは呼ばない。
import {
  applyMove, declareChange, declineChange, isEdition, legalMoves, mustChange, newGame, nextMode,
  type Color, type GameState, type Move,
} from '@three-rules/engine';
import { deepen, initialReading, type Reading } from '@three-rules/engine/reading';
import { discovery, optionsAndJoy, type Reaction } from './beta-experience';
import { by, byEdition, ratings, stat, together, type Row } from './beta-summary';

const colors = ['W','B'] as const;
const cap = 60000;

function read(s: GameState, depth = 5, budget = cap) {
  let a = initialReading();
  while (a.clear < depth && !a.limited && !a.win) a = deepen(s,a,budget);
  return a;
}

function replay(game: Row['game']) {
  if (!isEdition(game.edition) || !game.modes[0]) throw new Error('Unknown trial');
  const states = [newGame(game.modes[0],game.edition)];
  const changes = new Map<number, GameState>();
  for (const {move,change} of game.turns) {
    let s = applyMove(states.at(-1)!,move);
    if (change) {
      if (mustChange(s)) throw new Error('Forced switch outside the scope of the study');
      changes.set(states.length,declineChange(s));
      s = declareChange(s,change);
    } else if (s.stage === 'change') s = declineChange(s);
    states.push(s);
  }
  const last = states.at(-1)!;
  const r = game.result;
  if (last.mode !== r.mode || last.modes.join() !== game.modes.join() ||
      (last.result ? last.result.reason !== r.reason || last.result.winner !== r.winner :
        !['timeout','resign','agreement'].includes(r.reason))) throw new Error('Bad trial ending');
  return {states,changes};
}

function groupMove(m:Move) {
  if (m.type === 'pass') return 'pass';
  if (m.type === 'place') return String(m.at);
  return m.from+'-'+m.to;
}

/** 3手以内の負けを避ける手が複数あるか。置く駒、昇格、宣言の違いは同じ1手にまとめる。 */
export function defenses(s: GameState, budget = cap, stay = false) {
  if (s.stage !== 'move') throw new Error('Need a position before moving');
  const safe = new Set<string>();
  const uncertain = new Set<string>();
  for (const move of legalMoves(s)) {
    const k = groupMove(move);
    if (safe.has(k)) continue;
    if (budget <= 0) return 'unresolved';
    const step = applyMove(s,move);
    budget--;
    const choices = step.stage === 'change'
      ? [...(mustChange(step) ? [] : [declineChange(step)]),
          ...(stay ? [] : [declareChange(step,nextMode(step)!)])]
      : [step];
    for (const t of choices) {
      const r = t.result ? null : read(t,2,budget);
      budget -= r?.checked ?? 0;
      if (r?.limited) { uncertain.add(k); continue; }
      const winner = t.result ? t.result.winner : r?.win?.by;
      if (winner == null || winner === s.turn) {
        safe.add(k);
        if (safe.size >= 2) return 'multiple';
        break;
      }
    }
  }
  return [...uncertain].some(k=>!safe.has(k)) ? 'unresolved' : safe.size ? 'one' : 'none';
}

function strength(v: Reading, actor: Color, h = 5) {
  if (v.win && v.win.plies <= h) return v.win.by === actor ? 'actor' : 'opponent';
  return v.clear >= h ? 'open' : 'unresolved';
}

function feelings(v: Reaction[]) {
  return {
    seats:v.length,
    discovery:discovery(v),
    surprise:ratings(v.map(x=>x.vote?.surprise)), clear:ratings(v.map(x=>x.vote?.clear)),
    understood:by(v,x=>String(x.vote?.understood ?? 'missing'),a=>a.length),
    atDepth:[2,3,5].map(h=>{
      const eligible = v.filter(x=>x.remaining >= h);
      const reported = eligible.flatMap(x=>x.vote?.understood == null ? [] : [x.vote.understood]);
      return {h, eligible:eligible.length, reported:reported.length,
        byThen:reported.filter(d=>d >= 0 && d <= h).length};
    }),
  };
}

function examine(row: Row, respondents:readonly Color[] = colors) {
  const {game,replies,time} = row;
  const {states,changes} = replay(game);
  const cache = new Map<number,Reading>();
  function at(i:number) {
    if (!cache.has(i)) cache.set(i, read(states[i]!));
    return cache.get(i)!;
  }
  const end = together(row);
  let settled: {key: string; seconds?: number; moves?: number; expectation?: string} = {key:end.state};
  if (end.state === 'both') {
    const i = game.turns.length - end.moves!;
    const side = states[i]!.result ? null : at(i);
    const w = replies.W?.prediction, b = replies.B?.prediction;
    settled = {
      key: !side ? 'alreadyOver' : side.win ? 'forced' : side.limited ? 'unresolved' : 'open',
      seconds:end.seconds, moves:end.moves,
      expectation: !w || !b ? 'missing' : w !== b ? 'different' : !side?.win ? 'noProof' :
        w === side.win.by ? 'agreedWithProof' : 'againstProof',
    };
  }
  const shifts = Array.from(changes, ([i,keep])=>{
    const actor = states[i-1]!.turn;
    const cut = at(i), wait = read(keep);
    const next = [...changes.keys()].find(ply=>ply>i);
    const accounts: Reaction[] = respondents.map(c=>({
      role:c===actor?'actor':'opponent', remaining:game.turns.length-i,
      uninterrupted:next==null?game.turns.length-i:next-i-1,
      vote:replies[c]?.changes.find(z=>z.ply===i),
    }));
    const distance = cut.win?.plies;
    return {
      route:keep.mode+'>'+states[i]!.mode, accounts, actor, cut, wait,
      result:!cut.win ? null : Number(game.result.winner === cut.win.by),
      horizon:distance == null ? strength(cut,actor) : distance<=2 ? '1-2' : distance===3 ? '3' : '4-5',
    };
  });
  const final = [...changes.keys()].at(-1) ?? 0;
  const closing = respondents.map(c=>{
    // 宣言した側は、実際に相手の第一手を見た後。そこまで続かなかった局を分ける。
    const i = states[final]!.turn === c ? final : final+1;
    const r = replies[c];
    const onTurn = states[i] && !states[i]!.result;
    const available = onTurn ? defenses(states[i]!) : 'noTurn';
    // 実戦で最後だった種目で、その一手を切り替えずに指す場合も別に数える。
    const staying = onTurn ? defenses(states[i]!,cap,true) : 'noTurn';
    return {
      side: i===final ? 'first' : 'afterReply',
      behind:r?.behind === true ? 'behind' : r?.behind === false ? 'notBehind' : 'unknown',
      options:r?.options, enjoyed:r?.enjoyed, available, staying,
      outcome:game.result.winner == null ? 'draw' : c===game.result.winner ? 'won' : 'lost',
    };
  });
  return {
    mode:game.result.mode, settled, shifts, closing, plies:game.turns.length-final,
    abandoned:time.abandoned || game.result.reason==='timeout',
    kind:time.assigned ? 'assigned' : time.reverseOf!=null ? 'reversed' : time.autoStart ? 'automatic' : 'free',
  };
}

type Performance = ReturnType<typeof examine>;

function summary(games: Performance[]) {
  const shifts = games.flatMap(a=>a.shifts);
  const closing = games.flatMap(a=>a.closing);
  const ending = games.map(a=>a.settled);
  const people = (v: Performance['closing'])=>({
    seats:v.length, options:ratings(v.map(x=>x.options)), enjoyed:ratings(v.map(x=>x.enjoyed)),
    optionsAndJoy:optionsAndJoy(v),
  });
  const perception = (v:Performance['shifts'])=>({
    decisions:v.length, proofWinnerWon:stat(v.map(q=>q.result)),
    byRole:by(v.flatMap(x=>x.accounts),x=>x.role,feelings),
  });
  return {
    games:games.length, changes:shifts.length, lastPlies:stat(games.map(x=>x.plies)),
    experienceByRole:by(shifts.flatMap(s=>s.accounts),a=>a.role,discovery),
    settled:by(ending,x=>x.key,v=>({
      games:v.length, seconds:stat(v.map(x=>x.seconds)), remaining:stat(v.map(x=>x.moves)),
      expectation:by(v,x=>x.expectation ?? 'unavailable',a=>a.length),
    })),
    changeByDepth:by(shifts,x=>x.horizon,perception),
    changeByRoute:by(shifts,x=>x.route,v=>by(v,x=>x.horizon,perception)),
    paired:[2,3,5].map(h=>({
      h, cells:by(shifts,x=>strength(x.cut,x.actor,h)+'/'+strength(x.wait,x.actor,h),v=>v.length),
    })),
    pairedFeelings:by(shifts,x=>strength(x.cut,x.actor)+'/'+strength(x.wait,x.actor),perception),
    final:by(closing,x=>x.behind,v=>({
      ...people(v),
      defenses:by(v,x=>x.available,people),
      staying:by(v,x=>x.staying,people),
      paired:by(v,x=>x.available+'/'+x.staying,a=>a.length),
      byTurn:by(v,x=>x.side,w=>by(w,x=>x.available,people)),
      byOutcome:by(v,x=>x.outcome,w=>by(w,x=>x.available,people)),
    })),
  };
}

export function betaEvidence(rows: Row[]) {
  const games = rows.map(row=>examine(row));
  const chosen = games.filter(v=>!v.abandoned && v.kind==='free');
  return {
    nodeCap:cap, all:summary(games), chosenNoDisconnectOrTimeout:summary(chosen),
    assignedNoDisconnectOrTimeout:summary(games.filter(g=>g.kind==='assigned' && !g.abandoned)),
    chosenByLast:by(chosen,x=>x.mode,summary), groups:by(games,x=>x.kind,a=>a.length),
  };
}

/** 氏名、時刻、ID、棋譜や個々の回答を出力しない。集計結果も調査担当者用。 */
export const analyzeTrial = (file:string) => byEdition(file,betaEvidence);

/** AIには感想の回答欄がない。人間1人の回答と5手以内の証明だけを照合する。 */
export function aiPerception(rows:{row:Row;me:Color}[]) {
  const { settled:_, ...rest } = summary(rows.map(({row,me})=>examine(row,[me])));
  return rest;
}
