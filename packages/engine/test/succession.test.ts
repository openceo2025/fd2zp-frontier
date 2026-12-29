import { describe, expect, it } from 'vitest';
import {
  BETA1 as BETA,
  BETA1_ID as BETA_ID,
  STUDY3,
  STUDY3_ID,
  gameForReplay, isEdition, trialSettings, TRIALS,
  applyMove,
  changeDeadline,
  changeOption,
  countOnBoard,
  declareChange,
  declineChange,
  findKing,
  fromDiagram,
  inCheck,
  legalMoves,
  mustChange,
  newGame,
  opensIn,
  parseSquare,
  playTurn,
  succession,
  type GameState,
  type Kind,
} from '../src/index';

function put(s: GameState, notation: string) {
  return playTurn(s, { type: 'place', kind: notation[0] as Kind, at: parseSquare(notation.slice(1)) });
}

describe('β 王の継承', () => {
  it('研究局面では3枚・3手で解禁し、β1の条件を変えない', () => {
    expect(trialSettings(STUDY3_ID)).toBe(STUDY3);
    expect(STUDY3).toEqual({...BETA,id:STUDY3_ID,chessMinimum:3,secondFrom:3});
    expect([BETA.chessMinimum,BETA.secondFrom]).toEqual([13,23]);
    expect(STUDY3_ID).not.toBe(BETA_ID);
    const s = newGame('reversi',STUDY3_ID);
    const a = put(s,'Kd3');
    expect(applyMove(a,{ type:'place',kind:'Q',at:parseSquare('c3') }).stage).toBe('change');
    const b = put(newGame('reversi',BETA_ID),'Kd3');
    expect(applyMove(b,{ type:'place',kind:'Q',at:parseSquare('c3') }).stage).toBe('move');
  });
  it('旧版の番号を固定し、未定義の試験版を別の版として再生しない', () => {
    expect(trialSettings(undefined)).toBeUndefined();
    expect(trialSettings('frontier-b1')).toBe(BETA);
    expect(isEdition('__proto__')).toBe(false);
    expect(isEdition('toString')).toBe(false);
    for (const [id, edition] of Object.entries(TRIALS)) {
      expect(edition.id).toBe(id);
      expect(Object.isFrozen(edition)).toBe(true);
      expect(newGame('go',edition.id).edition).toBe(id);
    }
    expect(() => newGame('chess','frontier-unknown' as typeof BETA_ID)).toThrow(RangeError);
  });
  it('B1の公開用手順。各色13個で初めて黒の王冠をg7に引き継ぐ', () => {
    const places = 'd3 c3 e6 f6 c4 e3 f4 g5 c2 d6 e2 b4 a5 c5 b6 f1 h6 g3 g7 c1 h2 g4'.split(' ');
    let s = newGame('reversi', 'frontier-b1');
    for (const [i, name] of places.entries()) {
      expect(s.stage).toBe('move');
      s = applyMove(s, { type: 'place', kind: i < 2 ? 'K' : 'P', at: parseSquare(name) });
    }
    expect(s.stage).toBe('change');
    expect(countOnBoard(s.board, 'W')).toBe(13);
    expect(countOnBoard(s.board, 'B')).toBe(13);
    const after = declareChange(s, 'chess');
    expect(after.log.at(-1)?.change?.crown).toEqual({
      kings: { W: parseSquare('d3'), B: parseSquare('g7') },
      retired: [parseSquare('c3')], crowned: [parseSquare('g7')],
    });
  });
  it('隣接した2王による永久封鎖を解除し、同じ指し手の旧棋譜には影響しない', () => {
    let a = put(put(gameForReplay('reversi',undefined), 'Kd3'), 'Kc3');
    let b = put(put(newGame('reversi', BETA_ID), 'Kd3'), 'Kc3');
    expect(changeOption(a)?.available).toBe(false);
    let changed = false;
    for (let i = 0; i < 55 && !b.result; i++) {
      const ms = legalMoves(b);
      const m = ms.find((v) => v.type === 'place' && v.kind === 'P') ?? ms[0]!;
      a = playTurn(a, m);
      const after = applyMove(b, m);
      expect(changeOption(a)?.available).toBe(false);
      if (after.stage !== 'change') {
        b = after;
        continue;
      }
      const before = JSON.parse(JSON.stringify(after)) as GameState;
      const into = declareChange(after, 'chess');
      const stamp = into.log.at(-1)!.change!.crown!;
      expect(stamp.crowned.length).toBeGreaterThan(0);
      expect(after).toEqual(before);
      expect(into.board.map((p) => [p?.id, p?.color])).toEqual(after.board.map((p) => [p?.id, p?.color]));
      for (const side of ['W', 'B'] as const) {
        expect(countOnBoard(into.board, side, 'K')).toBe(1);
        expect(findKing(into.board, side)).toBe(stamp.kings[side]);
        expect(into.reserves[side].K).toBe(0);
      }
      expect(inCheck(into, after.turn)).toBe(false);
      expect(into.result).toBeNull();
      expect(declareChange(before, 'chess')).toEqual(into);
      changed = true;
      break;
    }
    expect(changed).toBe(true);
  });

  const example = (top: string, bottom: string) =>
    fromDiagram([top, 'pppppppp', 'pppppppp', '........', '........', 'PPPPPPPP', 'PPPPPPPP', bottom], {
      mode: 'reversi', turn: 'B', edition: BETA_ID, kingPlaced: { W: true, B: true },
    });
  it('取られた王も、裏返って同色になった王も引き継げる。自陣側のe列が最優先', () => {
    const none = example('rnbqpbnp', 'RNBQPBNP');
    const pair = succession(none.board, 'B', BETA.chessMinimum, true)!;
    expect(pair.kings).toEqual({ W: parseSquare('e1'), B: parseSquare('e8') });
    expect(pair.crowned).toHaveLength(2);
    const two = example('rnkkpbnr', 'RNBQPBNP');
    const pair2 = succession(two.board, 'W', BETA.chessMinimum, true)!;
    expect(pair2.kings.B).toBe(parseSquare('d8'));
    expect(pair2.retired).toEqual([parseSquare('c8')]);
    expect(pair2.board[parseSquare('c8')]?.kind).toBe('P');
    expect(countOnBoard(pair2.board, 'B', 'K')).toBe(1);
  });
  it('引き継がずに始められれば元の王を動かさない', () => {
    const s = newGame('chess', BETA_ID);
    const pair = succession(s.board, 'W', 1, true)!;
    expect(pair.board).toBe(s.board);
    expect(pair.crowned).toEqual([]);
    expect(pair.retired).toEqual([]);
  });
  it('キングだけ、両色の駒不足では移れない', () => {
    const s = newGame('reversi', BETA_ID);
    expect(succession(s.board, 'B', 3, true)).toBeNull();
    const alone = fromDiagram(['k.......', '........', '........', '........', '........', '........', '........', '.......K'],
      { mode: 'reversi', turn: 'W' });
    expect(succession(alone.board, 'B', 1, true)).toBeNull();
  });
  it('王がそのまま有効なら最低数を免除する案でも、足りない駒を補って継承はしない', () => {
    const s = newGame('chess',BETA_ID);
    expect(succession(s.board,'W',17,true)).toBeNull();
    expect(succession(s.board,'W',17,true,'B',true)!.board).toBe(s.board);
    const none = example('rnbqpbnp', 'RNBQPBNP');
    expect(succession(none.board,'W',25,true,'B',true)).toBeNull();
  });
  it('駒取り・反転による早期解禁は該当の手だけ。自動的な繰越しはない', () => {
    const settings = { ...BETA, firstFrom: 15, secondFrom: 17, earlyFlip: 2, earlyResponse:0 as const };
    const start = newGame('chess',BETA_ID);
    const first = playTurn(start,{type:'move',from:parseSquare('e2'),to:parseSquare('e4')});
    const second = playTurn(first,{type:'move',from:parseSquare('d7'),to:parseSquare('d5')});
    const take = applyMove(second,{type:'move',from:parseSquare('e4'),to:parseSquare('d5')});
    const decision = { ...take, stage:'change' as const };
    expect(opensIn(first,settings)).toBe(14);
    expect(opensIn(decision,settings)).toBe(0);
    expect(opensIn({ ...decision, stage:'move' },settings)).toBe(12);
    expect(opensIn(decision,{...settings,earlyFlip:0})).toBe(12);
    const r = put(newGame('reversi',BETA_ID),'Pd3');
    expect(opensIn({ ...r,stage:'change' },settings)).toBe(14);
    expect(opensIn({ ...r,stage:'change' },{ ...settings, earlyFlip:1 })).toBe(0);
    // 返し手で使える試験条件。予告と指した後の判定の両方を調べる。
    const answer = { ...settings, earlyResponse:1 as const };
    expect(opensIn(decision,answer)).toBe(12);
    const reply = playTurn(second,{type:'move',from:parseSquare('e4'),to:parseSquare('d5')});
    expect(opensIn(reply,answer)).toBe(0);
    const after = applyMove(reply,{type:'move',from:parseSquare('g8'),to:parseSquare('f6')});
    expect(opensIn({ ...after,stage:'change' },answer)).toBe(0);
    expect(opensIn({ ...after,stage:'move' },answer)).toBe(11);
    expect(opensIn({ ...after,stage:'change' },settings)).toBe(11);
    const both = { ...settings,earlyResponse:2 as const };
    expect(opensIn(decision,both)).toBe(0);
    expect(opensIn({ ...after,stage:'change' },both)).toBe(0);
    expect(opensIn({...reply,mode:'go'},both)).toBe(12);
  });
  it('2回目が使える最初の手で見送れて、35手経っても温存できる', () => {
    const rows = ['....k...', 'pppppppp', 'pppppppp', '........', '........', 'PPPPPPPP', 'PPPPPPPP', '....K...'];
    function at(ply: number) {
      const s = fromDiagram(rows, { mode: 'chess', modes: ['reversi', 'chess'], changedBy: ['B'], turn: 'W',
        ply, edition: BETA_ID });
      return applyMove(s, legalMoves(s)[0]!);
    }
    const early = at(BETA.secondFrom - 1);
    expect(early.stage).toBe('move');
    expect(opensIn(early)).toBe(1);
    for (const n of [BETA.secondFrom, 35, 55]) {
      const s = at(n);
      expect(changeDeadline(s)).toBeNull();
      expect(s.stage).toBe('change');
      expect(mustChange(s)).toBe(false);
      expect(declineChange(s).mode).toBe('chess');
      expect(declareChange(s, 'go').mode).toBe('go');
    }
  });
});
