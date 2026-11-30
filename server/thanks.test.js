const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('./db');
const { Accounts } = require('./accounts');
const { Thanks, giftableEmotes } = require('./thanks');

function setup() {
  const db = openDb(':memory:');
  const accounts = new Accounts(db);
  return { db, accounts, thanks: new Thanks(db, accounts) };
}

test('thanks: offers coins, a chest and an emote pack the player lacks, claimed once', () => {
  const { db, accounts, thanks } = setup();
  const dev = accounts.createUser({ name: 'Ryan' });
  const user = accounts.createUser({ name: 'Ana' });
  const emotes = giftableEmotes();
  emotes.slice(1).forEach((item) => db.prepare('INSERT INTO inventory (user_id, item_id, acquired_at) VALUES (?, ?, ?)').run(user.id, item.id, 1));

  const sent = thanks.send(user.id, dev.id, { coins: 750, box: 'box.basic' });
  assert.deepEqual(sent.offers, [{ type: 'coins', amount: 750 }, { type: 'box', box: 'box.basic' }, { type: 'item', item: emotes[0].id }]);
  assert.equal(thanks.pending(user.id).id, sent.id);
  assert.throws(() => thanks.send(user.id, dev.id), /already has a thank-you/);

  assert.throws(() => thanks.take(sent.id, dev.id, 0), /not found/);
  assert.throws(() => thanks.take(sent.id, user.id, 5), /Pick one/);
  assert.deepEqual(thanks.take(sent.id, user.id, 2).gift, { type: 'item', item: emotes[0].id });
  assert.throws(() => thanks.take(sent.id, user.id, 0), /Already claimed/);
  assert.equal(thanks.pending(user.id), null);
});

test('thanks: validates the dev picks and drops the emote offer when they own every pack', () => {
  const { db, accounts, thanks } = setup();
  const user = accounts.createUser({ name: 'Rui' });
  assert.throws(() => thanks.send(user.id, null, { coins: 0 }), /up to 100,000/);
  assert.throws(() => thanks.send(user.id, null, { box: 'box.fake' }), /Unknown chest/);
  assert.throws(() => thanks.send(user.id, null, { emotes: 'emotes.starter' }), /giftable/);
  assert.throws(() => thanks.send('nobody', null), /not found/);
  giftableEmotes().forEach((item) => db.prepare('INSERT INTO inventory (user_id, item_id, acquired_at) VALUES (?, ?, ?)').run(user.id, item.id, 1));
  assert.throws(() => thanks.send(user.id, null, { emotes: 'emotes.cat' }), /already owns/);
  assert.equal(thanks.send(user.id, null).offers.length, 2);
});

test('thanks: a guest’s pending thank-you follows them into their signed-in account', () => {
  const { accounts, thanks } = setup();
  const dev = accounts.createUser({ name: 'Ryan' });
  const guest = accounts.createUser({ name: 'Guest' });
  const main = accounts.createUser({ name: 'Ana' });
  const sent = thanks.send(guest.id, dev.id);
  accounts.mergeAccounts(guest.id, main.id);
  assert.equal(thanks.pending(main.id).id, sent.id);
  assert.equal(thanks.take(sent.id, main.id, 0).gift.type, 'coins');
});
