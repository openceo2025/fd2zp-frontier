import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' — 後でElectron（Steam）やCapacitor（Android）からローカルファイルとして読み込めるよう相対パスで出力する
export default defineConfig({
  plugins: [react()],
  base: './',
  // 1枚のHTMLにまとめるときは、絵もすべて埋め込む
  build: { assetsInlineLimit: process.env.VITE_ONLINE === 'off' ? 10_000_000 : 4096 },
  server: {
    port: 5180,
    strictPort: true,
    host: true,
    // 対局サーバー（npm run dev:server）へつなぐ
    proxy: { '/ws': { target: 'ws://127.0.0.1:8790', ws: true } },
  },
});
