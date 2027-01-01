import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { updateSettings, useSettings } from '../game/settings';
import BOARDS from '../shared/boards.json';
import rules from '../shared/rules';
import timing from '../shared/timing';
import { Close } from './Icons';
import useMedia from './useMedia';
import './HouseRules.css';

const RULES = [
  ['speeding', 'Speeding', 'Roll three sixes in a row and your turn ends before you can move.'],
  ['mustCapture', 'Must capture', 'If you can capture, you must choose a capture.'],
  ['wildCenter', 'Wild center', 'On a 1 or 6, leave the center for any of the four brass corners.'],
  ['pitySpawn', 'Pity spawn', 'After three straight dead rolls with all your unfinished marbles in the dish, bring one out and end your turn if the start hole allows it.'],
  ['exactFinish', 'Exact finish', 'A marble entering or moving in its home column must land exactly in the deepest open hole.'],
  ['placements', 'Play for placements', 'After the first player finishes, the others keep playing. Once only one player is left unfinished, they take last place.'],
];

const PLACEMENTS_TEAMS_NOTICE = 'Not available in Teams 2v2.';
const RACE_NOTICE = 'With Speeding or Pity spawn on, this match doesn’t count for Luckiest or Unluckiest. XP and stats still count.';
const PORTRAIT_LOBBY = '(width < 901px) and (orientation: portrait)';
const isExcluded = (selected) => !rules.countsForLuck(selected);
const isUnavailable = (key, teams) => key === 'placements' && teams;
const getActiveRules = (selected, teams) => RULES.filter(([key]) => selected[key] && !isUnavailable(key, teams));

function RuleDefaults({ room }) {
  const t = useT();
  const { defaultRules } = useSettings();
  const turnSeconds = room.local
    ? (defaultRules && defaultRules.turnSeconds !== undefined ? defaultRules.turnSeconds : timing.TURN_SECONDS_DEFAULT)
    : (room.turnSeconds === undefined ? timing.TURN_SECONDS_DEFAULT : room.turnSeconds);
  const current = {
    variant: room.variant || 'classic',
    teams: room.teams === true,
    turnSeconds,
    houseRules: rules.normalizeHouseRules(room.houseRules),
  };
  const saved = defaultRules?.variant === current.variant && defaultRules.teams === current.teams &&
    defaultRules.turnSeconds === current.turnSeconds &&
    rules.HOUSE_RULE_KEYS.every((key) => (defaultRules.houseRules?.[key] === true) === (current.houseRules[key] === true));
  return (
    <div className="rule-default-actions">
      <button type="button" className="btn tiny secondary" disabled={saved} onClick={() => updateSettings({ defaultRules: current })}>
        {t(saved ? 'Using saved default' : 'Save as default')}
      </button>
      {defaultRules && <button type="button" className="btn tiny ghost" onClick={() => updateSettings({ defaultRules: null })}>{t('Reset defaults')}</button>}
    </div>
  );
}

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

function RuleDialog({ title, children, onClose, inGame = false, portrait = false, controls, selected, defaultActions }) {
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
            {defaultActions}
          </>
        )}
      </div>
    </dialog>,
    document.body,
  );
}

function PortraitRules({ room, selected, onToggle, controls, teams, defaultActions }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const count = getActiveRules(selected, teams).length;
  const board = t(BOARDS[room.variant].label);
  const mode = t(teams ? 'Teams 2v2' : 'Free-for-all');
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
        <RuleDialog title={t('Rules')} onClose={() => setOpen(false)} portrait selected={selected} defaultActions={defaultActions} controls={(
          <>
            <div className="portrait-rules-controls">{controls}</div>
            <div className="settings-group"><h3>{t('House rules')}</h3></div>
          </>
        )}>
          <RuleRows selected={selected} onToggle={onToggle} teams={teams} />
        </RuleDialog>
      )}
    </section>
  );
}

function RuleNotice({ selected }) {
  const t = useT();
  return isExcluded(selected) ? <p className="house-rule-notice">{t(RACE_NOTICE)}</p> : null;
}

function RuleRows({ selected, onToggle, teams }) {
  const t = useT();
  const uid = useId();
  return (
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
}

export function HouseRulesOptions({ selected, onToggle, teams = false, defaultActions }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const active = getActiveRules(selected, teams);
  const title = t('House rules');
  return (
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
      {open && <RuleDialog title={title} onClose={() => setOpen(false)} selected={selected} defaultActions={defaultActions}><RuleRows selected={selected} onToggle={onToggle} teams={teams} /></RuleDialog>}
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

export function useLobbyRules(room, canEdit, onAction) {
  const portrait = useMedia(PORTRAIT_LOBBY);
  if (!room) return {};
  const selected = room.houseRules || {};
  const onToggle = canEdit ? (key) => onAction('lobby:houseRule', { key, enabled: !selected[key] }) : undefined;
  const defaultActions = canEdit && !room.game ? <RuleDefaults room={room} /> : null;
  const summary = { selected, onToggle, teams: rules.effectiveTeams(room.seats, room.teams), defaultActions };
  return portrait ? { renderRules: (controls) => <PortraitRules room={room} controls={controls} {...summary} /> }
    : { underSeats: <HouseRulesOptions {...summary} /> };
}
