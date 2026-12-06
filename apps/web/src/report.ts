// 画面で起きたエラーを、運営の画面で見られるようにサーバーへ送る。
// 個人を知る手がかりになるもの（名前や盤面）は送らず、エラーの文と場所だけを送る。

import { ONLINE } from './online/useServer';

/** 1回開いているあいだに送る数 */
const MAX = 10;

export function reportErrors(): void {
  if (!ONLINE || import.meta.env.DEV) return;
  let sent = 0;
  const send = (message: string, where: string) => {
    if (++sent > MAX) return;
    const body = JSON.stringify({
      message: message.slice(0, 1000),
      where: `${where} ${location.pathname} ${navigator.userAgent}`.slice(0, 300),
    });
    navigator.sendBeacon?.('api/error', body) ||
      void fetch('api/error', { method: 'POST', body, keepalive: true }).catch(() => {});
  };
  addEventListener('error', (e) => send(String(e.error?.stack ?? e.message), `${e.filename}:${e.lineno}`));
  addEventListener('unhandledrejection', (e) => send(String((e.reason as Error | undefined)?.stack ?? e.reason), 'promise'));
}
