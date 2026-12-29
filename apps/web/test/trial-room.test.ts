import {describe,expect,it} from 'vitest';
import {
  OFFICIAL,OFFICIAL_ID,BETA1_ID,BETA2_ID,isInCheck,newGame,checkReply,parseSquare,
  inCheck,isMatchEdition,legalMoves,playQuietKing,playTurn,opensIn,applyMove,MODES,
  reversiLegalPoints, squareName, trialSettings,
  type GameState, type Move,
} from '@three-rules/engine';
import {available,firstChanceReplay,firstChanceReplies,plans,positions,trialStart,twoPaths,whitePuzzle,variants} from '../src/study/trial-room';
import {threats} from '../src/study/guard';
import {notation,token} from '../src/study/study-move';
import {options} from '../src/study/even';
import {perform} from '../src/study/read';

function choose(s:GameState,at:string):Move {
  return legalMoves(s).find(m=>notation(token(m))===at)!;
}

describe('正式ルール v1.0',()=>{
  function position(i:number) {
    const p=positions[i]!;
    return p.moves.reduce(perform,newGame(p.start));
  }
  it('初期設定は6か所とチェックの切り返しルールチェンジの両方を採用。β1も保つ',()=>{
    expect(OFFICIAL).toEqual({...trialSettings(BETA2_ID),id:OFFICIAL_ID});
    expect(OFFICIAL).toEqual({...trialSettings(variants.six),id:OFFICIAL_ID,checkReply:true});
    expect(OFFICIAL).toEqual({...trialSettings(variants.check),id:OFFICIAL_ID,reversiPoints:6});
    expect(trialSettings(BETA1_ID)).toMatchObject({chessMinimum:13,secondFrom:23,reversiPoints:5});
    expect(trialSettings(BETA1_ID)?.checkReply).toBeFalsy();
    expect(newGame('chess').edition).toBe(OFFICIAL_ID);
  });
  it('自分の王が攻撃されていても継承でチェスに入れる。元の王は同じマス・色のポーン',()=>{
    const initial=position(15);
    const before=applyMove(initial,choose(initial,'Bc7'));
    const ready=applyMove(before,choose(before,'Qb7'));
    expect(isInCheck(ready.board,'W')).toBe(true);
    const chess=playTurn(before,choose(before,'Qb7'),'chess');
    for(const [sq,kind] of [['d3','P'],['d6','P'],['c7','K'],['e3','K']] as const){
      const n=parseSquare(sq);
      expect(chess.board[n]).toEqual({...ready.board[n],kind});
    }
    expect(inCheck(chess,'W')).toBe(false);
    expect(inCheck(chess,'B')).toBe(true);
    expect(checkReply(chess)).toBe(false);
    expect(()=>playTurn(chess,choose(chess,'c7–d8'),'go')).toThrow();
  });
  it('移行時のチェックと相手のチェスの着手によるチェックを区別する',()=>{
    const s=position(11);
    expect(checkReply(s)).toBe(true);
    expect(playTurn(s,choose(s,'e7–d6'),'go').mode).toBe('go');
    const w=position(14);
    const entry=playTurn(w,choose(w,'Bd3'),'chess');
    expect(inCheck(entry)).toBe(true);
    expect(checkReply(entry)).toBe(false);
    expect(()=>playTurn(entry,choose(entry,'c2–c3'),'go')).toThrow();
  });
  it('囲碁からの変更は双方6か所。5か所で可能だったc4は不可',()=>{
    const s=position(13);
    expect([...options(s).at].map(squareName)).toEqual(['e4']);
    expect(()=>playTurn(s,{type:'place',at:26,kind:'P'},'reversi')).toThrow();
    expect(playTurn(s,choose(s,'Pe4'),'reversi').mode).toBe('reversi');
  });
});

describe('試案で一局',()=>{
  it('開始3種、途中15局面。試案にはネット対局の受付を開かない',()=>{
    expect(isMatchEdition(variants.twin)).toBe(false);
    expect(isMatchEdition(variants.answer)).toBe(false);
    expect(isMatchEdition(variants.later)).toBe(false);
    expect(isMatchEdition(variants.check)).toBe(false);
    expect(isMatchEdition(variants.six)).toBe(false);
    expect(isMatchEdition(variants.beta)).toBe(false);
    for(const plan of plans){
      for(const start of MODES) expect(trialStart(0,plan,start).mode).toBe(start);
      positions.forEach((p,i)=>{
        const go=()=>trialStart(i,plan,p.start);
        if(!available(p,plan)) expect(go).toThrow();
        else {
          const s=go();
          expect(s.stage).toBe('move');
          expect(s.log).toHaveLength([0,68,1,5,16,15,33,3,18,63,16,22,18,9,17,10][i]!);
          expect(s.edition).toBe(variants[plan]);
          if(i===2 || i===3 || i===7){
            expect(s.turn).toBe('W');
            expect(legalMoves(s)).toHaveLength(i===2 ? 18 : i===7 ? 36 : 20);
          }
        }
      });
    }
    expect(()=>trialStart(-1,'beta','go')).toThrow();
  });
  it('11手目。着点は6つ。白の全36通りに対して黒が先に変えられる着点は一つ',()=>{
    const s=trialStart(15,'six','reversi');
    const moves=legalMoves(s);
    expect(moves).toHaveLength(24);
    const best:string[]=[];
    for(const m of moves){
      const state=applyMove(s,m);
      expect(state.stage).toBe('move');
      const info=firstChanceReplies(state);
      const pawns=legalMoves(state).filter(x=>x.type==='place'&&x.kind==='P').map(x=>applyMove(state,x));
      if(info.early){
        expect(pawns.some(p=>p.stage==='change')).toBe(true);
        continue;
      }
      best.push(notation(token(m)));
      expect(info).toEqual({total:36,early:0,answers:36});
      expect(pawns).toHaveLength(9);
      for(const p of pawns)expect(legalMoves(p).some(x=>
        x.type==='place'&&x.kind==='P'&&applyMove(p,x).stage==='change')).toBe(true);
    }
    expect(best.sort()).toEqual(['Be2','Ne2','Pe2','Re2']);
  });
  it('AIの実戦。12手目に8対8。ビショップとルークが王を継ぎ、14手目で白が詰ませる',()=>{
    const a=firstChanceReplay();
    expect(a.map(s=>s.log.length)).toEqual([10,11,12,12,13,14]);
    expect(a.map(s=>s.board.filter(p=>p?.color==='B').length)).toEqual([6,9,8,8,8,8]);
    expect(a[2]!.stage).toBe('change');
    expect(a[2]!.board[50]).toMatchObject({kind:'B',color:'B'});
    expect(a[2]!.board[20]).toMatchObject({kind:'R',color:'W'});
    expect(a[3]!.board[50]).toMatchObject({kind:'K',color:'B'});
    expect(a[3]!.board[20]).toMatchObject({kind:'K',color:'W'});
    expect(inCheck(a[3]!,'B')).toBe(true);
    expect(legalMoves(a[3]!).map(m=>notation(token(m)))).toEqual(['c7–d8']);
    expect(a[5]!.result).toMatchObject({winner:'W',reason:'checkmate'});
  });
  it('白の48択。唯一のBd3で白王がa3。黒王がc3に出たら開き王手が2通り',()=>{
    const {actual,chess,capture}=whitePuzzle();
    const s=chess[0]!;
    expect(s.turn).toBe('W');
    expect(s.board[10]).toMatchObject({color:'B',kind:'K'});
    expect(s.board[16]).toMatchObject({color:'W',kind:'P'});
    expect(legalMoves(s)).toHaveLength(48);
    const proof=threats(s);
    expect(proof.declarations).toBe(48);
    expect(proof.wins).toHaveLength(1);
    expect(proof.wins[0]!.entry).toEqual(chess[1]);
    expect(chess[1]!.board[16]).toMatchObject({color:'W',kind:'K'});
    expect(chess[1]!.log.at(-1)!.flipped).toEqual([18]);
    expect(legalMoves(chess[1]!)).toEqual([{type:'move',from:10,to:18}]);
    expect(chess[2]!.stage).toBe('move');
    const ends=legalMoves(chess[2]!).filter(m=>applyMove(chess[2]!,m).result?.reason==='checkmate');
    expect(ends.map(m=>notation(token(m))).sort()).toEqual(['b4–b5','b4–c5']);
    for (const path of [chess,capture]) {
      expect(path[3]!.result).toMatchObject({winner:'W',reason:'checkmate'});
      expect(inCheck(path[3]!,'B')).toBe(true);
    }
    expect(actual[1]!.log.at(-1)!.flipped).toHaveLength(5);
    expect(actual[1]!.board[30]).toMatchObject({color:'W',kind:'Q'});
    expect(inCheck(actual[1]!)).toBe(true);
    expect(actual[2]!.board[9]).toMatchObject({color:'B',kind:'K'});
    expect(actual[3]!.board[14]).toMatchObject({color:'W',kind:'Q'});
    expect(inCheck(actual[3]!)).toBe(true);
    expect(actual[3]!.stage).toBe('move');
  });
  it('六つ目の入り口。e4の4駒種だけ。5か所なら6着点。棋譜も再生して照合する',()=>{
    const five=trialStart(13,'answer','go');
    const six=trialStart(13,'six','go');
    expect(five.board).toEqual(six.board);
    expect(six.turn).toBe('W');
    expect(trialSettings(variants.six)).toEqual({...trialSettings(variants.answer),id:variants.six,reversiPoints:6});
    expect([...options(five).at].map(squareName).sort()).toEqual(['c4','c5','c6','e4','e6','e7']);
    expect(options(six).turns.map(token).sort()).toEqual([32924,32988,33052,33116]);
    const alt={type:'place',at:26,kind:'P'} as const;
    expect(playTurn(five,alt,'reversi').mode).toBe('reversi');
    expect(()=>playTurn(six,alt,'reversi')).toThrow();
    for(const m of options(six).turns){
      const t=playTurn(six,m,'reversi');
      expect(t.turn).toBe('B');
      expect(reversiLegalPoints(t.board,'B').map(squareName)).toEqual(['e3','f3','g5','h5','c7','d7']);
      expect(reversiLegalPoints(t.board,'W').map(squareName)).toEqual(['d4','f4','c6','e6','f6','e8']);
    }
    const end=[33116,49156,32980,33084,33139,32951,49152,33130,33129,33121,32793,32936,33137,33112,33147,33016,33145,
      49153,33018,49152,49153,33132,33074,49153,33120,33133,49153,33105,33135,49153,33126,33117,49153,33118,33119,
      49153,33127,49152,49153,33111,49152,49153,33140,49152,49153,33125,49152,33110,49152,33109,49152,33100].reduce(perform,six);
    expect(end.log).toHaveLength(50);
    expect(end.result).toMatchObject({winner:'W',score:{B:0,W:42}});
  });
  it('一手で二枚。19手目に黒王がe5を取り、囲碁ならd5の白も消える。白の次の着点は同じg5',()=>{
    const {actual,chess}=twoPaths();
    const s=actual[0]!;
    expect(s.turn).toBe('B');
    expect(legalMoves(s)).toEqual([{type:'move',from:37,to:36}]);
    for(const square of [35,36])expect(s.board[square]).toMatchObject({color:'W',kind:'P'});
    expect(options(trialStart(12,'answer','reversi')).turns).toHaveLength(0);
    expect(chess[1]!.board[35]).toMatchObject({color:'W',kind:'P'});
    expect(chess[1]!.board[36]).toMatchObject({color:'B',kind:'K'});
    expect(actual[1]!.board[35]).toBeNull();
    expect(actual[1]!.board[36]).toEqual(chess[1]!.board[36]);
    expect(legalMoves(chess[1]!).filter(m=>playTurn(chess[1]!,m).result?.reason==='checkmate'))
      .toEqual([{type:'move',from:6,to:38}]);
    expect(chess[2]!.result).toMatchObject({reason:'checkmate',winner:'W'});
    expect(chess[2]!.board[38]).toMatchObject({color:'W',kind:'R'});
    expect(actual[2]!.board[38]).toMatchObject({color:'W',kind:'P'});
    expect(actual.map(p=>p.log.at(-1)!.ply)).toEqual([18,19,20,21,22,23,24,25,26,27]);
    const end=actual.at(-1)!;
    expect(end.result).toMatchObject({reason:'goScore',winner:'B'});
    expect(end.result!.score!.B-end.result!.score!.W).toBe(3.5);
  });
  it('王の逃げ道。チェスを続けると一手詰め。チェックの切り返しルールチェンジなら同じ手で囲碁に切り返せる',()=>{
    for(const plan of ['answer','check'] as const) {
      const s=trialStart(11,plan,'reversi');
      expect(s.turn).toBe('B');
      expect(s.mode).toBe('chess');
      expect(legalMoves(s).map(m=>notation(token(m)))).toEqual(['e7–d6']);
      const m=legalMoves(s)[0]!;
      const stay=playTurn(s,m);
      expect(legalMoves(stay).filter(f=>playTurn(stay,f).result?.winner==='W')
        .map(f=>notation(token(f)))).toEqual(['c5–c6']);
      if (plan==='answer') {
        expect(options(s).turns).toHaveLength(0);
        expect(()=>playTurn(s,m,'go')).toThrow();
      } else {
        expect(options(s).turns).toEqual([m]);
        const go=playTurn(s,m,'go');
        expect(go.mode).toBe('go');
        expect(go.turn).toBe('W');
        expect(go.stage).toBe('move');
        expect(legalMoves(go).some(x=>x.type==='place')).toBe(true);
      }
    }
  });
  it('白の置き土産。黒の48通りの変更の中で3手詰めは1通り。ナイトの開き王手は4通り',()=>{
    for(const plan of ['answer','later','check'] as const){
      const s=trialStart(10,plan,'reversi');
      expect(s.turn).toBe('B');
      expect(s.log.at(-1)!.squares[0]).toBe(13);
      expect(s.board[13]).toMatchObject({kind:'N',color:'W'});
      const all=options(s).turns;
      expect(all).toHaveLength(48);
      const win=all.filter(m=>{
        const a=playTurn(s,m,'chess');
        return legalMoves(a).every(r=>{
          const b=playTurn(a,r);
          return legalMoves(b).some(f=>playTurn(b,f).result?.winner==='B');
        });
      });
      expect(win.map(m=>notation(token(m)))).toEqual(['Bd2']);
      const q=playTurn(s,win[0]!,'chess');
      expect(q.board[13]).toEqual({...s.board[13],color:'B'});
      expect(q.board[12]).toMatchObject({kind:'R',color:'B'});
      expect(legalMoves(q).map(m=>notation(token(m)))).toEqual(['e3–e2']);
      const next=playTurn(q,legalMoves(q)[0]!);
      expect(legalMoves(next).filter(f=>playTurn(next,f).result?.winner==='B')
        .map(f=>notation(token(f))).sort()).toEqual(['f2–d1','f2–d3','f2–g4','f2–h3']);
    }
  });
  it('残り二マス。応答23では10枚返しに応じて、白がどちらに置いても3手詰み',()=>{
    expect(()=>trialStart(9,'twin','go')).toThrow();
    for(const plan of ['beta','answer','later','check'] as const){
      const s=trialStart(9,plan,'go');
      expect(s.turn).toBe('W');
      expect(s.log[9]!.squares).toEqual([63]);
      expect(s.board[63]).toMatchObject({kind:'B',color:'W',id:10});
      expect(s.log.at(-1)!.flipped).toHaveLength(10);
      expect(opensIn(s)).toBe(plan==='beta'?9:0);
      expect(legalMoves(s).map(m=>notation(token(m))).sort()).toEqual(['Pe1','Pf1']);
      for(const at of ['Pe1','Pf1']){
        const move=choose(s,at);
        const keep=playTurn(s,move);
        expect(legalMoves(keep)).toHaveLength(1);
        expect(playTurn(keep,legalMoves(keep)[0]!).result).toMatchObject({
          winner:'B',score:at==='Pe1'?{W:29,B:35}:{W:23,B:41}});
        if(plan==='beta'){
          expect(()=>playTurn(s,move,'chess')).toThrow();
          continue;
        }
        const a=playTurn(s,move,'chess');
        expect(a.board[47]).toMatchObject({kind:'K',color:'B'});
        expect(legalMoves(a).map(m=>notation(token(m)))).toEqual(['f6–g5']);
        const b=playTurn(a,legalMoves(a)[0]!);
        expect(legalMoves(b).filter(m=>playTurn(b,m).result?.winner==='W')
          .map(m=>notation(token(m)))).toEqual(['h8–g7']);
      }
    }
  });
  it('両隅の王。c2の駒の種類で詰む側が変わる',()=>{
    const s=trialStart(8,'twin','go');
    expect(s.turn).toBe('B');
    expect(s.mode).toBe('reversi');
    const a=playTurn(s,choose(s,'Nc2'),'chess');
    expect(legalMoves(a).map(m=>notation(token(m)))).toEqual(['a1–b1']);
    const b=playTurn(a,choose(a,'a1–b1'));
    expect(a.board[11]).toMatchObject({kind:'P',color:'B'});
    expect(s.board[11]).toMatchObject({kind:'P',color:'W'});
    const mates=legalMoves(b).filter(m=>playTurn(b,m).result?.winner==='B').map(m=>notation(token(m)));
    expect(mates.sort()).toEqual(['c3–b2','d2–d1=Q','d2–d1=R','d2–e1=Q','d2–e1=R']);
    for(const other of ['Rc2','Bc2','Pc2']){
      const c=playTurn(s,choose(s,other),'chess');
      expect(playTurn(c,choose(c,'f3–g2')).result).toMatchObject({winner:'W',reason:'checkmate'});
    }
  });
  it('1枚返しのあと通常の王と別の王を確定でき、元の盤は上書きしない',()=>{
    for(const [i,mine,move] of [[1,'B','Pg4'],[6,'W','Pb5']] as const){
      const s=trialStart(i,'twin','go');
      const m=choose(s,move);
      const a=playTurn(s,m,'chess'), b=playQuietKing(s,m);
      const first=a.log.at(-1)!.change!.crown!, next=b.log.at(-1)!.change!.crown!;
      expect(first.alternate).toBeUndefined();
      expect(next.alternate).toBe(true);
      expect(s.turn).toBe(mine);
      expect(first.kings[mine]).not.toBe(next.kings[mine]);
      expect(first.kings[mine==='W'?'B':'W']!==next.kings[mine==='W'?'B':'W']).toBe(i===6);
      expect(b.turn).toBe(a.turn);
      expect(b.mode).toBe('chess');
      expect(s.log.at(-1)?.change).toBeUndefined();
      expect(s.board).toEqual(trialStart(i,'twin','go').board);
      for(const edition of [variants.answer,variants.beta]) {
        expect(()=>playQuietKing({...s,edition},m)).toThrow();
      }
    }
  });
  it('同じ4枚返し直後に3版で0・16・20手。通常の応答15とβ1では次の王を選べない',()=>{
    const a=trialStart(4,'answer','go');
    expect(a.log.at(-1)!.flipped).toHaveLength(4);
    expect(opensIn(a)).toBe(0);
    expect(options(a).turns).toHaveLength(20);
    expect(options(trialStart(4,'twin','go')).turns).toHaveLength(16);
    expect(options(trialStart(4,'beta','go')).turns).toHaveLength(0);
    const m=options(a).turns[0]!;
    expect(()=>playQuietKing(a,m)).toThrow();
    expect(playTurn(a,m,'chess').mode).toBe('chess');
    const b=trialStart(5,'answer','reversi');
    expect(b.log.at(-1)!.captured).toHaveLength(1);
    expect(opensIn(b)).toBe(0);
    expect(options(b).turns).toHaveLength(17);
    const stay=options(b).turns.find(m=>!applyMove(b,m).log.at(-1)?.captured.length)!;
    expect(opensIn(playTurn(b,stay))).toBeGreaterThan(0);
  });
});
