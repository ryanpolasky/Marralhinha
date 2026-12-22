#!/usr/bin/env node
const { io } = require('socket.io-client');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}

const BASE_URL = (arg('url', 'http://127.0.0.1:3001') || '').replace(/\/$/, '');
const ROOMS = Math.max(1, Number(arg('rooms', 50)));
const PLAYERS = Math.min(4, Math.max(2, Number(arg('players', 4))));
const DURATION_SEC = Math.max(3, Number(arg('duration', 10)));
const BATCH_SIZE = Math.max(1, Number(arg('batch', 10)));

function pct(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

async function guestToken(name) {
  const res = await fetch(`${BASE_URL}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error(`guest auth failed: ${res.status}`);
  const data = await res.json();
  return data.token;
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const sock = io(BASE_URL, {
      transports: ['websocket'],
      reconnection: false,
      timeout: 15000,
      auth: { token, features: ['blitz', 'logDelta', 'stateDelta'] },
    });
    const timer = setTimeout(() => {
      sock.close();
      reject(new Error('socket connect timeout'));
    }, 15000);
    sock.once('connect', () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function emitAck(sock, event, payload) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    sock.timeout(15000).emit(event, payload, (err, res) => {
      if (err) return resolve({ error: err.message || 'timeout', ms: Date.now() - t0 });
      resolve({ ...(res || {}), ms: Date.now() - t0 });
    });
  });
}

async function run() {
  console.log(`Stress test target: ${BASE_URL}`);
  console.log(`Plan: ${ROOMS} rooms x ${PLAYERS} sockets (${ROOMS * PLAYERS} total), ${DURATION_SEC}s active rolling`);

  const sockets = [];
  const createMs = [];
  const startMs = [];
  let busyErrors = 0;
  let otherErrors = 0;
  let rollsSent = 0;
  let stateMsgs = 0;
  let patchMsgs = 0;
  let bytesIn = 0;

  const cleanup = () => {
    for (const s of sockets) {
      try { s.close(); } catch {}
    }
  };
  process.on('SIGINT', () => { cleanup(); process.exit(130); });

  const startedRooms = [];

  for (let start = 0; start < ROOMS; start += BATCH_SIZE) {
    const end = Math.min(ROOMS, start + BATCH_SIZE);
    await Promise.all(
      Array.from({ length: end - start }, async (_, offset) => {
        const idx = start + offset;
        try {
          const roomSocks = [];
          for (let p = 0; p < PLAYERS; p++) {
            const token = await guestToken(`Stress${idx}_${p}`);
            const sock = await connectSocket(token);
            sock.on('room:state', (st) => {
              stateMsgs += 1;
              bytesIn += Buffer.byteLength(JSON.stringify(st));
            });
            sock.on('room:patch', (pt) => {
              patchMsgs += 1;
              bytesIn += Buffer.byteLength(JSON.stringify(pt));
            });
            sockets.push(sock);
            roomSocks.push(sock);
          }

          const created = await emitAck(roomSocks[0], 'room:create', {});
          if (created.error) {
            if (/busy|full/i.test(created.error)) busyErrors += 1;
            else otherErrors += 1;
            return;
          }
          createMs.push(created.ms);

          for (let p = 1; p < roomSocks.length; p++) {
            const joined = await emitAck(roomSocks[p], 'room:join', { code: created.code });
            if (joined.error) {
              otherErrors += 1;
              return;
            }
          }

          const started = await emitAck(roomSocks[0], 'game:start', {});
          if (started.error) {
            otherErrors += 1;
            return;
          }
          startMs.push(started.ms);
          startedRooms.push({ code: created.code, socks: roomSocks });
        } catch {
          otherErrors += 1;
        }
      })
    );
  }

  const activeStart = Date.now();
  const interval = setInterval(() => {
    for (const r of startedRooms) {
      for (const s of r.socks) {
        s.emit('game:roll', {}, () => {});
        rollsSent += 1;
      }
    }
  }, 1500);

  await new Promise((r) => setTimeout(r, DURATION_SEC * 1000));
  clearInterval(interval);
  const elapsedSec = (Date.now() - activeStart) / 1000;

  cleanup();

  console.log('\nResults:');
  console.log(`  Rooms started:   ${startedRooms.length} / ${ROOMS}`);
  console.log(`  Sockets opened:  ${sockets.length}`);
  console.log(`  Create p50/p95:  ${pct(createMs, 0.5)} ms / ${pct(createMs, 0.95)} ms`);
  console.log(`  Start  p50/p95:  ${pct(startMs, 0.5)} ms / ${pct(startMs, 0.95)} ms`);
  console.log(`  Rolls sent:      ${rollsSent} (${elapsedSec.toFixed(1)}s)`);
  console.log(`  State / Patch:   ${stateMsgs} full / ${patchMsgs} patches`);
  console.log(`  Inbound traffic: ${(bytesIn / 1024 / elapsedSec).toFixed(1)} KB/s total`);
  console.log(`  Busy rejections: ${busyErrors}`);
  console.log(`  Other errors:    ${otherErrors}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
