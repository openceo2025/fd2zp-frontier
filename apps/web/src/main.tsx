import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './hot';
import { unlockSound } from './sound';
import './styles.css';

// アーティファクトでは外側のHTMLを書けないので、ここで指定する（改行位置と字形に効く）
document.documentElement.lang = 'ja';
window.addEventListener('click', unlockSound, true);

const root = document.getElementById('root')!;
/** 想定外のエラーで画面が真っ白のままにならないようにする。対局は、開き直せば続きから指せる */
function onUncaughtError(e: unknown) {
  console.error(e);
  root.innerHTML = `<div class="page lobby"><section class="panel"><h1>うまく表示できませんでした</h1>
    <button class="btn gold" onclick="location.reload()">読み込み直す</button></section></div>`;
}
boot((session) =>
  createRoot(root, { onUncaughtError }).render(
    <StrictMode>
      <App resume={session} />
    </StrictMode>,
  ),
);
