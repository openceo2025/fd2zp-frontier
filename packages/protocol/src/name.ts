// アカウント名の決まり。画面で先に確かめ、サーバーでも同じ関数で確かめる。
// 禁止語は、人を傷つける言葉・性的な言葉・運営になりすます言葉の最初の一覧。足りないものは足していく。

export const NAME_MIN = 2;
export const NAME_MAX = 12;

/** 名前の比べ方。全角半角・大文字小文字・ひらがなカタカナの違いと、記号を無視する */
export function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s_\-・ー.]/g, '');
}

/** 文字の置き換えで禁止語をすり抜けないよう、数字や記号を近い文字に戻す */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i' };
const unleet = (s: string) => s.replace(/[0134578@$!]/g, (c) => LEET[c]!);

/** どこに含まれていてもだめな言葉 */
const BANNED = [
  // 日本語（ひらがなに直して比べる）
  'ちんこ', 'ちんぽ', 'まんこ', 'せっくす', 'ふぇら', 'れいぷ', 'ごうかん', 'ぱいぱん', 'おっぱい', 'ちくび', 'ころす', 'ころしてやる',
  'きちがい', 'がいじ', 'めくら', 'つんぼ', 'かたわ', 'ばいしゅん', 'えろ', 'うんこ', 'くそやろう',
  '死ね', '殺す', '殺し', '強姦', '売春', '淫', '糞', '基地外', '池沼', '障害者', '在日', '支那', '朝鮮人', '部落',
  // 英語
  'fuck', 'shit', 'bitch', 'cunt', 'nigg', 'fagg', 'whore', 'slut', 'porn', 'penis', 'vagina', 'dick', 'pussy', 'asshole',
  'retard', 'nazi', 'hitler', 'suicide', 'xxx',
  // 運営になりすます言葉
  '運営', '公式', '管理人', '管理者', 'admin', 'official', 'moderator', 'support', 'system', 'しすてむ', 'うんえい', 'fd2zp', 'ふろんてぃあ', 'frontier',
];
/** 名前全体がこれだとだめな言葉（短くて、ほかの言葉の一部になりやすいもの） */
const BANNED_WHOLE = ['しね', 'sex', 'kill', 'rape', 'anal', 'ass', 'gm', 'cpu', 'こんぴゅーたー', 'げすと', 'guest', 'ちょん', 'しな', 'ばか', 'あほ', 'くそ', 'かす', 'ごみ'];

/** 使えない名前なら理由を、使えるなら null を返す */
export function checkName(raw: string): string | null {
  const name = raw.normalize('NFKC').trim();
  const length = [...name].length;
  if (length < NAME_MIN || length > NAME_MAX) return `${NAME_MIN}〜${NAME_MAX}文字にしてください`;
  // 文字・数字と、間に入る「_ - ・ ー .」だけ。空白や絵文字、見えない文字は使えない
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_\-・ー.]*$/u.test(name) || /\p{M}/u.test(name)) return '使えるのは文字と数字、「_ - ・ ー .」だけです';
  if (/^[\p{N}_\-・ー.]+$/u.test(name)) return '数字や記号だけの名前は使えません';
  if (/(https?|www|\.com|\.jp|\.net)/i.test(name)) return 'URLは名前に使えません';
  const key = nameKey(name);
  const keys = [key, unleet(key)];
  const hit = (w: string) => keys.some((k) => k.includes(nameKey(w)));
  if (BANNED.some(hit) || BANNED_WHOLE.some((w) => keys.includes(nameKey(w)))) return 'この名前は使えません';
  return null;
}
