import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { marked } from 'marked';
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

// 公開版と印刷版はリポジトリのルールブックから生成する。対局者の入力は扱わない。
function rulebook(html: string): string {
  return html.replace(/FRONTIER_BOOK_(JA|EN)/, (_, language: string) => {
    const file = language === 'JA' ? '../../docs/RULEBOOK.md' : '../../docs/RULEBOOK.en.md';
    const md = readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('https://play.mind-atlas.org/', './');
    // 章・節の番号は日英共通。言語が違っても同じ節へリンクできる。
    return marked.parse(md, { async: false })
      .replace(/<h([23])>(\d+(?:\.\d+)?)/g, '<h$1 id="section-$2">$2')
      .replace('<h2>', '<h2 id="web">')
      .replace('<h4>', '<h4 id="check">');
  });
}

// 独自ドメインへの移行はビルド時に切り替える。共有リンクそのものは現在のURLから作る。
const origin = new URL(process.env.FRONTIER_PUBLIC_ORIGIN ?? 'https://play.mind-atlas.org');
if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash) {
  throw new Error('Expected an HTTPS public origin');
}

// base: './' — 後でElectron（Steam）やCapacitor（Android）からローカルファイルとして読み込めるよう相対パスで出力する
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'frontier-pages',
      transformIndexHtml: (html) => rulebook(html)
        .replaceAll('FRONTIER_PUBLIC_ORIGIN', origin.origin)
        .replace('SCREEN_TEXT', () => encodeURIComponent(screenText())),
    },
  ],
  base: './',
  build: {
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        cup: fileURLToPath(new URL('./cup.html', import.meta.url)),
        rules: fileURLToPath(new URL('./rules.html', import.meta.url)),
        rulesEn: fileURLToPath(new URL('./rules-en.html', import.meta.url)),
      },
    },
  },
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
