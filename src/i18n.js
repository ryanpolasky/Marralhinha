import { createContext, useCallback, useContext } from 'react';
import { useSettings } from './game/settings';
import messages from './translations';

export const LANGUAGE_OPTIONS = {
  en: 'English',
  tr: 'Türkçe',
  'pt-BR': 'Português (Brasil)',
  'pt-PT': 'Português (Portugal)',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  ru: 'Русский',
};
const columns = { tr: 0, 'pt-BR': 1, 'pt-PT': 2, es: 3, fr: 4, de: 5, ru: 6 };
export const LocaleContext = createContext('en');

export function detectLanguage(detected) {
  try {
    const locale = new Intl.Locale(detected);
    if (locale.language === 'pt') return locale.region === 'BR' ? 'pt-BR' : 'pt-PT';
    if (Object.hasOwn(LANGUAGE_OPTIONS, locale.language)) return locale.language;
  } catch {}
  return null;
}

export function resolveLanguage(override, detected) {
  return Object.hasOwn(LANGUAGE_OPTIONS, override) ? override : detectLanguage(detected) || 'en';
}

export function translate(locale, text, values = {}) {
  if (typeof text !== 'string') return text;
  const row = Object.hasOwn(messages, text) ? messages[text] : null;
  const localized = row?.[columns[locale]] ?? (locale === 'pt-PT' ? row?.[1] : null) ?? text;
  return localized.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
}

export function useLanguage(detected) {
  const { language } = useSettings();
  return resolveLanguage(language, detected || navigator.language);
}

export function useT() {
  const locale = useContext(LocaleContext);
  return useCallback((text, values) => translate(locale, text, values), [locale]);
}
