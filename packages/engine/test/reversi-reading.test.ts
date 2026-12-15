import { describe, expect, it } from 'vitest';
import { newGame, playTurn, legalMoves, BETA1_ID, type Color, type GameState } from '../src/index';
import { readDiscs, canReadDiscs } from '../src/reading';

function position(pattern:string,turn:Color):GameState {
  const s=newGame('reversi',BETA1_ID);
  s.modes=['chess','go','reversi'];
  s.turn=turn;
  s.board=Array.from(pattern,(color,i)=>color==='.'?null:{color:color as Color,id:i,kind:'P'});
  return s;
}

// 記号だけ違う着手をまとめ、通常の着手と勝敗判定を使う独立の全列挙。
function children(s:GameState) {
  const moves=legalMoves(s);
  return moves.filter((m,i)=>m.type==='pass'||(m.type==='place'&&
    moves.findIndex(x=>x.type==='place'&&x.at===m.at)===i)).map(m=>({
    at:m.type==='place'?m.at:null,s:playTurn(s,m),
  }));
}

function result(s:GameState,actor:Color):number {
  if(s.result) {
    const d=s.board.reduce((v,p)=>v+(!p?0:p.color===actor?1:-1),0);
    return d;
  }
  const scores=children(s).map(n=>result(n.s,actor));
  return s.turn===actor?Math.max(...scores):Math.min(...scores);
}

describe('切り札を使い終えたリバーシの石差',()=>{
  it('変更を残せる盤、9空き、終局済みを断る',()=>{
    const a=position('WB.'+'W'.repeat(61),'W');
    const pending={...a,modes:['go','reversi'] as GameState['modes']};
    expect(canReadDiscs(pending)).toBe(false);
    expect(()=>readDiscs(pending)).toThrow(RangeError);
    expect(canReadDiscs(position('WB'+'W'.repeat(53)+'.'.repeat(9),'W'))).toBe(false);
    expect(canReadDiscs(children(a)[0].s)).toBe(false);
    expect(canReadDiscs({...a,stage:'change'})).toBe(false);
  });

  it('パスと両者置けない終局とを分け、空きを勝者に足さない',()=>{
    const cells='WB.'+'W'.repeat(60)+'.';
    expect(readDiscs(position(cells,'W'))).toEqual([{at:2,margin:63,replies:[]}]);
    expect(readDiscs(position(cells,'B'))).toEqual([{at:null,margin:-63,replies:[{at:2,margin:-63}]}]);
  });

  it('通常の手順で5空きまで指してから全枝を調べ、手番と符号と石差を照合',()=>{
    let tested=0;
    for(let seed=0;seed<8;seed++){
      let s=newGame('reversi',BETA1_ID);
      s.modes=['chess','go','reversi'];
      while(!s.result&&s.board.filter(x=>!x).length>5) {
        const next=legalMoves(s);
        s=playTurn(s,next[(13*s.log.length+seed*71)%next.length]);
      }
      if(s.result) continue;
      const json=JSON.stringify(s);
      const expected=children(s).map(a=>({at:a.at,margin:result(a.s,s.turn),
        replies:children(a.s).map(b=>({at:b.at,margin:result(b.s,s.turn)}))}));
      expect(readDiscs(s)).toEqual(expected);
      expect(JSON.stringify(s)).toBe(json);
      tested++;
    }
    expect(tested).toBeGreaterThanOrEqual(5);
  });
});
