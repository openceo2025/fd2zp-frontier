import { getLang } from './i18n';

export const printUrl = () => './frontier-tabletop-' + getLang() + '.pdf';
export const bookUrl = () => getLang() === 'en' ? './rules-en.html' : './rules.html';

/** 利用規約とプライバシーポリシー。言葉に合わせた版を開く */
export const legalUrl = (page: 'terms' | 'privacy') => `./${page}.html${getLang() === 'en' ? '#en' : ''}`;
