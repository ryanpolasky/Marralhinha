import React, { useEffect, useRef, useState } from 'react';
import { post } from '../net/api';
import { BOXES, CURRENCY, DROPPABLE, ITEMS, RARITIES, SETS } from '../game/catalog';
import { sfx } from '../game/sound';
import { Coin, ItemCard, ItemThumb } from './Economy';
import { BoxArt } from './Shop';
import { useT } from '../i18n';

const EMOTE_RARITIES = ['common', 'rare', 'epic'];
const EMOTE_PACKS = DROPPABLE.filter((item) => item.slot === 'emotes' && EMOTE_RARITIES.includes(item.rarity));
const COIN_PRESETS = [900, 1350, 2250];
const boxOf = (id) => BOXES.find((b) => b.id === id) || BOXES[0];

function EmoteCycle({ packs }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (packs.length < 2) return undefined;
    const id = setInterval(() => setAt((i) => i + 1), 2400);
    return () => clearInterval(id);
  }, [packs.length]);
  const item = packs[at % packs.length];
  if (!item) return null;
  return (
    <span className="thanks-cycle" aria-hidden="true">
      <span key={item.id} className="thanks-cycle-card" style={{ '--rarity': RARITIES[item.rarity]?.color }}><ItemThumb itemId={item.id} /></span>
    </span>
  );
}

function GiftArt({ gift, fresh, chosen }) {
  if (gift.type === 'coins') return <Coin size={56} />;
  if (gift.type === 'box') return <span className="thanks-box"><BoxArt box={boxOf(gift.box)} />{gift.count > 1 && <span className="thanks-count">×{gift.count}</span>}</span>;
  if (gift.type === 'emotes') {
    if (chosen) return <ItemThumb itemId={chosen} />;
    return <EmoteCycle packs={fresh} />;
  }
  return <ItemThumb itemId={gift.item} />;
}

function GiftName({ gift, chosen }) {
  const t = useT();
  if (gift.type === 'coins') return <><b>{Number(gift.amount).toLocaleString()}</b><span>{t(CURRENCY)}</span></>;
  if (gift.type === 'box') return <><b>{gift.count || 1}× {t(boxOf(gift.box).name)}</b><span>{t('Free chests')}</span></>;
  if (chosen) return <><b>{ITEMS[chosen]?.name}</b><span>{t('Tap to change')}</span></>;
  return <><b>{t('Any emote pack')}</b><span>{t('Up to Epic')}</span></>;
}

function Won({ result }) {
  const t = useT();
  const itemId = result.set ? SETS[result.set]?.items.find((id) => ITEMS[id].slot === 'board') : result.item;
  const rarity = RARITIES[ITEMS[itemId]?.rarity];
  return (
    <div className="thanks-won">
      <ItemThumb itemId={itemId} />
      <b>{result.set ? SETS[result.set]?.name : ITEMS[itemId]?.name}</b>
      <span style={{ color: rarity?.color }}>{t(rarity?.label)}</span>
      {result.duplicate && <span className="muted">+{result.refund} {t(CURRENCY)}</span>}
    </div>
  );
}

function claimedLine(t, gift, result) {
  if (result?.opened) return t('You opened {count} chests!', { count: result.opened.length });
  if (result?.duplicate) return t('You already had {item}, so here are {amount} {currency}.', { item: ITEMS[result.item]?.name, amount: result.refund, currency: t(CURRENCY) });
  if (result?.item) return t('Claimed {gift}!', { gift: ITEMS[result.item]?.name });
  const name = gift.type === 'coins'
    ? `${Number(gift.amount).toLocaleString()} ${t(CURRENCY)}`
    : gift.type === 'box'
      ? `${gift.count || 1}× ${t(boxOf(gift.box).name)}`
      : ITEMS[gift.item]?.name;
  return t('Claimed {gift}!', { gift: name });
}

// The "thanks for playing" popup a Dev sends from the table: pick one gift, once
export function ThanksModal({ thanks, name, owned = [], onClaimStart, onClaimFail, onClaim, onLater }) {
  const t = useT();
  const [pick, setPick] = useState(null);
  const [emote, setEmote] = useState(null);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const panel = useRef(null);
  const [fresh] = useState(() => EMOTE_PACKS.filter((item) => !owned.includes(item.id)));
  const picking = thanks.offers[pick]?.type === 'emotes';
  const readOnly = !!thanks.claimedAt;
  const note = thanks.message ? thanks.message.split(/\n+/).filter(Boolean) : null;

  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus();
    return () => previous?.focus?.();
  }, []);

  const claim = async () => {
    if (pick == null || busy || (picking && !emote)) return;
    setBusy(true);
    setError(null);
    onClaimStart?.();
    try {
      const res = await post(`/thanks/${thanks.id}/claim`, { pick, item: picking ? emote : undefined });
      sfx.coins();
      setDone({ gift: res.gift, result: res.result });
      onClaim?.(res.profile);
    } catch (err) {
      onClaimFail?.();
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const results = done?.result?.opened || (done?.result?.item || done?.result?.set ? [done.result] : []);
  return (
    <div className="modal-backdrop">
      <section ref={panel} tabIndex={-1} className="panel modal thanks-modal" role="dialog" aria-modal="true" aria-label={t('A thank-you from the dev')}>
        <h2 className="thanks-head">{t('A thank-you from the dev')}</h2>
        {readOnly ? (
          <div className="thanks-done">
            <div className="thanks-letter">
              <p>{t("Hey {name}! Ryan here, I'm the guy who made Marralhinha.", { name })}</p>
              {note ? note.map((line, i) => <p key={i}>{line}</p>) : <p>{t("I was working on the game and saw you playing, and honestly that's the coolest thing ever to me. Thanks for giving my little game a shot!")}</p>}
            </div>
            {thanks.gift && (
              <>
                <GiftArt gift={thanks.gift} fresh={[]} chosen={thanks.gift.item} />
                <p className="thanks-claimed">{claimedLine(t, thanks.gift)}</p>
              </>
            )}
            <button className="btn primary block" onClick={onLater}>{t('Done')}</button>
          </div>
        ) : done ? (
          <div className="thanks-done">
            {results.length ? <div className="thanks-won-list">{results.map((r, i) => <Won key={i} result={r} />)}</div> : <GiftArt gift={done.gift} fresh={[]} />}
            <p className="thanks-claimed">{claimedLine(t, done.gift, done.result)}</p>
            <p className="muted">{t('Enjoy, and thanks again for playing!')}</p>
            {thanks.message && <p className="muted small-text">{t('You can reread this letter from your profile anytime.')}</p>}
            <button className="btn primary block" onClick={onLater}>{t('Done')}</button>
          </div>
        ) : (
          <>
            <div className="thanks-stage">
              <div className={`thanks-main${browsing ? ' away' : ''}`} aria-hidden={browsing || undefined}>
                <div className="thanks-letter">
                  <p>{t("Hey {name}! Ryan here, I'm the guy who made Marralhinha.", { name })}</p>
                  {note ? note.map((line, i) => <p key={i}>{line}</p>) : <p>{t("I was working on the game and saw you playing, and honestly that's the coolest thing ever to me. Thanks for giving my little game a shot!")}</p>}
                  <p className="thanks-sign">{t("Here's a little something from me, pick whichever you want :)")}</p>
                </div>
                <div className={`thanks-gifts n${thanks.offers.length}`} role="radiogroup" aria-label={t('Pick your gift')}>
                  {thanks.offers.map((gift, i) => {
                    const chosen = gift.type === 'emotes' ? emote : null;
                    return (
                      <button
                        key={i}
                        type="button"
                        role="radio"
                        aria-checked={pick === i}
                        className={`thanks-gift${pick === i ? ' on' : ''}`}
                        disabled={busy}
                        onClick={() => {
                          setPick(i);
                          if (gift.type === 'emotes') setBrowsing(true);
                        }}
                      >
                        <span className="thanks-art"><GiftArt gift={gift} fresh={fresh} chosen={chosen} /></span>
                        <span className="thanks-name"><GiftName gift={gift} chosen={chosen} /></span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {browsing && (
                <div className="thanks-picker">
                  <b className="thanks-picker-head">{t('Pick an emote pack')}</b>
                  <div className="thanks-emotes" role="radiogroup" aria-label={t('Pick an emote pack')}>
                    {fresh.map((item) => (
                      <ItemCard key={item.id} itemId={item.id} selected={emote === item.id} label={item.name} disabled={busy} onClick={() => { setEmote(item.id); setBrowsing(false); }} />
                    ))}
                  </div>
                </div>
              )}
            </div>
            {error && <p className="thanks-error">{error}</p>}
            <div className="row center thanks-actions">
              {browsing
                ? <button className="btn ghost" onClick={() => { setBrowsing(false); if (!emote) setPick(null); }}>{t('Back')}</button>
                : <button className="btn ghost" disabled={busy} onClick={onLater}>{t('Later')}</button>}
              <button className="btn primary" disabled={pick == null || busy || browsing || (picking && !emote)} onClick={claim}>{busy ? t('Claiming…') : t('Claim')}</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const thankAgo = (time) => {
  const seconds = Math.max(0, (Date.now() - time) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(time).toLocaleDateString();
};

// Dev tools tab: pick someone at the table and send them the thank-you popup
export function ThankTab({ players }) {
  const [target, setTarget] = useState(players[0]?.userId || null);
  const [coins, setCoins] = useState(1350);
  const [box, setBox] = useState('box.gold');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [history, setHistory] = useState({});
  const [loadedKey, setLoadedKey] = useState('');
  const [confirming, setConfirming] = useState(false);
  const idsKey = players.map((p) => p.userId).filter(Boolean).sort().join(',');
  const chosen = players.find((p) => p.userId === target) || null;
  const chosenHistory = chosen ? history[chosen.userId] : null;
  const thankedBefore = chosenHistory?.count > 0;
  const checking = idsKey !== loadedKey;

  useEffect(() => {
    if (!idsKey) return undefined;
    let cancelled = false;
    post('/admin/thanks/status', { ids: idsKey.split(',') })
      .then((res) => !cancelled && setHistory(res.statuses || {}))
      .catch(() => {})
      .finally(() => !cancelled && setLoadedKey(idsKey));
    return () => {
      cancelled = true;
    };
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if (!chosen || busy || checking) return;
    if (thankedBefore && !confirming) {
      setConfirming(true);
      setStatus({ ok: false, text: `${chosen.name} already got a thank-you${chosenHistory?.lastAt ? ` ${thankAgo(chosenHistory.lastAt)}` : ''}. Tap again to send another.` });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const res = await post(`/admin/users/${chosen.userId}/thank`, { coins, box, ...(confirming && { allowRepeat: true }) });
      if (res.status) setHistory((current) => ({ ...current, [chosen.userId]: res.status }));
      setConfirming(false);
      setStatus({ ok: true, text: chosen.waitsForTurn ? `Sent! ${chosen.name} gets it on their next turn` : `Sent! ${chosen.name} sees it now` });
    } catch (err) {
      setStatus({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };

  if (!players.length) return <p className="muted">Nobody else at this table to thank yet.</p>;
  return (
    <div className="thank-tab">
      <div className="thank-players">
        {players.map((p) => {
          const past = history[p.userId];
          return (
            <button key={p.userId} type="button" className={`board-tab${target === p.userId ? ' on' : ''}`} onClick={() => { setTarget(p.userId); setStatus(null); setConfirming(false); }}>
              {p.name}
              {p.spectating && <span className="muted"> · watching</span>}
              {past?.count > 0 && <span className="thank-history"> · {past.pending ? 'thank-you waiting' : `thanked ${thankAgo(past.lastAt)}`}{past.count > 1 ? ` ×${past.count}` : ''}</span>}
            </button>
          );
        })}
      </div>
      <div className="thank-offers">
        <label>
          <span>{CURRENCY}</span>
          <span className="thank-presets">
            {COIN_PRESETS.map((n) => (
              <button key={n} type="button" className={`board-tab${coins === n ? ' on' : ''}`} onClick={() => setCoins(n)}>{n.toLocaleString()}</button>
            ))}
          </span>
        </label>
        <label>
          <span>Chest</span>
          <select className="admin-input" value={box} onChange={(e) => setBox(e.target.value)}>
            {BOXES.map((b) => <option key={b.id} value={b.id}>{Math.max(1, Math.floor(coins / b.price))}× {b.name}</option>)}
          </select>
        </label>
      </div>
      <p className="muted small-text">They get a popup in their language and pick the coins, the same value in chests, or any emote pack up to epic.</p>
      <div className="row thank-send">
        <button className="btn primary" disabled={!chosen || busy || checking} onClick={send}>{busy ? 'Sending…' : checking ? 'Checking…' : confirming ? 'Send another anyway' : `Thank ${chosen?.name || ''}`}</button>
        {status && <span className={status.ok ? 'thank-ok' : 'thanks-error'}>{status.text}</span>}
      </div>
    </div>
  );
}
