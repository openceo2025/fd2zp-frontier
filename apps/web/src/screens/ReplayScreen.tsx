import { lazy, Suspense, useMemo, useState } from 'react';
import { countOnBoard, OFFICIAL_ID, opposite } from '@three-rules/engine';
import type { Account, GameRecord } from '@three-rules/protocol';
import { LocalGame } from '../game/LocalGame';
import { DEFAULT_PROFILES } from '../profile';
import { Board } from '../game/Board';
import { ModeTrail } from '../game/Controls';
import { PlayerBar, changeState } from '../game/PlayerBar';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { replay } from '../records';
import { t } from '../i18n';
import { replayTrial } from '../study/review';
import { ReviewScreen } from '../study/ReviewScreen';
import { playable } from '../study/one';
import { PageHead } from '../components/PageHead';

const OneScreen=lazy(()=>import('../study/OneScreen').then(m=>({default:m.OneScreen})));

const NONE: ReadonlySet<number> = new Set();

/** 終わった対局を1手ずつ見る */
export function ReplayScreen({ record, profile, onBack }: { record: GameRecord; profile: Account; onBack: () => void }) {
  const states = useMemo(() => replay(record), [record]);
  const last = states.length - 1;
  const [n, setN] = useState(last);
  const [studying, setStudying] = useState(false);
  const validated = useMemo(() => record.edition === OFFICIAL_ID ? replayTrial(record,record.me,record.turns) : null, [record]);
  const data=validated?.forks.length ? validated : null;
  const allowOne=!data&&validated&&last>0&&playable(validated.actual[0]!);
  if (studying&&allowOne) return <Suspense fallback={<div className="page">
    <PageHead title={t('一手でAIに挑む')} onBack={()=>setStudying(false)}/></div>}>
    <OneScreen source={validated.actual} cursor={Math.max(n-1,0)} onBack={()=>setStudying(false)}/>
  </Suspense>;
  if (studying && data) return <ReviewScreen data={data} cursor={n} Game={LocalGame}
    profiles={{ ...DEFAULT_PROFILES, me:profile }} onBack={() => setStudying(false)} />;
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
      <div className={'area-actions' + (data||allowOne ? ' with-forks' : '')}>
        <ModeTrail state={state} />
        <p className="replay-move" aria-live="polite">
          {move ? `${t('{n}手目', { n })} ${t(move.text)}` : t('開始')}
          <small>
            {move?.change
              ? t('{mode}に変更', { mode: MODE_LABEL[move.change.to] })
              : n === last
                ? `${result.winner ? t('{color}の勝ち', { color: COLOR_LABEL[result.winner] }) : t('引き分け')}・${REASON_LABEL[result.reason]}`
                : MODE_LABEL[state.mode]}
          </small>
        </p>
        {data && <button className="pass" onClick={() => setStudying(true)}>{t('検討')}</button>}
        {allowOne&&<button className="pass" onClick={()=>setStudying(true)}>{t('一手勝負')}</button>}
        <button className="pass" onClick={onBack}>
          {t('閉じる')}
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
        <button className="btn" disabled={n === 0} onClick={() => go(0)} aria-label={t('最初へ')}>
          ≪
        </button>
        <button className="btn" disabled={n === 0} onClick={() => go(n - 1)} aria-label={t('1手戻る')}>
          ＜
        </button>
        <input type="range" min={0} max={last} value={n} onChange={(e) => go(Number(e.target.value))} aria-label={t('手数')} />
        <button className="btn" disabled={n === last} onClick={() => go(n + 1)} aria-label={t('1手進む')}>
          ＞
        </button>
        <button className="btn" disabled={n === last} onClick={() => go(last)} aria-label={t('最後へ')}>
          ≫
        </button>
      </div>
      <div className="area-near">{bar(record.me)}</div>
    </div>
  );
}
