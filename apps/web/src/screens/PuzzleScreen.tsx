import { useMemo, useRef, useState } from 'react';
import { findKing, isInCheck, parseSquare, reversiLegalPoints, type Color } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { ShareLink } from '../components/ShareLink';
import { RetryScreen } from '../study/RetryScreen';
import { LocalGame } from '../game/LocalGame';
import type { Profiles } from '../profile';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { COLOR_LABEL, MODE_LABEL, REASON_LABEL } from '../labels';
import { puzzle, puzzleId, puzzleIds, type PuzzleId } from '../study/puzzles';

interface Props {
  profiles: Profiles;
  problem?: string | null;
  onBattle: () => void;
  onRules: () => void;
}

export function PuzzleScreen({ profiles, problem, onBattle, onRules }: Props) {
  const [id, setId] = useState(() => puzzleId(problem));
  const [retry, setRetry] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const index = puzzleIds.indexOf(id);
  const pick = (id: PuzzleId) => {
    setId(id);
    if (location.protocol !== 'file:') history.replaceState(null, '', './?puzzle=' + id);
    if (page.current) page.current.scrollTop = 0;
  };
  const item = useMemo(() => puzzle(id), [id]);
  const start = item.practice ?? item.start;
  return <>
    {retry && <RetryScreen Game={LocalGame} profiles={profiles} frame={start} near={start.turn} onBack={() => setRetry(false)} />}
    <div className="page puzzles" ref={page} hidden={retry} style={retry ? { display: 'none' } : undefined}>
    <PageHead title={t('切り札の一問')} onBack={onBattle} />
    <nav className="puzzle-pager" aria-label={t('問題を選ぶ')}>
      {puzzleIds.map((key, i) => <button key={key} aria-current={key === id ? 'step' : undefined}
        onClick={() => pick(key)}>{i+1}</button>)}
      <button className="text-btn" onClick={onRules}>{t('遊び方')}</button>
    </nav>
    <Exercise key={id} id={id} p={item} onRetry={() => setRetry(true)} onNext={index + 1 < puzzleIds.length ? () => pick(puzzleIds[index+1]!) : undefined}
      onBattle={onBattle} />
    <footer className="puzzle-links">
      <ShareLink key={id} path={`./?puzzle=${id}`} title={t('切り札の一問') + ' · FD2ZP Frontier'} label={t('この問題を共有')} />
      <a className="text-btn" href="./cup.html">{t('世界大会の予告')}</a>
    </footer>
    </div>
  </>;
}

function Exercise({ id, p, onNext, onBattle, onRetry }: {
  id: PuzzleId;
  p: ReturnType<typeof puzzle>;
  onNext?: () => void;
  onBattle: () => void;
  onRetry: () => void;
}) {
  const [choice, setChoice] = useState<0 | 1 | null>(null);
  const [frame, setFrame] = useState(0);
  const [points, setPoints] = useState<Color>('W');
  const option = choice === null ? null : p.options[choice];
  const current = frame === 0 || !option ? p.start : option.frames[frame - 1]!;
  const last = current.log.at(-1)!;
  const count = id === 'gate' && frame > 0;
  const candidates = count ? reversiLegalPoints(current.board, points)
    : frame === 0 ? p.options.flatMap(o => o.square ? [parseSquare(o.square)] : []) : [];
  const select = (i: 0 | 1) => {
    setChoice(i);
    setPoints('W');
    setFrame(p.options[i].frames.length);
  };
  const compared = p.options[0].frames !== p.options[1].frames;
  return <section className="puzzle-sheet">
    <div className="puzzle-heading">
      <h2>{t(p.title)}</h2>
      <span>{MODE_LABEL[current.mode]} · {t('{n}手後|出題図', { n: current.log.length })}</span>
    </div>
    <p>{t(p.question)}</p>
    <div className="puzzle-board" inert={frame !== 0 || !candidates.length}>
      <Board board={current.board} mode={current.mode} flip={p.start.turn === 'B'}
        marks={{ selected: null, last: last.squares, targets: new Set(candidates), showTargets: true,
          check: current.mode === 'chess' && isInCheck(current.board, current.turn) ? findKing(current.board, current.turn) : null }}
        onTap={s => {
          const i = p.options.findIndex(o => o.square && parseSquare(o.square) === s);
          if (i === 0 || i === 1) select(i);
        }} />
    </div>
    <div className="puzzle-choices">
      {p.options.map((o,i) => <button key={o.label} className={'btn' + (choice === i ? ' on' : '')}
        aria-pressed={choice === i} onClick={() => select(i as 0|1)}>
        {t(o.label)}
      </button>)}
    </div>
    {option && <div className="puzzle-solution">
      <div className="puzzle-track">
        <button className="btn" disabled={frame === 0} aria-label={t('前の局面へ')} onClick={() => setFrame(frame-1)}>‹</button>
        <span aria-live="polite">{frame === 0 ? t('出題図') :
          COLOR_LABEL[last.color] + ' ' + last.text + (last.change ? ' → ' + MODE_LABEL[last.change.to] : '')}
          {current.result && <b> · {REASON_LABEL[current.result.reason]}</b>}
          <small>{frame} / {option.frames.length}</small>
        </span>
        <button className="btn" disabled={frame === option.frames.length} aria-label={t('次の局面へ')} onClick={() => setFrame(frame+1)}>›</button>
      </div>
      {count && <div className="btn-row">
        {(['W', 'B'] as const).map(color => <button key={color} className="text-btn" aria-pressed={color === points}
          onClick={() => setPoints(color)}>{t('{side}の候補 {n}か所', {
            side: COLOR_LABEL[color], n: reversiLegalPoints(current.board, color).length,
          })}</button>)}
      </div>}
      <p role="status"><strong>{choice === p.correct ? t('正解') : t('答え')}　{t(p.options[p.correct].label)}</strong>
        {t(p.explain)}</p>
      {compared && <p className="compare-tip">{t('もう一方を選ぶと、違う手順を見られます。')}</p>}
      <button className="btn" onClick={onRetry}>
        {p.practice ? t('白の b7 を指す前からAIに挑む') : t('出題図からAIに挑む')}
      </button>
      <div className="btn-row">
        <button className="text-btn" onClick={() => { setFrame(0); setChoice(null); }}>{t('問題に戻る')}</button>
        <button className="btn gold" onClick={onNext ?? onBattle}>{onNext ? t('次の問題') : t('対戦へ進む')}</button>
      </div>
    </div>}
  </section>;
}
