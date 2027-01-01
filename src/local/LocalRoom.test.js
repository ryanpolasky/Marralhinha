import { LocalRoom, loadLocal, loadLocalLobby, savedGameExists, savedGameAt, discardSavedGame } from './LocalRoom';
import { updateSettings } from '../game/settings';
import cosmetics from '../shared/cosmetics.json';
import rules from '../shared/rules';
import { simulateHouseRules, playToEnd } from '../../server/game/simulateHouseRules.cjs';

beforeEach(() => localStorage.clear());

test('fresh local lobbies use saved rules while saved setups take precedence and the clock stays off', () => {
  const defaults = { variant: 'blitz', teams: true, turnSeconds: 45, houseRules: { wildCenter: true } };
  updateSettings({ defaultRules: defaults });
  try {
    expect(new LocalRoom().view()).toMatchObject({ ...defaults, turnSeconds: null });
    expect(new LocalRoom({ variant: 'classic' }).view()).toMatchObject({
      variant: 'classic', teams: false, turnSeconds: null, houseRules: {},
    });
    updateSettings({ defaultRules: { variant: 'constructor', teams: 'true', houseRules: { unknown: true } } });
    expect(new LocalRoom().view()).toMatchObject({ variant: 'classic', teams: false, houseRules: {} });
  } finally {
    updateSettings({ defaultRules: null });
  }
  expect(new LocalRoom().view()).toMatchObject({ variant: 'classic', teams: false, houseRules: {} });
});

test('local bots use distinct droppable marble skins and avoid the equipped marble', () => {
  const room = new LocalRoom();
  const marbleAt = (seat) => room.view().seats[seat]?.cosmetics?.marble;
  room.setSkin({ marble: 'marble.gloss' });
  expect(marbleAt(1)).toBeUndefined();
  [1, 2, 3].forEach((seat) => room.action('local:seat', { seat, kind: 'bot' }));
  expect(new Set([0, 1, 2, 3].map(marbleAt)).size).toBe(4);
  [1, 2, 3].forEach((seat) => {
    const item = cosmetics.items.find((entry) => entry.id === marbleAt(seat));
    expect(item.slot).toBe('marble');
    expect(['common', 'rare']).toContain(item.rarity);
    expect(item.tag).toBeFalsy();
    expect(item.unobtainable).toBeFalsy();
  });
  const [first, second, third] = [1, 2, 3].map(marbleAt);
  room.setSkin({ marble: first });
  expect(new Set([0, 1, 2, 3].map(marbleAt)).size).toBe(4);
  expect([2, 3].map(marbleAt)).toEqual([second, third]);
});

test('the local bot scheduler finishes seeded games across all house-rule combinations', () => {
  let scheduled;
  const schedule = jest.spyOn(global, 'setTimeout').mockImplementation((fn) => { scheduled = fn; return 1; });
  const cancel = jest.spyOn(global, 'clearTimeout').mockImplementation(() => { scheduled = null; });
  const persist = jest.spyOn(LocalRoom.prototype, 'persist').mockImplementation(() => {});
  const random = jest.spyOn(Math, 'random');
  try {
    const result = simulateHouseRules(({ seats, options, random: rng }) => {
      random.mockImplementation(rng);
      // Only saved games can be all bots; the ordinary lobby requires a human to start.
      const game = rules.createGame(seats, options);
      const room = new LocalRoom({ ...options, seats, game });
      try {
        return playToEnd(game, () => {
          if (!scheduled) throw new Error('local bot timer was not scheduled');
          scheduled();
        });
      } finally {
        room.dispose();
        random.mockClear();
        schedule.mockClear();
        cancel.mockClear();
        persist.mockClear();
      }
    });
    console.info(JSON.stringify(result));
  } finally {
    jest.restoreAllMocks();
  }
});

test('placements fast-finishes the remaining bots after the last human places', () => {
  const room = new LocalRoom();
  try {
    room.action('local:seat', { seat: 2, kind: 'bot' });
    room.action('local:seat', { seat: 1, kind: 'bot' });
    room.action('lobby:houseRule', { key: 'placements', enabled: true });
    room.action('game:start');
    const { game } = room;
    const spec = rules.specOf(game);
    game.turn = 0;
    game.marbles[0] = [
      { zone: 'track', idx: rules.idxOf(0, spec.lastTrack, spec) },
      ...Array.from({ length: spec.marbles - 1 }, (_, i) => ({ zone: 'home', slot: i + 1 })),
    ];
    rules.roll(game, () => 1);
    room.action('game:move', { moveId: game.legalMoves[0].id });
    expect(game.phase).toBe('over');
    expect(game.winners).toEqual([0]);
    expect(game.placements[0]).toBe(0);
    expect([...game.placements].sort()).toEqual([0, 1, 2]);
    expect(loadLocal().game.placements).toEqual(game.placements);
  } finally {
    room.dispose();
  }
});

function playOut(room) {
  for (let i = 0; i < 20000 && room.game.phase !== 'over'; i++) {
    const { game } = room;
    if (game.phase === 'roll') room.action('game:roll');
    else room.action('game:move', { moveId: game.legalMoves[0].id });
  }
}

test('two humans can play a full game and the view follows the active player', () => {
  const room = new LocalRoom();
  room.action('game:start');
  const first = room.view();
  expect(first.local).toBe(true);
  expect(first.seats[first.game.turn].id).toBe(first.activePlayerId);
  playOut(room);
  const done = room.view();
  expect(done.game.phase).toBe('over');
  expect(done.seats[done.game.winners[0]].id).toBe(done.activePlayerId);
  expect(done.game.rewards).toBeUndefined();
});

test('refuses to start without two seats or a human', () => {
  const room = new LocalRoom();
  room.action('local:seat', { seat: 2, kind: 'empty' });
  expect(() => room.action('game:start')).toThrow(/at least 2/);
  room.action('local:seat', { seat: 2, kind: 'bot' });
  room.action('local:seat', { seat: 0, kind: 'bot' });
  expect(() => room.action('game:start')).toThrow(/Seat at least one human/);
});

test('a bot starter still puts a human board on the local table', () => {
  const random = jest.spyOn(Math, 'random').mockReturnValue(0);
  const room = new LocalRoom();
  try {
    room.action('local:seat', { seat: 0, kind: 'bot' });
    room.action('game:start');
    expect(room.seats[room.game.turn].isBot).toBe(true);
    expect(room.game.boardSeat).toBe(2);
  } finally {
    random.mockRestore();
    room.dispose();
  }
});

test('humans cannot act on a bot turn', () => {
  const room = new LocalRoom();
  room.action('local:seat', { seat: 2, kind: 'bot' });
  room.action('game:start');
  while (!room.seats[room.game.turn].isBot) {
    if (room.game.phase === 'roll') room.action('game:roll');
    else room.action('game:move', { moveId: room.game.legalMoves[0].id });
  }
  expect(() => room.action('game:roll')).toThrow(/not your turn/);
  room.dispose();
});

test('saves to localStorage and resumes an unfinished game', () => {
  const room = new LocalRoom();
  room.action('local:rename', { seat: 0, name: 'Ana' });
  room.action('game:start');
  expect(savedGameExists()).toBe(true);
  const saved = loadLocal();
  const resumed = new LocalRoom(saved);
  expect(resumed.seats[0].name).toBe('Ana');
  expect(resumed.game.turn).toBe(room.game.turn);
});

test('reopening a local lobby retains new settings without changing the resumable game', () => {
  const room = new LocalRoom();
  room.action('lobby:houseRule', { key: 'placements', enabled: true });
  room.action('game:start');
  room.dispose();
  const saved = loadLocal();
  const lobby = new LocalRoom(loadLocalLobby());

  lobby.action('lobby:houseRule', { key: 'placements', enabled: false });
  lobby.action('lobby:variant', { variant: 'blitz' });
  lobby.action('lobby:teams', { teams: true });
  lobby.action('local:rename', { seat: 0, name: 'New setup' });
  expect(lobby.view()).toMatchObject({ houseRules: {}, variant: 'blitz', teams: true });
  lobby.dispose();
  expect(loadLocal()).toEqual(saved);

  const reopened = new LocalRoom(loadLocalLobby());
  expect(reopened.view()).toMatchObject({ game: null, houseRules: {}, variant: 'blitz', teams: true });
  expect(reopened.seats[0].name).toBe('New setup');
  const resumed = new LocalRoom(loadLocal());
  expect(resumed.game).toMatchObject({ variant: 'classic', houseRules: { placements: true } });
  expect(resumed.seats[0].name).not.toBe('New setup');
  resumed.persist();
  resumed.dispose();
  expect(loadLocalLobby()).toMatchObject({ variant: 'blitz', houseRules: {}, teams: true });

  reopened.action('game:start');
  expect(loadLocal().game).toMatchObject({ variant: 'blitz', mode: 'solo' });
  expect(loadLocal().game.houseRules).toBeUndefined();
  reopened.dispose();
});

test('saves lobby house rules, the active rules and placement progress with a local game', () => {
  const room = new LocalRoom();
  expect(room.view().houseRules).toEqual({});
  room.action('lobby:houseRule', { key: 'speeding', enabled: true });
  room.action('lobby:houseRule', { key: 'placements', enabled: true });
  expect(loadLocalLobby().houseRules).toEqual({ speeding: true, placements: true });
  room.action('game:start');
  expect(() => room.action('lobby:houseRule', { key: 'speeding', enabled: false })).toThrow(/already started/);
  room.game.turnSixes = 2;
  room.persist();
  const resumed = new LocalRoom(loadLocal());
  expect(resumed.view().game).toMatchObject({ houseRules: { speeding: true, placements: true }, turnSixes: 2, placements: [] });
  resumed.dispose();
  room.dispose();
});

test('allows placements for a Teams lobby that will start as free-for-all', () => {
  const room = new LocalRoom();
  room.action('lobby:teams', { teams: true });
  room.action('lobby:houseRule', { key: 'placements', enabled: true });
  room.action('game:start');
  expect(room.game).toMatchObject({ mode: 'solo', houseRules: { placements: true } });
  room.dispose();
});

test('discarding a saved game keeps the seat setup but drops the game', () => {
  const room = new LocalRoom();
  room.action('local:rename', { seat: 0, name: 'Ana' });
  room.action('game:start');
  expect(savedGameAt()).toBeGreaterThan(0);
  discardSavedGame();
  expect(savedGameExists()).toBe(false);
  expect(loadLocal().seats[0].name).toBe('Ana');
  room.dispose();
});

test('rematch starts a fresh game with the winner first', () => {
  const room = new LocalRoom();
  room.action('game:start');
  playOut(room);
  const winner = room.game.winners[0];
  room.action('game:rematch');
  expect(room.game.phase).toBe('roll');
  expect(room.game.turn).toBe(winner);
});
