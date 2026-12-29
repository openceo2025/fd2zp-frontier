// ローカルのViteにだけ差し込む対局用AI。アカウント・感想などは渡さない。
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const ai = fileURLToPath(new URL('../ai/', import.meta.url));
const py = resolve(ai, '.venv/Scripts/python.exe');
// 本番ビルドにはモデルも対局用の窓口も入らない。
const weights = 'succession-a/s024.pt';
const label = 'A24';

export function betaCpu(versions) {
  if (!existsSync(py) || !existsSync(resolve(ai,'models/lab',weights))) return undefined;
  let worker;
  let pending;
  function stop(child=worker) {
    if (child && child === worker) {
      worker = undefined;
      const p = pending;
      pending = undefined;
      p?.finish();
      child.stdin.end();
      if (child.exitCode == null) child.kill();
    }
  }
  function boot() {
    if (worker) return worker;
    const child = worker = spawn(py, ['-B','-u','-m','frontier.challenger',JSON.stringify(versions),weights], {
      windowsHide: true, cwd: ai, env: { ...process.env, CUDA_VISIBLE_DEVICES: '', PYTHONIOENCODING: 'utf-8',
        FRONTIER_REPLY: '1', FRONTIER_TWIN: '0', FRONTIER_ONE: '0' },
      stdio: ['pipe','pipe','inherit'],
    });
    for (const event of ['error', 'exit']) child.on(event, () => stop(child));
    child.stdin.on('error', () => stop(child));
    const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
    reader.on('line', (line) => {
      if (worker !== child || !pending) return;
      try {
        const reply = JSON.parse(line);
        const p = pending;
        pending = undefined;
        p.finish(reply);
      } catch { stop(child); }
    });
    return child;
  }
  return {
    name: 'frontier-local-opponent',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'frontier-lab', content: label }, injectTo: 'head' }],
    configureServer(server) {
      server.httpServer?.once('close', () => stop());
      server.middlewares.use('/practice/move', async (req,res) => {
        const host='127.0.0.1:'+req.socket.localPort;
        if (req.headers.host !== host || req.headers.origin !== 'http://'+host ||
            req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
          res.writeHead(403).end(); return;
        }
        res.setHeader('Cache-Control','no-store');
        try {
          let body='';
          req.setEncoding('utf8');
          for await (const part of req) {
            body+=part;
            if (body.length > 12000) { res.writeHead(413).end(); return; }
          }
          const { id, turns, edition, sims, start, hello } = JSON.parse(body);
          if (id !== label || (hello !== true && (typeof edition !== 'string' || !Object.hasOwn(versions, edition) || ![8,64,256].includes(sims) ||
              ![0,1,2].includes(start) || !Array.isArray(turns) || turns.length >= 399 ||
              turns.some((x) => !Array.isArray(x) || x.length !== 2 || !Number.isInteger(x[0]) ||
                ![null,0,1,2].includes(x[1]))))) { res.writeHead(400).end(); return; }
          if (pending) { res.writeHead(429).end(); return; }
          const child = boot();
          const data = hello === true ? { hello } : { turns, edition, sims, start };
          const timer = setTimeout(() => stop(child), 45_000);
          pending = { finish(value) {
            clearTimeout(timer);
            if (!value || value.error) res.writeHead(503).end();
            else res.writeHead(200,{ 'Content-Type':'application/json' }).end(JSON.stringify(value));
          } };
          child.stdin.write(JSON.stringify(data)+'\n');
        } catch { res.writeHead(400).end(); }
      });
    },
  };
}
