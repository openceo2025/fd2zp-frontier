import type { Mode } from '@three-rules/engine';
import { Glyph } from './Disc';

/** モードを表す小アイコン: チェス=ナイト、囲碁=重なった白黒石、リバーシ=半分ずつの石 */
export function ModeIcon({ mode, className }: { mode: Mode; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={`mode-icon${className ? ' ' + className : ''}`} aria-hidden>
      {mode === 'chess' && (
        <g className="mi-glyph" transform="translate(50 50) scale(1.05) translate(-50 -50)">
          <Glyph kind="N" />
        </g>
      )}
      {mode === 'go' && (
        <g strokeWidth="3">
          <circle cx="36" cy="60" r="27" fill="#14161c" stroke="#c49c5a" />
          <circle cx="64" cy="40" r="27" fill="#f6f0e2" stroke="#8a7446" />
        </g>
      )}
      {mode === 'reversi' && (
        <g strokeWidth="3" transform="rotate(28 50 50)">
          <circle cx="50" cy="50" r="38" fill="#f6f0e2" />
          <path d="M50 12a38 38 0 0 0 0 76z" fill="#14161c" />
          <circle cx="50" cy="50" r="38" fill="none" stroke="#c49c5a" />
        </g>
      )}
    </svg>
  );
}
