import { describe, expect, it } from 'vitest';
import {
  ANSWER15_ID, BETA1_ID, BETA2_ID, OFFICIAL_ID, CHECK_REPLY_ID, applyMove, checkReply, declareChange, declineChange,
  fromDiagram, inCheck, isMatchEdition, opensIn, phasePly, playTurn, type Edition,
} from '../src/index';
import { mv } from './helpers';

it.each([ANSWER15_ID,BETA1_ID])('従来の %s は取りのない王手では解禁しない', edition => {
  const s = checked(edition,3);
  expect(checkReply(s)).toBe(false);
  expect(applyMove(s,mv('e1','d1')).stage).toBe('move');
});

function checked(edition: Edition, ply: number, rook = '....r...') {
  return fromDiagram(['k.......', '........', '........', rook, '........', '........', '........', '....K..R'],
    { mode:'chess', turn:'W', changedBy:['B'], modes:['reversi','chess'], ply, edition });
}

it('公式対戦ではチェックの切り返しを採用し、研究版・試遊版は受付を終了する', () => {
  expect(isMatchEdition(CHECK_REPLY_ID)).toBe(false);
  expect(isMatchEdition(BETA2_ID)).toBe(false);
  expect(isMatchEdition(OFFICIAL_ID)).toBe(true);
});

describe.each([CHECK_REPLY_ID,BETA2_ID,OFFICIAL_ID])('チェックの切り返しルールチェンジ %s', edition => {
  it('移行直後の王手は対象外', () => {
    const s = checked(edition,1);
    expect(inCheck(s)).toBe(true);
    expect(phasePly(s)).toBe(0);
    expect(checkReply(s)).toBe(false);
    expect(opensIn(s)).toBe(15);
    expect(applyMove(s,mv('e1','d1')).stage).toBe('move');
    expect(() => playTurn(s,mv('e1','d1'),'go')).toThrow();
  });

  it('相手のチェスの着手で初めて王手。合法な応手と同時なら囲碁へ移れる', () => {
    const entry = checked(edition,1,'...r....');
    const first = playTurn(entry,mv('e1','f1'));
    const s = playTurn(first,mv('d5','f5'));
    expect(phasePly(s)).toBe(2);
    expect(s.log.at(-1)?.captured).toHaveLength(0);
    expect(checkReply(s)).toBe(true);
    expect(opensIn(s)).toBe(0);
    expect(() => playTurn(s,mv('h1','h2'),'go')).toThrow();
    const ready = applyMove(s,mv('f1','e1'));
    expect(checkReply(ready)).toBe(true);
    expect(ready.stage).toBe('change');
    expect(ready.log.at(-1)?.answeredCheck).toBe(true);
    const go = declareChange(ready,'go');
    expect(go.turn).toBe('B');
    expect(go.modes).toEqual(['reversi','chess','go']);
    expect(checkReply(go)).toBe(false);
    const kept = declineChange(ready);
    expect(checkReply(kept)).toBe(false);
    const back = playTurn(kept,mv('a8','a7'));
    expect(opensIn(back)).toBe(11);
    expect(applyMove(back,mv('e1','d1')).stage).toBe('move');
  });

  it('権利を使った側には開かない。終局は宣言より先', () => {
    const s = checked(edition,3);
    s.log[0]!.color = 'W';
    expect(checkReply(s)).toBe(false);
    const end = fromDiagram(['k.......','........','........','........','........','........','....r...','....K...'],
      { mode:'chess', turn:'W', changedBy:['B'], modes:['reversi','chess'], ply:3, edition });
    expect(checkReply(end)).toBe(true);
    const t = applyMove(end,mv('e1','e2'));
    expect(t.stage).toBe('over');
    expect(t.result?.reason).toBe('insufficientMaterial');
    expect(() => declareChange(t,'go')).toThrow();
  });
});
