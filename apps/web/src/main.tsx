import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './hot';
import './styles.css';

// アーティファクトでは外側のHTMLを書けないので、ここで指定する（改行位置と字形に効く）
document.documentElement.lang = 'ja';

boot((session) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App resume={session} />
    </StrictMode>,
  ),
);
