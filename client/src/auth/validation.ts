import type { TFunction } from 'i18next';

export const MIN_PASSWORD_LENGTH = 8; // FR-1

/**
 * Field checks for the account forms, with messages in the interface language
 * (NFR-24). The browser's own validation bubbles are switched off (noValidate)
 * because they appear in the browser's language, not the student's choice.
 */
export function emailError(t: TFunction, email: string): string | undefined {
  const value = email.trim();
  if (!value) return t('validation.emailRequired');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return t('validation.emailInvalid');
  return undefined;
}

export function passwordError(t: TFunction, password: string, { newPassword = false } = {}): string | undefined {
  if (!password) return t('validation.passwordRequired');
  if (newPassword && password.length < MIN_PASSWORD_LENGTH) return t('signUp.passwordTooShort', { count: MIN_PASSWORD_LENGTH });
  return undefined;
}
