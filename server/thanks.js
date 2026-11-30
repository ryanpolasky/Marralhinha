const { randomInt } = require('crypto');
const { catalog } = require('./catalog');
const { cleanGift, ReportError } = require('./reports');

const DEFAULT_COINS = 1000;
const giftableEmotes = () => catalog.items.filter((item) => item.slot === 'emotes' && item.rarity !== 'default' && !item.tag && !item.unobtainable);

const parse = (json) => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

// A dev's "thanks for playing" popup: the player picks one of the offered gifts, once
class Thanks {
  constructor(db, accounts) {
    this.db = db;
    this.accounts = accounts;
    this.q = {
      insert: db.prepare('INSERT INTO thanks (user_id, from_id, offers, created_at) VALUES (?, ?, ?, ?)'),
      pending: db.prepare('SELECT * FROM thanks WHERE user_id = ? AND claimed_at IS NULL ORDER BY created_at LIMIT 1'),
      byId: db.prepare('SELECT * FROM thanks WHERE id = ?'),
      claim: db.prepare('UPDATE thanks SET claimed_at = ?, pick = ? WHERE id = ? AND user_id = ? AND claimed_at IS NULL'),
    };
  }

  view(row) {
    return row ? { id: row.id, offers: parse(row.offers) || [], createdAt: row.created_at } : null;
  }

  pending(userId) {
    return this.view(this.q.pending.get(userId));
  }

  send(userId, fromId, { coins = DEFAULT_COINS, box = 'box.gold', emotes = null } = {}, rand = (n) => randomInt(n)) {
    const user = this.accounts.getUser(userId);
    if (!user) throw new ReportError('Player not found');
    if (this.q.pending.get(userId)) throw new ReportError(`${user.name} already has a thank-you waiting`);
    const owned = new Set(this.accounts.inventory(userId));
    const offers = [cleanGift({ type: 'coins', amount: coins }), cleanGift({ type: 'box', box })];
    if (emotes) {
      if (owned.has(emotes)) throw new ReportError(`${user.name} already owns that emote pack`);
      offers.push(cleanGift({ type: 'item', item: emotes }));
    } else {
      const fresh = giftableEmotes().filter((item) => !owned.has(item.id));
      if (fresh.length) offers.push({ type: 'item', item: fresh[rand(fresh.length)].id });
    }
    const info = this.q.insert.run(userId, fromId, JSON.stringify(offers), Date.now());
    return this.view(this.q.byId.get(info.lastInsertRowid));
  }

  take(id, userId, pick) {
    const row = this.q.byId.get(Number(id));
    if (!row || row.user_id !== userId) throw new ReportError('Gift not found');
    const offers = parse(row.offers) || [];
    const index = Number(pick);
    if (!Number.isInteger(index) || !offers[index]) throw new ReportError('Pick one of the gifts');
    if (!this.q.claim.run(Date.now(), index, row.id, userId).changes) throw new ReportError('Already claimed');
    return { gift: offers[index], id: row.id };
  }
}

module.exports = { Thanks, giftableEmotes };
