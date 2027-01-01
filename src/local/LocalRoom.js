import rules from '../shared/rules';
import bot from '../shared/bot';
import timing from '../shared/timing';
import BOARDS from '../shared/boards.json';
import cosmetics from '../shared/cosmetics.json';
import { NO_MOVES_HOLD_MS } from '../game/moves';
import { getSettings } from '../game/settings';

export const LOCAL_KEY = 'marralhinha:local';
const LOCAL_LOBBY_KEY = 'marralhinha:local-lobby';
export const LOCAL_CODE = 'LOCAL';
const BOT_DELAY_MS = 450;
const BOT_NAMES = ['Rollo', 'Pebbles', 'Dicey', 'Clink'];
const BOT_MARBLES = cosmetics.items.filter((item) =>
  item.slot === 'marble' && ['common', 'rare'].includes(item.rarity) && !item.tag && !item.unobtainable
).map((item) => item.id);

const newId = () => Math.random().toString(36).slice(2, 10);
const human = (n) => ({ id: newId(), name: `Player ${n}`, isBot: false, connected: true });
const botSeat = (seat) => ({ id: newId(), name: BOT_NAMES[seat], isBot: true, connected: true });
const defaultSeats = () => [human(1), null, human(2), null];

function loadSaved(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved && Array.isArray(saved.seats) ? saved : null;
  } catch {
    return null;
  }
}

export const loadLocal = () => loadSaved(LOCAL_KEY);

export function loadLocalLobby() {
  const setup = loadSaved(LOCAL_LOBBY_KEY) || loadLocal();
  return setup && { ...setup, game: null };
}

export const savedGameExists = () => {
  const saved = loadLocal();
  return !!saved?.game && saved.game.phase !== 'over';
};

export const savedGameAt = () => loadLocal()?.savedAt || null;

// Drops the unfinished game but keeps the seat setup for the next lobby
export function discardSavedGame() {
  const saved = loadLocal();
  if (!saved) return;
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...saved, game: null }));
  } catch {}
}

export class LocalRoom {
  constructor(saved = null) {
    const keep = saved || {};
    const setup = saved || getSettings().defaultRules || {};
    this.seats = keep.seats || defaultSeats();
    this.variant = typeof setup.variant === 'string' && Object.hasOwn(BOARDS, setup.variant) ? setup.variant : 'classic';
    this.teams = setup.teams === true;
    try {
      this.houseRules = rules.normalizeHouseRules(setup.houseRules);
    } catch {
      this.houseRules = {};
    }
    this.table = !!keep.table;
    this.game = keep.game || null;
    this.lastHuman = keep.lastHuman || null;
    this.skin = null;
    this.ensureDistinctBotMarbles();
    this.listeners = new Set();
    this.timer = null;
    this.schedule();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setSkin(skin) {
    this.skin = skin;
    this.ensureDistinctBotMarbles();
  }

  ensureDistinctBotMarbles() {
    const bots = this.seats.filter((p) => p?.isBot);
    const used = new Set([this.skin?.marble || 'marble.classic']);
    for (const bot of bots) {
      const marble = bot.cosmetics?.marble;
      if (!BOT_MARBLES.includes(marble) || used.has(marble)) {
        const available = BOT_MARBLES.filter((id) => !used.has(id) && !bots.some((other) => other !== bot && other.cosmetics?.marble === id));
        bot.cosmetics = { ...bot.cosmetics, marble: available[Math.floor(Math.random() * available.length)] };
      }
      used.add(bot.cosmetics.marble);
    }
  }

  dispose() {
    clearTimeout(this.timer);
    this.listeners.clear();
  }

  active() {
    return [0, 1, 2, 3].filter((s) => this.seats[s]);
  }

  humans() {
    return this.seats.filter((p) => p && !p.isBot);
  }

  activePlayerId() {
    const { game } = this;
    if (game) {
      const seat = game.phase === 'over' ? game.winners?.[0] : game.turn;
      const p = this.seats[seat];
      if (p && !p.isBot) this.lastHuman = p.id;
    }
    const known = this.seats.find((p) => p && p.id === this.lastHuman);
    return (known || this.humans()[0] || this.seats.find(Boolean))?.id ?? null;
  }

  view() {
    const activePlayerId = this.activePlayerId();
    return {
      code: LOCAL_CODE,
      local: true,
      table: this.table,
      hostId: activePlayerId,
      activePlayerId,
      activity: false,
      teams: this.teams,
      variant: this.game?.variant || this.variant,
      turnSeconds: null,
      houseRules: { ...this.houseRules },
      turnEndsIn: null,
      seats: this.seats.map((p) => p && { ...p, cosmetics: (p.isBot ? p.cosmetics : this.skin) || undefined, tags: [], devices: 1, coverGrace: 0 }),
      spectators: [],
      swapOffers: [],
      rematch: null,
      chat: [],
      game: this.game,
    };
  }

  persist() {
    const { seats, variant, teams, table, houseRules, game, lastHuman } = this;
    const setup = { seats, variant, teams, table, houseRules, lastHuman };
    try {
      if (game) localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...setup, game, savedAt: Date.now() }));
      else localStorage.setItem(LOCAL_LOBBY_KEY, JSON.stringify(setup));
    } catch {}
  }

  changed() {
    const { game } = this;
    if (game?.placements && game.phase !== 'over' && this.humans().length &&
        game.active.every((seat) => game.placements.includes(seat) || this.seats[seat].isBot)) {
      bot.finishPlacements(game);
    }
    this.persist();
    this.schedule();
    const view = this.view();
    this.listeners.forEach((fn) => fn(view));
  }

  action(event, payload = {}) {
    switch (event) {
      case 'local:seat':
        return this.setSeat(payload.seat, payload.kind);
      case 'local:rename':
        return this.rename(payload.seat, payload.name);
      case 'local:table':
        this.table = !!payload.table;
        return this.changed();
      case 'lobby:teams':
        this.teams = !!payload.teams;
        return this.changed();
      case 'lobby:variant':
        if (!BOARDS[payload.variant]) throw new Error('Unknown board variant');
        this.variant = payload.variant;
        return this.changed();
      case 'lobby:houseRule': {
        if (this.game) throw new Error('The game has already started');
        const { key, enabled } = payload;
        if (!rules.HOUSE_RULE_KEYS.includes(key) || typeof enabled !== 'boolean') throw new Error('Invalid house rule');
        if (key === 'placements' && rules.effectiveTeams(this.seats, this.teams)) throw new Error('Not available in Teams 2v2.');
        this.houseRules = rules.normalizeHouseRules({ ...this.houseRules, [key]: enabled });
        return this.changed();
      }
      case 'game:start':
        return this.start();
      case 'game:roll':
        return this.roll();
      case 'game:move':
        return this.move(payload.moveId);
      case 'game:rematch':
        return this.start(true);
      case 'local:menu':
        this.game = null;
        return this.changed();
      default:
        return undefined;
    }
  }

  setSeat(seat, kind) {
    if (this.game || !Number.isInteger(seat) || seat < 0 || seat > 3) return;
    const current = this.seats[seat];
    if (kind === 'empty') this.seats[seat] = null;
    else if (kind === 'bot') this.seats[seat] = botSeat(seat);
    else if (!current || current.isBot) this.seats[seat] = human(this.humans().length + 1);
    this.ensureDistinctBotMarbles();
    this.changed();
  }

  rename(seat, name) {
    const p = this.seats[seat];
    if (!p || p.isBot) return;
    p.name = String(name ?? '').replace(/\s+/g, ' ').slice(0, 16) || `Player ${seat + 1}`;
    this.changed();
  }

  start(rematch = false) {
    if (this.game && !rematch) throw new Error('The game has already started');
    if (this.active().length < 2) throw new Error('You need at least 2 players');
    if (!this.humans().length) throw new Error('Seat at least one human');
    const last = rematch ? this.game?.winners?.[0] : null;
    const starter = last !== undefined && last !== null && this.seats[last] ? { seat: last, reason: 'winner' } : { seat: this.active()[Math.floor(Math.random() * this.active().length)], reason: 'wheel' };
    const boardSeat = this.seats.findIndex((p) => p && !p.isBot);
    this.game = rules.createGame(this.seats, { teams: this.teams, starter, boardSeat, variant: this.variant, houseRules: this.houseRules });
    this.changed();
  }

  requireHumanTurn(phase) {
    const { game } = this;
    if (!game || game.phase !== phase) throw new Error(phase === 'roll' ? 'Pick a marble to move first' : 'Roll the dice first');
    if (this.seats[game.turn]?.isBot) throw new Error("It's not your turn");
  }

  roll() {
    this.requireHumanTurn('roll');
    rules.roll(this.game);
    this.changed();
  }

  move(moveId) {
    this.requireHumanTurn('move');
    if (!this.game.legalMoves.some((m) => m.id === moveId)) throw new Error("That move isn't allowed");
    rules.move(this.game, moveId);
    this.changed();
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = null;
    const { game } = this;
    if (!game || game.phase === 'over' || !this.seats[game.turn]?.isBot) return;
    const deadRoll = game.lastRoll?.noMoves && Date.now() - game.lastRoll.t < 250;
    const delay = BOT_DELAY_MS + Math.floor(Math.random() * 400) + timing.animationMs(game) + (deadRoll ? NO_MOVES_HOLD_MS : 0);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.game !== game || game.phase === 'over') return;
      if (game.phase === 'roll') rules.roll(game);
      else rules.move(game, bot.chooseMove(game).id);
      this.changed();
    }, delay);
  }

  resume() {
    if (this.game && !this.timer) this.schedule();
  }
}
