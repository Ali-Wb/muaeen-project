import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { currentLanguage, setLanguage } from '../i18n';
import { api } from '../services/apiClient';
import { Button } from './ui/Button';
import { useToast } from './ui/Toast';

/**
 * Switches the interface between English and Arabic at any time (FR-7). The
 * choice is remembered on the device and, when signed in, saved to the account.
 */
export function LanguageSwitch({ block = false }: { block?: boolean }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const next = currentLanguage() === 'ar' ? 'en' : 'ar';

  async function onSwitch() {
    await setLanguage(next);
    if (!session) return;
    try {
      const profile = await api.updateMe({ interfaceLang: next });
      queryClient.setQueryData(['me'], profile);
    } catch {
      // The interface has switched; only the copy on the account could not be saved.
      toast.show(t('language.saveFailed'), 'error');
    }
  }

  return (
    <Button variant="secondary" block={block} aria-label={t('language.switchLabel')} onClick={() => void onSwitch()}>
      <span lang={next}>{t('language.switchTo')}</span>
    </Button>
  );
}
