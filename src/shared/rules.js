const BOARDS = require('./boards.json');
const { START_WHEEL_SPIN_MS } = require('./timing');

const CLASSIC = BOARDS.classic;
const specOf = (state) => state?.spec || CLASSIC;
const boardSpec = (variant = 'classic') => {
  const spec = BOARDS[variant];
  if (!spec) throw new Error('Unknown board variant');
  return spec;
};

const TRACK_LEN = CLASSIC.trackLen;
const ARM = CLASSIC.arm;
const MARBLES = CLASSIC.marbles;
const HOME_LEN = CLASSIC.home;
const LAST_TRACK = CLASSIC.lastTrack;
const LOG_LIMIT = 100;
const HOUSE_RULE_KEYS = Object.freeze(['speeding', 'mustCapture', 'wildCenter', 'pitySpawn', 'exactFinish', 'placements']);

function normalizeHouseRules(options = {}, teams = false) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.entries(options).some(([key, enabled]) => !HOUSE_RULE_KEYS.includes(key) || typeof enabled !== 'boolean')) {
    throw new Error('Invalid house rules');
  }
  return Object.fromEntries(HOUSE_RULE_KEYS.filter((key) => options[key] === true && (key !== 'placements' || !teams)).map((key) => [key, true]));
}

const countsForLuck = (options) => !options?.speeding && !options?.pitySpawn;

const entryIdx = (seat, spec = CLASSIC) => (seat * spec.arm + spec.entry) % spec.trackLen;
const exitCorner = (seat, spec = CLASSIC) => (seat * spec.arm + spec.exit) % spec.trackLen;
const entryCorners = (seat, spec = CLASSIC) => spec.corners.map((o) => (seat * spec.arm + o) % spec.trackLen);
const progressOf = (seat, idx, spec = CLASSIC) => (idx - entryIdx(seat, spec) + spec.trackLen) % spec.trackLen;
const idxOf = (seat, progress, spec = CLASSIC) => (entryIdx(seat, spec) + progress) % spec.trackLen;
const partnerOf = (seat) => (seat + 2) % 4;

// In 2v2 a present partner plays an away player's turn, but only once they've opted in (otherwise the bot does)
const coverFor = (game, seats, seat) => {
  if (game?.mode !== 'teams' || !seats[seat]?.away) return null;
  const partner = seats[partnerOf(seat)];
  return partner && seats[seat].coveredBy === partner.id && !partner.isBot && partner.connected && !partner.away && !partner.idle ? partner : null;
};

const cellKey = (seat, pos) => {
  if (pos.zone === 'track') return `t${pos.idx}`;
  if (pos.zone === 'center') return 'c';
  if (pos.zone === 'home') return `h${seat}-${pos.slot}`;
  return null;
};

const rollDie = () => 1 + Math.floor(Math.random() * 6);
const effectiveTeams = (seats, teams) => !!teams && [0, 1, 2, 3].every((seat) => seats[seat]);

// `starter` skips the dice roll-off: { seat, reason: 'wheel' | 'winner' }. The starter also lends their board to the table.
function createGame(seats, { rng = rollDie, teams = false, starter = null, boardSeat = null, variant = 'classic', houseRules } = {}) {
  const spec = boardSpec(variant);
  const active = [0, 1, 2, 3].filter((s) => seats[s]);
  if (active.length < 2) throw new Error('Need at least 2 players');
  const state = {
    variant: spec.id,
    spec,
    mode: effectiveTeams(seats, teams) ? 'teams' : 'solo',
    active,
    names: seats.map((p) => (p ? p.name : null)),
    marbles: [0, 1, 2, 3].map((s) => (seats[s] ? Array.from({ length: spec.marbles }, () => ({ zone: 'base' })) : [])),
    turn: null,
    phase: 'roll',
    die: null,
    lastRoll: null,
    lastMove: null,
    legalMoves: [],
    winners: null,
    startedAt: Date.now(),
    log: [],
    stats: [0, 1, 2, 3].map(() => ({
      rolls: 0,
      pips: 0,
      sixes: 0,
      captures: 0,
      captured: 0,
      shortcuts: 0,
      evictions: 0,
      centerCur: 0,
      longestCenter: 0,
      heartbreaks: 0,
      sixStreak: 0,
      bestStreak: 0,
      noMoves: 0,
      steps: 0,
    })),
    pick: null,
    boardSeat: null,
  };
  const enabled = normalizeHouseRules(houseRules, state.mode === 'teams');
  if (Object.keys(enabled).length) state.houseRules = enabled;
  if (enabled.speeding) state.turnSixes = 0;
  if (enabled.pitySpawn) state.deadRolls = [0, 0, 0, 0];
  if (enabled.placements) state.placements = [];
  if (starter && active.includes(starter.seat)) {
    state.turn = starter.seat;
    state.pick = { seat: starter.seat, reason: starter.reason, t: Date.now() };
    const who = state.names[starter.seat];
    const board = boardSeat !== null && active.includes(boardSeat) ? boardSeat : starter.seat;
    const boardName = board === starter.seat ? 'their' : `${state.names[board]}'s`;
    const text = starter.reason === 'winner' ? `${who} won last round, so ${who} starts on ${boardName} board` : `The wheel lands on ${who}! ${who} starts and we play on ${boardName} board`;
    // The wheel entry is stamped at its landing and held until then, so the feed can't spoil the spin
    pushLog(state, starter.reason === 'wheel' ? { text, seat: starter.seat, t: state.pick.t + START_WHEEL_SPIN_MS, hold: true } : { text, seat: starter.seat, t: Date.now() });
  } else state.turn = rollOff(state, rng);
  state.boardSeat = boardSeat !== null && active.includes(boardSeat) ? boardSeat : state.turn;
  return state;
}

function rollOff(state, rng) {
  let contenders = state.active;
  for (;;) {
    const rolls = contenders.map((s) => [s, rng()]);
    addLog(state, `Roll-off: ${rolls.map(([s, d]) => `${state.names[s]} ${d}`).join(', ')}`);
    const best = Math.max(...rolls.map(([, d]) => d));
    contenders = rolls.filter(([, d]) => d === best).map(([s]) => s);
    if (contenders.length === 1) {
      addLog(state, `${state.names[contenders[0]]} starts!`, contenders[0]);
      return contenders[0];
    }
  }
}

function pushLog(state, entry) {
  state.log.push(entry);
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

function addLog(state, text, seat = null) {
  pushLog(state, { text, seat, t: Date.now() });
}

const isFinished = (state, seat) => state.marbles[seat].length > 0 && state.marbles[seat].every((p) => p.zone === 'home');

const isFriendly = (state, owner, seat) => seat === owner || (state.mode === 'teams' && seat === partnerOf(owner));

function controlledSeat(state) {
  const seat = state.turn;
  return state.mode === 'teams' && isFinished(state, seat) ? partnerOf(seat) : seat;
}

function occupancy(state) {
  const map = new Map();
  state.active.forEach((seat) =>
    state.marbles[seat].forEach((pos, marble) => {
      const key = cellKey(seat, pos);
      if (key) map.set(key, { seat, marble });
    })
  );
  return map;
}

function stepPath(seat, pos, n, spec = CLASSIC) {
  const cells = [];
  let { zone } = pos;
  let progress = zone === 'track' ? progressOf(seat, pos.idx, spec) : null;
  let slot = zone === 'home' ? pos.slot : null;
  for (let i = 0; i < n; i++) {
    if (zone === 'track') {
      if (progress >= spec.lastTrack) {
        zone = 'home';
        slot = 0;
      } else progress++;
    } else if (++slot >= spec.home) return null;
    cells.push(zone === 'track' ? { zone, idx: idxOf(seat, progress, spec) } : { zone, slot });
  }
  return cells;
}

function computeLegalMoves(state) {
  if (state.phase !== 'move') return [];
  const owner = controlledSeat(state);
  const spec = specOf(state);
  const { die } = state;
  const occ = occupancy(state);
  const oneOrSix = die === 1 || die === 6;
  const moves = [];
  const deepest = state.houseRules?.exactFinish
    ? Array.from({ length: spec.home }, (_, i) => spec.home - i - 1).find((slot) => !occ.has(cellKey(owner, { zone: 'home', slot })))
    : null;

  const tryLand = (marble, kind, to, from, path = [to]) => {
    const hit = occ.get(cellKey(owner, to));
    if (hit && isFriendly(state, owner, hit.seat)) return;
    moves.push({ seat: owner, marble, kind, from, to, path, capture: hit || null });
  };

  let baseOffered = false;
  state.marbles[owner].forEach((pos, marble) => {
    if (pos.zone === 'base') {
      if (!oneOrSix || baseOffered) return;
      baseOffered = true;
      tryLand(marble, 'enter', { zone: 'track', idx: entryIdx(owner, spec) }, pos);
    } else if (pos.zone === 'center') {
      if (oneOrSix) {
        const exit = exitCorner(owner, spec);
        const targets = state.houseRules?.wildCenter ? [exit, ...entryCorners(owner, spec)] : [exit];
        targets.forEach((idx) => tryLand(marble, 'exitCenter', { zone: 'track', idx }, pos));
      }
    } else {
      const path = stepPath(owner, pos, die, spec);
      const blocked = !path || path.slice(0, -1).some((cell) => occ.get(cellKey(owner, cell))?.seat === owner);
      if (!blocked) {
        const to = path[path.length - 1];
        if (deepest === null || to.zone !== 'home' || to.slot === deepest) tryLand(marble, 'step', to, pos, path);
      }
      if (oneOrSix && pos.zone === 'track' && entryCorners(owner, spec).includes(pos.idx)) {
        tryLand(marble, 'enterCenter', { zone: 'center' }, pos);
      }
    }
  });
  const legal = state.houseRules?.mustCapture && moves.some((m) => m.capture) ? moves.filter((m) => m.capture) : moves;
  return legal.map((m, id) => ({ ...m, id }));
}

function nextSeat(state, from) {
  for (let i = 1; i <= 4; i++) {
    const seat = (from + i) % 4;
    if (state.active.includes(seat) && !state.placements?.includes(seat)) return seat;
  }
  return from;
}

function endTurn(state, rollAgain) {
  state.phase = 'roll';
  state.legalMoves = [];
  if (!rollAgain) {
    state.turn = nextSeat(state, state.turn);
    if (state.houseRules?.speeding) state.turnSixes = 0;
  }
}

function pityMove(state, owner) {
  const row = state.marbles[owner];
  const marble = row.findIndex((pos) => pos.zone === 'base');
  if (marble === -1 || row.some((pos) => pos.zone !== 'base' && pos.zone !== 'home')) return null;
  const to = { zone: 'track', idx: entryIdx(owner, specOf(state)) };
  const hit = occupancy(state).get(cellKey(owner, to));
  if (hit && isFriendly(state, owner, hit.seat)) return null;
  return { id: 0, seat: owner, marble, kind: 'enter', from: row[marble], to, path: [to], capture: hit || null };
}

function roll(state, rng = rollDie) {
  if (state.phase !== 'roll') throw new Error('Not time to roll');
  const die = rng();
  state.die = die;
  const stats = state.stats[state.turn];
  stats.rolls++;
  stats.pips += die;
  if (die === 6) {
    stats.sixes++;
    stats.sixStreak = (stats.sixStreak || 0) + 1;
    stats.bestStreak = Math.max(stats.bestStreak || 0, stats.sixStreak);
  } else {
    stats.sixStreak = 0;
  }
  state.active.forEach((s) => {
    const st = state.stats[s];
    if (state.marbles[s].some((p) => p.zone === 'center')) {
      st.centerCur = (st.centerCur || 0) + 1;
      st.longestCenter = Math.max(st.longestCenter || 0, st.centerCur);
    } else {
      st.centerCur = 0;
    }
  });
  const seat = state.turn;
  const owner = controlledSeat(state);
  if (state.houseRules?.speeding) state.turnSixes = die === 6 ? (state.turnSixes || 0) + 1 : 0;
  const speeding = state.houseRules?.speeding && state.turnSixes >= 3;
  state.phase = 'move';
  state.legalMoves = speeding ? [] : computeLegalMoves(state);
  const dead = state.legalMoves.length === 0 && !speeding;
  let spawn = null;
  if (state.houseRules?.pitySpawn) {
    state.deadRolls[seat] = dead && state.marbles[owner].every((pos) => pos.zone === 'base' || pos.zone === 'home') ? state.deadRolls[seat] + 1 : 0;
    if (state.deadRolls[seat] >= 3) {
      spawn = pityMove(state, owner);
      if (spawn) state.deadRolls[seat] = 0;
    }
  }
  if (dead) stats.noMoves = (stats.noMoves || 0) + 1;
  const noMoves = !spawn && (dead || speeding === true);
  state.lastRoll = { seat, die, noMoves, t: Date.now(), ...(speeding ? { rule: 'speeding' } : spawn ? { rule: 'pitySpawn' } : {}) };
  const helping = owner !== seat ? ` (for ${state.names[owner]})` : '';
  addLog(state, `${state.names[seat]} rolled a ${die}${helping}${speeding ? ', speeding ends the turn' : spawn ? ', pity spawn' : noMoves ? ', no moves' : ''}`, seat);
  if (spawn) {
    state.legalMoves = [spawn];
    return move(state, spawn.id, false);
  }
  if (noMoves) endTurn(state, die === 6 && !speeding);
  return state;
}

function move(state, moveId, rollAgain = state.die === 6) {
  if (state.phase !== 'move') throw new Error('Not time to move');
  const mv = state.legalMoves.find((m) => m.id === moveId);
  if (!mv) throw new Error('Illegal move');
  const { seat, marble, to, capture } = mv;
  const spec = specOf(state);
  state.marbles[seat][marble] = to;
  if (capture) {
    state.marbles[capture.seat][capture.marble] = { zone: 'base' };
    const turnStats = state.stats[state.turn];
    turnStats.captures++;
    state.stats[capture.seat].captured++;
    if (to.zone === 'center') {
      turnStats.evictions = (turnStats.evictions || 0) + 1;
      state.stats[capture.seat].centerCur = 0;
    }
    if (to.zone === 'track' && progressOf(capture.seat, to.idx, spec) >= spec.lastTrack - spec.arm) {
      turnStats.heartbreaks = (turnStats.heartbreaks || 0) + 1;
    }
  }
  if (mv.kind === 'enterCenter') state.stats[state.turn].shortcuts++;
  if (mv.kind === 'exitCenter') state.stats[seat].centerCur = 0;
  if (mv.kind === 'step') state.stats[state.turn].steps = (state.stats[state.turn].steps || 0) + mv.path.length;
  state.lastMove = { seat, marble, kind: mv.kind, from: mv.from, to, path: mv.path, capture, t: Date.now() };

  const who = state.names[seat];
  const verb = { enter: 'brought a marble into play', enterCenter: 'jumped into the center', exitCenter: 'took the shortcut out of the center', step: `moved ${state.die}` }[mv.kind];
  addLog(state, `${who} ${verb}${to.zone === 'home' && mv.from.zone !== 'home' ? ' and reached home!' : ''}${capture ? ` and captured ${state.names[capture.seat]}!` : ''}`, seat);

  if (isFinished(state, seat) && mv.from.zone !== 'home') addLog(state, `${who} has all ${specOf(state).marbles} marbles home!`, seat);

  if (state.placements && isFinished(state, seat) && !state.placements.includes(seat)) {
    state.placements.push(seat);
    rollAgain = false;
  }
  const winners = findWinners(state);
  if (winners) {
    state.winners = winners;
    state.phase = 'over';
    state.legalMoves = [];
    addLog(state, `${winners.map((s) => state.names[s]).join(' & ')} win${winners.length === 1 ? 's' : ''}!`, winners[0]);
    return state;
  }
  endTurn(state, rollAgain);
  return state;
}

function findWinners(state) {
  if (state.mode === 'teams') {
    for (const seat of [0, 1]) {
      if (isFinished(state, seat) && isFinished(state, partnerOf(seat))) return [seat, partnerOf(seat)];
    }
    return null;
  }
  if (state.placements) {
    if (state.placements.length !== state.active.length - 1) return null;
    state.placements.push(state.active.find((seat) => !state.placements.includes(seat)));
    return [state.placements[0]];
  }
  const done = state.active.find((s) => isFinished(state, s));
  return done === undefined ? null : [done];
}

module.exports = {
  BOARDS,
  CLASSIC,
  specOf,
  boardSpec,
  TRACK_LEN,
  ARM,
  MARBLES,
  HOME_LEN,
  LAST_TRACK,
  HOUSE_RULE_KEYS,
  effectiveTeams,
  normalizeHouseRules,
  countsForLuck,
  entryIdx,
  exitCorner,
  entryCorners,
  progressOf,
  idxOf,
  partnerOf,
  coverFor,
  createGame,
  computeLegalMoves,
  controlledSeat,
  isFinished,
  roll,
  move,
  addLog,
  pushLog,
};
