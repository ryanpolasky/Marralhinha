import { resolveLanguage, translate } from './i18n';
import messages from './translations';

test('resolves Discord and browser locale variants, a manual override, and English fallback', () => {
  expect(resolveLanguage(null, 'tr-TR')).toBe('tr');
  expect(resolveLanguage(null, 'pt-br')).toBe('pt-BR');
  expect(resolveLanguage(null, 'pt-PT')).toBe('pt-PT');
  expect(resolveLanguage(null, 'es-419')).toBe('es');
  expect(resolveLanguage('es', 'tr')).toBe('es');
  expect(resolveLanguage(null, 'ja-JP')).toBe('en');
  expect(translate('tr', 'A string without a translation')).toBe('A string without a translation');
  expect(translate('es', 'Join room {code}', { code: 'ABCD' })).toBe('Unirse a la sala ABCD');
});

test('each translation preserves the English interpolation placeholders', () => {
  const fields = (text) => [...text.matchAll(/\{\w+\}/g)].map(([field]) => field).sort();
  for (const [english, row] of Object.entries(messages)) {
    expect(row).toHaveLength(4);
    expect([row[0], row[1], row[3]].every(Boolean)).toBe(true);
    for (const message of row.filter(Boolean)) expect(fields(message)).toEqual(fields(english));
  }
});
