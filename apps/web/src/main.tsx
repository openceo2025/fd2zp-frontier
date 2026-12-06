import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadSession } from './hot';
import { unlockSound } from './sound';
import './styles.css';

window.addEventListener('click', unlockSound, true);

const root = document.getElementById('root')!;
/** 想定外のエラーで画面が真っ白のままにならないようにする。対局は、開き直せば続きから指せる */
function onUncaughtError(e: unknown) {
  console.error(e);
  root.innerHTML = `<div class="page lobby"><section class="panel"><h1>うまく表示できませんでした</h1>
    <button class="btn gold" onclick="location.reload()">読み込み直す</button></section></div>`;
}
createRoot(root, { onUncaughtError }).render(
  <StrictMode>
    <App resume={loadSession()} />
  </StrictMode>,
);
