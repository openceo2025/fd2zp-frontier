import type { Color, Kind } from '@three-rules/engine';
import { BOARD_ART } from '../art';
import { Disc } from './Disc';

// 傾けた盤の上に置く駒: 横%, 縦%, 大きさ%
const DISCS: [Color, Kind, number, number, number][] = [
  ['B', 'Q', 54, 1, 12],
  ['B', 'N', 36, 14, 13],
  ['W', 'P', 66, 20, 14],
  ['W', 'R', 25, 38, 15],
  ['W', 'K', 52, 37, 16],
  ['B', 'P', 38, 57, 17],
];

export function HeroBoard() {
  return (
    <div className="hero-board" aria-hidden>
      <div className="hero-plane">
        <span style={{ backgroundImage: `url("${BOARD_ART.chess}")` }} />
      </div>
      {DISCS.map(([color, kind, left, top, width]) => (
        <span key={left} className="hero-disc" style={{ left: `${left}%`, top: `${top}%`, width: `${width}%` }}>
          <Disc color={color} kind={kind} />
        </span>
      ))}
    </div>
  );
}
