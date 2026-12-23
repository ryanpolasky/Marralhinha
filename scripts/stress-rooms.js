#!/usr/bin/env node
const { randomInt } = require('crypto');
const { io } = require('socket.io-client');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}

const BASE_URL = (arg('url', 'http://127.0.0.1:3001') || '').replace(/\/$/, '');
const PLAYERS = Math.min(4, Math.max(2, Number(arg('players', 4))));
const DURATION_SEC = Math.max(3, Number(arg('duration', 10)));
const BATCH_SIZE = Math.max(1, Number(arg('batch', 15)));
const STRESS_KEY = arg('stress-key', process.env.STRESS_TEST_KEY || '');
const STAGES_ARG = arg('stages', '');
const ROOMS = Math.max(1, Number(arg('rooms', 50)));
const RUN_CHARS = '0123456789abe';
const RUN_PREFIX = `S${Array.from({ length: 7 }, () => RUN_CHARS[randomInt(RUN_CHARS.length)]).join('')}_`;
const pendingSignups = new Set();
let stopping = false;

const STAGES = STAGES_ARG
  ? STAGES_ARG.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
  : [ROOMS];

function pct(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

async function guestToken(name) {
  if (stopping) throw new Error('stress test is stopping');
  const request = (async () => {
    const headers = { 'Content-Type': 'application/json' };
    if (STRESS_KEY) headers['x-stress-key'] = STRESS_KEY;
    const res = await fetch(`${BASE_URL}/api/auth/guest`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      let msg = `guest auth failed: ${res.status}`;
      try {
        const body = await res.json();
        if (body?.error) msg = body.error;
      } catch {}
      const err = new Error(msg);
      err.quota = /too many new accounts/i.test(msg) || res.status === 429;
      throw err;
    }
    const data = await res.json();
    return data.token;
  })();
  pendingSignups.add(request);
  try {
    return await request;
  } finally {
    pendingSignups.delete(request);
  }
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

async function cleanupStressUsers() {
  const res = await fetch(`${BASE_URL}/api/stress/cleanup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-stress-key': STRESS_KEY },
    body: JSON.stringify({ prefix: RUN_PREFIX }),
  });
  let body = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) throw new Error(body?.error || `stress cleanup failed: ${res.status}`);
  return { deleted: body?.deleted || 0, skipped: body?.skipped || 0 };
}

async function run() {
  console.log(`Stress test target: ${BASE_URL}`);
  console.log(`Stages: ${STAGES.join(' -> ')} rooms x ${PLAYERS} sockets, ${DURATION_SEC}s hold per stage`);
  console.log(`Run prefix: ${RUN_PREFIX}`);

  const sockets = [];
  const activeRooms = [];
  let roomSeq = 0;
  let accountCleanup = null;
  let cleanupPromise = null;

  let stageStateMsgs = 0;
  let stagePatchMsgs = 0;
  let stageBytesIn = 0;

  const cleanup = () => {
    if (!cleanupPromise) {
      cleanupPromise = (async () => {
        await Promise.all(
          activeRooms.flatMap((r) => r.socks.map((s) => (s.connected ? emitAck(s, 'room:leave', {}) : Promise.resolve())))
        );
        for (const s of sockets) {
          try { s.close(); } catch {}
        }
        await Promise.allSettled([...pendingSignups]);
        if (!STRESS_KEY) {
          accountCleanup = { unavailable: true };
          return;
        }
        try {
          accountCleanup = await cleanupStressUsers();
        } catch (err) {
          accountCleanup = { error: err.message };
        }
      })();
    }
    return cleanupPromise;
  };
  const exitAfterCleanup = async (code) => {
    stopping = true;
    await cleanup();
    process.exit(code);
  };
  process.on('SIGINT', () => exitAfterCleanup(130));
  process.on('SIGTERM', () => exitAfterCleanup(143));

  let lastCleanRooms = 0;
  let tippingReason = '';

  for (const targetRooms of STAGES) {
    const toAdd = Math.max(0, targetRooms - activeRooms.length);
    const createMs = [];
    const startMs = [];
    let busyErrors = 0;
    let quotaErrors = 0;
    let otherErrors = 0;
    let rollsSent = 0;
    stageStateMsgs = 0;
    stagePatchMsgs = 0;
    stageBytesIn = 0;

    console.log(`\n--- Stage: ${targetRooms} rooms (${targetRooms * PLAYERS} sockets, +${toAdd} new) ---`);

    for (let added = 0; added < toAdd; added += BATCH_SIZE) {
      const count = Math.min(BATCH_SIZE, toAdd - added);
      await Promise.all(
        Array.from({ length: count }, async () => {
          const idx = roomSeq++;
          try {
            const roomSocks = [];
            for (let p = 0; p < PLAYERS; p++) {
              const token = await guestToken(`${RUN_PREFIX}${idx}_${p}`);
              const sock = await connectSocket(token);
              sock.on('room:state', (st) => {
                stageStateMsgs += 1;
                stageBytesIn += Buffer.byteLength(JSON.stringify(st));
              });
              sock.on('room:patch', (pt) => {
                stagePatchMsgs += 1;
                stageBytesIn += Buffer.byteLength(JSON.stringify(pt));
              });
              sockets.push(sock);
              roomSocks.push(sock);
            }

            const created = await emitAck(roomSocks[0], 'room:create', {});
            if (created.error) {
              if (/busy|full/i.test(created.error)) busyErrors += 1;
              else otherErrors += 1;
              for (const s of roomSocks) s.close();
              return;
            }
            createMs.push(created.ms);

            for (let p = 1; p < roomSocks.length; p++) {
              const joined = await emitAck(roomSocks[p], 'room:join', { code: created.code });
              if (joined.error) {
                otherErrors += 1;
                for (const s of roomSocks) s.close();
                return;
              }
            }

            const started = await emitAck(roomSocks[0], 'game:start', {});
            if (started.error) {
              otherErrors += 1;
              for (const s of roomSocks) s.close();
              return;
            }
            startMs.push(started.ms);
            activeRooms.push({ code: created.code, socks: roomSocks });
          } catch (err) {
            if (err?.quota) quotaErrors += 1;
            else otherErrors += 1;
          }
        })
      );
    }

    const activeStart = Date.now();
    const interval = setInterval(() => {
      for (const r of activeRooms) {
        for (const s of r.socks) {
          if (s.connected) {
            s.emit('game:roll', {}, () => {});
            rollsSent += 1;
          }
        }
      }
    }, 1500);

    await new Promise((r) => setTimeout(r, DURATION_SEC * 1000));
    clearInterval(interval);
    const elapsedSec = Math.max(0.1, (Date.now() - activeStart) / 1000);

    const p50Create = pct(createMs, 0.5);
    const p95Create = pct(createMs, 0.95);
    const p50Start = pct(startMs, 0.5);
    const p95Start = pct(startMs, 0.95);

    console.log(`  Active rooms:    ${activeRooms.length} / ${targetRooms}`);
    console.log(`  Create p50/p95:  ${p50Create} ms / ${p95Create} ms`);
    console.log(`  Start  p50/p95:  ${p50Start} ms / ${p95Start} ms`);
    console.log(`  Rolls sent:      ${rollsSent} (${elapsedSec.toFixed(1)}s)`);
    console.log(`  State / Patch:   ${stageStateMsgs} full / ${stagePatchMsgs} patches`);
    console.log(`  Inbound traffic: ${(stageBytesIn / 1024 / elapsedSec).toFixed(1)} KB/s total`);
    console.log(`  Busy rejections: ${busyErrors}`);
    console.log(`  Quota errors:    ${quotaErrors}`);
    console.log(`  Other errors:    ${otherErrors}`);

    if (quotaErrors > 0) {
      tippingReason = `Hit guest signup rate limit at ${targetRooms} rooms (${quotaErrors} quota errors). Set STRESS_TEST_KEY on the server and pass --stress-key to bypass the 30/hr IP limit during stress testing.`;
      break;
    }
    if (busyErrors > 0) {
      tippingReason = `Hit graceful MAX_ROOMS cap at ${targetRooms} rooms (${busyErrors} busy rejections, ${activeRooms.length} active).`;
      break;
    }
    const maxErr = Math.floor(targetRooms / 20);
    if (activeRooms.length === 0 || otherErrors > maxErr || activeRooms.length < targetRooms - maxErr) {
      tippingReason = `Error/connection ceiling reached at ${targetRooms} rooms (${otherErrors} errors, ${activeRooms.length}/${targetRooms} active).`;
      break;
    }
    if (p95Create > 1000 || p95Start > 1000) {
      tippingReason = `Latency ceiling reached at ${targetRooms} rooms (create p95=${p95Create}ms, start p95=${p95Start}ms).`;
      break;
    }

    lastCleanRooms = activeRooms.length;
  }

  await cleanup();

  const cleanupLine = accountCleanup?.unavailable
    ? 'skipped, pass --stress-key so stress guests can be deleted'
    : accountCleanup?.error
      ? `failed (${accountCleanup.error})`
      : accountCleanup
        ? `${accountCleanup.deleted} deleted, ${accountCleanup.skipped} skipped`
        : 'not run';

  console.log('\n============================================================');
  console.log('Summary:');
  console.log(`  Last clean stage: ${lastCleanRooms} rooms (${lastCleanRooms * PLAYERS} concurrent sockets)`);
  console.log(`  Tipping point:    ${tippingReason || 'Not reached (passed all stages).'}`);
  console.log(`  Guest cleanup:    ${cleanupLine}`);
  console.log('============================================================');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
