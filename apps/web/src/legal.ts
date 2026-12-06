import { getLang } from './i18n';

/** 利用規約とプライバシーポリシー。言葉に合わせた版を開く */
export const legalUrl = (page: 'terms' | 'privacy') => `./${page}.html${getLang() === 'en' ? '#en' : ''}`;
