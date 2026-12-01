const { parentPort } = require('worker_threads');
const { renderRoomPngUncached, roomCode } = require('./og');

parentPort.on('message', ({ id, code: value }) => {
  try {
    const code = roomCode(value);
    if (!code) throw new Error('Invalid room code');
    parentPort.postMessage({ id, png: renderRoomPngUncached(code) });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message });
  }
});

