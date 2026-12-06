import { useEffect, useRef, useState } from 'react';
import { getLang, t } from '../i18n';

interface Gis {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    };
  };
}

let script: Promise<Gis> | null = null;
/** Google のログインの部品を、使うときに初めて読む */
function loadGis(): Promise<Gis> {
  script ??= new Promise<Gis>((ok, ng) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => ok((window as unknown as { google: Gis }).google);
    s.onerror = () => {
      script = null;
      ng(new Error('gsi'));
    };
    document.head.append(s);
  });
  return script;
}

/** 「Googleでログイン」のボタン。Google が描く */
export function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (credential: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  callback.current = onCredential;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadGis()
      .then((google) => {
        if (!live || !box.current) return;
        google.accounts.id.initialize({ client_id: clientId, callback: (r) => callback.current(r.credential), ux_mode: 'popup' });
        google.accounts.id.renderButton(box.current, {
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          locale: getLang(),
          width: 260,
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [clientId]);
  return failed ? (
    <p className="hint">{t('Googleのログインを読み込めませんでした。通信を確かめて、開き直してください。')}</p>
  ) : (
    <div ref={box} className="google-btn" />
  );
}
