import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LocaleContext, resolveLanguage, translate, useT } from '../i18n';
import BOARDS from '../shared/boards.json';
import rules from '../shared/rules';
import { Close } from './Icons';
import Lobby from './Lobby';
import Game from './Game';
import { DialogHost } from './Dialog';
import NameplatePreview from './NameplatePreview';
import useMedia from './useMedia';
import './HouseRulesPreview.css';

export const RULES = [
  ['speeding', 'Speeding', 'Roll three sixes in a row and your turn ends before you can move.'],
  ['mustCapture', 'Must capture', 'If you can capture, you must choose a capture.'],
  ['wildCenter', 'Wild center', 'On a 1 or 6, leave the center for any of the four brass corners.'],
  ['pitySpawn', 'Pity spawn', 'After three straight dead rolls with all your unfinished marbles in the dish, bring one out and end your turn if the start hole allows it.'],
  ['exactFinish', 'Exact finish', 'A marble entering or moving in its home column must land exactly in the deepest open hole.'],
  ['placements', 'Play for placements', 'After the first player finishes, the others keep playing. Once only one player is left unfinished, they take last place.'],
];

const PLACEMENTS_TEAMS_NOTICE = 'Not available in Teams 2v2.';
const RACE_NOTICE = 'With Speeding or Pity spawn on, this match doesn’t count for Luckiest or Unluckiest. XP and stats still count.';
const params = () => new URLSearchParams(window.location.search);
const variants = ['inline', 'dialog', 'accordion'];
const PORTRAIT_LOBBY = '(width < 901px) and (orientation: portrait)';
const isPreviewPage = () => /^\/preview\/house-rules\/?$/.test(window.location.pathname);
export const previewVariant = () => isPreviewPage() ? 'dialog' : variants.find((variant) => variant === params().get('house-rules-preview'));
const isExcluded = (selected) => !rules.countsForLuck(selected);
const isUnavailable = (key, teams) => key === 'placements' && teams;
const getActiveRules = (selected, teams) => RULES.filter(([key]) => selected[key] && !isUnavailable(key, teams));

function ScrollableRules({ children }) {
  const t = useT();
  const ref = useRef(null);
  const [edges, setEdges] = useState(0);
  const measure = useCallback(() => {
    const node = ref.current;
    const { scrollTop, scrollHeight, clientHeight } = node;
    node.parentElement.style.setProperty('--rules-thumb-size', `${100 * clientHeight / (scrollHeight || 1)}%`);
    node.parentElement.style.setProperty('--rules-thumb-offset', `${100 * scrollTop / (scrollHeight || 1)}%`);
    setEdges((scrollTop > 1 ? 1 : 0) | (scrollTop + clientHeight < scrollHeight - 1 ? 2 : 0));
  }, []);
  useEffect(() => {
    const node = ref.current;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    observer?.observe(node.firstElementChild);
    measure();
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);
  return (
    <div className="house-rule-scroll-frame" data-more-above={!!(edges & 1)} data-more-below={!!(edges & 2)}>
      <div ref={ref} className="house-rule-scroll" tabIndex={0} role="region" aria-label={t('House rules')} onScroll={measure}>
        <div className="house-rule-list">{children}</div>
      </div>
      {!!edges && <span className="house-rule-scroll-rail" aria-hidden="true" />}
    </div>
  );
}

function RuleDialog({ title, children, onClose, inGame = false, portrait = false, controls, selected }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const t = useT();
  return createPortal(
    <dialog ref={ref} className={`modal-backdrop house-rule-backdrop${inGame ? ' house-rule-backdrop-game' : ''}${portrait ? ' portrait-rules-backdrop' : ''}`} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="panel modal settings-modal house-rule-dialog">
        <div className="modal-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-close" aria-label={t('Close')} onClick={onClose}><Close /></button>
        </div>
        {inGame ? children : (
          <>
            {controls}
            <ScrollableRules>{children}</ScrollableRules>
            <RuleNotice selected={selected} />
          </>
        )}
      </div>
    </dialog>,
    document.body,
  );
}

function PortraitRules({ room, selected, onToggle, controls }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const count = getActiveRules(selected, room.teams).length;
  const board = t(BOARDS[room.variant].label);
  const mode = t(room.teams ? 'Teams 2v2' : 'Free-for-all');
  const timer = t(room.turnSeconds === null ? 'No limit' : '{seconds}s/turn', { seconds: room.turnSeconds });
  return (
    <section className="portrait-rules-summary" aria-label={t('Rules')}>
      <div className="house-rule-summary-head">
        <div className="portrait-rules-lines">
          <p className="portrait-rules-settings"><span>{board}</span>{' '}<span>· {mode}</span>{!room.local && <>{' '}<span>· {timer}</span></>}</p>
          <p className="portrait-rules-count">{t(count === 1 ? '1 house rule' : '{count} house rules', { count })}</p>
          {isExcluded(selected) && <p className="house-rule-notice">{t('No luck races')}</p>}
        </div>
        <button type="button" className="btn tiny secondary" aria-label={t(onToggle ? 'Edit rules' : 'View rules')} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {t(onToggle ? 'Edit' : 'View')}
        </button>
      </div>
      {open && (
        <RuleDialog title={t('Rules')} onClose={() => setOpen(false)} portrait selected={selected} controls={(
          <>
            <div className="portrait-rules-controls">{controls}</div>
            <div className="settings-group"><h3>{t('House rules')}</h3></div>
          </>
        )}>
          <RuleRows selected={selected} onToggle={onToggle} teams={room.teams} />
        </RuleDialog>
      )}
    </section>
  );
}

function RuleNotice({ selected }) {
  const t = useT();
  return isExcluded(selected) ? <p className="house-rule-notice">{t(RACE_NOTICE)}</p> : null;
}

function RuleRows({ selected, onToggle, teams, accordion = false }) {
  const t = useT();
  const [expanded, setExpanded] = useState('wildCenter');
  const uid = useId();
  if (!accordion) return (
    <div className="settings-group house-rule-switches">
      {RULES.map(([key, label, detail]) => {
        const id = `${uid}-${key}`;
        const unavailable = isUnavailable(key, teams);
        return (
          <label className="switch-row" key={key}>
            <input type="checkbox" checked={!!selected[key] && !unavailable} disabled={!onToggle || unavailable} aria-label={t(label)} aria-describedby={id} onChange={() => onToggle?.(key)} />
            <span className="switch" aria-hidden="true" />
            <span className="switch-text">
              {t(label)}
              <span id={id} className="switch-sub">{t(unavailable ? PLACEMENTS_TEAMS_NOTICE : detail)}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
  return <div className="house-rule-rows">
    {RULES.map(([key, label, detail]) => {
      const open = expanded === key;
      const id = `${uid}-${key}`;
      const unavailable = isUnavailable(key, teams);
      const enabled = !!selected[key] && !unavailable;
      return (
        <div className="house-rule-row" key={key}>
          <div className="house-rule-row-head">
            <button type="button" className="house-rule-disclose" aria-expanded={open} aria-controls={id} onClick={() => setExpanded(open ? null : key)}>
              <span aria-hidden="true">{open ? '−' : '+'}</span>{t(label)}
            </button>
            {onToggle ? <input type="checkbox" checked={enabled} disabled={unavailable} aria-label={t(label)} aria-describedby={open ? id : undefined} onChange={() => onToggle(key)} /> : <span className="house-rule-state">{t(enabled ? 'Enabled' : 'Disabled')}</span>}
          </div>
          <p id={id} hidden={!open}>{t(unavailable ? PLACEMENTS_TEAMS_NOTICE : detail)}</p>
        </div>
      );
    })}
  </div>;
}

export function HouseRulesOptions({ variant, selected, onToggle, teams = false }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const active = getActiveRules(selected, teams);
  const title = t('House rules');
  if (variant === 'dialog') return (
    <section className="house-rule-section house-rule-summary">
      <div className="house-rule-summary-head"><h2>{title}</h2>
        <p className="house-rule-short-summary">
          {t(active.length === 1 ? '1 house rule' : '{count} house rules', { count: active.length })}
          {isExcluded(selected) && <> · {t('No luck races')}</>}
        </p>
        <button type="button" className="btn tiny secondary" onClick={() => setOpen(true)}>{t(onToggle ? 'Edit rules' : 'View rules')}</button>
      </div>
      <p>{active.length ? active.map(([, label]) => t(label)).join(' · ') : t('Standard rules')}</p>
      {isExcluded(selected) && <p className="house-rule-notice">{t('No luck races')}</p>}
      {open && <RuleDialog title={title} onClose={() => setOpen(false)} selected={selected}><RuleRows selected={selected} onToggle={onToggle} teams={teams} /></RuleDialog>}
    </section>
  );
  if (variant === 'inline') return (
    <fieldset className="house-rule-section house-rule-checklist">
      <legend>{title}</legend>
      <div className="house-rule-checks">
        {RULES.map(([key, label]) => {
          const unavailable = isUnavailable(key, teams);
          const enabled = !!selected[key] && !unavailable;
          return (
            <label key={key}>
              {onToggle ? <input type="checkbox" checked={enabled} disabled={unavailable} onChange={() => onToggle(key)} /> : <span className="house-rule-state">{t(enabled ? 'Enabled' : 'Disabled')}</span>}
              <span>{t(label)}{unavailable && <><br /><small>{t(PLACEMENTS_TEAMS_NOTICE)}</small></>}</span>
            </label>
          );
        })}
      </div>
      <button type="button" className="btn link house-rule-explain" onClick={() => setOpen(true)}>{t('What changes?')}</button>
      <RuleNotice selected={selected} />
      {open && <RuleDialog title={title} onClose={() => setOpen(false)} selected={selected}><RuleRows selected={selected} onToggle={onToggle} teams={teams} /></RuleDialog>}
    </fieldset>
  );
  return (
    <section className="house-rule-section house-rule-accordion">
      <h2>{title}</h2>
      <RuleRows selected={selected} onToggle={onToggle} teams={teams} accordion />
      <RuleNotice selected={selected} />
    </section>
  );
}

export function ActiveRules({ selected = {}, teams = false }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const active = getActiveRules(selected, teams);
  if (!active.length) return null;
  return (
    <>
      <button type="button" className="icon-btn active-house-rules" aria-label={t('Active house rules ({count})', { count: active.length })} title={t('Rules ({count})', { count: active.length })} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m3 6 2 2 3-4m-5 9 2 2 3-4m-5 9 2 2 3-4M12 6h9m-9 7h9m-9 7h9" />
        </svg>
      </button>
      {open && <RuleDialog title={t('Active house rules')} onClose={() => setOpen(false)} inGame>
        <dl className="active-house-rule-list">
          {active.map(([key, label, detail]) => <div key={key}><dt>{t(label)}</dt><dd>{t(detail)}</dd></div>)}
        </dl>
        <RuleNotice selected={selected} />
      </RuleDialog>}
    </>
  );
}

const seats = ['Ryan', 'Inês', 'Rollo', null].map((name, seat) => name && ({ id: String(seat), name, isBot: seat === 2, connected: true }));
const initialRoom = { code: 'MABL', seats, hostId: '0', spectators: [], turnSeconds: 30, variant: 'classic', teams: false, houseRules: { speeding: true, wildCenter: true, exactFinish: true, placements: true } };

export function useLobbyRules(room, canEdit, onAction, variant = 'dialog') {
  const portrait = useMedia(PORTRAIT_LOBBY);
  if (!room) return {};
  const selected = room.houseRules || {};
  const onToggle = canEdit ? (key) => onAction('lobby:houseRule', { key, enabled: !selected[key] }) : undefined;
  const summary = { selected, onToggle };
  return portrait ? { renderRules: (controls) => <PortraitRules room={room} controls={controls} {...summary} /> }
    : { underSeats: <HouseRulesOptions variant={variant} teams={room.teams} {...summary} /> };
}

export default function HouseRulesPreview({ variant }) {
  const [started, setStarted] = useState(() => params().get('stage') === 'game');
  const [seedChat] = useState(() => isPreviewPage() && params().get('chat') === 'unread');
  const [room, setRoom] = useState(() => seedChat ? {
    ...initialRoom,
    chat: [
      { chat: true, from: '1', seat: 1, name: 'Inês', text: 'Anyone up for a round?', t: Date.now() - 2000 },
      { chat: true, from: '1', seat: 1, name: 'Inês', text: 'I’m by the board!', t: Date.now() - 1000 },
    ],
  } : initialRoom);
  const [role, setRole] = useState(() => params().get('role'));
  const standalone = isPreviewPage();
  const plateCatalog = standalone && params().get('plates') === 'catalog';
  const showToolbar = standalone && params().get('chrome') !== '0';
  const playerId = role === 'watcher' ? 'watcher' : role === 'player' ? '1' : room.hostId;
  const isHost = playerId === room.hostId;
  const locale = resolveLanguage(params().get('lang'), navigator.language);
  const t = (message) => translate(locale, message);
  const game = useMemo(() => rules.createGame(room.seats, {
    variant: room.variant,
    teams: room.teams,
    houseRules: room.houseRules,
    starter: { seat: 0, reason: 'winner' },
  }), [room.seats, room.variant, room.teams, room.houseRules]);
  useEffect(() => {
    const existing = document.querySelector('meta[name="robots"]');
    const meta = existing || document.createElement('meta');
    const content = meta.getAttribute('content');
    meta.name = 'robots';
    meta.content = 'noindex';
    if (!existing) document.head.append(meta);
    return () => {
      if (!existing) meta.remove();
      else if (content === null) meta.removeAttribute('content');
      else meta.content = content;
    };
  }, []);
  const onAction = async (event, value) => {
    if (event === 'game:chat') {
      const seat = room.seats.findIndex((p) => p?.id === playerId);
      const entry = { chat: true, from: playerId, seat: seat < 0 ? null : seat, spectator: seat < 0, name: room.seats[seat]?.name || 'Guest', text: value.text, t: Date.now() };
      setRoom((previous) => ({ ...previous, chat: [...(previous.chat || []), entry] }));
      return true;
    }
    if (!isHost) return false;
    if (event === 'game:start') setStarted(true);
    if (event === 'lobby:variant') setRoom((previous) => ({ ...previous, variant: value.variant }));
    if (event === 'lobby:teams') setRoom((previous) => ({ ...previous, teams: value.teams }));
    if (event === 'lobby:turnTime') setRoom((previous) => ({ ...previous, turnSeconds: value.seconds }));
    if (event === 'lobby:houseRule') setRoom((previous) => ({
      ...previous, houseRules: rules.normalizeHouseRules({ ...previous.houseRules, [value.key]: value.enabled }),
    }));
    if (event === 'lobby:addBot') setRoom((previous) => ({
      ...previous,
      seats: previous.seats.map((seat, index) => index === value.seat && !seat
        ? { id: `bot-${index}`, name: 'Milo', isBot: true, connected: true }
        : seat),
    }));
    return true;
  };
  const lobbyRules = useLobbyRules(room, isHost, onAction, variant);
  if (plateCatalog) return <NameplatePreview locale={locale} />;
  return (
    <LocaleContext.Provider value={locale}>
      <div className={showToolbar ? 'house-rule-preview-page' : undefined}>
        {showToolbar && (
          <div className="house-rule-preview-tools" role="group" aria-label={t('House rules preview')}>
            <strong>{t('House rules preview')}</strong>
            <button type="button" className="btn tiny secondary" aria-pressed={!isHost} onClick={() => setRole(isHost ? 'player' : null)}>
              {t('Read-only')}
            </button>
            <button type="button" className="btn tiny ghost" onClick={() => setStarted(!started)}>
              {t(started ? 'Back to lobby' : 'Preview match')}
            </button>
          </div>
        )}
        <div className={`app house-rule-preview mode-${started ? 'game' : 'lobby'}`}>
          {started ? (
            <Game room={{ ...room, game }} playerId={playerId} onAction={onAction} onLeave={() => setStarted(false)} onResetView={() => {}} activeRules={<ActiveRules selected={game.houseRules} />} />
          ) : (
            <Lobby
              room={room}
              playerId={playerId}
              onAction={onAction}
              onLeave={() => {}}
              inviteLink={standalone ? window.location.href : undefined}
              initialChatSeenAt={seedChat ? 0 : undefined}
              {...lobbyRules}
            />
          )}
          <DialogHost />
        </div>
      </div>
    </LocaleContext.Provider>
  );
}
