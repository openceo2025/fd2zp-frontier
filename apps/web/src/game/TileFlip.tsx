import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Mode } from '@three-rules/engine';
import { boardImage } from '../art';

const TILE_MS = 560;
const STEP_MS = 82;
/** 盤全体が裏返り終わるまでの長さ（最も遠い角まで） */
export const FLIP_MS = TILE_MS + Math.hypot(7, 7) * STEP_MS;

/** 起点から (dx, dy) だけ離れたマスが裏返り始める時刻 */
export const flipDelay = (dx: number, dy: number) => Math.hypot(dx, dy) * STEP_MS;

/** 裏返りの途中の盤を描く。time は始まってからのミリ秒 */
function draw(ctx: CanvasRenderingContext2D, a: HTMLImageElement, b: HTMLImageElement, x: number, y: number, time: number) {
  const size = ctx.canvas.width;
  const t = size / 8;
  const u = a.width / 8;
  ctx.fillStyle = '#0a1020';
  ctx.fillRect(0, 0, size, size);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = Math.min(1, Math.max(0, (time - flipDelay(c - x, r - y)) / TILE_MS));
      const e = p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const turn = Math.sin(e * Math.PI); // 0=平ら 1=真横
      const w = t * Math.max(0.02, Math.abs(Math.cos(e * Math.PI))) * (1 + 0.06 * turn);
      const h = t * (1 + 0.06 * turn);
      const left = (c + 0.5) * t - w / 2;
      const top = (r + 0.5) * t - h / 2 - turn * t * 0.1;
      ctx.drawImage(e < 0.5 ? a : b, c * u, r * u, u, u, left, top, w, h);
      if (turn > 0.01) {
        ctx.fillStyle = e < 0.5 ? `rgba(4,8,18,${0.6 * turn})` : `rgba(255,232,180,${0.42 * turn})`;
        ctx.fillRect(left, top, w, h);
        ctx.strokeStyle = `rgba(240,206,138,${turn})`;
        ctx.lineWidth = 3;
        ctx.strokeRect(left, top, w, h);
      }
    }
  }
}

interface Props {
  from: Mode;
  to: Mode;
  x: number;
  y: number;
  onDone: () => void;
}

/** 盤のマスを1枚ずつ裏返して、次のルールの盤に変える */
export function TileFlip({ from, to, x, y, onDone }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  // 次の盤が一瞬見えてしまわないよう、最初のコマは画面に出る前に描く
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    const a = boardImage(from);
    const b = boardImage(to);
    if (!ctx || !a.complete || !b.complete || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    let frame = 0;
    const step = () => {
      const time = performance.now() - start;
      if (time >= FLIP_MS) return ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      draw(ctx, a, b, x, y, time);
      frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [from, to, x, y]);

  useEffect(() => {
    const timer = setTimeout(() => done.current(), FLIP_MS + 900);
    return () => clearTimeout(timer);
  }, []);

  return <canvas ref={ref} width={1024} height={1024} className="tile-flip" aria-hidden />;
}
