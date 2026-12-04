export function PageHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="page-head">
      <button onClick={onBack} aria-label="戻る">
        <i />
      </button>
      <h1>{title}</h1>
    </header>
  );
}
