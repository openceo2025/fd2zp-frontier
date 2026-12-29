import type { ChangeOption, Color, GameState, Kind } from '@three-rules/engine';
import { KINDS, KING_AFTER, countOnBoard, nextMode } from '@three-rules/engine';
import { ChangeIcon } from '../components/ChangeIcon';
import { Disc } from '../components/Disc';
import { ModeIcon } from '../components/ModeIcon';
import { t } from '../i18n';
import { KIND_LABEL, MODE_LABEL } from '../labels';

/** これまでのルールと、この先のルール。変える順番は決まっている */
export function ModeTrail({ state }: { state: GameState }) {
  const modes = [...state.modes];
  for (let next = nextMode(state); next; next = nextMode({ mode: next, modes })) modes.push(next);
  const now = state.modes.length - 1;
  return (
    <div
      className="trail"
      role="img"
      aria-label={t('{list}。いま{n}つ目', { list: modes.map((m) => MODE_LABEL[m]).join(t('、')), n: now + 1 })}
    >
      {modes.map((m, i) => (
        <span key={m} className={i < now ? 'done' : i === now ? 'now' : 'next'}>
          <ModeIcon mode={m} />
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
  /** 次のルールと、次の一手で変えられるか */
  option: ChangeOption;
  reserved: boolean;
  /** 変える期限の手番 */
  due: boolean;
  /** 期限の手番で、変えられる手がある。その手を指せば、予約しなくても変わる */
  forced: boolean;
  /** 次の一手に、変えられない手もあるか */
  some: boolean;
  /** 変える期限の手まで、あと何手か。期限がなければ null */
  deadline: number | null;
  opens: number;
  early: number;
  evenIn: number;
  single?: boolean;
  answer?: boolean;
  counterCheck?: boolean;
  onToggle: () => void;
}

/** ルールチェンジの予約。押しておくと、次の着手と同時にルールが変わる */
export function RuleChange({ option, reserved, due, forced, some, deadline, opens, early, evenIn, single, answer, counterCheck, onToggle }: ChangeProps) {
  const { mode, available } = option;
  const on = reserved || forced;
  return (
    <div className={`rc${on ? ' armed' : ''}`}>
      <span className="rc-head" title={answer && counterCheck ? t('チェックの切り返しルールチェンジ') : undefined}>
        <ChangeIcon />
        {answer && !reserved ? counterCheck ? t('チェックを解いて切り返せます') : t('今なら手数を待たずに変更可')
          : opens>1 && evenIn>0 && !reserved
          ? evenIn>1 ? t('あと{n}手で条件つき解禁',{n:evenIn}) : single ? t('同数以下か1枚返しで変更可') : t('着手後に同数以下なら変更可')
          : opens>1 && early>0 && !reserved
          ? mode==='chess' ? t('{k}枚返すか、あと{n}手', { k: early, n: opens }) : t('駒を取るか、あと{n}手', { n: opens })
          : opens > 1 && !early && !evenIn ? t('あと{n}手で解禁', { n: opens }) : forced
          ? some
            ? t('期限です。印の所で変わります')
            : t('期限です。この手で変わります')
          : due
            ? t('変えられる形になったら変わります')
            : deadline
              ? t('あと{n}手までに変える', { n: deadline })
              : on
                ? t('次の一手で変化')
                : t('ルールチェンジ')}
      </span>
      <div className="rc-row">
        <button
          className={`gem${on ? ' on' : ''}${available ? '' : ' hard'}`}
          disabled={forced || (opens>1 && !early && evenIn!==1)}
          onClick={onToggle}
          aria-pressed={on}
        >
          <ModeIcon mode={mode} />
          {t('{mode}へ', { mode: MODE_LABEL[mode] })}
          {reserved && !forced && <small>{t('予約中')}</small>}
        </button>
      </div>
    </div>
  );
}
