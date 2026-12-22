import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SEAT_COLORS } from '../game/geometry';
import { COLOR_PALETTE } from '../game/colors';
import { useRainbow, useRainbowColor } from '../game/rainbow';
import HexInput from './HexInput';
import { coverFor, coveringTurn, handoffMs, homeCount, NO_MOVES_HOLD_MS, partnerOf, ROLL_REVEAL_MS, START_WHEEL_SPIN_MS } from '../game/moves';
import { sfx } from '../game/sound';
import { duckMusic } from '../game/music';
import { RulesModal } from './Rules';
import Confetti from './Confetti';
import { Help, Camera, Exit, DieIcon, Chat, Smiley, Eye, BoardIcon, Coffee, Dots, Close, Gear } from './Icons';
import HudSheet from './HudSheet';
import WellspringName from './WellspringName';
import useMedia, { PHONE_QUERY, TABLET_HUD_QUERY, TABLET_PLATES_QUERY, WIDE_RESULTS_QUERY } from './useMedia';
import { REACTIONS, REACTION_BY_KEY, computeAwards } from '../game/fun';
import { BOXES, ITEMS, TAGS, skinKey, itemsForSlot, cosmeticsOf, emotesOf, emoteFor, ALL_EMOTES } from '../game/catalog';
import { warmBoardSkin } from '../game/skinWarm';
import { Coins, Coin, EmoteGlyph, ItemThumb, TagBadge, TagBadges, shownTags, visibleTags } from './Economy';
import ChipName from './ChipName';
import { SettingsButton, SettingsModal } from './Settings';
import { ask } from './Dialog';
import { useSettings, updateSettings, getSettings } from '../game/settings';
import { useT } from '../i18n';
import useFitPanel from './useFitPanel';
import Feed from './Feed';
import { AimBanner, BITS, HitOverlay, HitTab, useMarblePick } from './Hit';
import { StuntOverlay } from './Stunt';
import { ThankTab } from './Thanks';

const BOX_PRICE = BOXES[0].price;

function useAnnouncements(game, mySeat, nameOf, local = false, masked = false) {
  const t = useT();
  const [items, setItems] = useState([]);
  const prev = useRef(null);
  const latest = useRef(game);
  latest.current = game;
  const timers = useRef([]);
  const busyUntil = useRef(0);
  const placed = game.placements?.length || 0;
  const localPlacement = useRef({ game, placed });

  const push = useCallback((title, sub, tone = 'info', delay = 0, sound = null, stillValid = null) => {
    const fire = () => {
      if (stillValid && !stillValid(latest.current)) return;
      const wait = busyUntil.current - Date.now();
      if (wait > 0) {
        timers.current.push(setTimeout(fire, wait));
        return;
      }
      busyUntil.current = Date.now() + 1900 + 250;
      const id = `${Date.now()}-${Math.random()}`;
      setItems((list) => [...list.slice(-1), { id, title, sub, tone }]);
      if (sound) sound();
      const t2 = setTimeout(() => setItems((list) => list.filter((i) => i.id !== id)), 1900);
      timers.current.push(t2);
    };
    timers.current.push(setTimeout(fire, delay));
  }, []);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    const previous = localPlacement.current;
    localPlacement.current = { game, placed };
    if (!local || previous.game !== game || placed <= previous.placed) return;
    const seat = game.lastMove?.seat;
    const rank = game.placements.indexOf(seat) + 1;
    if (rank > previous.placed) push(t('{name} placed #{rank}', { name: nameOf(seat), rank }));
  }, [game, placed, local, nameOf, push, t]);

  useEffect(() => {
    const p = prev.current;
    prev.current = game;
    if (!p) return;
    const diceBit = (game.stunts || []).find((s) => s.kind === 'dice' && !s.cut);
    if (diceBit && !(p.stunts || []).some((s) => s.id === diceBit.id)) {
      if (diceBit.seat === mySeat) push(t('{count} dice!', { count: diceBit.dice?.length || 50 }), t('Burn them move by move'), 'gold', ROLL_REVEAL_MS, sfx.six);
      else push(t('{name} rolled a {die}!', { name: nameOf(diceBit.seat), die: diceTotal(diceBit) }), t('Totally normal roll'), 'gold', ROLL_REVEAL_MS, sfx.six);
    }
    const roll = game.lastRoll;
    if (!diceBit && roll && roll.t !== p.lastRoll?.t && (!p.lastRoll?.t || roll.t > p.lastRoll.t) && (roll.seat === mySeat || (local && (roll.noMoves || roll.rule)))) {
      if (roll.rule === 'speeding' || roll.rule === 'pitySpawn') {
        push(t(roll.rule === 'speeding' ? 'Speeding' : 'Pity spawn'), t('{name} is up next', { name: nameOf(game.turn) }), 'muted', ROLL_REVEAL_MS);
      } else if (roll.noMoves) push(t('No moves'), t(local ? '{name} rolled a {die}' : 'with a {die}', { name: nameOf(roll.seat), die: roll.die }) + (roll.die === 6 ? `, ${t('roll again!')}` : ''), 'muted', ROLL_REVEAL_MS);
      else if (roll.die === 6) push(t('Six!'), t('Move, then roll again'), 'gold', ROLL_REVEAL_MS, sfx.six);
    }
    const mv = game.lastMove;
    if (mv && mv.t !== p.lastMove?.t && (!p.lastMove?.t || mv.t > p.lastMove.t)) {
      const hopMs = (mv.path?.length || 1) * 190;
      if (mv.capture) {
        const mine = mv.seat === mySeat;
        const victim = mv.capture.seat === mySeat;
        push(t(mine ? 'Captured!' : victim ? 'Ouch!' : 'Capture!'), t(victim ? '{name} sent your marble home' : "{name} sent {other}'s marble home", { name: nameOf(mv.seat), other: nameOf(mv.capture.seat) }), victim ? 'bad' : 'hot', hopMs);
      } else if (mv.kind === 'enterCenter' && mv.seat === mySeat) push(t('Shortcut!'), t('Roll a 1 or 6 to jump out'), 'gold', hopMs, sfx.pop);
      if (mv.to.zone === 'home' && mv.from.zone !== 'home') setTimeout(sfx.home, hopMs + 50);
      else if (mv.kind === 'enter') sfx.pop();
    }
    if (!masked && game.phase === 'roll' && game.turn === mySeat && (p.turn !== mySeat || p.phase === 'over')) {
      const rollKey = game.lastRoll?.t;
      const justRolled = roll && roll.t !== p.lastRoll?.t;
      const justMoved = mv && mv.t !== p.lastMove?.t;
      const delay = justRolled ? ROLL_REVEAL_MS + (local ? NO_MOVES_HOLD_MS : 150) : justMoved ? (local ? handoffMs(mv) : 600) : 0;
      push(local ? t("{name}'s turn!", { name: nameOf(game.turn) }) : t('Your turn!'), t('Roll the dice'), 'turn', delay, sfx.turn, (g) => g.phase === 'roll' && g.turn === mySeat && g.lastRoll?.t === rollKey);
    }
    if (game.phase === 'over' && p.phase !== 'over' && mySeat >= 0) {
      setTimeout(() => {
        duckMusic(3500);
        (game.winners.includes(mySeat) ? sfx.win : sfx.lose)();
      }, 1200);
    }
  }, [game, mySeat, nameOf, push, local, masked, t]);

  return items;
}

const diceTotal = (bit) => (bit.dice || []).reduce((sum, d) => sum + d.die, 0);

function statusFor({ t, game, seats, mySeat, nameOf, rollPending, startPending, local = false, stuck = false, handoff = false, table = false, paused = false, isAdmin = false, touchRoll = false }) {
  if (startPending) {
    return game.pick.reason === 'wheel' ? { title: t('Who starts?'), sub: t('The wheel decides the first roll') } : { title: t(game.pick.seat === mySeat ? '{name} start' : '{name} starts', { name: nameOf(game.pick.seat) }), sub: t("Winner's privilege: first roll and their board") };
  }
  const diceBit = (game.stunts || []).find((s) => s.kind === 'dice' && !s.cut);
  if (rollPending) {
    const roller = game.lastRoll.seat;
    const count = diceBit?.dice?.length;
    return {
      title: roller === mySeat ? (count ? t('Rolling {count} dice…', { count }) : t('Rolling…')) : t('{name} is rolling…', { name: nameOf(roller) }),
      sub: t('Fingers crossed…'),
    };
  }
  if (diceBit) {
    const left = (diceBit.dice || []).filter((d) => !d.burned).length;
    const mine = game.turn === mySeat || (isAdmin && mySeat < 0);
    if (mine) {
      return game.legalMoves?.length
        ? { title: t(left === 1 ? 'You rolled a {die} · {count} die left' : 'You rolled a {die} · {count} dice left', { die: game.die, count: left }), sub: t('Pick a glowing marble to burn a die, or cut the bit') }
        : { title: left ? t(left === 1 ? 'No moves left ({count} die on the table)' : 'No moves left ({count} dice on the table)', { count: left }) : t('All dice burned!'), sub: t('Cut the bit to put the board back') };
    }
    return { title: t('{name} rolled a {die}!', { name: nameOf(diceBit.seat), die: diceTotal(diceBit) }), sub: game.legalMoves?.length ? t('Burning a {die}…', { die: game.die }) : t('Out of moves…') };
  }
  if (stuck) {
    const { seat, die, rule } = game.lastRoll;
    if (rule === 'speeding') return { title: t('Speeding'), sub: t('{name} is up next', { name: nameOf(game.turn) }) };
    return { title: t('No moves with a {die}', { die }), sub: die === 6 ? t('{name} rolls again', { name: nameOf(seat) }) : t('{name} is up next', { name: nameOf(game.turn) }) };
  }
  if (handoff) return { title: t('{name} is up next', { name: nameOf(game.turn) }), sub: t(table ? 'Get ready to roll' : 'Pass the device along') };
  if (game.phase === 'over') return { title: t('Game over'), sub: t('{name} won', { name: game.winners.map(nameOf).join(' & ') }) };
  const turn = game.turn;
  const name = nameOf(turn);
  const die = game.die;
  const helping = game.mode === 'teams' && game.marbles[turn].length > 0 && homeCount(game.marbles[turn]) === game.marbles[turn].length;
  const helpText = helping ? ` · ${t("moving {name}'s marbles", { name: nameOf(partnerOf(turn)) })}` : '';
  const rollPrompt = t(touchRoll ? 'Tap the board or hit Roll' : 'Roll the dice');
  if (local && !seats[turn]?.isBot) {
    return game.phase === 'roll' ? { title: t("{name}'s turn", { name }), sub: rollPrompt + helpText } : { title: t('{name} rolled a {die}', { name, die }), sub: t('Pick a glowing marble') + helpText };
  }
  if (paused) return { title: t('Game paused'), sub: t('Everyone stepped away. Waiting for someone to come back…') };
  if (coveringTurn(game, seats, mySeat)) {
    const partner = seats[turn]?.name || t('your partner');
    return game.phase === 'roll'
      ? { title: t('Play for {name}', { name: partner }), sub: t('They stepped away, so roll for them') }
      : { title: t('You rolled a {die} for {name}', { die, name: partner }), sub: t('Pick one of their glowing marbles') };
  }
  if (turn === mySeat) {
    if (seats[mySeat]?.away) {
      const cover = coverFor(game, seats, mySeat);
      return { title: t('Your turn (you stepped away)'), sub: cover ? t("{name} is playing for you. Hit I'm back or roll to take over.", { name: cover.name }) : t("The bot's got it. Hit I'm back or roll to take over.") };
    }
    if (seats[mySeat]?.idle) return { title: t('Your turn!'), sub: t("You ran out of time, so we've been playing for you. Make a move to take back over.") };
    return game.phase === 'roll'
      ? { title: t('Your turn!'), sub: rollPrompt + helpText }
      : { title: t('You rolled a {die}', { die }), sub: t('Pick a glowing marble') + helpText + (FINE_POINTER ? ` ${t('(or 1-{count} / Tab, then Enter)', { count: game.spec?.marbles || 5 })}` : '') };
  }
  const p = seats[turn];
  if (p?.away && !p.isBot) {
    return { title: t('{name} stepped away', { name }), sub: coverFor(game, seats, turn) ? t(partnerOf(turn) === mySeat ? '{name} are playing for them…' : '{name} is playing for them…', { name: nameOf(partnerOf(turn)) }) : t('A bot is playing for them…') };
  }
  if (isAway(p)) return { title: t('{name} is away', { name }), sub: t(p.connected ? 'Playing for them until they’re back…' : p.coverGrace > 0 ? 'A bot will cover for them if they don’t reconnect…' : 'The bot is playing for them…') };
  return game.phase === 'roll'
    ? { title: t("{name}'s turn", { name }), sub: t('Rolling…') + helpText }
    : { title: t('{name} rolled a {die}', { name, die }), sub: t('Thinking…') + helpText };
}

export const StartWheel = React.memo(function StartWheel({ contenders, palette, target, spun, landed, elapsedAtMount }) {
  const slice = 360 / contenders.length;
  const stops = contenders.map((s, i) => `${palette[s]?.rainbow ? 'transparent' : (palette[s] || SEAT_COLORS[s]).main} ${i * slice}deg ${(i + 1) * slice}deg`).join(', ');
  const delay = useRef(`-${Date.now() % 10000}ms`).current;
  return (
    <div className="start-wheel-wrap">
      <span className="start-wheel-pointer" />
      <div className="start-wheel" aria-hidden="true" style={{ background: `conic-gradient(${stops})`, transform: `rotate(${spun ? target : 0}deg)`, transition: spun && !landed ? `transform ${Math.max(0, START_WHEEL_SPIN_MS - elapsedAtMount)}ms cubic-bezier(0.2, 0.45, 0.22, 1)` : 'none' }}>
        {contenders.map((s, i) => palette[s]?.rainbow && <span key={s} className="start-wheel-rainbow" style={{ maskImage: `conic-gradient(transparent 0deg ${i * slice}deg, #000 ${i * slice}deg ${(i + 1) * slice}deg, transparent ${(i + 1) * slice}deg 360deg)`, animationDelay: delay }} />)}
      </div>
      <span className="start-wheel-hub" />
    </div>
  );
});

function StartCard({ color: base, children }) {
  const color = useRainbowColor(base);
  return <div className="start-card" style={{ '--seat': color.main, '--seat-light': color.light }}>{children}</div>;
}

function StartIntro({ game, seats, mySeat, nameOf, onDismiss }) {
  const t = useT();
  const { pick } = game;
  const wheel = pick.reason === 'wheel';
  const elapsedAtMount = useRef(Date.now() - pick.t).current;
  const [spun, setSpun] = useState(elapsedAtMount >= START_WHEEL_SPIN_MS);
  const [landed, setLanded] = useState(!wheel || elapsedAtMount >= START_WHEEL_SPIN_MS);
  const contenders = game.active;
  const slice = 360 / contenders.length;
  const index = contenders.indexOf(pick.seat);
  // The pointer sits at the top; land in the middle of the starter's slice after a few full turns, with a deterministic wobble
  const wobble = ((pick.t % 1000) / 1000 - 0.5) * slice * 0.6;
  const target = 360 * 5 - (index * slice + slice / 2) + wobble;

  useEffect(() => {
    if (!wheel || elapsedAtMount >= START_WHEEL_SPIN_MS) return undefined;
    const spin = requestAnimationFrame(() => setSpun(true));
    const elapsed = Date.now() - pick.t;
    const land = setTimeout(() => {
      setLanded(true);
      sfx.pop();
    }, Math.max(0, START_WHEEL_SPIN_MS - elapsed));
    return () => {
      cancelAnimationFrame(spin);
      clearTimeout(land);
    };
  }, [wheel, pick.t, elapsedAtMount]);

  const palette = game.colors || SEAT_COLORS;
  const color = palette[pick.seat] || SEAT_COLORS[pick.seat];
  const starter = nameOf(pick.seat);
  const boardSeat = game.boardSeat ?? pick.seat;
  const board = seats[boardSeat]?.cosmetics?.board;
  return (
    <div className={`start-intro${landed ? ' landed' : ''}`} aria-live="polite">
      {wheel && <StartWheel contenders={contenders} palette={palette} target={target} spun={spun} landed={landed} elapsedAtMount={elapsedAtMount} />}
      <StartCard color={color}>
        <div className="start-kicker">{t(wheel ? (landed ? 'The wheel says' : 'Who starts?') : 'Champion starts')}</div>
        <div className="start-name">
          <span className={`marble-dot${color.rainbow ? ' rainbow' : ''}`} />
          {landed ? t(pick.seat === mySeat ? 'You start!' : '{name} starts!', { name: starter }) : t('Spinning…')}
        </div>
        {landed && <div className="start-sub">{t(boardSeat === mySeat ? 'Playing on your board' : "Playing on {name}'s board", { name: nameOf(boardSeat) })}{ITEMS[board] ? ` · ${ITEMS[board].name}` : ''}</div>}
        {landed && <button type="button" className="btn secondary start-continue" onClick={onDismiss}>{t('Continue')}</button>}
      </StartCard>
    </div>
  );
}

const FINE_POINTER = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;
const APP_TITLE = document.title || 'Marralhinha Online';
const isAway = (p) => !!p && !p.isBot && (!p.connected || p.idle || p.away);
const TABLE_SIDES = ['bottom', 'right', 'top', 'left'];
const PORTRAIT_QUERY = '(orientation: portrait)';
const ROTATE_KEY = 'marralhinha:rotateHint';

// Shown once per device: a portrait phone game gets a nudge toward the roomier landscape layout
function RotateHint() {
  const t = useT();
  const [show, setShow] = useState(() => {
    try {
      return !localStorage.getItem(ROTATE_KEY);
    } catch {
      return false;
    }
  });
  const dismiss = useCallback(() => {
    setShow(false);
    try {
      localStorage.setItem(ROTATE_KEY, '1');
    } catch {}
  }, []);
  useEffect(() => {
    if (!show) return undefined;
    const t = setTimeout(dismiss, 8000);
    return () => clearTimeout(t);
  }, [show, dismiss]);
  if (!show) return null;
  return (
    <button type="button" className="rotate-hint" onClick={dismiss} aria-label={t('Turn your phone sideways for a bigger board. Tap to dismiss.')}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="7" y="3" width="10" height="16" rx="2" />
        <path d="M3 14a8 8 0 0 0 6 7M21 10a8 8 0 0 0-6-7" />
      </svg>
      <span>{t('Turn sideways for a bigger board')}</span>
      <Close />
    </button>
  );
}

// Speech bubbles live in <body> and follow their chip every frame, so the scrolling (clipped) mobile
// player bar can't hide them. Chat bubbles are capped to the chip's width so neighbours never overlap.
function Bubble({ anchor, className, style, fit = false, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    let frame;
    // Reads first, then only the writes that actually changed, so a settled bubble never forces a reflow
    const last = { width: null, left: null, top: null };
    const place = () => {
      const chip = anchor.current;
      const el = ref.current;
      if (chip && el) {
        const r = chip.getBoundingClientRect();
        if (fit && r.width !== last.width) el.style.maxWidth = `${(last.width = r.width)}px`;
        const half = el.offsetWidth / 2;
        const left = Math.min(Math.max(r.left + r.width / 2, half + 8), window.innerWidth - half - 8);
        const top = r.bottom + 12;
        if (left !== last.left) el.style.left = `${(last.left = left)}px`;
        if (top !== last.top) el.style.top = `${(last.top = top)}px`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [anchor, fit]);
  return createPortal(
    <div ref={ref} className={`${className} floating`} style={style}>
      {children}
    </div>,
    document.body
  );
}

// Ring around the avatar that drains over the room's turn time and turns red for the final 5s
function TurnClock({ deadline, total }) {
  const remaining = useRef(Math.max(0, deadline - Date.now())).current;
  const from = (1 - Math.min(1, remaining / total)) * 100;
  return (
    <svg
      className="turn-clock"
      viewBox="0 0 40 40"
      aria-hidden="true"
      style={{ '--from': from, '--dur': `${Math.min(remaining, total)}ms`, '--delay': `${Math.max(0, remaining - total)}ms`, '--urgent': `${Math.max(0, remaining - 5000)}ms` }}
    >
      <circle cx="20" cy="20" r="18.5" pathLength="100" />
    </svg>
  );
}

export function PlayerChip({ seat, player, game, activeSeat, mySeat, reaction, clock, viewing, onView, onStats, mini = false, fullPlate = false, pixel }) {
  const t = useT();
  const color = useRainbowColor(player?.color || game?.colors?.[seat] || SEAT_COLORS[seat]);
  const home = homeCount(game.marbles[seat]);
  const rank = (game.placements?.indexOf(seat) ?? -1) + 1;
  const isTurn = game.phase !== 'over' && activeSeat === seat;
  const sticker = reaction && REACTION_BY_KEY[reaction.key];
  const emote = reaction && !sticker && !reaction.text && emoteFor(player, reaction.key);
  const chipRef = useRef(null);
  const seatVars = { '--seat': color.main, '--seat-light': color.light, '--seat-dark': color.dark };
  const who = seat === mySeat ? 'your' : `${player?.name || color.name}'s`;
  const cosmetic = skinKey(player?.cosmetics?.nameplate) || 'basic';
  const staticName = fullPlate || cosmetic === 'christmas';
  const name = fullPlate ? player?.name || color.name : seat === mySeat ? 'You' : player?.name;
  const nameText = cosmetic === 'wellspring'
    ? <span className="chip-name-text"><WellspringName name={name} pixel={pixel} compact /></span>
    : <span className="chip-name-text">{name}</span>;
  const tags = player?.isBot ? [] : player?.badges ? visibleTags(player.badges) : shownTags(player?.tags);
  const tagNames = tags.map(tag => TAGS[tag].label).join(', ');
  const status = [
    player?.isBot && <span className="badge" key="bot">{t('bot')}</span>,
    isAway(player) && <span className="badge warn" key="away">{player.away ? t('brb') : t('away')}</span>,
  ].filter(Boolean);
  const badges = (
    <>
      <TagBadges badges={tags} small />
      {status}
    </>
  );
  const pips = (
    <div className="pips" aria-label={`${home} of ${game.marbles[seat].length} marbles home`}>
      {game.marbles[seat].map((_, i) => <span key={i} className={i < home ? 'on' : ''} />)}
    </div>
  );
  return (
    <div
      ref={chipRef}
      role="button"
      tabIndex={0}
      title={`View the board from ${who} side${onStats ? ' · right-click for stats' : ''}${tagNames ? ` · ${tagNames}` : ''}`}
      aria-label={`View the board from ${who} side${tagNames ? ` · ${tagNames}` : ''}`}
      aria-pressed={viewing}
      onClick={onView}
      onContextMenu={
        onStats
          ? (e) => {
              e.preventDefault();
              onStats();
            }
          : undefined
      }
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onView && (e.preventDefault(), e.stopPropagation(), onView())}
      className={`chip plate plate-${cosmetic}${isTurn ? ' turn' : ''}${seat === mySeat ? ' me' : ''}${isAway(player) ? ' away' : ''}${viewing ? ' viewing' : ''}${mini ? ' mini' : ''}`}
      style={seatVars}
    >
      {sticker && (
        <Bubble key={reaction.id} anchor={chipRef} className="bubble" style={{ ...seatVars, '--sticker': sticker.color, '--tilt': `${sticker.tilt}deg` }}>
          {sticker.label}
        </Bubble>
      )}
      {emote && (
        <Bubble key={reaction.id} anchor={chipRef} className="bubble emote" style={seatVars}>
          <EmoteGlyph emote={emote} />
        </Bubble>
      )}
      {reaction?.text && (
        <Bubble key={reaction.id} anchor={chipRef} fit className={`bubble chat${reaction.team ? ' team' : ''}`} style={{ ...seatVars, '--sticker': reaction.team ? '#e6f4ff' : '#fff6e8', '--tilt': '0deg' }}>
          {reaction.text}
        </Bubble>
      )}
      <span className="avatar">
        {clock && <TurnClock key={`${clock.key}:${clock.deadline}`} deadline={clock.deadline} total={clock.total} />}
        {(player?.name || '?').slice(0, 1).toUpperCase()}
        {player?.avatar && <img className="avatar-img" src={player.avatar} alt="" draggable={false} onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
        {!!rank && <span className="chip-placement">#{rank}</span>}
        {player?.level && <span className="avatar-level">{player.level}</span>}
      </span>
      <div className="chip-body">
        <div className="chip-size" aria-hidden="true">
          <div className="chip-name">
            {nameText}
            {!staticName && badges}
          </div>
          {staticName ? <div className="nameplate-detail">{pips}{badges}</div> : pips}
        </div>
        <div className="chip-content">
          <ChipName name={nameText} label={name} status={status} tags={tags} compactName={cosmetic === 'wellspring'} />
          {pips}
        </div>
      </div>
    </div>
  );
}

// Dev-only: swap the whole table's board, or force anyone's marble, dice and kill effect skins mid-game
const TROLL_SLOTS = { marble: 'marbles', dice: 'dice', fx: 'kill effect', trail: 'move trail' };
export function BoardPicker({ current, seats, colors, onPick, onSkin, onColor, game, mySeat = -1, onShoot, onUnshoot, onStunt, onBitStart, thankPlayers, startOpen = false }) {
  const t = useT();
  const [open, setOpen] = useState(startOpen);
  const [tab, setTab] = useState('board');
  const [edit, setEdit] = useState(null);
  const [bit, setBit] = useState(null);
  const [picks, setPicks] = useState(null);
  const liveColors = useRainbow([0, 1, 2, 3].map((s) => colors?.[s] || game?.colors?.[s] || seats?.[s]?.color || SEAT_COLORS[s]));
  const seatColor = (s) => liveColors[s];
  const reopen = (nextBit) => {
    setTab('bits');
    setBit(nextBit);
    setOpen(true);
  };
  const [aiming, startAim, cancelAim] = useMarblePick(
    game,
    (pick, key) => {
      if (key !== 'hit') return onStunt?.({ kind: key, ...pick });
      setPicks(pick);
      reopen('hit');
    },
    () => reopen(null)
  );
  const aimOnBoard = (key = 'hit') => {
    if (key === 'dice') setBit('dice');
    else {
      setOpen(false);
      startAim(key);
    }
    onBitStart?.();
  };
  const boards = itemsForSlot('board');
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const items = edit && edit.slot !== 'color' ? itemsForSlot(edit.slot) : [];
  const victim = edit && seats[edit.seat];
  const slotLabel = edit?.slot === 'color' ? 'colour' : TROLL_SLOTS[edit?.slot];
  const worn = victim && edit?.slot !== 'color' ? cosmeticsOf(victim)[edit.slot] : null;
  const pickTab = (key) => {
    setTab(key);
    setEdit(null);
    setBit(null);
  };
  return (
    <div className="board-picker">
      <button
        className="icon-btn"
        onClick={() => {
          cancelAim();
          setOpen((o) => !o);
        }}
        aria-label="Dev tools: board and skins"
        title="Dev tools: board and skins"
        aria-expanded={open}
      >
        <BoardIcon />
      </button>
      {aiming && (
        <AimBanner
          step={aiming}
          seats={seats}
          onCancel={() => {
            cancelAim();
            reopen(null);
          }}
        />
      )}
      {open &&
        createPortal(
          <div className={`board-picker-backdrop${tab === 'bits' && bit ? ' see-through' : ''}`} onClick={() => setOpen(false)}>
            <div className="board-picker-pop" role="dialog" aria-label="Dev tools" onClick={(e) => e.stopPropagation()}>
              <div className="dev-head">
                <h2>Dev tools</h2>
                <TagBadge tag="dev" small />
                <button className="icon-close" onClick={() => setOpen(false)} aria-label={t('Close')}>
                  <Close />
                </button>
              </div>
              <div className="admin-tabs" role="tablist">
                {[
                  ['board', 'Table board'],
                  ['dress', 'Dress the table'],
                  ...(game && onShoot ? [['bits', 'Bits']] : []),
                  ...(thankPlayers ? [['thanks', 'Say thanks']] : []),
                ].map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={tab === key} className={`board-tab${tab === key ? ' on' : ''}`} onClick={() => pickTab(key)}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="dev-body">
                {tab === 'thanks' && thankPlayers && <ThankTab players={thankPlayers} />}
                {tab === 'board' && (
                  <>
                    <div className="board-picker-grid">
                      {boards.map((b) => (
                        <button key={b.id} role="menuitemradio" aria-checked={current === b.id} className={`board-option${current === b.id ? ' on' : ''}`} onClick={() => onPick(b.id)} onPointerEnter={() => warmBoardSkin(b.id)} title={b.desc}>
                          <ItemThumb itemId={b.id} />
                          <span>{b.name}</span>
                        </button>
                      ))}
                    </div>
                    <button className="btn tiny ghost" onClick={() => onPick(null)}>
                      Back to the starter's board
                    </button>
                  </>
                )}
                {tab === 'bits' && !bit && (
                  <div className="bit-list">
                    {BITS.map((b) => (
                      <button key={b.key} className="bit-card" onClick={() => aimOnBoard(b.key)}>
                        <b>{b.name}</b>
                        <span>{b.desc}</span>
                      </button>
                    ))}
                  </div>
                )}
                {tab === 'bits' && bit === 'hit' && game && (
                  <>
                    <div className="board-picker-head">
                      <span>The hit</span>
                      <button className="btn tiny ghost" onClick={() => setBit(null)}>
                        {t('Back')}
                      </button>
                    </div>
                    <HitTab
                      key={JSON.stringify(picks)}
                      game={game}
                      seats={seats}
                      mySeat={mySeat}
                      initial={picks}
                      onRepick={() => aimOnBoard('hit')}
                      onShoot={(shot) => {
                        onShoot(shot);
                        setOpen(false);
                        setBit(null);
                        setPicks(null);
                      }}
                      onUnshoot={onUnshoot}
                    />
                  </>
                )}
                {tab === 'bits' && bit === 'dice' && game && (
                  <>
                    <div className="board-picker-head">
                      <span>Who eats the storm?</span>
                      <button className="btn tiny ghost" onClick={() => setBit(null)}>
                        {t('Back')}
                      </button>
                    </div>
                    <div className="bit-list duo">
                      {game.active.map((s) => (
                        <button
                          key={s}
                          className="bit-card"
                          onClick={() => {
                            onStunt?.({ kind: 'dice', seat: s });
                            setOpen(false);
                            setBit(null);
                          }}
                        >
                          <b style={{ color: seatColor(s).main }}>{seats[s]?.name || `Seat ${s + 1}`}</b>
                          <span>{game.armedDice?.seat === s ? 'Armed — click to disarm' : 'Storm hits on their next roll'}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {tab === 'dress' && edit && edit.slot === 'color' && (
                  <>
                    <div className="board-picker-head" style={{ '--seat': seatColor(edit.seat).main }}>
                      <span className="picker-victim">
                        {victim?.name}'s colour
                      </span>
                      <span className="troll-actions">
                        <button className="btn tiny ghost" onClick={() => setEdit(null)}>
                          {t('Back')}
                        </button>
                        <button className="btn tiny ghost" onClick={() => onColor?.({ seat: edit.seat, color: null })}>
                          Default ({SEAT_COLORS[edit.seat].name})
                        </button>
                      </span>
                    </div>
                    <div className="board-picker-grid">
                      {COLOR_PALETTE.map((sw) => {
                        const cur = seatColor(edit.seat);
                        const on = !cur.rainbow && cur.main.toLowerCase() === sw.main.toLowerCase();
                        return (
                          <button
                            key={sw.id}
                            role="menuitemradio"
                            aria-checked={on}
                            className={`board-option${on ? ' on' : ''}`}
                            onClick={() => onColor?.({ seat: edit.seat, color: sw.id })}
                            title={sw.name}
                          >
                            <span className="marble-dot" style={{ '--seat': sw.main, '--seat-light': sw.light }} />
                            <span>{sw.name}</span>
                          </button>
                        );
                      })}
                      <button
                        role="menuitemradio"
                        aria-checked={!!seatColor(edit.seat).rainbow}
                        className={`board-option${seatColor(edit.seat).rainbow ? ' on' : ''}`}
                        onClick={() => onColor?.({ seat: edit.seat, color: 'rainbow' })}
                        title={t('Rainbow')}
                      >
                        <span className="marble-dot rainbow" />
                        <span>{t('Rainbow')}</span>
                      </button>
                    </div>
                    <label className="dev-hex-picker">
                      <span className="marble-dot mini" style={{ '--seat': seatColor(edit.seat).main, '--seat-light': seatColor(edit.seat).light }} />
                      <span>Custom hex: <b>{seatColor(edit.seat).main.toUpperCase()}</b></span>
                      <HexInput value={seatColor(edit.seat).main} onCommit={(color) => onColor?.({ seat: edit.seat, color })} aria-label="Custom colour hex" />
                    </label>
                  </>
                )}
                {tab === 'dress' && edit && edit.slot !== 'color' && (
                  <>
                    <div className="board-picker-head" style={{ '--seat': seatColor(edit.seat).main }}>
                      <span className="picker-victim">
                        {victim?.name}'s {slotLabel}
                      </span>
                      <span className="troll-actions">
                        <button className="btn tiny ghost" onClick={() => setEdit(null)}>
                          {t('Back')}
                        </button>
                        <button className="btn tiny ghost" onClick={() => onSkin(edit.seat, edit.slot, null)}>
                          Their own {slotLabel}
                        </button>
                      </span>
                    </div>
                    <div className="board-picker-grid">
                      {items.map((b) => (
                        <button key={b.id} role="menuitemradio" aria-checked={worn === b.id} className={`board-option${worn === b.id ? ' on' : ''}`} onClick={() => onSkin(edit.seat, edit.slot, b.id)} title={b.desc}>
                          <ItemThumb itemId={b.id} seat={edit.seat} color={seatColor(edit.seat)} />
                          <span>{b.name}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {tab === 'dress' && !edit && (
                  <div className="troll-list">
                    {seats.map((p, s) =>
                      p ? (
                        <div className="troll-row" key={s} style={{ '--seat': seatColor(s).main }}>
                          <span className="troll-name">{p.name}</span>
                          <div className="troll-slots">
                            {onColor && (
                              <button className="troll-slot" aria-label={`${p.name}'s colour`} title={`${p.name}'s colour`} onClick={() => setEdit({ seat: s, slot: 'color' })}>
                                <span className="marble-dot" style={{ '--seat': seatColor(s).main, '--seat-light': seatColor(s).light }} />
                                <span className="troll-slot-info">
                                  <b>Colour</b>
                                  <span>{seatColor(s).name}</span>
                                </span>
                              </button>
                            )}
                            {Object.keys(TROLL_SLOTS).map((slot) => (
                              <button key={slot} className="troll-slot" aria-label={`${p.name}'s ${TROLL_SLOTS[slot]}`} title={`${p.name}'s ${TROLL_SLOTS[slot]}`} onClick={() => setEdit({ seat: s, slot })}>
                                <ItemThumb itemId={cosmeticsOf(p)[slot]} seat={s} color={seatColor(s)} />
                                <span className="troll-slot-info">
                                  <b>{TROLL_SLOTS[slot][0].toUpperCase() + TROLL_SLOTS[slot].slice(1)}</b>
                                  <span>{ITEMS[cosmeticsOf(p)[slot]]?.name || 'None'}</span>
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export const FLOAT_MS = 3000;

function Floater({ floater }) {
  const [spot] = useState(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const eye = document.querySelector('.spectators-btn')?.getBoundingClientRect();
    const minX = w * 0.75 + 28;
    const maxX = w - 32;
    const x = floater.spread || !eye ? minX + Math.random() * (maxX - minX) : eye.left + eye.width / 2;
    const y = eye ? eye.top : h - 90;
    return { x: Math.min(Math.max(x, minX), maxX), y, rise: Math.max(120, y - h * 0.5), sway: (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 10) };
  });
  const emote = emoteFor({ cosmetics: { emotes: floater.pack } }, floater.key);
  if (!emote) return null;
  return (
    <div className="floater" style={{ left: spot.x, top: spot.y, '--rise': `${spot.rise}px`, '--sway': `${spot.sway}px`, '--float': `${FLOAT_MS}ms` }}>
      <div className="floater-sway">
        <EmoteGlyph emote={emote} />
        <span className="floater-name">{floater.name}</span>
      </div>
    </div>
  );
}

function SpectatorFloaters({ floaters }) {
  if (!floaters.length) return null;
  return createPortal(
    <div className="floaters" aria-hidden="true">
      {floaters.map((f) => (
        <Floater key={f.id} floater={f} />
      ))}
    </div>,
    document.querySelector('.app') || document.body
  );
}

// Eye with a count when anyone is watching; hover, focus or tap lists who
function Spectators({ spectators, playerId }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const watching = spectators.filter((p) => p.connected);
  if (!watching.length) return null;
  const label = `${watching.length} spectating`;
  return (
    <div className={`spectators${open ? ' open' : ''}`} onMouseLeave={() => setOpen(false)}>
      <button type="button" className="icon-btn spectators-btn" onClick={() => setOpen((o) => !o)} onBlur={() => setOpen(false)} aria-label={`${label}: ${watching.map((p) => p.name).join(', ')}`} aria-expanded={open}>
        <Eye />
        <span className="spectators-count">{watching.length}</span>
      </button>
      <div className="spectators-pop" role="tooltip">
        <div className="spectators-title">{label}</div>
        {watching.map((p) => (
          <div key={p.id} className="spectators-name">
            {p.name}
            {p.id === playerId && <span className="muted"> {t('(you)')}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function RoomCode({ code }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      sfx.pop();
      setTimeout(() => setCopied(false), 1400);
    } catch {}
  };
  return (
    <button type="button" className={`room-pill${copied ? ' copied' : ''}`} onClick={copy} title={t('Copy room code')} aria-label={`Room code ${code}, click to copy`}>
      {copied ? t('Copied!') : code}
    </button>
  );
}

export function ReactionBar({ onReact, spam = false, emotes = [], inline = false, collapse = false, emotesOnly = false }) {
  const t = useT();
  const [panel, setPanel] = useState(inline ? (emotesOnly ? 'emotes' : 'chat') : null);
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (collapse && !inline) setPanel(null);
  }, [collapse, inline]);
  const send = (key, pack) => {
    if (cooling) return;
    onReact(key, pack);
    if (!spam && !inline) setPanel(null);
    setCooling(true);
    setTimeout(() => setCooling(false), spam ? 250 : 1200);
  };
  const toggle = (next) => setPanel((cur) => (cur === next && !inline ? null : next));
  const catalogEmotes = emotes.some((e) => e.pack);
  return (
    <div className={`reactions${panel ? ' open' : ''}${inline ? ' inline' : ''}`}>
      <div className="reactions-toggles">
        {!emotesOnly && (
          <button className={`icon-btn reactions-toggle${panel === 'chat' ? ' on' : ''}`} onClick={() => toggle('chat')} aria-label={t('Quick chat')} title={t('Quick chat')} aria-expanded={panel === 'chat'}>
            <Chat />
            {inline && <span>{t('Quick chat')}</span>}
          </button>
        )}
        <button className={`icon-btn reactions-toggle${panel === 'emotes' ? ' on' : ''}`} onClick={() => toggle('emotes')} aria-label={t('Emotes')} title={t('Emotes')} aria-expanded={panel === 'emotes'}>
          <Smiley />
          {inline && <span>{t('Emotes')}</span>}
        </button>
      </div>
      {panel === 'chat' && (
        <div className="stickers">
          {REACTIONS.map((r) => (
            <button key={r.key} className="sticker" disabled={cooling} title={r.hint} style={{ '--sticker': r.color, '--tilt': `${r.tilt}deg` }} onClick={() => send(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
      )}
      {panel === 'emotes' && (
        <div className={`stickers emote-stickers${catalogEmotes ? ' catalog' : ''}`}>
          {emotes.map((e) => (
            <button key={`${e.pack || 'equipped'}:${e.key}`} className="sticker emote" disabled={cooling} title={e.packName ? `${e.hint} · ${e.packName}` : e.hint} onClick={() => send(e.key, e.pack)}>
              <EmoteGlyph emote={e} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Final table: winners first, then by marbles home; each player's awards ride on their own row.
// Awards are shuffled once per mount so the pop-in order varies game to game but never mid-screen.
export function Standings({ game, seats, mySeat, onPlayerStats }) {
  const t = useT();
  const [awards] = useState(() => computeAwards(game));
  const won = (s) => !!game.winners?.includes(s);
  const order = game.placements ?? [...game.active].sort((a, b) => won(b) - won(a) || homeCount(game.marbles[b]) - homeCount(game.marbles[a]));
  return (
    <div className="win-players">
      {order.map((s, index) => {
        const p = seats[s];
        const human = p && !p.isBot && p.userId && s !== mySeat && onPlayerStats;
        const mine = awards.filter((a) => a.seat === s);
        const marbles = game.marbles[s] || [];
        const home = homeCount(marbles);
        const col = game.colors?.[s] || p?.color || SEAT_COLORS[s];
        return (
          <button
            key={s}
            type="button"
            className={`win-player${human ? '' : ' quiet'}${won(s) ? ' won' : ''}`}
            style={{ '--seat': col.main, '--seat-light': col.light, '--seat-dark': col.dark }}
            disabled={!human}
            onClick={() => human && onPlayerStats(p)}
            title={human ? `See ${p.name}'s stats` : undefined}
          >
            <span className="marble-dot" />
            <span className="win-player-main">
              <span className="win-player-head">
                <span className="win-player-name">{s === mySeat ? t('You') : p?.name || col.name}</span>
                <TagBadges tags={p?.tags} badges={p?.badges} small />
                {p?.isBot && <span className="badge">{t('bot')}</span>}
              </span>
              {mine.length > 0 && (
                <span className="win-player-awards">
                  {mine.map((a) => (
                    <span key={a.title} className="award-chip" title={a.blurb} style={{ '--i': awards.indexOf(a) }}>
                      <b>{a.value}</b>
                      {a.title}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className="win-player-side">
              {game.placements ? <span className="win-player-won">#{index + 1}</span> : won(s) && <span className="win-player-won">{t('won')}</span>}
              {marbles.length > 0 && (
                <span className="pips" aria-label={`${home} of ${marbles.length} marbles home`}>
                  {marbles.map((_, i) => (
                    <span key={i} className={i < home ? 'on' : ''} />
                  ))}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function PlacementNotice({ rank, reward, onWatch, onLeave }) {
  const t = useT();
  const ref = useRef(null);
  const title = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog ref={ref} className="modal-backdrop placement-backdrop" aria-labelledby={title} onCancel={(e) => { e.preventDefault(); onWatch(); }}>
      <div className="panel modal dialog">
        <h2 id={title}>{t('You placed #{rank}', { rank })}</h2>
        {reward && <p className="placement-payout">{t('{coins} Marbucks · {xp} XP', { coins: reward.total, xp: reward.xp })}</p>}
        <p className="dialog-message">{t('Your result is locked in. You can leave without losing your rewards.')}</p>
        <div className="dialog-actions">
          <button className="btn primary" onClick={onWatch}>{t('Keep watching')}</button>
          {onLeave && <button className="btn ghost" onClick={onLeave}>{t('Leave game')}</button>}
        </div>
      </div>
    </dialog>,
    document.body
  );
}

export function WinCard({ cardRef, activity = false, wide = false, local = false, game, seats, mySeat, nameOf, isHost, coins = 0, rematch = null, playerId = null, onAction, onShop, onLeave, onViewBoard, onPlayerStats }) {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  const reward = game.rewards?.[mySeat];
  const iWon = !local && !!game.winners?.includes(mySeat);
  const chests = Math.floor(coins / BOX_PRICE);
  const title = iWon ? t(game.winners.length > 1 ? 'You and your partner win!' : 'You win!') : t(game.winners.length === 1 ? '{name} wins' : '{name} win', { name: game.winners.map(nameOf).join(' & ') });
  const nameOfId = (id) => {
    const s = seats.findIndex((p) => p?.id === id);
    return s === mySeat ? t('You') : s >= 0 ? seats[s]?.name : null;
  };
  const voters = (rematch?.voters || []).map(nameOfId).filter(Boolean);
  const pending = (rematch?.pending || []).map(nameOfId).filter(Boolean);
  const needed = voters.length + pending.length;
  const iVoted = !!rematch?.voters?.includes(playerId);
  const favourite = getSettings().favoriteSeat;
  const openSeat = Number.isInteger(favourite) && !seats[favourite] ? favourite : seats.findIndex((p) => !p);
  return (
    <div ref={cardRef} className={`panel win-card${iWon ? ' won' : ''}${activity || wide ? ' activity-win-card' : ''}${wide && !activity ? ' wide-win-card' : ''}${reward ? '' : ' no-payout'}`}>
      <div className="win-intro">
        <div className="win-marbles">
          {game.winners.map((s) => {
            const col = game.colors?.[s] || seats?.[s]?.color || SEAT_COLORS[s];
            return <span key={s} className="marble-dot big" style={{ '--seat': col.main, '--seat-light': col.light }} />;
          })}
        </div>
        <div className="win-headline">
          <div className="win-kicker">{iWon ? t('Victory!') : t('Game over')}</div>
          <h2>{title}</h2>
        </div>
        <div className="win-meta">
          {game.mode === 'teams' ? t('Teams') : t('Free-for-all')} · {game.variant === 'blitz' ? 'Blitz' : t('Classic')}
        </div>
      </div>
      {reward && (
        <div className="win-payout">
          <div className="win-section-label">{t('Your payout')}</div>
          <Rewards reward={reward} onRevealed={() => setRevealed(true)} />
          {/* Holds its slot but stays hidden until the payout counts in, so the offer reflects what you just earned */}
          {chests > 0 && (
            <button className={`btn secondary block open-box-cta${revealed ? '' : ' pending'}`} onClick={onShop}>
              {t(chests > 1 ? 'You can afford {count} chests! Open one' : 'You can afford a chest! Open one', { count: chests })}
            </button>
          )}
        </div>
      )}
      <div className="win-social">
        <div className="win-section-label">{t('Standings')}</div>
        <Standings game={game} seats={seats} mySeat={mySeat} onPlayerStats={onPlayerStats} />
      </div>
      <div className="win-actions">
        {isHost ? (
          <button className="btn primary big block play-btn" onClick={() => onAction('game:rematch')}>
            {t('Play again')}
          </button>
        ) : mySeat >= 0 ? (
          <button
            className={`btn big block play-btn ${iVoted ? 'secondary' : 'primary'}`}
            onClick={() => onAction('game:rematch')}
            title={iVoted ? t('Click again to back out') : t('Vote for another round; it starts the moment everyone is in')}
            aria-pressed={iVoted}
          >
            {iVoted ? t("You're in! ({votes}/{total})", { votes: voters.length, total: needed }) : t('Rematch')}
          </button>
        ) : openSeat >= 0 ? (
          <button className="btn primary big block play-btn" onClick={() => onAction('lobby:seat', { seat: openSeat })} title={t("Grab an open seat and you'll be in the next round")}>
            {t('Take a seat')}
          </button>
        ) : (
          <div className="waiting">{t('Waiting for the host to start another round…')}</div>
        )}
        {voters.length > 0 && (
          <div className="win-rematch" aria-live="polite">
            {t(voters.length === 1 ? '{name} wants a rematch' : '{name} want a rematch', { name: voters.join(' · ') })}
            {pending.length > 0 && <span className="win-rematch-wait"> · {t(pending.length === 1 ? 'waiting on {name}' : 'waiting on {count} more', { name: pending[0], count: pending.length })}</span>}
          </div>
        )}
        <div className={`win-minor${onLeave ? '' : ' single'}`}>
          <button className="btn ghost" onClick={onViewBoard}>
            {t('View board')}
          </button>
          {mySeat >= 0 && !local && (
            <button className="btn ghost" onClick={() => onAction('lobby:spectate')} title={t('Step down and just watch the next round')}>
              {t('Spectate')}
            </button>
          )}
          {onLeave && (
            <button className="btn ghost" onClick={onLeave}>
              {t('Leave')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Rewards({ reward, onRevealed }) {
  const t = useT();
  const [shownLines, setShownLines] = useState(0);
  const payout = reward ? reward.lines.map((l) => `${l.label}:${l.amount}`).join('|') : '';
  const lineCount = reward?.lines.length || 0;
  const done = !!reward && shownLines >= lineCount;
  useEffect(() => {
    if (!payout) return undefined;
    setShownLines(0);
    const timers = Array.from({ length: lineCount }, (_, i) =>
      setTimeout(() => {
        setShownLines(i + 1);
        sfx.coins();
      }, 500 + i * 280)
    );
    return () => timers.forEach(clearTimeout);
  }, [payout, lineCount]);
  // Once the coins have counted in, celebrate the big moments and let the win screen show its follow-ups
  useEffect(() => {
    if (!done) return undefined;
    onRevealed?.();
    if (!reward.leveledUp && !reward.luckyTag && !reward.unluckyTag) return undefined;
    const t = setTimeout(() => sfx.reveal(reward.unluckyTag ? 'rare' : reward.luckyTag ? 'legendary' : 'epic'), 150);
    return () => clearTimeout(t);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!reward) return null;
  const total = reward.lines.slice(0, shownLines).reduce((sum, l) => sum + l.amount, 0);
  return (
    <div className="rewards">
      {reward.lines.map((line, i) => (
        <div key={line.label} className={`reward-line${i < shownLines ? ' shown' : ''}${line.levelUp ? ' level-up' : ''}`}>
          <span>{line.label}</span>
          <span className="reward-amount">
            +{line.amount} <Coin size={15} />
          </span>
        </div>
      ))}
      {reward.note && <div className="reward-note">{reward.note}</div>}
      {reward.leveledUp && (
        <div className={`reward-celebrate reward-levelup${done ? ' shown' : ''}`}>
          <span className="level-badge">{reward.level}</span>
          <span>
            <b>{t('Level up!')}</b> {t("You're now level {level}.", { level: reward.level })}
          </span>
        </div>
      )}
      {reward.luckyTag && (
        <div className={`reward-celebrate reward-lucky${done ? ' shown' : ''}`}>
          <TagBadge tag="lucky" small />
          <span>
            <b>You're the Luckiest!</b> That's the best six rate this month. Hold it until the month ends to pick a piece of the Luckiest set.
          </span>
        </div>
      )}
      {reward.unluckyTag && (
        <div className={`reward-celebrate reward-unlucky${done ? ' shown' : ''}`}>
          <TagBadge tag="unlucky" small />
          <span>
            <b>You're the Unluckiest.</b> That's the worst six rate this month. Hold it until the month ends to pick a piece of the Unluckiest set.
          </span>
        </div>
      )}
      <div className="reward-total">
        <span>{t('You earned')}</span>
        <Coins amount={total} />
      </div>
    </div>
  );
}

export default function Game({ room, playerId, reactions = [], floaters = [], teamLog = [], isAdmin = false, cameraOff = false, rollPending = false, stuck = false, handoff = false, startPending = false, onDismissStart, onAction, onLeave, onTables, vcTableCount = 0, onResetView, onShop, onReport, onPlayerStats, coins = 0, viewSeat = 0, onViewSeat, activeRules }) {
  const t = useT();
  const { game, seats } = room;
  const local = !!room.local;
  const mySeat = seats.findIndex((p) => p && p.id === playerId);
  const isHost = room.hostId === playerId;
  const [rulesOpen, setRulesOpen] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menuButton = useRef(null);
  const [chatSeenAt, setChatSeenAt] = useState(() => Date.now());
  const [overOpen, setShowOver] = useState(game.phase === 'over');
  const [seenPlacement, setSeenPlacement] = useState('');
  const rank = (game.placements?.indexOf(mySeat) ?? -1) + 1;
  const placementKey = `${game.pick?.t}:${rank}`;
  const showPlacement = !local && rank > 0 && (game.phase !== 'over' || rank < game.placements.length) && seenPlacement !== placementKey;
  // The state lags a render behind a rematch, so gate on the live phase or WinCard renders a game with no winners
  const showOver = overOpen && game.phase === 'over' && !showPlacement;
  // Round the table spins the HUD itself, so it keeps the regular layout
  const phone = useMedia(PHONE_QUERY) && !room.table;
  const portrait = useMedia(PORTRAIT_QUERY);
  const tablet = useMedia(TABLET_HUD_QUERY) && !phone && !room.table && !room.activity;
  const tabletPlates = useMedia(TABLET_PLATES_QUERY);
  const fullPlates = !room.table && !room.activity && (phone || tabletPlates);
  const wideResults = useMedia(WIDE_RESULTS_QUERY) && !room.activity;
  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    setChatSeenAt(Date.now());
  }, []);
  useEffect(() => {
    if (!phone) setSheetOpen(false);
  }, [phone]);
  const [winScreenRef, winCardRef] = useFitPanel(room.activity && showOver, room, { maxWidth: 920 });

  // Results name the players who finished the game, not whoever grabbed a freed seat afterwards
  const over = game.phase === 'over';
  const nameOf = useCallback((s) => ((s === mySeat && !local) ? t('You') : (over ? game.names?.[s] : seats[s]?.name) || t(SEAT_COLORS[s]?.name)), [mySeat, local, seats, over, game.names, t]);
  // While the start wheel spins, nothing may hint at who it picked
  const masked = startPending && game.pick?.reason === 'wheel';
  const announcements = useAnnouncements(game, mySeat, nameOf, local, masked);

  const held = rollPending || stuck || handoff;
  const activeSeat = held ? game.lastRoll.seat : masked ? null : game.turn;
  const covering = !masked && coveringTurn(game, seats, mySeat);
  const paused = !!room.paused && !local && game.phase !== 'over';
  const diceBit = (game.stunts || []).find((s) => s.kind === 'dice' && !s.cut);
  const myTurn = (activeSeat === mySeat || (covering && !held) || (isAdmin && mySeat < 0 && !!diceBit && !held)) && game.phase !== 'over' && !paused;
  const meAway = !!seats[mySeat]?.away;
  const setAway = useCallback((away) => onAction('game:away', { away }), [onAction]);
  const pauseEnd = useMemo(() => (room.pauseEndsIn != null ? Date.now() + room.pauseEndsIn : null), [room.paused]); // eslint-disable-line react-hooks/exhaustive-deps
  const [, setPauseTick] = useState(0);
  useEffect(() => {
    if (!paused || !pauseEnd) return undefined;
    const t = setInterval(() => setPauseTick((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, [paused, pauseEnd]);
  const pauseMins = pauseEnd ? Math.max(1, Math.ceil((pauseEnd - Date.now()) / 60000)) : null;

  // B toggles stepping away (not while typing or in a dialog)
  useEffect(() => {
    if (mySeat < 0 || game.phase === 'over') return undefined;
    const onKey = (e) => {
      if (e.key.toLowerCase() !== 'b' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) return;
      setAway(!meAway);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mySeat, game.phase, meAway, setAway]);
  const canRoll = myTurn && game.phase === 'roll' && !held && !startPending;
  const roll = useCallback(() => canRoll && onAction('game:roll'), [canRoll, onAction]);
  const { autoRoll, showLogs } = useSettings();

  useEffect(() => {
    // Auto-roll never plays for you while you've stepped away (that would bring you "back")
    if (!autoRoll || !canRoll || meAway) return undefined;
    const t = setTimeout(roll, 650);
    return () => clearTimeout(t);
  }, [autoRoll, canRoll, roll, game.lastRoll?.t, meAway]);

  useEffect(() => {
    if (!showOver) return;
    setFeedOpen(false);
    closeSheet();
  }, [showOver, closeSheet]);

  useEffect(() => {
    if (game.phase !== 'over') {
      setShowOver(false);
      return undefined;
    }
    const t = setTimeout(() => setShowOver(true), 1400);
    return () => clearTimeout(t);
  }, [game.phase]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === ' ' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target.tagName)) {
        e.preventDefault();
        roll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [roll]);

  // Turn clock: the server sends time left relative to when it sent the state; one key per turn step so
  // unrelated updates (chat, reactions) don't restart the ring
  const clockKey = `${game.turn}|${game.phase}|${game.lastRoll?.t}|${game.lastMove?.t}`;
  const deadline = useMemo(() => (room.turnEndsIn != null ? Date.now() + room.turnEndsIn : null), [clockKey, room.turnEndsIn != null]); // eslint-disable-line react-hooks/exhaustive-deps
  const clock = deadline && room.turnSeconds && game.phase !== 'over' && !rollPending ? { key: clockKey, deadline, total: room.turnSeconds * 1000 } : null;
  const myClock = clock && !masked && (game.turn === mySeat || covering) && !meAway;

  // Ticks for the last 5 seconds of your own turn
  useEffect(() => {
    if (!myClock) return undefined;
    const timers = [5, 4, 3, 2, 1].map((s) => {
      const at = deadline - s * 1000 - Date.now();
      return at > 0 ? setTimeout(() => sfx.tick(s <= 3), at) : null;
    });
    return () => timers.forEach(clearTimeout);
  }, [myClock, deadline]);

  // While the tab is hidden, the title calls you back when the table needs you
  const needsMe = myTurn && !meAway && !startPending;
  useEffect(() => {
    const apply = () => {
      document.title = needsMe && document.hidden ? `${t('Your turn')} · ${APP_TITLE}` : APP_TITLE;
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => {
      document.removeEventListener('visibilitychange', apply);
      document.title = APP_TITLE;
    };
  }, [needsMe, t]);

  const status = statusFor({ t, game, seats, mySeat, nameOf, rollPending, startPending, local, stuck, handoff, table: !!room.table, paused, isAdmin, touchRoll: canRoll && !autoRoll && !FINE_POINTER });
  const badge = stuck ? game.lastRoll : game.phase === 'move' && !rollPending ? { die: game.die, seat: game.turn } : null;
  // Faces Red during the start wheel; bot turns stay facing the last human since nobody sits there
  const tableSide = !local || !room.table ? null : startPending ? 'bottom' : TABLE_SIDES[seats[activeSeat]?.isBot ? Math.max(mySeat, 0) : activeSeat];
  // The rules stay facing whoever opened them, even if the turn moves on underneath
  const side = typeof rulesOpen === 'string' ? rulesOpen : tableSide;
  const hudRef = useRef(null);
  useEffect(() => {
    if (!side) return undefined;
    document.body.dataset.tableSide = side;
    hudRef.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 350, easing: 'ease-out' });
    return () => delete document.body.dataset.tableSide;
  }, [side]);
  const teams = game.mode === 'teams';
  const chip = (s) => {
    const viewing = !local && viewSeat === s && s !== Math.max(mySeat, 0);
    return (
      <PlayerChip
        key={s}
        seat={s}
        player={seats[s]}
        game={game}
        activeSeat={activeSeat}
        mySeat={local ? -1 : mySeat}
        reaction={reactions.find((r) => r.seat === s)}
        clock={clock && !masked && game.turn === s ? clock : null}
        viewing={viewing}
        mini={!fullPlates && phone && portrait && s !== activeSeat && (local || s !== mySeat) && !viewing}
        fullPlate={fullPlates}
        pixel={fullPlates && phone ? 2 : undefined}
        onView={local ? undefined : () => onViewSeat?.(s)}
        onStats={!local && seats[s]?.userId && s !== mySeat ? () => onPlayerStats?.(seats[s]) : undefined}
      />
    );
  };
  const now = Date.now();
  const shared = game.log.filter((entry) => (!entry.hold || entry.t <= now) && (!rollPending || entry.chat || entry.t < game.lastRoll.t));
  const log = [...(room.chat || []), ...shared, ...teamLog].sort((a, b) => a.t - b.t).reverse();
  const entries = showLogs ? log : log.filter((entry) => entry.chat);
  const isMine = (entry) => (entry.from ? entry.from === playerId : entry.seat === mySeat);
  const unread = feedOpen || sheetOpen ? 0 : log.filter((entry) => entry.chat && !isMine(entry) && entry.t > chatSeenAt).length;
  const iWon = local ? game.phase === 'over' : game.winners?.includes(mySeat);

  const announceEl = (
    <div className="announcements" aria-live="polite">
      {announcements.map((a) => (
        <div key={a.id} className={`announce ${a.tone}`}>
          <div className="announce-title">{a.title}</div>
          {a.sub && <div className="announce-sub">{a.sub}</div>}
        </div>
      ))}
    </div>
  );
  const seatColors = game.colors || SEAT_COLORS;
  const actionPanel = (
    <div className={`action-panel${myTurn ? ' mine' : ''}`} style={activeSeat == null ? undefined : { '--seat': (seatColors[activeSeat] || SEAT_COLORS[activeSeat]).main }}>
      {badge && (
        <span key={game.lastRoll?.t} className={`roll-badge${badge.die === 6 ? ' six' : ''}`} style={{ '--seat': (seatColors[badge.seat] || SEAT_COLORS[badge.seat]).main }}>
          {badge.die}
        </span>
      )}
      <div className="action-text">
        <div className="action-title">{status.title}</div>
        <div className="action-sub">{status.sub}</div>
      </div>
      {mySeat >= 0 && game.phase !== 'over' && (
        <button className={`roll-btn${canRoll ? ' ready' : ''}${autoRoll ? ' auto' : ''}`} disabled={!canRoll} onClick={roll} title={t(autoRoll ? 'Auto-roll is on (change in Settings)' : 'Roll (Space)')}>
          <DieIcon />
          <span>{t(autoRoll && canRoll ? 'Auto' : 'Roll')}</span>
        </button>
      )}
      {game.phase === 'over' && (
        <button className="btn primary" onClick={() => setShowOver(true)}>
          {t('Results')}
        </button>
      )}
    </div>
  );

  const brandChip = (
    <div className="brand-chip">
      <span className="brand">Marralhinha</span>
      {!room.activity && !local && <RoomCode code={room.code} />}
      {local && <span className="room-pill local-pill">{t(room.table ? 'Round the table' : 'Pass & play')}</span>}
      {mySeat < 0 && !local && <span className="badge">{t('Spectating')}</span>}
      {!local && <Coins amount={coins} className="hud-coins" />}
    </div>
  );
  const playersBar = (
    <div className={`players-bar${fullPlates ? ` nameplate-grid nameplate-grid-${game.active.length}` : ''}`}>
      {teams && !fullPlates ? (
        <>
          <div className="team">{[0, 2].map(chip)}</div>
          <span className="vs">VS</span>
          <div className="team">{[1, 3].map(chip)}</div>
        </>
      ) : (
        (teams ? [0, 2, 1, 3] : game.active).map(chip)
      )}
    </div>
  );
  const devPicker = isAdmin && !local && (
    <BoardPicker
      current={game.boardOverride || seats[game.boardSeat ?? -1]?.cosmetics?.board || null}
      seats={seats}
      colors={seatColors}
      onPick={(item) => onAction('game:setBoard', { item })}
      onSkin={(seat, slot, item) => onAction('game:setSkin', { seat, slot, item })}
      onColor={(payload) => onAction('game:setColor', payload)}
      game={game}
      mySeat={mySeat}
      onShoot={(shot) => onAction('game:shoot', shot)}
      onUnshoot={(id) => onAction('game:unshoot', { id })}
      onStunt={(stunt) => onAction('game:stunt', stunt)}
      onBitStart={() => onAction('game:pauseClock')}
      thankPlayers={[
        ...seats.filter((p) => p && !p.isBot && p.userId && p.id !== playerId).map((p) => ({ userId: p.userId, name: p.name, waitsForTurn: !!room.game && room.game.phase !== 'over' })),
        ...(room.spectators || []).filter((p) => p.connected && p.userId && p.id !== playerId).map((p) => ({ userId: p.userId, name: p.name, spectating: true })),
      ]}
    />
  );
  const cameraBtn = (
    <button className={`icon-btn${cameraOff ? ' attention' : ''}`} onClick={onResetView} aria-label={t('Reset camera')} title={t('Reset camera')}>
      <Camera />
    </button>
  );
  const endTable = async () => {
    const ok = await ask({ title: 'End this game?', message: 'Everyone returns to the lobby. This round ends without rewards.', confirm: 'End game', cancel: 'Keep playing', tone: 'danger' });
    if (ok) onAction('game:endTable');
  };
  const canEnd = room.activity && isHost && game.phase !== 'over';
  const canAway = !local && mySeat >= 0 && game.phase !== 'over';
  const me = mySeat >= 0 ? seats[mySeat] : (room.spectators || []).find((p) => p.id === playerId);
  const spam = isAdmin || (me?.tags || []).some((tag) => tag === 'beta' || tag === 'dev');
  const spectatingEmotes = isAdmin ? ALL_EMOTES : emotesOf(me);
  const watchEmotes = !local && mySeat < 0 && spam && game.phase !== 'over' && spectatingEmotes.length > 0;
  const feed = (docked) => (
    <Feed
      entries={entries}
      colors={seatColors}
      open={feedOpen}
      onToggle={() => {
        setFeedOpen((o) => !o);
        setChatSeenAt(Date.now());
      }}
      showLogs={showLogs}
      onToggleLogs={() => updateSettings({ showLogs: !showLogs })}
      unread={unread}
      isMine={isMine}
      teams={teams && mySeat >= 0}
      onSend={(text, channel) => onAction('game:chat', { text, channel })}
      lifted={!docked && showOver}
      docked={docked}
      compact={tablet && !docked && !showOver}
    />
  );
  const overlays = (
    <>
      {startPending && <StartIntro key={game.pick.t} game={game} seats={seats} mySeat={local ? -1 : mySeat} nameOf={nameOf} onDismiss={onDismissStart} />}
      {announceEl}
      {showPlacement && (
        <PlacementNotice rank={rank} reward={game.placementRewards?.[mySeat] || game.rewards?.[mySeat]}
          onWatch={() => setSeenPlacement(placementKey)} onLeave={onLeave} />
      )}
      {!!game.hits?.length && <HitOverlay hits={game.hits} names={seats.map((p) => p?.name)} onUndo={isAdmin && !local ? (id) => onAction('game:unshoot', { id }) : undefined} />}
      {!!game.stunts?.length && <StuntOverlay stunts={game.stunts} names={seats.map((p) => p?.name)} onCut={isAdmin && !local ? (id) => onAction('game:cutStunt', { id }) : undefined} />}
    </>
  );
  const partner = teams ? seats[partnerOf(mySeat)] : null;
  const partnerCovers = !!partner && !!seats[mySeat] && coverFor(game, seats, mySeat) === partner;
  const canCover = teams && !local && !meAway && !seats[mySeat]?.idle && !!partner && !partner.isBot && partner.away && game.phase !== 'over';
  const coverOn = canCover && partner.coveredBy === seats[mySeat]?.id;
  const endings = (
    <>
      {canCover && (
        <div className="away-banner cover" role="status">
          <div className="away-title">{t('{name} stepped away', { name: partner.name })}</div>
          <div className="away-sub">{coverOn ? t("You're playing their turns.") : t('A bot is playing their turns.')}</div>
          <button className="btn primary" onClick={() => onAction('game:cover', { on: !coverOn })}>
            {coverOn ? t('Let the bot play') : t('Play for {name}', { name: partner.name })}
          </button>
        </div>
      )}
      {paused && (
        <div className="away-banner" role="status">
          <div className="away-title">{t('Game paused')}</div>
          <div className="away-sub">
            {t("Everyone stepped away, so nothing moves until someone's back.")}
            {pauseMins && ` ${t('The table closes in {minutes} min if nobody returns.', { minutes: pauseMins })}`}
          </div>
          {meAway && (
            <button className="btn primary big" onClick={() => setAway(false)}>
              {t("I'm back")}
            </button>
          )}
        </div>
      )}
      {meAway && !paused && !local && game.phase !== 'over' && (
        <div className="away-banner" role="status">
          <div className="away-title">{t('You stepped away')}</div>
          <div className="away-sub">
            {partnerCovers ? t('{name} is playing your turn for you.', { name: partner.name }) : t('The bot is playing your turns.')}
            {!isAdmin && ` ${t("If the bot plays more than half your turns this game, you won't earn rewards.")}`}
          </div>
          <button className="btn primary big" onClick={() => setAway(false)}>
            {t("I'm back")}
          </button>
        </div>
      )}

      {showOver && (
        <div ref={winScreenRef} className={`win-screen${room.activity ? ' activity-win-screen' : ''}${wideResults ? ' wide-win-screen' : ''}`}>
          {iWon && <Confetti />}
          <WinCard
            cardRef={winCardRef}
            activity={room.activity}
            wide={wideResults}
            local={local}
            game={game}
            seats={seats}
            mySeat={mySeat}
            nameOf={nameOf}
            isHost={isHost}
            coins={coins}
            rematch={room.rematch}
            playerId={playerId}
            onAction={onAction}
            onShop={onShop}
            onLeave={onLeave}
            onViewBoard={() => setShowOver(false)}
            onPlayerStats={onPlayerStats}
          />
        </div>
      )}

      {rulesOpen && <RulesModal onClose={() => setRulesOpen(false)} />}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} onReport={local ? undefined : onReport} returnFocus={menuButton} />}
    </>
  );

  if (phone) {
    const watching = (room.spectators || []).filter((p) => p.connected);
    const fromSheet = (fn) => () => {
      closeSheet();
      fn();
    };
    return (
      <div ref={hudRef} className={`hud phone-hud ${portrait ? 'portrait' : 'landscape'}`}>
        <div className="hud-top">
          {brandChip}
          {playersBar}
          <div className="hud-buttons">
            {devPicker}
            {cameraBtn}
            {activeRules}
          </div>
        </div>

        {overlays}
        {portrait && !startPending && !room.activity && game.phase !== 'over' && <RotateHint />}

        <div className="hud-bottom">
          <button ref={menuButton} type="button" className="icon-btn more-btn" onClick={() => setSheetOpen(true)} aria-label={local ? t('Menu') : t('Menu, chat and emotes')} aria-expanded={sheetOpen} title={t('Menu')}>
            <Dots />
            {unread > 0 && <span className="unread">{unread}</span>}
          </button>
          {actionPanel}
        </div>

        <HudSheet open={sheetOpen} onClose={closeSheet}>
          <div className="sheet-tools">
            {canAway && (
              <button type="button" className={`sheet-tool${meAway ? ' on' : ''}`} onClick={fromSheet(() => setAway(!meAway))} aria-pressed={meAway}>
                <Coffee />
                <span>{meAway ? t("I'm back") : t('Step away')}</span>
              </button>
            )}
            <button type="button" className="sheet-tool" onClick={fromSheet(() => setSettingsOpen(true))}>
              <Gear />
              <span>{t('Settings')}</span>
            </button>
            <button type="button" className="sheet-tool" onClick={fromSheet(() => setRulesOpen(true))}>
              <Help />
              <span>{t('How to play')}</span>
            </button>
            {onTables && (
              <button type="button" className="sheet-tool" onClick={fromSheet(onTables)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="1.5" />
                  <rect x="14" y="3" width="7" height="7" rx="1.5" />
                  <rect x="3" y="14" width="7" height="7" rx="1.5" />
                  <rect x="14" y="14" width="7" height="7" rx="1.5" />
                </svg>
                <span>{vcTableCount > 1 ? `Tables (${vcTableCount})` : 'Tables'}</span>
              </button>
            )}
            {onLeave && (
              <button type="button" className="sheet-tool" onClick={fromSheet(onLeave)}>
                <Exit />
                <span>{t('Leave')}</span>
              </button>
            )}
            {canEnd && (
              <button type="button" className="sheet-tool" onClick={fromSheet(endTable)}>
                <Exit />
                <span>{t('End game')}</span>
              </button>
            )}
          </div>
          {!local && (mySeat >= 0 || watchEmotes) && (
            <ReactionBar
              inline
              spam={spam}
              emotesOnly={mySeat < 0}
              emotes={mySeat < 0 ? spectatingEmotes : emotesOf(me)}
              onReact={(key, pack) => {
                onAction('game:react', { key, pack });
                if (!spam) closeSheet();
              }}
            />
          )}
          {!local && feed(true)}
          {watching.length > 0 && (
            <p className="sheet-spectators">
              <Eye /> {watching.map((p) => (p.id === playerId ? `${p.name} (you)` : p.name)).join(', ')}
            </p>
          )}
        </HudSheet>

        {endings}
        <SpectatorFloaters floaters={floaters} />
      </div>
    );
  }

  return (
    <div ref={hudRef} className={`hud${local ? ' local-hud' : ''}${tablet ? ' tablet-hud' : ''}`}>
      <div className="hud-top">
        {brandChip}
        {playersBar}
        <div className="hud-buttons">
          {devPicker}
          <SettingsButton onReport={local ? undefined : onReport} table={!!room.table} />
          {cameraBtn}
          {activeRules}
          <button className="icon-btn" onClick={() => setRulesOpen(tableSide || true)} aria-label={t('How to play')} title={t('How to play')}>
            <Help />
          </button>
          {onTables && (
            <button className="icon-btn" onClick={onTables} aria-label="Tables in this VC" title={vcTableCount > 1 ? `Tables in this VC (${vcTableCount})` : 'Tables in this VC'}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
            </button>
          )}
          {onLeave && (
            <button className="icon-btn" onClick={onLeave} aria-label={t('Leave game')} title={t('Leave game')}>
              <Exit />
            </button>
          )}
          {canEnd && (
            <button className="icon-btn" onClick={endTable} aria-label={t('End game for everyone')} title={t('End game for everyone')}>
              <Exit />
            </button>
          )}
        </div>
      </div>

      {overlays}

      <div className="hud-bottom">
        {local ? <span aria-hidden="true" /> : feed(false)}

        {actionPanel}
        <div className="hud-right">
          {!local && <Spectators spectators={room.spectators || []} playerId={playerId} />}
          {canAway && (
            <button className={`icon-btn away-btn${meAway ? ' on' : ''}`} onClick={() => setAway(!meAway)} aria-pressed={meAway} title={meAway ? t("I'm back (B)") : t('Step away: the bot plays for you (B)')} aria-label={meAway ? t("I'm back") : t('Step away')}>
              <Coffee />
            </button>
          )}
          {!local && mySeat >= 0 && <ReactionBar collapse={showOver} spam={spam} emotes={emotesOf(seats[mySeat])} onReact={(key) => onAction('game:react', { key })} />}
          {watchEmotes && <ReactionBar spam emotesOnly emotes={spectatingEmotes} onReact={(key, pack) => onAction('game:react', { key, pack })} />}
        </div>
      </div>

      {endings}
      <SpectatorFloaters floaters={floaters} />
    </div>
  );
}
