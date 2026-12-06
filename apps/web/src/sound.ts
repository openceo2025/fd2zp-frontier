// 効果音。音声ファイルを使わず、その場で合成する。

import type { GameState } from '@three-rules/engine';

const KEY = 'three-rules.sound';
let enabled = (() => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
})();
let ctx: AudioContext | null = null;
let out: GainNode | null = null;

export const soundOn = () => enabled;
export function setSound(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // 保存できなくてもこの間は有効
  }
}

/** ブラウザは操作があるまで音を出せないので、タップのたびに準備する */
export function unlockSound(): void {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      out = ctx.createGain();
      out.gain.value = 0.5;
      out.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  } catch {
    ctx = null;
  }
}

function tone(freq: number, at: number, length: number, gain: number, type: OscillatorType = 'sine', to = freq) {
  if (!ctx || !out) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + length);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

function knock(at: number, pitch: number, gain: number) {
  if (!ctx || !out) return;
  const t = ctx.currentTime + at;
  const n = Math.floor(ctx.sampleRate * 0.03);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 4;
  const src = ctx.createBufferSource();
  const band = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buf;
  band.type = 'bandpass';
  band.frequency.value = 2400 * pitch;
  band.Q.value = 0.8;
  g.gain.value = gain * 1.6;
  src.connect(band).connect(g).connect(out);
  src.start(t);
  tone(420 * pitch, at, 0.09, gain, 'sine', 300 * pitch);
  tone(1150 * pitch, at, 0.04, gain * 0.4);
}

/** コイントス。弾く音、回る音、落ちる音 */
export function playToss(): void {
  if (!enabled) return;
  tone(2300, 0, 0.5, 0.12, 'triangle');
  for (let i = 0; i < 9; i++) tone(1500 + (i % 2) * 260, 0.18 + i * 0.13, 0.07, 0.035);
  knock(1.5, 1.5, 0.3);
  tone(1950, 1.5, 0.6, 0.1, 'triangle');
}

/** ルールチェンジが使えるようになった */
export function playUnlock(): void {
  if (enabled) [523.3, 784, 1046.5].forEach((f, i) => tone(f, 0.25 + i * 0.1, 0.8, 0.13, 'triangle'));
}

/** 相手が見つかって対局が始まる音 */
export function playStart(): void {
  if (enabled) [392, 587.3, 784].forEach((f, i) => tone(f, i * 0.13, 0.7, 0.16, 'triangle'));
}

/** 盤面が進んだときの音。直前の手の内容から決める */
export function playFor(state: GameState): void {
  const e = state.log.at(-1);
  if (!enabled || !ctx || !e) return;
  if (e.move.type === 'pass') tone(330, 0, 0.16, 0.12, 'sine', 262);
  else knock(0, e.mode === 'chess' ? 0.85 : 1, 0.4);
  if (e.captured.length) knock(0.11, 0.6, 0.32);
  e.flipped.slice(0, 12).forEach((_, i) => knock(0.14 + i * 0.05, 1.15 + i * 0.03, 0.16));
  if (e.change) {
    // 盤のマスが起点から順に裏返っていく音と、切り替わりを知らせる低い響き
    for (let i = 0; i < 14; i++) knock(0.12 + i * 0.085, 0.7 + i * 0.035, 0.2 - i * 0.008);
    [98, 147, 220].forEach((f, i) => tone(f, 0.55 + i * 0.02, 1.5 - i * 0.3, 0.2 - i * 0.05, 'triangle'));
  }
  if (state.result) [261.6, 329.6, 392, 523.3].forEach((f, i) => tone(f, 0.45 + i * 0.12, 0.9, 0.15, 'triangle'));
}
