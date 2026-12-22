import { mergeRoomState, patchRoomState } from './roomState';
import { diffRoomState } from '../shared/roomDelta';

test('keeps the previous log when the next game state omits it', () => {
  const prev = { game: { log: [{ text: 'Earlier' }] } };
  const next = { code: 'ROOM', game: { turn: 1 } };
  expect(mergeRoomState(prev, next)).toEqual({ ...next, game: { turn: 1, log: prev.game.log } });
});

test('passes through the next state when its game log is present', () => {
  const next = { code: 'ROOM', game: { turn: 1, log: [{ text: 'Latest' }] } };
  expect(mergeRoomState({ game: { log: [{ text: 'Earlier' }] } }, next)).toBe(next);
});

test('uses an empty log when there is no previous game state', () => {
  const next = { code: 'ROOM', game: { turn: 1 } };
  expect(mergeRoomState(null, next)).toEqual({ ...next, game: { turn: 1, log: [] } });
});

test('applies a log patch and removes it from the merged state', () => {
  const previousLog = [{ text: 'Earlier' }, { text: 'Earlier still' }];
  const next = { code: 'ROOM', game: { turn: 1, logPatch: { drop: 0, add: [{ text: 'Latest' }] } } };
  expect(mergeRoomState({ game: { log: previousLog } }, next)).toEqual({
    code: 'ROOM',
    game: { turn: 1, log: [...previousLog, { text: 'Latest' }] },
  });
});

test('applies a patch over a log trimmed to the limit', () => {
  const previousLog = Array.from({ length: 100 }, (_, i) => ({ text: `Entry ${i}` }));
  const next = { game: { logPatch: { drop: 1, add: [{ text: 'New entry' }] } } };
  expect(mergeRoomState({ game: { log: previousLog } }, next).game.log).toEqual([
    ...previousLog.slice(1),
    { text: 'New entry' },
  ]);
});

test('diffRoomState + patchRoomState round-trips game updates, logPatch, and unset keys', () => {
  const prev = {
    _rev: 3,
    code: 'ABCD',
    hostId: 'p1',
    colors: ['#ff0000', '#0000ff', '#ffff00', '#00ff00'],
    seats: [{ id: 'p1', name: 'Ryan', cosmetics: { marble: 'marble.galaxy' } }, null, null, null],
    turnEndsIn: 25000,
    game: {
      turn: 0,
      die: 4,
      boardOverride: 'board.neon',
      colors: ['#ff0000', '#0000ff', '#ffff00', '#00ff00'],
      log: [{ text: 'Start' }],
    },
  };
  const next = {
    code: 'ABCD',
    hostId: 'p1',
    seats: [{ id: 'p1', name: 'Ryan', cosmetics: { marble: 'marble.galaxy' } }, null, null, null],
    turnEndsIn: 24100,
    game: {
      turn: 1,
      die: 6,
      log: [{ text: 'Start' }, { text: 'Ryan rolled 6' }],
    },
  };
  const delta = diffRoomState(prev, next, { logPatch: { drop: 0, add: [{ text: 'Ryan rolled 6' }] } });
  expect(delta.set.seats).toBeUndefined();
  expect(delta.unset).toEqual(['colors']);
  expect(delta.gameUnset.sort()).toEqual(['boardOverride', 'colors']);
  const merged = patchRoomState(prev, { code: 'ABCD', base: 3, rev: 4, ...delta });
  expect(merged).toEqual({ ...next, _rev: 4 });
});

test('patchRoomState returns null on rev or code mismatch so the client resyncs', () => {
  const prev = { _rev: 3, code: 'ABCD', hostId: 'p1', game: null };
  expect(patchRoomState(prev, { code: 'ABCD', base: 5, rev: 6, set: { hostId: 'p2' } })).toBeNull();
  expect(patchRoomState(prev, { code: 'ZZZZ', base: 3, rev: 4, set: { hostId: 'p2' } })).toBeNull();
});
