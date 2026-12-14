import { t } from '../i18n';
import { WEB_LARGE, WEB_OPPONENT, type LocalModel } from '../game/portable';

interface Props {
  model: LocalModel;
  onChange: (value: LocalModel) => void;
  disabled?: boolean;
}

/** 対局画面と検討画面で共通。モデルの取得は呼び出し側で判断する。 */
export function ModelPicker({ model, onChange, disabled }: Props) {
  return <div className="trial-model" role="radiogroup" aria-label={t('対局するAI')}>
    {([WEB_OPPONENT, WEB_LARGE] as const).map(id =>
      <button type="button" key={id} disabled={disabled} role="radio" aria-checked={id===model}
        onClick={() => onChange(id)}>
        <b>{id}</b> {id===WEB_OPPONENT ? t('軽量') : t('大型')}
      </button>
    )}
  </div>;
}
