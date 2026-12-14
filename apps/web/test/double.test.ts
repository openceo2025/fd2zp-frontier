import { expect, test } from 'vitest';
import { legalMoves, nextMode, type Color, type GameState, type Move } from '@three-rules/engine';
import { choice, firstIndex, puzzles, walk, type Step } from '../src/study/double';
import { perform } from '../src/study/read';

const kinds='KQRBNP';
function token(m:Move) {
  if (m.type==='pass') return 0xc000;
  if (m.type==='place') return 0x8000|(kinds.indexOf(m.kind)<<6)|m.at;
  return m.from|(m.to<<6)|((m.promotion?kinds.indexOf(m.promotion):0)<<12);
}
function* turns(s:GameState, noChange=false) {
  for (const m of legalMoves(s)) {
    const a=token(m);
    const t=perform(s,a);
    if (t.stage!=='change') {
      yield {tokens:[a],state:t};
    } else {
      const mode=nextMode(t);
      if (!mode) throw Error('missing mode');
      const change=0xc002+['chess','go','reversi'].indexOf(mode);
      for(const b of noChange?[0xc001]:[0xc001,change]) yield {tokens:[a,b],state:perform(t,b)};
    }
  }
}

function check(s:Step,winner:Color):number {
  const t=s.state;
  if(t.result) {
    expect(t.result.winner).toBe(winner);
    expect(s.count).toBe(1);
    expect(s.moves).toHaveLength(0);
    return 1;
  }
  if(t.turn!==winner) {
    const legal=Array.from(turns(t),m=>m.tokens.join(',')).sort();
    expect(s.moves.map(m=>m.tokens.join(',')).sort()).toEqual(legal);
  } else {
    expect(s.moves).toHaveLength(1);
  }
  const n=s.moves.reduce((v,m)=>v+check(m.to,winner),0);
  expect(n).toBe(s.count);
  return n;
}

function couldWinWithoutChanging(s:GameState,actor:Color,d:number):boolean {
  if(s.result || !d) return s.result?.winner===actor;
  const seek=actor===s.turn;
  for(const m of turns(s,seek)) if(couldWinWithoutChanging(m.state,actor,d-1)===seek) return seek;
  return !seek;
}

test('切り札の二択。15問の両側から勝ちが強制され、受け手の宣言・パス・昇格も網羅する',()=>{
  expect(puzzles).toHaveLength(15);
  const bases=new Set<string>();
  let count=0;
  for(const q of puzzles) {
    const {position,paths,winners,answer}=choice(q);
    bases.add(JSON.stringify([position.turn,position.board.map(d=>d?[d.color,d.kind]:null)]));
    expect(q.variant).toBe(answer);
    for(const k of [0,1] as const) {
      count+=check(paths[k],winners[k]!);
      expect(walk(paths[k],[0])[1]).toBe(paths[k].moves[0]!.to);
    }
    if (answer!==0) {
      const block=q.routes[1].refute!;
      const t=Array.from(turns(paths[1].state)).find(m=>m.tokens.join(',')===block.join(','));
      expect(t).toBeDefined();
      expect(couldWinWithoutChanging(t!.state,position.turn,3)).toBe(false);
    }
  }
  expect(bases.size).toBe(puzzles.length);
  expect(count).toBe(121);
},30000);

test('切り札の二択の番号、裏付けと異なる答え、不完全な終局',()=>{
  expect(firstIndex(null)).toBe(0);
  expect(firstIndex('15')).toBe(14);
  expect(firstIndex('16')).toBe(0);
  const q=puzzles[0]!;
  expect(()=>choice({...q,variant:0})).toThrow();
  expect(()=>choice({...q,routes:[{winner:0,paths:[[]]},q.routes[1]]})).toThrow();
});
