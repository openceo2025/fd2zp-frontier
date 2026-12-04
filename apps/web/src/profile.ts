import { useCallback, useEffect, useRef, useState } from 'react';
import type { Account, Profile } from '@three-rules/protocol';
import { STARTER_AVATARS } from '@three-rules/protocol';

/** me は自分、guest は1台で2人対戦するときの後手 */
export type Seat = 'me' | 'guest';
export type Profiles = Record<Seat, Account>;

const KEY = 'three-rules.profiles';
const START = { rank: '10級', rating: 1500, avatars: [...STARTER_AVATARS] };
export const DEFAULT_PROFILES: Profiles = {
  me: { name: 'プレイヤー1', face: 'kaelhar', ...START },
  guest: { name: 'プレイヤー2', face: 'auralis', ...START },
};

/** 対戦相手になるCPU。自分と違う顔にする */
export const cpuProfile = (me: Profile): Profile => ({
  name: 'コンピューター',
  face: me.face === 'astra' ? 'noir' : 'astra',
  rank: 'CPU',
  rating: 0,
});

function load(): Profiles {
  let saved: Partial<Profiles> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Profiles>;
  } catch {
    // 読めなければ初期値を使う
  }
  return { me: { ...DEFAULT_PROFILES.me, ...saved.me }, guest: { ...DEFAULT_PROFILES.guest, ...saved.guest } };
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
