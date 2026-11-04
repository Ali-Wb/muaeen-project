import { useId, useState, type InputHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  /** A rule that stays visible beside the field (e.g. password length), tied to it with aria-describedby. */
  hint?: string;
  error?: string;
}

/** Label above the field; hint and error below, both announced with the field. Emails and passwords stay left-to-right in Arabic. */
export function TextField({ label, hint, error, type = 'text', className, ...rest }: TextFieldProps) {
  const id = useId();
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  const ltr = type === 'email' || isPassword;

  return (
    <div className={['field', error ? 'field-invalid' : '', className ?? ''].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      <div className="field-control">
        <input
          id={id}
          type={isPassword && revealed ? 'text' : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          dir={ltr ? 'ltr' : undefined}
          {...rest}
        />
        {isPassword && (
          <button
            type="button"
            className="field-reveal"
            aria-pressed={revealed}
            aria-label={revealed ? t('field.hidePassword') : t('field.showPassword')}
            onClick={() => setRevealed((r) => !r)}
          >
            <Icon name={revealed ? 'eyeOff' : 'eye'} />
          </button>
        )}
      </div>
      {hint && (
        <p className="field-hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}
