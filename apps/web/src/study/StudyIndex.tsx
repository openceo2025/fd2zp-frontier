import { useLayoutEffect, useRef } from 'react';
import { nextMode, type Color, type GameState } from '@three-rules/engine';
import { PageHead } from '../components/PageHead';
import { Board } from '../game/Board';
import { t } from '../i18n';
import { MODE_LABEL } from '../labels';
import type { StudyExercise } from './StudyScreen';

export type StudyTarget = StudyExercise | 'mate';
interface Props {
  position: GameState;
  actor: Color;
  version: string;
  current: number;
  last: StudyTarget | undefined;
  open: (target: StudyTarget) => void;
  onBack: () => void;
}

const empty = new Set<number>();

export function StudyIndex({ position, actor, version, current, last, open, onBack }: Props) {
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!last) return;
    selected.current?.focus({ preventScroll: true });
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [last]);
  function link(target: Exclude<StudyTarget,'branches'>, label: string, note: string) {
    const name = target==='deadline' ? 'due' : target;
    return <button type="button" className={'study-' + name + '-link'}
      onClick={() => open(target)} ref={last===target ? selected : undefined}>
      <strong>{label}</strong><small>{note}</small>
    </button>;
  }
  return <div className="page study-index">
    <PageHead title={t('切り札の研究')} onBack={onBack} />
    <div className="study-feature">
      <div className="study-preview" inert aria-hidden>
        <Board board={position.board} mode={position.mode} flip={actor==='B'}
          marks={{selected:null,targets:empty,showTargets:false,last:position.log.at(-1)!.squares,check:null}}
          onTap={()=>{}} />
      </div>
      <button type="button" className="study-branches-link" onClick={()=>open('branches')}
        ref={last==='branches' ? selected : undefined}>
        <small>{version}　{MODE_LABEL[position.mode]} → {MODE_LABEL[nextMode(position)!]}</small>
        <strong>{t('今、変える？　温存する？')}</strong>
        <span>{t('2手、3手、5手先を見比べる')}</span>
        <b>{t('第{n}問を開く',{n:current})} <i aria-hidden>›</i></b>
      </button>
    </div>
    <section>
      <h2>{t('ルールをまたぐ一手')}</h2>
      <div className="study-exercises">
        {link('queens', t('二枚のクイーン'), t('14手の決着。白で攻め、黒で防ぎ、初手からAIに挑む'))}
        {link('chooseKing', t('王を選ぶ'), t('同じ一手で詰みか、詰め返すか'))}
        {link('turning', t('50手目の一撃'), t('5手詰めのあと、最後の駒をたどる'))}
        {link('kindPair', t('駒の違いを読む'), t('同じ色で駒を替える3問。実戦から4問'))}
        {link('hold', t('65手目のジョーカー'), t('黒の切り札で4手勝負'))}
        {link('fortress', t('王の封鎖を破る'), t('切り返しと温存　25通り'))}
        {link('capture', t('チェス → 囲碁'), t('石を取る　24問'))}
        {link('shore', t('囲碁 → リバーシ'), t('空きを残して勝つ　17問'))}
        {link('mate', t('リバーシ → チェス'), t('王を継ぐ3手詰め'))}
        {link('deadline', t('35手目の罠'), t('v1.3の期限を試す'))}
      </div>
    </section>
    <section className="study-against">
      <h2>{t('AIに挑む')}</h2>
      <div className="study-exercises">
        {link('trialRoom', t('試案で一局'), t('6か所、王手応答、王の二択、応答15・23。初手から、または実戦の途中から'))}
        {link('course', t('同じ序盤でAIに挑む'), t('32局の7手目から。終局後に5手読みと比べる'))}
        {link('even', t('切り返しを指し比べる'), t('同じ盤からβ1と試案E3で指す'))}
        {link('d7', t('A50が逃した受け'), t('同じ一局を、詰みから2手さかのぼる'))}
        {link('one', t('一手でAIに挑む'), t('両方を終局まで比較'))}
        {link('eleven', t('A50に挑む3手'), t('白と黒で読み合う'))}
        {link('versus', t('AIと二択勝負'), t('宣言だけ選ぶ　20問'))}
        {link('find', t('AIと5手勝負'), t('初手から探す　20問'))}
        {link('duel', t('黒でAIに挑む'), t('詰みのある実戦から'))}
        {link('initial', t('初手からA50に挑む'), t('初期配置から対戦'))}
      </div>
    </section>
    <section>
      <h2>{t('攻めと受けを読み切る')}</h2>
      <div className="study-exercises">
        {link('spot', t('切り札で3手勝ち'), t('同じ21手から分かれた2局'))}
        {link('discs', t('一手のすき'), t('リバーシ終盤を読み切る　16問'))}
        {link('puzzles', t('実戦の3手詰め'), t('全ての受けを詰ます　100問'))}
        {link('five', t('実戦の5手詰め'), t('さらに2手先へ　35問'))}
        {link('guard', t('一手前を白で守る'), t('詰みを防ぐ　12局'))}
        {link('tempo', t('切るか、待つか'), t('宣言の時機を読む　18問'))}
        {link('double', t('切り札の二択'), t('その後も指す　15問'))}
        {link('both', t('両にらみの5手'), t('3枚・3手の研究案　8問'))}
      </div>
    </section>
  </div>;
}
