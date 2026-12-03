const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RoomManager } = require('./rooms');
const { saveRooms, loadRooms, MAX_AGE_MS } = require('./restart');

const hooks = () => ({ onChange: () => {} });
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'marra-')), 'rooms.json');

function liveRoom(manager) {
  const room = manager.create();
  room.join({ userId: 'u1', name: 'Ana' });
  room.join({ userId: 'u2', name: 'Rui' });
  room.attach('u1', 's1');
  room.attach('u2', 's2');
  room.addBot('u1', 1);
  room.chat('u1', 'oi');
  room.join({ userId: 'u3', name: 'Zé' });
  room.attach('u3', 's3');
  room.start('u1');
  return room;
}

test('a live game survives a save and load with everyone reconnecting to their seats', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e6 });
  const before = new RoomManager(hooks());
  const room = liveRoom(before);
  const file = tmpFile();
  assert.strictEqual(saveRooms(before, file), 1);
  before.rooms.forEach((r) => r.dispose());

  const after = new RoomManager(hooks());
  assert.strictEqual(loadRooms(after, file), 1);
  assert.ok(!fs.existsSync(file));
  const back = after.get(room.code);
  t.after(() => back.dispose());
  assert.deepStrictEqual(back.game.marbles, room.game.marbles);
  assert.strictEqual(back.game.turn, room.game.turn);
  assert.strictEqual(back.hostId, room.hostId);
  assert.deepStrictEqual(back.chatLog, room.chatLog);
  assert.ok(back.seats.every((p) => !p || p.isBot || (!p.connected && p.sockets.size === 0)));
  assert.strictEqual(back.spectators.size, 0);

  const ana = back.join({ userId: 'u1', name: 'Ana' });
  back.attach('u1', 'n1');
  assert.strictEqual(ana.id, room.seats[0].id);
  assert.ok(back.view().seats[0].connected);
  assert.strictEqual(back.join({ userId: 'u3', name: 'Zé' }).id, room.seats[3].id);
});

test('a returning lobby spectator stays a spectator instead of grabbing a free seat', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e6 });
  const before = new RoomManager(hooks());
  const room = before.create();
  room.join({ userId: 'u1', name: 'Ana' });
  room.attach('u1', 's1');
  room.join({ userId: 'u2', name: 'Rui' }, { spectate: true });
  room.attach('u2', 's2');
  const after = new RoomManager(hooks());
  after.restore(before.snapshot());
  const back = after.get(room.code);
  back.join({ userId: 'u2', name: 'Rui' });
  assert.strictEqual(back.findByUser('u2'), null);
  assert.ok(back.spectators.has('u2'));
});

test('activity rooms map back to their instance, and pending heavy bits are dropped', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e6 });
  const before = new RoomManager(hooks());
  const room = before.forInstance('inst-1');
  room.join({ userId: 'u1', name: 'Ana' });
  room.attach('u1', 's1');
  room.addBot('u1', 1);
  room.start('u1');
  room.game.stuntPrep = { id: 'x', kind: 'ufo' };
  const after = new RoomManager(hooks());
  after.restore(before.snapshot());
  before.rooms.forEach((r) => r.dispose());
  const back = after.forInstance('inst-1');
  t.after(() => back.dispose());
  assert.strictEqual(back.code, room.code);
  assert.strictEqual(back.game.stuntPrep, undefined);
});

test('activity lobby seats whose players never come back free up after the reconnect grace', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e6 });
  const before = new RoomManager(hooks());
  const room = before.forInstance('inst-2');
  room.join({ userId: 'u1', name: 'Ana' });
  room.join({ userId: 'u2', name: 'Rui' });
  room.attach('u1', 's1');
  room.attach('u2', 's2');
  const after = new RoomManager(hooks());
  after.restore(before.snapshot());
  const back = after.forInstance('inst-2');
  t.after(() => back.dispose());
  back.join({ userId: 'u1', name: 'Ana' });
  back.attach('u1', 'n1');
  t.mock.timers.tick(20000);
  assert.ok(back.seats.some((p) => p?.userId === 'u1'));
  assert.ok(!back.seats.some((p) => p?.userId === 'u2'));
});

test('releasing two missing players from a finished activity game survives the rematch firing in between', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e6 });
  const before = new RoomManager(hooks());
  const room = before.forInstance('inst-3');
  ['u1', 'u2', 'u3', 'u4'].forEach((id, i) => {
    room.join({ userId: id, name: id });
    room.attach(id, `s${i}`);
  });
  room.start('u1');
  room.game.phase = 'over';
  room.game.rewards = {};
  room.rematch(room.seats.find((p) => p.userId !== 'u1' && p.userId !== 'u3' && p.userId !== 'u4').userId);
  const after = new RoomManager(hooks());
  after.restore(before.snapshot());
  before.rooms.forEach((r) => r.dispose());
  const back = after.forInstance('inst-3');
  t.after(() => back.dispose());
  ['u1', 'u2'].forEach((id) => {
    back.join({ userId: id, name: id });
    back.attach(id, `n${id}`);
  });
  assert.doesNotThrow(() => t.mock.timers.tick(20000));
  assert.ok(!back.seats.some((p) => p && ['u3', 'u4'].includes(p.userId)));
});

test('an empty room keeps its cleanup clocks across a restart', (t) => {
  const before = new RoomManager(hooks());
  const room = before.create();
  room.join({ userId: 'u1', name: 'Ana' });
  room.attach('u1', 's1');
  room.detach('u1', 's1');
  room.emptyAt = 1e6;
  room.lastActive = 1e6;
  t.after(() => room.dispose());

  const snapshot = before.snapshot();
  assert.strictEqual(snapshot[0].emptyAt, 1e6);
  const after = new RoomManager(hooks());
  after.restore(snapshot, 1e6 + 60_000);
  const back = after.get(room.code);
  t.after(() => back.dispose());
  assert.strictEqual(back.emptyAt, 1e6);
  assert.strictEqual(back.lastActive, 1e6);
  assert.strictEqual(back.isAbandoned(1e6 + 10 * 60 * 1000 + 1), true);

  delete snapshot[0].emptyAt;
  const legacy = new RoomManager(hooks());
  legacy.restore(snapshot, 1e6 + 60_000);
  const migrated = legacy.get(room.code);
  t.after(() => migrated.dispose());
  assert.strictEqual(migrated.emptyAt, 1e6);
});

test('stale or broken snapshots are ignored and cleaned up', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ savedAt: Date.now() - MAX_AGE_MS - 1, rooms: [{ code: 'OLD1', seats: [] }] }));
  const manager = new RoomManager(hooks());
  assert.strictEqual(loadRooms(manager, file), 0);
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file, '{nope');
  assert.strictEqual(loadRooms(manager, file), 0);
  assert.strictEqual(manager.rooms.size, 0);
});
