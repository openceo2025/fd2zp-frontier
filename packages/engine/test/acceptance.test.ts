// IMPLEMENTATION_NOTES.md 第4章「受け入れテスト案」T01〜T30 のうちエンジンで判定できるもの
import { describe, expect, it } from 'vitest';
import { goResult } from '../src/go';
import {
  RuleError,
  gameForReplay,
  allowedKinds,
  applyMove,
  canPass,
  changeDeadline,
  changeOption,
  chessEntryReady,
  chessMoves,
  countOnBoard,
  declareChange,
  declineChange,
  fromDiagram, diagramForReplay,
  hasChange,
  legalMoves,
  mustChange,
  mustPlaceKing,
  newGame,
  nextMode,
  playTurn,
} from '../src';
import { E, PASS, S, mv, place } from './helpers';

const REVERSI_START = [E, E, E, '...pP...', '...Pp...', E, E, E];
const CHESS_START = ['rnbqkbnr', 'pppppppp', E, E, E, E, 'PPPPPPPP', 'RNBQKBNR'];
/** 囲碁の途中。どちらもリバーシで6か所以上に置けて、キングも1個ずつある */
const GO_MIDDLE = ['.......k', E, 'PPPP....', E, E, 'ppppppp.', 'PPPPPPP.', '.......K'];

it('研究用の整数コミでは同点を持碁にする。半目の上下も確認する', () => {
  const { board } = fromDiagram(['ppp.....', E, E, E, E, E, E, '.......P'], { mode: 'go', turn: 'W' });
  expect(goResult(board, 2)).toEqual({ winner: null, reason: 'goScore', mode: 'go', score: { B: 3, W: 3 } });
  expect(goResult(board, 1.5).winner).toBe('B');
  expect(goResult(board, 2.5).winner).toBe('W');
});

describe('開始（T01〜T03）', () => {
  it('T01 チェス開始: 白先手、標準配置、ポーン以外の未配置なし', () => {
    const s = newGame('chess');
    expect(s.first).toBe('W');
    expect(s.turn).toBe('W');
    expect(countOnBoard(s.board, 'W')).toBe(16);
    expect(countOnBoard(s.board, 'B')).toBe(16);
    expect(s.board[S('e1')]).toMatchObject({ color: 'W', kind: 'K' });
    expect(s.board[S('d8')]).toMatchObject({ color: 'B', kind: 'Q' });
    expect(s.reserves.W).toEqual({ K: 0, Q: 0, R: 0, B: 0, N: 0 });
    expect(s.reserves.B).toEqual({ K: 0, Q: 0, R: 0, B: 0, N: 0 });
  });

  it('T02 囲碁開始: 黒先手、空盤、全部未配置', () => {
    const s = newGame('go');
    expect(s.first).toBe('B');
    expect(s.turn).toBe('B');
    expect(s.board.every((c) => c === null)).toBe(true);
    for (const c of ['W', 'B'] as const) {
      expect(s.reserves[c]).toEqual({ K: 1, Q: 1, R: 2, B: 2, N: 2 });
    }
  });

  it('T03 リバーシ開始: 黒先手、中央4個全P', () => {
    const s = newGame('reversi');
    expect(s.first).toBe('B');
    expect(s.turn).toBe('B');
    expect(s.board[S('d4')]).toMatchObject({ color: 'W', kind: 'P' });
    expect(s.board[S('e5')]).toMatchObject({ color: 'W', kind: 'P' });
    expect(s.board[S('d5')]).toMatchObject({ color: 'B', kind: 'P' });
    expect(s.board[S('e4')]).toMatchObject({ color: 'B', kind: 'P' });
    expect(s.reserves.B).toEqual({ K: 1, Q: 1, R: 2, B: 2, N: 2 });
  });
});

describe('ルールチェンジの権利（T04〜T10）', () => {
  it('T04 最初のルールは、1手目から変えられる。変える期限はない', () => {
    let s = newGame('chess');
    expect([hasChange(s, 'W'), hasChange(s, 'B')]).toEqual([true, true]);
    s = applyMove(s, mv('e2', 'e4'));
    expect(s.stage).toBe('change');
    expect(declareChange(s, 'go')).toMatchObject({ mode: 'go', turn: 'B' });

    const long = fromDiagram(CHESS_START, { mode: 'chess', turn: 'W', ply: 200 });
    expect(changeDeadline(long)).toBeNull();
    expect(playTurn(long, mv('e2', 'e4')).mode).toBe('chess');
  });

  it('T05 合法手のあとに宣言 → 相手の手番になり、駒はそのまま', () => {
    let s = fromDiagram(GO_MIDDLE, { mode: 'go', turn: 'W' });
    s = applyMove(s, place('h5'));
    expect(s.stage).toBe('change');
    expect(s.turn).toBe('W');
    const before = s.board;
    s = declareChange(s, 'reversi');
    expect(s.modes).toEqual(['go', 'reversi']);
    expect(s.turn).toBe('B');
    expect(s.board).toEqual(before);
    expect(s.log.at(-1)?.change?.to).toBe('reversi');
  });

  it('T06 1人1回ずつ。どちらが先に使ってもよく、2つめのルールに入った瞬間には返せない', () => {
    for (const turn of ['W', 'B'] as const) {
      const other = turn === 'W' ? 'B' : 'W';
      let s = fromDiagram(GO_MIDDLE, { mode: 'go', turn });
      s = declareChange(applyMove(s, place('h5')), 'reversi');
      expect([hasChange(s, turn), hasChange(s, other)]).toEqual([false, true]);
      s = applyMove(s, place(other === 'W' ? 'b4' : 'b1'));
      expect(s.stage).toBe('move'); // 変更した側の着手は、次のルールでの切り返し理由にはならない。
      expect(s.turn).toBe(turn);
      s = applyMove(s, legalMoves(s)[0]!);
      expect(s.stage).toBe('move'); // 使った側はもう変えられない
    }
    const last = fromDiagram(REVERSI_START, { mode: 'reversi', modes: ['chess', 'go', 'reversi'], turn: 'B' });
    expect(applyMove(last, place('d3')).stage).toBe('move');
  });

  it('T07 変えられるのは、チェス→囲碁→リバーシ→チェスの順だけ。使ったルールには戻れない', () => {
    expect((['chess', 'go', 'reversi'] as const).map((m) => nextMode(newGame(m)))).toEqual(['go', 'reversi', 'chess']);
    expect(nextMode({ mode: 'reversi', modes: ['go', 'reversi'] })).toBe('chess');
    expect(nextMode({ mode: 'reversi', modes: ['chess', 'go', 'reversi'] })).toBeNull();
    expect(() => declareChange(applyMove(newGame('chess'), mv('e2', 'e4')), 'reversi')).toThrow(/順だけ/);
    const s = applyMove(fromDiagram(GO_MIDDLE, {
      mode: 'reversi', turn: 'B', modes: ['go','reversi'], changedBy:['W'], ply:15,
    }), place('b1'));
    expect(() => declareChange(s, 'go')).toThrow(/順だけ/);
    expect(declareChange(s, 'chess').mode).toBe('chess');
  });

  it('T08 着手前・終局後の変更は拒否', () => {
    const s = fromDiagram(GO_MIDDLE, { mode: 'go', turn: 'B' });
    expect(hasChange(s)).toBe(true); // 変えられる人の手番だが着手前
    expect(() => declareChange(s, 'chess')).toThrow(/直後/);

    let g = newGame('go');
    g = applyMove(g, PASS);
    g = applyMove(g, PASS);
    expect(g.stage).toBe('over');
    expect(() => declareChange(g, 'chess')).toThrow(/終局/);
  });

  it('T09 囲碁の1回目のパスのあとにも変えられる', () => {
    let s = fromDiagram(GO_MIDDLE, { mode: 'go', turn: 'W' });
    s = applyMove(s, PASS);
    expect(s.stage).toBe('change');
    s = declareChange(s, 'reversi');
    expect(s.mode).toBe('reversi');
    expect(s.turn).toBe('B');
  });

  it('T10 終局となる2回目のパス後は変更不可', () => {
    let s = newGame('go');
    s = applyMove(s, PASS);
    s = applyMove(s, PASS);
    expect(s.stage).toBe('over');
    expect(s.result).toMatchObject({ winner: 'W', reason: 'goScore', score: { B: 0, W: 2.5 } });
  });
});

describe('キング配置義務（T11〜T15）', () => {
  it('T11 キング未配置・自色P7 → 在庫のある任意の駒を置ける', () => {
    const s = fromDiagram(['ppppppp.', E, E, E, E, E, E, E], { mode: 'go', turn: 'B' });
    expect(mustPlaceKing(s)).toBe(false);
    expect(allowedKinds(s)).toEqual(['K', 'Q', 'R', 'B', 'N', 'P']);
  });

  it('T12 囲碁でキング未配置・自色P8以上 → キング配置かパスのみ', () => {
    const s = fromDiagram(['pppppppp', E, E, E, E, E, E, E], { mode: 'go', turn: 'B' });
    expect(mustPlaceKing(s)).toBe(true);
    expect(allowedKinds(s)).toEqual(['K']);
    expect(canPass(s)).toBe(true);
    expect(() => applyMove(s, place('d4', 'P'))).toThrow(/キング/);
    expect(applyMove(s, place('d4', 'K')).kingPlaced.B).toBe(true);
  });

  it('T13 過去にP8個以上置いても現在P7なら通常選択', () => {
    const s = fromDiagram(['ppppppp.', E, E, E, E, E, E, E], {
      mode: 'go',
      turn: 'B',
    });
    expect(mustPlaceKing(s)).toBe(false);
    expect(allowedKinds(s)).toContain('P');
  });

  it('T14 リバーシの反転で自色P8以上になれば義務発生', () => {
    let s = fromDiagram(['PPPPPP..', E, E, E, E, E, E, 'Pp......'], {
      mode: 'reversi',
      modes: ['chess', 'go', 'reversi'],
      turn: 'W',
    });
    expect(mustPlaceKing(s, 'W')).toBe(false);
    s = applyMove(s, place('c1', 'N')); // b1の黒Pを反転
    expect(s.board[S('b1')]).toMatchObject({ color: 'W', kind: 'P' });
    expect(countOnBoard(s.board, 'W', 'P')).toBe(8);
    expect(mustPlaceKing(s, 'W')).toBe(true);
  });

  it('T15 キング配置後に捕獲されても即敗北なし・義務は再発しない', () => {
    let s = fromDiagram(['PPPPPPPP', E, E, E, E, E, 'p.......', 'K.......'], {
      mode: 'go',
      modes: ['chess', 'reversi', 'go'],
      turn: 'B',
      reserves: { W: { K: 0 } },
    });
    const kingId = s.board[S('a1')]!.id;
    s = applyMove(s, place('b1')); // 白Kを取る
    expect(s.board[S('a1')]).toBeNull();
    expect(s.removed).toContain(kingId);
    expect(s.result).toBeNull();
    expect(s.turn).toBe('W');
    expect(s.kingPlaced.W).toBe(true);
    expect(mustPlaceKing(s)).toBe(false);
    expect(allowedKinds(s)).not.toContain('K');
    expect(s.reserves.W.K).toBe(0);
  });
});

describe('チェス移行条件（T16〜T17）', () => {
  it('T16 盤上のKが白1黒1なら元の持ち主によらず移行可', () => {
    let s = fromDiagram(['.......k', 'ppppppp.', '...Pp...', E, E, E, 'PPPPP...', 'Pk......'], { mode: 'reversi', turn: 'W' });
    expect(chessEntryReady(s.board)).toBe(false); // 黒K2個
    s = applyMove(s, place('c1')); // b1の黒Kを反転
    expect(s.board[S('b1')]).toMatchObject({ color: 'W', kind: 'K' });
    expect(s.stage).toBe('change');
    s = declareChange(s, 'chess');
    expect(s.mode).toBe('chess');
    expect(s.turn).toBe('B');
    expect(s.result).toBeNull();
  });

  it('T17 駒数が不足していれば王の継承でもチェス移行不可', () => {
    const noBlack = fromDiagram([E, E, E, E, E, E, E, '....K...'], { mode: 'reversi', turn: 'W' });
    const twoWhite = fromDiagram(['....k...', E, E, E, E, E, E, '..K.K...'], { mode: 'reversi', turn: 'W' });
    const none = fromDiagram([E, E, E, E, E, E, E, E], { mode: 'reversi', turn: 'W' });
    for (const s of [noBlack, twoWhite, none]) {
      expect(changeOption(s)).toMatchObject({ available: false, reason: expect.stringContaining('8個以上') });
    }
  });

  it('変えられるルールがなければ、変更判断の段階を挟まず手番が移る', () => {
    const s = fromDiagram(REVERSI_START, { mode: 'reversi', modes: ['go', 'reversi'], turn: 'B' });
    expect(hasChange(s)).toBe(true);
    const after = applyMove(s, place('d3'));
    expect(after.stage).toBe('move');
    expect(after.turn).toBe('W');
  });
});

describe('変えたとたんに終わる変更はできない（T35〜T37）', () => {
  const chess = (rows: string[], by: 'W' | 'B' = 'W') =>
    changeOption(diagramForReplay(rows, { mode: 'reversi', turn: by }), by);
  const reversi = (rows: string[]) =>
    changeOption(fromDiagram(rows, { mode: 'go', turn: 'W' }));

  it('旧棋譜 T35 次の手で自分のキングを取られるなら、チェスに変えられない。相手のキングに利いているのはよい', () => {
    const rows = ['....k...', E, E, E, E, E, E, 'r...K...'];
    expect(chess(rows, 'W')).toMatchObject({ available: false, reason: expect.stringContaining('キングを取られ') });
    expect(chess(rows, 'B')).toMatchObject({ available: true });
  });

  it('旧棋譜 T36 相手が詰み・ステイルメイト、または駒不足になるなら、チェスに変えられない', () => {
    const over = { available: false, reason: expect.stringContaining('その場で終わ') };
    expect(chess(['.......k', '......Q.', '.....K..', E, E, E, E, E])).toMatchObject(over);
    expect(chess(['.......k', E, '.....KQ.', E, E, E, E, E])).toMatchObject(over);
    expect(chess(['.......k', E, E, E, E, E, E, 'K......N'])).toMatchObject(over);
  });

  it('T37 リバーシには、変えたあと両者が6か所以上に置けるときだけ変えられる', () => {
    // 上下に並んだ白黒1組につき、白も黒も1か所ずつ置ける
    expect(reversi([E, 'p..p..p.', 'P..P..P.', E, E, 'p..p..p.', 'P..P..P.', E])).toMatchObject({ available: true });
    expect(reversi([E, 'p..p..p.', 'P..P..P.', E, E, 'p..p....', 'P..P....', E])).toMatchObject({ available: false, reason: expect.stringContaining('6か所') });
    // 盤の端なので、黒は置けない
    expect(reversi([E, E, E, E, E, E, 'pppppppp', 'PPPPPPPP'])).toMatchObject({ available: false });
  });
});

describe('旧棋譜の再生に限り、2番目のルールは35手目まで（T38〜T41）', () => {
  /** 囲碁から始め、黒が変えた。2番目のルールで played 手進んだところ */
  const second = (rows: string[], mode: 'reversi' | 'go', played: number, turn: 'W' | 'B' = 'W') => {
    const modes = mode === 'reversi' ? (['go', 'reversi'] as const) : (['chess', 'go'] as const);
    return diagramForReplay(rows, { mode, modes: [...modes], turn, changedBy: [turn === 'W' ? 'B' : 'W'], ply: played + 1 });
  };
  const OK = ['.......k', E, E, E, E, 'pppp....', 'PPPP....', '.......K'];

  it('T38 期限は、2番目のルールになってからの手数で数える', () => {
    expect([0, 32, 34, 36].map((n) => changeDeadline(second(OK, 'go', n)))).toEqual([35, 3, 1, 1]);
    let s = applyMove(gameForReplay('chess',undefined), mv('e2', 'e4'));
    expect(changeDeadline(s)).toBeNull();
    s = declareChange(s, 'go');
    expect(changeDeadline(s)).toBe(35);
    s = playTurn(s, place('a5'));
    expect(changeDeadline(s)).toBe(34);
  });

  it('T39 33手目は変えなくてよい。35手目は変えなければならず、宣言がなくても変わる', () => {
    const early = second(OK, 'go', 32);
    expect(mustChange(early)).toBe(false);
    expect(playTurn(early, place('h5')).mode).toBe('go');

    const due = second(OK, 'go', 34);
    expect(mustChange(due)).toBe(true);
    const moved = applyMove(due, place('h5'));
    expect(mustChange(moved)).toBe(true);
    expect(() => declineChange(moved)).toThrow(/35手目/);
    const after = playTurn(due, place('h5'));
    expect(after).toMatchObject({ mode: 'reversi', turn: 'B' });
    expect(after.log.at(-1)?.change?.to).toBe('reversi');
    expect(changeDeadline(after)).toBeNull();
  });

  it('T40 変えられない形なら、そのまま続ける。変えられる形になった手で変わる', () => {
    // 黒のキングが盤にないので、チェスに変えられない
    const s = second(['.......K', E, E, '...pP...', '...Pp...', E, E, E], 'reversi', 34);
    const move = legalMoves(s)[0]!;
    const after = playTurn(s, move);
    expect(after).toMatchObject({ mode: 'reversi', stage: 'move', turn: 'B' });
    expect(changeDeadline(after)).toBe(1);

    const later = second(['.......k', E, E, '...pP...', '...Pp...', E, E, 'K.......'], 'reversi', 36);
    expect(playTurn(later, legalMoves(later).find((m) => m.type === 'place' && m.kind === 'P')!).mode).toBe('chess');
  });

  it('T41 期限の手で終局したら、変えずに終わる。もう変えた人は変えなくてよい', () => {
    let s = second(OK, 'go', 33, 'B'); // 先に変えた白のパスのあと、黒の期限の手
    s = { ...s, turn: 'W', go: { ...s.go!, passes: 1 }, log: [...s.log, { ...s.log.at(-1)!, ply: 35 }] };
    expect(mustChange(s)).toBe(false); // 白はもう変えた
    s = { ...s, turn: 'B' };
    expect(mustChange(s)).toBe(true);
    expect(playTurn(s, PASS)).toMatchObject({ mode: 'go', stage: 'over' });
  });
});

describe('モード移行の処理（T18〜T20）', () => {
  it('T18 囲碁移行時は元盤面から呼吸点0の全集団を同時除去', () => {
    // 内側の白a1を黒集団が囲み、その外を白集団が囲む。外側の白だけが呼吸点を持つ。
    let s = fromDiagram(['k......K', E, E, E, E, 'PPP.....', 'ppP.....', 'PpP.....'], {
      mode: 'chess',
      turn: 'W',
    });
    s = applyMove(s, mv('h8', 'h7'));
    expect(s.stage).toBe('change');
    s = declareChange(s, 'go');
    for (const x of ['a1', 'a2', 'b2', 'b1']) expect(s.board[S(x)]).toBeNull();
    for (const x of ['a3', 'b3', 'c3', 'c2', 'c1']) expect(s.board[S(x)]).toMatchObject({ color: 'W' });
    expect(s.removed).toHaveLength(4);
    expect(s.log.at(-1)?.change?.removed.sort()).toEqual([S('a1'), S('a2'), S('b1'), S('b2')].sort());
  });

  it('T19 リバーシ移行: 自動反転なし、中央4石の追加なし', () => {
    let s = fromDiagram(GO_MIDDLE, { mode: 'go', turn: 'W' });
    s = applyMove(s, place('h5'));
    const before = s.board;
    s = declareChange(s, 'reversi');
    expect(s.board).toEqual(before);
    for (const x of ['d4', 'e4', 'd5', 'e5']) expect(s.board[S(x)]).toBeNull();
  });

  it('T20 リバーシで挟んだNとKは色だけ反転し、駒種・位置・idを維持', () => {
    let s = fromDiagram(['Pp......', E, E, E, '...nkP..', E, E, E], {
      mode: 'reversi',
      modes: ['chess', 'go', 'reversi'],
      turn: 'W',
    });
    const nId = s.board[S('d4')]!.id;
    const kId = s.board[S('e4')]!.id;
    s = applyMove(s, place('c4'));
    expect(s.board[S('d4')]).toEqual({ id: nId, color: 'W', kind: 'N' });
    expect(s.board[S('e4')]).toEqual({ id: kId, color: 'W', kind: 'K' });
    expect(s.result).toBeNull();
    expect(s.log.at(-1)?.flipped.sort()).toEqual([S('d4'), S('e4')].sort());
  });
});

describe('チェス特則（T21〜T27）', () => {
  const castlePos = ['....k...', E, E, E, E, E, '....P...', '....K..R'];

  it('T21 移行チェス: キャスリング、初回2マス移動、アンパッサン禁止', () => {
    const s = fromDiagram(castlePos, { mode: 'chess', modes: ['go', 'chess'], turn: 'W' });
    const moves = chessMoves(s);
    expect(moves.some((m) => m.castle)).toBe(false);
    expect(moves.filter((m) => m.from === S('e2')).map((m) => m.to)).toEqual([S('e3')]);
    expect(s.chess!.native).toBe(false);
  });

  it('T22 チェス開始: 上記3種を通常条件で許可', () => {
    const s = fromDiagram(castlePos, { mode: 'chess', turn: 'W' });
    const moves = chessMoves(s);
    expect(moves.some((m) => m.castle === 'K' && m.to === S('g1'))).toBe(true);
    expect(moves.some((m) => m.from === S('e2') && m.to === S('e4'))).toBe(true);

    let ep = fromDiagram(['....k...', '...p....', E, '....P...', E, E, E, '....K...'], {
      mode: 'chess',
      turn: 'B',
    });
    ep = playTurn(ep, mv('d7', 'd5'));
    const epMove = chessMoves(ep).find((m) => m.enPassant);
    expect(epMove).toMatchObject({ from: S('e5'), to: S('d6') });
    ep = applyMove(ep, mv('e5', 'd6'));
    expect(ep.board[S('d5')]).toBeNull();
    expect(ep.board[S('d6')]).toMatchObject({ color: 'W', kind: 'P' });
  });

  it('T23 両キング同時チェック: 自Kがチェック中でも相手K捕獲が合法、即勝利', () => {
    const s = fromDiagram(['....k...', E, E, E, '....R...', E, E, '....K..r'], {
      mode: 'chess',
      modes: ['go', 'chess'],
      turn: 'W',
    });
    expect(chessMoves(s).some((m) => m.from === S('e4') && m.to === S('e8'))).toBe(true);
    const after = applyMove(s, mv('e4', 'e8'));
    expect(after.stage).toBe('over');
    expect(after.result).toMatchObject({ winner: 'W', reason: 'kingCapture' });
  });

  it('T24 自Kチェック・相手K捕獲不可 → チェック解消手のみ', () => {
    const s = fromDiagram(['k.......', E, E, E, E, E, 'P.......', '....K..r'], {
      mode: 'chess',
      modes: ['go', 'chess'],
      turn: 'W',
    });
    const targets = chessMoves(s)
      .map((m) => m.to)
      .sort((a, b) => a - b);
    expect(targets).toEqual([S('d2'), S('e2'), S('f2')].sort((a, b) => a - b));
  });

  it('T25 チェックメイト・ステイルメイトはルールチェンジで救済されない', () => {
    // ルールチェンジをまだ使っていない先手（黒）がメイトされる
    let mate = fromDiagram(['.......k', '......pp', E, E, E, E, E, 'R...K...'], {
      mode: 'chess',
      modes: ['reversi', 'chess'],
      turn: 'W',
    });
    expect(hasChange(mate, 'B')).toBe(true);
    mate = applyMove(mate, mv('a1', 'a8'));
    expect(mate.result).toMatchObject({ winner: 'W', reason: 'checkmate' });
    expect(() => declareChange(mate, 'go')).toThrow(RuleError);

    // ルールチェンジを使える白が、自分の手でステイルメイトにした場合も変更できない
    let stale = fromDiagram(['.......k', E, E, E, E, '...Q....', E, 'K.......'], {
      mode: 'chess',
      modes: ['reversi', 'chess'],
      first: 'W',
      turn: 'W',
    });
    expect(hasChange(stale, 'W')).toBe(true);
    stale = applyMove(stale, mv('d3', 'g6'));
    expect(stale.result).toMatchObject({ winner: null, reason: 'stalemate' });
    expect(stale.stage).toBe('over');
  });

  it('T26 チェス移行時点で最終段にいるポーンは昇格せず動けない', () => {
    let s = fromDiagram(['....k..P', 'ppppppp.', E, 'Pp......', E, E, 'PPPPPP..', 'Pp..K...'], { mode: 'reversi', turn: 'W' });
    s = declareChange(applyMove(s, place('c1')), 'chess');
    expect(s.board[S('h8')]).toMatchObject({ color: 'W', kind: 'P' });
    s = applyMove(s, mv('e8', 'd8'));
    expect(chessMoves(s).filter((m) => m.from === S('h8'))).toHaveLength(0);
  });

  it('T27 チェス中に最終段へ到達したポーンは昇格し、クイーン数の上限なし', () => {
    const s = fromDiagram([E, '......P.', E, 'k.......', E, E, E, '...QK...'], {
      mode: 'chess',
      modes: ['go', 'chess'],
      turn: 'W',
    });
    expect(() => applyMove(s, mv('g7', 'g8'))).toThrow(/昇格/);
    const after = applyMove(s, mv('g7', 'g8', 'Q'));
    expect(countOnBoard(after.board, 'W', 'Q')).toBe(2);
    expect(after.board[S('g8')]!.id).toBe(s.board[S('g7')]!.id);
  });
});

describe('捕獲と終局（T28〜T30）', () => {
  it('T28 捕獲された駒は未配置在庫に戻らない', () => {
    let s = fromDiagram([E, E, E, E, '...p....', '..pPp...', E, E], {
      mode: 'go',
      modes: ['chess', 'reversi', 'go'],
      turn: 'B',
    });
    const before = { ...s.reserves.W };
    const id = s.board[S('d3')]!.id;
    s = applyMove(s, place('d2'));
    expect(s.board[S('d3')]).toBeNull();
    expect(s.reserves.W).toEqual(before);
    expect(s.removed).toContain(id);

    let c = fromDiagram(['....k...', E, E, '...p....', '....P...', E, E, '....K...'], {
      mode: 'chess',
      modes: ['go', 'chess'],
      turn: 'W',
    });
    const reserveBefore = { ...c.reserves.B };
    c = applyMove(c, mv('e4', 'd5'));
    expect(c.reserves.B).toEqual(reserveBefore);
    expect(c.removed).toHaveLength(1);
  });

  it('T29 囲碁終局: 黒面積34・白面積30 → 白32.5で黒勝ち（捕獲数は加えない）', () => {
    // 8〜3段目: d=黒, e=白 / 2〜1段目: d,e=黒, f=白
    // 黒: 石10 + a〜c列24 = 34、白: 石8 + f3〜f8とg,h列22 = 30
    const rows = ['...pP...', '...pP...', '...pP...', '...pP...', '...pP...', '...pP...', '...ppP..', '...ppP..'];
    let s = fromDiagram(rows, { mode: 'go', modes: ['chess', 'reversi', 'go'], turn: 'W' });
    s = applyMove(s, PASS);
    s = applyMove(s, PASS);
    expect(s.result).toMatchObject({ winner: 'B', reason: 'goScore', score: { B: 34, W: 32.5 } });
  });

  it('T30 リバーシ終局で32対32は引き分け', () => {
    const rows = ['PPPPPPPP', 'pppppppp', 'PPPPPPPP', 'pppppppp', 'PPPPPPPP', 'pppppppp', 'PPPPPPPP', 'pppppppp'];
    let s = fromDiagram(rows, { mode: 'reversi', modes: ['chess', 'go', 'reversi'], turn: 'W' });
    expect(legalMoves(s)).toEqual([{ type: 'pass' }]);
    s = applyMove(s, PASS); // どちらも置けないので1回のパスで終局
    expect(s.result).toMatchObject({ winner: null, reason: 'reversiCount', score: { W: 32, B: 32 } });
  });
});

describe('ルールチェンジの保留', () => {
  it('使わずに取っておき、次の自分の手で使える', () => {
    let s = fromDiagram(GO_MIDDLE, { mode: 'go', turn: 'W' });
    s = declineChange(applyMove(s, place('h5')));
    expect(s.turn).toBe('B');
    s = declineChange(applyMove(s, place('h4')));
    s = applyMove(s, place('g5'));
    expect(s.stage).toBe('change');
    expect(declareChange(s, 'reversi').modes).toEqual(['go', 'reversi']);
  });
});
