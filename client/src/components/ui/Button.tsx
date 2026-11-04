import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spinner } from './Spinner';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** Shows a spinner, keeps the label for screen readers and blocks repeat presses. */
  loading?: boolean;
  block?: boolean;
  icon?: ReactNode;
}

/** One filled primary per screen (near-black); secondary is a grey fill; ghost is text; danger for destructive actions. */
export function Button({ variant = 'secondary', loading = false, block = false, icon, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={['button', `button-${variant}`, block ? 'button-block' : '', className ?? ''].filter(Boolean).join(' ')}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      <span>{children}</span>
    </button>
  );
}
