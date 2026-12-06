import type { Color, EndReason, Kind, Mode } from '@three-rules/engine';
import { t } from './i18n';

// 言葉は読み込んだときに決まる（言葉を変えると読み込み直す）

export const MODE_LABEL: Record<Mode, string> = { chess: t('チェス'), go: t('囲碁'), reversi: t('リバーシ') };

export const KIND_LABEL: Record<Kind, string> = {
  K: t('キング'),
  Q: t('クイーン'),
  R: t('ルーク'),
  B: t('ビショップ'),
  N: t('ナイト'),
  P: t('ポーン'),
};

export const COLOR_LABEL: Record<Color, string> = { W: t('白'), B: t('黒') };

export const REASON_LABEL: Record<EndReason, string> = {
  kingCapture: t('キング捕獲'),
  checkmate: t('チェックメイト'),
  stalemate: t('ステイルメイト'),
  threefold: t('同一局面3回'),
  fiftyMove: t('50手ルール'),
  insufficientMaterial: t('駒不足'),
  goScore: t('中国式・面積計算'),
  reversiCount: t('石数'),
  resign: t('投了|理由'),
  timeout: t('時間切れ'),
  agreement: t('合意'),
};

export function formatClock(ms: number): string {
  // 残り20秒を切ったら10分の1秒まで出す
  if (ms < 20_000) return `0:${(Math.floor(Math.max(0, ms) / 100) / 10).toFixed(1).padStart(4, '0')}`;
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
