import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import Shop from './components/Shop';
import Lobby from './components/Lobby';
import Game from './components/Game';
import { SettingsButton } from './components/Settings';
import { ReportModal } from './components/Reports';
import { DialogHost } from './components/Dialog';
import { RacePanels } from './components/Stats';
import * as auth from './net/auth';
import * as net from './net/socket';
import * as netApi from './net/api';
import { getSettings, updateSettings } from './game/settings';
import { ITEMS, canUse, collectible, itemsForSlot, unobtainable } from './game/catalog';
import { setChristmasMusic } from './game/music';
import { LocaleContext } from './i18n';

// CRA resets jest.fn mocks between tests, so plain functions it is
jest.mock('./net/socket', () => ({
  __esModule: true,
  socket: { on: () => {}, off: () => {}, connect: () => {}, disconnect: () => {} },
  request: () => Promise.resolve({}),
}));
jest.mock('./net/api', () => ({
  __esModule: true,
  api: (path) => path === '/shop' ? new Promise(() => {}) : Promise.resolve(path === '/reports' ? { reports: [{ id: 1, kind: 'bug', status: 'open', text: 'Example report', createdAt: Date.now() }] } : { discord: false }),
  post: () => Promise.resolve({}),
  setToken: () => {},
}));
jest.mock('./net/auth', () => ({
  __esModule: true,
  bootstrapAuth: () =>
    Promise.resolve({
      profile: {
        id: 'u1',
        name: 'Tester',
        coins: 300,
        level: 1,
        into: 0,
        need: 200,
        equipped: { marble: 'marble.classic', board: 'board.oak', dice: 'dice.ivory', nameplate: 'plate.basic' },
        inventory: [],
        pity: {},
        daily: { available: true, streak: 1, reward: 60 },
      },
    }),
  startDiscordLogin: () => Promise.resolve(),
  onPreviewMode: () => () => {},
}));
jest.mock('./three/Scene', () => () => null);
jest.mock('./game/music', () => ({ startMusic: () => {}, setChristmasMusic: jest.fn() }));

test('the hidden house-rules route previews both roles and the match without a server session', () => {
  const url = window.location.href;
  const bootstrap = jest.spyOn(auth, 'bootstrapAuth');
  const connect = jest.spyOn(net.socket, 'connect');
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.setAttribute('open', ''); };
  proto.close = function () { this.removeAttribute('open'); };
  const robots = document.createElement('meta');
  robots.name = 'robots';
  robots.content = 'index';
  document.head.append(robots);
  window.history.replaceState(null, '', '/preview/house-rules?lang=en');
  const { unmount } = render(<App />);
  try {
    expect(screen.getByRole('group', { name: 'House rules preview' })).toBeVisible();
    expect(robots).toHaveAttribute('content', 'noindex');
    fireEvent.click(screen.getByRole('button', { name: 'Edit rules' }));
    const speeding = screen.getByRole('checkbox', { name: 'Speeding' });
    expect(speeding).toBeChecked();
    fireEvent.click(speeding);
    expect(speeding).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const readOnly = screen.getByRole('button', { name: 'Read-only' });
    fireEvent.click(readOnly);
    expect(readOnly).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'View rules' }));
    expect(screen.getByRole('checkbox', { name: 'Speeding' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Speeding' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Active house rules (3)' }));
    const active = within(screen.getByRole('dialog', { name: 'Active house rules' }));
    expect(active.queryByText('Speeding')).not.toBeInTheDocument();
    expect(active.getByText('Play for placements')).toBeVisible();
    fireEvent.click(active.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to lobby' }));
    expect(screen.getByRole('button', { name: 'View rules' })).toBeVisible();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  } finally {
    unmount();
    robots.remove();
    proto.showModal = showModal;
    proto.close = close;
    window.history.replaceState(null, '', url);
    bootstrap.mockRestore();
    connect.mockRestore();
  }
});

test.each([
  ['', 'Edit rules'],
  ['&role=player', 'View rules'],
  ['&stage=game', 'Active house rules (4)'],
])('the house-rules preview supports chrome=0%s', (options, button) => {
  const url = window.location.href;
  window.history.replaceState(null, '', `/preview/house-rules?chrome=0&lang=en${options}`);
  try {
    render(<App />);
    expect(screen.queryByRole('group', { name: 'House rules preview' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: button })).toBeVisible();
  } finally {
    window.history.replaceState(null, '', url);
  }
});

test('the opt-in nameplate catalog previews every cosmetic without opening a match', () => {
  const url = window.location.href;
  window.history.replaceState(null, '', '/preview/house-rules?plates=catalog');
  try {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Nameplate catalog' })).toBeVisible();
    const count = Object.values(ITEMS).filter((item) => item.slot === 'nameplate').length;
    expect(screen.getAllByRole('button', { name: /view the board/i })).toHaveLength(count);
  } finally {
    window.history.replaceState(null, '', url);
  }
});

test('holding Luckiest alone does not unlock the Luckiest set', () => {
  const account = { tags: ['lucky'], inventory: [], lucky: { setOwned: [] } };
  expect(canUse(account, 'dice.lucky')).toBe(false);
  expect(canUse(account, 'marble.lucky')).toBe(false);
  expect(collectible(account).some((item) => item.id === 'dice.lucky')).toBe(false);
  account.lucky.setOwned = ['dice.lucky'];
  expect(canUse(account, 'dice.lucky')).toBe(true);
  expect(collectible(account).some((item) => item.id === 'dice.lucky')).toBe(true);
});

test('race tiles start collapsed and open one race at a time', () => {
  const lucky = { month: '2026-10', monthName: 'October 2026', endsAt: Date.now() + 3 * 86400000, holder: false, best: { rate: 0.2, rolls: 60, sixes: 12 }, leader: { id: 'x', name: 'Rui', rate: 0.25, rolls: 40, sixes: 10 }, monthsWon: 1, setOwned: ['dice.lucky'], set: ['marble.lucky', 'board.lucky', 'dice.lucky', 'plate.lucky', 'fx.lucky', 'trail.lucky'], minRolls: 30, expectedRate: 1 / 6 };
  const unlucky = { ...lucky, best: { rate: 0.1, rolls: 40, sixes: 4 }, leader: { id: 'y', name: 'Ana', rate: 0.05, rolls: 40, sixes: 2 }, monthsWon: 2, setOwned: [] };
  const { container, rerender } = render(<RacePanels lucky={lucky} unlucky={unlucky} />);
  expect(container.querySelector('.profile-lucky-details')).toBeNull();
  expect(screen.getByText('20.0%')).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: "Your best six rate against this month's leader" })).toHaveAttribute('aria-valuenow', '80');
  fireEvent.click(container.querySelector('.race-tile.lucky'));
  expect(screen.getByText('5.0% behind Rui')).toBeInTheDocument();
  expect(screen.getByText('1 / 6 collected')).toBeInTheDocument();
  fireEvent.click(container.querySelector('.race-tile.unlucky'));
  expect(screen.queryByText('5.0% behind Rui')).toBeNull();
  expect(screen.getByText('Months lost')).toBeInTheDocument();
  fireEvent.click(container.querySelector('.race-tile.unlucky'));
  expect(container.querySelector('.profile-lucky-details')).toBeNull();
  rerender(<RacePanels lucky={{ ...lucky, best: null, leader: null }} />);
  expect(screen.getByText('Not in yet')).toBeInTheDocument();
});

test('locker lists ordinary rarities before Luckiest, Unluckiest, Supporter, Haunted, Jolly, Beta, Ants and Dev', () => {
  const tiers = ['default', 'common', 'rare', 'epic', 'legendary', 'mythic', 'lucky', 'unlucky', 'supporter', 'halloween', 'christmas', 'ants', 'beta', 'dev'];
  for (const slot of ['marble', 'board', 'dice', 'nameplate', 'fx', 'trail']) {
    const order = itemsForSlot(slot).map((item) => item.tag || item.rarity);
    expect(order).toEqual([...order].sort((a, b) => tiers.indexOf(a) - tiers.indexOf(b)));
  }
});

test('Supporter pack does not unlock until the profile carries a verified tag', async () => {
  const account = { name: 'Tester', coins: 300, pity: {}, tags: [], inventory: [], discordLinked: false };
  expect(canUse(account, 'marble.supporter')).toBe(false);
  const { rerender } = render(<Shop account={account} onClose={() => {}} onProfile={() => {}} onEquip={() => {}} notify={() => {}} />);
  expect(document.querySelector('.item-grid.featured').compareDocumentPosition(document.querySelector('.pack-shelf')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Supporter Pack, $5.99' }));
  expect(screen.getByRole('button', { name: /Discord checkout coming soon/i })).toBeDisabled();
  expect(screen.getByText(/from the bottom of my heart/i)).toBeInTheDocument();
  expect(screen.getByText('- Ryan :)')).toHaveClass('supporter-signature');
  expect(screen.getByText('- Ryan :)').closest('.supporter-actions')).toContainElement(screen.getByRole('button', { name: /Discord checkout coming soon/i }));
  expect(screen.getAllByLabelText(/Tideglass marble and Beacon die/i)[0]).toHaveAttribute('width', '680');
  rerender(<Shop account={{ ...account, tags: ['supporter'] }} onClose={() => {}} onProfile={() => {}} onEquip={() => {}} notify={() => {}} />);
  expect(canUse({ ...account, tags: ['supporter'] }, 'marble.supporter')).toBe(true);
  expect(screen.getByText(/your Supporter set is waiting/i)).toBeInTheDocument();
});

test('Halloween Pack only sits on the shop shelf in October', () => {
  const account = { name: 'Tester', coins: 300, pity: {}, tags: [], inventory: [], discordLinked: false };
  expect(canUse(account, 'marble.halloween')).toBe(false);
  expect(canUse({ ...account, tags: ['halloween'] }, 'dice.halloween')).toBe(true);
  expect(canUse({ ...account, tags: ['supporter'] }, 'dice.halloween')).toBe(false);
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-15T12:00:00Z'));
  try {
    const { unmount } = render(<Shop account={account} onClose={() => {}} onProfile={() => {}} onEquip={() => {}} notify={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Halloween Pack, $3.99' }));
    expect(document.querySelector('.pack-sheet .halloween-ribbon')).toHaveTextContent('Only available in October!');
    expect(screen.getByText('$3.99 USD · one time')).toBeInTheDocument();
    expect(screen.getByText('Crystal Ball')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    unmount();
    now.mockReturnValue(Date.parse('2026-11-02T12:00:00Z'));
    render(<Shop account={account} onClose={() => {}} onProfile={() => {}} onEquip={() => {}} notify={() => {}} />);
    expect(screen.getByRole('button', { name: 'Supporter Pack, $5.99' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Halloween Pack/ })).not.toBeInTheDocument();
    expect(unobtainable(ITEMS['marble.halloween'])).toBe(true);
  } finally {
    now.mockRestore();
  }
});

test('Christmas Pack previews all six items and the Jolly badge in December and hides the card outside December', () => {
  const account = { name: 'Tester', coins: 300, pity: {}, tags: [], inventory: [], discordLinked: false };
  const shop = <Shop account={account} onClose={() => {}} onProfile={() => {}} onEquip={() => {}} notify={() => {}} />;
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T23:59:59Z'));
  try {
    const { rerender } = render(shop);
    expect(screen.queryByRole('button', { name: /Christmas Pack/ })).not.toBeInTheDocument();
    now.mockReturnValue(Date.parse('2026-12-01T00:00:00Z'));
    rerender(<Shop {...shop.props} account={{ ...account }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Christmas Pack, $3.99' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Christmas Pack' }));
    const artwork = sheet.getByLabelText('A Hand-Knit marble and Pom Pom die floating above a tartan pedestal');
    expect(artwork).toHaveAttribute('src', '/christmas-pack.mp4');
    expect(artwork).toHaveAttribute('poster', '/christmas-pack-still.png');
    expect(artwork).toHaveAttribute('loop');
    expect(sheet.getByText('Only available in December!')).toBeInTheDocument();
    expect(sheet.getByText(/A permanent Jolly badge/)).toBeInTheDocument();
    for (const name of ['Hand-Knit', 'Ugly Sweater', 'Pom Pom', 'Monogram', 'Snag', 'Loose Thread']) {
      expect(sheet.getByRole('button', { name: `Preview ${name}` })).toBeInTheDocument();
    }
    expect(sheet.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    fireEvent.click(sheet.getByRole('button', { name: 'Close' }));
    now.mockReturnValue(Date.parse('2027-01-01T00:00:00Z'));
    rerender(<Shop {...shop.props} account={{ ...account, tags: ['christmas'] }} />);
    expect(screen.queryByRole('button', { name: /Christmas Pack/ })).not.toBeInTheDocument();
    expect(canUse({ ...account, tags: ['christmas'] }, 'plate.christmas')).toBe(true);
  } finally {
    now.mockRestore();
  }
});

test('the Christmas shop localizes its copy, artwork and item preview labels', () => {
  const account = { name: 'Tester', coins: 300, pity: {}, tags: [], inventory: [], discordLinked: false };
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T00:00:00Z'));
  try {
    render(
      <LocaleContext.Provider value="es">
        <Shop account={account} onClose={() => {}} onProfile={() => {}} onEquip={() => {}} notify={() => {}} />
      </LocaleContext.Provider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Paquete de Navidad, $3.99' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Paquete de Navidad' }));
    expect(sheet.getByText('¡Disponible solo en diciembre!')).toBeInTheDocument();
    expect(sheet.getByText('$3.99 USD · pago único')).toBeInTheDocument();
    expect(sheet.getByLabelText('Una canica Hand-Knit y un dado Pom Pom flotando sobre un pedestal de tartán')).toHaveAttribute('src', '/christmas-pack.mp4');
    expect(sheet.getByRole('button', { name: 'Vista previa de Hand-Knit' })).toHaveTextContent('Canica');
    expect(sheet.getByText(/Gracias por pasar diciembre aquí/)).toBeInTheDocument();
  } finally {
    now.mockRestore();
  }
});

test('Discord lobby keeps seats and controls in a fitted two-column panel', () => {
  const onReport = jest.fn();
  const room = { activity: true, code: 'DEMO', hostId: 'p1', seats: [{ id: 'p1', name: 'Host', connected: true }, { id: 'p2', name: 'Guest', connected: true }, null, null], spectators: [], swapOffers: [], teams: false, variant: 'classic', turnSeconds: 30 };
  const { container } = render(<Lobby room={room} playerId="p1" onAction={() => {}} onLeave={null} onReport={onReport} />);
  const panel = container.querySelector('.activity-lobby');
  expect(container.querySelector('.activity-lobby-screen')).toBeInTheDocument();
  expect(panel.querySelector('.lobby-table .seats')).toBeInTheDocument();
  expect(panel.querySelector('.lobby-controls')).toContainElement(screen.getByRole('button', { name: 'Start game' }));
  expect(panel.querySelector('.lobby-controls')).toContainElement(screen.getByRole('slider', { name: 'Turn timer' }));
  expect(screen.getByRole('button', { name: 'Report & ideas' })).toHaveClass('home-report');
  fireEvent.click(screen.getByRole('button', { name: 'Report & ideas' }));
  expect(onReport).toHaveBeenCalledTimes(1);
});

test('end-game player markers have both colors and open the other player card', () => {
  const onPlayerStats = jest.fn();
  const room = { activity: true, code: 'TEST', hostId: 'p1', spectators: [], seats: [{ id: 'p1', name: 'Ana', userId: 'a', connected: true }, { id: 'p2', name: 'Rui', userId: 'b', connected: true }, null, null], game: {
    phase: 'over', mode: 'solo', turn: 0, active: [0, 1], winners: [1], marbles: [[], [], [], []], log: [], rewards: {},
  } };
  const { container } = render(<Game room={room} playerId="p1" onAction={() => {}} onPlayerStats={onPlayerStats} onShop={() => {}} onResetView={() => {}} />);
  const row = container.querySelector('.win-player:not(.quiet)');
  expect(container.querySelector('.activity-win-card .win-social')).toContainElement(row);
  expect(container.querySelector('.activity-win-card .win-actions')).toContainElement(screen.getByRole('button', { name: 'Play again' }));
  expect(row.style.getPropertyValue('--seat')).toBe('#2f7de1');
  expect(row.style.getPropertyValue('--seat-light')).toBe('#8cc2ff');
  fireEvent.click(row);
  expect(onPlayerStats).toHaveBeenCalledWith(room.seats[1]);
});

test('in-game reporting lives in Settings', () => {
  const onReport = jest.fn();
  render(<SettingsButton onReport={onReport} />);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Report & ideas' }));
  expect(onReport).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
});

test('phone game menu closes before opening Settings', () => {
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query.startsWith('(max-width: 620px)') });
  try {
    const onAction = jest.fn();
    const room = { code: 'T', hostId: 'p1', seats: [{ id: 'p1', name: 'Ana', connected: true }, { id: 'p2', name: 'Rui', connected: true }, null, null], game: {
      phase: 'roll', mode: 'solo', turn: 0, active: [0, 1], marbles: [[], [], [], []], log: [],
    } };
    function GameWithReports() {
      const [reportOpen, setReportOpen] = useState(false);
      return (
        <>
          <Game room={room} playerId="p1" onAction={onAction} onResetView={() => {}} onReport={() => setReportOpen(true)} />
          {reportOpen && <ReportModal onClose={() => setReportOpen(false)} reports={[]} />}
        </>
      );
    }
    render(<GameWithReports />);
    const menu = screen.getByRole('button', { name: 'Menu, chat and emotes' });
    menu.focus();
    fireEvent.click(menu);
    expect(screen.getByRole('dialog', { name: 'Game menu' })).toBeInTheDocument();
    const settings = screen.getByRole('button', { name: 'Settings' });
    settings.focus();
    fireEvent.click(settings);
    expect(screen.queryByRole('dialog', { name: 'Game menu' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeVisible();
    fireEvent.keyDown(document.activeElement, { key: ' ' });
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(menu).toHaveFocus();

    fireEvent.click(menu);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report & ideas' }));
    expect(screen.getByRole('radio', { name: 'Found a bug' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /report/i })).not.toBeInTheDocument();
    fireEvent.keyDown(document.activeElement, { key: ' ' });
    expect(onAction).not.toHaveBeenCalled();
    expect(menu).toHaveFocus();
  } finally {
    window.matchMedia = matchMedia;
  }
});

test('Round the table mounts Settings where the active seat rotation applies', () => {
  const room = { code: 'LOCAL', local: true, table: true, hostId: 'p2', seats: [{ id: 'p1', name: 'Ana', connected: true }, { id: 'p2', name: 'Rui', connected: true }, null, null], game: {
    phase: 'roll', mode: 'solo', turn: 1, active: [0, 1], marbles: [[], [], [], []], log: [],
  } };
  render(<div className="app"><Game room={room} playerId="p2" onAction={() => {}} onResetView={() => {}} /></div>);
  expect(document.body).toHaveAttribute('data-table-side', 'right');
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('dialog', { name: 'Settings' }).closest('.modal-backdrop').parentElement).toBe(document.body);
});

test('Discord host can end a game after confirmation while guests cannot', async () => {
  const onAction = jest.fn();
  const onReport = jest.fn();
  const room = { activity: true, code: 'TEST', hostId: 'p1', seats: [{ id: 'p1', name: 'Ana', connected: true }, { id: 'p2', name: 'Rui', connected: true }, null, null], spectators: [], game: {
    phase: 'roll', mode: 'solo', turn: 0, active: [0, 1], marbles: [[], [], [], []], log: [],
  } };
  const { rerender } = render(<><Game room={room} playerId="p1" onAction={onAction} onReport={onReport} onResetView={() => {}} /><DialogHost /></>);
  expect(screen.queryByRole('button', { name: 'Report a bug or suggest a feature' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Report & ideas' }));
  expect(onReport).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'End game for everyone' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Everyone returns to the lobby');
  fireEvent.click(screen.getByRole('button', { name: 'Keep playing' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'End game for everyone' }));
  fireEvent.click(screen.getByRole('button', { name: 'End game' }));
  await waitFor(() => expect(onAction).toHaveBeenCalledWith('game:endTable'));
  expect(onAction).toHaveBeenCalledTimes(1);
  rerender(<><Game room={room} playerId="p2" onAction={onAction} onResetView={() => {}} /><DialogHost /></>);
  expect(screen.queryByRole('button', { name: 'End game for everyone' })).not.toBeInTheDocument();
});

test('hidden tab titles the game Your turn until the turn passes', () => {
  let hiddenNow = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hiddenNow });
  const room = { code: 'T', hostId: 'p2', spectators: [], seats: [{ id: 'p1', name: 'Ana', connected: true }, { id: 'p2', name: 'Rui', connected: true }, null, null], game: {
    phase: 'roll', mode: 'solo', turn: 0, active: [0, 1], marbles: [[], [], [], []], log: [],
  } };
  const { rerender } = render(<Game room={room} playerId="p1" onAction={() => {}} onResetView={() => {}} />);
  expect(document.title).toBe('Marralhinha Online');
  hiddenNow = true;
  fireEvent(document, new Event('visibilitychange'));
  expect(document.title).toBe('Your turn · Marralhinha Online');
  rerender(<Game room={{ ...room, game: { ...room.game, turn: 1 } }} playerId="p1" onAction={() => {}} onResetView={() => {}} />);
  expect(document.title).toBe('Marralhinha Online');
  delete document.hidden;
});

test('Space on the in-game language selector keeps its default action without rolling', () => {
  const onAction = jest.fn();
  const room = { activity: true, code: 'TEST', hostId: 'p1', spectators: [], seats: [{ id: 'p1', name: 'Ana', connected: true }, { id: 'p2', name: 'Rui', connected: true }, null, null], game: {
    phase: 'roll', mode: 'solo', turn: 0, active: [0, 1], marbles: [[], [], [], []], log: [],
  } };
  render(<Game room={room} playerId="p1" onAction={onAction} onResetView={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const language = screen.getByRole('combobox', { name: 'Language' });
  const defaultAllowed = fireEvent.keyDown(language, { key: ' ' });
  expect(onAction).not.toHaveBeenCalled();
  expect(defaultAllowed).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.keyDown(document.body, { key: ' ' });
  expect(onAction).toHaveBeenCalledTimes(1);
  expect(onAction).toHaveBeenCalledWith('game:roll');
});

test('signs in as a guest and renders the home screen with the account bar', async () => {
  render(<App />);
  expect(await screen.findByRole('button', { name: /vs\. bots/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Local' })).toBeInTheDocument();
  expect(screen.getByLabelText(/room code/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /shop/i })).toBeInTheDocument();
  expect(screen.getByText('Tester')).toBeInTheDocument();
  const languages = screen.getByRole('dialog', { name: 'Choose your language' });
  expect(languages).toBeInTheDocument();
  fireEvent.keyDown(languages, { key: 'Escape' });
  expect(document.querySelector('.account-actions .report-btn')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Report & ideas' }));
  expect(screen.getByRole('dialog', { name: /report/i })).toBeInTheDocument();
  expect(await screen.findByText('Example report')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Found a bug' })).toHaveFocus();
});

test('Christmas preview styles the home screen only', async () => {
  const url = window.location.href;
  window.history.replaceState(null, '', '?christmas=on');
  try {
    render(<App />);
    const local = await screen.findByRole('button', { name: 'Local' });
    expect(screen.getByTestId('christmas-home')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-return')).not.toBeInTheDocument();
    fireEvent.click(local);
    expect(await screen.findByText('Pass & play')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-home')).not.toBeInTheDocument();
    const departure = screen.getByTestId('christmas-departure');
    expect(departure).toHaveAttribute('aria-hidden', 'true');
    fireEvent.animationEnd(departure);
    expect(screen.queryByTestId('christmas-departure')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start game' }));
    expect(screen.queryByRole('button', { name: 'Start game' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('christmas-departure')).not.toBeInTheDocument();
    expect(setChristmasMusic).toHaveBeenLastCalledWith(true);
  } finally {
    window.history.replaceState(null, '', url);
  }
});

test('the wipe goes forward into the online lobby and reverses on leaving', async () => {
  const url = window.location.href;
  const on = jest.spyOn(net.socket, 'on');
  const request = jest.spyOn(net, 'request').mockImplementation(async (event) =>
    event === 'room:create' ? { code: 'DEMO', playerId: 'p1' } : {});
  const dispatch = (event, data) => act(() => on.mock.calls.find(([name]) => name === event)[1](data));
  window.history.replaceState(null, '', '?christmas=on');
  try {
    render(<App />);
    const createRoom = await screen.findByRole('button', { name: 'Create a room for friends' });
    dispatch('connect');
    fireEvent.click(createRoom);
    await waitFor(() => expect(request).toHaveBeenCalledWith('room:create', expect.any(Object)));
    expect(screen.getByTestId('christmas-home')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-departure')).not.toBeInTheDocument();
    dispatch('room:state', {
      code: 'DEMO', hostId: 'p1', seats: [{ id: 'p1', name: 'Tester', connected: true }, null, null, null],
      spectators: [], swapOffers: [], teams: false, variant: 'classic', turnSeconds: 30, game: null,
    });
    expect(await screen.findByText('DEMO')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-home')).not.toBeInTheDocument();
    expect(screen.getByTestId('christmas-departure')).toBeInTheDocument();
    fireEvent.animationEnd(screen.getByTestId('christmas-departure'));
    expect(window.location.search).toBe('?room=DEMO&christmas=on');
    act(() => window.dispatchEvent(new Event('focus')));
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    expect(request).toHaveBeenCalledWith('room:leave');
    expect(screen.getByText('DEMO')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-home')).not.toBeInTheDocument();
    expect(screen.getByTestId('christmas-return')).toHaveClass('xmas-return');
    fireEvent.animationEnd(screen.getByTestId('christmas-return'));
    expect(screen.queryByText('DEMO')).not.toBeInTheDocument();
    expect(screen.getByTestId('christmas-home')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-return')).not.toBeInTheDocument();
  } finally {
    on.mockRestore();
    request.mockRestore();
    localStorage.removeItem('marralhinha:room');
    window.history.replaceState(null, '', url);
  }
});

test('going between regular Home and the local lobby does not play a Christmas wipe', async () => {
  const url = window.location.href;
  window.history.replaceState(null, '', '?christmas=off');
  try {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Local' }));
    expect(await screen.findByText('Pass & play')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-departure')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Local' })).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-return')).not.toBeInTheDocument();
  } finally {
    window.history.replaceState(null, '', url);
  }
});

test('going back from the local lobby plays the return wipe before showing Christmas Home', async () => {
  const url = window.location.href;
  window.history.replaceState(null, '', '?christmas=on');
  try {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Local' }));
    fireEvent.animationEnd(screen.getByTestId('christmas-departure'));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Pass & play')).toBeInTheDocument();
    fireEvent.animationEnd(screen.getByTestId('christmas-return'));
    expect(screen.getByTestId('christmas-home')).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-return')).not.toBeInTheDocument();
  } finally {
    window.history.replaceState(null, '', url);
  }
});

test('Christmas switches on and off at UTC midnight without reloading', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T23:59:59Z'));
  try {
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Local' })).toBeInTheDocument();
    expect(screen.queryByTestId('christmas-home')).not.toBeInTheDocument();
    expect(setChristmasMusic).toHaveBeenLastCalledWith(false);
    now.mockReturnValue(Date.parse('2026-12-01T00:00:00Z'));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(screen.getByTestId('christmas-home')).toBeInTheDocument();
    expect(setChristmasMusic).toHaveBeenLastCalledWith(true);
    now.mockReturnValue(Date.parse('2027-01-01T00:00:00Z'));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.queryByTestId('christmas-home')).not.toBeInTheDocument();
    expect(setChristmasMusic).toHaveBeenLastCalledWith(false);
  } finally {
    now.mockRestore();
  }
});

test('a pass & play reload skips the first-launch language prompt', async () => {
  const url = window.location.href;
  window.history.replaceState(null, '', '?local');
  try {
    render(<App />);
    expect(await screen.findByText('Pass & play')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Choose your language' })).not.toBeInTheDocument();
  } finally {
    window.history.replaceState(null, '', url);
  }
});

test.each(['lucky', 'unlucky'])('the %s reward is reachable before the first-launch language picker', async (race) => {
  const { profile } = await auth.bootstrapAuth();
  const reward = {
    pending: [{ month: '2026-10', granted: true }],
    set: [`plate.${race}`],
    setOwned: [],
  };
  const bootstrap = jest.spyOn(auth, 'bootstrapAuth').mockResolvedValueOnce({ profile: { ...profile, [race]: reward } });
  const { language, languagePromptSeen } = getSettings();
  updateSettings({ language: null, languagePromptSeen: false });
  const { unmount } = render(<App />);
  try {
    const claim = await screen.findByRole('dialog', { name: /pick your .* reward/i });
    expect(screen.queryByRole('dialog', { name: 'Choose your language' })).not.toBeInTheDocument();
    const later = within(claim).getByRole('button', { name: 'Later' });
    later.focus();
    expect(later).toHaveFocus();
    fireEvent.click(later);
    expect(screen.getByRole('dialog', { name: 'Choose your language' })).toHaveFocus();
  } finally {
    unmount();
    updateSettings({ language, languagePromptSeen });
    bootstrap.mockRestore();
  }
});

test('Discord accounts skip the first-launch prompt and use the language saved on the account', async () => {
  const { profile } = await auth.bootstrapAuth();
  const bootstrap = jest.spyOn(auth, 'bootstrapAuth').mockResolvedValueOnce({ profile: { ...profile, discordLinked: true, language: 'tr' } });
  const saved = getSettings();
  updateSettings({ language: null, languagePromptSeen: false });
  const { unmount } = render(<App />);
  try {
    await waitFor(() => expect(getSettings().language).toBe('tr'));
    expect(screen.queryByRole('dialog', { name: /language|dil/i })).not.toBeInTheDocument();
  } finally {
    unmount();
    updateSettings({ language: saved.language, languagePromptSeen: saved.languagePromptSeen });
    bootstrap.mockRestore();
  }
});

test('a language picked on this device is saved to the account', async () => {
  const post = jest.spyOn(netApi, 'post');
  const saved = getSettings();
  updateSettings({ language: null, languagePromptSeen: true });
  const { unmount } = render(<App />);
  try {
    await screen.findByText('Tester');
    expect(post).not.toHaveBeenCalledWith('/me/language', expect.anything());
    act(() => updateSettings({ language: 'es' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/me/language', { language: 'es' }));
    act(() => updateSettings({ language: null }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/me/language', { language: 'auto' }));
  } finally {
    unmount();
    updateSettings({ language: saved.language, languagePromptSeen: saved.languagePromptSeen });
    post.mockRestore();
  }
});
