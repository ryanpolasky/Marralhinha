import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ActiveRules, HouseRulesOptions, useLobbyRules } from './HouseRules';
import Lobby from './Lobby';

const room = {
  code: 'DEMO', hostId: 'host', variant: 'classic', turnSeconds: 30,
  seats: [{ id: 'host', name: 'Host', connected: true }, null, null, null],
  houseRules: { speeding: true, wildCenter: true, exactFinish: true, placements: true },
};

function RulesLobby({ view = room }) {
  const lobbyRules = useLobbyRules(view, true, () => {});
  return <Lobby room={view} playerId="host" onAction={() => {}} {...lobbyRules} />;
}

const dialogPrototype = HTMLDialogElement.prototype;
const { showModal, close } = dialogPrototype;
beforeEach(() => {
  dialogPrototype.showModal = function () { this.setAttribute('open', ''); };
  dialogPrototype.close = function () { this.removeAttribute('open'); };
});

afterEach(() => {
  dialogPrototype.showModal = showModal;
  dialogPrototype.close = close;
});

test('a host can enable house rules and sees the race disclosure only when applicable', () => {
  function Host() {
    const [selected, setSelected] = useState({});
    return <HouseRulesOptions selected={selected} onToggle={(key) => setSelected((current) => ({ ...current, [key]: !current[key] }))} />;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit rules' }));
  const dialog = within(screen.getByRole('dialog', { name: 'House rules' }));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Must capture' }));
  expect(dialog.queryByText(/doesn’t count for Luckiest/)).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Pity spawn' }));
  expect(dialog.getByText(/doesn’t count for Luckiest/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Pity spawn' }));
  expect(dialog.queryByText(/doesn’t count for Luckiest/)).not.toBeInTheDocument();
});

test('a non-host can see rule descriptions, but cannot change any setting', () => {
  render(<HouseRulesOptions selected={{ wildCenter: true }} />);
  fireEvent.click(screen.getByRole('button', { name: 'View rules' }));
  const wildCenter = screen.getByRole('checkbox', { name: 'Wild center' });
  expect(wildCenter).toBeChecked();
  expect(wildCenter).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Must capture' })).toBeDisabled();
  expect(screen.getByText('If you can capture, you must choose a capture.')).toBeVisible();
});

test('the closed editor summary uses the short notice only for rules that affect luck races', () => {
  const { rerender } = render(<HouseRulesOptions selected={{ speeding: true, wildCenter: true, exactFinish: true }} />);
  expect(screen.getByText('Speeding · Wild center · Exact finish')).toBeVisible();
  expect(screen.getByText('No luck races')).toBeVisible();
  expect(screen.queryByText(/doesn’t count for Luckiest/)).not.toBeInTheDocument();
  rerender(<HouseRulesOptions selected={{ wildCenter: true }} />);
  expect(screen.queryByText('No luck races')).not.toBeInTheDocument();
});

test('the lobby places the summary directly after the seats', () => {
  const { container } = render(<RulesLobby />);
  const summary = screen.getByRole('button', { name: 'Edit rules' }).closest('section');
  expect(summary.previousElementSibling).toBe(container.querySelector('.lobby-table > .seats'));
  expect(container.querySelector('.lobby-controls')).not.toContainElement(summary);
});

test.each([390, 820])('%ipx portrait shows one rules summary instead of inline lobby settings', (width) => {
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === '(width < 901px) and (orientation: portrait)' && width < 901 });
  try {
    render(<RulesLobby />);
    const summary = screen.getByRole('region', { name: 'Rules' });
    const { getByText } = within(summary);
    expect(getByText((_, line) => line.textContent === 'Classic · Free-for-all · 30s/turn', { selector: 'p' })).toBeVisible();
    expect(getByText('4 house rules', { selector: 'p' })).toBeVisible();
    expect(getByText('No luck races', { selector: 'p' })).toBeVisible();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  } finally {
    window.matchMedia = matchMedia;
  }
});

test('play for placements is unavailable in teams and is not counted as active', () => {
  const selected = { exactFinish: true, placements: true };
  const onToggle = jest.fn();
  const { rerender } = render(<>
    <HouseRulesOptions selected={selected} onToggle={onToggle} teams />
    <ActiveRules selected={selected} teams />
  </>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit rules' }));
  const placement = screen.getByRole('checkbox', { name: /Play for placements/ });
  expect(placement).toBeDisabled();
  expect(placement).not.toBeChecked();
  expect(screen.getByText('Not available in Teams 2v2.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Active house rules (1)' })).toBeVisible();
  rerender(<>
    <HouseRulesOptions selected={selected} onToggle={onToggle} />
    <ActiveRules selected={selected} />
  </>);
  expect(screen.getByRole('checkbox', { name: 'Play for placements' })).toBeChecked();
  expect(screen.getByRole('button', { name: 'Active house rules (2)' })).toBeVisible();
});

test('a Teams lobby offers placements until four seats are filled', () => {
  const seats = ['host', 'p2', 'p3', 'p4'].map((id) => ({ id, name: id, connected: true }));
  const view = { ...room, teams: true, seats: [...seats.slice(0, 2), null, null] };
  const { rerender } = render(<RulesLobby view={view} />);
  expect(screen.getByText(/Play for placements/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Edit rules' }));
  expect(screen.getByRole('checkbox', { name: 'Play for placements' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Play for placements' })).toBeEnabled();
  rerender(<RulesLobby view={{ ...view, seats }} />);
  expect(screen.getByRole('checkbox', { name: 'Play for placements' })).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Play for placements' })).toBeDisabled();
});

test('the editor keeps its title, close button and race disclosure outside the scrollable rules', () => {
  const { unmount } = render(<HouseRulesOptions selected={{ speeding: true }} onToggle={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit rules' }));
  const dialog = within(screen.getByRole('dialog', { name: 'House rules' }));
  const list = dialog.getByRole('region', { name: 'House rules' });
  expect(within(list).getByRole('checkbox', { name: 'Speeding' })).toBeChecked();
  expect(list).not.toContainElement(dialog.getByRole('heading'));
  expect(list).not.toContainElement(dialog.getByRole('button', { name: 'Close' }));
  expect(list).not.toContainElement(dialog.getByText(/doesn’t count for Luckiest/));
  unmount();
});
