const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomBytes } = require('crypto');
const { openDb, migrate, backupDb } = require('./db');
const { Accounts } = require('./accounts');
const { Economy, featuredFor, utcDay, botCosmetics } = require('./economy');
const { catalog, DROPPABLE, BOXES } = require('./catalog');
const { Matches } = require('./matches');
const { Room, RoomManager } = require('./rooms');
const rules = require('../src/shared/rules');
const discord = require('./discord');

const setup = () => {
  const db = openDb(':memory:');
  const accounts = new Accounts(db);
  return { db, accounts, economy: new Economy(db, accounts), matches: new Matches(db, accounts) };
};

test('tags are stored, normalized and drive the admin flag', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Ryan' });
  assert.deepEqual(accounts.profile(id).tags, []);
  assert.equal(accounts.profile(id).admin, false);

  accounts.setTags(id, ['beta', 'nope', 'beta']);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['beta']);
  assert.equal(accounts.isAdmin(accounts.getUser(id)), false);

  accounts.addTag(id, 'dev');
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['dev', 'beta'], 'tags keep catalog order');
  assert.equal(accounts.isAdmin(accounts.getUser(id)), true);
  assert.deepEqual(accounts.publicInfo(accounts.getUser(id)).tags, ['dev', 'beta']);
});

test('Supporter is ordered above Luckiest and cannot be granted as a stored tag', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Supporter' });
  assert.deepEqual(Object.keys(catalog.tags), ['dev', 'beta', 'supporter', 'lucky', 'unlucky', 'halloween', 'christmas', 'painter', 'linked']);
  assert.equal(catalog.items.filter((item) => item.tag === 'supporter').length, 6);
  accounts.setTags(id, ['supporter', 'lucky', 'beta']);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['beta']);
  assert.equal(accounts.owns(id, 'marble.supporter'), false);
  assert.throws(() => accounts.equip(id, 'marble', 'marble.supporter'), /Supporter only/);
  assert.throws(() => accounts.grantItem(id, 'marble.supporter'), /Supporter tag/);
  assert.ok(DROPPABLE.every((item) => item.tag !== 'supporter'));
});

test('Discord-linked accounts unlock the Ping die through the Linked tag', () => {
  const { accounts } = setup();
  const guest = accounts.createUser({ name: 'Guesty' });
  assert.equal(accounts.owns(guest.id, 'dice.ping'), false);
  assert.throws(() => accounts.equip(guest.id, 'dice', 'dice.ping'), /Linked only/);
  const linked = accounts.loginDiscord({ id: '555', username: 'linked' }, guest.id);
  assert.equal(linked.id, guest.id);
  assert.deepEqual(accounts.tags(linked), ['linked']);
  assert.deepEqual(accounts.badges(linked), [], 'linked is only an eligibility tag');
  assert.throws(() => accounts.setTagLoadout(linked.id, 'linked', []), /don't have that tag/);
  assert.equal(accounts.owns(linked.id, 'dice.ping'), true);
  accounts.equip(linked.id, 'dice', 'dice.ping');
  assert.equal(accounts.equipped(accounts.getUser(linked.id)).dice, 'dice.ping');
});

test('a tag loadout puts the main tag then shorthands first, and only accepts held tags', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Many' });
  accounts.setTags(id, ['beta']);
  accounts.setPack(id, 'supporter', true);
  accounts.setPack(id, 'halloween', true);
  const tags = () => accounts.tags(accounts.getUser(id));
  assert.deepEqual(tags(), ['beta', 'supporter', 'halloween']);
  accounts.setTagLoadout(id, 'halloween', ['supporter']);
  assert.deepEqual(tags(), ['halloween', 'supporter', 'beta']);
  accounts.setTagLoadout(id, null, ['halloween', 'beta']);
  assert.deepEqual(tags(), ['supporter', 'halloween', 'beta'], 'unset main falls back to the best non-shorthand');
  assert.throws(() => accounts.setTagLoadout(id, 'dev', []), /don't have/);
  assert.throws(() => accounts.setTagLoadout(id, null, ['beta', 'supporter', 'halloween']), /up to 2/);
  accounts.setTagLoadout(id, null, []);
  assert.deepEqual(tags(), ['beta', 'supporter', 'halloween']);
  assert.deepEqual(accounts.profile(id).tagLoadout, { main: null, shorthands: [] });
});

test('devs can put any tag in their loadout', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Ryan' });
  accounts.setTags(id, ['dev']);
  accounts.setTagLoadout(id, 'halloween', ['supporter']);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['halloween', 'supporter', 'dev']);
  accounts.setTagLoadout(id, null, []);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['dev']);
});

test('admin-granted packs unlock the tag and cosmetics without an entitlement', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Gifted' });
  accounts.setPack(id, 'supporter', true);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['supporter']);
  assert.equal(accounts.owns(id, 'marble.supporter'), true);
  assert.equal(accounts.owns(id, 'marble.halloween'), false);
  assert.equal(accounts.adminView(accounts.getUser(id)).packs.supporter, true);
  accounts.setTags(id, ['beta']);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['beta', 'supporter'], 'tag edits keep the pack');
  accounts.setPack(id, 'supporter', false);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['beta']);
  accounts.setPack(id, 'painter', true);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['beta', 'painter']);
  assert.equal(accounts.adminView(accounts.getUser(id)).packs.painter, true);
  accounts.setPack(id, 'painter', false);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['beta']);
  assert.throws(() => accounts.setPack(id, 'nope', true), /Unknown pack/);
});

test('the all-packs grant covers every current pack and preserves individual grants', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'First' });

  accounts.setPack(id, 'supporter', true);
  accounts.setPack(id, '*', true);
  const user = accounts.getUser(id);
  for (const pack of Object.keys(discord.PACKS)) assert.equal(accounts.grantedPacks(user).includes(pack), true, pack);
  assert.equal(accounts.adminView(user).allPacks, true);
  assert.equal(accounts.owns(id, 'marble.halloween'), true);
  assert.equal(accounts.owns(id, 'marble.christmas'), true);
  assert.equal(accounts.ownsPainter(user), true);

  accounts.setPack(id, '*', false);
  assert.deepEqual(accounts.tags(accounts.getUser(id)), ['supporter']);
  assert.equal(accounts.adminView(accounts.getUser(id)).allPacks, false);
});

test('merging accounts preserves the lifetime all-packs grant', () => {
  const { accounts } = setup();
  const guest = accounts.createUser({ name: 'First' });
  const main = accounts.createUser({ name: 'Main' });
  accounts.setPack(guest.id, '*', true);

  accounts.mergeAccounts(guest.id, main.id);
  const merged = accounts.getUser(main.id);
  assert.equal(accounts.hasAllPacks(merged), true);
  assert.equal(accounts.rawGrantedPacks(merged).includes('*'), true);
});

test('Discord entitlement verification grants and revokes the entire Supporter set', async () => {
  const env = ['DISCORD_CLIENT_ID', 'DISCORD_BOT_TOKEN', 'DISCORD_SUPPORTER_SKU_ID'];
  const previous = env.map((key) => process.env[key]);
  const originalFetch = global.fetch;
  const appId = '123456789012345678';
  const skuId = '234567890123456789';
  const discordId = '345678901234567890';
  try {
    Object.assign(process.env, { DISCORD_CLIENT_ID: appId, DISCORD_BOT_TOKEN: 'test-bot-token', DISCORD_SUPPORTER_SKU_ID: skuId });
    const entitlement = { id: 'ent-1', application_id: appId, sku_id: skuId, user_id: discordId, deleted: false, consumed: false, ends_at: null };
    global.fetch = async (url, options) => {
      assert.equal(url.searchParams.get('user_id'), discordId);
      assert.equal(url.searchParams.get('sku_ids'), skuId);
      assert.equal(options.headers.Authorization, 'Bot test-bot-token');
      return { ok: true, json: async () => [
        { ...entitlement, id: 'wrong-user', user_id: 'not-the-buyer' },
        { ...entitlement, id: 'refunded', deleted: true },
        { ...entitlement, id: 'other-sku', sku_id: '456789012345678901' },
        { ...entitlement, id: 'future', starts_at: '2099-01-01T00:00:00Z' },
        { ...entitlement, id: 'expired', ends_at: '2020-01-01T00:00:00Z' },
        entitlement,
      ] };
    };
    const { accounts } = setup();
    const { id } = accounts.createUser({ name: 'S' });
    accounts.q.linkDiscord.run(discordId, null, id);
    assert.equal(await discord.supporterEntitlement(discordId), 'ent-1');
    assert.equal(accounts.setSupporter(id, 'ent-1'), true);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), ['supporter', 'linked']);
    for (const item of catalog.items.filter((item) => item.tag === 'supporter')) assert.equal(accounts.owns(id, item.id), true);
    accounts.equip(id, 'marble', 'marble.supporter');
    global.fetch = async () => ({ ok: true, json: async () => [{ ...entitlement, deleted: true }] });
    assert.equal(await discord.supporterEntitlement(discordId), null);
    accounts.setSupporter(id, null);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), ['linked']);
    assert.equal(accounts.equipped(accounts.getUser(id)).marble, 'marble.classic');
    accounts.setSupporter(id, 'ent-1');
    delete process.env.DISCORD_BOT_TOKEN;
    assert.equal(accounts.owns(id, 'marble.supporter'), false, 'unconfigured verification fails closed');
  } finally {
    env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
    global.fetch = originalFetch;
  }
});

test('Halloween Pack is verified through its own SKU, keeps Supporter separate, and is only sold in October', async () => {
  const env = ['DISCORD_CLIENT_ID', 'DISCORD_BOT_TOKEN', 'DISCORD_SUPPORTER_SKU_ID', 'DISCORD_HALLOWEEN_SKU_ID'];
  const previous = env.map((key) => process.env[key]);
  const originalFetch = global.fetch;
  const appId = '123456789012345678';
  const supporterSku = '234567890123456789';
  const halloweenSku = '567890123456789012';
  const discordId = '345678901234567890';
  try {
    Object.assign(process.env, { DISCORD_CLIENT_ID: appId, DISCORD_BOT_TOKEN: 'test-bot-token', DISCORD_SUPPORTER_SKU_ID: supporterSku, DISCORD_HALLOWEEN_SKU_ID: halloweenSku });
    const entitlement = (sku, id) => ({ id, application_id: appId, sku_id: sku, user_id: discordId, deleted: false, consumed: false, ends_at: null });
    global.fetch = async (url) => ({ ok: true, json: async () => [entitlement(url.searchParams.get('sku_ids'), `ent-${url.searchParams.get('sku_ids')}`)] });
    assert.equal(await discord.halloweenEntitlement(discordId), `ent-${halloweenSku}`);
    global.fetch = async () => ({ ok: true, json: async () => [entitlement(supporterSku, 'only-supporter')] });
    assert.equal(await discord.halloweenEntitlement(discordId), null, 'a Supporter entitlement never unlocks Halloween');
    assert.equal(await discord.supporterEntitlement(discordId), 'only-supporter');

    const { accounts } = setup();
    const { id } = accounts.createUser({ name: 'H' });
    const halloweenItems = catalog.items.filter((item) => item.tag === 'halloween');
    assert.deepEqual(halloweenItems.map((item) => item.slot).sort(), ['board', 'dice', 'fx', 'marble', 'nameplate', 'trail']);
    accounts.setTags(id, ['halloween']);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), [], 'halloween cannot be a stored tag');
    assert.throws(() => accounts.grantItem(id, 'marble.halloween'), /Haunted tag/);
    assert.throws(() => accounts.equip(id, 'marble', 'marble.halloween'), /Haunted only/);
    assert.equal(accounts.setHalloween(id, 'ent-h'), true);
    assert.equal(accounts.setHalloween(id, 'ent-h'), false);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), ['halloween']);
    halloweenItems.forEach((item) => assert.equal(accounts.owns(id, item.id), true));
    assert.equal(accounts.owns(id, 'marble.supporter'), false);
    accounts.equip(id, 'nameplate', 'plate.halloween');
    assert.equal(accounts.q.purchaserAccounts.all().length, 0, 'unlinked accounts are never re-verified');
    accounts.q.linkDiscord.run(discordId, null, id);
    assert.equal(accounts.q.purchaserAccounts.all().length, 1);
    accounts.setHalloween(id, null);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), ['linked']);
    assert.equal(accounts.equipped(accounts.getUser(id)).nameplate, 'plate.basic');
    accounts.setHalloween(id, 'ent-h');
    delete process.env.DISCORD_HALLOWEEN_SKU_ID;
    assert.equal(accounts.owns(id, 'dice.halloween'), false, 'unconfigured verification fails closed');

    assert.equal(discord.packOpen('halloween', Date.parse('2026-10-01T05:00:00Z')), true);
    assert.equal(discord.packOpen('halloween', Date.parse('2026-11-01T04:59:59Z')), true);
    assert.equal(discord.packOpen('halloween', Date.parse('2026-10-01T04:59:59Z')), false);
    assert.equal(discord.packOpen('halloween', Date.parse('2026-11-01T05:00:00Z')), false);
    assert.equal(discord.packOpen('halloween', Date.parse('2031-10-15T12:00:00Z')), true, 'seasons repeat every year');
    assert.equal(discord.packOpen('supporter', Date.parse('2026-11-01T00:00:00Z')), true, 'packs without a season never close');
    const { inSeason } = require('../src/shared/seasons');
    const winter = { from: '12-01', to: '01-06' };
    assert.equal(inSeason(winter, Date.parse('2026-12-25T00:00:00Z')), true);
    assert.equal(inSeason(winter, Date.parse('2027-01-07T05:59:59Z')), true, 'seasons can wrap past New Year');
    assert.equal(inSeason(winter, Date.parse('2027-01-07T06:00:00Z')), false);
    assert.equal(inSeason({ from: '12-01', to: '12-31' }, Date.parse('2026-12-01T05:59:59Z')), false, 'seasons follow Central time');
    assert.equal(inSeason({ from: '12-01', to: '12-31' }, Date.parse('2026-12-01T06:00:00Z')), true);
    const { nextSeasonMidnight } = require('../src/shared/seasons');
    for (const [now, next] of [
      ['2026-11-30T23:30:00Z', '2026-12-01T06:00:00Z'],
      ['2026-03-08T07:00:00Z', '2026-03-09T05:00:00Z'],
      ['2026-11-01T06:00:00Z', '2026-11-02T06:00:00Z'],
      ['2026-03-07T12:00:00Z', '2026-03-08T06:00:00Z'],
    ]) assert.equal(new Date(nextSeasonMidnight(Date.parse(now))).toISOString(), new Date(next).toISOString(), `next Central midnight after ${now}`);
  } finally {
    env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
    global.fetch = originalFetch;
  }
});

test('Christmas Pack is sold only in December Central time and Jolly access is tied to its own durable SKU', async () => {
  const settings = {
    DISCORD_CLIENT_ID: '123456789012345678',
    DISCORD_BOT_TOKEN: 'test-bot-token',
    DISCORD_CHRISTMAS_SKU_ID: '234567890123456789',
    DISCORD_HALLOWEEN_SKU_ID: '567890123456789012',
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  const discordId = '345678901234567890';
  try {
    Object.assign(process.env, settings);
    const entitlement = (sku) => ({ id: `ent-${sku}`, application_id: settings.DISCORD_CLIENT_ID, sku_id: sku, user_id: discordId });
    global.fetch = async (url) => {
      assert.equal(url.searchParams.get('sku_ids'), settings.DISCORD_CHRISTMAS_SKU_ID);
      return { ok: true, json: async () => [entitlement(settings.DISCORD_HALLOWEEN_SKU_ID)] };
    };
    assert.equal(await discord.packEntitlement('christmas', discordId), null);
    global.fetch = async () => ({ ok: true, json: async () => [entitlement(settings.DISCORD_CHRISTMAS_SKU_ID)] });
    const verified = await discord.packEntitlement('christmas', discordId);
    assert.equal(verified, `ent-${settings.DISCORD_CHRISTMAS_SKU_ID}`);
    for (const [date, open] of [
      ['2026-12-01T05:59:59.999Z', false], ['2026-12-01T06:00:00.000Z', true],
      ['2027-01-01T05:59:59.999Z', true], ['2027-01-01T06:00:00.000Z', false],
      ['2027-12-01T06:00:00.000Z', true],
    ]) assert.equal(discord.packOpen('christmas', Date.parse(date)), open, date);

    const { accounts } = setup();
    const { id } = accounts.createUser({ name: 'Cozy guest' });
    const items = catalog.items.filter((item) => item.tag === 'christmas');
    assert.deepEqual(items.map(({ slot }) => slot).sort(), ['board', 'dice', 'fx', 'marble', 'nameplate', 'trail']);
    assert.ok(DROPPABLE.every((item) => item.tag !== 'christmas'));
    accounts.setTags(id, ['christmas']);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), []);
    assert.equal(accounts.owns(id, 'marble.christmas'), false);
    assert.equal(accounts.setPackEntitlement(id, 'christmas', verified), true);
    assert.deepEqual(accounts.tags(accounts.getUser(id)), ['christmas'], 'ownership is independent of the sale window');
    for (const { id: itemId } of items) assert.equal(accounts.owns(id, itemId), true);
    assert.equal(accounts.owns(id, 'marble.halloween'), false);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    global.fetch = originalFetch;
  }
});

test('tag-exclusive cosmetics are owned through the tag, never dropped or sold', () => {
  const { accounts, economy } = setup();
  const { id } = accounts.createUser({ name: 'A' });
  const devItems = catalog.items.filter((i) => i.tag === 'dev');
  assert.equal(devItems.length, 6, 'a full dev set: marble, board, dice, nameplate, kill effect, trail');
  assert.equal(catalog.items.filter((i) => i.tag === 'beta').length, 6);

  assert.equal(accounts.owns(id, 'marble.dev'), false);
  assert.throws(() => accounts.equip(id, 'marble', 'marble.dev'), /Dev only/);

  accounts.setTags(id, ['beta']);
  assert.equal(accounts.owns(id, 'marble.beta'), true);
  assert.equal(accounts.owns(id, 'marble.dev'), false);
  assert.equal(accounts.owns(id, 'marble.holo'), false);

  accounts.setTags(id, ['dev']);
  assert.equal(accounts.owns(id, 'marble.dev'), true);
  assert.ok(catalog.items.every((i) => accounts.owns(id, i.id)), 'dev unlocks every cosmetic');
  accounts.equip(id, 'dice', 'dice.lucky');
  accounts.equip(id, 'marble', 'marble.dev');
  assert.equal(accounts.equipped(accounts.getUser(id)).marble, 'marble.dev');

  accounts.setTags(id, []);
  assert.equal(accounts.equipped(accounts.getUser(id)).marble, 'marble.classic', 'losing the tag unequips its cosmetics');

  assert.ok(DROPPABLE.every((i) => !i.tag));
  assert.ok(featuredFor(utcDay()).every((f) => !catalog.items.find((i) => i.id === f.id).tag));
  economy.credit(id, 100000, 'test');
  for (let i = 0; i < 80; i++) {
    const drop = economy.openBox(id, 'box.basic').item;
    assert.ok(!catalog.items.find((it) => it.id === drop).tag, `${drop} should never drop`);
  }
  assert.throws(() => accounts.grantItem(id, 'dice.dev'), /comes with the Dev tag/);
  assert.ok(BOXES.size === 2);
  for (let seed = 0; seed < 200; seed++) {
    const worn = Object.values(botCosmetics(seed)).map((itemId) => catalog.items.find((i) => i.id === itemId));
    assert.ok(worn.every((i) => !i.tag && ['common', 'rare'].includes(i.rarity)), 'bots wear common or rare gear, never exclusives');
  }
});

test('bot marble exclusions leave other slots alone and fall back when exhausted', () => {
  const seed = 7;
  const baseline = botCosmetics(seed);
  const pool = DROPPABLE.filter((item) => item.slot === 'marble' && ['common', 'rare'].includes(item.rarity)).map((item) => item.id);
  const allowed = pool.find((id) => id !== baseline.marble);
  assert.deepEqual(botCosmetics(seed, { excludeMarbles: [] }), baseline);
  assert.deepEqual(botCosmetics(seed, { excludeMarbles: pool.filter((id) => id !== allowed) }), { ...baseline, marble: allowed });
  assert.deepEqual(botCosmetics(seed, { excludeMarbles: pool }), baseline);
});

function recordLuckyGame(matches, user, rolls, sixes, now, played = {}, state = {}) {
  const opponent = matches.raceOpponent ||= matches.accounts.createUser({ name: 'Opponent' });
  matches.record({ code: 'LUCK', seats: [{ name: user.name, userId: user.id, connected: true, ...state }, { name: opponent.name, userId: opponent.id, connected: true }], game: {
    phase: 'over', mode: 'solo', winners: [0], active: [0, 1], marbles: [[], []],
    stats: [{ rolls, sixes, captures: 0 }, { rolls: 1, sixes: 0 }], played: [played, {}],
  } }, now);
}

const recordUnluckyGame = recordLuckyGame;

test('luck races stay vacant until two people finish games', () => {
  const { accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const b = accounts.createUser({ name: 'B' });
  const start = Date.parse('2026-04-01T12:00:00Z');
  matches.record({ code: 'SOLO', seats: [{ name: a.name, userId: a.id, connected: true }, { name: 'Bot', isBot: true }], game: {
    phase: 'over', mode: 'solo', winners: [0], active: [0, 1], marbles: [[], []],
    stats: [{ rolls: 30, sixes: 6 }, { rolls: 0, sixes: 0 }],
  } }, start);
  assert.equal(accounts.refreshLucky(start), null, 'the first finisher does not instantly take Luckiest');
  assert.equal(accounts.refreshUnlucky(start), null, 'or Unluckiest');
  assert.equal(accounts.luckyStatus(accounts.getUser(a.id), start).best.rate, 0.2, 'their own best still shows');
  recordLuckyGame(matches, b, 30, 0, start + 1);
  assert.equal(accounts.refreshLucky(start + 1).holder, a.id);
  assert.equal(accounts.refreshUnlucky(start + 1).holder, b.id);
});

test('players who finish away, idle or disconnected are outside both luck races', () => {
  for (const state of [{ away: true }, { idle: true }, { connected: false }]) {
    const { accounts, matches } = setup();
    const a = accounts.createUser({ name: 'A' });
    const start = Date.parse('2026-04-01T12:00:00Z');
    recordLuckyGame(matches, a, 30, 0, start, {}, state);
    assert.equal(accounts.refreshUnlucky(start), null, `${JSON.stringify(state)} does not take Unluckiest`);
    recordLuckyGame(matches, a, 30, 0, start + 1);
    assert.equal(accounts.refreshUnlucky(start + 1).holder, a.id, 'the same rate counts once they finish present');
  }
});

test('Luckiest follows the month\'s best single-game six rate, with a minimum of own rolls', () => {
  const { db, accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const b = accounts.createUser({ name: 'B' });
  const start = Date.parse('2026-04-01T12:00:00Z');
  assert.equal(accounts.refreshLucky(start), null);
  recordLuckyGame(matches, b, 29, 20, start + 1);
  recordLuckyGame(matches, a, 30, 6, start + 2);
  recordLuckyGame(matches, a, 120, 18, start + 3);
  assert.equal(accounts.refreshLucky(start + 3).holder, a.id, 'tiny games never qualify');
  assert.deepEqual(accounts.tags(accounts.getUser(a.id)), ['lucky']);
  assert.equal(accounts.luckyStatus(accounts.getUser(a.id), start + 3).best.rate, 0.2, 'best single game, not an aggregate');
  assert.equal(accounts.owns(a.id, 'dice.lucky'), false, 'holding the title does not grant the die');
  recordLuckyGame(matches, b, 60, 12, start + 4);
  assert.equal(accounts.refreshLucky(start + 4), null, 'ties go to whoever set the rate first');
  recordLuckyGame(matches, b, 40, 9, start + 5);
  const change = accounts.refreshLucky(start + 5);
  assert.equal(change.holder, b.id);
  assert.equal(change.previous, a.id);
  assert.equal(accounts.luckyStatus(accounts.getUser(a.id), start + 5).leader.name, 'B');
  assert.equal(accounts.monthLeader(start + 5).id, b.id, 'leaderboard shows who is poised to win the month');
  recordLuckyGame(matches, a, 45, 30, start + 6, { coveredRolls: 20, coveredSixes: 20 });
  assert.equal(accounts.refreshLucky(start + 6), null, 'bot-covered rolls do not count toward the minimum');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM luckiest_reigns').get().n, 2);
});

test('a new month resets the race and crowns last month\'s champion with a reward pick', () => {
  const { accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const april = Date.parse('2026-04-10T12:00:00Z');
  const may = Date.parse('2026-05-01T00:00:00Z');
  accounts.refreshLucky(april);
  recordLuckyGame(matches, a, 50, 20, april);
  assert.equal(accounts.refreshLucky(april).holder, a.id);
  assert.deepEqual(accounts.profile(a.id).lucky.pending, []);
  const change = accounts.refreshLucky(may);
  assert.equal(change.holder, null, 'nobody leads a fresh month');
  assert.deepEqual(change.champions, [{ id: a.id, month: '2026-04', monthName: 'April 2026', rolls: 50, sixes: 20 }]);
  assert.equal(accounts.refreshLucky(may + 60000), null, 'a month is settled once');
  assert.equal(accounts.profile(a.id).lucky.monthsWon, 1);
  assert.deepEqual(accounts.profile(a.id).lucky.pending.map((p) => p.month), ['2026-04']);
  assert.equal(accounts.publicCard(accounts.getUser(a.id)).lucky.pending, undefined);
});

test('month-end Luckiest shoutout pings the champion only when they are in the Discord server', async () => {
  const env = ['DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'DISCORD_LUCKIEST_WEBHOOK_URL', 'CLIENT_URL'];
  const previous = env.map((key) => process.env[key]);
  const originalFetch = global.fetch;
  const guildId = '123456789012345678';
  const member = '345678901234567890';
  const posts = [];
  try {
    env.forEach((key) => delete process.env[key]);
    global.fetch = async () => assert.fail('nothing should be fetched without a webhook');
    assert.equal(await discord.announceLuckiest({ name: 'A', discordId: member, monthName: 'April 2026', rolls: 50, sixes: 20 }), false, 'no webhook configured, nothing sent');
    Object.assign(process.env, { DISCORD_BOT_TOKEN: 'test-bot-token', DISCORD_GUILD_ID: guildId, DISCORD_LUCKIEST_WEBHOOK_URL: 'https://discord.test/hook', CLIENT_URL: 'https://marralhinha.app' });
    global.fetch = async (url, options = {}) => {
      if (String(url).includes('/guilds/')) {
        assert.equal(String(url), `https://discord.com/api/v10/guilds/${guildId}/members/${url.endsWith(member) ? member : '456789012345678901'}`);
        assert.equal(options.headers.Authorization, 'Bot test-bot-token');
        return { ok: url.endsWith(member), status: url.endsWith(member) ? 200 : 404 };
      }
      assert.equal(String(url), 'https://discord.test/hook?with_components=true');
      const body = JSON.parse(options.body);
      body.text = body.components[0].components.map((c) => c.content || c.accessory?.url || '').join('\n');
      posts.push(body);
      return { ok: true, status: 204 };
    };
    await discord.announceLuckiest({ name: 'A_*', discordId: member, monthName: 'April 2026', rolls: 50, sixes: 20 });
    await discord.announceLuckiest({ name: 'B', discordId: '456789012345678901', monthName: 'April 2026', rolls: 40, sixes: 12 });
    await discord.announceLuckiest({ name: 'Guest @everyone', discordId: null, monthName: 'April 2026', rolls: 40, sixes: 12 });
    assert.match(posts[0].text, /^# The Luckiest player of April 2026 is A\\_\\\* \(<@345678901234567890>\)!$/m);
    assert.match(posts[0].text, /\*\*20 sixes\*\* in \*\*50 rolls\*\* for a \*\*40\.0%\*\* six rate/);
    assert.match(posts[0].text, /^https:\/\/marralhinha\.app$/m, 'claim button links to the game');
    assert.equal(posts[0].flags, 1 << 15);
    assert.deepEqual(posts[0].allowed_mentions, { parse: [], users: [member] });
    assert.doesNotMatch(posts[1].text, /<@/);
    assert.deepEqual(posts[1].allowed_mentions, { parse: [] });
    assert.deepEqual(posts[2].allowed_mentions, { parse: [] }, '@everyone in a name never pings');
  } finally {
    env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
    global.fetch = originalFetch;
  }
});

test('month-end Unluckiest shoutout pings the champion only when they are in the Discord server', async () => {
  const env = ['DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'DISCORD_LUCKIEST_WEBHOOK_URL', 'CLIENT_URL'];
  const previous = env.map((key) => process.env[key]);
  const originalFetch = global.fetch;
  const guildId = '123456789012345678';
  const member = '345678901234567890';
  const posts = [];
  try {
    env.forEach((key) => delete process.env[key]);
    global.fetch = async () => assert.fail('nothing should be fetched without a webhook');
    assert.equal(await discord.announceUnluckiest({ name: 'A', discordId: member, monthName: 'April 2026', rolls: 50, sixes: 2 }), false, 'no webhook configured, nothing sent');
    Object.assign(process.env, { DISCORD_BOT_TOKEN: 'test-bot-token', DISCORD_GUILD_ID: guildId, DISCORD_LUCKIEST_WEBHOOK_URL: 'https://discord.test/hook', CLIENT_URL: 'https://marralhinha.app' });
    global.fetch = async (url, options = {}) => {
      if (String(url).includes('/guilds/')) {
        assert.equal(String(url), `https://discord.com/api/v10/guilds/${guildId}/members/${url.endsWith(member) ? member : '456789012345678901'}`);
        assert.equal(options.headers.Authorization, 'Bot test-bot-token');
        return { ok: url.endsWith(member), status: url.endsWith(member) ? 200 : 404 };
      }
      assert.equal(String(url), 'https://discord.test/hook?with_components=true');
      const body = JSON.parse(options.body);
      body.text = body.components[0].components.map((c) => c.content || c.accessory?.url || '').join('\n');
      posts.push(body);
      return { ok: true, status: 204 };
    };
    await discord.announceUnluckiest({ name: 'A_*', discordId: member, monthName: 'April 2026', rolls: 50, sixes: 2 });
    await discord.announceUnluckiest({ name: 'B', discordId: '456789012345678901', monthName: 'April 2026', rolls: 40, sixes: 0 });
    await discord.announceUnluckiest({ name: 'Guest @everyone', discordId: null, monthName: 'April 2026', rolls: 40, sixes: 1 });
    assert.equal(posts[0].components[0].components[0].content, '-# MARRALHINHA · MONTHLY UNLUCKIEST');
    assert.match(posts[0].text, /^# The Unluckiest player of April 2026 is A\\_\\\* \(<@345678901234567890>\)\.$/m);
    assert.match(posts[0].text, /\*\*2 sixes\*\* in \*\*50 rolls\*\*, a \*\*4\.0%\*\* six rate in one game\. Brutal\./);
    assert.equal(posts[0].components[0].components[5].components[0].content, '**Condolences.** Your Unluckiest reward is waiting.\n-# Log in on the site or launch the Activity to claim it.');
    assert.equal(posts[0].components[0].accent_color, 0xa9bccf);
    assert.equal(posts[0].components[0].components[5].accessory.label, 'Claim reward');
    assert.deepEqual(posts[0].allowed_mentions, { parse: [], users: [member] });
    assert.doesNotMatch(posts[1].text, /<@/);
    assert.deepEqual(posts[1].allowed_mentions, { parse: [] });
    assert.deepEqual(posts[2].allowed_mentions, { parse: [] }, '@everyone in a name never pings');
    global.fetch = async (url) => String(url).includes('/guilds/')
      ? { ok: true, status: 200 }
      : { ok: false, status: 500 };
    await assert.rejects(
      discord.announceUnluckiest({ name: 'A', discordId: member, monthName: 'April 2026', rolls: 50, sixes: 2 }),
      { message: 'Unluckiest shoutout failed (500)' }
    );
  } finally {
    env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
    global.fetch = originalFetch;
  }
});

test('a lucky pick grants one unowned piece per month won, then coins once the set is complete', () => {
  const { accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const set = catalog.items.filter((i) => i.tag === 'lucky').map((i) => i.id);
  assert.equal(set.length, 6, 'a full Luckiest set: marble, board, dice, nameplate, kill effect, trail');
  accounts.refreshLucky(Date.parse('2025-12-15T00:00:00Z'));
  for (let m = 0; m < 7; m++) {
    const at = Date.UTC(2026, m, 15);
    recordLuckyGame(matches, a, 40, 10, at);
    accounts.refreshLucky(at);
  }
  accounts.refreshLucky(Date.UTC(2026, 7, 1));
  assert.equal(accounts.profile(a.id).lucky.pending.length, 7);
  assert.throws(() => accounts.claimLucky(a.id, '2026-09', 'dice.lucky'), /Nothing to claim/);
  assert.throws(() => accounts.claimLucky(a.id, '2026-01', 'marble.holo'), /Luckiest piece/);
  assert.deepEqual(accounts.claimLucky(a.id, '2026-01', 'dice.lucky'), { item: 'dice.lucky', coins: 0 });
  assert.ok(accounts.owns(a.id, 'dice.lucky'));
  assert.equal(accounts.getUser(a.id).golden_die_unlocked, 1);
  assert.throws(() => accounts.claimLucky(a.id, '2026-01', 'marble.lucky'), /Nothing to claim/, 'one pick per month');
  assert.throws(() => accounts.claimLucky(a.id, '2026-02', 'dice.lucky'), /Luckiest piece/, 'no duplicate pieces');
  set.filter((id) => id !== 'dice.lucky').forEach((id, i) => accounts.claimLucky(a.id, `2026-0${i + 2}`, id));
  assert.ok(set.every((id) => accounts.owns(a.id, id)));
  accounts.equip(a.id, 'marble', 'marble.lucky');
  const coins = accounts.getUser(a.id).coins;
  assert.deepEqual(accounts.claimLucky(a.id, '2026-07', null), { item: null, coins: 2500 });
  assert.equal(accounts.getUser(a.id).coins, coins + 2500);
  assert.deepEqual(accounts.profile(a.id).lucky.pending, []);
  recordLuckyGame(matches, accounts.createUser({ name: 'B' }), 30, 30, Date.UTC(2026, 7, 2));
  accounts.refreshLucky(Date.UTC(2026, 7, 2));
  assert.equal(accounts.equipped(accounts.getUser(a.id)).marble, 'marble.lucky', 'set pieces are permanent after losing the tag');
  assert.throws(() => accounts.grantItem(a.id, 'marble.lucky'), /Luckiest tag/);
});

test('admins can grant Luckiest picks and take cosmetics back, including a legacy Golden Die', () => {
  const { accounts } = setup();
  const a = accounts.createUser({ name: 'A' });
  accounts.db.prepare('UPDATE users SET golden_die_unlocked = 1 WHERE id = ?').run(a.id);
  assert.ok(accounts.owns(a.id, 'dice.lucky'));
  assert.ok(accounts.adminView(accounts.getUser(a.id)).owned.includes('dice.lucky'));
  accounts.revokeItem(a.id, 'dice.lucky');
  assert.ok(!accounts.owns(a.id, 'dice.lucky'));
  assert.throws(() => accounts.revokeItem(a.id, 'dice.lucky'), /doesn't own/);
  assert.throws(() => accounts.grantLuckyPick(a.id, -1), /no Luckiest picks/);
  accounts.grantLuckyPick(a.id, 1);
  accounts.grantLuckyPick(a.id, 1);
  assert.equal(accounts.adminView(accounts.getUser(a.id)).luckyPicks, 2);
  assert.deepEqual(accounts.profile(a.id).lucky.pending.map((p) => p.month), ['pick', 'pick']);
  assert.deepEqual(accounts.claimLucky(a.id, 'pick', 'board.lucky'), { item: 'board.lucky', coins: 0 });
  assert.equal(accounts.profile(a.id).lucky.pending.length, 1);
  accounts.grantLuckyPick(a.id, -1);
  assert.throws(() => accounts.claimLucky(a.id, 'pick', 'trail.lucky'), /Nothing to claim/);
  assert.equal(accounts.luckyStatus(accounts.getUser(a.id)).monthsWon, 0, 'granted picks are not month wins');
});

test('Unluckiest follows the worst qualifying single-game six rate and keeps earlier-game ties', () => {
  const { db, accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const b = accounts.createUser({ name: 'B' });
  const tiny = accounts.createUser({ name: 'Tiny' });
  const start = Date.parse('2026-04-01T12:00:00Z');
  assert.equal(accounts.refreshUnlucky(start), null);
  recordUnluckyGame(matches, tiny, 29, 0, start + 1);
  recordUnluckyGame(matches, a, 30, 6, start + 2);
  recordUnluckyGame(matches, b, 30, 9, start + 3);
  assert.equal(accounts.refreshUnlucky(start + 3).holder, a.id, '29 rolls do not qualify; the lowest rate wins');
  assert.equal(accounts.unluckyStatus(accounts.getUser(a.id), start + 3).best.rate, 0.2);
  assert.deepEqual(accounts.tags(accounts.getUser(a.id)), ['unlucky']);
  assert.deepEqual(accounts.badges(accounts.getUser(a.id)), ['unlucky']);
  assert.equal(accounts.owns(a.id, 'marble.unlucky'), false, 'holding the title does not grant set pieces');
  assert.throws(() => accounts.equip(a.id, 'marble', 'marble.unlucky'), /Unluckiest only/);
  recordUnluckyGame(matches, b, 60, 5, start + 4);
  assert.equal(accounts.refreshUnlucky(start + 4).holder, b.id);
  recordUnluckyGame(matches, a, 60, 5, start + 5);
  assert.equal(accounts.refreshUnlucky(start + 5), null, 'equal rates go to the earlier game');
  assert.equal(accounts.unluckyMonthBest('2026-04').id, b.id);
  recordUnluckyGame(matches, a, 90, 3, start + 6);
  const reclaim = accounts.refreshUnlucky(start + 6);
  assert.equal(reclaim.holder, a.id);
  assert.equal(reclaim.reclaimed, true, 'reclaims are determined from Unluckiest reign history');
  assert.equal(accounts.unluckyMonthBest('2026-04').id, a.id);
  assert.equal(accounts.unluckyStatus(accounts.getUser(a.id), start + 6).leader.name, 'A');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM unluckiest_reigns').get().n, 3);
});

test('the first Unluckiest settlement starts at the previous month without retroactive awards', () => {
  const { accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const may = Date.parse('2026-05-02T12:00:00Z');
  recordUnluckyGame(matches, a, 40, 0, Date.parse('2026-04-15T12:00:00Z'));
  assert.equal(accounts.refreshUnlucky(may), null);
  assert.deepEqual(accounts.profile(a.id).unlucky.pending, []);
  assert.equal(accounts.db.prepare("SELECT value FROM meta WHERE key = 'unluckiest_settled'").get().value, '2026-04');
});

test('Unluckiest backfills October 2026 for the worst qualifying game', () => {
  const { db, accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const b = accounts.createUser({ name: 'B' });
  const october = Date.parse('2026-10-15T12:00:00Z');
  recordUnluckyGame(matches, a, 30, 0, october);
  recordUnluckyGame(matches, b, 30, 3, october + 1);

  const refresh = accounts.refreshUnlucky(Date.parse('2026-11-03T00:00:00Z'));
  assert.deepEqual(refresh.champions, [{ id: a.id, month: '2026-10', monthName: 'October 2026', rolls: 30, sixes: 0 }]);
  const month = db.prepare("SELECT month, player_id, rolls, sixes FROM unluckiest_months WHERE month = '2026-10'").get();
  assert.equal(month.player_id, a.id);
  assert.equal(month.rolls, 30);
  assert.equal(month.sixes, 0);
  assert.deepEqual(accounts.profile(a.id).unlucky.pending.map(({ month: key }) => key), ['2026-10']);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'unluckiest_settled'").get().value, '2026-10');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'unluckiest_settled_backfill'").get().value, '1');
});

test('Unluckiest backfill settles October once when production meta already says October', () => {
  const { db, accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const b = accounts.createUser({ name: 'B' });
  const october = Date.parse('2026-10-15T12:00:00Z');
  recordUnluckyGame(matches, a, 30, 0, october);
  recordUnluckyGame(matches, b, 30, 3, october + 1);
  accounts.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('unluckiest_settled', '2026-10');

  const refresh = accounts.refreshUnlucky(Date.parse('2026-11-03T00:00:00Z'));
  assert.deepEqual(refresh.champions.map(({ id, month }) => ({ id, month })), [{ id: a.id, month: '2026-10' }]);
  assert.equal(accounts.refreshUnlucky(Date.parse('2026-11-04T00:00:00Z')), null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM unluckiest_months WHERE month = '2026-10'").get().n, 1);
  assert.deepEqual(accounts.profile(a.id).unlucky.pending.map(({ month }) => month), ['2026-10']);
});

test('Unluckiest October backfill does not change Luckiest settlement', () => {
  const { db, accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  recordLuckyGame(matches, a, 30, 0, Date.parse('2026-10-15T12:00:00Z'));
  accounts.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('luckiest_settled', '2026-10');

  assert.equal(accounts.refreshLucky(Date.parse('2026-11-03T00:00:00Z')), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM luckiest_months').get().n, 0);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'luckiest_settled'").get().value, '2026-10');
});

test('an Unluckiest month awards one unowned piece per month, then 2500 coins for the full set', () => {
  const { accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const set = catalog.items.filter((i) => i.tag === 'unlucky').map((i) => i.id);
  assert.equal(set.length, 6);
  accounts.refreshUnlucky(Date.parse('2025-12-15T00:00:00Z'));
  for (let m = 0; m < 7; m++) {
    const at = Date.UTC(2026, m, 15);
    recordUnluckyGame(matches, a, 40, 0, at);
    accounts.refreshUnlucky(at);
  }
  accounts.refreshUnlucky(Date.UTC(2026, 7, 1));
  assert.equal(accounts.profile(a.id).unlucky.pending.length, 7);
  assert.equal(accounts.unluckyStatus(accounts.getUser(a.id)).monthsWon, 7);
  assert.throws(() => accounts.claimUnlucky(a.id, '2026-09', 'marble.unlucky'), /Nothing to claim/);
  assert.throws(() => accounts.claimUnlucky(a.id, '2026-01', 'dice.lucky'), /Unluckiest piece/);
  assert.deepEqual(accounts.claimUnlucky(a.id, '2026-01', set[0]), { item: set[0], coins: 0 });
  set.slice(1).forEach((id, i) => accounts.claimUnlucky(a.id, `2026-0${i + 2}`, id));
  assert.ok(set.every((id) => accounts.owns(a.id, id)));
  const coins = accounts.getUser(a.id).coins;
  assert.deepEqual(accounts.claimUnlucky(a.id, '2026-07', null), { item: null, coins: 2500 });
  assert.equal(accounts.getUser(a.id).coins, coins + 2500);
  assert.deepEqual(accounts.profile(a.id).unlucky.pending, []);
});

test('admins can grant and revoke Unluckiest picks, and race claims cannot cross sets', () => {
  const { accounts } = setup();
  const a = accounts.createUser({ name: 'A' });
  accounts.grantUnluckyPick(a.id, 1);
  accounts.grantUnluckyPick(a.id, 1);
  assert.equal(accounts.adminView(accounts.getUser(a.id)).unluckyPicks, 2);
  assert.equal(accounts.profile(a.id).unlucky.pending.length, 2);
  accounts.grantUnluckyPick(a.id, -1);
  assert.equal(accounts.adminView(accounts.getUser(a.id)).unluckyPicks, 1);
  accounts.grantLuckyPick(a.id, 1);
  assert.equal(accounts.adminView(accounts.getUser(a.id)).luckyPicks, 1);
  assert.throws(() => accounts.claimUnlucky(a.id, 'pick', 'dice.lucky'), /Unluckiest piece/);
  assert.throws(() => accounts.claimLucky(a.id, 'pick', 'board.unlucky'), /Luckiest piece/);
  assert.deepEqual(accounts.claimUnlucky(a.id, 'pick', 'marble.unlucky'), { item: 'marble.unlucky', coins: 0 });
  assert.deepEqual(accounts.claimLucky(a.id, 'pick', 'marble.lucky'), { item: 'marble.lucky', coins: 0 });
  assert.throws(() => accounts.grantUnluckyPick(a.id, -1), /no Unluckiest picks waiting/);
  assert.throws(() => accounts.claimUnlucky(a.id, 'pick', 'board.unlucky'), /Nothing to claim/);
});

test('Lucky and Unluckiest can be held by different players at the same time', () => {
  const { accounts, matches } = setup();
  const unlucky = accounts.createUser({ name: 'Worst' });
  const lucky = accounts.createUser({ name: 'Best' });
  const now = Date.parse('2026-05-04T12:00:00Z');
  recordLuckyGame(matches, unlucky, 30, 0, now);
  recordLuckyGame(matches, lucky, 30, 30, now + 1);
  assert.equal(accounts.refreshLucky(now + 1).holder, lucky.id);
  assert.equal(accounts.refreshUnlucky(now + 1).holder, unlucky.id);
  assert.equal(accounts.luckyHolder(), lucky.id);
  assert.equal(accounts.unluckyHolder(), unlucky.id);
  assert.deepEqual(accounts.tags(accounts.getUser(lucky.id)), ['lucky']);
  assert.deepEqual(accounts.tags(accounts.getUser(unlucky.id)), ['unlucky']);
  assert.equal(accounts.publicCard(accounts.getUser(unlucky.id)).unlucky.holder, true);
  assert.equal(accounts.publicCard(accounts.getUser(unlucky.id)).unlucky.pending, undefined);
});

test('legacy games without roll totals never qualify for Luckiest', () => {
  const { db, accounts } = setup();
  const a = accounts.createUser({ name: 'A' });
  const now = Date.parse('2026-05-03T12:00:00Z');
  db.prepare('INSERT INTO matches (code, mode, players, bots, turns, seats, winners, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('OLD', 'solo', 1, 1, 10, '[]', '[0]', now, now);
  db.prepare('INSERT INTO match_players (match_id, user_id, seat, won) VALUES (1, ?, 0, 1)').run(a.id);
  assert.equal(accounts.refreshLucky(now), null);
  assert.equal(accounts.luckyStatus(accounts.getUser(a.id), now).best, null);
});

test('only completed games store human-rolled dice, excluding bot and partner coverage', () => {
  const { db, accounts, matches } = setup();
  const a = accounts.createUser({ name: 'A' });
  const room = { code: 'REAL', seats: [{ name: 'A', userId: a.id }, { name: 'Bot', isBot: true }], game: {
    phase: 'move', mode: 'solo', winners: [0], active: [0, 1], marbles: [[], []],
    stats: [{ rolls: 12, sixes: 4, captures: 0 }, { rolls: 0, sixes: 0 }],
    played: [{ coveredRolls: 5, coveredSixes: 2 }, {}],
  } };
  matches.record(room);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matches').get().n, 0);
  room.game.phase = 'over';
  matches.record(room);
  assert.deepEqual({ ...db.prepare('SELECT roll_count, six_count FROM match_players').get() }, { roll_count: 7, six_count: 2 });
});

test('placements pay once, preserve a placed leaver in history, and exclude an unplaced leaver', (t) => {
  const { accounts, economy, matches } = setup();
  const room = new Room('TEST', {
    onChange: () => {},
    onPlacement: (r, args) => economy.awardPlacement({ game: r.game, ...args }),
    onGameOver: (r, args) => {
      matches.record(r);
      return economy.awardGame({ game: r.game, ...args });
    },
  });
  t.after(() => room.dispose());
  const ids = ['Ana', 'Rui', 'Tom', 'Eva'].map((name, index) => {
    const { id } = accounts.createUser({ name });
    room.join({ userId: id, name });
    room.attach(id, `socket-${index}`);
    return id;
  });
  room.setHouseRule(ids[0], 'placements', true);
  room.start(ids[0]);
  const game = room.game;
  const seats = ids.map((id) => room.seats.findIndex((p) => p.userId === id));
  const finish = (i) => {
    const seat = seats[i];
    const spec = rules.specOf(game);
    game.turn = seat;
    game.marbles[seat] = [
      { zone: 'track', idx: rules.idxOf(seat, spec.lastTrack, spec) },
      ...Array.from({ length: spec.marbles - 1 }, (_, j) => ({ zone: 'home', slot: j + 1 })),
    ];
    rules.roll(game, () => 1);
    room.move(ids[i], game.legalMoves[0].id);
  };
  finish(0);
  const reward = game.placementRewards[seats[0]];
  assert.ok(reward.lines.some((line) => line.label === 'Victory'));
  const balance = accounts.getUser(ids[0]);
  assert.equal(balance.xp, reward.xp);
  room.leave(ids[0]);
  const forfeited = accounts.getUser(ids[3]);
  room.leave(ids[3]);
  finish(1);
  assert.ok(game.placementRewards[seats[1]].lines.every((line) => line.label !== 'Victory'));
  finish(2);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.placements, seats);
  assert.equal(accounts.getUser(ids[0]).xp, balance.xp);
  assert.equal(accounts.getUser(ids[0]).coins, balance.coins);
  assert.equal(accounts.getUser(ids[3]).xp, forfeited.xp);
  assert.equal(game.rewards[seats[3]], undefined);
  assert.deepEqual(matches.history(ids[0])[0].placements, seats);
  assert.deepEqual(matches.history(ids[3]), []);
});

test('a placed guest who merges before game over keeps their reward and final match history', async (t) => {
  for (const alreadySeated of [false, true]) {
    await t.test(alreadySeated ? 'the retained account keeps its own seat and roll stats' : 'the retained account inherits the guest seat', (t) => {
      checkPlacementMerge(t, alreadySeated);
    });
  }
});

function checkPlacementMerge(t, alreadySeated) {
  const db = openDb(':memory:');
  const accounts = new Accounts(db, { onMerge: (fromId, intoId) => rooms.reassignPlacedPlayer(fromId, intoId) });
  const economy = new Economy(db, accounts);
  const matches = new Matches(db, accounts);
  const rooms = new RoomManager({
    onChange: () => {},
    onPlacement: (room, args) => economy.awardPlacement({ game: room.game, ...args }),
    onGameOver: (room, args) => {
      matches.record(room);
      return economy.awardGame({ game: room.game, ...args });
    },
  });
  const room = rooms.create();
  t.after(() => { rooms.close(room); db.close(); });
  const discordUser = { id: 'placement-history', username: 'Ana' };
  const account = accounts.loginDiscord(discordUser);
  const players = ['Guest', 'Rui', 'Tom'].map((name, i) => {
    const { id } = alreadySeated && i === 1 ? account : accounts.createUser({ name });
    room.join({ userId: id, name });
    room.attach(id, `socket-${i}`);
    return id;
  });
  const [guest, next] = players;
  room.setHouseRule(guest, 'placements', true);
  room.start(guest);
  const { game } = room;
  const nextSeat = room.seats.findIndex((p) => p?.userId === next);
  game.stats[nextSeat].rolls = 19;
  game.stats[nextSeat].sixes = 4;
  const spec = rules.specOf(game);
  const finish = (id) => {
    const seat = room.seats.findIndex((p) => p?.userId === id);
    game.turn = seat;
    game.marbles[seat] = [
      { zone: 'track', idx: rules.idxOf(seat, spec.lastTrack, spec) },
      ...Array.from({ length: spec.marbles - 1 }, (_, i) => ({ zone: 'home', slot: i + 1 })),
    ];
    rules.roll(game, () => 1);
    room.move(id, game.legalMoves[0].id);
  };
  finish(guest);
  assert.notEqual(game.phase, 'over');
  const reward = game.placementRewards[game.placements[0]];
  room.leave(guest);
  const merged = accounts.loginDiscord(discordUser, guest);
  assert.equal(merged.id, account.id);
  assert.equal(merged.xp, reward.xp);
  assert.deepEqual(matches.history(merged.id), []);
  finish(next);
  const [match] = matches.history(merged.id);
  assert.equal(match.mySeat, alreadySeated ? nextSeat : game.placements[0]);
  assert.equal(match.won, !alreadySeated);
  assert.deepEqual(match.placements, game.placements);
  const ownReward = alreadySeated ? game.rewards[nextSeat] : null;
  assert.equal(accounts.getUser(merged.id).xp, merged.xp + (ownReward?.xp || 0));
  assert.equal(accounts.getUser(merged.id).coins, merged.coins + (ownReward?.total || 0));
  if (alreadySeated) {
    const rolls = db.prepare('SELECT roll_count, six_count FROM match_players WHERE match_id = ? AND user_id = ?').get(match.id, merged.id);
    assert.equal(rolls.roll_count, game.stats[nextSeat].rolls);
    assert.equal(rolls.six_count, 4);
  } else assert.deepEqual(matches.history(guest), []);
}

test('house-rule history records placements, and only dice-changing rules exclude both luck races', () => {
  const { accounts, matches } = setup();
  const eligible = accounts.createUser({ name: 'Eligible' });
  const excluded = accounts.createUser({ name: 'Excluded' });
  const now = Date.parse('2026-05-03T12:00:00Z');
  const record = (player, sixes, houseRules, placements) => matches.record({
    code: 'RULE',
    seats: [{ name: player.name, userId: player.id }, { name: 'Bot', isBot: true }],
    game: {
      phase: 'over', mode: 'solo', winners: placements ? [placements[0]] : [0], active: [0, 1], marbles: [[], []],
      stats: [{ rolls: 40, sixes }, {}], houseRules, placements,
    },
  }, now);
  record(excluded, 40, { speeding: true });
  record(excluded, 0, { pitySpawn: true });
  record(eligible, 7, { placements: true }, [1, 0]);
  assert.equal(accounts.monthLeader(now).id, eligible.id);
  assert.equal(accounts.unluckyMonthLeader(now).id, eligible.id);
  const [recent] = matches.history(eligible.id);
  assert.deepEqual(recent.houseRules, { placements: true });
  assert.deepEqual(recent.placements, [1, 0]);
  assert.equal(recent.seats[1].won, true);
  assert.equal(recent.won, false);
});

test('linking a guest preserves an active reign, its recorded games and unclaimed months', () => {
  const { accounts, matches } = setup();
  const guest = accounts.createUser({ name: 'Guest' });
  const account = accounts.loginDiscord({ id: 'lucky-merge', username: 'Saved' });
  const april = Date.parse('2026-04-10T12:00:00Z');
  accounts.refreshLucky(april);
  accounts.refreshUnlucky(april);
  recordLuckyGame(matches, guest, 40, 12, april);
  recordUnluckyGame(matches, guest, 40, 0, april);
  accounts.refreshLucky(Date.parse('2026-05-01T00:00:00Z'));
  accounts.refreshUnlucky(Date.parse('2026-05-01T00:00:00Z'));
  recordLuckyGame(matches, guest, 40, 12, Date.parse('2026-05-02T00:00:00Z'));
  recordUnluckyGame(matches, guest, 40, 0, Date.parse('2026-05-02T00:00:00Z'));
  assert.equal(accounts.refreshLucky(Date.parse('2026-05-02T00:00:00Z')).holder, guest.id);
  assert.equal(accounts.refreshUnlucky(Date.parse('2026-05-02T00:00:00Z')).holder, guest.id);
  accounts.grantUnluckyPick(guest.id, 1);
  const merged = accounts.loginDiscord({ id: 'lucky-merge', username: 'Saved' }, guest.id);
  assert.equal(merged.id, account.id);
  assert.equal(accounts.luckyHolder(), account.id);
  assert.equal(accounts.monthBest('2026-05', account.id).rolls, 40);
  assert.equal(accounts.unluckyMonthBest('2026-05', account.id).rolls, 40);
  assert.deepEqual(accounts.profile(account.id).lucky.pending.map((p) => p.month), ['2026-04']);
  assert.deepEqual(accounts.profile(account.id).unlucky.pending.map((p) => p.month), ['2026-04', 'pick']);
  assert.equal(accounts.unluckyHolder(), account.id);
  assert.deepEqual(accounts.tags(accounts.getUser(account.id)), ['lucky', 'unlucky', 'linked']);
});

test('daily SQLite backups include committed WAL data and never overwrite earlier snapshots', (t) => {
  const file = path.join(os.tmpdir(), `marralhinha-backup-test-${randomBytes(8).toString('hex')}.db`);
  const db = openDb(file);
  t.after(() => {
    db.close();
    const prefix = path.basename(file, '.db');
    for (const name of fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(prefix))) fs.unlinkSync(path.join(os.tmpdir(), name));
  });
  const accounts = new Accounts(db);
  accounts.createUser({ name: 'First' });
  const day = Date.parse('2026-09-30T12:00:00Z');
  fs.writeFileSync(path.join(os.tmpdir(), `${path.basename(file, '.db')}-2026-09-30-corrupt.sqlite`), 'not a backup');
  const first = backupDb(db, file, day, os.tmpdir());
  assert.ok(first && first.endsWith('.sqlite'));
  assert.equal(backupDb(db, file, day + 3600000, os.tmpdir()), null);
  accounts.createUser({ name: 'Second' });
  const second = backupDb(db, file, day + 86400000, os.tmpdir());
  assert.ok(second && second !== first);
  for (const [snapshot, expected] of [[first, 1], [second, 2]]) {
    const copy = new DatabaseSync(snapshot, { readOnly: true });
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n, expected);
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    copy.close();
  }
  const memory = openDb(':memory:');
  assert.equal(backupDb(memory, ':memory:'), null);
  memory.close();
});

test('migration preserves previously earned Fortune dice without inventing old game rolls', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY); CREATE TABLE inventory (user_id TEXT, item_id TEXT); CREATE TABLE matches (id INTEGER); CREATE TABLE match_players (match_id INTEGER, user_id TEXT, seat INTEGER, won INTEGER); INSERT INTO users (id) VALUES ('old'), ('new'); INSERT INTO inventory VALUES ('old', 'dice.lucky'); INSERT INTO match_players VALUES (1, 'old', 0, 1)");
  migrate(db);
  migrate(db);
  assert.equal(db.prepare("SELECT golden_die_unlocked FROM users WHERE id = 'old'").get().golden_die_unlocked, 1);
  assert.equal(db.prepare("SELECT golden_die_unlocked FROM users WHERE id = 'new'").get().golden_die_unlocked, 0);
  assert.deepEqual({ ...db.prepare('SELECT roll_count, six_count FROM match_players').get() }, { roll_count: null, six_count: null });
  db.close();
});

test('bans: account and ip, admins exempt', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Troll' });
  const admin = accounts.createUser({ name: 'Boss' });
  accounts.addTag(admin.id, 'dev');
  accounts.noteIp(accounts.getUser(id), '1.2.3.4');
  accounts.noteIp(accounts.getUser(admin.id), '1.2.3.4');
  assert.equal(accounts.banReason(accounts.getUser(id), '1.2.3.4'), null);
  accounts.ban(id, 'being rude', { ip: true });
  assert.equal(accounts.banReason(accounts.getUser(id), '9.9.9.9'), 'being rude');
  assert.ok(accounts.ipBanned('1.2.3.4'));
  assert.equal(accounts.banReason(accounts.getUser(admin.id), '1.2.3.4'), null, 'admins ignore ip bans');
  assert.throws(() => accounts.ban(admin.id, 'x'), /Admins/);
  assert.equal(accounts.search('#banned').length, 1);
  accounts.unban(id);
  assert.equal(accounts.banReason(accounts.getUser(id), '1.2.3.4'), null);
  assert.equal(accounts.bans().length, 0);
});

test('admin grants: coins, items, names', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'A' });
  const before = accounts.getUser(id).coins;
  accounts.grantCoins(id, 500, 'admin:test');
  assert.equal(accounts.getUser(id).coins, before + 500);
  accounts.grantCoins(id, -100000, 'admin:test');
  assert.equal(accounts.getUser(id).coins, 0, 'balances never go negative');
  assert.throws(() => accounts.grantCoins(id, 0, 'x'), /amount/);
  assert.throws(() => accounts.grantCoins(id, 5000000, 'x'), /amount/);

  accounts.grantItem(id, 'marble.holo');
  assert.ok(accounts.owns(id, 'marble.holo'));
  assert.throws(() => accounts.grantItem(id, 'marble.classic'), /Unknown item/);
  assert.throws(() => accounts.grantItem('missing', 'marble.holo'), /Account not found/);

  accounts.rename(id, '  New Name  ');
  assert.equal(accounts.getUser(id).name, 'New Name');
});

test('search finds by id, discord id and name; merging keeps tags from both accounts', () => {
  const { accounts } = setup();
  const ana = accounts.createUser({ name: 'Ana Marbles' });
  accounts.createUser({ name: 'Bruno' });
  assert.deepEqual(accounts.search('ana').map((u) => u.id), [ana.id]);
  assert.deepEqual(accounts.search(ana.id).map((u) => u.id), [ana.id]);
  assert.equal(accounts.search('').length, 2, 'empty query lists recent players');
  assert.equal(accounts.search('', 40, { guests: false }).length, 0, 'fresh guests are hidden without the guests flag');
  assert.equal(accounts.search('%').length, 0, 'wildcards are escaped');
  assert.deepEqual(accounts.userCount(), { total: 2, throwaway: 2, linked: 0 });
  accounts.setTags(ana.id, ['beta']);
  assert.deepEqual(accounts.search('#tagged').map((u) => u.id), [ana.id]);
  assert.deepEqual(accounts.search('', 40, { guests: false }).map((u) => u.id), [ana.id], 'a tag makes a guest a real player');
  assert.deepEqual(accounts.search('ana', 40, { guests: false }).map((u) => u.id), [ana.id]);

  const linked = accounts.loginDiscord({ id: '777', username: 'ana' }, ana.id);
  assert.deepEqual(accounts.search('777').map((u) => u.id), [linked.id]);
  assert.equal(accounts.userCount().linked, 1);

  const guest = accounts.createUser({ name: 'Guest' });
  accounts.setTags(guest.id, ['dev']);
  const merged = accounts.loginDiscord({ id: '777', username: 'ana' }, guest.id);
  assert.deepEqual(accounts.tags(merged), ['dev', 'beta', 'linked']);
});

test('admin merge folds a guest into another account, sessions and shared matches included', () => {
  const { db, accounts } = setup();
  const old = accounts.createUser({ name: 'Lost' });
  const fresh = accounts.createUser({ name: 'NewPhone' });
  const freshToken = accounts.createSession(fresh.id);
  accounts.grantItem(old.id, DROPPABLE[0].id);
  accounts.grantItem(fresh.id, DROPPABLE[0].id);
  accounts.grantItem(fresh.id, DROPPABLE[1].id);
  accounts.setTags(fresh.id, ['beta']);
  db.exec("INSERT INTO matches (id, code, mode, players, bots, turns, seats, winners, started_at, ended_at) VALUES (1, 'AAAA', 'solo', 2, 0, 10, '[]', '[]', 0, 0), (2, 'BBBB', 'solo', 2, 0, 10, '[]', '[]', 0, 0)");
  db.prepare('INSERT INTO match_players (match_id, user_id, seat, won) VALUES (?, ?, ?, ?)').run(1, old.id, 0, 1);
  db.prepare('INSERT INTO match_players (match_id, user_id, seat, won) VALUES (?, ?, ?, ?)').run(1, fresh.id, 1, 0);
  db.prepare('INSERT INTO match_players (match_id, user_id, seat, won) VALUES (?, ?, ?, ?)').run(2, fresh.id, 0, 1);

  const kept = accounts.mergeAccounts(fresh.id, old.id);
  assert.equal(kept.id, old.id);
  assert.equal(kept.name, 'Lost');
  assert.equal(accounts.getUser(fresh.id), null);
  assert.equal(kept.coins, old.coins + fresh.coins);
  assert.equal(accounts.userForToken(freshToken).id, old.id, 'the new browser is now signed into the old account');
  assert.deepEqual(accounts.inventory(old.id).sort(), [DROPPABLE[0].id, DROPPABLE[1].id].sort());
  assert.deepEqual(accounts.tags(kept), ['beta']);
  assert.deepEqual(db.prepare('SELECT match_id FROM match_players WHERE user_id = ? ORDER BY match_id').all(old.id).map((r) => r.match_id), [1, 2]);

  const linked = accounts.loginDiscord({ id: '4242', username: 'disc' });
  const guest = accounts.createUser({ name: 'Other' });
  assert.throws(() => accounts.mergeAccounts(linked.id, guest.id), /Discord accounts/);
  assert.throws(() => accounts.mergeAccounts(guest.id, guest.id), /two different/);
  accounts.ban(guest.id, 'nope');
  assert.throws(() => accounts.mergeAccounts(guest.id, linked.id), /Unban/);
  accounts.unban(guest.id);
  assert.equal(accounts.mergeAccounts(guest.id, linked.id).discord_id, '4242');
});

test('DEV_DISCORD_IDS bootstraps the dev tag on discord login', () => {
  const { accounts } = setup();
  const previous = process.env.DEV_DISCORD_IDS;
  process.env.DEV_DISCORD_IDS = ' 123 , 456';
  try {
    const dev = accounts.loginDiscord({ id: '123', username: 'ryan' });
    assert.deepEqual(accounts.tags(dev), ['dev', 'linked']);
    const again = accounts.loginDiscord({ id: '123', username: 'ryan' });
    assert.deepEqual(accounts.tags(again), ['dev', 'linked']);
    const other = accounts.loginDiscord({ id: '999', username: 'someone' });
    assert.deepEqual(accounts.tags(other), ['linked']);
  } finally {
    if (previous === undefined) delete process.env.DEV_DISCORD_IDS;
    else process.env.DEV_DISCORD_IDS = previous;
  }
});

test('badges auto-show held tags until the loadout is touched, then show exactly the loadout', () => {
  const { accounts } = setup();
  const { id } = accounts.createUser({ name: 'Ryan' });
  accounts.setTags(id, ['dev']);
  accounts.setPack(id, 'painter', true);
  accounts.setPack(id, 'supporter', true);
  const badges = () => accounts.badges(accounts.getUser(id));
  assert.deepEqual(badges(), ['dev'], 'dev auto-shows alone');
  accounts.setTagLoadout(id, 'dev', ['painter']);
  assert.deepEqual(badges(), ['dev', 'painter']);
  accounts.setTagLoadout(id, 'dev', []);
  assert.deepEqual(badges(), ['dev']);
  accounts.setTagLoadout(id, null, []);
  assert.deepEqual(badges(), []);
  assert.ok(accounts.tags(accounts.getUser(id)).includes('painter'), 'unequipping keeps ownership');

  const { id: solo } = accounts.createUser({ name: 'Solo' });
  accounts.setPack(solo, 'supporter', true);
  assert.deepEqual(accounts.badges(accounts.getUser(solo)), ['supporter']);
  accounts.setTagLoadout(solo, null, []);
  assert.deepEqual(accounts.badges(accounts.getUser(solo)), []);
});
