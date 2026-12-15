import { useState } from 'react';
import { t } from '../i18n';
import { tasks, notation } from './fork';
import data from '../../../../ai/reports/frontier-next/fork-models.json';
const levels=['8','64','256'] as const;
type Level=typeof levels[number];

export function ForkAI({i,branch}:{i:number;branch?:number}) {
  const [level,set]=useState<Level>('256');
  const q=tasks[i]!;
  return <section className="both-ai">
    <div className="both-select">
      <label htmlFor="both-depth">{t('同じ盤でのAIの手')}</label>
      <select id="both-depth" value={level} onChange={e=>set(e.target.value as Level)}>
        {levels.map(n=><option key={n} value={n}>{t('探索 {n}回',{n:Number(n)})}</option>)}
      </select>
    </div>
    {(['a50','b40'] as const).map(key=>{
      const a=data.models[key].answers[level][i]!;
      const r=branch===undefined?undefined:a.responses[branch]!;
      const mark=r?r.won:a.hit;
      const move=r?r.answer[0]!:a.first[0]!;
      return <div className="both-model" key={key}>
        <b>{key.toUpperCase()}</b>
        <span>{notation(move)} {r?(r.answer[1]===0?t('切る'):t('待つ')):''}</span>
        <span className={mark?'tempo-good':''}>{mark?t('勝ち筋あり'):t('5手では届かず')}</span>
      </div>;
    })}
    <p>{branch===undefined?t('初手を比較。正しい初手で続けると、相手の全応手を試せます。'):
      t('正解の初手と同じ応手を与えた3手目の比較です。')}</p>
    <p>{t('全{n}応手を調べました。5手を超えた勝敗は分かりません。',{n:q.replies.length})}</p>
  </section>;
}
