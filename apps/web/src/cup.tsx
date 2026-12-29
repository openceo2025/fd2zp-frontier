import { createRoot } from 'react-dom/client';
import { bookUrl, printUrl } from './legal';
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
      <p>{t('チェス、囲碁、リバーシ。どこから来た人にも、自分だけの一手を見つけてほしい。最初の世界大会を、ここから準備します。')}</p>
      <div className="cup-actions">
        <a className="btn gold" href="./?puzzle=escape">{t('大会の一問に挑戦')}</a>
        <a className="btn" href="./?battle=1">{t('対戦へ進む')}</a>
      </div>
      <small>{t('登録不要・無料')}　/　<a href={bookUrl()}>{t('ルール v{version}', { version: RULES_VERSION })}</a></small>
    </section>
    <section className="cup-plan">
      <h2>{t('世界大会までの道のり')}</h2>
      <ol>
        <li><b>01</b><div><h3>{t('まずは一局')}</h3><p>{t('一問を友だちに送って、選んだ手を比べてみてください。同じ盤面から、違う読みが生まれます。')}</p></div></li>
        <li><b>02</b><div><h3>{t('小さな大会で試す')}</h3><p>{t('オンラインの練習大会を目指し、持ち時間や対戦の進め方を検討します。')}</p></div></li>
        <li><b>03</b><div><h3>{t('初代王者を決める')}</h3><p>{t('2027年12月を目標に、少人数でもオンラインで完結できる世界大会を計画しています。')}</p></div></li>
      </ol>
      <aside className="cup-kit">
        <h3>{t('紙の盤で遊ぶ')}</h3>
        <p>{t('盤、折り合わせて裏返せる駒、手数表、遊び方が一組に。片面印刷して、二人で遊べます。')}</p>
        <a href={printUrl()} download>{t('印刷用セット（PDF・A4全4枚）')}</a>
      </aside>
      <p className="cup-note">{t('開催日、参加条件、形式、協賛、賞金は未定です。参加・協賛の申し込みや支援金の受け付けはまだ行っていません。今後のお知らせはこのページに掲載します。')}</p>
    </section>
    <footer>
      <ShareLink path="./cup.html" title={t('第1回 フロンティア世界大会')} label={t('大会の予告を共有')} />
      <a href="./">{t('フロンティアのホームへ')}</a>
    </footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Championship />);
