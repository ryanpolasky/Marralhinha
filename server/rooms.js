const { randomBytes, randomInt } = require('crypto');
const rules = require('../src/shared/rules');
const { chooseMove, finishPlacements } = require('../src/shared/bot');
const { animationMs, TURN_SECONDS, TURN_SECONDS_DEFAULT } = require('../src/shared/timing');
const { REACTION_KEYS } = require('../src/shared/reactions');
const { STUNT_KINDS, rockyPath, rollStuntDice, nudgeStuntDice, stuntSeconds, stuntHoldMs } = require('../src/shared/stunts');
const {
  CLASSIC_IDS,
  COLOR_BY_ID,
  MIN_LOBBY_DIST,
  SEAT_COLORS,
  colorDistance,
  normalizeHex,
  nudgeColorToDistinct,
  rawTripletFromHex,
  resolveColorSpec,
  resolveLobbyColors,
} = require('../src/shared/colors');
const { botCosmetics } = require('./economy');
const { ITEMS, DEFAULTS } = require('./catalog');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SEAT_ORDER = [0, 2, 1, 3];
const BOT_NAMES = ['Rollo', 'Pebbles', 'Dicey', 'Clink', 'Marbo', 'Bolinha'];
const BOT_DELAY_MS = 450;
// One-time grace for a dropped player, then the bot plays their turns at idle speed until they're back
const AWAY_GRACE_MS = 20000;
// After this many timed-out turns in a row a player counts as away and gets played for quickly
const IDLE_MISSES = 2;
const IDLE_DELAY_MS = 2500;
const STUNT_WARM_MAX_MS = 15000;
// A disconnected host hands the host role to the next connected player after this long
const HOST_HANDOFF_MS = 15000;
const ROOM_TTL_MS = 15 * 60 * 1000;
const QUICK_PLAY_TTL_MS = 4 * 60 * 1000;
// A lobby or results screen nobody touches closes even if a tab is still connected
const IDLE_ROOM_TTL_MS = 10 * 60 * 1000;
// A table where everyone stepped away closes after this long instead of idling forever
const PAUSE_TTL_MS = 20 * 60 * 1000;
const INACTIVE_GAME_TTL_MS = 15 * 60 * 1000;
const INACTIVE_GAME_WARN_MS = 5 * 60 * 1000;
const REACTION_COOLDOWN_MS = 1200;
// Beta testers and Devs get a hair-trigger reactions panel for emote spam
const TESTER_REACTION_COOLDOWN_MS = 250;
const TESTER_TAGS = ['beta', 'dev'];
const CHAT_MAX = 280;
const CHAT_GAP_MS = 600;
const CHAT_BURST = 5;
const CHAT_WINDOW_MS = 10000;
const TEAM_LOG_LIMIT = 100;
const CHAT_LOG_LIMIT = 100;
const PING_COOLDOWN_MS = 1000;
const PING_TYPES = ['look', 'danger'];
const PING_BOUND = 16;
const BOT_ACK_MS = 700;
const HIT_LIMIT = 8;
const HIT_KEEP_MS = 10000;
const HIT_LINE_MAX = 80;

// Live-only state: timers, socket bookkeeping and log diffing start fresh after a restart
const RESTART_SKIP = new Set(['hooks', 'timer', 'timerKey', 'turnDeadline', 'prepTimer', 'pauseTimer', 'pausedAt', 'hostTimer', 'restoreTimer', 'banterTimers', 'thanksHolds', 'warmSockets', 'returningSpectators', 'lastLogEntries', 'logRevN', 'logPatch']);
const savedPlayer = ({ sockets, clients, ...player }) => player;

const teamSeats = (seat) => [seat, rules.partnerOf(seat)];
const marbleOf = (player) => player.cosmetics?.marble || DEFAULTS.marble;

const cleanChat = (text) =>
  String(text ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX);

class UserError extends Error {}

const secureDie = () => randomInt(1, 7);
const newId = (bytes = 6) => randomBytes(bytes).toString('hex');

const MAX_INSTANCE_ROOMS = 12;
const cleanSnowflake = (id) => (typeof id === 'string' && /^\d{17,20}$/.test(id.trim()) ? id.trim() : null);

class Room {
  constructor(code, hooks, { instanceId = null, guildId = null, channelId = null, quickPlay = false, variant = 'classic', defaults, blitz = false } = {}) {
    this.code = code;
    this.hooks = hooks;
    this.instanceId = instanceId;
    this.guildId = cleanSnowflake(guildId);
    this.channelId = cleanSnowflake(channelId);
    this.quickPlay = quickPlay;
    this.seats = [null, null, null, null];
    this.seatColors = [null, null, null, null];
    this.spectators = new Map();
    this.swapOffers = [];
    this.hostId = null;
    this.game = null;
    this.teams = defaults?.teams === true;
    const preferredVariant = defaults?.variant;
    this.variant = typeof preferredVariant === 'string' && Object.hasOwn(rules.BOARDS, preferredVariant) &&
      (preferredVariant !== 'blitz' || blitz) ? preferredVariant : variant;
    this.turnSeconds = TURN_SECONDS.includes(defaults?.turnSeconds) ? defaults.turnSeconds : TURN_SECONDS_DEFAULT;
    try {
      this.houseRules = rules.normalizeHouseRules(defaults?.houseRules);
    } catch {
      this.houseRules = {};
    }
    this.humansAtStart = 0;
    this.placedPlayers = {};
    // Player ids of the last round's winners: one of them starts the rematch on their board
    this.lastWinners = [];
    // Team chat never enters the shared game log; each team's history only goes to that team's devices
    this.teamLogs = [[], []];
    // Chat lives outside game.log so a new round can't wipe the history
    this.chatLog = [];
    this.timer = null;
    this.timerKey = null;
    this.turnDeadline = null;
    this.clockOffSeat = null;
    this.thanksHolds = new Map();
    this.pausedAt = null;
    this.pauseTimer = null;
    this.hostTimer = null;
    this.banterTimers = new Set();
    this.rematchVotes = new Set();
    this.createdAt = Date.now();
    this.lastActive = Date.now();
  }

  touch() {
    this.lastActive = Date.now();
  }

  logState() {
    const log = this.game?.log || [];
    const cur = log.map((entry) => JSON.stringify(entry));
    const prev = this.lastLogEntries || [];
    if (cur.join('\n') !== prev.join('\n')) {
      const base = this.logRevN || 0;
      let drop = prev.length;
      for (let candidate = 0; candidate <= prev.length; candidate += 1) {
        if (candidate !== prev.length && cur[0] !== prev[candidate]) continue;
        const suffixLength = prev.length - candidate;
        if (suffixLength > cur.length) continue;
        if (prev.slice(candidate).every((entry, i) => entry === cur[i])) {
          drop = candidate;
          break;
        }
      }
      this.logRevN = base + 1;
      this.lastLogEntries = cur;
      this.logPatch = { base, drop, add: log.slice(prev.length - drop) };
    }
    return { rev: this.logRevN || 0, patch: this.logPatch };
  }

  findByUser(userId) {
    const seat = this.seats.findIndex((p) => p && !p.isBot && p.userId === userId);
    return seat === -1 ? null : { seat, player: this.seats[seat] };
  }

  findViewer(userId) {
    return this.findByUser(userId)?.player || this.spectators.get(userId);
  }

  require(userId) {
    const found = userId && this.findByUser(userId);
    if (!found) throw new UserError('You are not in this room');
    return found;
  }

  requireHost(userId) {
    const found = this.require(userId);
    if (found.player.id !== this.hostId) throw new UserError('Only the host can do that');
    return found;
  }

  requireLobby() {
    if (this.game) throw new UserError('The game has already started');
  }

  painterOwner(player) {
    return !!player && !player.isBot && (player.tags || []).some((tag) => tag === 'painter' || tag === 'dev');
  }

  painterOn() {
    return this.seats.some((player) => this.painterOwner(player));
  }

  paintColors() {
    if (this.game) {
      const frozen = this.game.colors;
      if (!frozen && !this.seatColors.some(Boolean)) return undefined;
      return SEAT_COLORS.map((classic, seat) => {
        const color = this.seatColors[seat] || frozen?.[seat] || classic;
        return this.seatColors[seat] || color.id !== CLASSIC_IDS[seat] ? color : null;
      });
    }

    const filled = this.seats.flatMap((player, seat) => (player ? [seat] : []));
    if (!this.painterOn() || !this.seats.some((player) => player?.color || player?.painterColor)) {
      return this.seatColors.some(Boolean) ? this.seatColors.slice() : undefined;
    }

    const devSeats = filled.filter((seat) => this.seatColors[seat]);
    const pickedSeats = filled
      .filter((seat) => !this.seatColors[seat] && this.seats[seat].color)
      .sort((a, b) => this.seats[a].pickedAt - this.seats[b].pickedAt);
    const hostSeat = filled.find((seat) => this.seats[seat].id === this.hostId && !devSeats.includes(seat));
    const ranked = [...devSeats, ...(hostSeat === undefined ? [] : [hostSeat]), ...pickedSeats.filter((seat) => seat !== hostSeat)];
    const defaultSeats = filled.filter((seat) => !ranked.includes(seat) && this.seats[seat].painterColor);
    const priorityOrder = [...ranked, ...defaultSeats, ...filled.filter((seat) => !ranked.includes(seat) && !defaultSeats.includes(seat))];
    const requests = SEAT_COLORS.map((_, seat) => this.seatColors[seat] || this.seats[seat]?.color || this.seats[seat]?.painterColor || 'classic');
    const resolved = resolveLobbyColors(requests, { strategy: 'nudge', priorityOrder }).colors;
    const effective = SEAT_COLORS.map((_, seat) => {
      const color = this.seatColors[seat] || resolved[seat];
      if (!this.seats[seat] && !this.seatColors[seat]) return null;
      return color?.id === CLASSIC_IDS[seat] ? null : color || null;
    });
    return effective.some(Boolean) ? effective : undefined;
  }

  // Lobby and results both let people sit down or get up; only mid-game locks the seats
  requireSeatable() {
    if (this.game && this.game.phase !== 'over') throw new UserError('The game has already started');
  }

  hostPlayer() {
    return this.seats.find((p) => p && p.id === this.hostId) || null;
  }

  setHost(player) {
    const from = this.hostPlayer();
    if (from?.id === player.id || player.isBot) return;
    // Fresh rooms and offline hosts don't need the fanfare
    const freshRoom = !from && !this.seats.some((p) => p && !p.isBot && p !== player);
    this.hostId = player.id;
    this.rematchVotes.delete(player.id);
    if (freshRoom || !player.connected) return;
    if (this.game) rules.addLog(this.game, `${player.name} is the host now`, null);
    this.hooks.onHostChange?.(this, { id: player.id, name: player.name, from: from?.name ?? null });
  }

  // A newly seated player picks up a vacant or long-absent host role
  ensureHost(player) {
    const host = this.hostPlayer();
    if (!host) this.setHost(player);
    else if (!host.isBot && !host.connected) this.scheduleHostHandoff();
  }

  passHostFrom(player) {
    if (player.id !== this.hostId) return;
    this.cancelHostHandoff();
    const next = this.seats.find((p) => p && p !== player && !p.isBot && p.connected) ?? this.seats.find((p) => p && p !== player && !p.isBot);
    if (next) this.setHost(next);
    else this.hostId = null;
  }

  // `spectate` joins as a watcher even when a lobby seat is free (used by the admin "spectate" button)
  // `prefer` is the player's favourite colour (seat 0-3): used when it's free, otherwise the usual order
  join(info, { spectate = false, prefer = null } = {}) {
    const existing = this.findByUser(info.userId);
    if (existing) {
      Object.assign(existing.player, { name: info.name, avatar: info.avatar, cosmetics: info.cosmetics, level: info.level, tags: info.tags, badges: info.badges, painterColor: info.painterColor });
      this.ensureDistinctBotMarbles();
      return existing.player;
    }
    const spectator = this.spectators.get(info.userId);
    if (spectator) {
      Object.assign(spectator, { name: info.name, avatar: info.avatar, cosmetics: info.cosmetics, level: info.level, tags: info.tags, badges: info.badges, painterColor: info.painterColor });
      return spectator;
    }
    if (this.returningSpectators?.delete(info.userId)) spectate = true;
    const favourite = SEAT_ORDER.includes(prefer) && !this.seats[prefer] ? prefer : undefined;
    const seat = this.game || spectate ? undefined : (favourite ?? SEAT_ORDER.find((s) => !this.seats[s]));
    if (seat === undefined && this.spectators.size >= 32) throw new UserError('That room is full, including spectators');
    const player = { id: newId(), ...info, isBot: false, connected: false, sockets: new Set(), clients: new Map(), blitz: false, goneAt: Date.now() };
    // Spectators drop out of the room on disconnect, so their rejoin can't tell a reconnect from a new arrival
    if (seat === undefined) this.spectators.set(info.userId, player);
    else {
      this.seats[seat] = player;
      this.ensureDistinctBotMarbles();
      if (!this.hostId) this.setHost(player);
      this.touch();
    }
    return player;
  }

  updateUser(info) {
    const player = this.findViewer(info.userId);
    if (!player) return;
    Object.assign(player, { name: info.name, avatar: info.avatar, cosmetics: info.cosmetics, level: info.level, tags: info.tags, badges: info.badges, painterColor: info.painterColor });
    if (this.seats.includes(player)) this.ensureDistinctBotMarbles();
    this.changed();
  }

  attach(userId, socketId, { blitz = true } = {}) {
    const player = this.findViewer(userId);
    if (!player) return;
    player.clients?.set(socketId, blitz);
    player.blitz = player.clients ? [...player.clients.values()].every(Boolean) : blitz;
    player.sockets.add(socketId);
    player.connected = true;
    player.goneAt = null;
    if (player.id === this.hostId) this.cancelHostHandoff();
    else {
      // Someone arrived while the host is gone: (re)start the handoff countdown so the lobby is never hostless
      const host = this.hostPlayer();
      if (host && !host.isBot && !host.connected) this.scheduleHostHandoff();
      else if (!host && this.seats.includes(player)) this.setHost(player);
    }
    this.changed();
  }

  detach(userId, socketId) {
    const player = this.findViewer(userId);
    if (!player) return;
    player.sockets.delete(socketId);
    player.clients?.delete(socketId);
    this.thanksHolds.delete(socketId);
    if (player.clients?.size) player.blitz = [...player.clients.values()].every(Boolean);
    player.connected = player.sockets.size > 0;
    if (!player.connected) {
      player.goneAt = Date.now();
      this.spectators.delete(userId);
      // An activity seat is only worth holding while the game is live; outside that, gone means gone
      if (this.instanceId && this.findByUser(userId) && !this.inLiveGame(userId)) {
        this.leave(userId);
      } else {
        if (player.id === this.hostId) this.scheduleHostHandoff();
        this.maybeRematch();
      }
    }
    this.checkWarm();
    this.changed();
  }

  // Is at least one human (seated or spectating) actually connected right now
  anyoneConnected() {
    return this.playersConnected() || [...this.spectators.values()].some((p) => p.connected);
  }

  // Spectators never move the close timers, so watching a table can't shorten or stretch its life
  playersConnected() {
    return this.seats.some((p) => p && !p.isBot && p.connected);
  }

  syncEmpty() {
    if (this.playersConnected()) this.emptyAt = null;
    else this.emptyAt ??= Date.now();
  }

  // The countdown runs from goneAt, so a host gone past the grace period yields on the spot
  scheduleHostHandoff() {
    this.cancelHostHandoff();
    const host = this.hostPlayer();
    if (!host || host.isBot) return;
    const delay = Math.max(0, (host.goneAt ?? Date.now()) + HOST_HANDOFF_MS - Date.now());
    this.hostTimer = setTimeout(() => {
      this.hostTimer = null;
      const current = this.hostPlayer();
      if (!current || current.connected || current.isBot) return;
      const next = this.seats.find((p) => p && !p.isBot && p.connected);
      if (!next) return;
      this.setHost(next);
      this.maybeRematch();
      this.changed();
    }, delay);
  }

  cancelHostHandoff() {
    clearTimeout(this.hostTimer);
    this.hostTimer = null;
  }

  // "Leave" from one device: other devices on the same account keep the seat. Returns true if the user fully left
  leaveDevice(userId, socketId) {
    const player = this.findViewer(userId);
    if (!player) return true;
    if ([...player.sockets].some((id) => id !== socketId)) {
      this.detach(userId, socketId);
      return false;
    }
    this.leave(userId);
    return true;
  }

  // Seated in a game that is still being played
  inLiveGame(userId) {
    return !!(this.game && this.game.phase !== 'over' && this.findByUser(userId));
  }

  leave(userId) {
    const spectator = this.spectators.get(userId);
    if (spectator) {
      spectator.color = null;
      spectator.pickedAt = null;
      this.spectators.delete(userId);
      this.checkWarm();
      this.changed();
      return;
    }
    const { seat, player } = this.require(userId);
    player.color = null;
    player.pickedAt = null;
    const diceStunt = this.liveDiceStunt();
    if (diceStunt && (diceStunt.seat === seat || diceStunt.byUserId === userId)) {
      diceStunt.cutAt = Date.now();
      this.restoreDiceSnapshot();
    }
    this.rematchVotes.delete(player.id);
    this.swapOffers = this.swapOffers.filter((offer) => offer.fromId !== player.id && offer.toId !== player.id);
    // Hand the host off before the seat becomes a stand-in
    this.passHostFrom(player);
    if (this.game && this.game.phase !== 'over') {
      const placed = this.game.placements?.includes(seat);
      this.seats[seat] = { id: player.id, name: placed ? player.name : `${player.name} (bot)`, isBot: true, connected: true, cosmetics: player.cosmetics, level: player.level, standIn: true };
      rules.addLog(this.game, placed ? `${player.name} left` : `${player.name} left, a bot takes over`, seat);
    } else this.seats[seat] = null;
    this.maybeRematch();
    this.checkWarm();
    this.changed();
  }

  setSeat(userId, seat) {
    this.requireSeatable();
    const found = this.findByUser(userId);
    const player = found?.player || this.spectators.get(userId);
    if (!player) throw new UserError('You are not in this room');
    if (!Number.isInteger(seat) || seat < 0 || seat > 3 || this.seats[seat]) throw new UserError('That seat is taken');
    this.seats[seat] = player;
    if (found) this.seats[found.seat] = null;
    else {
      this.spectators.delete(userId);
      this.ensureDistinctBotMarbles();
    }
    this.ensureHost(player);
    this.swapOffers = [];
    this.maybeRematch();
    this.changed();
  }

  unseat(userId) {
    this.requireSeatable();
    const { seat, player } = this.require(userId);
    player.color = null;
    player.pickedAt = null;
    this.rematchVotes.delete(player.id);
    this.swapOffers = this.swapOffers.filter((offer) => offer.fromId !== player.id && offer.toId !== player.id);
    this.seats[seat] = null;
    this.spectators.set(userId, player);
    this.passHostFrom(player);
    this.maybeRematch();
    this.changed();
  }

  offerSwap(userId, seat) {
    this.requireLobby();
    const { seat: from, player } = this.require(userId);
    const target = this.seats[seat];
    if (!Number.isInteger(seat) || seat < 0 || seat > 3 || seat === from || !target || target.isBot) throw new UserError('Choose another player to offer a swap');
    if (this.swapOffers.some((offer) => offer.fromId === player.id && offer.toId === target.id)) throw new UserError('Swap already offered');
    this.swapOffers = this.swapOffers.filter((offer) => offer.fromId !== player.id);
    this.swapOffers.push({ fromId: player.id, toId: target.id, from, to: seat });
    this.changed();
  }

  respondSwap(userId, fromId, accept) {
    this.requireLobby();
    const { seat, player } = this.require(userId);
    const offer = this.swapOffers.find((o) => o.fromId === fromId && o.toId === player.id);
    if (!offer) throw new UserError('That offer is no longer available');
    this.swapOffers = this.swapOffers.filter((o) => o !== offer);
    if (accept) {
      if (seat !== offer.to || this.seats[offer.from]?.id !== fromId) throw new UserError('Seats changed, ask for a new swap');
      [this.seats[seat], this.seats[offer.from]] = [this.seats[offer.from], this.seats[seat]];
      this.swapOffers = [];
    }
    this.changed();
  }

  cancelSwap(userId) {
    this.requireLobby();
    const { player } = this.require(userId);
    this.swapOffers = this.swapOffers.filter((offer) => offer.fromId !== player.id);
    this.changed();
  }

  // Bots don't mind: seated players swap straight in, and spectators just take the seat over
  takeBotSeat(userId, seat) {
    this.requireSeatable();
    const found = this.findByUser(userId);
    const player = found?.player || this.spectators.get(userId);
    if (!player) throw new UserError('You are not in this room');
    if (!Number.isInteger(seat) || !this.seats[seat]?.isBot) throw new UserError('That seat has no bot in it');
    if (found) [this.seats[found.seat], this.seats[seat]] = [this.seats[seat], this.seats[found.seat]];
    else {
      this.seats[seat] = player;
      this.spectators.delete(userId);
      this.ensureDistinctBotMarbles();
      this.ensureHost(player);
    }
    this.swapOffers = [];
    this.changed();
  }

  forceSwap(userId, seat, fromSeat) {
    this.requireLobby();
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    const from = fromSeat ?? this.findByUser(userId)?.seat;
    if (!Number.isInteger(from) || from < 0 || from > 3 || !this.seats[from] || !Number.isInteger(seat) || seat < 0 || seat > 3 || seat === from || !this.seats[seat]) throw new UserError('Choose two occupied seats to swap');
    [this.seats[from], this.seats[seat]] = [this.seats[seat], this.seats[from]];
    this.swapOffers = [];
    this.changed();
  }

  ensureDistinctBotMarbles() {
    if (this.game) return;
    const players = this.seats.filter(Boolean);
    const used = new Set(players.filter((p) => !p.isBot).map(marbleOf));
    for (const bot of players.filter((p) => p.isBot)) {
      if (used.has(marbleOf(bot))) {
        const excludeMarbles = players.filter((p) => p !== bot).map(marbleOf);
        const { marble } = botCosmetics(randomInt(1000), { excludeMarbles });
        bot.cosmetics = { ...bot.cosmetics, marble };
      }
      used.add(marbleOf(bot));
    }
  }

  addBot(userId, seat) {
    this.requireHost(userId);
    this.requireLobby();
    if (!Number.isInteger(seat) || seat < 0 || seat > 3 || this.seats[seat]) throw new UserError('That seat is taken');
    const used = new Set(this.seats.filter(Boolean).map((p) => p.name));
    const index = BOT_NAMES.findIndex((n) => !used.has(n));
    const name = index >= 0 ? BOT_NAMES[index] : `Bot ${seat + 1}`;
    const excludeMarbles = this.seats.filter(Boolean).map(marbleOf);
    this.seats[seat] = { id: newId(), name, isBot: true, connected: true, cosmetics: botCosmetics(randomInt(1000), { excludeMarbles }), level: 1 + randomInt(30) };
    this.changed();
  }

  removeBot(userId, seat) {
    this.requireHost(userId);
    this.requireLobby();
    if (!this.seats[seat]?.isBot) throw new UserError('Only bots can be removed');
    this.seats[seat] = null;
    this.changed();
  }

  // Dev-only (checked by the caller): swap the table's board mid-game, or pass null to go back to the starter's
  setBoard(userId, itemId) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    if (!this.game) throw new UserError('Start a game first');
    const item = itemId === null ? null : ITEMS.get(itemId);
    if (itemId !== null && item?.slot !== 'board') throw new UserError('Unknown board');
    this.game.boardOverride = itemId;
    rules.addLog(this.game, item ? `The table is now on ${item.name}` : "The table is back on the starter's board");
    this.changed();
  }

  // Dev-only (checked by the caller): dress a seat's marbles, dice or kill effect in anything, null hands back their own
  setSkin(userId, { seat, slot, item }) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    if (!['marble', 'dice', 'fx', 'trail'].includes(slot)) throw new UserError('Pick marbles, dice, kill effects or trails');
    const target = this.seats[seat];
    if (!target) throw new UserError('That seat is empty');
    const entry = item == null ? null : ITEMS.get(item);
    if (item != null && (!entry || entry.slot !== slot)) throw new UserError('Unknown item for that slot');
    const troll = { ...(target.troll || {}) };
    if (entry) troll[slot] = entry.id;
    else delete troll[slot];
    if (Object.keys(troll).length) target.troll = troll;
    else delete target.troll;
    if (this.game) rules.addLog(this.game, entry ? `Dev gave ${target.name} the ${entry.name}` : `${target.name} is back to their own look`, null);
    this.changed();
  }

  // Dev-only (checked by the caller): recolor one seat
  setColor(userId, { seat, color } = {}) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) throw new UserError('Pick a seat');
    const resolved = resolveColorSpec(color);
    if (color !== null && color !== undefined && color !== 'classic' && !resolved) throw new UserError('Unknown colour');
    this.seatColors[seat] = resolved;
    const who = this.seats[seat]?.name || SEAT_COLORS[seat].name;
    if (this.game) rules.addLog(this.game, resolved ? `Dev painted ${who} ${resolved.name}` : `${who} is back to ${SEAT_COLORS[seat].name}`, null);
    this.changed();
  }

  pickColor(userId, { color, steal = false } = {}) {
    this.requireLobby();
    const { seat, player } = this.require(userId);
    if (!this.painterOn()) throw new UserError('Nobody here has the Painter Pack');
    if (color === null || color === 'classic' || color === CLASSIC_IDS[seat]) {
      player.color = null;
      player.pickedAt = null;
      this.changed();
      return { color: null, nudged: false };
    }

    let resolved;
    let nudged = false;
    let isHex = typeof color === 'string' && color.startsWith('#');
    if (isHex) {
      if (!this.painterOwner(player)) throw new UserError('Only the Painter Pack owner can use a custom colour');
      const hex = normalizeHex(color);
      if (!hex) throw new UserError('Unknown colour');
      resolved = rawTripletFromHex(hex);
    } else {
      if (typeof color !== 'string' || !Object.hasOwn(COLOR_BY_ID, color) || color === 'rainbow') {
        throw new UserError('Unknown colour');
      }
      resolved = resolveColorSpec(color);
    }

    const colors = this.paintColors() || SEAT_COLORS;
    const others = this.seats.flatMap((other, otherSeat) => (
      other && otherSeat !== seat
        ? [{ seat: otherSeat, player: other, color: colors[otherSeat] || SEAT_COLORS[otherSeat] }]
        : []
    ));
    const holds = ({ seat: otherSeat, player: other }) => this.seatColors[otherSeat] || other.color || other.id === this.hostId || !other.painterColor;
    const conflicts = others.filter((o) => holds(o) && colorDistance(resolved.main, o.color.main) < MIN_LOBBY_DIST);
    if (isHex && conflicts.length) {
      const adjusted = nudgeColorToDistinct(resolved.main, others.map(({ color: otherColor }) => otherColor));
      if (adjusted.nudged) resolved = adjusted.triplet;
      nudged = adjusted.nudged;
    } else if (!isHex && conflicts.length) {
      if (!steal) {
        const { player: other, color: otherColor } = conflicts[0];
        throw new UserError(`Too close to ${other.name}'s ${otherColor.name}`);
      }
      if (!this.painterOwner(player)) throw new UserError('Only the Painter Pack owner can take a colour in use');
      conflicts.forEach(({ player: other }) => {
        other.color = null;
        other.pickedAt = null;
      });
    }

    player.color = resolved;
    player.pickedAt = Date.now();
    this.changed();
    return { color: resolved, nudged };
  }

  // Dev-only (checked by the caller): one marble "shoots" another. Pure theatre, the marbles never actually move
  shoot(userId, { by, byMarble, victim, victimMarble, before, after }) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    const game = this.game;
    if (!game || game.phase === 'over') throw new UserError('Start a game first');
    const real = (seat, marble) => game.active.includes(seat) && Number.isInteger(marble) && marble >= 0 && marble < game.marbles[seat].length;
    if (!real(by, byMarble) || !real(victim, victimMarble) || by === victim) throw new UserError('Pick a shooter and a victim');
    const now = Date.now();
    const hits = (game.hits || []).filter((h) => !h.undoneAt || now - h.undoneAt < HIT_KEEP_MS);
    // A marble the game has moved since it got hit is back in action
    const still = (a, b) => a.zone === b.zone && a.idx === b.idx && a.slot === b.slot;
    const down = (seat, marble) => hits.some((h) => !h.undoneAt && h.victim === seat && h.victimMarble === marble && still(h.victimAt, game.marbles[seat][marble]));
    if (down(victim, victimMarble)) throw new UserError('That marble is already down');
    if (down(by, byMarble)) throw new UserError('That marble is in no state to shoot anyone');
    const line = (text) => cleanChat(text).slice(0, HIT_LINE_MAX) || null;
    const at = (seat, marble) => ({ ...game.marbles[seat][marble] });
    game.hits = [...hits, { id: newId(), by, byMarble, byAt: at(by, byMarble), victim, victimMarble, victimAt: at(victim, victimMarble), before: line(before), after: line(after), t: now }].slice(-HIT_LIMIT);
    rules.addLog(game, `${this.seats[by]?.name || 'Someone'} shot ${this.seats[victim]?.name || 'someone'}'s marble`, null);
    this.clockOffSeat = game.turn;
    this.changed();
  }

  // Dev-only (checked by the caller): picking a bit freezes the turn clock for the rest of this turn
  pauseClock(userId) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    if (!this.game || this.game.phase === 'over') throw new UserError('Start a game first');
    this.clockOffSeat = this.game.turn;
    this.changed();
  }

  // A dev thank-you popping up on your turn stops your clock until you close it; closing hands back a fresh turn
  thanksClock(userId, on, socketId) {
    if (!on) {
      if (this.thanksHolds.delete(socketId)) this.changed();
      return;
    }
    const found = this.findByUser(userId);
    if (!found || !this.game || this.game.phase === 'over' || this.game.turn !== found.seat) return;
    this.thanksHolds.set(socketId, found.seat);
    this.changed();
  }

  unshoot(userId, id) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    const hit = this.game?.hits?.find((h) => h.id === id && !h.undoneAt);
    if (!hit) throw new UserError('Nothing to undo');
    hit.undoneAt = Date.now();
    rules.addLog(this.game, `${this.seats[hit.victim]?.name || 'Someone'}'s marble walked it off`, null);
    this.changed();
  }

  liveDiceStunt() {
    return (this.game?.stunts || []).find((s) => s.kind === 'dice' && !s.cutAt) || null;
  }

  queueStuntDie(stunt, preferredId = null) {
    const { game } = this;
    game.turn = stunt.seat;
    game.phase = 'move';
    const unburned = stunt.dice.filter((d) => !d.burnedAt);
    const ordered = preferredId != null ? [...unburned.filter((d) => d.id === preferredId), ...unburned.filter((d) => d.id !== preferredId)] : unburned;
    for (const d of ordered) {
      game.die = d.die;
      const moves = rules.computeLegalMoves(game);
      if (moves.length) {
        stunt.activeDieId = d.id;
        game.legalMoves = moves;
        return d;
      }
    }
    const fallback = ordered[0] || null;
    stunt.activeDieId = null;
    game.die = fallback ? fallback.die : game.die;
    game.legalMoves = [];
    return null;
  }

  restoreDiceSnapshot() {
    const snap = this.diceSnapshot;
    if (!snap || !this.game) return;
    this.diceSnapshot = null;
    const { clockOffSeat, ...gameSnap } = snap;
    Object.assign(this.game, gameSnap);
    this.clockOffSeat = clockOffSeat;
  }

  // Dev-only (checked by the caller): one marble pulls a one-person bit (flashbang, Rocky run). Theatre too, nothing moves for real
  stunt(userId, { kind, seat, marble }) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    const game = this.game;
    if (!game || game.phase === 'over') throw new UserError('Start a game first');
    if (!STUNT_KINDS.includes(kind)) throw new UserError('Unknown bit');
    const now = Date.now();
    const still = (a, b) => a.zone === b.zone && a.idx === b.idx && a.slot === b.slot;
    // Rocky celebrates until cut, unless the game has since moved its marble for real
    const running = (s) => !s.cutAt && now - s.t < stuntSeconds(s) * 1000 && (s.kind === 'flash' || s.kind === 'dice' || still(s.at, game.marbles[s.seat][s.marble]));
    if (game.stuntPrep || (game.stunts || []).some(running)) throw new UserError('Cut the last bit first');
    if (kind === 'dice') {
      // The storm is armed, not instant: it dumps on the victim's next roll
      const target = game.active.includes(seat) ? seat : (this.findByUser(userId)?.seat ?? game.turn);
      if (game.armedDice?.seat === target) game.armedDice = null;
      else game.armedDice = { seat: target, byUserId: userId };
      this.changed();
      return;
    }
    if (!game.active.includes(seat) || !Number.isInteger(marble) || marble < 0 || marble >= game.marbles[seat].length) throw new UserError('Pick a marble');
    if ((game.hits || []).some((h) => !h.undoneAt && h.victim === seat && h.victimMarble === marble && still(h.victimAt, game.marbles[seat][marble]))) throw new UserError('That marble is in no state for that');
    const stunt = { id: newId(), kind, seat, marble, at: { ...game.marbles[seat][marble] }, t: now };
    if (kind === 'rocky') stunt.path = rockyPath(seat, marble, game.marbles, game.variant);
    if (kind === 'ufo') return this.prepStunt(stunt);
    this.playStunt(stunt);
  }
  // Heavy bits wait for every connected screen to say it's compiled the scene, so nobody freezes mid-show
  prepStunt(stunt) {
    const { t, ...prep } = stunt;
    this.game.stuntPrep = prep;
    this.warmSockets = new Set();
    clearTimeout(this.prepTimer);
    this.prepTimer = setTimeout(() => this.playPrep(), STUNT_WARM_MAX_MS);
    this.changed();
  }
  stuntWarm(userId, socketId, id) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    if (this.game?.stuntPrep?.id !== id) return;
    this.warmSockets.add(socketId);
    this.checkWarm();
  }
  checkWarm() {
    if (!this.game?.stuntPrep) return;
    const sockets = [...this.seats.filter((p) => p && !p.isBot), ...this.spectators.values()].flatMap((p) => (p.connected ? [...p.sockets] : []));
    if (sockets.every((id) => this.warmSockets.has(id))) this.playPrep();
  }
  playPrep() {
    clearTimeout(this.prepTimer);
    const game = this.game;
    const prep = game?.stuntPrep;
    if (!prep) return;
    delete game.stuntPrep;
    const at = game.marbles[prep.seat]?.[prep.marble];
    if (game.phase === 'over' || !at || at.zone !== prep.at.zone || at.idx !== prep.at.idx || at.slot !== prep.at.slot) return this.changed();
    this.playStunt({ ...prep, t: Date.now() });
  }
  playStunt(stunt) {
    const game = this.game;
    const { seat, kind } = stunt;
    game.stunts = [stunt];
    const who = this.seats[seat]?.name || 'Someone';
    rules.addLog(game, kind === 'flash' ? `${who} threw a flashbang` : kind === 'ufo' ? `${who} was abducted by aliens` : `${who} went the distance`, null);
    this.clockOffSeat = game.turn;
    this.changed();
  }

  pickStuntDie(userId, dieId) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    const stunt = this.liveDiceStunt();
    if (!stunt) throw new UserError('No dice bit is running');
    if (userId !== stunt.byUserId) this.requireTurn(userId);
    const die = stunt.dice.find((d) => d.id === dieId && !d.burnedAt);
    if (!die) throw new UserError('That die is already gone');
    this.queueStuntDie(stunt, die.id);
    this.changed();
  }

  // The armed storm goes off as the victim's next roll, hijacking their turn
  maybeFireDiceStorm() {
    const { game } = this;
    const armed = game?.armedDice;
    if (!armed || game.phase !== 'roll' || game.turn !== armed.seat || this.liveDiceStunt()) return;
    game.armedDice = null;
    const roller = armed.seat;
    const now = Date.now();
    this.diceSnapshot = {
      marbles: game.marbles.map((row) => row.map((p) => ({ ...p }))),
      turn: game.turn,
      phase: game.phase,
      die: game.die,
      lastRoll: game.lastRoll ? { ...game.lastRoll } : null,
      lastMove: game.lastMove ? { ...game.lastMove, from: { ...game.lastMove.from }, to: { ...game.lastMove.to }, path: game.lastMove.path?.map((c) => ({ ...c })), capture: game.lastMove.capture ? { ...game.lastMove.capture } : null } : null,
      legalMoves: game.legalMoves.map((m) => ({ ...m, from: { ...m.from }, to: { ...m.to }, path: m.path?.map((c) => ({ ...c })), capture: m.capture ? { ...m.capture } : null })),
      winners: game.winners ? [...game.winners] : null,
      ...(game.placements ? { placements: [...game.placements] } : {}),
      ...(game.houseRules?.speeding ? { turnSixes: game.turnSixes } : {}),
      log: game.log.map((e) => ({ ...e })),
      stats: game.stats.map((s) => ({ ...s })),
      played: game.played ? game.played.map((p) => ({ ...p })) : undefined,
      clockOffSeat: this.clockOffSeat,
    };
    const dice = rollStuntDice(roller, game.marbles, game.variant, secureDie);
    const stunt = { id: newId(), kind: 'dice', seat: roller, byUserId: armed.byUserId, dice, activeDieId: null, t: now };
    const first = this.queueStuntDie(stunt);
    game.lastRoll = { seat: roller, die: first ? first.die : dice[0].die, noMoves: !first, t: now };
    game.stunts = [stunt];
    rules.addLog(game, `${this.seats[roller]?.name || 'Someone'} dumped ${dice.length} dice on the table`, roller);
    this.clockOffSeat = roller;
  }

  cutStunt(userId, id) {
    if (!this.findViewer(userId)) throw new UserError('You are not in this room');
    if (this.game?.stuntPrep?.id === id) {
      clearTimeout(this.prepTimer);
      delete this.game.stuntPrep;
      return this.changed();
    }
    const stunt = this.game?.stunts?.find((s) => s.id === id && !s.cutAt);
    if (!stunt) throw new UserError('Nothing to cut');
    stunt.cutAt = Date.now();
    if (stunt.kind === 'dice') {
      this.restoreDiceSnapshot();
      rules.addLog(this.game, `${this.seats[stunt.seat]?.name || 'Someone'} swept the extra dice off the table`, null);
    }
    this.changed();
  }

  setTurnTime(userId, seconds) {
    this.requireHost(userId);
    this.requireLobby();
    if (!TURN_SECONDS.includes(seconds)) throw new UserError('Pick 15 to 45 seconds, or no limit');
    this.turnSeconds = seconds;
    this.changed();
  }

  setTeams(userId, teams) {
    this.requireHost(userId);
    this.requireLobby();
    this.teams = !!teams;
    this.changed();
  }

  setHouseRule(userId, key, enabled) {
    this.requireHost(userId);
    this.requireLobby();
    if (!rules.HOUSE_RULE_KEYS.includes(key) || typeof enabled !== 'boolean') throw new UserError('Invalid house rule');
    if (key === 'placements' && rules.effectiveTeams(this.seats, this.teams)) throw new UserError('Not available in Teams 2v2.');
    this.houseRules = rules.normalizeHouseRules({ ...this.houseRules, [key]: enabled });
    this.changed();
  }

  setVariant(userId, variant) {
    this.requireHost(userId);
    this.requireLobby();
    let spec;
    try {
      spec = rules.boardSpec(variant);
    } catch {
      throw new UserError('Unknown board variant');
    }
    if (spec.id === 'blitz') {
      const outdated = [...this.seats, ...this.spectators.values()].some((p) => p && !p.isBot && p.connected && p.blitz === false);
      if (outdated) throw new UserError('Everyone at the table needs to reload before playing Blitz');
    }
    this.variant = spec.id;
    this.changed();
  }

  start(userId) {
    this.requireHost(userId);
    this.requireLobby();
    this.beginGame();
    this.changed();
  }

  endTable(userId) {
    const { player } = this.requireHost(userId);
    if (!this.instanceId) throw new UserError('Only Discord tables can end a game');
    if (!this.game || this.game.phase === 'over') throw new UserError('There is no active game to end');
    this.doRematch();
    this.teamLogs = [[], []];
    this.banterTimers.forEach(clearTimeout);
    this.banterTimers.clear();
    this.changed();
    this.hooks.onTableEnded?.(this, { id: player.id, name: player.name });
  }

  // start() without the host check: a unanimous vote goes straight to the next round
  beginGame() {
    const colors = this.paintColors();
    const humans = [0, 1, 2, 3].filter((seat) => this.seats[seat] && !this.seats[seat].isBot);
    humans.forEach((seat) => Object.assign(this.seats[seat], { missed: 0, idle: false, away: false }));
    this.swapOffers = [];
    this.teamLogs = [[], []];
    this.rematchVotes.clear();
    this.diceSnapshot = null;
    this.placedPlayers = {};
    this.game = rules.createGame(this.seats, { rng: secureDie, teams: this.teams, starter: this.pickStarter(), boardSeat: humans.length === 1 ? humans[0] : null, variant: this.variant, houseRules: this.houseRules });
    if (colors) this.game.colors = colors.map((color, seat) => color || SEAT_COLORS[seat]);
    // Who actually took each seat's turns: rolls = all turns, botRolls = the bot played them (timeouts, away,
    // disconnected), plus rolls/sixes/captures someone else made for this seat, which never count towards its stats
    this.game.played = [0, 1, 2, 3].map(() => ({ rolls: 0, botRolls: 0, coveredRolls: 0, coveredSixes: 0, coveredCaptures: 0 }));
    this.humansAtStart = humans.length;
  }

  pickStarter() {
    const champions = [0, 1, 2, 3].filter((s) => this.seats[s] && this.lastWinners.includes(this.seats[s].id));
    if (champions.length) return { seat: champions[randomInt(champions.length)], reason: 'winner' };
    const active = [0, 1, 2, 3].filter((s) => this.seats[s]);
    return { seat: active[randomInt(active.length)], reason: 'wheel' };
  }

  // A host press fires instantly; anyone else's press toggles a vote. All votes in = next round.
  rematch(userId) {
    const { player } = this.require(userId);
    if (!this.game || this.game.phase !== 'over') throw new UserError('The game is not over yet');
    if (player.id === this.hostId) {
      this.doRematch();
      this.changed();
      return;
    }
    const now = Date.now();
    if (now - (player.lastVote || 0) < REACTION_COOLDOWN_MS) return;
    player.lastVote = now;
    const on = !this.rematchVotes.delete(player.id);
    if (on) this.rematchVotes.add(player.id);
    Object.assign(player, { away: false, idle: false, missed: 0 });
    rules.addLog(this.game, on ? `${player.name} wants a rematch` : `${player.name} backed out of the rematch`, null);
    const fired = this.maybeRematch();
    this.changed();
    this.hooks.onRematchVote?.(this, { id: player.id, name: player.name, on, fired });
  }

  rematchNeeded() {
    return this.seats.filter((p) => p && !p.isBot && p.connected && !p.away && !p.idle && p.id !== this.hostId);
  }

  rematchStatus() {
    const needed = this.rematchNeeded();
    const voters = needed.filter((p) => this.rematchVotes.has(p.id)).map((p) => p.id);
    const pending = needed.filter((p) => !this.rematchVotes.has(p.id)).map((p) => p.id);
    return { voters, pending };
  }

  maybeRematch() {
    if (!this.game || this.game.phase !== 'over') return false;
    const { voters, pending } = this.rematchStatus();
    if (!voters.length || pending.length) return false;
    this.doRematch();
    if (this.seats.filter(Boolean).length >= 2) this.beginGame();
    return true;
  }

  doRematch() {
    this.lastWinners = this.game.winners?.map((s) => this.seats[s]?.id).filter(Boolean) || [];
    this.game = null;
    this.diceSnapshot = null;
    // Activity seats held by closed clients free up for the next round instead of staying locked
    const gone = (p) => p.standIn || (this.instanceId && !p.isBot && !p.connected);
    this.seats = this.seats.map((p) => (p && gone(p) ? null : p));
    this.ensureDistinctBotMarbles();
    this.seats.forEach((p) => p && delete p.troll);
    this.seatColors = [null, null, null, null];
    this.rematchVotes.clear();
    if (!this.hostPlayer()) {
      const next = this.seats.find((p) => p && !p.isBot && p.connected);
      if (next) this.setHost(next);
      else this.hostId = null;
    }
  }

  coverFor(seat) {
    return rules.coverFor(this.game, this.seats, seat);
  }

  // Returns who is acting for the turn: 'self', or 'partner' when covering for an away teammate.
  // Acting on your own turn also brings you back from being away.
  requireTurn(userId) {
    const { seat, player } = this.require(userId);
    const turn = this.game?.turn;
    const kind = turn === seat ? 'self' : turn !== undefined && this.coverFor(turn) === player ? 'partner' : null;
    if (!kind) throw new UserError("It's not your turn");
    Object.assign(player, { missed: 0, idle: false }, kind === 'self' ? { away: false, coveredBy: null } : {});
    return kind;
  }

  // Bookkeeping for rewards and stats (see game.played in start)
  recordRoll(seat, kind) {
    const played = this.game.played?.[seat];
    if (!played) return;
    played.rolls += 1;
    if (kind === 'bot') played.botRolls += 1;
    if (kind !== 'self') played.coveredRolls += 1;
    if (kind !== 'self' && this.game.lastRoll?.die === 6) played.coveredSixes += 1;
  }

  recordMove(seat, kind) {
    const played = this.game.played?.[seat];
    if (played && kind !== 'self' && this.game.lastMove?.capture) played.coveredCaptures += 1;
  }

  roll(userId) {
    const kind = this.requireTurn(userId);
    if (this.game.phase !== 'roll') throw new UserError('Pick a marble to move first');
    this.playRoll(kind);
    this.changed();
  }

  playRoll(kind, record = true) {
    const seat = this.game.turn;
    rules.roll(this.game, secureDie);
    if (record) this.recordRoll(seat, kind);
    if (this.game.lastRoll.rule === 'pitySpawn') {
      if (record) this.recordMove(seat, kind);
      this.afterMove();
    }
  }

  move(userId, moveId) {
    const diceStunt = this.liveDiceStunt();
    if (diceStunt) {
      if (!this.findViewer(userId)) throw new UserError('You are not in this room');
      if (userId !== diceStunt.byUserId) this.requireTurn(userId);
      if (this.game.phase !== 'move') throw new UserError('Roll the dice first');
      const mv = this.game.legalMoves.find((m) => m.id === moveId);
      if (!mv) throw new UserError("That move isn't allowed");
      const placements = this.game.placements?.slice();
      rules.move(this.game, moveId);
      if (placements) this.game.placements = placements;
      if (this.game.phase === 'over') {
        this.game.winners = null;
        this.game.phase = 'move';
      }
      const activeDie = diceStunt.dice.find((d) => d.id === diceStunt.activeDieId && !d.burnedAt) || diceStunt.dice.find((d) => !d.burnedAt && d.die === this.game.die);
      if (activeDie) activeDie.burnedAt = Date.now();
      const extraCells = (mv.path || []).map((cell) => ({ seat: mv.seat, cell, marble: mv.marble }));
      nudgeStuntDice(diceStunt, this.game.marbles, this.game.variant, extraCells);
      this.queueStuntDie(diceStunt);
      this.changed();
      return;
    }
    const kind = this.requireTurn(userId);
    if (this.game.phase !== 'move') throw new UserError('Roll the dice first');
    if (!this.game.legalMoves.some((m) => m.id === moveId)) throw new UserError("That move isn't allowed");
    const seat = this.game.turn;
    rules.move(this.game, moveId);
    this.recordMove(seat, kind);
    this.afterMove();
    this.changed();
  }

  // "Step away": the bot (or, in 2v2, your partner) plays your turns until you come back
  stepAway(userId, away) {
    const { player } = this.require(userId);
    if (!this.game || this.game.phase === 'over') throw new UserError('You can only step away during a game');
    if (!!player.away === away) return;
    Object.assign(player, { away, coveredBy: null }, away ? {} : { idle: false, missed: 0 });
    const mate = this.seats[rules.partnerOf(this.seats.indexOf(player))];
    if (mate?.coveredBy === player.id) mate.coveredBy = null;
    rules.addLog(this.game, away ? `${player.name} stepped away` : `${player.name} is back`);
    this.changed();
  }

  // 2v2: the bot plays for an away player unless their teammate opts in to play for them
  coverTeammate(userId, on) {
    const { seat, player } = this.require(userId);
    const mate = this.seats[rules.partnerOf(seat)];
    if (this.game?.mode !== 'teams' || this.game.phase === 'over') throw new UserError('Only in a 2v2 game');
    if (!mate || mate.isBot || !mate.away) throw new UserError("Your teammate hasn't stepped away");
    if (player.away || player.idle) throw new UserError("You're away yourself");
    if ((mate.coveredBy === player.id) === on) return;
    mate.coveredBy = on ? player.id : null;
    rules.addLog(this.game, on ? `${player.name} is playing for ${mate.name}` : `${player.name} handed ${mate.name} back to the bot`);
    this.changed();
  }

  afterMove() {
    this.botBanter();
    const botGame = this.humansAtStart < 2;
    if (this.game.phase !== 'over') {
      for (const [rank, seat] of (this.game.placements || []).entries()) {
        const player = this.seats[seat];
        if (!player?.userId || player.isBot || this.placedPlayers[seat]) continue;
        const placed = { seat, userId: player.userId, name: player.name, away: !!player.away || !!player.idle || player.connected === false };
        this.placedPlayers[seat] = placed;
        const reward = this.hooks.onPlacement?.(this, { player: placed, won: rank === 0, botGame });
        if (reward) (this.game.placementRewards ??= {})[seat] = reward;
      }
    }
    if (this.game.phase === 'over' && !this.game.rewards) {
      const players = this.seats.map((p, seat) => this.placedPlayers[seat] || (p && !p.isBot && p.userId && { seat, userId: p.userId })).filter(Boolean);
      this.game.rewards = this.hooks.onGameOver?.(this, { players, botGame }) || {};
    }
  }

  react(userId, key, { pack: requestedPack = null, admin = false } = {}) {
    const found = this.findByUser(userId);
    const spectator = !found && this.spectators.get(userId);
    const player = found?.player || spectator;
    if (!player) throw new UserError('You are not in this room');
    const dev = admin || (player.tags || []).includes('dev');
    const tester = dev || (player.tags || []).some((tag) => TESTER_TAGS.includes(tag));
    if (spectator && !tester) throw new UserError('Only players can react');
    if (spectator && !this.game) throw new UserError('Emotes open once the game starts');
    let packId = player.cosmetics?.emotes || DEFAULTS.emotes;
    if (spectator && dev && requestedPack) packId = requestedPack;
    const pack = ITEMS.get(packId);
    const emote = pack?.slot === 'emotes' && (pack.emotes || []).some((e) => e.key === key);
    if (!emote && (spectator || !REACTION_KEYS.includes(key))) throw new UserError('Unknown reaction');
    const now = Date.now();
    const cooldown = tester ? TESTER_REACTION_COOLDOWN_MS : REACTION_COOLDOWN_MS;
    if (now - (player.lastReaction || 0) < cooldown) return;
    player.lastReaction = now;
    if (spectator) this.hooks.onReaction?.(this, { spectator: true, from: player.id, name: player.name, pack: packId, key, t: now });
    else this.hooks.onReaction?.(this, { seat: found.seat, key, t: now });
  }

  // Seated players and spectators can both chat; only seated players get a bubble under their nameplate.
  // channel 'team' (2v2, seated only) goes to the two partners' devices and nowhere else.
  chat(userId, text, channel = 'all') {
    const found = this.findByUser(userId);
    const player = found?.player || this.spectators.get(userId);
    if (!player) throw new UserError('You are not in this room');
    const seat = found ? found.seat : null;
    const clean = cleanChat(text);
    if (!clean) return;
    const now = Date.now();
    player.chatTimes = (player.chatTimes || []).filter((t) => now - t < CHAT_WINDOW_MS);
    if (player.chatTimes.length >= CHAT_BURST || now - (player.chatTimes.at(-1) || 0) < CHAT_GAP_MS) throw new UserError('Whoa, slow down a little!');
    player.chatTimes.push(now);
    if (channel === 'team' && seat !== null && this.game?.mode === 'teams') {
      const entry = { chat: true, team: true, seat, from: player.id, name: player.name, text: clean, t: now };
      const log = this.teamLogs[seat % 2];
      log.push(entry);
      if (log.length > TEAM_LOG_LIMIT) log.splice(0, log.length - TEAM_LOG_LIMIT);
      this.hooks.onTeam?.(this, teamSeats(seat), 'room:teamChat', entry);
      this.hooks.onTeam?.(this, teamSeats(seat), 'room:reaction', { seat, text: clean, team: true, t: now });
      this.touch();
      return;
    }
    const entry = { chat: true, seat, from: player.id, spectator: seat === null, name: player.name, text: clean, t: now };
    this.chatLog.push(entry);
    if (this.chatLog.length > CHAT_LOG_LIMIT) this.chatLog.splice(0, this.chatLog.length - CHAT_LOG_LIMIT);
    if (seat !== null && this.game) this.hooks.onReaction?.(this, { seat, text: clean, t: now });
    this.changed();
  }

  teamLogFor(userId) {
    const found = this.findByUser(userId);
    return found && this.game?.mode === 'teams' ? this.teamLogs[found.seat % 2] : [];
  }

  // Socket ids of the humans sitting in these seats (for team-only messages)
  socketsForSeats(seats) {
    return seats.flatMap((seat) => {
      const p = this.seats[seat];
      return p && !p.isBot && p.sockets ? [...p.sockets] : [];
    });
  }

  // Drop an arrow on the board. Seated players ping their team (2v2) or everyone; spectators only if
  // they're Dev (admin), always to everyone. A team ping at a bot partner gets a little acknowledgement.
  ping(userId, { x, z, type, scope } = {}, { admin = false } = {}) {
    const found = this.findByUser(userId);
    const spectator = !found && this.spectators.get(userId);
    if (!found && !spectator) throw new UserError('You are not in this room');
    if (!found && !admin) throw new UserError('Only players can ping');
    if (!this.game) throw new UserError('Pings open once the game starts');
    const px = Number(x);
    const pz = Number(z);
    if (!Number.isFinite(px) || !Number.isFinite(pz) || Math.abs(px) > PING_BOUND || Math.abs(pz) > PING_BOUND) throw new UserError('Ping a spot on the board');
    const player = found?.player || spectator;
    const now = Date.now();
    if (player.lastPing !== undefined && now - player.lastPing < PING_COOLDOWN_MS) return;
    player.lastPing = now;
    const seat = found ? found.seat : null;
    const toTeam = seat !== null && scope === 'team' && this.game.mode === 'teams';
    const ping = { id: newId(), seat, name: player.name, x: Math.round(px * 100) / 100, z: Math.round(pz * 100) / 100, type: PING_TYPES.includes(type) ? type : 'look', scope: toTeam ? 'team' : 'all', dev: !found, t: now };
    this.touch();
    this.hooks.onPing?.(this, ping, toTeam ? teamSeats(seat) : null);
    const partner = toTeam ? this.seats[rules.partnerOf(seat)] : null;
    if (partner?.isBot) {
      const timer = setTimeout(() => {
        this.banterTimers.delete(timer);
        this.hooks.onPing?.(this, { ...ping, id: newId(), seat: rules.partnerOf(seat), name: partner.name, type: 'ack', t: Date.now() }, teamSeats(seat));
      }, BOT_ACK_MS);
      this.banterTimers.add(timer);
    }
  }

  botBanter() {
    const { game } = this;
    const mv = game.lastMove;
    const say = (seat, key, chance, delay) => {
      if (!this.seats[seat]?.isBot || Math.random() > chance) return;
      const timer = setTimeout(() => {
        this.banterTimers.delete(timer);
        this.hooks.onReaction?.(this, { seat, key, t: Date.now() });
      }, delay);
      this.banterTimers.add(timer);
    };
    const landed = 300 + (mv?.path?.length || 1) * 190;
    if (mv?.capture) {
      say(mv.seat, Math.random() < 0.6 ? 'haha' : 'nice', 0.6, landed + 300);
      say(mv.capture.seat, 'ouch', 0.7, landed + 800);
    }
    if (game.phase === 'over') game.winners.forEach((s, i) => say(s, 'gg', 0.9, 1800 + i * 500));
  }

  changed() {
    this.syncEmpty();
    if (!this.game && !this.painterOn()) {
      [...this.seats, ...this.spectators.values()].forEach((player) => {
        if (player) {
          player.color = null;
          player.pickedAt = null;
        }
      });
    }
    this.maybeFireDiceStorm();
    this.updatePause();
    this.fastFinish();
    this.scheduleAutoplay();
    // Reconnects, profile pushes and timers aren't activity, but a game starting or ending is
    const stage = !this.game ? 'lobby' : this.game.phase === 'over' ? 'over' : 'playing';
    if (stage !== this.stage) {
      this.stage = stage;
      this.touch();
    }
    this.hooks.onChange(this);
  }

  get paused() {
    return this.pausedAt !== null;
  }

  fastFinish() {
    const { game } = this;
    if (!game?.placements || game.phase === 'over' || this.paused || this.liveDiceStunt() || game.stuntPrep) return false;
    const now = Date.now();
    if (!game.active.every((seat) => {
      const player = this.seats[seat];
      return game.placements.includes(seat) || player.isBot ||
        (!player.connected && player.goneAt != null && now - player.goneAt >= AWAY_GRACE_MS);
    })) return false;
    finishPlacements(game, secureDie, (seat, rolled, moved) => {
      if (this.seats[seat].isBot) return;
      if (rolled) this.recordRoll(seat, 'bot');
      if (moved) this.recordMove(seat, 'bot');
    });
    this.afterMove();
    return game.phase === 'over';
  }

  // Every connected player stepped away: nothing moves until someone's back
  updatePause() {
    const live = this.game && this.game.phase !== 'over';
    const here = live ? this.seats.filter((p) => p && !p.isBot && p.connected) : [];
    const paused = here.length > 0 && here.every((p) => p.away);
    if (paused === this.paused) return;
    const now = Date.now();
    // The pause shouldn't eat into a dropped player's reconnect grace
    if (!paused) this.seats.forEach((p) => p?.goneAt != null && (p.goneAt += now - Math.max(p.goneAt, this.pausedAt)));
    this.pausedAt = paused ? now : null;
    clearTimeout(this.pauseTimer);
    this.pauseTimer = paused
      ? setTimeout(() => {
          this.pauseTimer = null;
          if (this.paused) this.hooks.onExpired?.(this);
        }, PAUSE_TTL_MS)
      : null;
    if (live) rules.addLog(this.game, paused ? 'Game paused' : 'Game resumed');
  }

  // Bots, away players and idle players get played for. Unrelated updates (chat, reactions, spectators)
  // keep the running timer, so the turn clock never resets unless the turn itself changes
  scheduleAutoplay() {
    const { game } = this;
    const player = game && game.phase !== 'over' ? this.seats[game.turn] : null;
    const cover = player ? this.coverFor(game.turn) : null;
    if (this.clockOffSeat !== game?.turn) this.clockOffSeat = null;
    for (const [socketId, seat] of this.thanksHolds) if (seat !== game?.turn || game.phase === 'over') this.thanksHolds.delete(socketId);
    const held = this.thanksHolds.size > 0;
    const bit = game?.stunts?.[0];
    const key = player && [game.turn, game.phase, game.lastRoll?.t, game.lastMove?.t, player.id, player.isBot, player.connected, player.idle, player.away, cover?.id, this.clockOffSeat, held, this.paused, bit?.id, bit?.cutAt, game.stuntPrep?.id].join('|');
    if (key && key === this.timerKey && this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.timerKey = key;
    this.turnDeadline = null;
    if (!player || this.paused || this.liveDiceStunt() || game.stuntPrep) return;
    const human = !player.isBot;
    // Waiting on a person: the player themselves, or their partner covering while they're away
    const waiting = human && (cover || (player.connected && !player.idle && !player.away));
    // No turn limit, or a dev bit is playing out this turn: connected players take as long as they like
    if (waiting && (this.turnSeconds === null || this.clockOffSeat === game.turn || held)) return;
    const now = Date.now();
    const base = waiting
      ? this.turnSeconds * 1000
      : !human || player.away
        ? BOT_DELAY_MS + randomInt(0, 400)
        : !player.connected
          ? Math.max(BOT_DELAY_MS, (player.goneAt ?? now) + AWAY_GRACE_MS - now)
          : IDLE_DELAY_MS;
    const delay = base + animationMs(game, now) + (waiting ? 0 : stuntHoldMs(game.stunts, now));
    if (waiting) this.turnDeadline = Date.now() + delay;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerKey = null;
      if (this.game !== game || game.phase === 'over') return;
      if (waiting && !cover) {
        player.missed = (player.missed || 0) + 1;
        if (player.missed >= IDLE_MISSES) player.idle = true;
        rules.addLog(game, `${player.name} ran out of time`, game.turn);
      }
      const seat = game.turn;
      if (game.phase === 'roll') {
        this.playRoll('bot', human);
      } else {
        rules.move(game, chooseMove(game).id);
        if (human) this.recordMove(seat, 'bot');
        this.afterMove();
      }
      this.changed();
    }, delay);
  }

  hasHumans() {
    return this.seats.some((p) => p && !p.isBot) || [...this.spectators.values()].some((p) => p.connected);
  }

  inactiveIn(now = Date.now()) {
    if (!this.game || this.game.phase === 'over' || this.paused || !this.playersConnected()) return null;
    return this.lastActive + INACTIVE_GAME_TTL_MS - now;
  }

  inactiveWarning(now = Date.now()) {
    const remaining = this.inactiveIn(now);
    if (remaining === null || remaining <= 0 || remaining > INACTIVE_GAME_WARN_MS) return null;
    if (this.inactiveWarnedFor === this.lastActive) return null;
    this.inactiveWarnedFor = this.lastActive;
    return remaining;
  }

  isAbandoned(now = Date.now()) {
    if (!this.hasHumans()) return true;
    if (this.paused && now - this.pausedAt > PAUSE_TTL_MS) return true;
    if ((!this.game || this.game.phase === 'over') && now - this.lastActive > IDLE_ROOM_TTL_MS) return true;
    const inactiveIn = this.inactiveIn(now);
    if (inactiveIn !== null && inactiveIn <= 0) return true;
    if (this.playersConnected()) return false;
    // Everyone's gone: the room dies ROOM_TTL_MS after the last human left, even if bots keep moving marbles
    return now - (this.emptyAt ?? this.lastActive) > (this.quickPlay ? QUICK_PLAY_TTL_MS : ROOM_TTL_MS);
  }

  dispose() {
    clearTimeout(this.timer);
    clearTimeout(this.prepTimer);
    clearTimeout(this.pauseTimer);
    clearTimeout(this.restoreTimer);
    this.cancelHostHandoff();
    this.banterTimers.forEach(clearTimeout);
  }

  snapshot() {
    const data = {};
    for (const [key, value] of Object.entries(this)) if (!RESTART_SKIP.has(key)) data[key] = value;
    data.seats = this.seats.map((p) => p && savedPlayer(p));
    data.spectators = [...this.spectators.values()].map(savedPlayer);
    data.rematchVotes = [...this.rematchVotes];
    if (this.game?.stuntPrep) data.game = { ...this.game, stuntPrep: undefined };
    return JSON.parse(JSON.stringify(data));
  }

  static restore(data, hooks, now = Date.now()) {
    const room = new Room(data.code, hooks, data);
    const revive = (p) => p && (p.isBot ? p : { ...p, connected: false, sockets: new Set(), clients: new Map(), goneAt: now });
    const { spectators = [], rematchVotes = [], ...rest } = data;
    const wasEmpty = ![...rest.seats, ...spectators].some((p) => p && !p.isBot && p.connected);
    const emptyAt = typeof rest.emptyAt === 'number' ? rest.emptyAt : wasEmpty && typeof rest.lastActive === 'number' ? rest.lastActive : now;
    Object.assign(room, rest, {
      seats: rest.seats.map(revive),
      rematchVotes: new Set(rematchVotes),
      returningSpectators: new Set(spectators.map((p) => p.userId)),
      emptyAt,
    });
    if (room.instanceId) room.restoreTimer = setTimeout(() => room.releaseMissing(), AWAY_GRACE_MS);
    return room;
  }

  releaseMissing() {
    this.restoreTimer = null;
    [...this.seats].forEach((p) => p && !p.isBot && !p.connected && this.seats.includes(p) && !this.inLiveGame(p.userId) && this.leave(p.userId));
  }

  view() {
    const now = Date.now();
    const effectiveColors = this.paintColors();
    const colors = effectiveColors ? effectiveColors.map((color, seat) => color || SEAT_COLORS[seat]) : undefined;
    const gameView =
      this.game && (this.game.hits || this.game.stunts || colors)
        ? {
            ...this.game,
            ...(colors ? { colors } : {}),
            ...(this.game.hits ? { hits: (this.game.hits || []).map(({ t, undoneAt, ...h }) => ({ ...h, age: now - t, undone: !!undoneAt, undoneAge: undoneAt ? now - undoneAt : null })) } : {}),
            ...(this.game.stunts
              ? {
                  stunts: (this.game.stunts || []).map(({ t, cutAt, byUserId, dice, ...s }) => ({
                    ...s,
                    age: now - t,
                    cut: !!cutAt,
                    cutAge: cutAt ? now - cutAt : null,
                    ...(dice
                      ? {
                          dice: dice.map(({ burnedAt, ...d }) => ({
                            ...d,
                            burned: !!burnedAt,
                            burnedAge: burnedAt ? now - burnedAt : null,
                          })),
                        }
                      : {}),
                  })),
                }
              : {}),
          }
        : this.game;
    return {
      code: this.code,
      hostId: this.hostId,
      activity: !!this.instanceId,
      teams: this.teams,
      variant: this.game?.variant || this.variant,
      turnSeconds: this.turnSeconds,
      houseRules: { ...this.houseRules },
      ...(colors ? { colors } : {}),
      painter: {
        on: this.painterOn(),
        owners: this.seats.flatMap((player, seat) => (this.painterOwner(player) ? [seat] : [])),
      },
      seats: this.seats.map((p, s) => p && {
        id: p.id,
        name: p.name,
        avatar: p.avatar ?? null,
        userId: p.userId ?? null,
        isBot: p.isBot,
        connected: p.connected,
        // ms until a disconnected player's reconnect grace runs out and the bot plays at normal speed
        coverGrace: p.connected || p.away || p.isBot ? 0 : Math.max(0, Math.min(AWAY_GRACE_MS, (p.goneAt ?? now) + AWAY_GRACE_MS - (this.paused ? this.pausedAt : now))),
        idle: !!p.idle,
        away: !!p.away,
        coveredBy: p.coveredBy ?? null,
        devices: p.sockets?.size || 0,
        cosmetics: p.troll ? { ...p.cosmetics, ...p.troll } : p.cosmetics,
        ...(effectiveColors?.[s] ? { color: effectiveColors[s] } : {}),
        level: p.level,
        tags: p.tags || [],
        badges: p.badges || [],
      }),
      // Relative, so client clock skew doesn't matter
      turnEndsIn: this.turnDeadline ? Math.max(0, this.turnDeadline - Date.now()) : null,
      paused: this.paused,
      pauseEndsIn: this.paused ? Math.max(0, this.pausedAt + PAUSE_TTL_MS - Date.now()) : null,
      spectators: [...this.spectators.values()].map((p) => ({ id: p.id, userId: p.userId ?? null, name: p.name, connected: p.connected, cosmetics: p.cosmetics, tags: p.tags || [], badges: p.badges || [] })),
      swapOffers: this.swapOffers,
      rematch: this.game?.phase === 'over' ? this.rematchStatus() : null,
      chat: this.chatLog,
      // Hit and stunt ages are relative too, so every client plays the bit on the same beat
      game: gameView,
    };
  }

  // Compact overview for the admin "active games" list
  summary() {
    const { game } = this;
    return {
      code: this.code,
      activity: !!this.instanceId,
      guildId: this.guildId || null,
      empty: !this.anyoneConnected(),
      phase: !game ? 'lobby' : game.phase === 'over' ? 'over' : 'playing',
      teams: this.teams,
      variant: game?.variant || this.variant,
      openSeats: this.seats.filter((p) => !p).length,
      humans: this.seats.filter((p) => p && !p.isBot).length,
      players: this.seats.map((p, seat) => p && { seat, name: p.name, isBot: !!p.isBot, away: !p.isBot && (!p.connected || !!p.idle || !!p.away), home: game ? game.marbles[seat]?.filter((m) => m.zone === 'home').length ?? 0 : 0 }).filter(Boolean),
      spectators: this.spectators.size,
      createdAt: this.createdAt,
      lastActive: this.lastActive,
      startedAt: game?.startedAt ?? null,
    };
  }
}

const DEFAULT_MAX_ROOMS = 400;

function resolveMaxRooms(explicit) {
  if (explicit !== undefined) return Number(explicit) || 0;
  if (process.env.MAX_ROOMS === undefined || process.env.MAX_ROOMS === '') return DEFAULT_MAX_ROOMS;
  const parsed = Number(process.env.MAX_ROOMS);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : DEFAULT_MAX_ROOMS;
}

class RoomManager {
  constructor(hooks) {
    this.rooms = new Map();
    this.instances = new Map();
    this.hooks = hooks;
    this.maxRooms = resolveMaxRooms(hooks?.maxRooms);
  }

  create(options) {
    if (this.maxRooms > 0 && this.rooms.size >= this.maxRooms) {
      throw new UserError('Sorry, the server is busy right now. Please try again in a minute!');
    }
    let code;
    do code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (this.rooms.has(code));
    const room = new Room(code, this.hooks, options);
    this.rooms.set(code, room);
    return room;
  }

  get(code) {
    const room = this.rooms.get(String(code ?? '').trim().toUpperCase());
    if (!room) throw new UserError('Room not found, check the code');
    return room;
  }

  cleanInstanceId(instanceId) {
    const id = String(instanceId || '').slice(0, 64);
    if (!/^[\w-]+$/.test(id)) throw new UserError('Invalid activity instance');
    return id;
  }

  trackInstance(room) {
    if (!room.instanceId) return;
    let codes = this.instances.get(room.instanceId);
    if (!codes) {
      codes = new Set();
      this.instances.set(room.instanceId, codes);
    }
    codes.add(room.code);
  }

  instanceRooms(instanceId) {
    const id = this.cleanInstanceId(instanceId);
    const codes = this.instances.get(id);
    if (!codes) return [];
    const list = [];
    for (const code of codes) {
      const room = this.rooms.get(code);
      if (room) list.push(room);
      else codes.delete(code);
    }
    if (!codes.size) this.instances.delete(id);
    return list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.code.localeCompare(b.code));
  }

  listInstance(instanceId) {
    return this.instanceRooms(instanceId).map((room, i) => ({
      ...room.summary(),
      tableNumber: i + 1,
    }));
  }

  createForInstance(instanceId, { guildId = null, channelId = null, defaults, blitz } = {}) {
    const id = this.cleanInstanceId(instanceId);
    const existing = this.instanceRooms(id);
    if (existing.length >= MAX_INSTANCE_ROOMS) throw new UserError('Too many tables open in this voice channel');
    const room = this.create({ instanceId: id, guildId, channelId, defaults, blitz });
    this.trackInstance(room);
    return room;
  }

  forInstance(instanceId, { guildId = null, channelId = null, code = null, userId = null, defaults, blitz } = {}) {
    const id = this.cleanInstanceId(instanceId);
    const existing = this.instanceRooms(id);
    if (code) {
      const wanted = String(code).trim().toUpperCase();
      const match = existing.find((room) => room.code === wanted);
      if (!match) throw new UserError('Table not found in this voice channel');
      return match;
    }
    if (userId) {
      const seated = existing.find((room) => room.seats.some((p) => p && !p.isBot && p.userId === userId));
      if (seated) return seated;
    }
    const openLobby = existing.find((room) => !room.game && room.seats.some((p) => !p));
    if (openLobby) return openLobby;
    if (existing.length) return existing[0];
    return this.createForInstance(id, { guildId, channelId, defaults, blitz });
  }

  // Rooms with at least one human in them, live games first without reshuffling on activity
  list() {
    const order = { playing: 0, lobby: 1, over: 2 };
    return [...this.rooms.values()]
      .filter((room) => room.hasHumans())
      .map((room) => room.summary())
      .sort((a, b) => order[a.phase] - order[b.phase] || (b.createdAt || 0) - (a.createdAt || 0) || a.code.localeCompare(b.code));
  }

  roomsWithUser(userId) {
    return [...this.rooms.values()].filter((room) => room.findViewer(userId));
  }

  reassignPlacedPlayer(fromId, intoId) {
    for (const room of this.rooms.values()) {
      if (room.game?.phase === 'over') continue;
      const placed = Object.values(room.placedPlayers);
      if (room.findByUser(intoId) || placed.some((player) => player.userId === intoId)) continue;
      for (const player of placed) {
        if (player.userId === fromId) player.userId = intoId;
      }
    }
  }

  close(room, reason = 'The table closed') {
    if (this.rooms.get(room.code) !== room) return;
    room.dispose();
    this.rooms.delete(room.code);
    if (room.instanceId) {
      const codes = this.instances.get(room.instanceId);
      if (codes) {
        codes.delete(room.code);
        if (!codes.size) this.instances.delete(room.instanceId);
      }
    }
    this.hooks.onClosed?.(room, reason);
  }

  snapshot() {
    return [...this.rooms.values()].filter((room) => room.hasHumans()).map((room) => room.snapshot());
  }

  restore(list, now = Date.now()) {
    let restored = 0;
    for (const data of list) {
      try {
        if (this.rooms.has(data.code)) continue;
        const room = Room.restore(data, this.hooks, now);
        this.rooms.set(room.code, room);
        this.trackInstance(room);
        const lastActive = room.lastActive;
        room.changed();
        room.lastActive = lastActive;
        restored += 1;
      } catch (err) {
        console.error('[rooms] restore', data?.code, err);
      }
    }
    return restored;
  }

  sweep(now = Date.now()) {
    for (const room of this.rooms.values()) {
      const warning = room.inactiveWarning(now);
      if (warning !== null) this.hooks.onInactive?.(room, Math.ceil(warning / 60000));
      const inactiveIn = room.inactiveIn(now);
      if (room.isAbandoned(now)) this.close(room, inactiveIn !== null && inactiveIn <= 0 ? 'The table closed after 15 minutes of inactivity' : 'The table closed');
    }
  }
}

module.exports = { Room, RoomManager, UserError };
