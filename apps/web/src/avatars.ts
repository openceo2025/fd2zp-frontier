// アバターの一覧。将来は商用コラボのアバターもここに加わり、設定画面では持っているものだけを選べる。
// 記録に残った id のアバターが後から無くなっても表示が壊れないよう、画像は必ず avatarSrc で引く。
import astra from './art/face-astra.webp';
import auralis from './art/face-auralis.webp';
import kaelhar from './art/face-kaelhar.webp';
import kai from './art/face-kai.webp';
import luna from './art/face-luna.webp';
import noir from './art/face-noir.webp';

const AVATARS: Record<string, string> = { kaelhar, auralis, astra, noir, luna, kai };

export const avatarSrc = (id: string): string => AVATARS[id] ?? kaelhar;

/** 持っているアバターの id。所有の仕組みができるまでは全員がすべて持っている */
export const ownedAvatars = (): string[] => Object.keys(AVATARS);
