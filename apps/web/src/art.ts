// 絵はすべて apps/web/scripts/art.py で作る
import type { Mode } from '@three-rules/engine';
import boardChess from './art/board-chess.webp';
import boardGo from './art/board-go.webp';
import boardReversi from './art/board-reversi.webp';

export const BOARD_ART: Record<Mode, string> = { chess: boardChess, go: boardGo, reversi: boardReversi };

const images = new Map<Mode, HTMLImageElement>();
/** 盤が切り替わる演出で使う画像。すぐ描けるように先に読んでおく */
export function boardImage(mode: Mode): HTMLImageElement {
  let img = images.get(mode);
  if (!img) {
    img = new Image();
    img.src = BOARD_ART[mode];
    images.set(mode, img);
  }
  return img;
}
for (const mode of Object.keys(BOARD_ART) as Mode[]) boardImage(mode);
