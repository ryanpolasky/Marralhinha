import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useFitPanel from './useFitPanel';
import { SEATS, SEAT_COLORS } from '../game/geometry';
import { COLOR_PALETTE, MIN_LOBBY_DIST, colorDistance, rawTripletFromHex } from '../game/colors';
import { saveCustomColor, useSettings } from '../game/settings';
import { useRainbow } from '../game/rainbow';
import { TURN_SECONDS } from '../game/moves';
import { sfx } from '../game/sound';
import RulesButton from './Rules';
import { Bug, Chat, Close, Copy, Crown, Lock } from './Icons';
import { Nameplate, TagBadges } from './Economy';
import { Credit } from './About';
import { ask } from './Dialog';
import Marquee from './Marquee';
import Feed from './Feed';
import HexInput from './HexInput';
import useMedia from './useMedia';
import { SHORT_LOBBY } from '../fitPanels';
import BOARDS from '../shared/boards.json';
import { useT } from '../i18n';

// Short-lived "Rui joined" / "Ana left" notices, with a sound, when other people come and go
function useSeatEvents(room, playerId) {
  const [events, setEvents] = useState([]);
  const prev = useRef(null);
  useEffect(() => {
    const humans = new Map([...room.seats, ...(room.spectators || [])].filter((p) => p && !p.isBot).map((p) => [p.id, p.name]));
    const before = prev.current;
    prev.current = humans;
    if (!before) return;
    const joined = [...humans].filter(([id]) => !before.has(id) && id !== playerId).map(([, name]) => `${name} joined`);
    const left = [...before].filter(([id]) => !humans.has(id) && id !== playerId).map(([, name]) => `${name} left`);
    const fresh = [...joined, ...left].map((text) => ({ id: `${Date.now()}-${Math.random()}`, text, joined: joined.includes(text) }));
    if (!fresh.length) return;
    if (joined.length) sfx.pop();
    else sfx.click();
    setEvents((list) => [...list, ...fresh].slice(-3));
    fresh.forEach((event) => setTimeout(() => setEvents((list) => list.filter((e) => e.id !== event.id)), 3500));
  }, [room.seats, room.spectators, playerId]);
  return events;
}

// Host-only slider: 15-45 seconds per turn, with "no limit" at the far right. Sends once the thumb settles
function TurnTimer({ seconds, isHost, onChange, commitOnRelease = false }) {
  const t = useT();
  const dragging = useRef(false);
  const serverIndex = Math.max(0, TURN_SECONDS.indexOf(seconds));
  const [index, setIndex] = useState(serverIndex);
  useEffect(() => setIndex(serverIndex), [serverIndex]);
  useEffect(() => {
    if (commitOnRelease || index === serverIndex) return undefined;
    const t = setTimeout(() => onChange(TURN_SECONDS[index]), 250);
    return () => clearTimeout(t);
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = TURN_SECONDS[index];
  const label = value === null ? t('No limit') : t('{seconds}s per turn', { seconds: value });
  return (
    <div className={`turn-timer${isHost ? '' : ' readonly'}`} style={{ '--pct': index / (TURN_SECONDS.length - 1) }}>
      <div className="turn-timer-head">
        <span>{t('Turn timer')}</span>
        <b>{label}</b>
      </div>
      <div className="turn-timer-slider">
        <span className="turn-timer-track" aria-hidden="true" />
        <input
          type="range"
          min="0"
          max={TURN_SECONDS.length - 1}
          step="1"
          value={index}
          disabled={!isHost}
          onChange={(event) => {
            const next = Number(event.target.value);
            setIndex(next);
            if (commitOnRelease && !dragging.current && next !== serverIndex) onChange(TURN_SECONDS[next]);
          }}
          onPointerDown={commitOnRelease ? () => { dragging.current = true; } : undefined}
          onPointerUp={commitOnRelease ? (event) => {
            dragging.current = false;
            const next = Number(event.currentTarget.value);
            if (next !== serverIndex) onChange(TURN_SECONDS[next]);
          } : undefined}
          onPointerCancel={commitOnRelease ? () => {
            dragging.current = false;
            setIndex(serverIndex);
          } : undefined}
          aria-label={t('Turn timer')}
          aria-valuetext={label}
          title={isHost ? t('How long each player gets to roll or move before the game plays for them') : t('The host picks the turn timer')}
        />
      </div>
      <div className="turn-timer-scale" aria-hidden="true">
        <span>15s</span>
        <span>45s</span>
        <span>∞</span>
      </div>
    </div>
  );
}

function useAnchoredPop(anchor, onClose) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el || !anchor?.isConnected) return;
      const a = anchor.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(8, Math.min(a.left, vw - w - 8));
      const below = a.bottom + 6;
      const top = below + h <= vh - 8 || a.top - h - 6 < 8 ? Math.min(below, vh - h - 8) : a.top - h - 6;
      setPos({ left, top: Math.max(8, top) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);
  useEffect(() => {
    const onDown = (e) => !ref.current?.contains(e.target) && !anchor?.contains(e.target) && onClose();
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);
  return [ref, pos];
}

export function SeatColorPopover({ seat, room, anchor, owner, dev, onPick, onClose }) {
  const t = useT();
  const [ref, pos] = useAnchoredPop(anchor, onClose);
  const [note, setNote] = useState(null);
  const { painterCustoms } = useSettings();
  const colors = SEATS.map((s) => room.colors?.[s] || room.seats[s]?.color || SEAT_COLORS[s]);
  const current = colors[seat];
  const classic = SEAT_COLORS[seat];
  const isClassic = !current.rainbow && current.main.toLowerCase() === classic.main.toLowerCase();
  const names = SEATS.map((s) => room.seats[s]?.name?.trim() || '');
  const tag = (s) => (names.some((n, o) => o !== s && n && n[0]?.toUpperCase() === names[s][0]?.toUpperCase()) ? names[s].slice(0, 2) : names[s].slice(0, 1));
  const others = SEATS.filter((s) => s !== seat && room.seats[s]).map((s) => ({ name: room.seats[s].name, tag: tag(s), color: colors[s] }));
  const unlockedBy = (room.painter?.owners || []).map((s) => room.seats[s]?.name).filter(Boolean)[0];
  const pick = async (spec, steal = false) => {
    sfx.click();
    setNote(null);
    if (spec?.startsWith?.('#')) saveCustomColor(spec);
    const res = await onPick(spec, steal);
    if (res?.nudged) setNote(`Nudged to ${res.color?.main?.toUpperCase() || 'a nearby shade'} so it doesn't blend in`);
    else if (res && (spec === null || !spec.startsWith('#'))) onClose();
  };
  return createPortal(
    <div ref={ref} className="paint-pop" role="dialog" aria-label={t('Pick your colour')} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
      <div className="paint-pop-head">
        <b>{dev ? `Paint ${room.seats[seat]?.name || classic.name}` : t('Your colour')}</b>
        <span>{dev ? 'Dev' : owner ? 'Painter Pack' : unlockedBy ? `Thanks to ${unlockedBy}` : 'Painter Pack'}</span>
      </div>
      <div className="paint-grid" role="radiogroup" aria-label={t('Colours')}>
        {COLOR_PALETTE.map((swatch) => {
          const selected = !current.rainbow && current.main.toLowerCase() === swatch.main.toLowerCase();
          const near = selected || dev ? null : others.map((o) => ({ ...o, d: colorDistance(swatch.main, o.color.main) })).filter((o) => o.d < MIN_LOBBY_DIST).sort((a, b) => a.d - b.d)[0];
          const taken = near && near.color.main.toLowerCase() === swatch.main.toLowerCase();
          const title = !near ? swatch.name : owner ? `${swatch.name}: take it from ${near.name}` : taken ? `${swatch.name}: ${near.name} has it` : `${swatch.name}: too close to ${near.name}'s ${near.color.name}`;
          return (
            <button
              key={swatch.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`seat-swatch${selected ? ' on' : ''}${near ? ' clash' : ''}`}
              style={{ '--sw': swatch.main, '--sw-light': swatch.light, '--sw-dark': swatch.dark }}
              title={title}
              aria-label={title}
              disabled={!!near && !owner}
              onClick={() => pick(swatch.id, !!near)}
            >
              {taken ? <span className="seat-swatch-owner">{near.tag}</span> : near && <span className="seat-swatch-slash" />}
            </button>
          );
        })}
      </div>
      {(owner || dev) && painterCustoms?.length > 0 && (
        <div className="paint-grid paint-saved" aria-label={t('Saved colours')}>
          {painterCustoms.map((hex) => {
            const sw = rawTripletFromHex(hex);
            const selected = current.main.toLowerCase() === hex;
            return (
              <button key={hex} type="button" className={`seat-swatch${selected ? ' on' : ''}`} style={{ '--sw': sw.main, '--sw-light': sw.light, '--sw-dark': sw.dark }} title={hex.toUpperCase()} aria-label={`Saved ${hex.toUpperCase()}`} onClick={() => pick(hex)} />
            );
          })}
        </div>
      )}
      <div className="paint-pop-foot">
        <button type="button" className="paint-chip" disabled={isClassic} onClick={() => pick(null)}>
          <span className="marble-dot mini" style={{ '--seat': classic.main, '--seat-light': classic.light }} />
          {classic.name}
        </button>
        {dev && (
          <button type="button" className={`paint-chip${current.rainbow ? ' on' : ''}`} onClick={() => pick('rainbow')}>
            <span className="marble-dot mini rainbow" />
            {t('Rainbow')}
          </button>
        )}
        {owner || dev ? (
          <label className={`paint-chip hex${current.custom ? ' on' : ''}`} title={t('Pick any colour')}>
            <span className="marble-dot mini" style={{ '--seat': current.main, '--seat-light': current.light }} />
            {current.custom ? current.main.toUpperCase() : t('Custom')}
            <HexInput value={current.main} onCommit={(hex) => pick(hex)} aria-label={t('Custom colour')} />
          </label>
        ) : (
          <span className="paint-chip locked" title={t('Custom colours come with the Painter Pack')}>
            <Lock />
            {t('Custom')}
          </span>
        )}
      </div>
      {note && <p className="paint-note">{note}</p>}
    </div>,
    document.body
  );
}

function LobbyChat({ open, onOpen, onClose, entries, unread, isMine, onSend }) {
  const t = useT();
  const titleId = useId();
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    const trigger = triggerRef.current;
    dialog.showModal();
    dialog.querySelector('input').focus();
    return () => {
      dialog.close();
      trigger.focus();
    };
  }, [open]);
  const label = unread ? `${t('Chat')} · ${t(unread === 1 ? '{count} unread message' : '{count} unread messages', { count: unread })}` : t('Chat');
  return (
    <>
      <button ref={triggerRef} type="button" className="icon-btn lobby-chat-button" aria-label={label} aria-haspopup="dialog" title={t('Chat')} onClick={onOpen}>
        <Chat />
        {unread > 0 && <span className="unread" aria-hidden="true">{unread}</span>}
      </button>
      {createPortal(
        <dialog ref={dialogRef} className="modal-backdrop lobby-chat-backdrop" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
          <div className="panel modal lobby-chat-panel" data-fit-self>
            <div className="modal-head">
              <h2 id={titleId}>{t('Chat')}</h2>
              <button type="button" className="icon-close" aria-label={t('Close')} onClick={onClose}><Close /></button>
            </div>
            <Feed entries={entries} isMine={isMine} onSend={onSend} docked />
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}

export default function Lobby({ room, playerId, isAdmin, onAction, onLeave, onTables, vcTableCount = 0, onReport, onPlayerStats, underSeats, renderRules, initialChatSeenAt }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [swapFrom, setSwapFrom] = useState(null);
  const [paint, setPaint] = useState(null);
  const closePaint = useCallback(() => setPaint(null), []);
  const [busy, setBusy] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSeenAt, setChatSeenAt] = useState(() => initialChatSeenAt ?? Date.now());
  const shortLandscape = useMedia(SHORT_LOBBY);
  const phonePortrait = useMedia('(max-width: 620px) and (orientation: portrait)');
  const compactChat = phonePortrait || (shortLandscape && !room.activity);
  const closeChat = useCallback(() => {
    setChatOpen(false);
    setChatSeenAt(Date.now());
  }, []);
  useEffect(() => {
    if (!compactChat && chatOpen) closeChat();
  }, [compactChat, chatOpen, closeChat]);
  const [screenRef, panelRef] = useFitPanel(room.activity, room, { reserveBar: true, bottom: 100 });
  const events = useSeatEvents(room, playerId);
  const liveColors = useRainbow(SEATS.map((s) => room.colors?.[s] || room.seats[s]?.color || SEAT_COLORS[s]));
  const act = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const isHost = room.hostId === playerId;
  const mySeat = room.seats.findIndex((p) => p?.id === playerId);
  const spectator = mySeat === -1;
  const seated = room.seats.filter(Boolean).length;
  const offered = room.swapOffers?.find((offer) => offer.fromId === playerId);
  const incoming = room.swapOffers?.filter((offer) => offer.toId === playerId) || [];
  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${room.code}`;
  const chatEntries = [...(room.chat || [])].reverse();
  const isMine = (entry) => (entry.from ? entry.from === playerId : entry.seat === mySeat);
  const unread = (compactChat ? chatOpen : feedOpen) ? 0 : chatEntries.filter((entry) => entry.chat && !isMine(entry) && entry.t > chatSeenAt).length;
  const sendChat = (text, channel) => onAction('game:chat', { text, channel });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      ask({
        title: 'Copy this invite link',
        body: <input className="dialog-input" readOnly value={inviteUrl} autoFocus onFocus={(e) => e.target.select()} aria-label={t('Invite link')} />,
        confirm: 'Done',
        cancel: null,
      });
    }
  };

  const variantTip = (id) =>
    id === 'blitz'
      ? t('Blitz: 3 marbles, smaller board, about a third of the time. Pays 60%.')
      : t('Classic: 5 marbles, full board, full rewards.');

  const teamsTip = (isTeams) => {
    if (!isTeams) return t('Every player for themselves.');
    if (seated === 4) {
      const c = (i) => t(((room.colorMode !== 'classic' && (room.colors?.[i] || room.seats[i]?.color)) || SEAT_COLORS[i]).name);
      return t('Partners sit across from each other: {a} & {b} vs {c} & {d}.', { a: c(0), b: c(2), c: c(1), d: c(3) });
    }
    return t("Teams need all 4 seats filled, otherwise it's free-for-all.");
  };

  const rulesControls = (
    <>
      <div className="mode-picker" role="radiogroup" aria-label={t('Board variant')}>
        {Object.values(BOARDS).map((spec) => (
          <button
            key={spec.id}
            role="radio"
            aria-checked={(room.variant || 'classic') === spec.id}
            className={`mode-option${(room.variant || 'classic') === spec.id ? ' on' : ''}`}
            data-tip={variantTip(spec.id)}
            aria-disabled={!isHost || undefined}
            onClick={() => isHost && (room.variant || 'classic') !== spec.id && onAction('lobby:variant', { variant: spec.id })}
          >
            {t(spec.label)}
          </button>
        ))}
      </div>
      <div className="mode-picker" role="radiogroup" aria-label={t('Game mode')}>
        {[
          [false, 'Free-for-all'],
          [true, 'Teams 2v2'],
        ].map(([value, label]) => (
          <button
            key={label}
            role="radio"
            aria-checked={room.teams === value}
            className={`mode-option${room.teams === value ? ' on' : ''}`}
            data-tip={teamsTip(value)}
            aria-disabled={!isHost || undefined}
            onClick={() => isHost && room.teams !== value && onAction('lobby:teams', { teams: value })}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <TurnTimer seconds={room.turnSeconds === undefined ? 30 : room.turnSeconds} isHost={isHost} commitOnRelease={!!renderRules} onChange={(seconds) => onAction('lobby:turnTime', { seconds })} />
    </>
  );

  return (
    <div ref={screenRef} className={`screen${room.activity ? ' activity-lobby-screen' : ''}`}>
      {/* Outside the panel: its backdrop-filter would otherwise trap this fixed overlay inside it */}
      <div className="lobby-events" aria-live="polite">
        {events.map((e) => (
          <span key={e.id} className={`lobby-event${e.joined ? ' joined' : ''}`}>
            {e.text}
          </span>
        ))}
      </div>
      <div ref={panelRef} className={`panel lobby${room.activity ? ' activity-lobby' : ''}`}>
        <div className="lobby-table">
        {room.activity ? (
          <div className="lobby-head">
            <div>
              <div className="kicker">{t('Discord table')}</div>
              <div className="room-code small">{t('Voice channel')}</div>
            </div>
          </div>
        ) : (
          <div className="lobby-head">
            <div>
              <div className="kicker">{t('Room code')}</div>
              <div className="room-code">{room.code}</div>
            </div>
            <button className="btn secondary" onClick={copy}>
              <Copy /> {copied ? t('Copied!') : t('Invite link')}
            </button>
          </div>
        )}

        {offered && (
          <div className="lobby-notice">
            {t('Swap offered to {name}. Waiting for their answer.', { name: room.seats[offered.to]?.name })}
            <button className="btn tiny ghost" onClick={() => onAction('lobby:cancelSwap')}>{t('Cancel')}</button>
          </div>
        )}
        {incoming.map((offer) => {
          const toCol = room.colors?.[offer.to] || room.seats[offer.to]?.color || SEAT_COLORS[offer.to];
          const fromCol = room.colors?.[offer.from] || room.seats[offer.from]?.color || SEAT_COLORS[offer.from];
          return (
            <div key={offer.fromId} className="lobby-notice">
              {t('{name} wants to trade your {to} seat for {from}.', { name: room.seats[offer.from]?.name, to: t(toCol.name), from: t(fromCol.name) })}
              <button className="btn tiny secondary" onClick={() => onAction('lobby:respondSwap', { fromId: offer.fromId, accept: true })}>{t('Accept')}</button>
              <button className="btn tiny ghost" onClick={() => onAction('lobby:respondSwap', { fromId: offer.fromId, accept: false })}>{t('Decline')}</button>
            </div>
          );
        })}
        <div className="seats">
          {SEATS.map((s) => {
            const p = room.seats[s];
            const color = liveColors[s];
            const mine = p && p.id === playerId;
            const viewable = p && !p.isBot && p.userId && !mine && onPlayerStats;
            const canPaint = isAdmin || (mine && !!room.painter?.on);
            const drawerOpen = canPaint && paint?.seat === s;
            const toggleColor = (e) => {
              sfx.click();
              const anchor = e.currentTarget.closest('.seat');
              setPaint((cur) => (cur?.seat === s ? null : { seat: s, anchor }));
            };
            return (
              <div
                key={s}
                className={`seat${p ? ' filled' : ''}${mine ? ' mine' : ''}${viewable ? ' viewable' : ''}${canPaint ? ' paintable' : ''}${drawerOpen ? ' color-open' : ''}`}
                style={{ '--seat': color.main, '--seat-light': color.light, ...(viewable ? { cursor: 'pointer' } : null) }}
                onClick={viewable ? (e) => !e.target.closest('button') && onPlayerStats(p) : undefined}
              >
                {canPaint ? (
                  <button type="button" className="seat-dot seat-dot-btn" onClick={toggleColor} title={mine ? t('Pick your colour') : `Paint ${p?.name || SEAT_COLORS[s].name}'s seat`} aria-label={mine ? t('Pick your colour') : `Paint ${p?.name || SEAT_COLORS[s].name}'s seat`} aria-expanded={drawerOpen}>
                    <span className="marble-dot" />
                    {p && p.id === room.hostId && <Crown />}
                  </button>
                ) : (
                  <span className="seat-dot">
                    <span className="marble-dot" />
                    {p && p.id === room.hostId && <Crown />}
                  </span>
                )}
                <div className="seat-info">
                  <div className="seat-color">
                    {canPaint ? (
                      <button type="button" className="seat-color-btn" onClick={toggleColor} aria-expanded={drawerOpen}>
                        <span>{t(color.name)}</span>
                        <span className="seat-color-caret" aria-hidden="true">▾</span>
                      </button>
                    ) : (
                      t(color.name)
                    )}
                    {room.teams && seated === 4 && <span className="seat-team"> · {t('Team {team}', { team: s % 2 === 0 ? 'A' : 'B' })}</span>}
                  </div>
                  {p ? (
                    <Nameplate plate={p.cosmetics?.nameplate} className="seat-name">
                      {p.level && <span className="level-badge small">{p.level}</span>}
                      <Marquee className="seat-name-text">{p.name}</Marquee>
                      <TagBadges tags={p.tags} badges={p.badges} small />
                      {p.isBot && <span className="badge">{t('bot')}</span>}
                      {!p.isBot && !p.connected && <span className="badge warn">{t('away')}</span>}
                    </Nameplate>
                  ) : (
                    <div className="seat-empty">{t('Empty seat')}</div>
                  )}
                </div>
                <div className="seat-actions">
                  {p && isAdmin && spectator && (
                    <button className="btn tiny secondary" onClick={() => {
                      if (swapFrom === null || swapFrom === s) setSwapFrom(swapFrom === s ? null : s);
                      else {
                        onAction('lobby:forceSwap', { fromSeat: swapFrom, seat: s });
                        setSwapFrom(null);
                      }
                    }}>
                      {swapFrom === s ? t('Cancel') : swapFrom === null ? 'Select seat' : 'Swap here'}
                    </button>
                  )}
                  {/* Bots don't need to agree: swap straight into their seat, or take it outright as a spectator */}
                  {p && p.isBot && !isAdmin && (
                    <button className="btn tiny secondary" onClick={() => onAction('lobby:takeBotSeat', { seat: s })}>
                      {t('Take seat')}
                    </button>
                  )}
                  {mine && (
                    <button className="btn tiny ghost" onClick={() => onAction('lobby:spectate')}>
                      {t('Spectate')}
                    </button>
                  )}
                  {p && !mine && mySeat >= 0 && (isAdmin || !p.isBot) && (
                    <button className="btn tiny secondary" onClick={() => onAction(isAdmin ? 'lobby:forceSwap' : 'lobby:offerSwap', { seat: s })} disabled={!isAdmin && offered?.to === s}>
                      {isAdmin ? t('Take seat') : t(offered?.to === s ? 'Offered' : 'Offer swap')}
                    </button>
                  )}
                  {p && isHost && p.isBot && (
                    <button className="btn tiny ghost" onClick={() => onAction('lobby:removeBot', { seat: s })}>
                      {t('Remove')}
                    </button>
                  )}
                  {!p && (
                    <>
                      <button className="btn tiny secondary" onClick={() => onAction('lobby:seat', { seat: s })}>
                        {t('Sit')}
                      </button>
                      {isHost && (
                        <button className="btn tiny ghost" onClick={() => onAction('lobby:addBot', { seat: s })}>
                          {t('+ Bot')}
                        </button>
                      )}
                    </>
                  )}
                </div>
                {drawerOpen && (
                  <SeatColorPopover
                    seat={s}
                    room={room}
                    anchor={paint.anchor}
                    owner={!!room.painter?.owners?.includes(s)}
                    dev={isAdmin && !mine}
                    onClose={closePaint}
                    onPick={(color, steal) => onAction(mine ? 'game:pickColor' : 'game:setColor', mine ? { color, steal } : { seat: s, color })}
                  />
                )}
              </div>
            );
          })}
        </div>

        {renderRules && renderRules(rulesControls)}
        {spectator && <p className="lobby-spectate-hint">{t("You're spectating. If a seat opens up before the game starts, tap Sit to join.")}{isAdmin && ' You can also pick two occupied seats to swap as Dev.'}</p>}
        {!!room.spectators?.length && <p className="lobby-spectators">{t('Spectating: {names}', { names: room.spectators.map((p) => p.name).join(', ') })}</p>}
        </div>
        <div className="lobby-controls">
        {!renderRules && (
          <>
            {rulesControls}
            {underSeats}
          </>
        )}

        <div className="lobby-controls-foot">
        {isHost && seated < 4 && (
          <button
            className="btn ghost block"
            disabled={busy}
            onClick={() =>
              act(async () => {
                for (const s of SEATS.filter((seat) => !room.seats[seat])) await onAction('lobby:addBot', { seat: s });
              })
            }
          >
            {t('Fill empty seats with bots')}
          </button>
        )}
        {isHost ? (
          <button
            className={`btn primary big block${seated >= 2 ? ' play-btn' : ''}`}
            aria-disabled={seated < 2 || busy || undefined}
            data-tip={seated < 2 ? t('You need at least 2 players. Invite a friend or add a bot.') : undefined}
            onClick={() => seated >= 2 && !busy && act(() => onAction('game:start'))}
          >
            {busy ? t('Starting…') : t('Start game')}
          </button>
        ) : (
          <div className="waiting">{spectator ? t('Watching this table. Waiting for the host to start…') : t('Waiting for the host to start…')}</div>
        )}

        <div className="row">
          {onTables && (
            <button className="btn link" onClick={onTables}>
              {vcTableCount > 1 ? `Tables (${vcTableCount})` : 'Tables'}
            </button>
          )}
          {onLeave ? (
            <button className="btn link" onClick={onLeave}>
              {t('Leave room')}
            </button>
          ) : spectator ? (
            !onTables && <span className="muted small-text">{t('Everyone in this voice channel joins this table.')}</span>
          ) : (
            <button className="btn link" onClick={() => onAction('lobby:spectate')}>
              {t('Spectate instead')}
            </button>
          )}
          <RulesButton className="btn link" />
        </div>
        </div>
        </div>
      </div>
      {compactChat ? (
        <LobbyChat entries={chatEntries} open={chatOpen} onOpen={() => setChatOpen(true)} onClose={closeChat} unread={unread} isMine={isMine} onSend={sendChat} />
      ) : (
        <Feed
          entries={chatEntries}
          open={feedOpen}
          onToggle={() => {
            setFeedOpen((o) => !o);
            setChatSeenAt(Date.now());
          }}
          unread={unread}
          isMine={isMine}
          onSend={sendChat}
          lifted
        />
      )}
      <div className="screen-foot">
        <button type="button" className="home-report" onClick={onReport} aria-label={t('Report & ideas')} title={t('Report a bug or suggest a feature')}>
          <Bug /> <span>{t('Report & ideas')}</span>
        </button>
        <Credit className="corner" />
      </div>
    </div>
  );
}
