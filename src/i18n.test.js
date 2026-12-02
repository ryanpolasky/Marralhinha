import { resolveLanguage, translate } from './i18n';
import messages from './translations';
import catalog from './shared/cosmetics.json';

test('resolves Discord and browser locale variants, a manual override, and English fallback', () => {
  expect(resolveLanguage(null, 'tr-TR')).toBe('tr');
  expect(resolveLanguage(null, 'pt-br')).toBe('pt-BR');
  expect(resolveLanguage(null, 'pt-PT')).toBe('pt-PT');
  expect(resolveLanguage(null, 'es-419')).toBe('es');
  expect(resolveLanguage(null, 'fr-CA')).toBe('fr');
  expect(resolveLanguage(null, 'de-AT')).toBe('de');
  expect(resolveLanguage(null, 'ru-RU')).toBe('ru');
  expect(resolveLanguage('es', 'tr')).toBe('es');
  expect(resolveLanguage(null, 'ja-JP')).toBe('en');
  expect(translate('tr', 'A string without a translation')).toBe('A string without a translation');
  expect(translate('es', 'Join room {code}', { code: 'ABCD' })).toBe('Unirse a la sala ABCD');
});

test('each translation preserves the English interpolation placeholders', () => {
  const fields = (text) => [...text.matchAll(/\{\w+\}/g)].map(([field]) => field).sort();
  for (const [english, row] of Object.entries(messages)) {
    expect(row).toHaveLength(7);
    expect([row[0], row[1], row[3], row[4], row[5], row[6]].every(Boolean)).toBe(true);
    for (const message of row.filter(Boolean)) expect(fields(message)).toEqual(fields(english));
  }
});

test('all Christmas catalog descriptions and tag instructions have their own translation in each locale', () => {
  const tag = catalog.tags.christmas;
  const keys = [
    tag.blurb, tag.source, tag.unlock,
    ...catalog.items.filter((item) => item.tag === 'christmas').map((item) => item.desc),
  ];
  for (const key of keys) {
    expect(messages[key]).toHaveLength(7);
    for (const locale of ['tr', 'pt-BR', 'pt-PT', 'es', 'fr', 'de', 'ru']) expect(translate(locale, key)).not.toBe(key);
    expect(messages[key].every(Boolean)).toBe(true);
  }
});

test('the Linked tag and Ping die copy have their own translation in each locale', () => {
  const keys = [
    catalog.tags.linked.unlock,
    catalog.items.find((item) => item.id === 'dice.ping').desc,
    'Save your progress to your Discord account and unlock the Ping die',
  ];
  for (const key of keys) {
    expect(messages[key]).toHaveLength(7);
    for (const locale of ['tr', 'pt-BR', 'pt-PT', 'es', 'fr', 'de', 'ru']) expect(translate(locale, key)).not.toBe(key);
    expect(messages[key].every(Boolean)).toBe(true);
  }
});

test('the Mean One description has its own translation in each locale', () => {
  const key = catalog.items.find((item) => item.id === 'emotes.grinch').desc;
  expect(messages[key]).toHaveLength(7);
  for (const locale of ['tr', 'pt-BR', 'pt-PT', 'es', 'fr', 'de', 'ru']) expect(translate(locale, key)).not.toBe(key);
  expect(messages[key].every(Boolean)).toBe(true);
});
