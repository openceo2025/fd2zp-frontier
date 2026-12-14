// 無指定の棋譜は v1.3 以前と同じ遷移。試験版の定数を変えて公開する際は、別の識別子を割り当てる。
export const BETA1_ID = 'frontier-b1' as const;
export const BETA_ID = BETA1_ID;
export type Edition = typeof BETA_ID;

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
export const BETA = BETA1;
