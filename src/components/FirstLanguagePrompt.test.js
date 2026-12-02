import { fireEvent, render, screen, within } from '@testing-library/react';
import { getSettings, updateSettings } from '../game/settings';
import FirstLanguagePrompt from './FirstLanguagePrompt';

beforeEach(() => updateSettings({ language: null, languagePromptSeen: false }));

test('confirms the detected language and does not prompt after a remount', () => {
  const { unmount } = render(<FirstLanguagePrompt locale="tr-TR" />);
  expect(screen.getByRole('dialog', { name: 'Dilini seç' })).toHaveAttribute('lang', 'tr');
  fireEvent.click(screen.getByRole('button', { name: 'Türkçe Algılandı' }));
  expect(getSettings()).toMatchObject({ language: 'tr', languagePromptSeen: true });
  unmount();
  render(<FirstLanguagePrompt locale="pt-BR" />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('picks a different language directly from the visible list', () => {
  const notify = jest.fn();
  render(<FirstLanguagePrompt locale="pt-BR" notify={notify} />);
  const dialog = screen.getByRole('dialog', { name: 'Escolha seu idioma' });
  expect(within(dialog).getByRole('button', { name: 'Português (Brasil) Detectado' })).toHaveClass('detected');
  expect(within(dialog).getByText('Español')).toHaveAttribute('lang', 'es');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Español' }));
  expect(getSettings()).toMatchObject({ language: 'es', languagePromptSeen: true });
  expect(notify).toHaveBeenCalledWith('Este idioma se tradujo automáticamente — avisa si ves traducciones raras en Avisos e ideas.');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('picking English does not show the auto-translation note', () => {
  const notify = jest.fn();
  render(<FirstLanguagePrompt locale="en-US" notify={notify} />);
  fireEvent.click(screen.getByRole('button', { name: 'English Detected' }));
  expect(getSettings()).toMatchObject({ language: 'en', languagePromptSeen: true });
  expect(notify).not.toHaveBeenCalled();
});

test('an unsupported locale gets English copy and the full list without a detected language', () => {
  render(<FirstLanguagePrompt locale="ja-JP" />);
  const dialog = screen.getByRole('dialog', { name: 'Choose your language' });
  expect(dialog).toHaveAttribute('lang', 'en');
  const list = within(dialog).getByRole('list');
  expect(within(list).getAllByRole('button').map((button) => button.textContent))
    .toEqual(['English', 'Türkçe', 'Português (Brasil)', 'Português (Portugal)', 'Español', 'Français', 'Deutsch', 'Русский']);
  fireEvent.click(within(list).getByRole('button', { name: 'Português (Portugal)' }));
  expect(getSettings()).toMatchObject({ language: 'pt-PT', languagePromptSeen: true });
});

test('Escape keeps automatic detection and suppresses future prompts', () => {
  const { unmount } = render(<FirstLanguagePrompt locale="tr" />);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(getSettings()).toMatchObject({ language: null, languagePromptSeen: true });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  unmount();
  render(<FirstLanguagePrompt locale="es" />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('focus stays inside the modal, and Close keeps automatic detection', () => {
  render(<FirstLanguagePrompt locale="en" />);
  const dialog = screen.getByRole('dialog');
  const close = within(dialog).getByRole('button', { name: 'Close' });
  const last = within(dialog).getByRole('button', { name: 'Русский' });
  expect(dialog).toHaveFocus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, { key: 'Tab' });
  expect(close).toHaveFocus();
  fireEvent.click(close);
  expect(getSettings()).toMatchObject({ language: null, languagePromptSeen: true });
});

test('an existing saved language skips the prompt even without the seen flag', () => {
  updateSettings({ language: 'es' });
  render(<FirstLanguagePrompt locale="tr" />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
