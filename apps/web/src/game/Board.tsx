import { useLayoutEffect, useRef, useState } from 'react';
import type { Board as BoardCells, Mode, Piece, Square } from '@three-rules/engine';
import { FILES, fileOf, opposite, rankOf, sq } from '@three-rules/engine';
import { BOARD_ART } from '../art';
import { Disc } from '../components/Disc';
import { t } from '../i18n';
import { MODE_LABEL } from '../labels';
import { FLIP_MS, TileFlip, flipDelay } from './TileFlip';

export interface BoardMarks {
  selected: Square | null;
  targets: ReadonlySet<Square>;
  /** 合法点の印を表示するか（囲碁ではほぼ全空点が合法なので出さない） */
  showTargets: boolean;
  last: readonly Square[];
  check: Square | null;
}

interface Props {
  board: BoardCells;
  mode: Mode;
  marks: BoardMarks;
  /** 黒を手前に表示する */
  flip: boolean;
  onTap: (s: Square) => void;
}

interface Anim {
  ghosts: { square: Square; piece: Piece }[];
  flipped: ReadonlySet<number>;
  placed: ReadonlySet<number>;
  seq: number;
}
const STILL = { ghosts: [], flipped: new Set<number>(), placed: new Set<number>() };

/** 盤面が変わったとき、消えた駒・反転した駒・新しく置かれた駒を検出してアニメーション用に返す */
function useBoardAnimations(board: BoardCells): Anim {
  const prev = useRef(board);
  const [anim, setAnim] = useState<Anim>({ ...STILL, seq: 0 });
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = board;
    if (before === board) return;
    const beforeById = new Map<number, { piece: Piece; square: Square }>();
    before.forEach((p, s) => p && beforeById.set(p.id, { piece: p, square: s }));
    const nowIds = new Set<number>();
    const flipped = new Set<number>();
    const placed = new Set<number>();
    board.forEach((p) => {
      if (!p) return;
      nowIds.add(p.id);
      const b = beforeById.get(p.id);
      if (!b) placed.add(p.id);
      else if (b.piece.color !== p.color) flipped.add(p.id);
    });
    const ghosts = [...beforeById.values()].filter((b) => !nowIds.has(b.piece.id));
    setAnim((a) => ({ ghosts, flipped, placed, seq: a.seq + 1 }));
    const t = setTimeout(() => setAnim((a) => ({ ...STILL, seq: a.seq })), 1100);
    return () => clearTimeout(t);
  }, [board]);
  return anim;
}

const distance = (a: Square, b: Square) => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));

export function Board({ board, mode, marks, flip, onTap }: Props) {
  const anim = useBoardAnimations(board);
  const col = (s: Square) => (flip ? 7 - fileOf(s) : fileOf(s));
  const row = (s: Square) => (flip ? rankOf(s) : 7 - rankOf(s));
  const pos = (s: Square) => ({ transform: `translate(${col(s) * 100}%, ${row(s) * 100}%)` });

  // ルールが変わると、最後の着手のマスから順に盤のマスが裏返る
  const [turning, setTurning] = useState<{ from: Mode; to: Mode; origin: Square } | null>(null);
  const [shown, setShown] = useState(mode);
  if (shown !== mode) {
    setShown(mode);
    setTurning({ from: shown, to: mode, origin: marks.last.at(-1) ?? sq(4, 3) });
  }

  const cells = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const s = flip ? sq(7 - x, y) : sq(x, 7 - y);
      const name = FILES[fileOf(s)]! + (rankOf(s) + 1);
      const cls = [
        'cell',
        marks.last.includes(s) ? 'last' : '',
        marks.selected === s ? 'selected' : '',
        marks.check === s ? 'check' : '',
      ];
      cells.push(
        <button key={s} className={cls.filter(Boolean).join(' ')} onClick={() => onTap(s)} aria-label={name}>
          {x === 0 && <i className="rank-no">{rankOf(s) + 1}</i>}
          {y === 7 && <i className="file-no">{FILES[fileOf(s)]}</i>}
        </button>,
      );
    }
  }

  return (
    <div className={`board mode-${mode}`}>
      <div className="field" style={{ backgroundImage: `url("${BOARD_ART[mode]}")` }}>
        {turning && (
          <TileFlip
            key={turning.to}
            from={turning.from}
            to={turning.to}
            x={col(turning.origin)}
            y={row(turning.origin)}
            onDone={() => setTurning(null)}
          />
        )}
        <div className="cells">{cells}</div>
        <div className="pieces" aria-hidden>
          {board.map((p, s) => {
            if (!p) return null;
            if (anim.flipped.has(p.id)) {
              // 置いた駒に近い順に、パタパタと裏返る
              const delay = 90 + distance(marks.last[0] ?? s, s) * 60;
              return (
                <div key={p.id} className="piece" style={pos(s)}>
                  <Disc key={`out-${anim.seq}`} color={opposite(p.color)} kind={p.kind} className="flip-out" delay={delay} />
                  <Disc key={`in-${anim.seq}`} color={p.color} kind={p.kind} className="flip-in" delay={delay + 130} />
                </div>
              );
            }
            const placed = anim.placed.has(p.id);
            const hop = turning && !placed ? flipDelay(col(s) - col(turning.origin), row(s) - row(turning.origin)) : null;
            return (
              <div key={p.id} className={`piece${marks.selected === s ? ' lifted' : ''}`} style={pos(s)}>
                <Disc
                  key={placed ? `drop-${anim.seq}` : hop !== null ? 'hop' : 'still'}
                  color={p.color}
                  kind={p.kind}
                  className={placed ? 'drop-in' : hop !== null ? 'hop' : ''}
                  delay={hop ?? 0}
                />
              </div>
            );
          })}
          {anim.ghosts.map((g) => (
            <div key={`ghost-${g.piece.id}-${anim.seq}`} className="piece" style={pos(g.square)}>
              <Disc color={g.piece.color} kind={g.piece.kind} className="fade-out" />
            </div>
          ))}
          {marks.showTargets &&
            [...marks.targets].map((s) => (
              <div key={`t-${s}`} className="piece" style={pos(s)}>
                <span className={board[s] ? 'target-ring' : 'target-dot'} />
              </div>
            ))}
        </div>
        {turning && (
          <div className="reveal" style={{ animationDuration: `${FLIP_MS}ms` }}>
            <small>{t('ルールチェンジ')}</small>
            <strong>{MODE_LABEL[turning.to]}</strong>
          </div>
        )}
      </div>
    </div>
  );
}
