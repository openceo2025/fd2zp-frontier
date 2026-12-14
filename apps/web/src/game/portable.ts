// Web版の対人用AI。使う人だけ重みとWasmを取得し、棋譜はこの端末内にとどめる。
import type { TrialSettings } from '@three-rules/engine';
import modelUrl from './portable/b40.bin?url';
import engineUrl from './portable/player.wasm?url';

export const WEB_OPPONENT = 'B40';

type Answer = { move: number; to: number | null };
let current: Worker | undefined;
let loading: Promise<Worker> | undefined;
let serial = 0;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

function release() {
  current?.terminate();
  current = undefined;
  loading = undefined;
  clearTimeout(releaseTimer);
}

function resetTimer() {
  clearTimeout(releaseTimer);
  releaseTimer = setTimeout(release, 5 * 60_000);
}

function message<T>(worker: Worker, job: object, buffers: ArrayBuffer[], signal?: AbortSignal): Promise<T> {
  const id = ++serial;
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(failed, 60_000);
    function cancel() {
      clearTimeout(timeout);
      worker.removeEventListener('message',receive);
      worker.removeEventListener('error',failed);
      signal?.removeEventListener('abort',aborted);
    }
    function failed() {
      cancel();
      if (worker === current) release();
      reject(Error('AI unavailable'));
    }
    function aborted() {
      cancel();
      reject(Error('Cancelled'));
    }
    function receive({data}: MessageEvent) {
      if (data.serial !== id) return;
      if (data.failed) return failed();
      cancel();
      resolve(data);
    }
    if (signal?.aborted) return aborted();
    worker.addEventListener('message',receive);
    worker.addEventListener('error',failed);
    signal?.addEventListener('abort',aborted,{ once:true });
    worker.postMessage({ serial:id, ...job },buffers);
  });
}

async function asset(url: string, checksum: string) {
  const response = await fetch(url,{ credentials:'omit',mode:'same-origin',signal:AbortSignal.timeout(45000) });
  if (!response.ok) throw Error('Missing asset');
  const bytes = await response.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const hex = Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
    if (hex !== checksum) throw Error('Wrong model version');
  }
  return bytes;
}
async function create() {
  const [binary,model] = await Promise.all([
    asset(engineUrl,'18894711f769e8a6337d01e96b91ab85c300f69b21f5952250d1ffe92fc92fc4'),
    asset(modelUrl,'0b1f4fd9ea4c106a8d10a4da3b199d6c9a711be207cc7ab2878eed45cf86e972'),
  ]);
  const worker = new Worker(new URL('./portable-worker.ts',import.meta.url),{ type:'module' });
  current = worker;
  const {ready} = await message<{ready:true}>(worker,{binary,model},[binary,model]);
  if (!ready) throw Error('Cannot start');
  return worker;
}

export async function ready(signal: AbortSignal) {
  if (signal.aborted) throw Error('Cancelled');
  resetTimer();
  loading ??= create().catch((e) => { release(); throw e; });
  const worker = await loading;
  if (signal.aborted) throw Error('Cancelled');
  return worker;
}

export async function compute(rule: Readonly<TrialSettings>, start: number, turns: [number,number|null][], sims: number, signal: AbortSignal) {
  const worker = await ready(signal);
  return message<Answer>(worker,{game:{ rule, start, turns, sims }},[],signal);
}
