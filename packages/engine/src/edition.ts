/** 新しい対局のルールは一つ。過去のバージョンは棋譜・再現試験のために残す。 */
export const OFFICIAL_ID = 'frontier-v1' as const;
export const RULES_VERSION = '1.0' as const;
export const BETA1_ID = 'frontier-b1' as const;
/** 確定ルール v1.4 の試遊用。過去の試験棋譜とは区別する。 */
export const BETA2_ID = 'frontier-b2' as const;
/** 囲碁からリバーシへ変わった直後の5手を調べる研究用の版。対局の受付には使わない。 */
export const STUDY3_ID = 'frontier-study-3' as const;
/** 第2種目の3手目以降、着手後に自色が相手以下のときだけ早く切り返せる研究用の版。 */
export const EVEN3_ID = 'frontier-study-e3' as const;
/** 2種目リバーシの3手目から、1枚だけ返した手で王冠を継ぐ研究盤。 */
export const SINGLE3_ID = 'frontier-study-single3' as const;
/** 初手の切り返しを調べる局面用。対局の受付やレーティングには使わない。 */
export const REPLY_STUDY = ['frontier-study-r','frontier-study-j','frontier-study-a','frontier-study-u'] as const;
/** 3手目から同数以下か1枚。チェスに移る人は王手をかけずに次の王も選べる。研究専用。 */
export const GUARD_STUDY_ID = 'frontier-study-guard' as const;
/** 凍結した確認戦の「応答15」。研究対局専用。 */
export const ANSWER15_ID = 'frontier-study-15' as const;
/** 応答15の通常解禁を23手に戻した比較用。ネット対戦には使わない。 */
export const ANSWER23_ID = 'frontier-study-23' as const;
/** 研究専用。チェスの手が生んだ王手を防いだら、待たずに囲碁へ切り返せる。 */
export const CHECK_REPLY_ID = 'frontier-study-15-check' as const;
/** 30万局の独立確認で使用する応答15の比較案。ネット対局には使わない。 */
export const SIX_ENTRY_ID = 'frontier-study-15-six' as const;
export const BETA_ID = BETA2_ID;
export type Edition = typeof OFFICIAL_ID | typeof BETA1_ID | typeof BETA2_ID | typeof STUDY3_ID | typeof EVEN3_ID | typeof SINGLE3_ID | typeof GUARD_STUDY_ID | typeof ANSWER15_ID | typeof ANSWER23_ID | typeof CHECK_REPLY_ID | typeof SIX_ENTRY_ID | typeof REPLY_STUDY[number];

export interface TrialSettings {
  id: Edition;
  chessMinimum: number;
  bothSafe: boolean;
  /** 継承不要のときは最低駒数を問わない。 */
  natural: boolean;
  firstFrom: number;
  secondFrom: number;
  /** 0 は早期解禁なし。正なら反転枚数。他の2種では駒取りが条件。 */
  earlyFlip: number;
  /** 早めるのは 0=取った手、1=取られた直後の手、2=両方。 */
  earlyResponse: 0 | 1 | 2;
  /** 2番目がチェスで、チェスの着手でかかった王手を解いたときだけ。 */
  checkReply?: true;
  /** 1 リバーシ直後のみ、2 全て、3 全てで機会を保証、4 機会の保証なし。1,2 はリバーシ直後のみ保証。 */
  counter?: 1 | 2 | 3 | 4;
  /** 2回目、着手後に自色が相手以下ならこの手から待ち手数と王の継承枚数を免除。 */
  evenFrom?: number;
  /** 2種目がリバーシのとき、この手数以降の1枚返しで通常の待ちと王の最低枚数を免除。 */
  singleFrom?: number;
  /** 2回目のチェスへの変更時のみ、王手を掛けずに次の候補も選べる。 */
  quietKing?: boolean;
  reversiPoints: number;
  komi: number;
}

/** 最初の試遊版。wave の c13h23n0。Web、サーバー、CPU、棋譜再生が同じ設定を使う。 */
export const BETA1: Readonly<TrialSettings> = Object.freeze({
  id: BETA1_ID,
  chessMinimum: 13,
  bothSafe: false,
  natural: false,
  firstFrom: 0,
  secondFrom: 23,
  earlyFlip: 0,
  earlyResponse: 0,
  reversiPoints: 5,
  komi: 2.5,
});
/** 2026-12-29 決定。王の継承とチェックの切り返しルールチェンジ。
 * 研究用の「6か所」「応答15＋チェック」はそれぞれ片方だけが異なる。 */
export const BETA2: Readonly<TrialSettings> = Object.freeze({
  id: BETA2_ID,
  chessMinimum: 8,
  bothSafe: false,
  natural: false,
  firstFrom: 0,
  secondFrom: 15,
  earlyFlip: 4,
  earlyResponse: 1,
  checkReply: true,
  reversiPoints: 6,
  komi: 2.5,
});
/** v1.4（開発時のβ2）からルールの変更なし。正式版の棋譜は独立した識別子を使う。 */
export const OFFICIAL: Readonly<TrialSettings> = Object.freeze({ ...BETA2, id: OFFICIAL_ID });
/** 旧研究データの再現用。 */
export const BETA = BETA2;
export const STUDY3: Readonly<TrialSettings> = Object.freeze({
  ...BETA1,
  id: STUDY3_ID,
  chessMinimum: 3,
  secondFrom: 3,
});

/** 研究版・旧版のパラメータは後から変更しない。新規対局の受付は OFFICIAL_ID だけ。 */
export const TRIALS: Readonly<Record<Edition, Readonly<TrialSettings>>> = Object.freeze({
  [OFFICIAL_ID]: OFFICIAL,
  [BETA1_ID]: BETA1,
  [BETA2_ID]: BETA2,
  [STUDY3_ID]: STUDY3,
  [GUARD_STUDY_ID]: Object.freeze({ ...BETA1, id: GUARD_STUDY_ID, evenFrom: 3, singleFrom: 3, quietKing: true }),
  [ANSWER15_ID]: Object.freeze({ ...BETA1, id: ANSWER15_ID, secondFrom: 15, chessMinimum: 8, earlyFlip: 4, earlyResponse: 1 }),
  [ANSWER23_ID]: Object.freeze({ ...BETA1, id: ANSWER23_ID, secondFrom: 23, chessMinimum: 8, earlyFlip: 4, earlyResponse: 1 }),
  [CHECK_REPLY_ID]: Object.freeze({ ...BETA1, id: CHECK_REPLY_ID, secondFrom: 15, chessMinimum: 8, earlyFlip: 4, earlyResponse: 1, checkReply: true }),
  [SIX_ENTRY_ID]: Object.freeze({ ...BETA1, id: SIX_ENTRY_ID, secondFrom: 15, chessMinimum: 8, earlyFlip: 4, earlyResponse: 1, reversiPoints: 6 }),
  [SINGLE3_ID]: Object.freeze({ ...BETA1, id: SINGLE3_ID, singleFrom: 3 }),
  [EVEN3_ID]: Object.freeze({ ...BETA1, id: EVEN3_ID, evenFrom: 3 }),
  [REPLY_STUDY[0]]: Object.freeze({ ...BETA1, id: REPLY_STUDY[0], counter: 1 }),
  [REPLY_STUDY[1]]: Object.freeze({ ...BETA1, id: REPLY_STUDY[1], counter: 2 }),
  [REPLY_STUDY[2]]: Object.freeze({ ...BETA1, id: REPLY_STUDY[2], counter: 3 }),
  [REPLY_STUDY[3]]: Object.freeze({ ...BETA1, id: REPLY_STUDY[3], counter: 4 }),
});

/** 正式に対局を受け付ける版。過去の版や研究用の設定は選択できない。 */
export function isMatchEdition(value: unknown): value is typeof OFFICIAL_ID {
  return value === OFFICIAL_ID;
}

/** 収録された棋譜の再現試験用。旧版は新規対戦に使わない。 */
export function isRecordedEdition(value: unknown): value is typeof OFFICIAL_ID | typeof BETA1_ID | typeof BETA2_ID {
  return value === OFFICIAL_ID || value === BETA1_ID || value === BETA2_ID;
}

export function isEdition(value: unknown): value is Edition {
  return typeof value === 'string' && Object.hasOwn(TRIALS, value);
}

export function trialSettings(edition?: Edition) {
  if (edition === undefined) return;
  if (!isEdition(edition)) throw new RangeError('Unknown trial edition');
  return TRIALS[edition];
}
