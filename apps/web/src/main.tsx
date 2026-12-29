import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadSession } from './hot';
import { applyLang, t } from './i18n';
import { reportErrors } from './report';
import { unlockSound } from './sound';
import './styles.css';
import './release.css';

applyLang();
reportErrors();
window.addEventListener('click', unlockSound, true);

// プレイヤー名などに出てくるほかの字は、ほぼ同じ形のB1から、要る分だけ読む。
// 画面の書体が届いたあと、いちばん後ろに足す。そうしないと、画面の字までB1で読み直してしまう
addEventListener('load', async () => {
  await Promise.allSettled([500, 700].map((weight) => document.fonts.load(`${weight} 1em "Shippori Mincho"`)));
  const href = 'https://fonts.googleapis.com/css2?family=Shippori+Mincho+B1:wght@500;700&display=swap';
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
});

const root = document.getElementById('root')!;
/** 想定外のエラーで画面が真っ白のままにならないようにする。対局は、開き直せば続きから指せる */
function onUncaughtError(e: unknown) {
  console.error(e);
  root.innerHTML = `<div class="page lobby"><section class="panel"><h1></h1><button class="btn gold"></button></section></div>`;
  root.querySelector('h1')!.textContent = t('うまく表示できませんでした');
  const button = root.querySelector('button')!;
  button.textContent = t('読み込み直す');
  button.addEventListener('click', () => location.reload());
}
createRoot(root, { onUncaughtError }).render(
  <StrictMode>
    <App resume={loadSession()} />
  </StrictMode>,
);
