/** ルールチェンジの印: 回る2本の矢印 */
export function ChangeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <path d="M14 48A36 36 0 0 1 72 20l7-10 8 31-31-3 8-9A25 25 0 0 0 26 48zM86 52A36 36 0 0 1 28 80l-7 10-8-31 31 3-8 9a25 25 0 0 0 38-19z" />
    </svg>
  );
}
