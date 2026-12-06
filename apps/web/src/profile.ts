import { useCallback, useEffect, useRef, useState } from 'react';
import type { Account, Profile } from '@three-rules/protocol';
import { STARTER_AVATARS } from '@three-rules/protocol';
import { t } from './i18n';

/** me は自分、guest は1台で2人対戦するときの、画面の奥に座る人 */
export type Seat = 'me' | 'guest';
export type Profiles = Record<Seat, Account>;

const KEY = 'three-rules.profiles';
const START = {
  kind: 'guest' as const,
  rating: null,
  games: 0,
  named: false,
  admin: false,
  peak: null,
  avatars: [...STARTER_AVATARS],
};
export const DEFAULT_PROFILES: Profiles = {
  me: { name: t('プレイヤー1'), face: 'kaelhar', ...START },
  guest: { name: t('プレイヤー2'), face: 'auralis', ...START },
};

/** 対戦相手になるCPU。自分と違う顔にする */
export const cpuProfile = (me: Profile): Profile => ({
  name: t('コンピューター'),
  face: me.face === 'astra' ? 'noir' : 'astra',
  kind: 'cpu',
  rating: null,
  games: 0,
});

function load(): Profiles {
  let saved: Partial<Profiles> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Profiles>;
  } catch {
    // 読めなければ初期値を使う
  }
  // 前の版の形（段級位があり、kind がない）は、名前とアバターだけ使う。自分の分は、サーバーにつながると置き換わる
  const pick = (seat: Seat): Account => {
    const s = saved[seat];
    return { ...DEFAULT_PROFILES[seat], ...(s?.kind ? s : s && { name: s.name, face: s.face }) };
  };
  return { me: pick('me'), guest: pick('guest') };
}

/** 名前とアバター。段級位とレーティングは、サーバーから受け取ったものの控え */
export function useProfiles() {
  const [profiles, setProfiles] = useState(load);
  const loaded = useRef(profiles);
  useEffect(() => {
    if (profiles === loaded.current) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(profiles));
    } catch {
      // 保存できなくても、開いている間は有効
    }
  }, [profiles]);
  const update = useCallback((seat: Seat, p: Account) => setProfiles((old) => ({ ...old, [seat]: p })), []);
  return [profiles, update] as const;
}
