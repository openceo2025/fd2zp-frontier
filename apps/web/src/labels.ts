import type { Color, EndReason, Kind, Mode } from '@three-rules/engine';

export const MODE_LABEL: Record<Mode, string> = { chess: 'チェス', go: '囲碁', reversi: 'リバーシ' };

export const KIND_LABEL: Record<Kind, string> = {
  K: 'キング',
  Q: 'クイーン',
  R: 'ルーク',
  B: 'ビショップ',
  N: 'ナイト',
  P: 'ポーン',
};

export const COLOR_LABEL: Record<Color, string> = { W: '白', B: '黒' };

export const REASON_LABEL: Record<EndReason, string> = {
  kingCapture: 'キング捕獲',
  checkmate: 'チェックメイト',
  stalemate: 'ステイルメイト',
  threefold: '同一局面3回',
  fiftyMove: '50手ルール',
  insufficientMaterial: '駒不足',
  goScore: '中国式・面積計算',
  reversiCount: '石数',
  resign: '投了',
  timeout: '時間切れ',
};

export function formatClock(ms: number): string {
  // 残り20秒を切ったら10分の1秒まで出す
  if (ms < 20_000) return `0:${(Math.floor(Math.max(0, ms) / 100) / 10).toFixed(1).padStart(4, '0')}`;
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
