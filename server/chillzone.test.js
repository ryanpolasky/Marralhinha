const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('./db');
const { Accounts } = require('./accounts');
const { Matches } = require('./matches');
const { RoomManager, UserError } = require('./rooms');

test('RoomManager supports multiple tables per Discord VC instance and restores them', () => {
  const mgr = new RoomManager({ onChange: () => {} });
  const r1 = mgr.forInstance('vc-1', { guildId: '123456789012345678', channelId: '987654321098765432' });
  assert.equal(r1.guildId, '123456789012345678');
  assert.equal(r1.channelId, '987654321098765432');
  r1.join({ id: 'u1', name: 'Alice', equipped: {} }, 'sock1');

  const r2 = mgr.createForInstance('vc-1', { guildId: '123456789012345678', channelId: '987654321098765432' });
  assert.notEqual(r1.code, r2.code);
  r2.join({ id: 'u2', name: 'Bob', equipped: {} }, 'sock2');
  assert.equal(mgr.listInstance('vc-1').length, 2);

  assert.equal(mgr.forInstance('vc-1', { code: r2.code }), r2);
  assert.throws(() => mgr.forInstance('vc-1', { code: 'NOPE' }), /Table not found in this voice channel/);

  const snaps = mgr.snapshot();
  const mgr2 = new RoomManager({ onChange: () => {} });
  mgr2.restore(snaps);
  assert.equal(mgr2.listInstance('vc-1').length, 2);
  for (const r of [...mgr2.rooms.values()]) mgr2.close(r);

  mgr.close(r1);
  assert.equal(mgr.listInstance('vc-1').length, 1);
  mgr.close(r2);
  assert.equal(mgr.listInstance('vc-1').length, 0);
});

test('Chill Zone eventBoard and drawEventRaffle track guild matches, points, and daily ticket caps', () => {
  const db = openDb(':memory:');
  const accounts = new Accounts(db);
  const matches = new Matches(db, accounts);

  try {
    const a = accounts.createUser({ name: 'Alice' });
    const b = accounts.createUser({ name: 'Bob' });
    const guildId = '111111111111111111';
    const otherGuild = '222222222222222222';

    const makeRoom = (gId, awayB = false) => ({
      code: 'ABCD',
      variant: 'classic',
      guildId: gId,
      channelId: '333333333333333333',
      seats: [
        { id: a.id, userId: a.id, name: a.name, isBot: false, away: false, idle: false, connected: true, disconnectedAt: null },
        { id: b.id, userId: b.id, name: b.name, isBot: false, away: awayB, idle: false, connected: true, disconnectedAt: null },
        null,
        null,
      ],
      game: {
        phase: 'over',
        active: [0, 1],
        turns: 20,
        placements: [0, 1],
        winners: [0],
        marbles: [
          [{ zone: 'home' }, { zone: 'home' }, { zone: 'home' }, { zone: 'home' }, { zone: 'home' }],
          [{ zone: 'home' }, { zone: 'track' }, { zone: 'track' }, { zone: 'track' }, { zone: 'track' }],
        ],
        stats: [
          { captures: 2, turns: 10 },
          { captures: 0, turns: 10 },
        ],
        rules: { teams: false },
      },
    });

    for (let i = 0; i < 6; i++) matches.record(makeRoom(guildId));
    matches.record(makeRoom(otherGuild));
    matches.record(makeRoom(guildId, true));

    const board = matches.eventBoard({ guildId });
    assert.equal(board.totalMatches, 7);
    assert.equal(board.entrants, 2);
    const rowA = board.rows.find((r) => r.id === a.id);
    const rowB = board.rows.find((r) => r.id === b.id);
    assert.ok(rowA && rowB);
    assert.equal(rowA.games, 7);
    assert.equal(rowA.wins, 7);
    assert.equal(rowA.tickets, 5);
    assert.equal(rowB.games, 6);
    assert.equal(rowB.tickets, 5);
    assert.ok(rowA.points > rowB.points);

    const draw = matches.drawEventRaffle({ guildId, excludeIds: [a.id] });
    assert.equal(draw.winner.id, b.id);
    assert.equal(draw.totalTickets, 5);
  } finally {
    db.close();
  }
});

test('RoomManager rejects new rooms gracefully when maxRooms is reached', (t) => {
  const mgr = new RoomManager({ onChange: () => {}, maxRooms: 2 });
  const r1 = mgr.create();
  const r2 = mgr.create();
  t.after(() => {
    mgr.close(r1);
    mgr.close(r2);
  });

  assert.throws(
    () => mgr.create(),
    (err) => err instanceof UserError && /busy/i.test(err.message)
  );
  assert.throws(
    () => mgr.createForInstance('vc-full'),
    (err) => err instanceof UserError && /busy/i.test(err.message)
  );

  mgr.close(r1);
  const r3 = mgr.create();
  t.after(() => mgr.close(r3));
  assert.equal(mgr.rooms.size, 2);
});
