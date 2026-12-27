// Web版の対人用AI。使う人だけ重みとWasmを取得し、棋譜はこの端末内にとどめる。
import type { TrialSettings } from '@three-rules/engine';
import modelUrl from './portable/b40.bin?url';
import engineUrl from './portable/player.wasm?url';
import largeModel from './portable/a50.bin?url';
import largeEngine from './portable/a50.wasm?url';
import replyLarge from './portable/reply-a50.wasm?url';
import replySmall from './portable/reply-b40.wasm?url';

import twinLarge from './portable/twin-a50.wasm?url';
import twinSmall from './portable/twin-b40.wasm?url';

import longLarge from './portable/long-a50.wasm?url';
import longSmall from './portable/long-b40.wasm?url';
import checkLarge from './portable/check-a50.wasm?url';
import checkSmall from './portable/check-b40.wasm?url';

export type PortableRules = boolean | 'twin' | 'long' | 'check';
export const WEB_OPPONENT = 'B40';
export const WEB_LARGE = 'A50';
export type LocalModel = typeof WEB_OPPONENT | typeof WEB_LARGE;
export function isLocalModel(id: string): id is LocalModel {
  return id === WEB_OPPONENT || id === WEB_LARGE;
}

type Answer = { move: number; to: number | null };
let selected: LocalModel | undefined;
let replies: PortableRules = false;
let current: Worker | undefined;
let loading: Promise<Worker> | undefined;
let controller: AbortController | undefined;
let serial = 0;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

function release() {
  controller?.abort();
  controller = undefined;
  selected = undefined;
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

async function asset(url: string, checksum: string, signal: AbortSignal) {
  const response = await fetch(url,{ credentials:'omit',mode:'same-origin',signal });
  if (!response.ok) throw Error('Missing asset');
  const bytes = await response.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const hex = Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
    if (hex !== checksum) throw Error('Wrong model version');
  }
  return bytes;
}
async function create(id: LocalModel, slot: AbortController, expanded: PortableRules) {
  const { signal } = slot;
  const timer = setTimeout(() => slot.abort(),45000);
  const [binary,model] = await Promise.all(id === WEB_LARGE ? [
    expanded === 'check'
      ? asset(checkLarge,'2f746a91be778ed10c9442edadce80c3d1b4dd4f4f84bf922ad9a903b78b4a51',signal)
      : expanded === 'long'
      ? asset(longLarge,'1a48c3ae2c7fc271ee8642511af2b7d8382a1ce051e50594e38a1fad766c8c79',signal)
      : expanded === 'twin'
      ? asset(twinLarge,'d0c09611c68caaa3da19a11e0938918ea9658965f29e7a8c46a82e420ffd50aa',signal)
      : expanded
      ? asset(replyLarge,'82f0793c959e194c25442b703ae035f198378a45b2a692fd9314b6ac075bdc7b',signal)
      : asset(largeEngine,'b7ea1e05787721087219a1f7bdc3e6a5bcfeb27e11af22d03e8fb663a1d3c86d',signal),
    asset(largeModel,'8b7ccf819e530eb040ff1773fd7dd0d2f0186d7bb8f582c864520815775bf6ae',signal),
  ] : [
    expanded === 'check'
      ? asset(checkSmall,'ff295b3826717aea8d301d796072273f434e4f2637230d79eef79c9a1b312457',signal)
      : expanded === 'long'
      ? asset(longSmall,'4c756a3807bf306aa096d13f0264fec2cf8863d31a90cc067d33b8f224b49e3b',signal)
      : expanded === 'twin'
      ? asset(twinSmall,'723babb0938085cd1ad9605943ee2362135fd464c871aa2cd005be02d71658b2',signal)
      : expanded
      ? asset(replySmall,'49859a94c05966e6fb062a2b8570139431f17e5e70cb8f3912fe76f2708788d0',signal)
      : asset(engineUrl,'18894711f769e8a6337d01e96b91ab85c300f69b21f5952250d1ffe92fc92fc4',signal),
    asset(modelUrl,'0b1f4fd9ea4c106a8d10a4da3b199d6c9a711be207cc7ab2878eed45cf86e972',signal),
  ]).finally(() => clearTimeout(timer));
  if (signal.aborted) throw Error('Cancelled');
  const worker = new Worker(new URL('./portable-worker.ts',import.meta.url),{ type:'module' });
  current = worker;
  const {ready} = await message<{ready:true}>(worker,{binary,model},[binary,model],signal);
  if (!ready) throw Error('Cannot start');
  return worker;
}

export async function ready(id: LocalModel, signal: AbortSignal, expanded: PortableRules = false) {
  if (signal.aborted) throw Error('Cancelled');
  // 同時に残す重みは1組。前の読み込みの失敗で、後から選んだAIを終了させない。
  if (selected !== id || replies !== expanded || !loading) {
    release();
    const slot = controller = new AbortController();
    selected = id;
    replies = expanded;
    loading = create(id, slot, expanded).catch((error) => {
      if (slot === controller) release();
      throw error;
    });
  }
  resetTimer();
  const worker = await loading;
  if (signal.aborted || worker !== current) throw Error('Cancelled');
  return worker;
}

// 研究用AIは400手で探索を終える。400手目を指す前から同じ重みで長い棋譜を扱う。
export function portableRules(rule: Readonly<TrialSettings>, plies: number): PortableRules {
  if (rule.checkReply) return 'check'; // 初手から長い棋譜にも対応した専用版
  if (plies >= 399) return 'long';
  return rule.quietKing ? 'twin' : !!rule.evenFrom;
}

export async function compute(id: LocalModel, rule: Readonly<TrialSettings>, start: number, turns: [number,number|null][], sims: number, signal: AbortSignal) {
  const worker = await ready(id,signal,portableRules(rule,turns.length));
  if (worker !== current) throw Error('Cancelled');
  return message<Answer>(worker,{game:{ rule, start, turns, sims }},[],signal);
}
