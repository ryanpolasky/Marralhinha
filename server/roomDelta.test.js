const test = require('node:test');
const assert = require('node:assert/strict');
const { RoomManager } = require('./rooms');
const { diffRoomState, applyRoomDelta } = require('../src/shared/roomDelta');

const mkUser = (id, name, extra = {}) => ({
  userId: id,
  name,
  avatar: null,
  level: 10,
  cosmetics: { marble: 'marble.galaxy', dice: 'dice.gold', board: 'board.classic', plate: 'plate.gold' },
  tags: [],
  badges: [],
  ...extra,
});

test('room state deltas stay lossless across lobby, live game, and admin/dev controls', (t) => {
  let prevView = null;
  let clientState = null;
  let rev = 0;
  let lastLogRev = 0;
  const deltaSizes = [];
  const fullSizes = [];

  const mgr = new RoomManager({
    onChange: (room) => {
      const view = room.view();
      const { rev: logRev, patch: logPatch } = room.logState();
      rev += 1;
      if (!prevView) {
        clientState = JSON.parse(JSON.stringify({ ...view, _rev: rev }));
      } else {
        const opts = view.game && logRev === lastLogRev
          ? { omitLog: true }
          : view.game && logPatch && logPatch.base === lastLogRev
            ? { logPatch }
            : {};
        const delta = diffRoomState(prevView, view, opts);
        assert.ok(delta, 'expected delta for same room');
        const raw = JSON.stringify({ code: room.code, base: rev - 1, rev, ...delta });
        deltaSizes.push(Buffer.byteLength(raw));
        fullSizes.push(Buffer.byteLength(JSON.stringify(view)));
        const nextClient = applyRoomDelta(clientState, JSON.parse(raw));
        assert.ok(nextClient, 'expected delta to apply cleanly');
        const { _rev, ...stripped } = nextClient;
        assert.equal(_rev, rev);
        assert.deepEqual(stripped, JSON.parse(JSON.stringify(view)));
        clientState = nextClient;
      }
      prevView = structuredClone(view);
      lastLogRev = logRev;
    },
  });

  const dev = mkUser('u-dev', 'Ryan', { tags: ['dev'] });
  const p2 = mkUser('u-2', 'Milo');
  const room = mgr.forInstance('vc-test-instance');
  t.after(() => mgr.close(room));
  room.join(dev);
  room.attach(dev.userId, 's-dev', { blitz: true });
  room.join(p2);
  room.attach(p2.userId, 's-2', { blitz: true });
  [0, 1, 2, 3].filter((s) => !room.seats[s]).forEach((s) => room.addBot(dev.userId, s));

  // Painter seat colors + reset (tests optional top-level & game `colors` unset)
  room.setColor(dev.userId, { seat: 0, color: '#ff4d94' });
  room.setColor(dev.userId, { seat: 0, color: null });

  // Start game and run rolls
  room.start(dev.userId);
  const turnUser = room.seats[room.game.turn];
  if (!turnUser.isBot) {
    room.roll(turnUser.userId);
  }

  // Dev admin controls: board override + reset, pauseClock + resume, stunt + cutStunt
  room.setBoard(dev.userId, 'board.neon');
  room.setBoard(dev.userId, null);
  room.pauseClock(dev.userId);
  room.pauseClock(dev.userId);
  room.stunt(dev.userId, { kind: 'rocky', seat: 0, marble: 0 });
  room.cutStunt(dev.userId, room.game.stunts[0].id);

  // End game back to lobby (`game: object -> null`)
  room.endTable(dev.userId);
  assert.equal(clientState.game, null);

  // Verify real bandwidth savings on mid-game deltas
  const avgFull = fullSizes.reduce((a, b) => a + b, 0) / fullSizes.length;
  const avgDelta = deltaSizes.reduce((a, b) => a + b, 0) / deltaSizes.length;
  assert.ok(avgDelta < avgFull * 0.5, `expected deltas (${Math.round(avgDelta)}B) to be <50% of full (${Math.round(avgFull)}B)`);

  mgr.close(room);
});
