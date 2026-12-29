import {describe,expect,it} from 'vitest';
import {ANSWER15_ID,OFFICIAL_ID,BETA1_ID,GUARD_STUDY_ID,EVEN3_ID,TRIALS} from '@three-rules/engine';
import {portableRules} from '../src/game/portable';

describe('端末版の長手数対応',()=>{
  it('確定ルールは長い棋譜も切り返し対応版で処理する',()=>{
    for(const ply of [0,398,399,400,457]) expect(portableRules(TRIALS[OFFICIAL_ID],ply)).toBe('check');
  });
  it('400手目の指し手を選ぶ前にだけ長い棋譜を扱えるモジュールへ切り替える',()=>{
    for(const [version,original] of [[BETA1_ID,false],[ANSWER15_ID,false],[GUARD_STUDY_ID,'twin'],[EVEN3_ID,true]] as const){
      const rule=TRIALS[version];
      expect(portableRules(rule,398)).toBe(original);
      expect(portableRules(rule,399)).toBe('long');
      expect(portableRules(rule,400)).toBe('long');
      expect(portableRules(rule,457)).toBe('long');
      expect(portableRules(rule,0)).toBe(original);
    }
  });
});
