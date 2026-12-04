import { useState } from 'react';
import { ownedAvatars } from './avatars';

export interface Profile {
  name: string;
  face: string;
  /** 段級位とレーティング。オンライン対戦の公開までは全員この初期値 */
  rank: string;
  rating: number;
}
export type Seat = 'me' | 'guest';

const KEY = 'three-rules.profiles';
const START = { rank: '10級', rating: 1500 };
export const DEFAULT_PROFILES: Record<Seat, Profile> = {
  me: { name: 'プレイヤー1', face: 'kaelhar', ...START },
  guest: { name: 'プレイヤー2', face: 'auralis', ...START },
};
export const ONLINE_OPPONENT: Profile = { name: '対戦相手', face: 'astra', ...START };
export const NAME_MAX = 10;

function load(): Record<Seat, Profile> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<Seat, Partial<Profile>>>;
    const pick = (seat: Seat): Profile => {
      const base = DEFAULT_PROFILES[seat];
      const { name, face } = { ...base, ...saved[seat] };
      return { ...base, name: String(name).slice(0, NAME_MAX), face: ownedAvatars().includes(face) ? face : base.face };
    };
    return { me: pick('me'), guest: pick('guest') };
  } catch {
    return DEFAULT_PROFILES;
  }
}

export function useProfiles() {
  const [profiles, setProfiles] = useState(load);
  const update = (seat: Seat, p: Profile) => {
    const next = { ...profiles, [seat]: p };
    setProfiles(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // 保存できなくても、開いている間は有効
    }
  };
  return [profiles, update] as const;
}
