import React, { useEffect, useRef, useState } from 'react';
import { SLOTS, SLOT_KEYS, ITEMS, TAGS, VISIBLE_TAG_KEYS, itemsForSlot, canUse, collectible, unobtainable, SETS } from '../game/catalog';
import { SEAT_COLORS } from '../game/geometry';
import { ItemCard, MusicBadge, PreviewStage, RarityTag, TagBadge, visibleTags } from './Economy';
import { warmBoardSkin } from '../game/skinWarm';
import { Close } from './Icons';
import { useT } from '../i18n';

const THUMB_BATCH = 6;
const TAGS_TAB = 'tags';
const MAX_SHORTHANDS = 2;

export default function Locker({ account, onClose, onEquip, onTagLoadout, onShop }) {
  const t = useT();
  const [slot, setSlot] = useState('marble');
  const [selected, setSelected] = useState(account.equipped.marble);
  const [seat, setSeat] = useState(0);
  const [replay, setReplay] = useState(0);
  const pick = (id) => {
    setSelected(id);
    setReplay((r) => r + 1);
  };

  useEffect(() => setSelected(account.equipped[slot]), [slot]); // eslint-disable-line react-hooks/exhaustive-deps
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    let frame;
    let n = 0;
    const total = itemsForSlot(slot).length;
    const step = () => {
      n += THUMB_BATCH;
      setShown(n);
      if (n < total) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [slot]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tabsRef = useRef(null);
  useEffect(() => {
    const el = tabsRef.current;
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth || !e.deltaY) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const ownedTags = visibleTags(account.tags);
  const owns = (id) => canUse(account, id);
  const pool = collectible(account);
  const collected = pool.filter((i) => owns(i.id)).length;
  const item = ITEMS[selected];
  const isEquipped = account.equipped[slot] === selected;
  const slotItems = (key) => itemsForSlot(key).filter((i) => pool.includes(i));
  const gone = itemsForSlot(slot).filter((i) => unobtainable(i));
  const listed = itemsForSlot(slot).filter((i) => !unobtainable(i));
  const standard = listed.filter((i) => !i.set && !i.tag);
  const exclusives = listed.filter((i) => !i.set && i.tag);
  const mythic = listed.filter((i) => i.set);
  const card = (i, idx) => (
    <ItemCard key={i.id} thumbLoading={idx >= shown} itemId={i.id} seat={seat} owned={owns(i.id)} equipped={account.equipped[slot] === i.id} selected={selected === i.id} onClick={() => pick(i.id)} onPointerEnter={slot === 'board' ? () => warmBoardSkin(i.id) : undefined} />
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal locker-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Locker')}>
        <div className="modal-head">
          <h2>{t('Locker')}</h2>
          <span className="muted">
            {t('{count} / {total} collected', { count: collected, total: pool.length })}
          </span>
          <button className="icon-close" onClick={onClose} aria-label={t('Close')}>
            <Close />
          </button>
        </div>

        <div className="tabs" ref={tabsRef}>
          {SLOT_KEYS.map((key) => (
            <button key={key} className={`tab${slot === key ? ' active' : ''}`} onClick={() => setSlot(key)}>
              {t(SLOTS[key].label)}
              <span className="tab-count">
                {slotItems(key).filter((i) => owns(i.id)).length}/{slotItems(key).length}
              </span>
            </button>
          ))}
          <button className={`tab${slot === TAGS_TAB ? ' active' : ''}`} onClick={() => setSlot(TAGS_TAB)}>
            {t('Tags')}
            <span className="tab-count">
              {(account.tags || []).includes('dev') ? VISIBLE_TAG_KEYS.length : visibleTags(account.tags).length}/{VISIBLE_TAG_KEYS.length}
            </span>
          </button>
        </div>

        {slot === TAGS_TAB ? (
          <TagsPane account={account} ownedTags={ownedTags} onTagLoadout={onTagLoadout} />
        ) : (
        <div className="locker-body">
          <div className="locker-preview">
            {item && (
              <>
                <PreviewStage itemId={item.id} seat={seat} playerName={account.name} replay={replay} />
                {slot === 'marble' && (
                  <div className="seat-picker" aria-label={t('Preview color')}>
                    {SEAT_COLORS.map((c, i) => (
                      <button key={i} className={`marble-dot mini${seat === i ? ' active' : ''}`} style={{ '--seat': c.main, '--seat-light': c.light }} onClick={() => setSeat(i)} aria-label={t(c.name)} />
                    ))}
                  </div>
                )}
                <div className="locker-item-info">
                  <RarityTag item={item} />
                  <h3>
                    {item.name}
                    {item.music && <MusicBadge />}
                  </h3>
                  <p className="muted">{t(item.desc)}</p>
                  {item.note && <p className="muted item-note">{item.note}</p>}
                  {owns(item.id) ? (
                    <button className="btn primary block" disabled={isEquipped} onClick={() => onEquip(slot, item.id)}>
                      {isEquipped ? t('Equipped') : t('Equip')}
                    </button>
                  ) : item.tag ? (
                    <div className="exclusive-note">
                      {!TAGS[item.tag].hidden && <TagBadge tag={item.tag} />} {TAGS[item.tag].unlock ? t(TAGS[item.tag].unlock) : t('Only players with the {tag} tag can wear this.', { tag: TAGS[item.tag].label })}
                    </div>
                  ) : item.unobtainable ? (
                    <div className="exclusive-note">{t('No longer obtainable.')}</div>
                  ) : item.set ? (
                    <div className="exclusive-note">{t('Part of the {set} set. Pull the whole set from a Golden Chest.', { set: SETS[item.set].name })}</div>
                  ) : (
                    <button className="btn secondary block" onClick={onShop}>
                      {t('Find it in the shop')}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="item-grid">
            {standard.map(card)}
            {mythic.length > 0 && (
              <details key={`${slot}-sets`} className="locker-sets" open={mythic.some((i) => account.equipped[slot] === i.id)}>
                <summary>
                  {t('Mythic sets')}
                  <span className="tab-count">
                    {mythic.filter((i) => owns(i.id)).length}/{mythic.length}
                  </span>
                </summary>
                <div className="locker-sets-grid">{mythic.map((i, idx) => card(i, standard.length + idx))}</div>
              </details>
            )}
            {mythic.length > 0 && exclusives.length > 0 && <div className="locker-divider" />}
            {exclusives.map((i, idx) => card(i, standard.length + mythic.length + idx))}
            {gone.length > 0 && (
              <details key={slot} className="locker-unobtainable" open={gone.some((i) => owns(i.id))}>
                <summary>
                  {t('Unobtainable')}
                  <span className="tab-count">
                    {gone.filter((i) => owns(i.id)).length}/{gone.length}
                  </span>
                </summary>
                <div className="locker-unobtainable-grid">{gone.map((i, idx) => card(i, listed.length + idx))}</div>
              </details>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

function TagsPane({ account, ownedTags, onTagLoadout }) {
  const t = useT();
  const [selected, setSelected] = useState(ownedTags[0] || VISIBLE_TAG_KEYS[0]);
  const isDev = (account.tags || []).includes('dev');
  const held = (tag) => isDev || (account.tags || []).includes(tag);
  const hidden = (tag) => isDev && tag === 'beta';
  const { main, shorthands } = account.tagLoadout || { main: null, shorthands: [] };
  const roleOf = (tag) => (main === tag ? 'Main' : shorthands.includes(tag) ? 'Shorthand' : ['lucky', 'unlucky'].includes(tag) && (account.tags || []).includes(tag) ? 'Always shown' : held(tag) ? 'Owned' : 'Locked');
  const full = shorthands.length >= MAX_SHORTHANDS;
  const info = TAGS[selected];
  return (
    <div className="locker-body">
      <div className="locker-preview">
        <div className="tag-preview">
          <TagBadge tag={selected} />
          <TagBadge tag={selected} small icon />
        </div>
        <div className="locker-item-info">
          <h3>{info.label}</h3>
          <p className="muted">{t(info.source)}</p>
          {hidden(selected) ? (
            <div className="exclusive-note">{t('Hidden while you carry the Dev tag.')}</div>
          ) : (
            held(selected) && (
              <>
                <button className={`btn ${main === selected ? 'secondary' : 'primary'} block`} onClick={() => (main === selected ? onTagLoadout(null, shorthands) : onTagLoadout(selected, shorthands.filter((t) => t !== selected)))}>
                  {main === selected ? t('Remove main tag') : t('Make main tag')}
                </button>
                {main !== selected && (
                  <button className="btn secondary block" disabled={full && !shorthands.includes(selected)} onClick={() => onTagLoadout(main, shorthands.includes(selected) ? shorthands.filter((t) => t !== selected) : [...shorthands, selected])}>
                    {shorthands.includes(selected) ? t('Remove shorthand') : full ? t('Shorthands full ({count}/{count})', { count: MAX_SHORTHANDS }) : t('Add as shorthand')}
                  </button>
                )}
                {['lucky', 'unlucky'].includes(selected) && <p className="muted">{t('Always shown while you hold it.')}</p>}
              </>
            )
          )}
        </div>
      </div>
      <div className="item-grid">
        {[...VISIBLE_TAG_KEYS].reverse().map((tag) => (
          <button key={tag} className={`item-card tag-card${held(tag) ? '' : ' locked'}${selected === tag ? ' selected' : ''}${main === tag ? ' equipped' : ''}`} style={{ '--rarity': TAGS[tag].color }} onClick={() => setSelected(tag)}>
            <TagBadge tag={tag} />
            <span className="item-name">{TAGS[tag].label}</span>
            <span className="muted tag-card-state">{t(roleOf(tag))}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
