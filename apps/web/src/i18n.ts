// 画面の言葉。日本語の文をそのまま鍵にして、英語の画面ではその訳を出す（訳は i18n-en.ts）。
// 鍵に {name} のような穴を空けておくと、vars の値で埋める。訳のない文は日本語のまま出す。

import { EN } from './i18n-en';

export type Lang = 'ja' | 'en';
export const LANGS: readonly { id: Lang; label: string }[] = [
  { id: 'ja', label: '日本語' },
  { id: 'en', label: 'English' },
];

const KEY = 'three-rules.lang';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ja' || saved === 'en') return saved;
  } catch {
    // 保存領域が使えなければ、ブラウザの言語で決める
  }
  return typeof navigator !== 'undefined' && !/^ja\b/i.test(navigator.language) ? 'en' : 'ja';
}

let lang: Lang = initial();

export const getLang = (): Lang => lang;

/** 言葉を変える。画面じゅうの文を出し直すため、読み込み直す */
export function setLang(next: Lang): void {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // 開いているあいだだけ変える
  }
  lang = next;
  location.reload();
}

/** 試験用 */
export function useLangForTest(next: Lang): void {
  lang = next;
}

/**
 * 文を、いまの言葉で返す。同じ日本語で英語が分かれるときは、鍵に「|」と使い道を添える
 * （t('投了|理由') は、日本語では「投了」、英語では EN['投了|理由'] になる）。
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const ja = key.split('|')[0]!;
  const text = lang === 'en' ? (EN[key] ?? ja) : ja;
  return vars ? text.replace(/\{(\w+)\}/g, (_: string, k: string) => String(vars[k] ?? '')) : text;
}

/** 日付と時刻の書き方 */
export const locale = (): string => (lang === 'en' ? 'en-US' : 'ja-JP');

/** html の lang と題名を合わせる */
export function applyLang(): void {
  document.documentElement.lang = lang;
  if (lang === 'en') document.title = 'FD2ZP Frontier';
}

/** サーバーや端末が付けた仮の名前を、英語の画面では英語にする。人が決めた名前はそのまま */
export function nameOf(name: string): string {
  if (lang === 'ja') return name;
  const m = /^(ゲスト|プレイヤー)(\d+)$/.exec(name);
  if (m) return `${m[1] === 'ゲスト' ? 'Guest' : 'Player'}${m[2]}`;
  return EN[name] && ['退会したプレイヤー', 'コンピューター'].includes(name) ? EN[name] : name;
}
