import { expect, test } from 'vitest';
import { checkName, tierOf } from '@three-rules/protocol';

test('アカウント名: 使える名前', () => {
  for (const n of ['たろう', 'Taro_01', '山田・花子', 'ナイト', 'しなもん', 'Skillful', 'ゆきね']) expect(checkName(n), n).toBeNull();
});

test('アカウント名: 長さ・文字・URL・数字だけはだめ', () => {
  for (const n of ['a', 'あいうえおかきくけこさしす', 'たろう 二郎', '😀たろう', 'a\u200bb', '_たろう', '12345', 'www.example']) {
    expect(checkName(n), n).not.toBeNull();
  }
});

test('アカウント名: 悪い言葉と、運営のふりは、書き方を変えてもだめ', () => {
  for (const n of ['ちんこ', 'チンコ大王', 'ｆｕｃｋ', 'F_U_C_K', 'fuck3r', 'sh1t', '運営スタッフ', 'Admin', 'ADM1N', 'しね', 'シネ', 'rape', 'NIGGA']) {
    expect(checkName(n), n).not.toBeNull();
  }
});

test('クラス: 1500はゴールドIII、境目で上がる', () => {
  expect([1000, 1249, 1250, 1449, 1500, 1650, 1849, 2049, 2050, 2300].map((r) => tierOf(r).label)).toEqual([
    'ブロンズ III', 'ブロンズ I', 'シルバー III', 'シルバー I', 'ゴールド III', 'プラチナ III', 'プラチナ I', 'ダイヤモンド I', 'マスター', 'レジェンド',
  ]);
  expect(tierOf(1517).label).toBe('ゴールド II');
});
