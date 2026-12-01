const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../src/shared/rules');
const { chooseMove } = require('../../src/shared/bot');
const { simulateHouseRules, playToEnd } = require('./simulateHouseRules.cjs');

test('bots finish seeded games across all board, seat and house-rule combinations', (t) => {
  const result = simulateHouseRules(({ seats, options, random }) => {
    const original = Math.random;
    Math.random = random;
    try {
      const game = rules.createGame(seats, options);
      return playToEnd(game, () => {
        if (game.phase === 'roll') rules.roll(game);
        else rules.move(game, chooseMove(game).id);
      });
    } finally {
      Math.random = original;
    }
  });
  t.diagnostic(JSON.stringify(result));
});

const base = { zone: 'base' };
const home = (slot) => ({ zone: 'home', slot });
const track = (idx) => ({ zone: 'track', idx });
const roll = (game, die) => rules.roll(game, () => die);
const setup = (houseRules, { n = 4, variant = 'classic', teams = false } = {}) => rules.createGame(
  Array.from({ length: 4 }, (_, seat) => seat < n ? { name: `P${seat}` } : null),
  { houseRules, teams, variant, starter: { seat: 0, reason: 'winner' } },
);

test('default and explicitly disabled house rules share the legacy game shape and behavior', () => {
  const implicit = setup(undefined, { n: 2 });
  const off = setup(Object.fromEntries(rules.HOUSE_RULE_KEYS.map((key) => [key, false])), { n: 2 });
  for (const game of [implicit, off]) {
    assert.equal(Object.hasOwn(game, 'houseRules'), false);
    assert.equal(Object.hasOwn(game, 'placements'), false);
    for (let i = 0; i < 3; i++) {
      roll(game, 6);
      assert.equal(game.lastRoll.noMoves, false);
      rules.move(game, game.legalMoves[0].id);
      assert.equal(game.turn, 0);
    }
    roll(game, 2);
    rules.move(game, game.legalMoves[0].id);
    assert.equal(game.turn, 1);
  }
  assert.deepEqual(implicit.marbles, off.marbles);
  assert.deepEqual(implicit.stats, off.stats);
});

test('speeding gives no move on the third six but resets on a new turn', () => {
  const game = setup({ speeding: true }, { n: 2 });
  for (let i = 0; i < 2; i++) {
    roll(game, 6);
    rules.move(game, chooseMove(game).id);
  }
  const positions = structuredClone(game.marbles);
  roll(game, 6);
  assert.equal(game.lastRoll.rule, 'speeding');
  assert.equal(game.turn, 1);
  assert.deepEqual(game.marbles, positions);
  roll(game, 2);
  roll(game, 6);
  assert.equal(game.lastRoll.rule, undefined);
  assert.equal(game.turnSixes, 1);
  assert.equal(game.stats[0].bestStreak, 4);
});

test('wild center offers every corner on either 1 or 6, with normal captures and friendly blocking', () => {
  for (const variant of ['classic', 'blitz']) for (const die of [1, 6]) {
    const game = setup({ wildCenter: true }, { variant });
    const [friendly, enemy, empty] = rules.entryCorners(0, game.spec);
    game.marbles[0][0] = { zone: 'center' };
    game.marbles[0][1] = track(friendly);
    game.marbles[1][0] = track(enemy);
    roll(game, die);
    const exits = game.legalMoves.filter((m) => m.kind === 'exitCenter');
    assert.deepEqual(exits.map((m) => m.to.idx), [rules.exitCorner(0, game.spec), enemy, empty]);
    rules.move(game, exits.find((m) => m.capture).id);
    assert.deepEqual(game.marbles[1][0], base);
  }
});

test('must capture preserves multiple captures, including a base entry and a center jump; bots only pick legal moves', () => {
  const game = setup({ mustCapture: true });
  game.marbles[0][0] = track(rules.entryCorners(0)[0]);
  game.marbles[1][0] = track(rules.entryIdx(0));
  game.marbles[2][0] = { zone: 'center' };
  roll(game, 1);
  assert.deepEqual(game.legalMoves.map((m) => m.kind).sort(), ['enter', 'enterCenter']);
  assert.ok(game.legalMoves.includes(chooseMove(game)));
  assert.throws(() => rules.move(game, 2), /Illegal move/);
  const wild = setup({ wildCenter: true, mustCapture: true });
  wild.marbles[0][0] = { zone: 'center' };
  wild.marbles[1][0] = track(rules.entryCorners(0)[2]);
  roll(wild, 6);
  assert.deepEqual(wild.legalMoves.map((m) => m.kind), ['exitCenter']);
  assert.equal(chooseMove(wild).capture.seat, 1);
});

test('pity spawn on a third dead roll consumes the turn and uses normal spawn captures', () => {
  const game = setup({ pitySpawn: true }, { n: 2 });
  game.marbles[0][0] = home(4);
  game.marbles[1][0] = track(rules.entryIdx(0));
  for (let i = 0; i < 2; i++) {
    roll(game, 3);
    assert.equal(game.lastRoll.noMoves, true);
    game.turn = 0;
  }
  roll(game, 3);
  assert.equal(game.lastRoll.rule, 'pitySpawn');
  assert.equal(game.lastRoll.seat, 0);
  assert.equal(game.turn, 1);
  assert.equal(game.phase, 'roll');
  assert.deepEqual(game.marbles[0][1], track(rules.entryIdx(0)));
  assert.deepEqual(game.marbles[1][0], base);
  assert.equal(game.stats[0].captures, 1);
  assert.equal(game.deadRolls[0], 0);
});

test('pity resets on a playable roll and cannot spawn onto a teammate', () => {
  const game = setup({ pitySpawn: true }, { teams: true });
  game.marbles[2][0] = track(rules.entryIdx(0));
  for (let i = 0; i < 3; i++) {
    game.turn = 0;
    roll(game, 3);
    assert.equal(game.lastRoll.noMoves, true);
  }
  assert.ok(game.marbles[0].every((p) => p.zone === 'base'));
  game.marbles[2][0] = base;
  game.turn = 0;
  roll(game, 1);
  assert.equal(game.deadRolls[0], 0);
  assert.equal(game.legalMoves[0].kind, 'enter');
});

test('exact finish requires the deepest open slot, and a blocked slot cannot be jumped', () => {
  const game = setup({ exactFinish: true });
  game.marbles[0][0] = track(rules.idxOf(0, rules.LAST_TRACK));
  game.marbles[0][1] = home(4);
  roll(game, 2);
  assert.equal(game.legalMoves.length, 0);
  game.turn = 0;
  roll(game, 4);
  assert.deepEqual(game.legalMoves.map((m) => m.to), [home(3)]);
  const blocked = setup({ exactFinish: true });
  blocked.marbles[0][0] = home(0);
  blocked.marbles[0][1] = home(2);
  roll(blocked, 4);
  assert.deepEqual(blocked.legalMoves, []);
  blocked.turn = 0;
  roll(blocked, 2);
  assert.deepEqual(blocked.legalMoves.map((m) => m.to), [home(4)]);
});

test('placements skips finishers even on sixes, ends before last place finishes and retains first as sole winner', () => {
  const game = setup({ placements: true });
  const finish = (seat, die) => {
    game.turn = seat;
    game.marbles[seat] = [track(rules.idxOf(seat, rules.LAST_TRACK - die + 1)), home(1), home(2), home(3), home(4)];
    roll(game, die);
    rules.move(game, game.legalMoves[0].id);
  };
  finish(1, 6);
  assert.equal(game.phase, 'roll');
  assert.equal(game.turn, 2);
  assert.deepEqual(game.placements, [1]);
  game.turn = 0;
  roll(game, 3);
  assert.equal(game.turn, 2);
  finish(3, 1);
  assert.equal(game.phase, 'roll');
  finish(2, 1);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.winners, [1]);
  assert.deepEqual(game.placements, [1, 3, 2, 0]);
});

test('placements is disabled in teams, and only speeding and pity spawn exclude a match from luck races', () => {
  const game = setup({ placements: true }, { teams: true });
  assert.equal(game.houseRules, undefined);
  game.marbles[2] = [0, 1, 2, 3, 4].map(home);
  game.marbles[0] = [track(rules.idxOf(0, rules.LAST_TRACK)), ...[1, 2, 3, 4].map(home)];
  roll(game, 1);
  rules.move(game, game.legalMoves[0].id);
  assert.deepEqual(game.winners, [0, 2]);
  assert.equal(rules.countsForLuck({ placements: true, wildCenter: true, exactFinish: true, mustCapture: true }), true);
  assert.equal(rules.countsForLuck({ speeding: true }), false);
  assert.equal(rules.countsForLuck({ pitySpawn: true }), false);
});
