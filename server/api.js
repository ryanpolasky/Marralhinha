const express = require('express');
const { randomBytes, timingSafeEqual } = require('crypto');
const discord = require('./discord');
const { AccountError } = require('./accounts');
const { EconomyError } = require('./economy');
const { ReportError } = require('./reports');
const { transaction } = require('./db');
const { TAG_KEYS, ADMIN_TAGS, ITEMS, catalog } = require('./catalog');

const RARITIES = catalog.rarities;

class ApiError extends Error {}

const GUEST_LIMIT_PER_HOUR = 30;
const randomKey = () => randomBytes(24).toString('base64url');

function hasStressKey(req) {
  const expected = process.env.STRESS_TEST_KEY;
  if (!expected) return false;
  const provided = String(req.get('x-stress-key') || '');
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function createApi({ accounts, economy, rooms, reports, thanks, matches, analytics, onProfileChange, onBan = () => {}, onMerge = () => {}, syncPurchases, isAllowedOrigin }) {
  const router = express.Router();
  router.use(express.json({ limit: '10kb' }));

  router.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && isAllowedOrigin(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST', Vary: 'Origin' });
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  });

  const pending = new Map();
  const put = (key, value, ttlMs) => pending.set(key, { value, exp: Date.now() + ttlMs });
  const take = (key) => {
    const entry = pending.get(key);
    pending.delete(key);
    return entry && entry.exp > Date.now() ? entry.value : null;
  };
  const guestHits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of pending) if (entry.exp < now) pending.delete(key);
    guestHits.clear();
  }, 60 * 60 * 1000).unref();

  const auth = (req, res, next) => {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const user = accounts.userForToken(token);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    const banned = accounts.banReason(user, req.ip);
    if (banned) return res.status(403).json({ error: banned, banned: true });
    accounts.noteIp(user, req.ip);
    req.user = user;
    req.token = token;
    return next();
  };

  const handle = (fn) => async (req, res) => {
    try {
      res.json((await fn(req, res)) ?? { ok: true });
    } catch (err) {
      const expected = err instanceof ApiError || err instanceof AccountError || err instanceof EconomyError || err instanceof ReportError;
      if (!expected) console.error(`[api ${req.path}]`, err);
      res.status(expected ? 400 : 500).json({ error: expected ? err.message : 'Something went wrong' });
    }
  };

  const stressOnly = (req, res, next) => {
    if (!hasStressKey(req)) return res.status(403).json({ error: 'Invalid stress key' });
    return next();
  };

  const profileOf = (userId) => {
    const user = accounts.getUser(userId);
    return {
      ...accounts.profile(user, {
        daily: economy.dailyStatus(user),
        replies: reports ? reports.pendingReplies(userId) : [],
        thanks: thanks ? thanks.pending(userId) : null,
        letter: thanks ? thanks.letter(userId) : null,
        letters: thanks ? thanks.letters(userId) : [],
      }),
      chillZoneGuildId: discord.chillZoneConfig().guildId || null,
    };
  };
  const grantGift = (userId, gift, reason) => {
    if (gift?.type === 'coins') economy.credit(userId, gift.amount, reason);
    else if (gift?.type === 'box') return economy.grantBox(userId, gift.box);
    else if (gift?.type === 'item') {
      if (accounts.owns(userId, gift.item)) {
        const refund = RARITIES[ITEMS.get(gift.item)?.rarity]?.dupe || 0;
        economy.credit(userId, refund, `dupe:${gift.item}`);
        return { item: gift.item, duplicate: true, refund };
      }
      accounts.grantItem(userId, gift.item);
      return { item: gift.item };
    } else if (gift?.type === 'pack') accounts.setPack(userId, gift.pack, true);
    return null;
  };
  const changed = (userId) => {
    onProfileChange(userId);
    return profileOf(userId);
  };

  router.get('/config', (req, res) => res.json({ discord: discord.isEnabled(), clientId: discord.config().clientId || null }));

  router.post(
    '/auth/guest',
    handle((req) => {
      if (accounts.ipBanned(req.ip)) throw new ApiError('Your network has been banned');
      if (!hasStressKey(req)) {
        const hits = (guestHits.get(req.ip) || 0) + 1;
        guestHits.set(req.ip, hits);
        if (hits > GUEST_LIMIT_PER_HOUR) throw new ApiError('Too many new accounts from this network, try again later');
      }
      const user = accounts.createUser({ name: req.body?.name || 'Player' });
      accounts.noteIp(user, req.ip);
      return { token: accounts.createSession(user.id, { browserLocale: req.body?.locale }), profile: profileOf(user.id) };
    })
  );

  router.post(
    '/stress/cleanup',
    stressOnly,
    handle((req) => {
      if (typeof req.body?.prefix !== 'string') throw new ApiError('Send a stress run prefix');
      return accounts.deleteStressGuests(req.body.prefix);
    })
  );

  router.post(
    '/auth/logout',
    auth,
    handle((req) => {
      accounts.deleteSession(req.token);
    })
  );

  // The browser leaves the page for Discord, so pass a one-time ticket instead of the session token
  router.post(
    '/auth/link-ticket',
    auth,
    handle((req) => {
      if (!discord.isEnabled()) throw new ApiError('Discord login is not set up on this server yet');
      const ticket = randomKey();
      put(`ticket:${ticket}`, req.user.id, 5 * 60 * 1000);
      return { ticket };
    })
  );

  router.get('/auth/discord/start', (req, res) => {
    if (!discord.isEnabled()) return res.status(404).send('Discord login is not configured');
    const guestId = req.query.ticket ? take(`ticket:${req.query.ticket}`) : null;
    const state = randomKey();
    put(`state:${state}`, { guestId }, 10 * 60 * 1000);
    return res.redirect(discord.authorizeUrl(state));
  });

  router.get('/auth/discord/callback', async (req, res) => {
    const back = (query) => res.redirect(`${discord.config().clientUrl}/?${query}`);
    try {
      const state = take(`state:${req.query.state}`);
      if (!state || !req.query.code) return back('login_error=cancelled');
      const tokens = await discord.exchangeCode(req.query.code, { redirect: discord.redirectUri() });
      const me = await discord.fetchUser(tokens.access_token);
      const user = accounts.loginDiscord(me, state.guestId);
      if (accounts.banReason(user, req.ip)) return back('login_error=banned');
      accounts.noteIp(user, req.ip);
      const code = randomKey();
      put(`login:${code}`, accounts.createSession(user.id, { discordLocale: me.locale }), 2 * 60 * 1000);
      onProfileChange(user.id);
      return back(`login=${code}`);
    } catch (err) {
      console.error('[discord callback]', err);
      return back('login_error=failed');
    }
  });

  // Linked Roles verification: Discord sends users here from a role's Links settings
  router.get('/auth/discord/linked-role/start', (req, res) => {
    if (!discord.isEnabled() || !discord.supporterConfigured()) return res.status(404).send('Not configured');
    const state = randomKey();
    put(`state:${state}`, { linkedRole: true }, 10 * 60 * 1000);
    return res.redirect(discord.authorizeUrl(state, { scope: 'identify role_connections.write', redirect: discord.linkedRoleRedirectUri() }));
  });

  router.get('/auth/discord/linked-role/callback', async (req, res) => {
    const done = (message) => res.send(`<!doctype html><title>Marralhinha Online</title><body style="font-family:sans-serif;background:#1e1f22;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0"><div style="text-align:center"><h1 style="margin:0 0 8px">Marralhinha Online</h1><p>${message}</p><p style="opacity:.6">You can close this tab.</p></div>`);
    try {
      const state = take(`state:${req.query.state}`);
      if (!state?.linkedRole || !req.query.code) return done('Verification was cancelled.');
      const tokens = await discord.exchangeCode(req.query.code, { redirect: discord.linkedRoleRedirectUri() });
      const me = await discord.fetchUser(tokens.access_token);
      const entitlementId = await discord.supporterEntitlement(me.id);
      await discord.updateRoleConnection(tokens.access_token, { username: me.global_name || me.username, supporter: Boolean(entitlementId) });
      const user = accounts.q.userByDiscord.get(me.id);
      if (user && accounts.setSupporter(user.id, entitlementId)) onProfileChange(user.id);
      return done(entitlementId ? 'Supporter Pack verified. Your Discord role is ready to claim.' : 'Verified. No Supporter Pack found on this account yet.');
    } catch (err) {
      console.error('[linked role]', err);
      return done('Something went wrong, please try again.');
    }
  });

  router.post(
    '/auth/redeem',
    handle(async (req) => {
      const token = take(`login:${req.body?.code}`);
      const user = token && accounts.userForToken(token);
      if (!user) throw new ApiError('That login link expired, please try again');
      const banned = accounts.banReason(user, req.ip);
      if (banned) throw new ApiError(banned);
      accounts.resumeLocale(user.id, token, req.body?.locale);
      try { await syncPurchases(user.id); } catch (err) { console.error('[purchases]', err); }
      return { token, profile: profileOf(user.id) };
    })
  );

  router.post(
    '/auth/discord/activity',
    handle(async (req) => {
      if (!discord.isEnabled()) throw new ApiError('Discord is not configured on this server');
      if (!req.body?.code) throw new ApiError('Missing authorization code');
      const tokens = await discord.exchangeCode(req.body.code);
      const me = await discord.fetchUser(tokens.access_token);
      const user = accounts.loginDiscord(me);
      const banned = accounts.banReason(user, req.ip);
      if (banned) throw new ApiError(banned);
      accounts.noteIp(user, req.ip);
      if (discord.isChillZoneGuild(req.body?.guildId)) {
        try { accounts.grantItem(user.id, 'marble.chillzone'); } catch {}
      }
      try { await syncPurchases(user.id); } catch (err) { console.error('[purchases]', err); }
      return { token: accounts.createSession(user.id, { discordLocale: me.locale, browserLocale: req.body.locale }), accessToken: tokens.access_token, profile: profileOf(user.id) };
    })
  );

  const loadMe = handle(async (req) => {
    try { await syncPurchases(req.user.id); } catch (err) { console.error('[purchases]', err); }
    return { profile: profileOf(req.user.id) };
  });
  router.get('/me', auth, loadMe);
  router.post('/auth/resume', auth, (req, res) => {
    accounts.resumeLocale(req.user.id, req.token, req.body?.locale);
    return loadMe(req, res);
  });

  router.post(
    '/me/luckiest/claim',
    auth,
    handle((req) => {
      const claim = accounts.claimLucky(req.user.id, String(req.body?.month ?? ''), req.body?.item ?? null);
      return { claim, profile: changed(req.user.id) };
    })
  );

  router.post(
    '/me/unluckiest/claim',
    auth,
    handle((req) => {
      const claim = accounts.claimUnlucky(req.user.id, String(req.body?.month ?? ''), req.body?.item ?? null);
      return { claim, profile: changed(req.user.id) };
    })
  );

  router.post(
    '/me/name',
    auth,
    handle((req) => {
      accounts.rename(req.user.id, req.body?.name);
      return { profile: changed(req.user.id) };
    })
  );

  router.post(
    '/me/equip',
    auth,
    handle(async (req) => {
      if (new RegExp(`\\.(${Object.keys(discord.PACKS).join('|')})$`).test(String(req.body?.item))) await syncPurchases(req.user.id);
      accounts.equip(req.user.id, req.body?.slot, req.body?.item);
      return { profile: changed(req.user.id) };
    })
  );

  router.post(
    '/me/tag-loadout',
    auth,
    handle((req) => {
      const main = req.body?.main ?? null;
      const shorthands = req.body?.shorthands ?? [];
      if ((main !== null && !TAG_KEYS.includes(main)) || !Array.isArray(shorthands) || shorthands.some((t) => !TAG_KEYS.includes(t))) throw new ApiError('Unknown tag');
      accounts.setTagLoadout(req.user.id, main, shorthands);
      return { profile: changed(req.user.id) };
    })
  );

  router.post(
    '/me/painter-color',
    auth,
    handle((req) => {
      accounts.setPainterColor(req.user.id, req.body?.color ?? null);
      return { profile: changed(req.user.id) };
    })
  );

  router.post(
    '/me/language',
    auth,
    handle((req) => {
      accounts.setLanguage(req.user.id, req.body?.language);
      return { profile: changed(req.user.id) };
    })
  );

  router.post(
    '/daily',
    auth,
    handle((req) => {
      const result = economy.claimDaily(req.user.id);
      return { ...result, profile: changed(req.user.id) };
    })
  );

  router.get('/shop', auth, handle(() => {
    const config = discord.config();
    const { clientId } = config;
    return {
      ...economy.shop(),
      supporter: discord.packConfigured('supporter') ? { skuId: config[discord.PACKS.supporter.sku], clientId } : null,
      halloween: { open: discord.packOpen('halloween'), ...(discord.packConfigured('halloween') ? { skuId: config[discord.PACKS.halloween.sku], clientId } : {}) },
      christmas: { open: discord.packOpen('christmas'), ...(discord.packConfigured('christmas') ? { skuId: config[discord.PACKS.christmas.sku], clientId } : {}) },
      painter: discord.packConfigured('painter') ? { skuId: config[discord.PACKS.painter.sku], clientId } : null,
    };
  }));

  router.post('/shop/:kind/refresh', auth, handle(async (req) => {
    const pack = discord.PACKS[req.params.kind];
    if (!pack) throw new ApiError('Unknown pack');
    if (!discord.packConfigured(req.params.kind)) throw new ApiError(`${pack.checkoutName} checkout is not available yet`);
    if (!req.user.discord_id) throw new ApiError(`Link a Discord account ${pack.linkPrompt}`);
    await syncPurchases(req.user.id);
    return { profile: profileOf(req.user.id) };
  }));

  // Bug reports & feature ideas: players file them, devs answer with a note and maybe a gift
  router.post(
    '/reports',
    auth,
    handle((req) => ({ report: reports.file(req.user.id, req.body?.kind, req.body?.text) }))
  );

  router.get('/reports', auth, handle((req) => ({ reports: reports.mine(req.user.id) })));

  // "Seen it" for replies with no gift attached
  router.post(
    '/reports/:id/seen',
    auth,
    handle((req) => {
      reports.dismiss(req.params.id, req.user.id);
    })
  );

  router.post(
    '/reports/:id/claim',
    auth,
    handle((req) => {
      const report = reports.get(req.params.id);
      const gift = reports.takeGift(req.params.id, req.user.id);
      const result = grantGift(req.user.id, gift, `report:${report.id}`);
      return { gift, result, profile: changed(req.user.id) };
    })
  );

  router.post(
    '/thanks/:id/claim',
    auth,
    handle((req) => {
      if (!thanks) throw new ApiError('Gift not found');
      const { gift, result } = transaction(accounts.db, () => {
        const { gift, id } = thanks.take(req.params.id, req.user.id, req.body?.pick, req.body?.item);
        if (gift.type === 'box') return { gift, result: { opened: Array.from({ length: gift.count || 1 }, () => economy.grantBox(req.user.id, gift.box)) } };
        return { gift, result: grantGift(req.user.id, gift, `thanks:${id}`) };
      });
      return { gift, result, profile: changed(req.user.id) };
    })
  );

  router.get('/leaderboard', auth, handle(() => ({ boards: matches.leaders() })));

  router.get('/events/chill-zone', auth, handle(() => {
    const cz = discord.chillZoneConfig();
    if (!cz.guildId) return { active: false, rows: [], totalMatches: 0, totalTickets: 0, entrants: 0 };
    const board = matches.eventBoard({ guildId: cz.guildId, startAt: cz.startAt, endAt: cz.endAt });
    return {
      active: true,
      inviteUrl: cz.inviteUrl || null,
      startAt: cz.startAt,
      endAt: cz.endAt,
      ...board,
      rows: board.rows.map(({ discordId, ...row }) => row),
    };
  }));

  // Another player's public card + recent games, for the in-game and end-screen peeks
  router.get(
    '/players/:id',
    auth,
    handle((req) => {
      const user = accounts.getUser(String(req.params.id || ''));
      if (!user) throw new ApiError('Player not found');
      return { player: accounts.publicCard(user), matches: matches.history(user.id, 20) };
    })
  );

  router.post(
    '/shop/open',
    auth,
    handle((req) => {
      const result = economy.openBox(req.user.id, req.body?.box);
      return { result, profile: changed(req.user.id) };
    })
  );

  router.post(
    '/shop/buy',
    auth,
    handle((req) => {
      economy.buyFeatured(req.user.id, req.body?.item);
      return { profile: changed(req.user.id) };
    })
  );

  // Admin: only accounts holding an admin tag (Dev) get past this
  const admin = (req, res, next) => {
    if (!accounts.isAdmin(req.user)) return res.status(403).json({ error: 'Admins only' });
    return next();
  };
  const target = (req) => accounts.requireUser(String(req.params.id || ''));
  const adminResult = (user, extra = {}) => {
    onProfileChange(user.id);
    return { user: accounts.adminView(accounts.getUser(user.id)), ...extra };
  };

  router.get(
    '/admin/users',
    auth,
    admin,
    handle((req) => {
      const users = accounts.search(req.query.q, 40, { guests: req.query.guests === '1' }).map((u) => accounts.adminView(u));
      const { total, throwaway, linked } = accounts.userCount();
      const newSince = accounts.newSince();
      return { users, total, throwaway, linked, newSince, newCount: accounts.newCount(newSince) };
    })
  );

  // Watermark for the NEW badges: clears every account created up to right now
  router.post(
    '/admin/users/seen',
    auth,
    admin,
    handle(() => ({ newSince: accounts.markUsersSeen() }))
  );

  router.get(
    '/admin/analytics',
    auth,
    admin,
    handle((req) => analytics.snapshot(rooms, req.user.id))
  );

  router.get(
    '/admin/rooms',
    auth,
    admin,
    handle(() => ({ rooms: rooms ? rooms.list() : [] }))
  );

  router.post(
    '/admin/users/:id/tags',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      const tags = Array.isArray(req.body?.tags) ? req.body.tags.filter((t) => TAG_KEYS.includes(t)) : null;
      if (!tags) throw new ApiError('Send a list of tags');
      if (user.id === req.user.id && !tags.some((t) => ADMIN_TAGS.includes(t))) throw new ApiError("You can't remove your own admin tag");
      accounts.setTags(user.id, tags);
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/coins',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.grantCoins(user.id, req.body?.delta, `admin:${req.user.id}`);
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/items',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.grantItem(user.id, String(req.body?.item || ''));
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/items/remove',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.revokeItem(user.id, String(req.body?.item || ''));
      return adminResult(user);
    })
  );

  router.post(
    '/admin/thanks/status',
    auth,
    admin,
    handle((req) => {
      if (!thanks) throw new ApiError('Thank-yous are off');
      const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
      return { statuses: thanks.statusFor(ids) };
    })
  );

  router.post(
    '/admin/users/:id/thank',
    auth,
    admin,
    handle((req) => {
      if (!thanks) throw new ApiError('Thank-yous are off');
      const user = accounts.requireUser(String(req.params.id || ''));
      const { coins, box, allowRepeat, message } = req.body || {};
      const sent = thanks.send(user.id, req.user.id, { coins, box, allowRepeat: allowRepeat === true, message });
      return adminResult(user, { thanks: sent, status: thanks.statusFor([user.id])[user.id] });
    })
  );

  router.post(
    '/admin/users/:id/luckiest-picks',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.grantLuckyPick(user.id, req.body?.delta);
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/unluckiest-picks',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.grantUnluckyPick(user.id, req.body?.delta);
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/packs',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.setPack(user.id, String(req.body?.pack || ''), !!req.body?.granted);
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/painter-color',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.setPainterColor(user.id, req.body?.color ?? null, { admin: true });
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/ban',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      if (user.id === req.user.id) throw new ApiError("You can't ban yourself");
      accounts.ban(user.id, req.body?.reason, { ip: !!req.body?.ip });
      onBan({ userId: user.id, ip: req.body?.ip ? user.last_ip : null });
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/unban',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.unban(user.id);
      return adminResult(user);
    })
  );

  router.post(
    '/admin/users/:id/merge',
    auth,
    admin,
    handle((req) => {
      const from = target(req);
      const into = accounts.requireUser(String(req.body?.into || ''));
      if (from.id === req.user.id) throw new ApiError("You can't merge your own account away");
      if (rooms && rooms.roomsWithUser(from.id).length) throw new ApiError(`${from.name} is in a room right now, try again once they leave`);
      accounts.mergeAccounts(from.id, into.id);
      onMerge({ fromId: from.id, intoId: into.id });
      return adminResult(into, { merged: from.id });
    })
  );

  router.get(
    '/admin/bans',
    auth,
    admin,
    handle(() => ({ bans: accounts.bans() }))
  );

  router.post(
    '/admin/bans/ip/remove',
    auth,
    admin,
    handle((req) => {
      accounts.unbanIp(req.body?.ip);
      return { bans: accounts.bans() };
    })
  );

  router.post(
    '/admin/users/:id/name',
    auth,
    admin,
    handle((req) => {
      const user = target(req);
      accounts.rename(user.id, req.body?.name);
      return adminResult(user);
    })
  );

  router.get(
    '/admin/reports',
    auth,
    admin,
    handle((req) => ({ reports: reports.list({ includeResolved: req.query.all === '1' }) }))
  );

  router.post(
    '/admin/reports/:id/resolve',
    auth,
    admin,
    handle((req) => ({ report: reports.resolve(req.params.id, req.body?.response, req.body?.gift) }))
  );

  router.post(
    '/admin/reports/:id/reopen',
    auth,
    admin,
    handle((req) => ({ report: reports.reopen(req.params.id) }))
  );

  router.get(
    '/admin/events/chill-zone',
    auth,
    admin,
    handle(() => {
      const cz = discord.chillZoneConfig();
      if (!cz.guildId) return { configured: false, rows: [], totalMatches: 0, totalTickets: 0, entrants: 0 };
      return {
        configured: true,
        guildId: cz.guildId,
        inviteUrl: cz.inviteUrl || null,
        startAt: cz.startAt,
        endAt: cz.endAt,
        ...matches.eventBoard({ guildId: cz.guildId, startAt: cz.startAt, endAt: cz.endAt, limit: 0 }),
      };
    })
  );

  router.post(
    '/admin/events/chill-zone/raffle',
    auth,
    admin,
    handle((req) => {
      const cz = discord.chillZoneConfig();
      if (!cz.guildId) throw new ApiError('CHILL_ZONE_GUILD_ID is not configured');
      const excludeIds = Array.isArray(req.body?.excludeIds) ? req.body.excludeIds.map(String) : [];
      if (req.body?.excludeTop) {
        const top = matches.eventBoard({ guildId: cz.guildId, startAt: cz.startAt, endAt: cz.endAt, limit: 1 }).rows[0];
        if (top) excludeIds.push(top.id);
      }
      return matches.drawEventRaffle({ guildId: cz.guildId, startAt: cz.startAt, endAt: cz.endAt, excludeIds });
    })
  );

  router.use((req, res) => res.status(404).json({ error: 'Not found' }));
  return router;
}

module.exports = { createApi };
