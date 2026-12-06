import { Fragment, type ReactNode } from 'react';
import type { Mode } from '@three-rules/engine';
import { CHANGE_FROM, KINDS, KING_AFTER, MODES, REVERSI_ENTRY } from '@three-rules/engine';
import { BOARD_ART } from '../art';
import { ChangeIcon } from '../components/ChangeIcon';
import { Disc } from '../components/Disc';
import { HeroBoard } from '../components/HeroBoard';
import { PageHead } from '../components/PageHead';
import { ModeIcon } from '../components/ModeIcon';
import { t } from '../i18n';

const Symbol = ({ d }: { d: string }) => (
  <svg viewBox="0 0 100 100" className="symbol" aria-hidden>
    <path d={d} />
  </svg>
);

const ONE_WAY = 'M2 12h28M23 5l7 7-7 7';
const BOTH_WAYS = `${ONE_WAY}M9 5l-7 7 7 7`;
/** 変えられる向き。リバーシから囲碁へだけは変えられない */
const ORDER: [Mode, string, Mode][] = [
  ['chess', BOTH_WAYS, 'go'],
  ['chess', BOTH_WAYS, 'reversi'],
  ['go', ONE_WAY, 'reversi'],
];

const CARDS: { title: string; art: ReactNode; text: string[] }[] = [
  {
    title: t('盤は一つ'),
    art: (
      <div className="art-boards">
        {MODES.map((m) => (
          <span key={m} style={{ backgroundImage: `url("${BOARD_ART[m]}")` }} />
        ))}
      </div>
    ),
    text: [t('チェス・囲碁・リバーシを、同じ盤と同じ駒で続けて戦います。'), t('ルールが変わっても、駒はその場に残ります。')],
  },
  {
    title: t('最初のルール'),
    art: (
      <div className="art-discs">
        <Disc color="W" kind="N" />
        <Disc color="B" kind="P" />
      </div>
    ),
    text: [t('先手はコイントスで決まり、最初のルールを選びます。'), t('チェスなら白が先手、囲碁とリバーシなら黒が先手です。')],
  },
  {
    title: t('ルールチェンジ'),
    art: <ChangeIcon className="symbol" />,
    text: [
      t('1人1回ずつ、どちらが先でも使えます。'),
      t('1回目は{n}手目から、2回目はいつでも使えます。', { n: CHANGE_FROM }),
      t('指す前にボタンを押すと、着手と同時に変わります。'),
      t('名前の下の矢印は、まだ使える印です。'),
    ],
  },
  {
    title: t('変えられる順番'),
    art: (
      <div className="art-order">
        {ORDER.map(([from, arrow, to]) => (
          <span key={from + to}>
            <ModeIcon mode={from} />
            <svg viewBox="0 0 32 24" aria-hidden>
              <path d={arrow} />
            </svg>
            <ModeIcon mode={to} />
          </span>
        ))}
      </div>
    ),
    text: [t('一度使ったルールには戻れません。'), t('リバーシから囲碁へは変えられません。')],
  },
  {
    title: t('置く駒を選ぶ'),
    art: (
      <div className="art-kinds">
        {KINDS.map((k, i) => (
          <Disc key={k} color={i % 2 ? 'B' : 'W'} kind={k} />
        ))}
      </div>
    ),
    text: [
      t('囲碁とリバーシでは、どの駒を置くかを選べます。'),
      t('チェスに変わると、その駒として動きます。裏返っても種類は同じです。'),
    ],
  },
  {
    title: t('チェスに変えるには'),
    art: (
      <div className="art-discs">
        <Disc color="W" kind="K" />
        <Disc color="B" kind="K" />
      </div>
    ),
    text: [
      t('盤の上に、白と黒のキングが1個ずつ必要です。'),
      t('すぐに自分のキングを取られる形や、その場で終わる形では変えられません。'),
    ],
  },
  {
    title: t('リバーシに変えるには'),
    art: (
      <div className="art-kinds art-reversi" style={{ backgroundImage: `url("${BOARD_ART.reversi}")` }}>
        {Array.from({ length: REVERSI_ENTRY }, (_, i) => (
          <Fragment key={i}>
            <i />
            <Disc color="W" kind="P" />
            <Disc color="B" kind="P" />
          </Fragment>
        ))}
      </div>
    ),
    text: [
      t('変える瞬間に、2人とも置ける場所が{n}つ以上あれば変えられます。', { n: REVERSI_ENTRY }),
      t('確かめるのは、この一度だけです。変わったあとに置ける場所がなくなったら、パスになります。'),
    ],
  },
  {
    title: t('ポーンとキング'),
    art: (
      <div className="art-discs">
        <Disc color="B" kind="P" />
        <Disc color="B" kind="K" />
      </div>
    ),
    text: [
      t('ポーンは何個でも置けます。ただし、盤の上の自分のポーンが{n}個になったら、次はキングを置きます。', { n: KING_AFTER }),
      t('キングを置いたあとは、またいくらでも置けます。囲碁では、置かずにパスもできます。'),
    ],
  },
  {
    title: t('パス'),
    art: <Symbol d="M14 22l34 28-34 28zM50 22l34 28-34 28z" />,
    text: [
      t('囲碁はいつでもパスできます。2回続くと終局です。'),
      t('リバーシは、対局が進んで置ける場所がなくなったときに、自動でパスします。このときもルールを変えられます。'),
    ],
  },
  {
    title: t('勝ち負け'),
    art: <Symbol d="M22 8h7v84h-7zM33 14c16-9 27 7 49-2v42c-22 9-33-7-49 2z" />,
    text: [
      t('終局したときのルールで決まります。終局した後にルールは変えられません。'),
      t('チェスはチェックメイト。囲碁は石と地の合計（白に7.5を足す）。リバーシは石の数です。'),
    ],
  },
];

const DETAILS: string[] = [
  t('ルールチェンジの「{n}手目」は、2人の手を合わせて数えます。パスも1手です。', { n: CHANGE_FROM }),
  t('囲碁に変わる瞬間、呼吸点のない石は白黒同時に取り除かれます。'),
  t('囲碁の終局では、盤の上の石をすべて生きていると数えます。'),
  t('リバーシに変わるとき、石が勝手に裏返ったり増えたりはしません。'),
  t('リバーシは、着手のあとどちらも置けなければその場で終局します。'),
  t(
    '途中から始まるチェスでは、キャスリング・ポーンの2マス前進・アンパッサンは使えません。すでに最終段にいるポーンは昇格しません。',
  ),
  t('取られた駒は二度と使えません。手元の駒は各色キング1・クイーン1・ルーク2・ビショップ2・ナイト2で、ポーンだけは無限です。'),
];

export function RulesScreen({ onClose }: { onClose: () => void }) {
  return (
    <div className="page rules">
      <PageHead title={t('遊び方')} onBack={onClose} />
      <HeroBoard />

      <ol className="cards">
        {CARDS.map((c, i) => (
          <li key={c.title} className="panel card">
            <h2>
              <span className="diamond">
                <b>{i + 1}</b>
              </span>
              {c.title}
            </h2>
            <div className="card-art">{c.art}</div>
            <div className="card-text">
              {c.text.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
          </li>
        ))}
      </ol>

      <details className="panel details">
        <summary>{t('細かい決まり')}</summary>
        <ul>
          {DETAILS.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
