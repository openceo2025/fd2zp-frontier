import { Fragment, type ReactNode } from 'react';
import { BETA2_ID, trialSettings, type Edition, type TrialSettings, CHANGE_BY, KINDS, KING_AFTER, KOMI, MODES, REVERSI_ENTRY } from '@three-rules/engine';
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

function cards(beta?: Readonly<TrialSettings>): { title: string; art: ReactNode; text: string[] }[] {
  const entry = beta ? beta.reversiPoints : REVERSI_ENTRY;
  return [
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
      beta && beta.firstFrom > 1
        ? t('最初のルールは、{n}手目から変えられます。変えずに終わってもかまいません。', { n: beta.firstFrom })
        : t('最初のルールは、いつでも変えられます。変えずに終わってもかまいません。'),
      beta ? t('2番目のルールは、変わってから{n}手目以降に、まだ使っていない人が変えられます。使わずに終わってもかまいません。', { n: beta.secondFrom })
        : t('2番目のルールは、{n}手目までに必ず変えます。変えるのは、まだ使っていない人です。', { n: CHANGE_BY }),
      ...(beta?.evenFrom ? [
        t('ただし、2番目のルールの{n}手目からは、指したあとに盤上の自分の駒が相手と同数以下なら、早く切り返せます。次のルールに入れる形が必要です。',{n:beta.evenFrom}),
      ] : []),
      ...(beta?.quietKing ? [t('2番目がリバーシなら、3手目以降にちょうど1枚だけ返した手でも早く切り返せます。')] : []),
      ...(beta?.counter === 1 ? [
        t('研究案Rでは、囲碁からリバーシに変えるとき、相手が最初の1手でチェスに変えられる手を最低1つ残します。'),
        t('その1手だけは待ち時間と駒数の条件を免除します。王の安全と、勝負が続く形は必要です。'),
      ] : []),
      ...(beta && beta.earlyFlip > 0
        ? [t(beta.earlyResponse === 0
            ? 'その前でも、チェスや囲碁で相手の駒を取った手、リバーシで{n}枚以上返した手は変更できます。次のルールに入れる形が必要です。'
            : beta.earlyResponse === 1
              ? '相手に駒を取られたら、手数を待たず、その直後の自分の手で変更できます。リバーシでは{n}枚以上返されたときです。次のルールに入れる形が必要です。'
              : '駒を取った手と、取られた直後の自分の手でも、手数を待たずに変更できます。リバーシでは{n}枚以上の反転が条件です。次のルールに入れる形が必要です。',
            { n: beta.earlyFlip })]
        : []),
      t('指す前にボタンを押すと、着手と同時に変わります。'),
      t('名前の下の矢印は、まだ使える印です。'),
    ],
  },
  ...(beta?.checkReply ? [{
    title: t('チェックの切り返しルールチェンジ'),
    art: <div className="art-discs"><Disc color="B" kind="K"/><Disc color="W" kind="Q"/></div>,
    text: [
      t('2番目がチェスのとき、相手の手でチェックを受けたら、{n}手目を待たずに囲碁へ変えられます。変更を予約し、合法な手でチェックを解きます。',{n:beta.secondFrom}),
      t('チェスに変わった瞬間からかかっていたチェックは対象外です。チェックを放置したり、詰んでから逃げたりはできません。'),
    ],
  }] : []),
  {
    title: t('変えられる順番'),
    art: (
      <div className="art-order">
        {MODES.map((from, i) => (
          <span key={from}>
            <ModeIcon mode={from} />
            <svg viewBox="0 0 32 24" aria-hidden>
              <path d="M2 12h28M23 5l7 7-7 7" />
            </svg>
            <ModeIcon mode={MODES[(i + 1) % MODES.length]!} />
          </span>
        ))}
      </div>
    ),
    text: [t('次のルールは、いまのルールで決まります。'), t('一度使ったルールには戻れません。')],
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
    title: beta?.id===BETA2_ID ? t('チェス移行と王の継承') : t('チェスに変えるには'),
    art: (
      <div className="art-discs">
        <Disc color="W" kind="K" />
        <Disc color="B" kind="K" />
      </div>
    ),
    text: beta ? [
      beta.quietKing
        ? t('通常は白黒ともに{n}個以上。2番目のリバーシで同数以下か1枚返しの条件を満たすと、各色1個以上で王を継げます。',{n:beta.chessMinimum})
        : beta.evenFrom
        ? t('通常は白黒ともに{n}個以上の駒が必要です。同数以下で切り返せるときは、各色1個以上で王を継げます。',{n:beta.chessMinimum})
        : beta.counter === 1
        ? t('リバーシで切り返す1手を除き、白黒ともに{n}個以上の駒が必要です。キングが消えたり隣り合ったりしたときは盤上の別の駒が王冠を継ぎます。',{n:beta.chessMinimum})
        : beta.natural
        ? t('今のキングで始められないとき、白黒ともに{n}個以上の駒があれば、別の駒が王冠を継げます。', { n: beta.chessMinimum })
        : t('白黒ともに{n}個以上の駒が必要です。キングが消えたり隣り合ったりしたときは、盤上の別の駒が王冠を継ぎます。', { n: beta.chessMinimum }),
      ...(beta.id === BETA2_ID ? [
        t('自分のキングが攻撃されていても、別の駒が王を継げます。今のキングを優先し、自陣の奥の段から中央寄りの駒を順に調べます。相手にチェックをかけたまま始めてもかまいません。'),
      ] : []),
      t('王冠を譲った駒はポーンになります。位置と色はそのままです。変更前に両方のキングの位置を確認できます。'),
      ...(beta.quietKing ? [
        t('囲碁→リバーシ→チェスのときだけ、自分の王を次の候補に替えられます。その組で王手になる場合は通常の王だけです。相手の王の位置も変わる場合があります。'),
      ] : []),
      beta.bothSafe ? t('両方のキングが安全で、勝負が続く配置だけを使います。') : t('変える人のキングが安全で、勝負が続く配置だけを使います。'),
    ] : [
      t('盤の上に、白と黒のキングが1個ずつ必要です。'),
      t('すぐに自分のキングを取られる形や、その場で終わる形では変えられません。'),
    ],
  },
  {
    title: t('リバーシに変えるには'),
    art: (
      <div className="art-kinds art-reversi" style={{ aspectRatio: `3 / ${entry}`, backgroundImage: `url("${BOARD_ART.reversi}")` }}>
        {Array.from({ length: entry }, (_, i) => (
          <Fragment key={i}>
            <i />
            <Disc color="W" kind="P" />
            <Disc color="B" kind="P" />
          </Fragment>
        ))}
      </div>
    ),
    text: [
      t('変える瞬間に、白と黒がそれぞれ{n}か所以上に置けることが条件です。', { n: entry }),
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
      t('チェスはチェックメイト。囲碁は石と地の合計（白に{n}を足す）。リバーシは石の数です。', { n: beta ? beta.komi : KOMI }),
    ],
  },
  ];
}

const details = (beta?: Readonly<TrialSettings>) => [
  t('2番目のルールの「{n}手目」は、そのルールに変わってから、2人の手を合わせて数えます。パスも1手です。', { n: beta ? beta.secondFrom : CHANGE_BY }),
  beta ? t('まず変える人、次に相手の順に王を探します。今の王を優先し、自陣の奥から各段で e、d、f、c、g、b、h、a の順に試し、最初の合法な組に決めます。組がなければ変えられません。')
    : t('{n}手目に変えられない形なら、そのまま続けます。次の自分の手から、変えられる形になったら必ず変えます。', { n: CHANGE_BY }),
  t('囲碁に変わる瞬間、呼吸点のない石は白黒同時に取り除かれます。'),
  t('囲碁の終局では、盤の上の石をすべて生きていると数えます。'),
  t('リバーシに変わるとき、石が勝手に裏返ったり増えたりはしません。'),
  t('リバーシは、着手のあとどちらも置けなければその場で終局します。'),
  t(
    '途中から始まるチェスでは、キャスリング・ポーンの2マス前進・アンパッサンは使えません。すでに最終段にいるポーンは昇格しません。',
  ),
  t('取られた駒は二度と使えません。手元の駒は各色キング1・クイーン1・ルーク2・ビショップ2・ナイト2で、ポーンだけは無限です。'),
];

export function RulesScreen({ onClose, edition }: { onClose: () => void; edition?: Edition }) {
  const beta = trialSettings(edition);
  return (
    <div className="page rules">
      <PageHead title={beta ? t('試験版の遊び方') : t('遊び方')} onBack={onClose} />
      {edition===BETA2_ID && <p className="rule-line">{t('確定ルール v1.4')} · β2</p>}
      <HeroBoard />

      <ol className="cards">
        {cards(beta).map((c, i) => (
          <li key={c.title} className="panel card">
            <h2>
              <span className="diamond">
                <b>{i + 1}</b>
              </span>
              <span>{c.title.split(/(?=ルールチェンジ)/).map(part =>
                <span className="rule-title-part" key={part}>{part}</span>)}</span>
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
          {details(beta).map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
