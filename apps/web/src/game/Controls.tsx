import type { ChangeOption, Color, GameState, Kind, Mode } from '@three-rules/engine';
import { KINDS, KING_AFTER, countOnBoard, nextModes } from '@three-rules/engine';
import { ChangeIcon } from '../components/ChangeIcon';
import { Disc } from '../components/Disc';
import { ModeIcon } from '../components/ModeIcon';
import { t } from '../i18n';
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
    <div
      className="trail"
      role="img"
      aria-label={t('{list}。いま{n}つ目', { list: slots.map((m) => (m ? MODE_LABEL[m] : t('未定'))).join(t('、')), n: now + 1 })}
    >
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
  /** ポーンは無限。キングを出すまでは、続けて置ける数も見せる */
  const pawns = state.kingPlaced[color] ? null : Math.max(0, KING_AFTER - countOnBoard(state.board, color, 'P'));
  const label = (k: Kind) =>
    k !== 'P'
      ? t('残り{n}', { n: state.reserves[color][k] })
      : pawns === null
        ? t('残り無限')
        : t('あと{n}個でキング。そのあとは無限', { n: pawns });
  return (
    <div className="tray">
      {KINDS.map((k) => (
        <button
          key={k}
          className={`kind${selected === k ? ' on' : ''}`}
          disabled={!allowed.includes(k)}
          onClick={() => onSelect(k)}
          aria-label={`${KIND_LABEL[k]} ${label(k)}`}
          aria-pressed={selected === k}
        >
          <Disc color={color} kind={k} />
          <small>
            {k !== 'P' ? state.reserves[color][k] : (pawns ?? <b>∞</b>)}
            {k === 'P' && pawns !== null && <sup>+∞</sup>}
          </small>
        </button>
      ))}
    </div>
  );
}

interface ChangeProps {
  options: readonly ChangeOption[];
  reserved: Mode | null;
  /** いま使えるようになったところ */
  fresh: boolean;
  onToggle: (o: ChangeOption) => void;
}

/** ルールチェンジの予約。押しておくと、次の着手と同時にルールが変わる */
export function RuleChange({ options, reserved, fresh, onToggle }: ChangeProps) {
  return (
    <div className={`rc${reserved ? ' armed' : ''}${fresh ? ' fresh' : ''}`}>
      <span className="rc-head">
        <ChangeIcon />
        {reserved ? t('次の一手で変化') : t('ルールチェンジ')}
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
            {reserved === o.mode ? t('予約中') : MODE_LABEL[o.mode]}
          </button>
        ))}
      </div>
    </div>
  );
}
