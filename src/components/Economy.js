import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ITEMS, CURRENCY, TAGS, skinKey, rarityOf } from '../game/catalog';
import { SEAT_COLORS } from '../game/geometry';
import WellspringName from './WellspringName';
import { MusicNote } from './Icons';
import { useT } from '../i18n';

const ItemPreview = lazy(() => import('../three/Preview'));

export const Coin = ({ size = 18 }) => (
  <svg className="coin-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10.5" fill="#f6c343" stroke="#a8740f" strokeWidth="1.5" />
    <circle cx="12" cy="12" r="7.2" fill="none" stroke="#fff0b8" strokeWidth="1.2" opacity="0.8" />
    <circle cx="12" cy="12" r="4" fill="#d99a1c" />
    <circle cx="10.7" cy="10.6" r="1.3" fill="#fff6d0" />
  </svg>
);

export function useCountUp(value, duration = 700) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now();
    const initial = from.current;
    if (initial === value) return undefined;
    let frame;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      setShown(Math.round(initial + (value - initial) * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      from.current = value;
    };
  }, [value, duration]);
  return shown;
}

export function Coins({ amount, animate = true, className = '' }) {
  const shown = useCountUp(amount);
  return (
    <span className={`coins ${className}`} title={CURRENCY}>
      <Coin />
      {(animate ? shown : amount).toLocaleString()}
    </span>
  );
}

export function Nameplate({ plate, children, className = '', style }) {
  return (
    <span className={`plate plate-${skinKey(plate) || 'basic'} ${className}`} style={style}>
      {children}
    </span>
  );
}

export function RarityTag({ rarity, item }) {
  const t = useT();
  const r = item ? rarityOf(item) : rarityOf({ rarity });
  return (
    <span className={`rarity-tag rarity-${item?.rarity || rarity}${item?.tag ? ` tag-${item.tag}` : ''}`} style={{ '--rarity': r.color }}>
      {t(r.label)}
    </span>
  );
}

export function MusicBadge() {
  const t = useT();
  return (
    <span className="music-badge" role="img" aria-label={t('Music')} title={t('Music')}>
      <MusicNote />
    </span>
  );
}

const TAG_ICON_VIEWBOX = {
  supporter: '0 0.65 24 24',
  halloween: '0 -0.5 24 24',
  christmas: '0 1.5 24 24',
  painter: '-0.2 -0.8 24 24',
  unlucky: '-0.6 0 24 24',
};

export function TagBadge({ tag, small = false, icon = false, title }) {
  const t = useT();
  const info = TAGS[tag];
  if (!info) return null;
  const viewBox = (icon && TAG_ICON_VIEWBOX[tag]) || '0 0 24 24';
  return (
    <span className={`tag-badge tag-${tag}${small ? ' small' : ''}${icon ? ' icon-only' : ''}`} style={{ '--tag': info.color }} title={title ?? (icon ? info.label : t(info.blurb))} aria-label={icon ? info.label : undefined}>
      {tag === 'dev' && <svg className="tag-code-icon" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3 1 8l5 5M18 3l5 5-5 5M14 1l-4 14" /></svg>}
      {tag === 'supporter' && <svg className="tag-supporter-icon" viewBox={viewBox} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-9-5.7-9-11.6a5 5 0 0 1 9-3.1 5 5 0 0 1 9 3.1C21 15.3 12 21 12 21Z" /></svg>}
      {tag === 'halloween' && <svg className="tag-halloween-icon" viewBox={viewBox} fill="currentColor" aria-hidden="true"><path d="M12 2a8 8 0 0 0-8 8v11l2.7-2 2.6 2 2.7-2 2.7 2 2.6-2 2.7 2V10a8 8 0 0 0-8-8Z" /><circle cx="9" cy="10" r="1.7" fill="#2b1100" /><circle cx="15" cy="10" r="1.7" fill="#2b1100" /></svg>}
      {tag === 'christmas' && <svg className="tag-christmas-icon" viewBox={viewBox} aria-hidden="true"><path fill="#9ae2a5" d="M12 15C7 15 3 12 2 5c5 2 7 0 10 6 3-6 5-4 10-6-1 7-5 10-10 10Z" /><path fill="#ffb5a7" className="tag-holly-berries" d="M8 13a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm8 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm-4 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" /></svg>}
      {tag === 'painter' && <svg className="tag-painter-icon" viewBox={viewBox} fill="currentColor" aria-hidden="true"><path d="M18.4 2.6a2 2 0 0 1 2.8 2.8l-8.1 8.1-2.8-2.8Z" /><path d="M9.3 11.7l3 3c-.6 2.6-2.6 4.6-5.8 5.3-1.4.3-3 .3-4.5 0 1.2-1 1.5-2.2 1.8-3.6.5-2.6 2.6-4.5 5.5-4.7Z" /></svg>}
      {tag === 'lucky' && (
        <svg className="tag-lucky-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" />
        </svg>
      )}
      {tag === 'unlucky' && (
        <svg className="tag-unlucky-icon" viewBox={viewBox} aria-hidden="true">
          <path fill="currentColor" d="M7 15a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 17.8 7.6 3.8 3.8 0 0 1 17.5 15Z" />
          <g className="unl-drops" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M8 18l-.7 2.4" />
            <path d="M12.5 18l-.7 2.4" />
            <path d="M17 18l-.7 2.4" />
          </g>
        </svg>
      )}
      {icon ? tag === 'beta' && info.label[0] : info.label}
    </span>
  );
}

export const visibleTags = (tags) => (tags || []).filter((tag) => TAGS[tag] && !TAGS[tag].hidden && !(tag === 'beta' && tags.includes('dev')));

export const SHOWN_TAGS = 3;

export const shownTags = (tags) => {
  const all = visibleTags(tags);
  const head = all.slice(0, SHOWN_TAGS);
  return [...head, ...['lucky', 'unlucky'].filter((tag) => all.includes(tag) && !head.includes(tag))];
};

export const TagBadges = ({ tags, badges, small, full = false }) =>
  (full ? visibleTags(tags) : badges ? visibleTags(badges) : shownTags(tags)).map((tag, i) => <TagBadge key={tag} tag={tag} small={small} icon={!full && i > 0} />);

export function EmoteGlyph({ emote }) {
  if (!emote) return null;
  return emote.img ? <img className="emote-glyph" src={emote.img} alt={emote.hint || ''} draggable={false} /> : <span className="emote-glyph">{emote.emoji}</span>;
}

const preloaded = new Set();
export function preloadEmoteImages() {
  Object.values(ITEMS).forEach((item) => {
    (item.emotes || []).forEach((e) => {
      if (!e.img || preloaded.has(e.img)) return;
      preloaded.add(e.img);
      new Image().src = e.img;
    });
  });
}

const LOADER_DELAY = 180;
const LOADER_MIN = 400;

export function PreviewLoader({ out = false }) {
  return (
    <div className={`preview-loader${out ? ' out' : ''}`} role="status" aria-label="Loading preview">
      <span className="preview-loader-marble" />
    </div>
  );
}

export function ItemThumb({ itemId, seat = 0, color: colorProp = null }) {
  const item = ITEMS[itemId];
  const key = skinKey(itemId);
  const color = colorProp || SEAT_COLORS[seat];
  return (
    <span className={`thumb thumb-${item.slot} skin-${key}`} style={{ '--seat': color.main, '--seat-light': color.light, '--seat-dark': color.dark }}>
      {item.slot === 'nameplate' && <Nameplate plate={itemId}>{itemId === 'plate.wellspring' ? <WellspringName name="Aa" pixel={3} compact /> : 'Aa'}</Nameplate>}
      {item.slot === 'dice' && <span className="thumb-pips" />}
      {item.slot === 'emotes' && (
        <span className="emote-quad">
          {(item.emotes || []).slice(0, 4).map((e) => (
            <EmoteGlyph key={e.key} emote={e} />
          ))}
        </span>
      )}
    </span>
  );
}

const loadedEmotes = new Set();
const loadEmote = (src) =>
  new Promise((done) => {
    const img = new Image();
    img.onload = img.onerror = () => {
      loadedEmotes.add(src);
      done();
    };
    img.src = src;
  });

function EmotePreview({ item }) {
  const emotes = item.emotes || [];
  const srcs = emotes.filter((e) => e.img).map((e) => e.img);
  const [ready, setReady] = useState(() => srcs.every((src) => loadedEmotes.has(src)));
  useEffect(() => {
    if (ready) return undefined;
    let live = true;
    Promise.all(srcs.map(loadEmote)).then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="preview-stage emote-preview">
      {emotes.map((e) => (
        <span key={e.key} className="emote-sample" title={e.hint} style={ready ? undefined : { visibility: 'hidden' }}>
          <EmoteGlyph emote={e} />
        </span>
      ))}
      {!ready && <PreviewLoader />}
    </div>
  );
}

export function PreviewStage({ itemId, seat = 0, color = null, playerName, replay = 0 }) {
  const item = ITEMS[itemId];
  if (!item) return null;
  if (item.slot === 'nameplate') {
    const c = color || SEAT_COLORS[seat];
    return (
      <div className="preview-stage plate-preview">
        <Nameplate plate={itemId} className="big">
          <span className="avatar" style={{ '--seat': c.main, '--seat-light': c.light }}>
            {(playerName || '?').slice(0, 1).toUpperCase()}
          </span>
          {itemId === 'plate.wellspring' ? <WellspringName name={playerName} /> : <span>{playerName || 'Player'}</span>}
        </Nameplate>
      </div>
    );
  }
  if (item.slot === 'emotes') return <EmotePreview key={itemId} item={item} />;
  return <ModelStage itemId={itemId} seat={seat} color={color} replay={replay} />;
}

function ModelStage({ itemId, seat, color, replay }) {
  const [ready, setReady] = useState(false);
  const [loaderOn, setLoaderOn] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    setReady(false);
    setLoaderOn(false);
    setRevealed(false);
    const t = setTimeout(() => {
      shownAt.current = Date.now();
      setLoaderOn(true);
    }, LOADER_DELAY);
    return () => clearTimeout(t);
  }, [itemId]);

  useEffect(() => {
    if (!ready) return undefined;
    const wait = loaderOn ? Math.max(0, LOADER_MIN - (Date.now() - shownAt.current)) : 0;
    const t = setTimeout(() => setRevealed(true), wait);
    return () => clearTimeout(t);
  }, [ready, loaderOn]);

  return (
    <div className="preview-stage">
      <div className={`preview-fade${revealed ? ' in' : ''}`}>
        <Suspense fallback={null}>
          <ItemPreview itemId={itemId} seat={seat} color={color} replay={replay} onReady={() => setReady(true)} />
        </Suspense>
      </div>
      {loaderOn && <PreviewLoader out={revealed} />}
    </div>
  );
}

export function ItemCard({ itemId, owned = true, equipped = false, selected = false, onClick, onPointerEnter, onPointerLeave, onFocus, onBlur, footer, seat = 0, label, disabled = false, thumbLoading = false }) {
  const t = useT();
  const item = ITEMS[itemId];
  const rarity = rarityOf(item);
  return (
    <button
      type="button"
      className={`item-card rarity-${item.rarity}${item.tag ? ` tag-${item.tag}` : ''}${owned ? '' : ' locked'}${equipped ? ' equipped' : ''}${selected ? ' selected' : ''}`}
      style={{ '--rarity': rarity.color }}
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      title={item.note ? `${t(item.desc)}\n${t(item.note)}` : t(item.desc)}
      aria-label={label}
      aria-disabled={disabled || undefined}
    >
      <span className="item-thumb-slot">{thumbLoading ? <span className="thumb thumb-loading" /> : <ItemThumb itemId={itemId} seat={seat} />}</span>
      <span className="item-name">
        {item.name}
        {item.music && <MusicBadge />}
      </span>
      <span className="item-rarity">{t(rarity.short || rarity.label)}</span>
      {equipped && <span className="item-badge">{t('Equipped')}</span>}
      {!owned && !footer && <span className="item-lock">{item.id === 'dice.lucky' ? t('7 days as Luckiest') : item.tag ? t('{tag} only', { tag: TAGS[item.tag]?.label || rarity.short }) : t('Locked')}</span>}
      {footer}
    </button>
  );
}
