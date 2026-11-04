import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { setLanguage, storedLanguage } from '../i18n';
import { api } from '../services/apiClient';

/** The signed-in student's profile (GET /api/me). */
export function useProfile() {
  return useQuery({ queryKey: ['me'], queryFn: api.me, staleTime: 5 * 60_000 });
}

/**
 * Keeps the interface language in step between this device and the account
 * (FR-7): a language chosen on this device wins and is saved to the account; on
 * a device with no choice yet, the account's language is applied. Used once, in
 * the signed-in shell.
 */
export function useLanguageSync(): void {
  const queryClient = useQueryClient();
  const profile = useProfile().data;

  useEffect(() => {
    if (!profile) return;
    const device = storedLanguage();
    if (!device) {
      void setLanguage(profile.interfaceLang);
    } else if (device !== profile.interfaceLang) {
      void api
        .updateMe({ interfaceLang: device })
        .then((p) => queryClient.setQueryData(['me'], p))
        .catch(() => undefined); // tried again on the next load; the interface already shows the device's choice
    }
  }, [profile, queryClient]);
}
