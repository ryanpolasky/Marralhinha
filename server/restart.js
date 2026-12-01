const fs = require('fs');

const MAX_AGE_MS = 15 * 60 * 1000;

function saveRooms(rooms, file, now = Date.now()) {
  const list = rooms.snapshot();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ savedAt: now, rooms: list }));
  fs.renameSync(tmp, file);
  return list.length;
}

function loadRooms(rooms, file, now = Date.now()) {
  if (!fs.existsSync(file)) return 0;
  try {
    const { savedAt, rooms: list } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return now - savedAt < MAX_AGE_MS && Array.isArray(list) ? rooms.restore(list, now) : 0;
  } catch (err) {
    console.error('[rooms] load', err);
    return 0;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

module.exports = { saveRooms, loadRooms, MAX_AGE_MS };
