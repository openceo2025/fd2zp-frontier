import { createRoot } from 'react-dom/client';
import { bookUrl } from './legal';
import { RULES_VERSION } from '@three-rules/engine';
import { CupMark } from './components/CupBanner';
import { ShareLink } from './components/ShareLink';
import { HeroBoard } from './components/HeroBoard';
import { applyLang, getLang, LANGS, setLang, t } from './i18n';
import './styles.css';
import './release.css';
import './cup.css';

applyLang();
document.title = t('第1回 フロンティア世界大会') + ' | FD2ZP Frontier';

function Championship() {
  const ja = getLang() === 'ja';
  const back = location.hash === '#battle' ? './?battle=1' : './';
  return <main className="page championship">
    <header className="cup-top">
      <a href={back}><span aria-hidden>‹</span> FD2ZP FRONTIER</a>
      <button lang={ja ? 'en' : 'ja'} onClick={() => setLang(ja ? 'en' : 'ja')}>{LANGS.find(l => l.id !== getLang())!.label}</button>
    </header>
    <div className="cup-poster">
      <CupMark />
      <p className="cup-season">FD2ZP FRONTIER · 2027</p>
      <h1><small>{t('第1回')}</small>{t('フロンティア世界大会')}</h1>
      <p className="cup-target">{t('2027年12月 開催目標')}</p>
      <HeroBoard />
    </div>
    <section className="cup-intro">
      <h2>{t('初代世界王者は、まだいない。')}</h2>
      <p>{t('チェスで王を追い詰めた。ところが次の一手で盤は囲碁に変わり、さっきまでの王は一つの石になる。')}</p>
      <p className="cup-call">{t('チェス、囲碁、リバーシ。')}<br />{t('磨き上げたその一手で、世界の頂点へ。')}</p>
      <div className="cup-actions">
        <a className="btn gold" href="./?puzzle=escape">{t('大会の一問に挑戦')}</a>
        <a className="btn" href="./?battle=1">{t('対戦へ進む')}</a>
      </div>
      <small>{t('登録不要・無料')}　/　<a href={bookUrl()}>{t('ルール v{version}', { version: RULES_VERSION })}</a></small>
    </section>
    <footer>
      <ShareLink path="./cup.html" title={t('第1回 フロンティア世界大会')} label={t('大会の予告を共有')} />
      <a href="./">{t('フロンティアのホームへ')}</a>
    </footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Championship />);
