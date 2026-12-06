import { useMemo, useState } from 'react';
import { countOnBoard, opposite } from '@three-rules/engine';
import type { GameRecord } from '@three-rules/protocol';
import { Board } from '../game/Board';
import { ModeTrail } from '../game/Controls';
import { PlayerBar, changeState } from '../game/PlayerBar';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { replay } from '../records';

const NONE: ReadonlySet<number> = new Set();

/** 終わった対局を1手ずつ見る */
export function ReplayScreen({ record, onBack }: { record: GameRecord; onBack: () => void }) {
  const states = useMemo(() => replay(record), [record]);
  const last = states.length - 1;
  const [n, setN] = useState(last);
  const state = states[n]!;
  const move = state.log.at(-1);
  const { result, players } = record;
  const go = (to: number) => setN(Math.min(last, Math.max(0, to)));

  const bar = (color: typeof record.me) => (
    <PlayerBar
      color={color}
      profile={players[color]}
      clock={null}
      active={false}
      change={changeState(state, color)}
      stones={state.mode === 'reversi' ? countOnBoard(state.board, color) : null}
    />
  );
  return (
    <div className="game">
      <div className="area-far">{bar(opposite(record.me))}</div>
      <div className="area-actions">
        <ModeTrail state={state} />
        <p className="replay-move" aria-live="polite">
          {move ? `${n}手目 ${move.text}` : '開始'}
          <small>
            {move?.change
              ? `${MODE_LABEL[move.change.to]}に変更`
              : n === last
                ? `${result.winner ? `${COLOR_LABEL[result.winner]}の勝ち` : '引き分け'}・${REASON_LABEL[result.reason]}`
                : MODE_LABEL[state.mode]}
          </small>
        </p>
        <button className="pass" onClick={onBack}>
          閉じる
        </button>
      </div>
      <div className="area-board">
        <Board
          board={state.board}
          mode={state.mode}
          marks={{ selected: null, targets: NONE, showTargets: false, last: move?.squares ?? [], check: null }}
          flip={record.me === 'B'}
          onTap={() => {}}
        />
      </div>
      <div className="area-tray replay-keys">
        <button className="btn" disabled={n === 0} onClick={() => go(0)} aria-label="最初へ">
          ≪
        </button>
        <button className="btn" disabled={n === 0} onClick={() => go(n - 1)} aria-label="1手戻る">
          ＜
        </button>
        <input type="range" min={0} max={last} value={n} onChange={(e) => go(Number(e.target.value))} aria-label="手数" />
        <button className="btn" disabled={n === last} onClick={() => go(n + 1)} aria-label="1手進む">
          ＞
        </button>
        <button className="btn" disabled={n === last} onClick={() => go(last)} aria-label="最後へ">
          ≫
        </button>
      </div>
      <div className="area-near">{bar(record.me)}</div>
    </div>
  );
}
