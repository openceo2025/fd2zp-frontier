import type { ChangeOption, Color, GameState, Kind, Mode } from '@three-rules/engine';
import { KINDS, nextModes } from '@three-rules/engine';
import { ChangeIcon } from '../components/ChangeIcon';
import { Disc } from '../components/Disc';
import { ModeIcon } from '../components/ModeIcon';
import { KIND_LABEL, MODE_LABEL } from '../labels';

/** これまでのルールと、この先に変えられるルール。次が決まっていないところは「?」 */
export function ModeTrail({ state }: { state: GameState }) {
  const modes = [...state.modes];
  let next = nextModes(state);
  while (next.length === 1) {
    const mode = next[0]!;
    modes.push(mode);
    next = nextModes({ mode, modes });
  }
  const slots = next.length ? [...modes, null, null] : modes;
  const now = state.modes.length - 1;
  return (
    <div className="trail" role="img" aria-label={slots.map((m) => (m ? MODE_LABEL[m] : '未定')).join('、') + `。いま${now + 1}つ目`}>
      {slots.map((m, i) => (
        <span key={i} className={i < now ? 'done' : i === now ? 'now' : 'next'}>
          {m ? <ModeIcon mode={m} /> : '?'}
        </span>
      ))}
    </div>
  );
}

interface TrayProps {
  state: GameState;
  color: Color;
  allowed: readonly Kind[];
  selected: Kind | null;
  onSelect: (k: Kind) => void;
}

/** 囲碁・リバーシで置く駒の種類 */
export function PieceTray({ state, color, allowed, selected, onSelect }: TrayProps) {
  return (
    <div className="tray">
      {KINDS.map((k) => (
        <button
          key={k}
          className={`kind${selected === k ? ' on' : ''}`}
          disabled={!allowed.includes(k)}
          onClick={() => onSelect(k)}
          aria-label={`${KIND_LABEL[k]} 残り${state.reserves[color][k]}`}
          aria-pressed={selected === k}
        >
          <Disc color={color} kind={k} />
          <small>{state.reserves[color][k]}</small>
        </button>
      ))}
    </div>
  );
}

interface ChangeProps {
  options: readonly ChangeOption[];
  reserved: Mode | null;
  onToggle: (o: ChangeOption) => void;
}

/** ルールチェンジの予約。押しておくと、次の着手と同時にルールが変わる */
export function RuleChange({ options, reserved, onToggle }: ChangeProps) {
  return (
    <div className={`rc${reserved ? ' armed' : ''}`}>
      <span className="rc-head">
        <ChangeIcon />
        {reserved ? '次の一手で変わります' : 'ルールチェンジ'}
      </span>
      <div className="rc-row">
        {options.map((o) => (
          <button
            key={o.mode}
            className={`gem${reserved === o.mode ? ' on' : ''}${o.available ? '' : ' hard'}`}
            onClick={() => onToggle(o)}
            aria-pressed={reserved === o.mode}
          >
            <ModeIcon mode={o.mode} />
            {reserved === o.mode ? '予約中' : MODE_LABEL[o.mode]}
          </button>
        ))}
      </div>
    </div>
  );
}
