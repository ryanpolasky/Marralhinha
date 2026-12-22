function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function diffRoomState(prev, next, { logPatch = null, omitLog = false } = {}) {
  if (!isPlainObject(prev) || !isPlainObject(next) || prev.code !== next.code) return null;
  const set = {};
  const unset = [];

  for (const k of Object.keys(prev)) {
    if (k === '_rev' || k === 'game') continue;
    if (!Object.prototype.hasOwnProperty.call(next, k)) unset.push(k);
  }
  for (const k of Object.keys(next)) {
    if (k === '_rev' || k === 'game') continue;
    if (!Object.prototype.hasOwnProperty.call(prev, k) || !deepEqual(prev[k], next[k])) {
      set[k] = next[k];
    }
  }

  let gameSet = null;
  let gameUnset = null;

  if (isPlainObject(prev.game) && isPlainObject(next.game)) {
    const gSet = {};
    const gUnset = [];
    for (const k of Object.keys(prev.game)) {
      if (k === 'log' || k === 'logPatch') continue;
      if (!Object.prototype.hasOwnProperty.call(next.game, k)) gUnset.push(k);
    }
    for (const k of Object.keys(next.game)) {
      if (k === 'log' || k === 'logPatch') continue;
      if (!Object.prototype.hasOwnProperty.call(prev.game, k) || !deepEqual(prev.game[k], next.game[k])) {
        gSet[k] = next.game[k];
      }
    }
    if (logPatch) {
      gSet.logPatch = { drop: logPatch.drop, add: logPatch.add };
    } else if (!omitLog && !deepEqual(prev.game.log, next.game.log)) {
      gSet.log = next.game.log;
    }
    if (Object.keys(gSet).length) gameSet = gSet;
    if (gUnset.length) gameUnset = gUnset;
  } else if (!deepEqual(prev.game, next.game)) {
    set.game = next.game;
  }

  const delta = {};
  if (Object.keys(set).length) delta.set = set;
  if (unset.length) delta.unset = unset;
  if (gameSet) delta.gameSet = gameSet;
  if (gameUnset) delta.gameUnset = gameUnset;
  return delta;
}

function applyRoomDelta(prev, delta) {
  if (!isPlainObject(prev) || !isPlainObject(delta)) return null;
  if (delta.code && prev.code !== delta.code) return null;
  if (typeof delta.base === 'number' && prev._rev !== delta.base) return null;

  const out = { ...prev };
  if (Array.isArray(delta.unset)) {
    for (const k of delta.unset) delete out[k];
  }
  if (isPlainObject(delta.set)) {
    Object.assign(out, delta.set);
  }
  if (isPlainObject(delta.gameSet) || Array.isArray(delta.gameUnset)) {
    if (!isPlainObject(out.game)) return null;
    const nextGame = { ...out.game };
    if (Array.isArray(delta.gameUnset)) {
      for (const k of delta.gameUnset) delete nextGame[k];
    }
    if (isPlainObject(delta.gameSet)) {
      const { logPatch, ...rest } = delta.gameSet;
      Object.assign(nextGame, rest);
      if (logPatch) {
        nextGame.log = (prev.game?.log || []).slice(logPatch.drop).concat(logPatch.add);
      }
    }
    out.game = nextGame;
  }
  if (typeof delta.rev === 'number') out._rev = delta.rev;
  return out;
}

module.exports = { deepEqual, diffRoomState, applyRoomDelta };
