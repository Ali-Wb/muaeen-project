import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import ar from './locales/ar.json';

/**
 * Interface localisation (FR-7, NFR-19). Every user-facing string lives in
 * locales/*.json. The chosen language is remembered on the device (and, when
 * signed in, in users.interface_lang); it is the only thing besides the sign-in
 * session and buffered audio that the client stores (Arch §4.3).
 */
export const LANGUAGES = ['en', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];

const STORAGE_KEY = 'muaeen.lang';

export function directionOf(lang: Language): 'ltr' | 'rtl' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

/** The language this device remembers, or null if the student never chose one here. */
export function storedLanguage(): Language | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'en' || value === 'ar' ? value : null;
  } catch {
    return null;
  }
}

function initialLanguage(): Language {
  return storedLanguage() ?? (navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en');
}

/** Puts the language and its direction on <html>, so the whole layout mirrors for Arabic. */
function applyToDocument(lang: Language): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = directionOf(lang);
}

export function currentLanguage(): Language {
  return i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';
}

/** Switches the interface and remembers the choice on this device. */
export async function setLanguage(lang: Language): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Storage blocked (private mode): the choice lasts for this visit only.
  }
  await i18n.changeLanguage(lang);
}

i18n.on('languageChanged', (lng) => applyToDocument(lng === 'ar' ? 'ar' : 'en'));

const lang = initialLanguage();
applyToDocument(lang);

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: lang,
  fallbackLng: 'en',
  supportedLngs: LANGUAGES,
  interpolation: { escapeValue: false }, // React already escapes
  returnNull: false,
});

export default i18n;
