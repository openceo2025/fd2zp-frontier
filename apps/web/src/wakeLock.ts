import { useEffect } from 'react';

/** 指したり待ったりしているあいだ、携帯の画面が消えないようにする */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    let lock: Promise<WakeLockSentinel | void> | undefined;
    // 画面が隠れるとブラウザが解除するので、戻るたびに取り直す
    const hold = () => {
      if (!document.hidden) lock = navigator.wakeLock?.request('screen').catch(() => {});
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      document.removeEventListener('visibilitychange', hold);
      void lock?.then((l) => l?.release());
    };
  }, [on]);
}
