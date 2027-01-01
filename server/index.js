const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const proxyaddr = require('proxy-addr');
const { Server } = require('socket.io');
const { openDb, transaction, backupDb, DB_FILE } = require('./db');
const { Accounts } = require('./accounts');
const { Economy } = require('./economy');
const { Reports } = require('./reports');
const { Thanks } = require('./thanks');
const { Matches } = require('./matches');
const { Analytics } = require('./analytics');
const discord = require('./discord');
const { createPatchNotesCheck } = require('./patchnotes');
const { createApi } = require('./api');
const { RoomManager, UserError } = require('./rooms');
const { diffRoomState } = require('../src/shared/roomDelta');
const { legalRoutes } = require('./legal');
const { saveRooms, loadRooms } = require('./restart');
const { roomCode, roomMeta } = require('./og');
const { renderRoomPngQueued } = require('./ogqueue');

const PORT = Number(process.env.PORT) || 3001;
const ROOMS_FILE = process.env.ROOMS_SNAPSHOT_PATH || path.join(path.dirname(path.resolve(DB_FILE)), 'rooms-snapshot.json');
// Fired by the client on its own (popups, stunt preloads), so they don't count as someone being at the table
const PASSIVE_EVENTS = new Set(['game:thanksClock', 'game:stuntWarm']);
const BUILD_DIR = path.join(__dirname, '..', 'build');
const allowedOrigins = process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',').map((o) => o.trim()) : null;
const isAllowedOrigin = (origin) => (allowedOrigins ? allowedOrigins.includes(origin) : process.env.NODE_ENV !== 'production');

const db = openDb();
const runBackup = () => {
  try {
    const saved = backupDb(db);
    if (saved) console.log(`[backup] ${saved}`);
  } catch (err) {
    console.error('[backup]', err);
  }
};
setTimeout(runBackup, 5000).unref();
setInterval(runBackup, 60 * 60 * 1000).unref();
const accounts = new Accounts(db, { onMerge: (fromId, intoId) => rooms.reassignPlacedPlayer(fromId, intoId) });
const economy = new Economy(db, accounts);
const reports = new Reports(db);
const thanks = new Thanks(db, accounts);
const matches = new Matches(db, accounts);
const analytics = new Analytics(db, accounts);

const app = express();
const DEFAULT_TRUST_PROXY = [
  'loopback',
  'linklocal',
  'uniquelocal',
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
].join(',');
const trustProxy = process.env.TRUST_PROXY || DEFAULT_TRUST_PROXY;
app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
const server = http.createServer(app);
const io = new Server(server, {
  perMessageDeflate: { threshold: 1024 },
  cors: { origin: (origin, cb) => cb(null, !origin || isAllowedOrigin(origin)) },
});

const pushProfile = (userId) => {
  const user = accounts.getUser(userId);
  if (!user) return;
  io.to(`user:${userId}`).emit('account:update', {
    ...accounts.profile(user, { daily: economy.dailyStatus(user), replies: reports.pendingReplies(userId), thanks: thanks.pending(userId), letter: thanks.letter(userId), letters: thanks.letters(userId) }),
    chillZoneGuildId: discord.chillZoneConfig().guildId || null,
  });
  rooms.roomsWithUser(userId).forEach((room) => room.updateUser(accounts.publicInfo(user)));
};

const syncPurchases = async (userId) => {
  const user = accounts.getUser(userId);
  if (!user?.discord_id) return false;
  const results = await Promise.allSettled(Object.keys(discord.PACKS).map((pack) => (
    discord.packConfigured(pack)
      ? discord.packEntitlement(pack, user.discord_id).then((id) => accounts.setPackEntitlement(userId, pack, id))
      : false
  )));
  const changed = results.some((result) => result.value === true);
  if (changed) pushProfile(userId);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
  return changed;
};

// Team-only messages go straight to the partners' sockets, never to the room broadcast
const emitToSeats = (room, seats, event, payload) => {
  const ids = room.socketsForSeats(seats);
  if (ids.length) io.to(ids).emit(event, payload);
};

const announceLucky = (change) => {
  if (!change) return;
  const { holder, previous, reclaimed, champions = [] } = change;
  for (const { id, monthName, rolls, sixes } of champions) {
    const user = accounts.getUser(id);
    if (!user?.name) continue;
    io.emit('luckiest:change', `${user.name} won Luckiest for ${monthName}!`);
    discord.announceLuckiest({ name: user.name, discordId: user.discord_id, monthName, rolls, sixes }).catch((err) => console.error('[luckiest shoutout]', err));
  }
  if (holder !== previous && holder) {
    const name = accounts.getUser(holder)?.name;
    if (name) io.emit('luckiest:change', `${name} has ${reclaimed ? 'reclaimed' : 'taken'} Luckiest${previous && !reclaimed ? ` from ${accounts.getUser(previous)?.name || 'the previous holder'}` : ''}!`);
  }
  new Set([holder, previous, ...champions.map((c) => c.id)].filter(Boolean)).forEach(pushProfile);
};

const announceUnlucky = (change) => {
  if (!change) return;
  const { holder, previous, reclaimed, champions = [] } = change;
  for (const { id, monthName, rolls, sixes } of champions) {
    const user = accounts.getUser(id);
    if (!user?.name) continue;
    io.emit('luckiest:change', `${user.name} won Unluckiest for ${monthName}. Condolences.`);
    discord.announceUnluckiest({ name: user.name, discordId: user.discord_id, monthName, rolls, sixes }).catch((err) => console.error('[unluckiest shoutout]', err));
  }
  if (holder !== previous && holder) {
    const name = accounts.getUser(holder)?.name;
    if (name) io.emit('luckiest:change', `${name} has ${reclaimed ? 'reclaimed' : 'taken'} Unluckiest${previous && !reclaimed ? ` from ${accounts.getUser(previous)?.name || 'the previous holder'}` : ''}!`);
  }
  new Set([holder, previous, ...champions.map((c) => c.id)].filter(Boolean)).forEach(pushProfile);
};

const lastBroadcast = new WeakMap();

const instanceTableSig = new Map();
const emitInstanceTables = (instanceId) => {
  if (!instanceId) return;
  const tables = rooms.listInstance(instanceId);
  const sig = JSON.stringify(tables.map((t) => [t.code, t.phase, t.variant, t.teams, t.spectators, t.players.map((p) => [p.seat, p.name, p.isBot, p.away])]));
  if (instanceTableSig.get(instanceId) === sig) return;
  if (tables.length) instanceTableSig.set(instanceId, sig);
  else instanceTableSig.delete(instanceId);
  io.to(`instance:${instanceId}`).emit('instance:tables', { instanceId, tables });
};

const grantChillZoneMarble = (userId, guildId) => {
  if (!discord.isChillZoneGuild(guildId) || accounts.owns(userId, 'marble.chillzone')) return;
  try {
    accounts.grantItem(userId, 'marble.chillzone');
    pushProfile(userId);
  } catch {}
};
const rooms = new RoomManager({
  onChange: (room) => {
    if (room.instanceId) emitInstanceTables(room.instanceId);
    const view = room.view();
    const { rev, patch } = room.logState();
    const key = `${room.code}:${rev}`;
    const prev = lastBroadcast.get(room);
    const stateRev = (prev?.rev || 0) + 1;
    const stateKey = `${room.code}:${stateRev}`;
    const prevStateKey = prev ? `${room.code}:${prev.rev}` : null;
    lastBroadcast.set(room, { rev: stateRev, view: structuredClone(view) });

    let lite = view;
    if (view.game) {
      const game = { ...view.game };
      delete game.log;
      delete game.logPatch;
      lite = { ...view, game };
    }
    let fullWithRev = null;
    let deltaOmitLog;
    let deltaLogPatch;
    let deltaFullLog;

    for (const id of io.sockets.adapter.rooms.get(room.code) || []) {
      const socket = io.sockets.sockets.get(id);
      if (!socket) continue;
      if (socket.data.stateDelta) {
        if (prev && socket.data.stateSent === prevStateKey) {
          let delta;
          if (view.game && socket.data.logSent === key) {
            if (deltaOmitLog === undefined) deltaOmitLog = diffRoomState(prev.view, view, { omitLog: true });
            delta = deltaOmitLog;
          } else if (view.game && patch && socket.data.logSent === `${room.code}:${patch.base}`) {
            if (deltaLogPatch === undefined) deltaLogPatch = diffRoomState(prev.view, view, { logPatch: patch });
            delta = deltaLogPatch;
          } else {
            if (deltaFullLog === undefined) deltaFullLog = diffRoomState(prev.view, view);
            delta = deltaFullLog;
          }
          if (delta) {
            socket.emit('room:patch', { code: room.code, base: prev.rev, rev: stateRev, ...delta });
            socket.data.stateSent = stateKey;
            socket.data.logSent = key;
            continue;
          }
        }
        if (!fullWithRev) fullWithRev = { ...view, _rev: stateRev };
        socket.data.stateSent = stateKey;
        socket.data.logSent = key;
        socket.emit('room:state', fullWithRev);
        continue;
      }
      if (socket.data.logDelta && view.game && socket.data.logSent === key) socket.emit('room:state', lite);
      else if (socket.data.logDelta && view.game && patch && socket.data.logSent === `${room.code}:${patch.base}`) {
        const game = { ...lite.game, logPatch: { drop: patch.drop, add: patch.add } };
        socket.emit('room:state', { ...lite, game });
        socket.data.logSent = key;
      } else {
        socket.data.logSent = key;
        socket.emit('room:state', view);
      }
    }
  },
  onReaction: (room, reaction) => io.to(room.code).emit('room:reaction', reaction),
  onHostChange: (room, host) => io.to(room.code).emit('room:host', host),
  onRematchVote: (room, vote) => io.to(room.code).emit('room:rematch', vote),
  onTableEnded: (room, host) => io.to(room.code).emit('room:tableEnded', host),
  onTeam: emitToSeats,
  onPing: (room, ping, seats) => (seats ? emitToSeats(room, seats, 'room:ping', ping) : io.to(room.code).emit('room:ping', ping)),
  onExpired: (room) => rooms.close(room),
  onInactive: (room, minutes) => io.to(room.code).emit('room:inactive', { minutes }),
  onClosed: (room, reason) => {
    io.to(room.code).emit('room:left', { code: room.code, reason, rejoin: !!room.instanceId });
    [...room.seats, ...room.spectators.values()].forEach((p) =>
      [...(p?.sockets || [])].forEach((id) => {
        const socket = io.sockets.sockets.get(id);
        if (socket) {
          socket.leave(room.code);
          socket.data.code = null;
          delete socket.data.logSent;
          delete socket.data.stateSent;
        }
      })
    );
    if (room.instanceId) emitInstanceTables(room.instanceId);
  },
  onPlacement: (room, { player, won, botGame }) => {
    try {
      const reward = economy.awardPlacement({ game: room.game, player, won, botGame });
      if (reward) setTimeout(() => pushProfile(player.userId), 0);
      return reward;
    } catch (err) {
      console.error('[placement rewards]', err);
      return undefined;
    }
  },
  onGameOver: (room, { players, botGame }) => {
    try {
      const { rewards, lucky, unlucky } = transaction(db, () => {
        matches.record(room);
        const rewards = economy.awardGame({ game: room.game, players, botGame });
        const lucky = accounts.refreshLucky();
        const unlucky = accounts.refreshUnlucky();
        const winner = players.find((p) => p.userId === lucky?.holder);
        if (winner && lucky?.previous !== lucky.holder) rewards[winner.seat].luckyTag = true;
        const unluckyWinner = players.find((p) => p.userId === unlucky?.holder);
        if (unluckyWinner && unlucky?.previous !== unlucky.holder) rewards[unluckyWinner.seat].unluckyTag = true;
        return { rewards, lucky, unlucky };
      });
      setTimeout(() => {
        players.forEach(({ userId }) => pushProfile(userId));
        announceLucky(lucky);
        announceUnlucky(unlucky);
      }, 0);
      return rewards;
    } catch (err) {
      console.error('[rewards]', err);
      return {};
    }
  },
});
if (DB_FILE !== ':memory:') {
  const restored = loadRooms(rooms, ROOMS_FILE);
  if (restored) console.log(`[rooms] restored ${restored} after restart`);
}
announceLucky(accounts.refreshLucky());
announceUnlucky(accounts.refreshUnlucky());
setInterval(() => {
  rooms.sweep();
  try {
    announceLucky(accounts.refreshLucky());
    announceUnlucky(accounts.refreshUnlucky());
  } catch (err) {
    console.error('[luckiest]', err);
  }
}, 60 * 1000).unref();
setInterval(() => {
  if (!Object.keys(discord.PACKS).some((pack) => discord.packConfigured(pack))) return;
  accounts.q.purchaserAccounts.all().forEach(({ id }) => syncPurchases(id).catch((err) => console.error('[purchases]', err)));
}, 10 * 60 * 1000).unref();

const clientIp = (socket) =>
  proxyaddr(
    {
      headers: socket.handshake.headers,
      socket: { remoteAddress: socket.handshake.address },
    },
    app.get('trust proxy fn')
  );

const kick = ({ userId, ip }) => {
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId === userId || (ip && socket.data.ip === ip && !accounts.isAdmin(accounts.getUser(socket.data.userId) || {}))) socket.disconnect(true);
  }
};

const moveSockets = ({ fromId }) => {
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId !== fromId) continue;
    socket.emit('account:merged');
    socket.disconnect(true);
  }
};

app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.rooms.size }));
const OG_RATE_WINDOW_MS = 60 * 1000;
const OG_RATE_LIMIT = 30;
const ogRate = new Map();
const ogAllowed = (ip) => {
  const now = Date.now();
  if (ogRate.size > 1024) ogRate.clear();
  const entry = ogRate.get(ip);
  if (!entry || entry.resetAt <= now) {
    ogRate.set(ip, { count: 1, resetAt: now + OG_RATE_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= OG_RATE_LIMIT;
};

app.get('/og/room/:file', async (req, res) => {
  const code = roomCode(String(req.params.file || '').replace(/\.png$/i, ''));
  if (!code || !req.params.file.toLowerCase().endsWith('.png')) return res.status(404).type('text').send('Not found');
  if (!ogAllowed(req.ip)) return res.status(429).type('text').send('Slow down');
  try {
    const png = await renderRoomPngQueued(code);
    return res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }).send(png);
  } catch (err) {
    return res.status(err.statusCode || 500).type('text').send(err.statusCode === 503 ? 'OG renderer busy' : 'Could not render image');
  }
});
app.use('/api', createApi({ accounts, economy, rooms, reports, thanks, matches, analytics, onProfileChange: pushProfile, onBan: kick, onMerge: moveSockets, syncPurchases, isAllowedOrigin }));
legalRoutes(app);

if (fs.existsSync(BUILD_DIR)) {
  const indexHtml = fs.readFileSync(path.join(BUILD_DIR, 'index.html'), 'utf8');
  const origin = (req) => {
    const host = req.get('host');
    if (!host) return 'https://marralhinha.app';
    const protocol = host === 'marralhinha.app' ? 'https' : req.protocol;
    return `${protocol}://${host}`;
  };
  const sendIndex = (req, res) => {
    const code = roomCode(req.query.room);
    const base = origin(req);
    const html = code ? roomMeta(indexHtml, code, `${base}${req.originalUrl}`, `${base}/og/room/${code}.png`) : indexHtml;
    return res.set('Cache-Control', 'no-cache').type('html').send(html);
  };
  app.use(
    express.static(BUILD_DIR, {
      index: false,
      setHeaders: (res, file) => {
        if (/(service-worker\.js|index\.html|manifest\.json)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
        else if (file.includes(`${path.sep}static${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    })
  );
  app.get('*', (req, res) => {
    if (req.path !== '/index.html' && /\.[a-z0-9]+$/i.test(req.path)) return res.status(404).type('text').send('Not found');
    return sendIndex(req, res);
  });
}

io.use(async (socket, next) => {
  const user = accounts.userForToken(socket.handshake.auth?.token);
  if (!user) return next(new Error('unauthorized'));
  const ip = clientIp(socket);
  if (accounts.banReason(user, ip)) return next(new Error('banned'));
  accounts.noteIp(user, ip);
  socket.data.ip = ip;
  try {
    await syncPurchases(user.id);
  } catch (err) {
    console.error('[purchases]', err);
  }
  socket.data.userId = user.id;
  socket.data.blitz = Array.isArray(socket.handshake.auth?.features) && socket.handshake.auth.features.includes('blitz');
  socket.data.logDelta = Array.isArray(socket.handshake.auth?.features) && socket.handshake.auth.features.includes('logDelta');
  socket.data.stateDelta = Array.isArray(socket.handshake.auth?.features) && socket.handshake.auth.features.includes('stateDelta');
  return next();
});

io.on('connection', (socket) => {
  const { userId } = socket.data;
  socket.join(`user:${userId}`);

  const handle = (event, fn) =>
    socket.on(event, (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const result = fn(payload && typeof payload === 'object' ? payload : {}) || {};
        if (/^(lobby|game):/.test(event) && !PASSIVE_EVENTS.has(event)) rooms.rooms.get(socket.data.code)?.touch();
        reply({ ok: true, ...result });
      } catch (err) {
        if (!(err instanceof UserError)) console.error(`[${event}]`, err);
        reply({ ok: false, error: err instanceof UserError ? err.message : 'Something went wrong' });
      }
    });

  const current = () => {
    if (!socket.data.code) throw new UserError('Join a room first');
    return rooms.get(socket.data.code);
  };

  const leaveCurrent = (permanently) => {
    const { code } = socket.data;
    if (!code) return;
    socket.leave(code);
    socket.data.code = null;
    delete socket.data.logSent;
    delete socket.data.stateSent;
    const room = rooms.rooms.get(code);
    if (!room || !room.findViewer(userId)) return;
    if (permanently) {
      room.leaveDevice(userId, socket.id);
      if (room.quickPlay && !room.hasHumans()) rooms.close(room);
    } else room.detach(userId, socket.id);
  };

  // One room per account. Refuse to silently forfeit a live game elsewhere; anything else (lobbies,
  // spectating, finished games) is left, and the user's other devices in those rooms are sent home
  const otherRooms = (code) => rooms.roomsWithUser(userId).filter((room) => room.code !== code);
  const ensureFree = (code) => {
    const live = otherRooms(code).find((room) => room.inLiveGame(userId));
    if (live) throw new UserError(`You're still playing in room ${live.code}. Leave that game first.`);
  };
  const leaveOthers = (code) => {
    otherRooms(code).forEach((room) => {
      const socketIds = [...(room.findViewer(userId)?.sockets || [])];
      room.leave(userId);
      socketIds.forEach((id) => {
        const other = io.sockets.sockets.get(id);
        if (!other || other.data.code !== room.code) return;
        other.leave(room.code);
        other.data.code = null;
        delete other.data.logSent;
        delete other.data.stateSent;
        if (other.id !== socket.id) other.emit('room:left', { code: room.code, reason: 'You joined another room on another device' });
      });
    });
  };

  // `target` is a room, or a factory for a brand-new one (checked before it gets created)
  const enter = (target, options) => {
    const user = accounts.getUser(userId);
    if (!user) throw new UserError('Your account was not found, please reload');
    ensureFree(typeof target === 'function' ? null : target.code);
    const room = typeof target === 'function' ? target() : target;
    if (room.variant === 'blitz' && !socket.data.blitz) throw new UserError('Reload the page to play Blitz');
    const player = room.join(accounts.publicInfo(user), options);
    leaveOthers(room.code);
    if (socket.data.code && socket.data.code !== room.code) leaveCurrent(false);
    socket.data.code = room.code;
    delete socket.data.logSent;
    delete socket.data.stateSent;
    socket.join(room.code);
    room.attach(userId, socket.id, { blitz: socket.data.blitz });
    // The join ack can still get dropped mid-flap, so the session is pushed on its own event too
    socket.emit('room:joined', { code: room.code, playerId: player.id });
    // Team chat isn't in the shared state, so hand this device its team's history directly
    socket.emit('room:teamLog', { code: room.code, entries: room.teamLogFor(userId) });
    return { code: room.code, playerId: player.id };
  };

  // Favourite colour from the client's settings: a seat number, or anything else for "no preference"
  const preferOf = (payload) => (Number.isInteger(payload?.prefer) ? payload.prefer : null);
  const ruleOptions = (payload) => ({ defaults: payload?.defaults, blitz: socket.data.blitz });

  handle('room:create', (payload) => enter(() => rooms.create(ruleOptions(payload)), { prefer: preferOf(payload) }));
  // One round trip for "Quick play vs bots": a lobby with bots in every other seat, so you can still
  // swap colours, switch to Classic or teams, or change the timer before hitting Start
  handle('room:quickPlay', (payload) => {
    const res = enter(() => rooms.create({ ...ruleOptions(payload), quickPlay: true, variant: socket.data.blitz ? 'blitz' : 'classic' }), { prefer: preferOf(payload) });
    const room = rooms.get(res.code);
    [0, 1, 2, 3].filter((seat) => !room.seats[seat]).forEach((seat) => room.addBot(userId, seat));
    return res;
  });
  handle('room:join', (payload) => enter(rooms.get(payload.code), { spectate: payload.spectate === true, prefer: preferOf(payload) }));
  const bindInstance = (payload) => {
    const id = rooms.cleanInstanceId(payload?.instanceId);
    if (socket.data.instanceId && socket.data.instanceId !== id) socket.leave(`instance:${socket.data.instanceId}`);
    socket.data.instanceId = id;
    if (payload?.guildId) socket.data.guildId = payload.guildId;
    if (payload?.channelId) socket.data.channelId = payload.channelId;
    socket.join(`instance:${id}`);
    grantChillZoneMarble(userId, socket.data.guildId);
    return { id, guildId: socket.data.guildId || null, channelId: socket.data.channelId || null };
  };

  // First to open the activity takes a seat, later joins spectate unless picking a specific table from the VC hub
  handle('room:joinInstance', (payload) => {
    const { id, guildId, channelId } = bindInstance(payload);
    const room = rooms.forInstance(id, { guildId, channelId, code: payload.code || null, userId, ...ruleOptions(payload) });
    const spectate = payload.code
      ? payload.spectate === true
      : room.seats.some((p) => p && !p.isBot) && payload.seated !== true;
    const res = enter(room, { spectate, prefer: preferOf(payload) });
    emitInstanceTables(id);
    return res;
  });
  handle('room:createInstance', (payload) => {
    const { id, guildId, channelId } = bindInstance(payload);
    const res = enter(() => rooms.createForInstance(id, { guildId, channelId, ...ruleOptions(payload) }), { prefer: preferOf(payload) });
    emitInstanceTables(id);
    return res;
  });
  handle('room:listInstance', (payload) => {
    const { id } = bindInstance(payload);
    return { instanceId: id, tables: rooms.listInstance(id) };
  });
  // Lets a second device pick up wherever this account is seated (live games first)
  handle('room:current', () => {
    const seated = rooms.roomsWithUser(userId).filter((room) => room.findByUser(userId));
    const room = seated.find((r) => r.inLiveGame(userId)) || seated[0];
    return { code: room?.code || null };
  });
  handle('room:resync', () => {
    const room = current();
    const entry = lastBroadcast.get(room);
    const view = entry?.view || room.view();
    const rev = entry?.rev || 0;
    const { rev: logRev } = room.logState();
    socket.data.stateSent = rev ? `${room.code}:${rev}` : null;
    socket.data.logSent = `${room.code}:${logRev}`;
    socket.emit('room:state', socket.data.stateDelta && rev ? { ...view, _rev: rev } : view);
  });
  handle('room:exists', (payload) => ({ exists: rooms.rooms.has(String(payload.code ?? '').trim().toUpperCase()) }));
  handle('room:leave', () => leaveCurrent(true));
  handle('lobby:seat', ({ seat }) => current().setSeat(userId, seat));
  handle('lobby:spectate', () => current().unseat(userId));
  handle('lobby:offerSwap', ({ seat }) => current().offerSwap(userId, seat));
  handle('lobby:takeBotSeat', ({ seat }) => current().takeBotSeat(userId, seat));
  handle('lobby:respondSwap', ({ fromId, accept }) => current().respondSwap(userId, fromId, accept === true));
  handle('lobby:cancelSwap', () => current().cancelSwap(userId));
  handle('lobby:forceSwap', ({ seat, fromSeat }) => {
    const user = accounts.getUser(userId);
    if (!user || !accounts.isAdmin(user)) throw new UserError('Only a Dev can force a swap');
    current().forceSwap(userId, seat, fromSeat);
  });
  handle('lobby:addBot', ({ seat }) => current().addBot(userId, seat));
  handle('lobby:removeBot', ({ seat }) => current().removeBot(userId, seat));
  handle('lobby:teams', ({ teams }) => current().setTeams(userId, teams));
  handle('lobby:variant', ({ variant }) => current().setVariant(userId, variant));
  handle('lobby:turnTime', ({ seconds }) => current().setTurnTime(userId, seconds ?? null));
  handle('lobby:houseRule', ({ key, enabled }) => current().setHouseRule(userId, key, enabled));
  handle('game:start', () => current().start(userId));
  handle('game:endTable', () => current().endTable(userId));
  handle('game:roll', () => current().roll(userId));
  handle('game:move', ({ moveId }) => current().move(userId, moveId));
  handle('game:react', ({ key, pack }) => current().react(userId, key, { pack, admin: accounts.isAdmin(accounts.getUser(userId) || {}) }));
  handle('game:chat', ({ text, channel }) => current().chat(userId, text, channel === 'team' ? 'team' : 'all'));
  handle('game:away', ({ away }) => current().stepAway(userId, away === true));
  handle('game:cover', ({ on }) => current().coverTeammate(userId, on === true));
  handle('game:setBoard', ({ item }) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can change the table board');
    current().setBoard(userId, typeof item === 'string' ? item : null);
  });
  handle('game:setSkin', ({ seat, slot, item }) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can restyle the table');
    current().setSkin(userId, { seat, slot, item: typeof item === 'string' ? item : null });
  });
  handle('game:setColor', ({ seat, color } = {}) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can recolor the table');
    current().setColor(userId, { seat, color });
  });
  handle('game:pickColor', ({ color, steal } = {}) => current().pickColor(userId, { color, steal: steal === true }));
  handle('game:shoot', (shot) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can pull the trigger');
    current().shoot(userId, shot);
  });
  handle('game:pauseClock', () => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can pause the clock');
    current().pauseClock(userId);
  });
  handle('game:thanksClock', ({ on } = {}) => {
    if (on === true && !thanks.pending(userId)) throw new UserError('No thank-you waiting');
    current().thanksClock(userId, on === true, socket.id);
  });
  handle('game:unshoot', ({ id }) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can undo a hit');
    current().unshoot(userId, id);
  });
  handle('game:stunt', ({ kind, seat, marble } = {}) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can pull a bit');
    current().stunt(userId, { kind, seat, marble });
  });
  handle('game:pickStuntDie', ({ dieId } = {}) => {
    current().pickStuntDie(userId, dieId);
  });
  handle('game:stuntWarm', ({ id } = {}) => current().stuntWarm(userId, socket.id, id));
  handle('game:cutStunt', ({ id } = {}) => {
    if (!accounts.isAdmin(accounts.getUser(userId) || {})) throw new UserError('Only a Dev can cut a bit');
    current().cutStunt(userId, id);
  });
  handle('game:ping', (payload) => current().ping(userId, payload, { admin: accounts.isAdmin(accounts.getUser(userId) || {}) }));
  handle('game:rematch', () => current().rematch(userId));

  socket.on('disconnect', () => leaveCurrent(false));
});

server.listen(PORT, process.env.HOST, () => console.log(`Marralhinha server listening on http://${process.env.HOST || 'localhost'}:${PORT}`));

// Deploys stop the container with SIGTERM: park the tables on disk so the next boot picks them back up
let stopping = false;
const stop = (signal) => {
  if (stopping) return;
  stopping = true;
  io.emit('server:restarting');
  setTimeout(() => {
    try {
      if (DB_FILE !== ':memory:') console.log(`[rooms] saved ${saveRooms(rooms, ROOMS_FILE)} on ${signal}`);
    } catch (err) {
      console.error('[rooms] save', err);
    }
    try {
      db.close();
    } catch {}
    process.exit(0);
  }, 250);
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
discord.connectGateway(() => new Set([...io.sockets.sockets.values()].map((socket) => socket.data.userId)).size);
const checkPatchNotes = createPatchNotesCheck(db);
const runPatchNotesCheck = () => checkPatchNotes()
  .then((posted) => posted.length && console.log(`[patch notes] posted ${posted.join(', ')}`))
  .catch((err) => console.error('[patch notes]', err));
runPatchNotesCheck();
setInterval(runPatchNotesCheck, 15000).unref();
