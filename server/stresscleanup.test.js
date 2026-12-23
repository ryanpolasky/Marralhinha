const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { openDb } = require('./db');
const { Accounts } = require('./accounts');
const { Economy } = require('./economy');
const { createApi } = require('./api');

const setup = () => {
  const db = openDb(':memory:');
  const accounts = new Accounts(db);
  return { db, accounts, economy: new Economy(db, accounts) };
};

test('throwaway guest cleanup deletes only untouched requested accounts and their artifacts', () => {
  const { db, accounts } = setup();
  const guest = accounts.createUser({ name: 'Stress0_0' });
  const played = accounts.createUser({ name: 'Stress0_1' });
  const token = accounts.createSession(guest.id);
  db.prepare('UPDATE users SET games = 1 WHERE id = ?').run(played.id);

  assert.deepEqual(accounts.deleteThrowawayGuests([guest.id, played.id, 'missing']), { deleted: 1, skipped: 2 });
  assert.equal(accounts.getUser(guest.id), null);
  assert.equal(accounts.userForToken(token), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ledger WHERE user_id = ?').get(guest.id).n, 0);
  assert.ok(accounts.getUser(played.id));
});

test('stress cleanup endpoint requires the stress key', async (t) => {
  const previousKey = process.env.STRESS_TEST_KEY;
  process.env.STRESS_TEST_KEY = 'test-stress-key';
  t.after(() => {
    if (previousKey == null) delete process.env.STRESS_TEST_KEY;
    else process.env.STRESS_TEST_KEY = previousKey;
  });

  const { accounts, economy } = setup();
  const guest = accounts.createUser({ name: 'Stress1_0' });
  const app = express();
  app.use('/api', createApi({
    accounts,
    economy,
    rooms: null,
    reports: null,
    thanks: null,
    matches: null,
    analytics: null,
    onProfileChange: () => {},
    syncPurchases: async () => {},
    isAllowedOrigin: () => false,
  }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (key) => fetch(`${origin}/api/stress/cleanup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-stress-key': key },
    body: JSON.stringify({ ids: [guest.id] }),
  });

  assert.equal((await post('wrong')).status, 403);
  assert.ok(accounts.getUser(guest.id));
  const response = await post('test-stress-key');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: 1, skipped: 0 });
  assert.equal(accounts.getUser(guest.id), null);
});
