import {describe,expect,it} from 'vitest';
import {
  ANSWER15_ID,BETA1_ID,findKing,inCheck,legalMoves,newGame,playTurn,squareName,
} from '@three-rules/engine';
import {
  after,allTurns,attacks,demonstration,examine,firstDifference,moveAt,route,winsInOne,pawnInstead,
} from '../src/study/two-queens';
import {notation,token} from '../src/study/study-move';

describe('二枚のクイーン',()=>{
  const boards=demonstration();
  it('白の12手目は36手。宣言と温存を分けて64通りのうち一つだけ',()=>{
    const start=boards[11]!;
    expect(start.edition).toBe(ANSWER15_ID);
    expect(legalMoves(start)).toHaveLength(36);
    const actions=[...allTurns(start)];
    expect(actions).toHaveLength(64);
    const good=attacks(start);
    expect(good.map(p=>[notation(token(p.move)),p.change])).toEqual([['Nf5',true]]);
    const answer=examine(start,good[0]!);
    expect(answer.lines).toBe(1);
    expect(token(answer.reply!.move)).toBe(route[12]);
    expect(answer.reply!.change).toBe(false);
    expect(winsInOne(answer.state).map(p=>notation(token(p.move)))).toEqual(['f4–h4']);
    const holding=examine(start,{...good[0]!,change:false});
    expect(holding.forced).toBe(false);
    expect(winsInOne(holding.state)).toHaveLength(0);
    expect(()=>examine(boards[10]!,good[0]!)).toThrow();
    expect(()=>examine({...start,edition:BETA1_ID},good[0]!)).toThrow();
  });
  it('昇格ではなく王の継承。元の黒王が白のポーンに、返したルークで仕留める',()=>{
    const a=boards[11]!,b=boards[12]!,c=boards[14]!;
    expect(a.board[7]?.kind).toBe('Q');
    expect(a.board[23]?.kind).toBe('Q');
    expect(b.log.at(-1)?.change?.crown?.retired).toEqual([21]);
    expect(b.board[21]).toMatchObject({kind:'P',color:'W'});
    expect(b.board[21]?.id).toBe(boards[3]!.board[21]?.id);
    expect(squareName(findKing(b.board,'B')!)).toBe('h3');
    expect(squareName(findKing(b.board,'W')!)).toBe('h1');
    expect(inCheck(b,'B')).toBe(true);
    expect(a.board[29]).toMatchObject({kind:'R',color:'B'});
    expect(b.board[29]).toMatchObject({kind:'R',color:'W'});
    expect(c.board[31]?.id).toBe(a.board[29]?.id);
    expect(c.result).toMatchObject({winner:'W',reason:'checkmate'});
    expect(firstDifference(c)).toBeNull();
    expect(firstDifference(after(a,{move:moveAt(a,route[11]),change:false}))).toBe(12);
    const alt=newGame('reversi',ANSWER15_ID);
    expect(firstDifference(playTurn(alt,legalMoves(alt).find(m=>token(m)!==route[0])!))).toBe(1);
    expect(firstDifference(alt)).toBeNull();
  });
  it('11手目の黒は同じd6で種類を変えても逃げられない。他に受けがある',()=>{
    const all=[...allTurns(boards[10]!)];
    expect(all).toHaveLength(28);
    for(const {move,state} of all.filter(({move})=>notation(token(move)).endsWith('d6'))){
      expect(move.type).toBe('place');
      const reply=attacks(state);
      expect(reply.map(p=>notation(token(p.move)))).toEqual(['Nf5']);
      const result=examine(state,reply[0]!);
      expect(result.lines).toBe(1);
      const pawn=pawnInstead(state);
      expect(pawn.result).toBeNull();
      expect(inCheck(pawn,'B')).toBe(true);
      expect(legalMoves(pawn).map(m=>notation(token(m))).sort()).toEqual(['h3–g3','h3–h4']);
      expect(winsInOne(result.state).map(p=>notation(token(p.move)))).toEqual(['f4–h4']);
    }
    expect(attacks(all.find(x=>notation(token(x.move))==='Rf1')!.state)).toHaveLength(0);
  });
});
