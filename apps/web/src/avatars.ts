// アバターの画像。誰がどれを持っているかはサーバーが管理する（protocol の Account.avatars）。
// 記録に残った id のアバターが後から無くなっても表示が壊れないよう、画像は必ず avatarSrc で引く。
import astra from './art/face-astra.webp';
import auralis from './art/face-auralis.webp';
import kaelhar from './art/face-kaelhar.webp';
import kai from './art/face-kai.webp';
import luna from './art/face-luna.webp';
import noir from './art/face-noir.webp';

const AVATARS: Record<string, string> = { kaelhar, auralis, astra, noir, luna, kai };

export const avatarSrc = (id: string): string => AVATARS[id] ?? kaelhar;
