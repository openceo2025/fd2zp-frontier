import { expect } from 'vitest';
import { legalMoves, nextMode, type Color, type GameState, type Move } from '@three-rules/engine';
import type { Step } from '../src/study/double';
import { perform } from '../src/study/read';

const kinds='KQRBNP';
export function token(m:Move) {
  if (m.type==='pass') return 0xc000;
  if (m.type==='place') return 0x8000|(kinds.indexOf(m.kind)<<6)|m.at;
  return m.from|(m.to<<6)|((m.promotion?kinds.indexOf(m.promotion):0)<<12);
}
export function* turns(s:GameState, noChange=false) {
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

export function check(s:Step,winner:Color):number {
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

export function couldWinWithoutChanging(s:GameState,actor:Color,d:number):boolean {
  if(s.result || !d) return s.result?.winner===actor;
  const seek=actor===s.turn;
  for(const m of turns(s,seek)) if(couldWinWithoutChanging(m.state,actor,d-1)===seek) return seek;
  return !seek;
}
