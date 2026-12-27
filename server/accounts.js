const { randomBytes, createHash } = require('crypto');
const { COLOR_BY_ID, normalizeHex } = require('../src/shared/colors');
const { transaction } = require('./db');
const discord = require('./discord');
const { nameBlocked } = require('./namefilter');
const { ITEMS, SLOTS, DEFAULTS, REWARDS, TAGS, TAG_KEYS, ADMIN_TAGS, AUTO_TAGS, HIDDEN_TAGS } = require('./catalog');

const LUCKY_ITEM = 'dice.lucky';
const RACES = {
  lucky: { tag: 'lucky', set: [...ITEMS.values()].filter((item) => item.tag === 'lucky').map((item) => item.id), months: 'luckiest_months', reigns: 'luckiest_reigns', picks: 'lucky_picks', meta: 'luckiest_settled', order: 'DESC', label: 'Luckiest', ledger: 'luckiest' },
  unlucky: { tag: 'unlucky', set: [...ITEMS.values()].filter((item) => item.tag === 'unlucky').map((item) => item.id), months: 'unluckiest_months', reigns: 'unluckiest_reigns', picks: 'unlucky_picks', meta: 'unluckiest_settled', order: 'ASC', label: 'Unluckiest', ledger: 'unluckiest', backfill: '2026-10' },
};
const LUCK_MIN_ROLLS = 30;
const LUCK_EXPECTED_SIX_RATE = 1 / 6;
const LUCKY_FULL_SET_COINS = 2500;
const monthKey = (t) => new Date(t).toISOString().slice(0, 7);
const monthStart = (key) => Date.parse(`${key}-01T00:00:00Z`);
const shiftMonth = (key, by) => {
  const d = new Date(monthStart(key));
  d.setUTCMonth(d.getUTCMonth() + by);
  return monthKey(d.getTime());
};
const monthName = (key) => new Date(monthStart(key)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const SESSION_TOUCH_MS = 5 * 60 * 1000;
const MAX_COIN_GRANT = 1000000;
const LANGUAGES = ['auto', 'en', 'tr', 'pt-BR', 'pt-PT', 'es', 'fr', 'de', 'ru'];

class AccountError extends Error {}

const newId = () => randomBytes(9).toString('base64url');
const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
function normalizeLocale(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  try {
    return new Intl.Locale(value.trim()).baseName;
  } catch {
    return null;
  }
}
const cleanName = (name) => String(name ?? '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
const safeName = (name) => {
  const clean = cleanName(name);
  return !clean || nameBlocked(clean) ? 'Player' : clean;
};
const parse = (json, fallback) => {
  try {
    return JSON.parse(json) ?? fallback;
  } catch {
    return fallback;
  }
};
// Discord user ids that get the dev tag automatically when they log in (comma-separated env var)
const devDiscordIds = () => new Set(String(process.env.DEV_DISCORD_IDS || '').split(',').map((s) => s.trim()).filter(Boolean));
const PACKS = Object.keys(discord.PACKS);
const ALL_PACKS = '*';
const ENTITLEMENT_COLUMNS = PACKS.map((pack) => `${pack}_entitlement_id`);
const MAX_SHORTHANDS = 2;
const normalizeTags = (tags) => TAG_KEYS.filter((key) => Array.isArray(tags) && tags.includes(key));
const pickableTags = (held) => (held.includes('dev') ? TAG_KEYS : held).filter((tag) => !HIDDEN_TAGS.includes(tag));
const storableTags = (tags) => normalizeTags(tags).filter((tag) => !AUTO_TAGS.includes(tag));
// Guest accounts every fresh browser creates that never played, linked Discord or got a tag
const THROWAWAY = "(discord_id IS NULL AND games = 0 AND boxes_opened = 0 AND tags = '[]' AND granted_packs = '[]' AND banned_at IS NULL)";
const isThrowaway = (user) => !user.discord_id && !user.games && !user.boxes_opened && user.tags === '[]' && user.granted_packs === '[]' && !user.banned_at;
const STRESS_PREFIX = /^S[0-9abe]{7}_$/;
const STRESS_NAME = /^S[0-9abe]{7}_\d+_[0-3]$/;

// CDN url for a linked account's Discord avatar; Discord picks a default from the id when none is set
function avatarUrl(user) {
  if (!user.discord_id) return null;
  if (!user.avatar) return `https://cdn.discordapp.com/embed/avatars/${Number(global.BigInt(user.discord_id) >> 22n) % 6}.png`;
  return `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.${user.avatar.startsWith('a_') ? 'gif' : 'png'}?size=128`;
}

function levelInfo(xp) {
  let level = 1;
  let floor = 0;
  let need = 200;
  while (xp >= floor + need) {
    floor += need;
    level += 1;
    need = 200 + 75 * (level - 1);
  }
  return { level, into: xp - floor, need };
}

class Accounts {
  constructor(db, { onMerge = () => {} } = {}) {
    this.db = db;
    this.onMerge = onMerge;
    this.q = {
      insertUser: db.prepare(
        'INSERT INTO users (id, discord_id, name, avatar, coins, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ),
      user: db.prepare('SELECT * FROM users WHERE id = ?'),
      userByDiscord: db.prepare('SELECT * FROM users WHERE discord_id = ?'),
      insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_used) VALUES (?, ?, ?, ?)'),
      setDiscordLocale: db.prepare('UPDATE users SET locale = ?, locale_from_discord = 1 WHERE id = ? AND (locale IS NOT ? OR NOT locale_from_discord)'),
      setBrowserLocale: db.prepare('UPDATE users SET locale = ? WHERE id = ? AND NOT locale_from_discord AND locale IS NOT ?'),
      session: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
      touchSession: db.prepare('UPDATE sessions SET last_used = ? WHERE token_hash = ?'),
      touchUser: db.prepare('UPDATE users SET last_seen = ? WHERE id = ?'),
      deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
      inventory: db.prepare('SELECT item_id FROM inventory WHERE user_id = ? ORDER BY acquired_at'),
      addItem: db.prepare('INSERT OR IGNORE INTO inventory (user_id, item_id, acquired_at) VALUES (?, ?, ?)'),
      rename: db.prepare('UPDATE users SET name = ? WHERE id = ?'),
      setEquipped: db.prepare('UPDATE users SET equipped = ? WHERE id = ?'),
      setTags: db.prepare('UPDATE users SET tags = ? WHERE id = ?'),
      setTagLoadout: db.prepare('UPDATE users SET featured_tag = ?, shorthand_tags = ?, tag_loadout_set = 1 WHERE id = ?'),
      setPackEntitlement: Object.fromEntries(PACKS.map((pack) => [pack, db.prepare(`UPDATE users SET ${pack}_entitlement_id = ? WHERE id = ?`)])),
      setPacks: db.prepare('UPDATE users SET granted_packs = ? WHERE id = ?'),
      setPainterColor: db.prepare('UPDATE users SET painter_color = ? WHERE id = ?'),
      setLanguage: db.prepare('UPDATE users SET language = ? WHERE id = ?'),
      purchaserAccounts: db.prepare(`SELECT id, discord_id FROM users WHERE (${ENTITLEMENT_COLUMNS.map((column) => `${column} IS NOT NULL`).join(' OR ')}) AND discord_id IS NOT NULL`),
      linkDiscord: db.prepare('UPDATE users SET discord_id = ?, avatar = ? WHERE id = ?'),
      updateAvatar: db.prepare('UPDATE users SET avatar = ? WHERE id = ?'),
      mergeInto: db.prepare(
        `UPDATE users SET coins = coins + ?, xp = xp + ?, games = games + ?, wins = wins + ?, captures = captures + ?, boxes_opened = boxes_opened + ?, sixes = sixes + ?, captured = captured + ?, shortcuts = shortcuts + ?, marbles_home = marbles_home + ?, luckiest_total_seconds = luckiest_total_seconds + ?, luckiest_reign_count = luckiest_reign_count + ?, luckiest_longest_reign_seconds = MAX(luckiest_longest_reign_seconds, ?), golden_die_unlocked = MAX(golden_die_unlocked, ?), golden_die_unlocked_at = COALESCE(golden_die_unlocked_at, ?) WHERE id = ?`
      ),
      getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
      setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
      removeItem: db.prepare('DELETE FROM inventory WHERE user_id = ? AND item_id = ?'),
      lockDie: db.prepare('UPDATE users SET golden_die_unlocked = 0, golden_die_unlocked_at = NULL WHERE id = ?'),
      reignTime: db.prepare('UPDATE users SET luckiest_total_seconds = luckiest_total_seconds + ?, luckiest_longest_reign_seconds = MAX(luckiest_longest_reign_seconds, ?) WHERE id = ?'),
      reignCount: db.prepare('UPDATE users SET luckiest_reign_count = luckiest_reign_count + 1 WHERE id = ?'),
      unlockDie: db.prepare('UPDATE users SET golden_die_unlocked = 1, golden_die_unlocked_at = ? WHERE id = ? AND golden_die_unlocked = 0'),
      moveInventory: db.prepare('INSERT OR IGNORE INTO inventory (user_id, item_id, acquired_at) SELECT ?, item_id, acquired_at FROM inventory WHERE user_id = ?'),
      moveSessions: db.prepare('UPDATE sessions SET user_id = ? WHERE user_id = ?'),
      moveLedger: db.prepare('UPDATE ledger SET user_id = ? WHERE user_id = ?'),
      moveReports: db.prepare('UPDATE reports SET user_id = ? WHERE user_id = ?'),
      moveThanks: db.prepare('UPDATE thanks SET user_id = ? WHERE user_id = ?'),
      dropSharedMatches: db.prepare('DELETE FROM match_players WHERE user_id = ? AND match_id IN (SELECT match_id FROM match_players WHERE user_id = ?)'),
      moveMatchPlayers: db.prepare('UPDATE match_players SET user_id = ? WHERE user_id = ?'),
      deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
      countMatchPlayers: db.prepare('SELECT COUNT(*) AS n FROM match_players WHERE user_id = ?'),
      deleteLedgerForUser: db.prepare('DELETE FROM ledger WHERE user_id = ?'),
      deleteReportsForUser: db.prepare('DELETE FROM reports WHERE user_id = ?'),
      deleteThanksForUser: db.prepare('DELETE FROM thanks WHERE user_id = ? OR from_id = ?'),
      stressGuests: db.prepare('SELECT * FROM users WHERE name GLOB ?'),
      ledger: db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)'),
      addCoins: db.prepare('UPDATE users SET coins = MAX(0, coins + ?) WHERE id = ?'),
      search: db.prepare(
        `SELECT * FROM users WHERE (id = ? OR discord_id = ? OR name LIKE ? ESCAPE '\\' COLLATE NOCASE) AND (? OR NOT ${THROWAWAY}) ORDER BY last_seen DESC LIMIT ?`
      ),
      recent: db.prepare(`SELECT * FROM users WHERE (? OR NOT ${THROWAWAY}) ORDER BY last_seen DESC LIMIT ?`),
      tagged: db.prepare("SELECT * FROM users WHERE tags != '[]' ORDER BY last_seen DESC LIMIT ?"),
      newUsers: db.prepare(`SELECT * FROM users WHERE created_at > ? AND NOT ${THROWAWAY} ORDER BY created_at DESC LIMIT ?`),
      newSinceCount: db.prepare(`SELECT COUNT(*) AS n FROM users WHERE created_at > ? AND NOT ${THROWAWAY}`),
      setIp: db.prepare('UPDATE users SET last_ip = ? WHERE id = ?'),
      setBan: db.prepare('UPDATE users SET banned_at = ?, ban_reason = ? WHERE id = ?'),
      banned: db.prepare('SELECT * FROM users WHERE banned_at IS NOT NULL ORDER BY banned_at DESC LIMIT ?'),
      ipBan: db.prepare('SELECT * FROM ip_bans WHERE ip = ?'),
      ipBans: db.prepare('SELECT * FROM ip_bans ORDER BY created_at DESC'),
      addIpBan: db.prepare('INSERT INTO ip_bans (ip, name, reason, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(ip) DO UPDATE SET name = excluded.name, reason = excluded.reason'),
      removeIpBan: db.prepare('DELETE FROM ip_bans WHERE ip = ?'),
      count: db.prepare(`SELECT COUNT(*) AS n, SUM(${THROWAWAY}) AS throwaway, SUM(discord_id IS NOT NULL) AS linked FROM users`),
    };
    this.raceQueries = Object.fromEntries(Object.entries(RACES).map(([key, race]) => [key, {
      holder: db.prepare(`SELECT * FROM ${race.reigns} WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1`),
      monthBest: db.prepare(`SELECT mp.user_id AS id, mp.match_id AS matchId, mp.roll_count AS rolls, mp.six_count AS sixes, m.ended_at AS endedAt
        FROM match_players mp JOIN matches m ON m.id = mp.match_id JOIN users u ON u.id = mp.user_id
        WHERE m.ended_at >= ? AND m.ended_at < ? AND mp.roll_count >= ? AND mp.six_count >= 0 AND mp.six_count <= mp.roll_count AND u.banned_at IS NULL AND (? IS NULL OR mp.user_id = ?)
        ORDER BY mp.six_count * 1.0 / mp.roll_count ${race.order}, m.ended_at ASC, m.id ASC LIMIT 1`),
      monthPlayers: db.prepare(`SELECT COUNT(DISTINCT mp.user_id) AS n
        FROM match_players mp JOIN matches m ON m.id = mp.match_id JOIN users u ON u.id = mp.user_id
        WHERE m.ended_at >= ? AND m.ended_at < ? AND u.banned_at IS NULL`),
      addMonth: db.prepare(`INSERT OR IGNORE INTO ${race.months} (month, player_id, match_id, rolls, sixes, settled_at) VALUES (?, ?, ?, ?, ?, ?)`),
      monthsWon: db.prepare(`SELECT COUNT(*) AS n FROM ${race.months} WHERE player_id = ?`),
      pendingMonths: db.prepare(`SELECT * FROM ${race.months} WHERE player_id = ? AND claimed_at IS NULL ORDER BY month`),
      claimMonth: db.prepare(`UPDATE ${race.months} SET claimed_item = ?, claimed_at = ? WHERE month = ? AND player_id = ? AND claimed_at IS NULL`),
      moveMonths: db.prepare(`UPDATE ${race.months} SET player_id = ? WHERE player_id = ?`),
      addPicks: db.prepare(`UPDATE users SET ${race.picks} = MAX(0, ${race.picks} + ?) WHERE id = ?`),
      endReign: db.prepare(`UPDATE ${race.reigns} SET ended_at = ?, duration_seconds = ? WHERE id = ?`),
      addReign: db.prepare(`INSERT INTO ${race.reigns} (player_id, started_at) VALUES (?, ?)`),
      reignCount: db.prepare(`SELECT COUNT(*) AS n FROM ${race.reigns} WHERE player_id = ?`),
      moveReigns: db.prepare(`UPDATE ${race.reigns} SET player_id = ? WHERE player_id = ?`),
    }]));
  }

  createUser({ name, discordId = null, avatar = null }) {
    const id = newId();
    const now = Date.now();
    transaction(this.db, () => {
      this.q.insertUser.run(id, discordId, safeName(name), avatar, REWARDS.starting, now, now);
      this.q.ledger.run(id, REWARDS.starting, 'welcome', now);
    });
    return this.getUser(id);
  }

  getUser(id) {
    return this.q.user.get(id) || null;
  }

  requireUser(id) {
    const user = this.getUser(id);
    if (!user) throw new AccountError('Account not found');
    return user;
  }

  createSession(userId, { discordLocale, browserLocale } = {}) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const locale = normalizeLocale(discordLocale);
    this.q.insertSession.run(hashToken(token), userId, now, now);
    if (locale) this.q.setDiscordLocale.run(locale, userId, locale);
    else this.noteBrowserLocale(userId, browserLocale);
    return token;
  }

  noteBrowserLocale(userId, browserLocale) {
    const locale = normalizeLocale(browserLocale);
    if (locale) this.q.setBrowserLocale.run(locale, userId, locale);
  }

  resumeLocale(userId, token, browserLocale) {
    const session = this.q.session.get(hashToken(token));
    if (session?.user_id === userId) this.noteBrowserLocale(userId, browserLocale);
  }

  userForToken(token) {
    if (!token || typeof token !== 'string') return null;
    const hash = hashToken(token);
    const session = this.q.session.get(hash);
    if (!session) return null;
    const now = Date.now();
    if (now - session.last_used > SESSION_TOUCH_MS) {
      this.q.touchSession.run(now, hash);
      this.q.touchUser.run(now, session.user_id);
    }
    return this.getUser(session.user_id);
  }

  deleteSession(token) {
    this.q.deleteSession.run(hashToken(token));
  }

  inventory(userId) {
    return this.q.inventory.all(userId).map((row) => row.item_id);
  }

  heldTags(user) {
    const stored = storableTags(parse(user.tags, []));
    const entitlements = PACKS.filter((pack) => user[`${pack}_entitlement_id`] && discord.packConfigured(pack));
    return normalizeTags([...stored, ...this.grantedPacks(user), ...entitlements, ...(user.discord_id ? ['linked'] : []), ...(this.luckyHolder() === user.id ? ['lucky'] : []), ...(this.unluckyHolder() === user.id ? ['unlucky'] : [])]);
  }

  tags(user) {
    const all = this.heldTags(user);
    const { main, shorthands } = this.tagLoadout(user, all);
    const shown = all.includes('dev') ? normalizeTags([...all, main, ...shorthands]) : all;
    const lead = main || shown.find((t) => !shorthands.includes(t));
    return [...new Set([lead, ...shorthands, ...shown].filter(Boolean))];
  }

  tagLoadout(user, held = this.heldTags(user)) {
    const pick = pickableTags(held);
    if (!user.tag_loadout_set && !user.featured_tag && parse(user.shorthand_tags, []).length === 0) {
      const auto = held.includes('dev') ? ['dev'] : pickableTags(held).filter((t) => !['lucky', 'unlucky'].includes(t));
      return { main: auto[0] || null, shorthands: auto.slice(1, 1 + MAX_SHORTHANDS) };
    }
    const main = pick.includes(user.featured_tag) ? user.featured_tag : null;
    const shorthands = [...new Set(parse(user.shorthand_tags, []))].filter((t) => t !== main && pick.includes(t)).slice(0, MAX_SHORTHANDS);
    return { main, shorthands };
  }

  // What nameplates show: exactly the loadout, plus race tags while held
  badges(user) {
    const held = this.heldTags(user);
    const { main, shorthands } = this.tagLoadout(user, held);
    return [...new Set([main, ...shorthands, ...['lucky', 'unlucky'].filter((tag) => held.includes(tag))].filter(Boolean))];
  }

  setTagLoadout(userId, main, shorthands) {
    const user = this.requireUser(userId);
    const held = pickableTags(this.tags(user));
    const list = Array.isArray(shorthands) ? [...new Set(shorthands)] : [];
    if ((main !== null && !held.includes(main)) || list.some((t) => !held.includes(t))) throw new AccountError("You don't have that tag");
    if (list.length > MAX_SHORTHANDS) throw new AccountError(`Pick up to ${MAX_SHORTHANDS} shorthand tags`);
    this.q.setTagLoadout.run(main, JSON.stringify(list.filter((t) => t !== main)), userId);
  }

  ownsPainter(user) {
    return this.tags(user).some((t) => t === 'painter' || t === 'dev');
  }

  painterColor(user) {
    return user.painter_color && this.ownsPainter(user) ? user.painter_color : null;
  }

  setPainterColor(userId, color, { admin = false } = {}) {
    const user = this.requireUser(userId);
    if (!admin && !this.ownsPainter(user)) throw new AccountError('Saved colours come with the Painter Pack');
    let spec = null;
    if (color !== null && color !== undefined && color !== 'classic') {
      spec = typeof color === 'string' && color.startsWith('#') ? normalizeHex(color) : typeof color === 'string' && Object.hasOwn(COLOR_BY_ID, color) && color !== 'rainbow' ? color : null;
      if (!spec) throw new AccountError('Unknown colour');
    }
    this.q.setPainterColor.run(spec, userId);
  }

  setLanguage(userId, language) {
    this.requireUser(userId);
    if (!LANGUAGES.includes(language)) throw new AccountError('Unknown language');
    this.q.setLanguage.run(language, userId);
  }

  rawGrantedPacks(user) {
    return parse(user.granted_packs, []).filter((pack) => pack === ALL_PACKS || PACKS.includes(pack));
  }

  grantedPacks(user) {
    const granted = this.rawGrantedPacks(user);
    return granted.includes(ALL_PACKS) ? [...PACKS] : granted.filter((pack) => PACKS.includes(pack));
  }

  hasAllPacks(user) {
    return this.rawGrantedPacks(user).includes(ALL_PACKS);
  }

  // Admin-given packs mirror purchases; `*` means all future packs too.
  setPack(userId, pack, granted) {
    if (pack !== ALL_PACKS && !PACKS.includes(pack)) throw new AccountError('Unknown pack');
    const user = this.requireUser(userId);
    const rest = this.rawGrantedPacks(user).filter((p) => p !== pack);
    this.q.setPacks.run(JSON.stringify(granted ? [...rest, pack] : rest), userId);
  }

  luckyHolder() {
    return this.raceHolder('lucky');
  }

  monthBest(key, userId = null) {
    return this.raceMonthBest('lucky', key, userId);
  }

  unluckyMonthBest(key, userId = null) {
    return this.raceMonthBest('unlucky', key, userId);
  }

  raceHolder(race) {
    return this.raceQueries[race].holder.get()?.player_id || null;
  }

  unluckyHolder() {
    return this.raceHolder('unlucky');
  }

  raceMonthBest(race, key, userId = null) {
    const next = shiftMonth(key, 1);
    const queries = this.raceQueries[race];
    const row = queries.monthBest.get(monthStart(key), monthStart(next), LUCK_MIN_ROLLS, userId, userId);
    if (!row) return null;
    if (!userId && queries.monthPlayers.get(monthStart(key), monthStart(next)).n < 2) return null;
    return { ...row, rate: row.sixes / row.rolls };
  }

  monthLeader(now = Date.now()) {
    return this.raceMonthLeader('lucky', now);
  }

  unluckyMonthLeader(now = Date.now()) {
    return this.raceMonthLeader('unlucky', now);
  }

  raceMonthLeader(race, now = Date.now()) {
    const month = monthKey(now);
    const best = this.raceMonthBest(race, month);
    return best && { ...best, month, monthName: monthName(month), endsAt: monthStart(shiftMonth(month, 1)) };
  }

  luckyStatus(user, now = Date.now(), { self = false } = {}) {
    return this.raceStatus('lucky', user, now, { self });
  }

  unluckyStatus(user, now = Date.now(), { self = false } = {}) {
    return this.raceStatus('unlucky', user, now, { self });
  }

  raceStatus(race, user, now = Date.now(), { self = false } = {}) {
    const config = RACES[race];
    const queries = this.raceQueries[race];
    const set = config.set;
    const month = monthKey(now);
    const leader = this.raceMonthBest(race, month);
    const best = this.raceMonthBest(race, month, user.id);
    const leaderUser = leader && this.getUser(leader.id);
    const game = (row) => row && { rate: row.rate, rolls: row.rolls, sixes: row.sixes, endedAt: row.endedAt };
    return {
      month, monthName: monthName(month), endsAt: monthStart(shiftMonth(month, 1)),
      holder: this.raceHolder(race) === user.id, best: game(best),
      leader: leader && leaderUser ? { ...game(leader), id: leader.id, name: leaderUser.name } : null,
      monthsWon: queries.monthsWon.get(user.id).n,
      setOwned: set.filter((id) => this.ownsRaceItem(race, user, id)),
      set, minRolls: LUCK_MIN_ROLLS, expectedRate: LUCK_EXPECTED_SIX_RATE,
      ...(self ? { pending: [...queries.pendingMonths.all(user.id).map((row) => ({ month: row.month, monthName: monthName(row.month), rolls: row.rolls, sixes: row.sixes })), ...Array.from({ length: user[config.picks] || 0 }, () => ({ month: 'pick', granted: true }))] } : {}),
    };
  }

  ownsLucky(user, itemId) {
    return this.ownsRaceItem('lucky', user, itemId);
  }

  ownsRaceItem(race, user, itemId) {
    return this.inventory(user.id).includes(itemId) || (race === 'lucky' && itemId === LUCKY_ITEM && !!user.golden_die_unlocked);
  }

  settleLuckyMonths(now) {
    return this.settleRaceMonths('lucky', now);
  }

  settleRaceMonths(race, now) {
    const config = RACES[race];
    const queries = this.raceQueries[race];
    const current = monthKey(now);
    let last = this.q.getMeta.get(config.meta)?.value || shiftMonth(current, -1);
    const backfillKey = `${config.meta}_backfill`;
    if (config.backfill && !this.q.getMeta.get(backfillKey)) {
      if (last >= config.backfill) last = shiftMonth(config.backfill, -1);
      this.q.setMeta.run(backfillKey, '1');
    }
    const champions = [];
    while (last < shiftMonth(current, -1)) {
      last = shiftMonth(last, 1);
      const best = this.raceMonthBest(race, last);
      if (best && queries.addMonth.run(last, best.id, best.matchId, best.rolls, best.sixes, now).changes) champions.push({ id: best.id, month: last, monthName: monthName(last), rolls: best.rolls, sixes: best.sixes });
    }
    this.q.setMeta.run(config.meta, last);
    return champions;
  }

  refreshLucky(now = Date.now()) {
    return this.refreshRace('lucky', now);
  }

  refreshUnlucky(now = Date.now()) {
    return this.refreshRace('unlucky', now);
  }

  refreshRace(race, now = Date.now()) {
    const queries = this.raceQueries[race];
    return transaction(this.db, () => {
      const champions = this.settleRaceMonths(race, now);
      const current = queries.holder.get();
      const next = this.raceMonthBest(race, monthKey(now))?.id || null;
      if (next === (current?.player_id || null)) return champions.length ? { holder: next, previous: next, champions } : null;
      if (current) {
        const seconds = Math.max(0, Math.floor((now - current.started_at) / 1000));
        queries.endReign.run(now, seconds, current.id);
        if (race === 'lucky') this.q.reignTime.run(seconds, seconds, current.player_id);
      }
      const nextUser = next && this.getUser(next);
      const priorReigns = nextUser ? queries.reignCount.get(next).n : 0;
      if (nextUser) {
        queries.addReign.run(next, now);
        if (race === 'lucky') this.q.reignCount.run(next);
      }
      return { holder: next, previous: current?.player_id || null, reclaimed: race === 'lucky' ? !!nextUser?.luckiest_reign_count : priorReigns > 0, champions };
    });
  }

  claimLucky(userId, month, itemId) {
    return this.claimRace('lucky', userId, month, itemId);
  }

  claimUnlucky(userId, month, itemId) {
    return this.claimRace('unlucky', userId, month, itemId);
  }

  claimRace(race, userId, month, itemId) {
    const config = RACES[race];
    const queries = this.raceQueries[race];
    const set = config.set;
    const user = this.requireUser(userId);
    return transaction(this.db, () => {
      const granted = month === 'pick';
      const pending = granted ? user[config.picks] > 0 : queries.pendingMonths.all(user.id).some((row) => row.month === month);
      if (!pending) throw new AccountError('Nothing to claim for that month');
      const missing = set.filter((id) => !this.ownsRaceItem(race, user, id));
      if (missing.length) {
        if (!missing.includes(itemId)) throw new AccountError(`Pick a ${config.label} piece you don't have yet`);
        this.q.addItem.run(user.id, itemId, Date.now());
        if (race === 'lucky' && itemId === LUCKY_ITEM) this.q.unlockDie.run(Date.now(), user.id);
      } else {
        itemId = null;
        this.q.addCoins.run(LUCKY_FULL_SET_COINS, user.id);
        this.q.ledger.run(user.id, LUCKY_FULL_SET_COINS, config.ledger, Date.now());
      }
      if (granted) queries.addPicks.run(-1, user.id);
      else queries.claimMonth.run(itemId || 'coins', Date.now(), month, user.id);
      return { item: itemId, coins: itemId ? 0 : LUCKY_FULL_SET_COINS };
    });
  }

  grantLuckyPick(userId, delta) {
    return this.grantRacePick('lucky', userId, delta);
  }

  grantUnluckyPick(userId, delta) {
    return this.grantRacePick('unlucky', userId, delta);
  }

  grantRacePick(race, userId, delta) {
    const config = RACES[race];
    const user = this.requireUser(userId);
    const step = Math.sign(Number(delta) || 0);
    if (!step) throw new AccountError('Nothing to change');
    if (step < 0 && !user[config.picks]) throw new AccountError(`${user.name} has no ${config.label} picks waiting`);
    this.raceQueries[race].addPicks.run(step, user.id);
  }

  revokeItem(userId, itemId) {
    const user = this.requireUser(userId);
    const item = ITEMS.get(itemId);
    const owned = this.inventory(user.id).includes(itemId) || (itemId === LUCKY_ITEM && !!user.golden_die_unlocked);
    if (!item || !owned) throw new AccountError(`${user.name} doesn't own that`);
    transaction(this.db, () => {
      this.q.removeItem.run(user.id, itemId);
      if (itemId === LUCKY_ITEM) this.q.lockDie.run(user.id);
    });
  }

  isAdmin(user) {
    return this.tags(user).some((tag) => ADMIN_TAGS.includes(tag));
  }

  // Why this user (arriving from `ip`) is shut out, or null. Admins are never IP-banned
  banReason(user, ip) {
    if (user?.banned_at) return user.ban_reason || 'You have been banned';
    if (user && ip && !this.isAdmin(user) && this.q.ipBan.get(ip)) return this.q.ipBan.get(ip).reason || 'Your network has been banned';
    return null;
  }

  ipBanned(ip) {
    return !!ip && !!this.q.ipBan.get(ip);
  }

  noteIp(user, ip) {
    if (ip && user.last_ip !== ip) this.q.setIp.run(ip, user.id);
  }

  ban(userId, reason, { ip = false } = {}) {
    const user = this.requireUser(userId);
    if (this.isAdmin(user)) throw new AccountError("Admins can't be banned");
    const clean = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
    transaction(this.db, () => {
      this.q.setBan.run(Date.now(), clean, userId);
      if (ip && user.last_ip) this.q.addIpBan.run(user.last_ip, user.name, clean, Date.now());
    });
    return this.getUser(userId);
  }

  unban(userId) {
    const user = this.requireUser(userId);
    transaction(this.db, () => {
      this.q.setBan.run(null, null, userId);
      if (user.last_ip) this.q.removeIpBan.run(user.last_ip);
    });
    return this.getUser(userId);
  }

  unbanIp(ip) {
    this.q.removeIpBan.run(String(ip ?? ''));
  }

  bans() {
    return this.q.ipBans.all().map((row) => ({ ip: row.ip, name: row.name, reason: row.reason, createdAt: row.created_at }));
  }

  owns(userOrId, itemId) {
    const item = ITEMS.get(itemId);
    if (!item) return false;
    const user = typeof userOrId === 'string' ? this.getUser(userOrId) : userOrId;
    if (!user) return false;
    if (item.rarity === 'default') return true;
    const tags = this.tags(user);
    if (tags.includes('dev')) return true;
    if (this.inventory(user.id).includes(itemId)) return true;
    if (item.tag === 'lucky' || item.tag === 'unlucky') return this.ownsRaceItem(item.tag, user, itemId);
    if (item.tag) return tags.includes(item.tag);
    return false;
  }

  equipped(user) {
    const stored = parse(user.equipped, {});
    const tags = this.tags(user);
    const inv = this.inventory(user.id);
    const valid = (slot, id) => {
      const item = ITEMS.get(id);
      return item && item.slot === slot && (tags.includes('dev') || !item.tag || (!['lucky', 'unlucky'].includes(item.tag) && tags.includes(item.tag)) || inv.includes(id) || (id === LUCKY_ITEM && user.golden_die_unlocked));
    };
    return Object.fromEntries(SLOTS.map((slot) => [slot, valid(slot, stored[slot]) ? stored[slot] : DEFAULTS[slot]]));
  }

  equip(userId, slot, itemId) {
    const user = this.requireUser(userId);
    const item = ITEMS.get(itemId);
    if (!item || item.slot !== slot || !SLOTS.includes(slot)) throw new AccountError('Unknown item');
    if (!this.owns(user, itemId)) throw new AccountError(item.tag ? `That one is ${TAGS[item.tag].label} only` : "You don't own that yet");
    this.q.setEquipped.run(JSON.stringify({ ...this.equipped(user), [slot]: itemId }), userId);
  }

  rename(userId, name) {
    const clean = cleanName(name);
    if (!clean) throw new AccountError('Pick a name first');
    if (nameBlocked(clean)) throw new AccountError('That name is not allowed');
    this.q.rename.run(clean, userId);
  }

  setTags(userId, tags) {
    this.requireUser(userId);
    const clean = storableTags(tags);
    this.q.setTags.run(JSON.stringify(clean), userId);
    return clean;
  }

  setPackEntitlement(userId, pack, entitlementId) {
    if (!PACKS.includes(pack)) throw new AccountError('Unknown pack');
    const user = this.requireUser(userId);
    const verified = entitlementId || null;
    if (user[`${pack}_entitlement_id`] === verified) return false;
    this.q.setPackEntitlement[pack].run(verified, userId);
    return true;
  }

  setSupporter(userId, entitlementId) { return this.setPackEntitlement(userId, 'supporter', entitlementId); }

  setHalloween(userId, entitlementId) { return this.setPackEntitlement(userId, 'halloween', entitlementId); }

  addTag(userId, tag) {
    const user = this.requireUser(userId);
    return this.setTags(userId, [...this.tags(user), tag]);
  }

  grantCoins(userId, delta, reason) {
    const amount = Math.trunc(Number(delta));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_COIN_GRANT) throw new AccountError('Pick an amount between 1 and 1,000,000');
    this.requireUser(userId);
    transaction(this.db, () => {
      this.q.addCoins.run(amount, userId);
      this.q.ledger.run(userId, amount, reason, Date.now());
    });
  }

  grantItem(userId, itemId) {
    const item = ITEMS.get(itemId);
    if (!item || item.rarity === 'default') throw new AccountError('Unknown item');
    if (item.tag) throw new AccountError(`${item.name} comes with the ${TAGS[item.tag].label} tag, give them that instead`);
    this.requireUser(userId);
    this.q.addItem.run(userId, itemId, Date.now());
  }

  loginDiscord(discordUser, guestId = null) {
    const discordId = String(discordUser.id);
    const avatar = discordUser.avatar || null;
    const displayName = safeName(discordUser.global_name || discordUser.username);
    let mergedFrom;
    const user = transaction(this.db, () => {
      const existing = this.q.userByDiscord.get(discordId);
      const guest = guestId ? this.getUser(guestId) : null;
      let user;
      if (existing) {
        this.q.updateAvatar.run(avatar, existing.id);
        if (guest && guest.id !== existing.id && !guest.discord_id) {
          this.mergeGuest(guest, existing.id);
          mergedFrom = guest.id;
        }
        user = this.getUser(existing.id);
      } else if (guest && !guest.discord_id) {
        this.q.linkDiscord.run(discordId, avatar, guest.id);
        user = this.getUser(guest.id);
      } else user = this.createUser({ name: displayName, discordId, avatar });
      if (devDiscordIds().has(discordId) && !this.tags(user).includes('dev')) {
        this.addTag(user.id, 'dev');
        user = this.getUser(user.id);
      }
      return user;
    });
    if (mergedFrom) this.onMerge(mergedFrom, user.id);
    return user;
  }

  mergeGuest(guest, intoId) {
    const into = this.getUser(intoId);
    this.q.mergeInto.run(guest.coins, guest.xp, guest.games, guest.wins, guest.captures, guest.boxes_opened, guest.sixes || 0, guest.captured || 0, guest.shortcuts || 0, guest.marbles_home || 0, guest.luckiest_total_seconds, guest.luckiest_reign_count, guest.luckiest_longest_reign_seconds, guest.golden_die_unlocked, guest.golden_die_unlocked_at, intoId);
    this.q.moveInventory.run(intoId, guest.id);
    this.q.moveSessions.run(intoId, guest.id);
    this.q.moveLedger.run(intoId, guest.id);
    this.q.moveReports.run(intoId, guest.id);
    this.q.moveThanks.run(intoId, guest.id);
    this.q.dropSharedMatches.run(guest.id, intoId);
    this.q.moveMatchPlayers.run(intoId, guest.id);
    for (const race of Object.keys(RACES)) {
      const queries = this.raceQueries[race];
      queries.moveReigns.run(intoId, guest.id);
      queries.moveMonths.run(intoId, guest.id);
      queries.addPicks.run(guest[RACES[race].picks] || 0, intoId);
    }
    this.setTags(intoId, [...this.tags(into), ...this.tags(guest)]);
    this.q.setPacks.run(JSON.stringify([...new Set([...this.rawGrantedPacks(into), ...this.rawGrantedPacks(guest)])]), intoId);
    if (guest.language && !into.language) this.q.setLanguage.run(guest.language, intoId);
    this.q.deleteUser.run(guest.id);
  }

  // Admin recovery: fold a guest into another account; the guest's browsers end up signed into `intoId`
  mergeAccounts(fromId, intoId) {
    const from = this.requireUser(fromId);
    const into = this.requireUser(intoId);
    if (from.id === into.id) throw new AccountError('Pick two different accounts');
    if (from.discord_id) throw new AccountError("Discord accounts can't be merged away, keep that one instead");
    if (from.banned_at || into.banned_at) throw new AccountError('Unban both accounts first');
    transaction(this.db, () => this.mergeGuest(from, into.id));
    this.onMerge(from.id, into.id);
    return this.getUser(into.id);
  }

  deleteStressGuests(prefix) {
    const runPrefix = String(prefix || '');
    if (!STRESS_PREFIX.test(runPrefix)) throw new AccountError('Unknown stress run');
    const guests = this.q.stressGuests.all(`${runPrefix}*`).filter((user) => user.name.startsWith(runPrefix) && STRESS_NAME.test(user.name));
    let deleted = 0;
    let skipped = 0;
    transaction(this.db, () => {
      for (const user of guests) {
        if (!isThrowaway(user) || this.q.countMatchPlayers.get(user.id).n) {
          skipped += 1;
          continue;
        }
        this.q.deleteLedgerForUser.run(user.id);
        this.q.deleteReportsForUser.run(user.id);
        this.q.deleteThanksForUser.run(user.id, user.id);
        deleted += this.q.deleteUser.run(user.id).changes;
      }
    });
    return { deleted, skipped };
  }

  search(query, limit = 40, { guests = true } = {}) {
    const q = String(query ?? '').trim().slice(0, 40);
    const withGuests = guests ? 1 : 0;
    if (q === '#tagged') return this.q.tagged.all(limit);
    if (q === '#banned') return this.q.banned.all(limit);
    if (q === '#new') return this.q.newUsers.all(this.newSince(), limit);
    if (!q) return this.q.recent.all(withGuests, limit);
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    return this.q.search.all(q, q, like, withGuests, limit);
  }

  userCount() {
    const row = this.q.count.get();
    return { total: row.n, throwaway: row.throwaway || 0, linked: row.linked || 0 };
  }

  // When the admin last checked for new accounts; first-ever call sets the baseline to now
  newSince(now = Date.now()) {
    const stored = this.q.getMeta.get('admin_new_since')?.value;
    if (stored != null) return Number(stored) || 0;
    this.q.setMeta.run('admin_new_since', String(now));
    return now;
  }

  markUsersSeen(now = Date.now()) {
    this.q.setMeta.run('admin_new_since', String(now));
    return now;
  }

  newCount(since = this.newSince()) {
    return this.q.newSinceCount.get(since).n;
  }

  profile(userOrId, extras = {}) {
    const user = typeof userOrId === 'string' ? this.getUser(userOrId) : userOrId;
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      locale: user.locale,
      language: user.language || null,
      discordLinked: !!user.discord_id,
      coins: user.coins,
      xp: user.xp,
      ...levelInfo(user.xp),
      equipped: this.equipped(user),
      inventory: this.inventory(user.id),
      tags: this.tags(user),
      badges: this.badges(user),
      tagLoadout: this.tagLoadout(user),
      painterColor: this.painterColor(user),
      admin: this.isAdmin(user),
      pity: parse(user.pity, {}),
      stats: this.statLine(user),
      lucky: this.luckyStatus(user, Date.now(), { self: true }),
      unlucky: this.unluckyStatus(user, Date.now(), { self: true }),
      ...extras,
    };
  }

  // The numbers shown on profiles, player cards and the admin view
  statLine(user) {
    return {
      games: user.games,
      wins: user.wins,
      captures: user.captures,
      captured: user.captured || 0,
      boxes: user.boxes_opened,
      sixes: user.sixes || 0,
      shortcuts: user.shortcuts || 0,
      home: user.marbles_home || 0,
    };
  }

  // What admins see about another player
  adminView(user) {
    return {
      id: user.id,
      name: user.name,
      discordLinked: !!user.discord_id,
      coins: user.coins,
      level: levelInfo(user.xp).level,
      tags: this.tags(user),
      packs: Object.fromEntries(PACKS.map((pack) => [pack, this.grantedPacks(user).includes(pack)])),
      allPacks: this.hasAllPacks(user),
      equipped: this.equipped(user),
      items: this.inventory(user.id).length,
      owned: [...new Set([...this.inventory(user.id), ...(user.golden_die_unlocked ? [LUCKY_ITEM] : [])])],
      luckyPicks: user.lucky_picks || 0,
      unluckyPicks: user.unlucky_picks || 0,
      painterColor: user.painter_color || null,
      stats: this.statLine(user),
      createdAt: user.created_at,
      lastSeen: user.last_seen,
      fresh: user.created_at > this.newSince() && !isThrowaway(user),
      lastIp: user.last_ip,
      banned: !!user.banned_at,
      banReason: user.ban_reason,
      ipBanned: this.ipBanned(user.last_ip),
    };
  }

  // What other players see when they peek at someone's card: look, level and lifetime numbers
  publicCard(user) {
    return {
      id: user.id,
      name: user.name,
      equipped: this.equipped(user),
      level: levelInfo(user.xp).level,
      tags: this.tags(user),
      badges: this.badges(user),
      stats: this.statLine(user),
      lucky: this.luckyStatus(user),
      unlucky: this.unluckyStatus(user),
      createdAt: user.created_at,
    };
  }

  publicInfo(user) {
    return { userId: user.id, name: user.name, avatar: avatarUrl(user), cosmetics: this.equipped(user), level: levelInfo(user.xp).level, tags: this.tags(user), badges: this.badges(user), painterColor: this.painterColor(user) };
  }
}

module.exports = { Accounts, AccountError, levelInfo, cleanName, hashToken, THROWAWAY };
