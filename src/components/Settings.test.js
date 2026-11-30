import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsButton } from './Settings';
import { LocaleContext, useLanguage } from '../i18n';

jest.mock('../net/config', () => ({ ...jest.requireActual('../net/config'), IS_ACTIVITY: true }));

test('Discord Activity players still get the server invite in Settings', () => {
  render(<SettingsButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('link', { name: /Join the Marralhinha server/ })).toHaveAttribute('href', 'https://discord.gg/T4Efqprrd8');
});

test('the language override applies immediately and automatic returns to the detected locale', () => {
  function Fixture() {
    return <LocaleContext.Provider value={useLanguage('tr-TR')}><SettingsButton /></LocaleContext.Provider>;
  }
  render(<Fixture />);
  fireEvent.click(screen.getByRole('button', { name: 'Ayarlar' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Dil' }), { target: { value: 'pt-BR' } });
  expect(screen.getByRole('dialog', { name: 'Configurações' })).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', { name: 'Idioma' }), { target: { value: 'pt-PT' } });
  expect(screen.getByRole('dialog', { name: 'Definições' })).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', { name: 'Idioma' }), { target: { value: '' } });
  expect(screen.getByRole('dialog', { name: 'Ayarlar' })).toBeVisible();
  expect(JSON.parse(localStorage.getItem('marralhinha:settings')).language).toBeNull();
});
