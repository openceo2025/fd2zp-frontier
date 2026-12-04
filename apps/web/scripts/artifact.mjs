// 画面を1枚のHTMLにまとめる（Claudeのアーティファクト公開用）。外部通信ができないのでオンライン対戦は外す。
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
execSync('npx vite build --outDir dist-artifact/build --emptyOutDir', {
  stdio: 'inherit',
  env: { ...process.env, VITE_ONLINE: 'off' },
});
const dir = 'dist-artifact/build/assets/';
const read = (ext) => readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => readFileSync(dir + f, 'utf8')).join('\n');
mkdirSync('dist-artifact', { recursive: true });
writeFileSync(
  'dist-artifact/three-rules.html',
  `<title>FD2ZPフロンティア</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;700&display=swap" />
<style>${read('.css')}
/* 余白は画面側で取っている */
:root{padding-top:0;padding-bottom:0}</style>
<div id="root"></div>
<script type="module">${read('.js').replace(/<\/script/gi, '<\/script')}</script>
`,
);
