import { useEffect, useRef, useState } from 'react';
import { warm, type Challenge } from '../game/lab';

import type { PortableRules } from '../game/portable';

/** 読み込み中に研究を閉じることも、別の練習に移ることもできる。 */
export function useDuel(challenge: Challenge, expanded: PortableRules = false) {
  const [seq,setSeq] = useState(0);
  const [status,setStatus] = useState<'ready'|'waiting'|'error'>('ready');
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  async function begin() {
    job.current?.abort();
    const ctrl=new AbortController();
    job.current=ctrl;
    setStatus('waiting');
    try {
      await warm(challenge,ctrl.signal,expanded);
      if (ctrl.signal.aborted) return;
      setStatus('ready');
      setSeq(1);
    } catch {
      if (!ctrl.signal.aborted) setStatus('error');
    }
  }
  return {seq,setSeq,status,begin};
}
