import { readFileSync, readdirSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** 画面に出る文字。ソースから集め、名前によく使う英数字とかなを足す */
function screenText(): string {
  const dirs = ['src/', '../server/src/', '../../packages/engine/src/', '../../packages/protocol/src/'].map(
    (d) => new URL(d, import.meta.url),
  );
  const source = dirs.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => readFileSync(new URL(f.replaceAll('\\', '/'), dir), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')),
  );
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i));
  const text = [...source.join(''), ...range(0x20, 0x7e), ...range(0x3041, 0x3093), ...range(0x30a1, 0x30f6)];
  return [...new Set(text)]
    .filter((c) => c >= ' ')
    .sort()
    .join('');
}

// base: './' — 後でElectron（Steam）やCapacitor（Android）からローカルファイルとして読み込めるよう相対パスで出力する
export default defineConfig({
  plugins: [
    react(),
    { name: 'screen-text', transformIndexHtml: (html) => html.replace('SCREEN_TEXT', encodeURIComponent(screenText())) },
  ],
  base: './',
  // 1枚のHTMLにまとめるときは、絵もすべて埋め込む
  server: {
    port: 5180,
    strictPort: true,
    host: true,
    // 対局サーバー（npm run dev:server）へつなぐ
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:8790', ws: true },
      '/key': 'http://127.0.0.1:8790',
      '/api': 'http://127.0.0.1:8790',
    },
  },
});
