// レーティング。Glicko-2（Glickman 2012）を、1局ごとに計算する。
// 対局の少ない人ほど大きく動き、対局を重ねると落ち着く。

export interface Glicko {
  /** レーティング */
  r: number;
  /** 確からしさ。小さいほど確か */
  rd: number;
  /** 調子の波 */
  vol: number;
}

export const FRESH: Glicko = { r: 1500, rd: 350, vol: 0.06 };
const SCALE = 173.7178;
/** 調子の波の変わりやすさ */
const TAU = 0.5;
/** 確からしさの下限。これより小さくすると、強くなっても上がらなくなる */
const MIN_RD = 45;

/** score は勝ち1、引き分け0.5、負け0 */
export function rate(me: Glicko, rival: Glicko, score: number): Glicko {
  const mu = (me.r - 1500) / SCALE;
  const phi = me.rd / SCALE;
  const muJ = (rival.r - 1500) / SCALE;
  const phiJ = rival.rd / SCALE;
  const g = 1 / Math.sqrt(1 + (3 * phiJ ** 2) / Math.PI ** 2);
  const e = 1 / (1 + Math.exp(-g * (mu - muJ)));
  const v = 1 / (g ** 2 * e * (1 - e));
  const delta = v * g * (score - e);

  // 調子の波を、方程式を解いて求める（Illinois 法）
  const a = Math.log(me.vol ** 2);
  const f = (x: number) =>
    (Math.exp(x) * (delta ** 2 - phi ** 2 - v - Math.exp(x))) / (2 * (phi ** 2 + v + Math.exp(x)) ** 2) - (x - a) / TAU ** 2;
  let lo = a;
  let hi: number;
  if (delta ** 2 > phi ** 2 + v) hi = Math.log(delta ** 2 - phi ** 2 - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    hi = a - k * TAU;
  }
  let fLo = f(lo);
  let fHi = f(hi);
  for (let i = 0; i < 100 && Math.abs(hi - lo) > 1e-6; i++) {
    const c = lo + ((lo - hi) * fLo) / (fHi - fLo);
    const fC = f(c);
    if (fC * fHi <= 0) {
      lo = hi;
      fLo = fHi;
    } else fLo /= 2;
    hi = c;
    fHi = fC;
  }
  const vol = Math.exp(lo / 2);
  const pre = Math.sqrt(phi ** 2 + vol ** 2);
  const phiNew = 1 / Math.sqrt(1 / pre ** 2 + 1 / v);
  const muNew = mu + phiNew ** 2 * g * (score - e);
  return { r: muNew * SCALE + 1500, rd: Math.max(MIN_RD, Math.min(350, phiNew * SCALE)), vol };
}
