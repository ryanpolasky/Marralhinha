import { render, screen, fireEvent, within } from '@testing-library/react';
import { SettingsButton } from './Settings';
import { LocaleContext, useLanguage } from '../i18n';
import { getSettings, updateSettings } from '../game/settings';
import { COLOR_PALETTE } from '../game/colors';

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

test('the favourite colour dropdown selects and clears the classic seat preference', () => {
  const { favoriteSeat } = getSettings();
  updateSettings({ favoriteSeat: null });
  const { unmount } = render(<SettingsButton />);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const select = screen.getByRole('combobox', { name: 'Favourite colour' });
    expect(within(select).getAllByRole('option')).toHaveLength(5);
    fireEvent.change(select, { target: { value: '0' } });
    expect(getSettings().favoriteSeat).toBe(0);
    fireEvent.change(select, { target: { value: '' } });
    expect(getSettings().favoriteSeat).toBeNull();
  } finally {
    unmount();
    updateSettings({ favoriteSeat });
  }
});

test('Painter lists every preset and the active custom colour, with keyboard selection and dismissal', () => {
  const { favoriteSeat, painterCustoms } = getSettings();
  updateSettings({ favoriteSeat: null, painterCustoms: ['#123abc'] });
  const onPainterColor = jest.fn();
  const { unmount } = render(<SettingsButton account={{ tags: ['painter'], painterColor: '#ff99aa' }} onPainterColor={onPainterColor} />);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const trigger = screen.getByRole('button', { name: 'Favourite colour #FF99AA' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const list = screen.getByRole('listbox', { name: 'Favourite colour' });
    expect(list).toHaveFocus();
    expect(within(list).getAllByRole('option')).toHaveLength(COLOR_PALETTE.length + 3);
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('#FF99AA');
    expect(within(list).getByRole('option', { name: 'Violet' }).firstChild.style.getPropertyValue('--seat')).toBe('#8b4dff');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    const reopened = screen.getByRole('listbox');
    fireEvent.keyDown(reopened, { key: 'Home' });
    fireEvent.keyDown(reopened, { key: 'ArrowDown' });
    fireEvent.keyDown(reopened, { key: ' ' });
    expect(onPainterColor).toHaveBeenCalledWith('red');
    expect(getSettings().favoriteSeat).toBe(0);
    expect(trigger).toHaveFocus();
  } finally {
    unmount();
    updateSettings({ favoriteSeat, painterCustoms });
  }
});

test('forgetting a saved Painter colour returns focus to the open list', () => {
  const { painterCustoms } = getSettings();
  updateSettings({ painterCustoms: ['#123abc'] });
  const onPainterColor = jest.fn();
  const { unmount } = render(<SettingsButton account={{ tags: ['painter'], painterColor: '#123abc' }} onPainterColor={onPainterColor} />);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const trigger = screen.getByRole('button', { name: 'Favourite colour #123ABC' });
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');
    const forget = screen.getByRole('button', { name: 'Forget' });
    forget.focus();
    fireEvent.click(forget);
    expect(screen.queryByRole('button', { name: 'Forget' })).not.toBeInTheDocument();
    expect(getSettings().painterCustoms).toEqual([]);
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('#123ABC');
    expect(onPainterColor).not.toHaveBeenCalled();
    expect(list).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    expect(trigger).toHaveFocus();
  } finally {
    unmount();
    updateSettings({ painterCustoms });
  }
});

test('the Painter menu lives outside the Settings panel and closes on external scroll, resize, or pointer down', () => {
  render(<div className="app"><SettingsButton account={{ tags: ['painter'] }} onPainterColor={jest.fn()} /></div>);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const panel = screen.getByRole('dialog', { name: 'Settings' });
  const trigger = within(panel).getByRole('button', { name: /^Favourite colour/ });
  const open = () => {
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    return screen.getByRole('listbox');
  };

  const list = open();
  expect(panel).not.toContainElement(list);
  expect(panel.parentElement).toContainElement(list);
  expect(panel.closest('.app')).toContainElement(list);
  fireEvent.scroll(list);
  expect(list).toHaveFocus();

  fireEvent.scroll(panel);
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  open();
  fireEvent.resize(window);
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

  open();
  fireEvent.pointerDown(panel);
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(panel).toBeVisible();
});
