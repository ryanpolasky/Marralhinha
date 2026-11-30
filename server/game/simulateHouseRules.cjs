const assert = require('node:assert/strict');
const rules = require('../../src/shared/rules');

const ACTION_CAP = 12000;

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function simulateHouseRules(play) {
  const repeats = Number(process.env.HOUSE_RULE_GAMES || 2);
  let games = 0;
  let maxActions = 0;
  let seed = 0;
  for (const variant of ['classic', 'blitz']) {
    for (const [players, teams] of [[2, false], [3, false], [4, false], [4, true]]) {
      for (let mask = 0; mask < 2 ** rules.HOUSE_RULE_KEYS.length; mask++) {
        const houseRules = Object.fromEntries(rules.HOUSE_RULE_KEYS.filter((_, i) => mask & (1 << i)).map(key => [key, true]));
        if (teams && houseRules.placements) continue;
        for (let repeat = 0; repeat < repeats; repeat++) {
          const seats = Array.from({ length: 4 }, (_, seat) => seat < players ? { id: String(seat), name: `Bot ${seat}`, isBot: true } : null);
          const options = { variant, teams, houseRules };
          const config = { seats, options, random: seeded(++seed) };
          try {
            maxActions = Math.max(maxActions, play(config));
            games++;
          } catch (error) {
            throw new Error(`seed=${seed} players=${players} options=${JSON.stringify(options)}: ${error.message}`, { cause: error });
          }
        }
      }
    }
  }
  return { games, maxActions };
}

function playToEnd(game, act) {
  let actions = 0;
  while (game.phase !== 'over') {
    assert.ok(++actions <= ACTION_CAP, 'action cap exceeded');
    assert.ok(game.active.includes(game.turn), 'inactive seat got a turn');
    assert.ok(!rules.isFinished(game, rules.controlledSeat(game)), 'finished seat still controls its marbles');
    assert.ok(!game.placements?.includes(game.turn), 'placed player got another turn');
    if (game.phase === 'move') assert.ok(game.legalMoves.length, 'move phase has no legal move');
    else assert.equal(game.phase, 'roll');
    act();
  }
  if (game.houseRules?.placements) {
    assert.deepEqual([...game.placements].sort(), [...game.active].sort());
    assert.deepEqual(game.winners, [game.placements[0]]);
  } else {
    assert.equal(game.placements, undefined);
    assert.equal(game.winners.length, game.mode === 'teams' ? 2 : 1);
  }
  return actions;
}

module.exports = { simulateHouseRules, playToEnd };
