import { expect, test } from 'vitest';
import {
  BETA1_ID, newGame, parseSquare, playTurn, type GameState, type Kind, type Move,
} from '@three-rules/engine';
import type { BetaReply } from '@three-rules/protocol';
import { betaEvidence, defenses } from '../src/beta-evidence';
import { endingWatch, type Row } from '../src/beta-summary';

// 65手目のジョーカー。白の出番を残したまま黒がチェスへ移る枝を試す。
function prepare() {
  let s=newGame('go',BETA1_ID);
  const prefix='Rd4 Ra1 Qb5 Ne5 Re4 Kf6 Nd6 Pb7 Nc3 Pg3 Bc4 Re7 Kd2 Pa7 Pc6 Pa8 Pd5 Ne6 Pc8 Pc1 '+
    'Bc2 Pa6 Pc7 Pa2 Pb6 Pb1 Pb8 Ph1 Pa5 Pa3 Pa8 Pg1 Pa6 Ph2 Ph8 Pf7 Pa7 Bb2 Pb3 Ph3 Pa4 Qf4 '+
    'Pg8 Pd3 Pd1 Pb4 Pc5 Pe1 Pf3 Bf8 Pe8 Pf2 Pg5 Ph6 Pf5 Pb7 Pd7 Pg6 Ph4 Pg4 Ph5 Ph7 Pg7 Pd8';
  for (const [i,hand] of prefix.split(' ').entries()) {
    s=playTurn(s,{type:'place',at:parseSquare(hand.slice(1)),kind:hand[0] as Kind},i===41?'reversi':undefined);
  }
  const pawn=(square:string):Move=>({type:'place',at:parseSquare(square),kind:'P'});
  const fire=playTurn(s,pawn('g2'),'chess');
  const wait=playTurn(s,pawn('g2'));
  const mate=playTurn(fire,{type:'move',from:parseSquare('f4'),to:parseSquare('g5')});
  const f1=playTurn(wait,pawn('f1'));
  const e3=playTurn(wait,pawn('e3'));
  const forced=playTurn(f1,pawn('e2'),'chess');
  return {fire,wait,mate,forced,f1,e3};
}

function sample(s:GameState):Row {
  const reply:BetaReply={
    behind:true,options:2,enjoyed:4,settled:65,prediction:'W',specialty:null,
    changes:[{ply:65,surprise:5,clear:4,understood:1}],
  };
  return {
    game:{
      edition:BETA1_ID,modes:s.modes,result:s.result!,
      turns:s.log.map(t=>({move:t.move,change:t.change?.to})),
    },
    time:{tc:{base:300000,inc:5000,byo:0},seek:false,abandoned:false,autoStart:false,
      movesMs:s.log.map(t=>t.ply*1000),elapsedMs:66000},
    replies:{B:reply,W:{...reply,behind:false,settled:64,changes:[]}},seats:{},
  };
}

test('65手目の宣言でどちらの勝ちになるか、読みの深さと実際の理解を混同しない',()=>{
  const {mate}=prepare();
  const x=sample(mate);
  const y=betaEvidence([x]);
  const r=y.all;
  expect(r.changes).toBe(2);
  expect(r.settled.forced!.seconds.mean).toBe(1);
  expect(r.settled.forced!.expectation.agreedWithProof).toBe(1);
  expect(r.paired[0]!.cells['opponent/open']).toBe(1);
  expect(r.paired[2]!.cells['opponent/actor']).toBe(1);
  expect(r.pairedFeelings['opponent/actor']!.byRole.actor!.surprise.mean).toBe(5);
  const late=r.changeByRoute['reversi>chess']!['1-2']!;
  expect(late.byRole.actor!.surprise.mean).toBe(5);
  expect(late.byRole.actor!.atDepth[0]!.eligible).toBe(0);
  expect(late.byRole.actor!.discovery.after[0]).toMatchObject({shorter:1,nextChange:0,eligible:0});
  expect(r.experienceByRole.actor!.surprisedAndUnderstood).toMatchObject({yes:1,missing:1});
  expect(r.final.behind!.optionsAndJoy.histogram[1]![3]).toBe(1);
  expect(late.byRole.opponent!.clear.n).toBe(0);
  expect(late.proofWinnerWon.mean).toBe(1);
  expect(r.final.behind!.defenses.noTurn!.seats).toBe(1);
  expect(r.final.notBehind!.defenses.multiple!.seats).toBe(1);
  expect(y.chosenByLast.chess!.games).toBe(1);
  expect(JSON.stringify(r)).not.toMatch(/movesMs|prediction|turns|seats":\{|\.db/);
  const reversed=betaEvidence([{...x,time:{...x.time,reverseOf:777}}]);
  expect(reversed.groups.reversed).toBe(1);
  expect(reversed.chosenNoDisconnectOrTimeout.games).toBe(0);
  const drawn=betaEvidence([{...x,time:{...x.time,assigned:true}}]);
  expect(drawn.groups.assigned).toBe(1);
  expect(drawn.chosenNoDisconnectOrTimeout.games).toBe(0);
  expect(drawn.assignedNoDisconnectOrTimeout.games).toBe(1);
  const stale={...x,game:{...x.game,result:{...x.game.result,winner:null}}};
  expect(()=>betaEvidence([stale])).toThrow();
},15000);

test('相手が勝ち切れない応手をまとめ、読めないときは0手と数えない',()=>{
  const {fire,wait,forced,f1,e3}=prepare();
  expect(defenses(fire)).toBe('multiple');
  expect(defenses(wait)).toBe('one');
  expect(defenses(forced)).toBe('none');
  expect(defenses(forced,1)).toBe('unresolved');
  expect(defenses(f1)).toBe('multiple');
  expect(defenses(f1,60000,true)).toBe('none');
  expect(defenses(e3)).toBe('multiple');
  expect(defenses(e3,60000,true)).toBe('one');
});

test('終盤の見直しは少数の常連だけで発火させない',()=>{
  const x=sample(prepare().mate);
  const game=(p:number):Row=>({...x,seats:{B:p,W:99},replies:{B:{...x.replies.B!,options:p<=5?1:5}}});
  const repeated=Array.from({length:60},()=>game(1));
  expect(endingWatch(repeated).options.review).toBeNull();
  const more=Array.from({length:30},(_,j)=>game(1+j%15));
  expect(endingWatch(more).options).toMatchObject({low:10,pairs:15,review:true});
  const z=endingWatch([...more,...repeated,x,{...game(16),time:{...x.time,abandoned:true}}]);
  expect(z.behind).toBe(91);
  expect(z.options).toMatchObject({noPair:1,pairs:15,pairAverageLow:1/3,review:true});
  expect(z.enjoyed).toMatchObject({low:0,pairs:15,review:false});
  expect(endingWatch(more.slice(0,29)).options.review).toBeNull();
});
