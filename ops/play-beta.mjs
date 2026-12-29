// Node 24。公開版のDBや認証情報に触れず、PC内のブラウザで試せるサーバーを2つ起動する。
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createServer, preview as builtPreview } from 'vite';
import { betaCpu } from './beta-cpu.mjs';

const root = fileURLToPath(new URL('../apps/web/', import.meta.url));
const host = '127.0.0.1';
export async function preview(port = 5185, options = {}, distribution) {
  const hook = registerHooks({
    resolve(id, context, next) {
      if (/^\.\.?\/[^.]+$/.test(id) && context.parentURL?.endsWith('.ts')) id += '.ts';
      return next(id, context);
    },
  });
  const { createGameServer } = await import('../apps/server/src/server.ts');
  const { TRIALS } = await import('../packages/engine/src/edition.ts');
  hook.deregister();
  const server = createGameServer({ ...options, db: ':memory:' });
  await new Promise((ok, fail) => server.http.once('error', fail).listen(0, host, ok));
  const addr = host + ':' + server.http.address().port;
  let web;
  try {
    const serverOptions = { host, port, strictPort: true, open: false, proxy: {
        '/ws': { target: 'ws://' + addr, ws: true },
        '/key': 'http://' + addr, '/api': 'http://' + addr,
      } };
    const common = { root, logLevel: 'error', clearScreen: false };
    if (distribution) {
      web = await builtPreview({ ...common, build:{outDir:resolve(distribution)}, preview:serverOptions });
    } else {
      web = await createServer({ ...common, plugins:[betaCpu(TRIALS)],server:serverOptions });
      await web.listen();
    }
    return {
      url: 'http://' + host + ':' + web.httpServer.address().port + '/?battle=1',
      close: async () => { server.close(); await web.close(); },
    };
  } catch (e) {
    server.close();
    if (web) await web.close();
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const shouldOpen = process.argv.includes('--open');
  const port = process.argv.slice(2).find((x) => /^\d+$/.test(x));
  const app = await preview(port ? Number(port) : 5185);
  console.log('フロンティア ルール v1.0  ' + app.url);
  console.log('このPC限定。試験サーバーの対局と感想は終了時に消えます。終了は Ctrl+C。');
  if (shouldOpen && process.platform === 'win32') {
    const { spawn } = await import('node:child_process');
    spawn('explorer.exe', [app.url], { windowsHide: true, stdio: 'ignore' })
      .on('error', () => console.log('上のアドレスをブラウザで開いてください。')).unref();
  }
  let closing = false;
  for (const event of ['SIGTERM', 'SIGINT']) process.on(event, async () => {
    if (closing) return;
    closing = true;
    await app.close();
  });
}
