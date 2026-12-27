const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('./db');
const { Accounts } = require('./accounts');
const { Thanks, pickableEmotes } = require('./thanks');
const { catalog } = require('./catalog');

function setup() {
  const db = openDb(':memory:');
  const accounts = new Accounts(db);
  return { db, accounts, thanks: new Thanks(db, accounts) };
}

test('thanks: offers coins, the same value in chests and an emote pick, claimed once', () => {
  const { db, accounts, thanks } = setup();
  const dev = accounts.createUser({ name: 'Ryan' });
  const user = accounts.createUser({ name: 'Ana' });
  const own = (id) => db.prepare('INSERT INTO inventory (user_id, item_id, acquired_at) VALUES (?, ?, ?)').run(user.id, id, 1);
  const [first, second] = pickableEmotes();
  own(first.id);

  const sent = thanks.send(user.id, dev.id, { coins: 1350, box: 'box.gold' });
  assert.deepEqual(sent.offers, [{ type: 'coins', amount: 1350 }, { type: 'box', box: 'box.gold', count: 3 }, { type: 'emotes', max: 'epic' }]);
  assert.equal(thanks.send(accounts.createUser({ name: 'Rui' }).id, dev.id, { coins: 900, box: 'box.basic' }).offers[1].count, 6);
  assert.equal(thanks.pending(user.id).id, sent.id);
  assert.throws(() => thanks.send(user.id, dev.id), /already has a thank-you/);

  assert.throws(() => thanks.take(sent.id, dev.id, 0), /not found/);
  assert.throws(() => thanks.take(sent.id, user.id, 5), /Pick one/);
  assert.throws(() => thanks.take(sent.id, user.id, 2), /Pick an emote pack/);
  assert.throws(() => thanks.take(sent.id, user.id, 2, first.id), /Pick an emote pack/);
  const legendary = catalog.items.find((item) => item.slot === 'emotes' && item.rarity === 'legendary');
  assert.throws(() => thanks.take(sent.id, user.id, 2, legendary.id), /Pick an emote pack/);
  assert.deepEqual(thanks.take(sent.id, user.id, 2, second.id).gift, { type: 'item', item: second.id });
  assert.throws(() => thanks.take(sent.id, user.id, 0), /Already claimed/);
  assert.equal(thanks.pending(user.id), null);
});

test('thanks: status reports history and pending gifts per player', () => {
  const { accounts, thanks } = setup();
  const dev = accounts.createUser({ name: 'Ryan' });
  const user = accounts.createUser({ name: 'Guest123' });
  const other = accounts.createUser({ name: 'Ana' });

  const first = thanks.send(user.id, dev.id);
  thanks.take(first.id, user.id, 0);
  assert.throws(() => thanks.send(user.id, dev.id), /already got a thank-you/);
  thanks.send(user.id, dev.id, { allowRepeat: true });

  const statuses = thanks.statusFor([user.id, other.id, user.id]);
  assert.equal(statuses[user.id].count, 2);
  assert.equal(statuses[user.id].pending, true);
  assert.ok(statuses[user.id].lastClaimedAt);
  assert.deepEqual(statuses[other.id], { count: 0, lastAt: null, pending: false, lastClaimedAt: null });
});

test('thanks: validates the dev picks and drops the emote offer when they own every pack up to epic', () => {
  const { db, accounts, thanks } = setup();
  const user = accounts.createUser({ name: 'Rui' });
  assert.throws(() => thanks.send(user.id, null, { coins: 0 }), /up to 100,000/);
  assert.throws(() => thanks.send(user.id, null, { box: 'box.fake' }), /Unknown chest/);
  assert.throws(() => thanks.send(user.id, null, { coins: 100, box: 'box.gold' }), /divide evenly/);
  assert.throws(() => thanks.send('nobody', null), /not found/);
  pickableEmotes().forEach((item) => db.prepare('INSERT INTO inventory (user_id, item_id, acquired_at) VALUES (?, ?, ?)').run(user.id, item.id, 1));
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

test('thanks: a custom letter survives claiming with the chosen gift attached', () => {
  const { accounts, thanks } = setup();
  const dev = accounts.createUser({ name: 'Ryan' });
  const user = accounts.createUser({ name: 'Ana' });
  const message = 'You are the first Supporter ever.\n\nEvery paid pack is yours forever.';

  const sent = thanks.send(user.id, dev.id, { message });
  assert.equal(sent.message, message);
  assert.equal(thanks.letter(user.id).id, sent.id);

  thanks.take(sent.id, user.id, 0);
  const letter = thanks.letter(user.id);
  assert.equal(letter.message, message);
  assert.ok(letter.claimedAt);
  assert.deepEqual(letter.gift, { type: 'coins', amount: 1350 });
  assert.equal(thanks.pending(user.id), null);
});

test('thanks: every custom letter stays listed after a repeat', () => {
  const { accounts, thanks } = setup();
  const dev = accounts.createUser({ name: 'Ryan' });
  const user = accounts.createUser({ name: 'Ana' });
  const first = thanks.send(user.id, dev.id, { message: 'First letter' });
  thanks.take(first.id, user.id, 0);
  const second = thanks.send(user.id, dev.id, { allowRepeat: true, message: 'Second letter' });

  assert.deepEqual(thanks.letters(user.id).map((letter) => letter.id), [second.id, first.id]);
  assert.equal(thanks.letter(user.id).id, second.id);
});
