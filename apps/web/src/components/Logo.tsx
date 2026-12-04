// 題字「FD2ZPフロンティア」。FD2ZP は肩書きとして小さく添え、主役は「フロンティア」。文字はこのゲーム用に描いたもの。
const LETTERS: [x: number, d: string][] = [
  [0, 'M4 10H88L97 20C94 58 70 87 26 99L20 90C54 76 74 54 79 24H4Z'],
  // ロは盤のマス。中に白黒の駒が入っている
  [104, 'M6 12H94V96H79V88H21V96H6ZM21 25V75H79V25ZM50 30A20 20 0 0 1 50 70Z M50 30A20 20 0 0 0 50 70V65.5A15.5 15.5 0 0 1 50 34.5Z'],
  [210, 'M8 18L20 8C33 13 41 20 46 29L35 42C28 33 19 25 8 18ZM12 98L6 83C48 74 73 50 83 15L97 24C85 62 56 91 12 98Z'],
  [314, 'M18 10H82V23H18ZM2 38H98V51H67C65 74 55 90 31 99L23 90C42 82 50 70 51 51H2Z'],
  [416, 'M53 36L64 45C50 62 30 75 8 83L3 73C24 65 41 53 53 36ZM33 64L46 55V99H33Z'],
  [484, 'M4 10H88L97 20C92 36 80 50 62 60L54 50C67 43 75 34 78 24H4ZM42 34H57C57 66 46 88 22 99L14 90C34 79 42 62 42 34Z'],
];
const TITLE = 'M0 30V0H19M0 14H16M38 0H48Q61 0 61 15T48 30H38ZM80 7Q82 0 91 0Q101 0 101 8Q101 14 80 30H103M120 0H141L120 30H143M162 30V0H174Q183 0 183 8.5Q183 17 174 17H162';

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="-12 -62 608 186" className={`logo${className ? ' ' + className : ''}`} role="img" aria-label="FD2ZPフロンティア">
      <defs>
        <linearGradient id="logo-gold" x2="0" y2="1">
          <stop offset="0" stopColor="#fff6dc" />
          <stop offset=".48" stopColor="#efcf8f" />
          <stop offset=".52" stopColor="#c99b52" />
          <stop offset="1" stopColor="#f1d79c" />
        </linearGradient>
        <g id="logo-main">
          {LETTERS.map(([x, d]) => (
            <path key={x} d={d} transform={`translate(${x})`} fillRule={d.includes('Z M') ? 'evenodd' : undefined} />
          ))}
        </g>
      </defs>
      <g strokeLinejoin="round">
        <use href="#logo-main" stroke="#b98d49" strokeWidth="19" fill="#b98d49" />
        <use href="#logo-main" stroke="#0a1530" strokeWidth="15" fill="#0a1530" />
        {/* ロとアの内側に残る縁取りの切れ端を埋める */}
        <path d="M120 20H188V82H120ZM522 18H566L538 62H526Z" fill="#0a1530" />
      </g>
      <use href="#logo-main" fill="url(#logo-gold)" />
      <g transform="translate(8 -52)">
        <path d="M-8 -6H214L202 46H-20Z" fill="#0f5a58" stroke="#efcf8f" strokeWidth="3" />
        <path d={TITLE} transform="translate(5 5)" fill="none" stroke="#fff6dc" strokeWidth="6.5" strokeLinejoin="miter" />
      </g>
    </svg>
  );
}
