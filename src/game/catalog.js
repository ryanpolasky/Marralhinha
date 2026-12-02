import catalog from '../shared/cosmetics.json';
import { inSeason } from '../shared/seasons';

export { catalog };
export const CURRENCY = catalog.currency;
export const RARITIES = catalog.rarities;
export const TAGS = catalog.tags;
export const TAG_KEYS = Object.keys(catalog.tags);
export const VISIBLE_TAG_KEYS = TAG_KEYS.filter((key) => !catalog.tags[key].hidden);
export const SLOTS = catalog.slots;
export const SLOT_KEYS = Object.keys(catalog.slots);
export const ITEMS = Object.fromEntries(catalog.items.map((item) => [item.id, item]));
export const BOXES = catalog.boxes;
export const DEFAULT_COSMETICS = Object.fromEntries(SLOT_KEYS.map((slot) => [slot, catalog.slots[slot].default]));
export const RARITY_ORDER = ['default', 'common', 'rare', 'epic', 'legendary', 'mythic', 'exclusive'];
const LOCKER_ORDER = ['default', 'common', 'rare', 'epic', 'legendary', 'mythic', 'lucky', 'unlucky', 'supporter', 'painter', 'linked', 'halloween', 'christmas', 'ants', 'beta', 'dev'];
export const DROPPABLE = catalog.items.filter((item) => item.rarity !== 'default' && !item.tag && !item.unobtainable);
export const SETS = Object.fromEntries(Object.entries(catalog.sets || {}).map(([key, set]) => [key, { ...set, key, items: catalog.items.filter((item) => item.set === key).map((item) => item.id) }]));
export const unobtainable = (item, now = Date.now()) => item.unobtainable || ['dev', 'beta'].includes(item.tag) || !inSeason(catalog.tags[item.tag]?.season, now);
export const packInSeason = (kind, now = Date.now()) => inSeason(catalog.tags[kind]?.season, now);

export const itemsForSlot = (slot) =>
  catalog.items.filter((item) => item.slot === slot).sort((a, b) => LOCKER_ORDER.indexOf(a.tag || a.rarity) - LOCKER_ORDER.indexOf(b.tag || b.rarity));

// Tag-exclusive items borrow their tag's color and label ("Dev exclusive") instead of the generic rarity
export const rarityOf = (item) => {
  const base = RARITIES[item.rarity];
  if (item.set) return { ...base, label: `${SETS[item.set].name} set`, short: SETS[item.set].name };
  if (!item.tag) return base;
  const tag = TAGS[item.tag];
  if (item.tag === 'lucky') return { ...base, label: 'Luckiest set', short: 'Luckiest set', color: tag.color };
  if (item.tag === 'unlucky') return { ...base, label: 'Unluckiest set', short: 'Unluckiest set', color: tag.color };
  return { ...base, label: `${tag.label} exclusive`, short: tag.label, color: tag.color };
};

// Whether a profile (with `inventory` and `tags`) can use an item
export const canUse = (account, itemId) => {
  const item = ITEMS[itemId];
  if (!item) return false;
  if (item.rarity === 'default') return true;
  if ((account?.tags || []).includes('dev')) return true;
  if ((account?.inventory || []).includes(itemId)) return true;
  if (item.tag === 'lucky') return !!account?.lucky?.setOwned?.includes(itemId);
  if (item.tag) return (account?.tags || []).includes(item.tag);
  return false;
};

// Items that count towards "collected": everything obtainable, plus exclusives you actually have access to
export const collectible = (account) =>
  catalog.items.filter((item) => (!item.tag && !item.unobtainable) || item.tag === 'linked' || (account?.tags || []).includes('dev') || canUse(account, item.id));

export const skinKey = (id) => (id || '').split('.')[1] || '';
export const cosmeticsOf = (seat) => ({ ...DEFAULT_COSMETICS, ...(seat?.cosmetics || {}) });

export const emotesOf = (player) => ITEMS[cosmeticsOf(player).emotes]?.emotes || [];
export const emoteFor = (player, key) => emotesOf(player).find((e) => e.key === key);
export const ALL_EMOTES = itemsForSlot('emotes').flatMap((item) => (item.emotes || []).map((emote) => ({ ...emote, pack: item.id, packName: item.name })));
