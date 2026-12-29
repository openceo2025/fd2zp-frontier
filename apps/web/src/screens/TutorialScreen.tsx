// はじめての人のための練習。盤の上で実際に駒を動かし、置いて、3つのルールを1つずつ試す。
// 盤面はルールエンジンで作るので、実際の対局と同じ決まりで動く。

import { type ReactNode, useMemo, useState } from 'react';
import type { GameState, Move, Square } from '@three-rules/engine';
import { OFFICIAL, MODES, chessMoves, newGame, parseSquare as S, placementTargets, playTurn } from '@three-rules/engine';
import { ChangeIcon } from '../components/ChangeIcon';
import { ModeIcon } from '../components/ModeIcon';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { MODE_LABEL } from '../labels';

interface Lesson {
  title: string;
  text: string[];
  /** 試す盤面。なければ説明だけ */
  setup?: () => GameState;
  /** 指した手が、この課題の答えか */
  goal?: (after: GameState) => boolean;
  /** 答えの手を指したあとの言葉 */
  done?: string;
  art?: ReactNode;
}

const place = (at: string): Move => ({ type: 'place', at: S(at), kind: 'P' });

const LESSONS: Lesson[] = [
  {
    title: '盤は一つ、ルールは三つ',
    text: [
      'チェス・囲碁・リバーシを、同じ盤と同じ駒で続けて戦います。',
      'ルールが変わっても、駒はその場に残ります。いまのルールで、駒の動かし方と勝ち方が決まります。',
      'これから、3つのルールを順に試します。',
    ],
    art: (
      <div className="tutorial-modes">
        {MODES.map((m) => (
          <span key={m}>
            <ModeIcon mode={m} />
            {MODE_LABEL[m]}
          </span>
        ))}
      </div>
    ),
  },
  {
    title: 'チェス',
    text: ['チェスでは、駒を選んでから、光ったマスを押して動かします。', '白の駒を1つ動かしてみましょう。'],
    setup: () => newGame('chess'),
    goal: (s) => s.log.length > 0,
    done: '駒を動かせました。チェスでは相手のキングを詰ませると勝ちです。',
  },
  {
    title: '囲碁',
    text: [
      '囲碁では、空いているマスに自分の駒（石）を置きます。',
      'まわりを相手の石で囲まれた石は、取られて盤から消えます。',
      '黒の番です。白の石を囲んで取ってみましょう。',
    ],
    // 白の d5 を、黒が c5・e5・d6 で囲んでいる。黒が d4 に置けば取れる
    setup: () =>
      [place('c5'), place('d5'), place('e5'), place('h1'), place('d6'), place('h2')].reduce(
        (s, m) => playTurn(s, m),
        newGame('go'),
      ),
    goal: (s) => (s.log.at(-1)?.captured.length ?? 0) > 0,
    done: '取れました。終局したとき、自分の石と、自分の石だけで囲んだマスが多いほうが勝ちです。',
  },
  {
    title: 'リバーシ',
    text: [
      'リバーシでは、相手の駒をはさめるマスにだけ置けます。',
      'はさんだ相手の駒は、自分の色に変わります。',
      '黒の番です。置いてみましょう。',
    ],
    setup: () => newGame('reversi'),
    goal: (s) => (s.log.at(-1)?.flipped.length ?? 0) > 0,
    done: '裏返りました。終局したとき、盤の上の駒が多いほうが勝ちです。',
  },
  {
    title: 'ルールチェンジ',
    text: [
      '対局の途中で、チェス→囲碁→リバーシ→チェスの順に、ルールを1つ進められます。1人1回ずつ使えます。',
      '指す前に変更を予約します。その手で終局せず、条件を満たせば、相手が次のルールで指します。',
      '最初はいつでも、2番目は原則{n}手目から変更できます。使わずに終わってもかまいません。',
      '名前の下の矢印は、まだ使える印です。使うと「済」になります。',
      '駒を取られたときや、4枚以上返されたとき、相手の着手でチェックされたときは、直後の合法手で早く切り返せます。',
    ],
    art: <ChangeIcon className="symbol" />,
  },
  {
    title: '準備ができました',
    text: [
      '先手はコイントスで決まり、先手が最初のルールを選びます。',
      'まずはCPUと1局指してみましょう。くわしい決まりは「遊び方」にあります。',
    ],
  },
];

interface Props {
  onDone: () => void;
  /** CPUとの対局を始める */
  onPlay: () => void;
}

export function TutorialScreen({ onDone, onPlay }: Props) {
  const [i, setI] = useState(0);
  const lesson = LESSONS[i]!;
  const last = i === LESSONS.length - 1;
  return (
    <div className="page tutorial">
      <PageHead title={t('チュートリアル')} onBack={onDone} />
      <p className="tutorial-step">
        {i + 1} / {LESSONS.length}
      </p>
      <section className="panel">
        <h2 className="rule-line">{t(lesson.title)}</h2>
        {lesson.art}
        {lesson.text.map((line) => (
          <p key={line}>{t(line, { n: OFFICIAL.secondFrom })}</p>
        ))}
      </section>
      {lesson.setup && <Practice key={i} lesson={lesson} />}
      <div className="btn-row">
        <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>
          {t('前へ')}
        </button>
        {last ? (
          <button className="btn gold" onClick={onPlay}>
            {t('CPUと対局する')}
          </button>
        ) : (
          <button className="btn gold" onClick={() => setI(i + 1)}>
            {t('次へ')}
          </button>
        )}
      </div>
    </div>
  );
}

/** 盤の上で1手だけ指してみる */
function Practice({ lesson }: { lesson: Lesson }) {
  const [start] = useState(lesson.setup!);
  const [state, setState] = useState(start);
  const [selected, setSelected] = useState<Square | null>(null);
  const solved = state !== start && lesson.goal!(state);
  const chess = state.mode === 'chess';
  const moves = useMemo(() => (state === start ? (chess ? chessMoves(state) : []) : []), [state]);
  const points = useMemo(() => (state === start && !chess ? placementTargets(state) : []), [state]);
  const targets = chess ? moves.filter((m) => m.from === selected).map((m) => m.to) : points;

  function onTap(s: Square) {
    if (state !== start) return;
    if (chess) {
      const m = moves.find((x) => x.from === selected && x.to === s);
      if (!m) return setSelected(state.board[s]?.color === state.turn && s !== selected ? s : null);
      return setState(playTurn(state, { type: 'move', from: m.from, to: m.to, ...(m.promotion && { promotion: 'Q' }) }));
    }
    if (points.includes(s)) setState(playTurn(state, { type: 'place', at: s, kind: 'P' }));
  }

  return (
    <div className="practice">
      <Board
        board={state.board}
        mode={state.mode}
        flip={false}
        onTap={onTap}
        marks={{
          selected,
          targets: new Set(targets),
          showTargets: state.mode !== 'go',
          last: state.log.at(-1)?.squares ?? [],
          check: null,
        }}
      />
      {state !== start && (
        <div className="practice-done">
          <p>{solved ? t(lesson.done!) : t('もう一度やってみましょう')}</p>
          <button
            className="btn"
            onClick={() => {
              setState(start);
              setSelected(null);
            }}
          >
            {t('やり直す')}
          </button>
        </div>
      )}
    </div>
  );
}
