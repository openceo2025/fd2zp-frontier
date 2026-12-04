// 採用デザイン: 丸い低いディスク、白黒の面、両面に同じチェス記号（UI_SPEC 第5章）
// 記号はこのプロジェクト用に描いたオリジナルのSVG。viewBox 0 0 100 100。
import type { Color, Kind } from '@three-rules/engine';

export function Glyph({ kind }: { kind: Kind }) {
  switch (kind) {
    case 'P':
      return (
        <g>
          <circle cx="50" cy="29" r="11" />
          <rect x="37" y="40" width="26" height="6" rx="3" />
          <path d="M41 45h18c-1 9 3 17 9 25H32c6-8 10-16 9-25z" />
          <rect x="28" y="69" width="44" height="10" rx="3.5" />
        </g>
      );
    case 'R':
      return (
        <g>
          <path d="M30 18h9v8h6.5v-8h9v8H61v-8h9v15l-6 5v24l5 5v4H31v-4l5-5V38l-6-5z" />
          <rect x="26" y="70" width="48" height="10" rx="3.5" />
        </g>
      );
    case 'B':
      return (
        <g>
          <circle cx="50" cy="17" r="5.5" />
          <path d="M50 23c-9 7-15 15-15 24 0 7 4 12 8 14h14c4-2 8-7 8-14 0-9-6-17-15-24z" />
          <path className="cut" d="M53.5 33.5l3.4 2.6-9.5 12.4-3.4-2.6z" />
          <rect x="37" y="60" width="26" height="6" rx="3" />
          <path d="M30 79c3-7 11-12 20-12s17 5 20 12z" />
        </g>
      );
    case 'N':
      return (
        <g>
          <path d="M31 71c-1-11 8-17 15-25-4 4-9 6-14 8-3 3-7 4-10 1-4-3-4-7-2-11 5-6 8-11 10-18 2-5 6-9 12-12l1-9 9 7c17 3 28 17 28 36 0 9-3 16-5 23z" />
          <path className="cut-line" d="M56 18c10 5 15 14 15 27 0 6-1 11-3 16" />
          <circle className="cut" cx="40" cy="31" r="2.9" />
          <rect x="26" y="73" width="50" height="10" rx="3.5" />
        </g>
      );
    case 'Q':
      return (
        <g>
          <path d="M34 64L22 32l11 15 3-21 9 18 5-22 5 22 9-18 3 21 11-15-12 32z" />
          <circle cx="22" cy="30" r="4.2" />
          <circle cx="36" cy="24" r="4.2" />
          <circle cx="50" cy="20" r="4.6" />
          <circle cx="64" cy="24" r="4.2" />
          <circle cx="78" cy="30" r="4.2" />
          <rect x="31" y="63" width="38" height="6" rx="3" />
          <rect x="27" y="71" width="46" height="9" rx="3.5" />
        </g>
      );
    case 'K':
      return (
        <g>
          <path d="M46.5 8h7v7h7v6h-7v9h-7v-9h-7v-6h7z" />
          <path d="M50 40c-6-10-26-8-24 6 1 9 9 15 12 20h24c3-5 11-11 12-20 2-14-18-16-24-6z" />
          <rect x="46.5" y="28" width="7" height="12" />
          <rect x="34" y="64" width="32" height="6" rx="3" />
          <rect x="27" y="72" width="46" height="9" rx="3.5" />
        </g>
      );
  }
}

interface DiscProps {
  color: Color;
  kind: Kind;
  className?: string;
  title?: string;
  /** アニメーションの開始を遅らせる（ミリ秒） */
  delay?: number;
}

/** 盤上・セレクター共通の駒。円盤は絵、記号は SVG */
export function Disc({ color, kind, className, title, delay }: DiscProps) {
  return (
    <span
      className={`disc disc-${color}${className ? ' ' + className : ''}`}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
      role="img"
      aria-label={title}
    >
      <svg viewBox="0 0 100 100" aria-hidden>
        <Glyph kind={kind} />
      </svg>
    </span>
  );
}
