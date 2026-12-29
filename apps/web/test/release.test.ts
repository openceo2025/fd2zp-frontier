import { describe, expect, it, afterEach, vi } from 'vitest';
import {
  BETA1_ID, BETA2_ID, OFFICIAL_ID, RULES_VERSION, OFFICIAL, TRIALS, MODES, REVERSI_ENTRY,
  applyMove, changeDeadline, checkReply, gameForReplay, inCheck, isMatchEdition, legalMoves,
  newGame, parseSquare as s, reversiLegalPoints, squareName, type GameState,
} from '@three-rules/engine';
import { parseClientMessage } from '@three-rules/protocol';
import { puzzleIds, puzzle, puzzleId } from '../src/study/puzzles';
import { loadSession } from '../src/hot';

it('正式版は単一の識別子で開始し、旧棋譜は当時の条件で読む', () => {
  expect(RULES_VERSION).toBe('1.0');
  expect(OFFICIAL_ID).toBe('frontier-v1');
  expect(REVERSI_ENTRY).toBe(6);
  expect(OFFICIAL).toMatchObject({ chessMinimum:8, secondFrom:15, komi:2.5, firstFrom:0, earlyFlip:4, earlyResponse:1, checkReply:true });
  for (const mode of MODES) {
    expect(newGame(mode).edition).toBe(OFFICIAL_ID);
    expect(newGame(mode, undefined).edition).toBe(OFFICIAL_ID);
    expect(gameForReplay(mode, undefined).edition).toBeUndefined();
    expect(gameForReplay(mode, BETA2_ID).edition).toBe(BETA2_ID);
  }
  expect(Object.keys(TRIALS).filter(isMatchEdition)).toEqual([OFFICIAL_ID]);
  for (const request of [{t:'join',code:'ABCDE'}, {t:'seek',time:0}, {t:'create',time:1}]) {
    for (const edition of [...Object.keys(TRIALS), undefined, null, 'v1.3', 'v1.4', '1.0', '']) {
      const parsed = parseClientMessage(JSON.stringify({...request,edition}));
      if (edition === undefined || edition === OFFICIAL_ID) expect(parsed).toEqual({...request, edition:OFFICIAL_ID});
      else expect(parsed).toBeNull();
    }
  }
});

afterEach(() => vi.unstubAllGlobals());
it('同じ内容の保存局だけを正式版として再開し、元の保存内容を直接上書きしない', () => {
  for (const edition of [BETA1_ID, BETA2_ID, OFFICIAL_ID, undefined]) {
    const game = gameForReplay('go', edition);
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', {getItem: () => JSON.stringify({ game, near: 'B' }), setItem});
    const resumed = loadSession();
    if (edition === OFFICIAL_ID || edition === BETA2_ID) {
      expect(resumed?.game).toEqual({ ...game, edition: OFFICIAL_ID });
    } else expect(resumed).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  }
});

describe('大会の一問はすべて正式ルールの実戦から再生できる', () => {
  it.each(puzzleIds)('%s の分岐・練習ともに同一版', id => {
    const p = puzzle(id);
    expect(puzzleId(id)).toBe(id);
    expect(puzzleId('legacy')).toBe('escape');
    const start = p.practice ?? p.start;
    expect(start.stage).toBe('move');
    expect(start.turn).toBe(p.start.turn);
    for (const frame of [start, p.start, ...p.options.flatMap(o => o.frames)]) {
      expect(frame.edition).toBe(OFFICIAL_ID);
      expect(changeDeadline(frame)).toBeNull();
    }
  });
  const limits = (g:GameState) => (['W','B'] as const).map(c => reversiLegalPoints(g.board,c).map(squareName));
  it('六つ目の入口。両色6点の境界と点の増減', () => {
    const p = puzzle('gate');
    const yes = p.options[p.correct].frames, no = p.options[1].frames;
    expect(yes[0]!.stage).toBe('change');
    expect(yes[1]!.mode).toBe('reversi');
    expect(no[0]!.stage).toBe('move');
    expect(limits(yes[0]!)).toEqual([['d4','f4','c6','e6','f6','e8'],['e3','f3','g5','h5','c7','d7']]);
    expect(limits(no[0]!)).toEqual([['d4','f4','e6','f6','e8'],['b3','g5','h5','c7','d7']]);
  });
  it('チェックに合法的に応じ、王の逃げ道では次の詰みを回避。一手で二枚では d5 が消える', () => {
    for (const id of ['capture','escape'] as const) {
      const p = puzzle(id);
      expect(checkReply(p.start)).toBe(true);
      expect(inCheck(p.start)).toBe(true);
      expect(legalMoves(p.start)).toHaveLength(1);
      const result = p.options[p.correct].frames.at(-1)!;
      expect(result.mode).toBe('go');
      expect(result.turn).toBe('W');
      expect(result.result).toBeNull();
      const log = result.log.at(-1)!;
      expect(log.answeredCheck).toBe(true);
      if (id === 'capture') {
        expect(log.captured).toEqual([s('e5')]);
        expect(log.change?.removed).toEqual([s('d5')]);
      } else expect(p.options[0].frames.at(-1)!.result?.reason).toBe('checkmate');
    }
  });
  it('王冠は両色とも継承。移行した瞬間のチェックは早い切り返しの対象外', () => {
    const p = puzzle('crown'), line = p.options[p.correct].frames;
    const enter = line[0]!;
    expect(enter.log.at(-1)?.change?.crown?.kings).toEqual({ W:s('e3'), B:s('c7') });
    expect(enter.board[s('d6')]!.kind).toBe('P');
    expect(enter.board[s('d3')]!.kind).toBe('P');
    expect(inCheck(enter)).toBe(true);
    expect(checkReply(enter)).toBe(false);
    expect(legalMoves(enter)).toHaveLength(1);
    expect(applyMove(enter, legalMoves(enter)[0]!).stage).toBe('move');
    expect(line.at(-1)!.result?.reason).toBe('checkmate');
  });
  it('ビショップの1枚返しなら白王が b2 を押さえて詰み、5枚返しなら黒王が b2 に逃げられる', () => {
    const p = puzzle('bishop'), line = p.options[p.correct].frames, other = p.options[1].frames;
    expect(line[0]!.log.at(-1)?.flipped).toHaveLength(1);
    expect(line[0]!.board[s('a3')]!.kind).toBe('K');
    expect(legalMoves(line[0]!)).toHaveLength(1);
    expect(line[2]?.result?.reason).toBe('checkmate');
    expect(other[0]!.log.at(-1)?.flipped).toHaveLength(5);
    expect(legalMoves(other[0]!)).toHaveLength(3);
    expect(other[1]?.board[s('b2')]).toMatchObject({kind:'K',color:'B'});
  });
});
