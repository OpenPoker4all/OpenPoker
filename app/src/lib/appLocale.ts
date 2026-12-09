// Numbers and dates follow the language chosen in the app, not the phone's locale.
// A Romanian-locale phone with English selected must read "40,700.63", not "40.700,63".
// I18nProvider keeps the active language here; every formatter passes appLocale().

export const LANGUAGE_STORAGE_KEY = 'ggpoker.language';
export const DEFAULT_LOCALE = 'en-US';

/** App language code (see LANGS in i18n.tsx) -> BCP 47 locale. */
export const LANGUAGE_LOCALES: Readonly<Record<string, string>> = Object.freeze({
  en: 'en-US', ro: 'ro-RO', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', 'pt-br': 'pt-BR',
  ru: 'ru-RU', 'zh-cn': 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', tr: 'tr-TR', pl: 'pl-PL',
  'zh-tw': 'zh-TW', vi: 'vi-VN', id: 'id-ID', th: 'th-TH', sv: 'sv-SE', et: 'et-EE',
  lv: 'lv-LV', da: 'da-DK', fi: 'fi-FI', cs: 'cs-CZ', nl: 'nl-NL', hu: 'hu-HU',
  'uk-ua': 'uk-UA', lt: 'lt-LT', ar: 'ar-u-nu-latn', 'bs-ba': 'bs-BA', bg: 'bg-BG', el: 'el-GR',
});

/** Maps an app language code to its locale; unknown or empty codes fall back to en-US. */
export function localeForLanguage(code: string | null | undefined): string {
  const key = String(code ?? '').trim().toLowerCase();
  return LANGUAGE_LOCALES[key] ?? DEFAULT_LOCALE;
}

function storedLanguage(): string | null {
  try {
    return globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY) ?? null;
  } catch {
    return null; // Storage can be blocked (private mode); English formatting still works.
  }
}

let activeLocale = localeForLanguage(storedLanguage());

/** Called by I18nProvider whenever the app language changes. */
export function setAppLanguage(code: string | null | undefined): void {
  activeLocale = localeForLanguage(code);
}

/** The BCP 47 locale for the language chosen in the app. */
export function appLocale(): string {
  return activeLocale;
}
