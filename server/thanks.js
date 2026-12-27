const { catalog, BOXES } = require('./catalog');
const { cleanGift, ReportError } = require('./reports');

const DEFAULT_COINS = 1350;
const MAX_MESSAGE = 600;
const EMOTE_RARITIES = ['common', 'rare', 'epic'];
const pickableEmotes = () => catalog.items.filter((item) => item.slot === 'emotes' && EMOTE_RARITIES.includes(item.rarity) && !item.tag && !item.unobtainable);

const cleanMessage = (text) =>
  String(text ?? '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_MESSAGE);

const parse = (json) => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

class Thanks {
  constructor(db, accounts) {
    this.db = db;
    this.accounts = accounts;
    this.q = {
      insert: db.prepare('INSERT INTO thanks (user_id, from_id, offers, message, created_at) VALUES (?, ?, ?, ?, ?)'),
      pending: db.prepare('SELECT * FROM thanks WHERE user_id = ? AND claimed_at IS NULL ORDER BY created_at LIMIT 1'),
      latest: db.prepare('SELECT * FROM thanks WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1'),
      latestLetter: db.prepare("SELECT * FROM thanks WHERE user_id = ? AND message IS NOT NULL AND message != '' ORDER BY created_at DESC, id DESC LIMIT 1"),
      letters: db.prepare("SELECT * FROM thanks WHERE user_id = ? AND message IS NOT NULL AND message != '' ORDER BY created_at DESC, id DESC LIMIT 20"),
      lastClaimed: db.prepare('SELECT claimed_at FROM thanks WHERE user_id = ? AND claimed_at IS NOT NULL ORDER BY claimed_at DESC, id DESC LIMIT 1'),
      count: db.prepare('SELECT COUNT(*) AS n FROM thanks WHERE user_id = ?'),
      byId: db.prepare('SELECT * FROM thanks WHERE id = ?'),
      claim: db.prepare('UPDATE thanks SET claimed_at = ?, pick = ?, claimed_gift = ? WHERE id = ? AND user_id = ? AND claimed_at IS NULL'),
    };
  }

  view(row) {
    return row
      ? {
          id: row.id,
          offers: parse(row.offers) || [],
          message: row.message || null,
          pick: row.pick,
          gift: parse(row.claimed_gift),
          createdAt: row.created_at,
          claimedAt: row.claimed_at || null,
        }
      : null;
  }

  pending(userId) {
    return this.view(this.q.pending.get(userId));
  }

  letter(userId) {
    return this.view(this.q.latestLetter.get(userId));
  }

  letters(userId) {
    return this.q.letters.all(userId).map((row) => this.view(row));
  }

  statusFor(userIds = []) {
    const statuses = {};
    for (const userId of [...new Set(userIds.map(String))].slice(0, 50)) {
      const latest = this.q.latest.get(userId);
      statuses[userId] = latest
        ? { count: this.q.count.get(userId).n, lastAt: latest.created_at, pending: !!this.q.pending.get(userId), lastClaimedAt: this.q.lastClaimed.get(userId)?.claimed_at || null }
        : { count: 0, lastAt: null, pending: false, lastClaimedAt: null };
    }
    return statuses;
  }

  freshEmotes(userId) {
    const owned = new Set(this.accounts.inventory(userId));
    return pickableEmotes().filter((item) => !owned.has(item.id));
  }

  // Coins, the same value in chests, and (if any are left) a free pick of an emote pack up to epic
  send(userId, fromId, { coins = DEFAULT_COINS, box = 'box.gold', allowRepeat = false, message = null } = {}) {
    const user = this.accounts.getUser(userId);
    if (!user) throw new ReportError('Player not found');
    if (this.q.pending.get(userId)) throw new ReportError(`${user.name} already has a thank-you waiting`);
    if (!allowRepeat && this.q.count.get(userId).n) throw new ReportError(`${user.name} already got a thank-you`);
    const cash = cleanGift({ type: 'coins', amount: coins });
    const chest = cleanGift({ type: 'box', box });
    const price = BOXES.get(chest.box).price;
    if (cash.amount % price) throw new ReportError('Coin gifts must divide evenly into the chosen chest');
    const offers = [cash, { ...chest, count: cash.amount / price }];
    if (this.freshEmotes(userId).length) offers.push({ type: 'emotes', max: EMOTE_RARITIES.at(-1) });
    const info = this.q.insert.run(userId, fromId, JSON.stringify(offers), cleanMessage(message) || null, Date.now());
    return this.view(this.q.byId.get(info.lastInsertRowid));
  }

  take(id, userId, pick, itemId) {
    const row = this.q.byId.get(Number(id));
    if (!row || row.user_id !== userId) throw new ReportError('Gift not found');
    const offers = parse(row.offers) || [];
    const index = Number(pick);
    if (!Number.isInteger(index) || !offers[index]) throw new ReportError('Pick one of the gifts');
    let gift = offers[index];
    if (gift.type === 'emotes') {
      if (!this.freshEmotes(userId).some((item) => item.id === itemId)) throw new ReportError('Pick an emote pack');
      gift = { type: 'item', item: itemId };
    }
    if (!this.q.claim.run(Date.now(), index, JSON.stringify(gift), row.id, userId).changes) throw new ReportError('Already claimed');
    return { gift, id: row.id };
  }
}

module.exports = { Thanks, pickableEmotes };
