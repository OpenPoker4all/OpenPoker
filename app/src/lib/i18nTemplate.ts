// Text with numbers in it ("50,00 Play Money", "Ends in 25 days") never matched the page
// translator's exact-text dictionary. A dictionary key may use {n} for each number: the text's
// numbers (already formatted for the locale) fill the translated template in order.

export type Dictionary = Record<string, Record<string, string>>;

/** A run of digits with grouping or decimal separators: 7, 52.50, 10.000,00, 1,990,334.10 or digits grouped with nonbreaking spaces. */
const NUMBER_TOKEN = /\d+(?:[.,\u00a0\u202f]\d+)*/g;
const PLACEHOLDER = /\{n\}/g;

/** The translation of `text` for `lang`: an exact entry first, then a {n} template. */
export function lookupTranslation(dictionary: Dictionary | null | undefined, text: string, lang: string): string | undefined {
  if (!dictionary) return undefined;
  const exact = dictionary[text]?.[lang];
  if (exact) return exact;
  const numbers = text.match(NUMBER_TOKEN);
  if (!numbers) return undefined;
  const template = dictionary[text.replace(NUMBER_TOKEN, '{n}')]?.[lang];
  if (!template || (template.match(PLACEHOLDER) || []).length !== numbers.length) return undefined;
  let next = 0;
  return template.replace(PLACEHOLDER, () => numbers[next++]);
}

/** One language's own file (English text to its translation) as dictionary entries, each with its English. */
export function languageEntries(lang: string, translations: Readonly<Record<string, string>>): Dictionary {
  return Object.fromEntries(Object.entries(translations).map(([english, translated]) => [english, { en: english, [lang]: translated }]));
}

/** One dictionary from several: a later file adds or replaces languages of an entry and keeps the others. */
export function mergeDictionaries(...dictionaries: readonly Dictionary[]): Dictionary {
  const merged: Dictionary = {};
  for (const dictionary of dictionaries) {
    for (const [key, languages] of Object.entries(dictionary)) merged[key] = { ...merged[key], ...languages };
  }
  return merged;
}

/** Whether `shown` is still the `lang` translation of `original`, from an exact entry or a {n} template. */
export function isTranslationOf(dictionary: Dictionary | null | undefined, original: string, shown: string, lang: string): boolean {
  const translated = lookupTranslation(dictionary, original.trim(), lang);
  return translated !== undefined && translated === shown.trim();
}
