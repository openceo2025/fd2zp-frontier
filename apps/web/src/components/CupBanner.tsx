import { t } from '../i18n';

/** 大会の紋章。地球の経緯線、盤上の王、3つのルールを表す白黒の円盤。 */
export function CupMark() {
  return <svg className="cup-mark" viewBox="0 0 120 112" fill="none" stroke="currentColor" aria-hidden>
    <g strokeWidth="1.5">
      <circle cx="60" cy="51" r="38"/>
      <circle cx="60" cy="51" r="33" strokeWidth=".75"/>
      <g opacity=".7">
        <ellipse cx="60" cy="51" rx="18" ry="33"/>
        <ellipse cx="60" cy="51" rx="33" ry="13"/>
        <path d="M27 51h66M60 18v66" />
      </g>
      <circle cx="60" cy="51" r="24" strokeWidth="1" fill="#0a1d2e"/>
      <g fill="currentColor" stroke="none">
        <path d="M58 32h4v4h4v4h-4v4h-4v-4h-4v-4h4zM45 44l9 5 6-4 6 4 9-5-5 15H50zm6 17h18l3 6H48z"/>
        <path d="M60 2l3 5-3 4-3-4z"/>
      </g>
      {[1, -1].map(sign => <g key={sign} transform={sign < 0 ? 'translate(120) scale(-1 1)' : undefined}>
        <path d="M58 103Q8 89 11 40" strokeWidth="1.4"/>
        <g fill="currentColor" stroke="none">
          <path d="M11 49q-4-12 5-20 1 10-5 20M13 60Q4 55 3 42q9 6 10 18M17 72Q6 69 2 57q12 7 15 15M25 84Q10 81 7 72q12 4 18 12M37 94Q23 96 17 86q13 2 20 8M48 100q-14 6-20-2 11-1 20 2"/>
          <path d="M13 61q-1-10 6-15 1 10-6 15M18 72q-3-10 1-16 5 8-1 16M26 83q-4-7-2-15 6 5 2 15M37 94q-7-5-6-14 7 4 6 14"/>
        </g>
      </g>)}
      <circle cx="60" cy="95" r="6" fill="#f8efde"/>
      <circle cx="48" cy="91" r="4.5" fill="#08101d"/>
      <circle cx="72" cy="91" r="4.5" fill="#08101d"/>
    </g>
  </svg>;
}

export function CupBanner({ battle = false }: { battle?: boolean }) {
  return <a className="cup-banner" href={battle ? './cup.html#battle' : './cup.html'}>
    <CupMark />
    <span>
      <small>{t('2027年12月 開催目標')}</small>
      <strong>{t('第1回 フロンティア世界大会')}</strong>
    </span>
    <b aria-hidden>›</b>
  </a>;
}
