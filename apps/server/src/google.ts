// Googleでのログイン。画面が Google から受け取った ID トークンを、Google の公開鍵で確かめる。
// 秘密の値は使わない（クライアントIDは公開してよい値）。

import { type JsonWebKeyInput, createPublicKey, verify } from 'node:crypto';

type Jwk = JsonWebKeyInput['key'] & { kid?: string };
/** Google の公開鍵と、使ってよい長さ（ミリ秒） */
export type KeySource = () => Promise<{ keys: Jwk[]; maxAge: number }>;

export const googleKeys: KeySource = async () => {
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new Error(`Google の公開鍵を読めません: ${r.status}`);
  const age = /max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '')?.[1];
  return { keys: ((await r.json()) as { keys: Jwk[] }).keys, maxAge: Number(age ?? 3600) * 1000 };
};

const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;

/** 確かめる関数を作る。正しいトークンなら Google のアカウント番号（sub）を、だめなら null を返す */
export function googleVerifier(clientId: string, source: KeySource = googleKeys, now = Date.now) {
  let keys: Jwk[] = [];
  let until = 0;
  let loading: Promise<void> | null = null;
  const load = () =>
    (loading ??= source()
      .then((r) => {
        keys = r.keys;
        until = now() + r.maxAge;
      })
      .finally(() => {
        loading = null;
      }));

  return async (token: string): Promise<string | null> => {
    try {
      const [h, p, sig] = token.split('.');
      if (!h || !p || !sig) return null;
      const header = json(h);
      if (header.alg !== 'RS256') return null;
      // 鍵は時々入れ替わるので、知らない鍵なら読み直す
      if (now() > until || !keys.some((k) => k.kid === header.kid)) await load();
      const key = keys.find((k) => k.kid === header.kid);
      if (!key) return null;
      const ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key, format: 'jwk' }), Buffer.from(sig, 'base64url'));
      if (!ok) return null;
      const claims = json(p);
      const t = now() / 1000;
      // 時計のずれを1分まで許す
      if (!ISSUERS.includes(claims.iss as string) || claims.aud !== clientId) return null;
      if (typeof claims.exp !== 'number' || claims.exp < t - 60) return null;
      return typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
    } catch {
      return null;
    }
  };
}
