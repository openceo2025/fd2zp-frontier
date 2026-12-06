import { t } from '../i18n';
export function PageHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="page-head">
      <button onClick={onBack} aria-label={t('戻る')}>
        <i />
      </button>
      <h1>{title}</h1>
    </header>
  );
}
