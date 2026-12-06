// クラス分け。段級位は日本の外では通じないので、対戦ゲームでよく使われる金属と宝石の名前で分ける（2026-12-05 ユーザー決定）。
// 境目の数字は仮。レーティングの分布が見えてきたら見直す。

export type TierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'master' | 'legend';

export interface TierInfo {
  id: TierId;
  /** 画面に出す名前 */
  name: string;
  /** 英語の名前 */
  en: string;
  /** このクラスになるレーティング */
  from: number;
  /** 3つの段（III → II → I の順に上がる）に分けるか */
  divisions: boolean;
}

export const TIERS: readonly TierInfo[] = [
  { id: 'bronze', name: 'ブロンズ', en: 'Bronze', from: -Infinity, divisions: true },
  { id: 'silver', name: 'シルバー', en: 'Silver', from: 1250, divisions: true },
  { id: 'gold', name: 'ゴールド', en: 'Gold', from: 1450, divisions: true },
  { id: 'platinum', name: 'プラチナ', en: 'Platinum', from: 1650, divisions: true },
  { id: 'diamond', name: 'ダイヤモンド', en: 'Diamond', from: 1850, divisions: true },
  { id: 'master', name: 'マスター', en: 'Master', from: 2050, divisions: false },
  { id: 'legend', name: 'レジェンド', en: 'Legend', from: 2250, divisions: false },
];
/** 1つのクラスの幅 */
const BAND = 200;
/** レーティングが付く（クラスが決まる）までの対局数。それまでは「認定戦」 */
export const PLACEMENT_GAMES = 5;
/** 登録したときのレーティング */
export const START_RATING = 1500;

export interface Tier extends TierInfo {
  /** 段。分けないクラスは null */
  division: 'III' | 'II' | 'I' | null;
  /** 「ゴールド II」のような表示 */
  label: string;
}

export function tierOf(rating: number): Tier {
  const info = [...TIERS].reverse().find((t) => rating >= t.from)!;
  let division: Tier['division'] = null;
  if (info.divisions) {
    const from = Number.isFinite(info.from) ? info.from : TIERS[1]!.from - BAND;
    const step = Math.min(2, Math.max(0, Math.floor(((rating - from) * 3) / BAND)));
    division = (['III', 'II', 'I'] as const)[step]!;
  }
  return { ...info, division, label: division ? `${info.name} ${division}` : info.name };
}

// ------------------------------------------------ シーズン
// 3か月ごとの区切り。レーティングは引き継ぎ、シーズンごとの最高クラスを残す（docs/ASSUMPTIONS.md A19）。

/** シーズン1が始まった月（2026年12月、日本時間） */
const FIRST_SEASON = { year: 2026, month: 12 };
const SEASON_MONTHS = 3;
const JST = 9 * 3_600_000;

/** その時刻のシーズン番号（1から） */
export function seasonOf(time: number): number {
  const d = new Date(time + JST);
  const months = (d.getUTCFullYear() - FIRST_SEASON.year) * 12 + d.getUTCMonth() + 1 - FIRST_SEASON.month;
  return Math.max(1, Math.floor(months / SEASON_MONTHS) + 1);
}

/** シーズンの始まりと終わり（日本時間の年月。終わりの月を含む） */
export function seasonSpan(season: number): { from: { year: number; month: number }; to: { year: number; month: number } } {
  const at = (offset: number) => {
    const m = FIRST_SEASON.month - 1 + (season - 1) * SEASON_MONTHS + offset;
    return { year: FIRST_SEASON.year + Math.floor(m / 12), month: (m % 12) + 1 };
  };
  return { from: at(0), to: at(SEASON_MONTHS - 1) };
}
