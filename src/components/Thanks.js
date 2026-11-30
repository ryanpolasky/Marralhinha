import React, { useEffect, useRef, useState } from 'react';
import { post } from '../net/api';
import { BOXES, CURRENCY, DROPPABLE, ITEMS, RARITIES, SETS } from '../game/catalog';
import { sfx } from '../game/sound';
import { Coin, ItemThumb, TagBadge } from './Economy';
import { BoxArt } from './Shop';
import { useT } from '../i18n';

const EMOTE_PACKS = DROPPABLE.filter((item) => item.slot === 'emotes');
const COIN_PRESETS = [500, 1000, 2500];

function GiftArt({ gift }) {
  if (gift.type === 'coins') return <span className="thanks-coin"><Coin size={56} /></span>;
  if (gift.type === 'box') return <BoxArt box={BOXES.find((b) => b.id === gift.box) || BOXES[0]} />;
  return <ItemThumb itemId={gift.item} />;
}

function GiftName({ gift }) {
  const t = useT();
  if (gift.type === 'coins') return <><b>{Number(gift.amount).toLocaleString()}</b><span>{t(CURRENCY)}</span></>;
  if (gift.type === 'box') return <><b>{t(BOXES.find((b) => b.id === gift.box)?.name || 'Chest')}</b><span>{t('One free chest')}</span></>;
  const item = ITEMS[gift.item];
  return <><b>{item?.name}</b><span>{t('Emote pack')}</span></>;
}

function claimedLine(t, gift, result) {
  if (result?.set) return t('Claimed {gift}!', { gift: SETS[result.set]?.name });
  if (result?.duplicate) return t('You already had {item}, so here are {amount} {currency}.', { item: ITEMS[result.item]?.name, amount: result.refund, currency: t(CURRENCY) });
  if (result?.item) return t('Claimed {gift}!', { gift: ITEMS[result.item]?.name });
  return t('Claimed {gift}!', { gift: `${Number(gift.amount).toLocaleString()} ${t(CURRENCY)}` });
}

// The "thanks for playing" popup a Dev sends from the table: pick one gift, once
export function ThanksModal({ thanks, name, onClaimStart, onClaimFail, onClaim, onLater }) {
  const t = useT();
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const panel = useRef(null);

  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus();
    return () => previous?.focus?.();
  }, []);

  const claim = async () => {
    if (pick == null || busy) return;
    setBusy(true);
    setError(null);
    onClaimStart?.();
    try {
      const res = await post(`/thanks/${thanks.id}/claim`, { pick });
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

  const won = done?.result?.set ? SETS[done.result.set]?.items.find((id) => ITEMS[id].slot === 'board') : done?.result?.item;
  return (
    <div className="modal-backdrop">
      <section ref={panel} tabIndex={-1} className="panel modal thanks-modal" role="dialog" aria-modal="true" aria-label={t('A thank-you from the dev')}>
        <div className="thanks-head">
          <TagBadge tag="dev" small />
          <h2>{t('A thank-you from the dev')}</h2>
        </div>
        {done ? (
          <div className="thanks-done">
            {won ? <ItemThumb itemId={won} /> : <GiftArt gift={done.gift} />}
            {won && <span className="thanks-rarity" style={{ color: RARITIES[ITEMS[won].rarity]?.color }}>{t(RARITIES[ITEMS[won].rarity]?.label)}</span>}
            <p className="thanks-claimed">{claimedLine(t, done.gift, done.result)}</p>
            <p className="muted">{t('Enjoy, and thanks again for playing!')}</p>
            <button className="btn primary block" onClick={onLater}>{t('Done')}</button>
          </div>
        ) : (
          <>
            <div className="thanks-letter">
              <p>{t("Hey {name}! Ryan here, I'm the guy who made Marralhinha.", { name })}</p>
              <p>{t("I was poking around and saw you playing, and honestly that's the coolest thing ever to me. Thanks for giving my little game a shot!")}</p>
              <p className="thanks-sign">{t("Here's a little something from me, pick whichever you want :)")}</p>
            </div>
            <div className={`thanks-gifts n${thanks.offers.length}`} role="radiogroup" aria-label={t('Pick your gift')}>
              {thanks.offers.map((gift, i) => (
                <button key={i} type="button" role="radio" aria-checked={pick === i} className={`thanks-gift${pick === i ? ' on' : ''}`} disabled={busy} onClick={() => setPick(i)}>
                  <span className="thanks-art"><GiftArt gift={gift} /></span>
                  <span className="thanks-name"><GiftName gift={gift} /></span>
                </button>
              ))}
            </div>
            {error && <p className="thanks-error">{error}</p>}
            <div className="row center thanks-actions">
              <button className="btn ghost" disabled={busy} onClick={onLater}>{t('Later')}</button>
              <button className="btn primary" disabled={pick == null || busy} onClick={claim}>{busy ? t('Claiming…') : t('Claim')}</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

// Dev tools tab: pick someone at the table and send them the thank-you popup
export function ThankTab({ players }) {
  const [target, setTarget] = useState(players[0]?.userId || null);
  const [coins, setCoins] = useState(1000);
  const [box, setBox] = useState('box.gold');
  const [emotes, setEmotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const chosen = players.find((p) => p.userId === target) || null;

  const send = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await post(`/admin/users/${chosen.userId}/thank`, { coins, box, emotes });
      setStatus({ ok: true, text: `Sent! ${chosen.name} sees it now` });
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
        {players.map((p) => (
          <button key={p.userId} type="button" className={`board-tab${target === p.userId ? ' on' : ''}`} onClick={() => { setTarget(p.userId); setStatus(null); }}>
            {p.name}
            {p.spectating && <span className="muted"> · watching</span>}
          </button>
        ))}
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
            {BOXES.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label>
          <span>Emote pack</span>
          <select className="admin-input" value={emotes} onChange={(e) => setEmotes(e.target.value)}>
            <option value="">Random one they don't own</option>
            {EMOTE_PACKS.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.rarity})</option>)}
          </select>
        </label>
      </div>
      <p className="muted small-text">They get a popup in their language and pick one of the three.</p>
      <div className="row thank-send">
        <button className="btn primary" disabled={!chosen || busy} onClick={send}>{busy ? 'Sending…' : `Thank ${chosen?.name || ''}`}</button>
        {status && <span className={status.ok ? 'thank-ok' : 'thanks-error'}>{status.text}</span>}
      </div>
    </div>
  );
}
