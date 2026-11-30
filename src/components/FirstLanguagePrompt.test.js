import { fireEvent, render, screen, within } from '@testing-library/react';
import { getSettings, updateSettings } from '../game/settings';
import FirstLanguagePrompt from './FirstLanguagePrompt';

beforeEach(() => updateSettings({ language: null, languagePromptSeen: false }));

test('confirms the detected language and does not prompt after a remount', () => {
  const { unmount } = render(<FirstLanguagePrompt locale="tr-TR" />);
  expect(screen.getByRole('region', { name: 'Türkçe mi oynuyorsun?' })).toHaveAttribute('lang', 'tr');
  fireEvent.click(screen.getByRole('button', { name: 'Evet' }));
  expect(getSettings()).toMatchObject({ language: 'tr', languagePromptSeen: true });
  unmount();
  render(<FirstLanguagePrompt locale="pt-BR" />);
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

test('changes the detected language using the native language selector', () => {
  render(<FirstLanguagePrompt locale="pt-BR" />);
  const change = screen.getByRole('combobox', { name: 'Alterar idioma' });
  expect(screen.getByRole('option', { name: 'Español' })).toHaveAttribute('lang', 'es');
  fireEvent.change(change, { target: { value: 'es' } });
  expect(getSettings()).toMatchObject({ language: 'es', languagePromptSeen: true });
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

test('an unsupported locale gets English copy and the same dropdown with native names', () => {
  render(<FirstLanguagePrompt locale="de-DE" />);
  expect(screen.getByRole('region', { name: 'Choose your language' })).toHaveAttribute('lang', 'en');
  const select = screen.getByRole('combobox', { name: 'Choose your language' });
  expect(within(select).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['Select a language', 'English', 'Türkçe', 'Português (Brasil)', 'Português (Portugal)', 'Español']);
  fireEvent.change(select, { target: { value: 'pt-PT' } });
  expect(getSettings()).toMatchObject({ language: 'pt-PT', languagePromptSeen: true });
});

test('Escape keeps automatic detection and suppresses future prompts', () => {
  const { unmount } = render(<FirstLanguagePrompt locale="tr" />);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(getSettings()).toMatchObject({ language: null, languagePromptSeen: true });
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
  unmount();
  render(<FirstLanguagePrompt locale="es" />);
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

test('an existing saved language skips the prompt even without the seen flag', () => {
  updateSettings({ language: 'es' });
  render(<FirstLanguagePrompt locale="tr" />);
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});
