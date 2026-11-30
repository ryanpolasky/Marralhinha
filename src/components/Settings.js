import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { removeCustomColor, saveCustomColor, updateSettings, useSettings } from '../game/settings';
import { useT } from '../i18n';
import { sfx } from '../game/sound';
import { SEAT_COLORS } from '../game/geometry';
import { Bug, Check, Close, Gear, SoundOn, SoundOff, MusicNote, MusicOff, DiscordMark } from './Icons';
import { DISCORD_INVITE, ExternalLink } from './About';
import { IS_ACTIVITY } from '../net/config';
import { CLASSIC_IDS, COLOR_PALETTE, rawTripletFromHex } from '../game/colors';
import HexInput from './HexInput';
import LanguageSelect from './LanguageSelect';

const STEP = 0.05;
const FINE_POINTER = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;
const MENU_GAP = 6;
const VIEWPORT_INSET = 8;

function placePainterMenu(button, menu) {
  const anchor = button.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + VIEWPORT_INSET;
  const top = (viewport?.offsetTop ?? 0) + VIEWPORT_INSET;
  const right = left + (viewport?.width ?? window.innerWidth) - 2 * VIEWPORT_INSET;
  const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * VIEWPORT_INSET;
  const width = Math.min(anchor.width, right - left);
  menu.style.width = `${width}px`;
  menu.style.left = `${Math.max(left, Math.min(anchor.left, right - width))}px`;
  const height = menu.getBoundingClientRect().height;
  const below = Math.max(0, bottom - anchor.bottom - MENU_GAP);
  const above = Math.max(0, anchor.top - top - MENU_GAP);
  const flip = height > below && above > below;
  const available = flip ? above : below;
  menu.style.maxHeight = `${available}px`;
  menu.style.top = `${flip ? anchor.top - MENU_GAP - Math.min(available, height) : anchor.bottom + MENU_GAP}px`;
}

function VolumeSlider({ label, value, onChange, onRelease, icons: [On, Off], hint }) {
  const t = useT();
  const percent = Math.round(value * 100);
  const lastOn = useRef(value > 0 ? value : 0.6);
  if (value > 0) lastOn.current = value;
  const muted = value <= 0;
  const set = (next) => onChange(Math.min(1, Math.max(0, Math.round(next / STEP) * STEP)));
  const toggle = () => {
    set(muted ? lastOn.current : 0);
    if (muted) onRelease?.();
  };
  return (
    <div className={`setting volume${muted ? ' muted-setting' : ''}`} style={{ '--pct': value }}>
      <div className="setting-head">
        <span className="setting-label">{label}</span>
        {hint && <span className="setting-hint">{hint}</span>}
        <span className="slider-value">{muted ? t('Off') : `${percent}%`}</span>
      </div>
      <div className="slider-row">
        <button type="button" className={`slider-mute${muted ? ' on' : ''}`} onClick={toggle} aria-pressed={muted} aria-label={t(muted ? 'Unmute {label}' : 'Mute {label}', { label: label.toLowerCase() })} title={t(muted ? 'Unmute' : 'Mute')}>
          {muted ? <Off /> : <On />}
        </button>
        <div className="slider">
          <div className="slider-track" aria-hidden="true">
            <div className="slider-fill" />
            <div className="slider-ticks" />
          </div>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value={percent}
            onChange={(e) => set(Number(e.target.value) / 100)}
            onPointerUp={onRelease}
            onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key) && onRelease?.()}
            aria-label={t('{label} volume', { label })}
            aria-valuetext={muted ? t('Off') : `${percent}%`}
          />
        </div>
      </div>
    </div>
  );
}

export function SettingsModal({ onClose, onReport, account, onPainterColor, table = false, returnFocus }) {
  const t = useT();
  const settings = useSettings();
  const closeButton = useRef(null);
  useLayoutEffect(() => {
    const trigger = returnFocus?.current;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [returnFocus]);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal settings-modal" role="dialog" aria-label={t('Settings')} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t('Settings')}</h2>
          <button ref={closeButton} className="icon-close" onClick={onClose} aria-label={t('Close')}>
            <Close />
          </button>
        </div>
        <div className="settings-group">
          <label className="field setting">
            <span>{t('Language')}</span>
            <LanguageSelect value={settings.language || ''} placeholder={t('Automatic')} onSelect={(language) => updateSettings({ language, languagePromptSeen: true })} />
          </label>
        </div>
        <div className="settings-group">
          <h3>{t('Audio')}</h3>
          <VolumeSlider label={t('Sounds')} value={settings.sound} icons={[SoundOn, SoundOff]} onChange={(sound) => updateSettings({ sound })} onRelease={() => sfx.pop()} />
          <VolumeSlider label={t('Music')} hint={t('soft background loop')} value={settings.music} icons={[MusicNote, MusicOff]} onChange={(music) => updateSettings({ music })} />
        </div>
        <div className="settings-group">
          <h3>{t('Gameplay')}</h3>
          {onPainterColor && (account?.tags?.includes('painter') || account?.tags?.includes('dev')) ? <PainterColor saved={account.painterColor} onPick={onPainterColor} /> : <FavoriteColor />}
          <AutoRollToggle />
          <label className="switch-row" title={t('Show arrows other players drop on the board')}>
            <input type="checkbox" checked={settings.showPings} onChange={(e) => updateSettings({ showPings: e.target.checked })} />
            <span className="switch" aria-hidden="true" />
            <span className="switch-text">
              {t('Show pings')}
              {FINE_POINTER ? (
                <span className="switch-sub">
                  {t('Point at a spot and press H (or G for danger); right-click or long-press also works. In 2v2 pings go to your partner, hold Shift to ping everyone. Your own pings always show.')}
                </span>
              ) : (
                <span className="switch-sub">{t('Long-press a spot on the board to drop a ping. Your own pings always show.')}</span>
              )}
            </span>
          </label>
        </div>
        <div className="settings-group">
          <h3>{t('Support')}</h3>
          {onReport && (
            <button className="btn secondary block" onClick={() => { onClose(); onReport(); }}>
              <Bug /> {t('Report & ideas')}
            </button>
          )}
          <ExternalLink className="btn secondary block" href={DISCORD_INVITE}>
            <DiscordMark /> {t(IS_ACTIVITY ? 'Join the Marralhinha server' : 'Join the official Discord')}
          </ExternalLink>
        </div>
      </div>
    </div>,
    table ? document.body : document.querySelector('.app') || document.body
  );
}

function ColourMarble({ colour }) {
  return colour ? <span className="marble-dot mini" style={{ '--seat': colour.main, '--seat-light': colour.light }} aria-hidden="true" /> : <span className="favorite-neutral" aria-hidden="true" />;
}

// Which colour you'd like to sit at: used for quick play, new rooms, and joining rooms when it's free
function FavoriteColor() {
  const t = useT();
  const { favoriteSeat } = useSettings();
  const options = [...SEAT_COLORS.map((c, seat) => ({ seat, ...c })), { seat: null, name: 'Any' }];
  const label = t('Favourite colour');
  return (
    <div className="setting favorite-color">
      <div className="setting-head">
        <span className="setting-label">{label}</span>
        <span className="setting-hint">{t('you get it whenever the seat is free')}</span>
      </div>
      <div className="favorite-select">
        <ColourMarble colour={SEAT_COLORS[favoriteSeat]} />
        <select aria-label={label} value={favoriteSeat ?? ''} onChange={(e) => updateSettings({ favoriteSeat: e.target.value === '' ? null : Number(e.target.value) })}>
          {options.map((o) => <option key={o.name} value={o.seat ?? ''}>{t(o.name)}</option>)}
        </select>
      </div>
    </div>
  );
}

function PainterColor({ saved, onPick }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef(null);
  const trigger = useRef(null);
  const menu = useRef(null);
  const list = useRef(null);
  const { painterCustoms = [], favoriteSeat } = useSettings();
  const spec = saved || CLASSIC_IDS[favoriteSeat] || null;
  const hex = spec?.startsWith('#');
  const customColours = new Set(hex ? [...painterCustoms, spec] : painterCustoms);
  const options = [
    { spec: null, label: t('Any') },
    ...COLOR_PALETTE.map((colour) => ({ spec: colour.id, colour, label: t(colour.name) })),
    ...[...customColours].map((value) => ({ spec: value, colour: rawTripletFromHex(value), label: value.toUpperCase() })),
  ];
  const selected = Math.max(0, options.findIndex((option) => option.spec === spec));
  const current = options[selected];
  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    placePainterMenu(trigger.current, menu.current);
    list.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!ref.current?.contains(e.target) && !menu.current?.contains(e.target)) close();
    };
    const onScroll = (e) => {
      if (!(e.target instanceof Node && menu.current?.contains(e.target))) close();
    };
    const viewport = window.visualViewport;
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    viewport?.addEventListener('scroll', close);
    viewport?.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      viewport?.removeEventListener('scroll', close);
      viewport?.removeEventListener('resize', close);
    };
  }, [close, open]);
  useEffect(() => {
    const box = list.current;
    const row = box?.children[active];
    if (!open || !row) return;
    const viewport = box.getBoundingClientRect();
    const option = row.getBoundingClientRect();
    if (option.top < viewport.top) box.scrollTop += option.top - viewport.top;
    else if (option.bottom > viewport.bottom) box.scrollTop += option.bottom - viewport.bottom;
  }, [active, open]);
  const choose = (next) => {
    close();
    const seat = CLASSIC_IDS.indexOf(next);
    updateSettings({ favoriteSeat: seat < 0 ? null : seat });
    if ((saved || null) !== next) onPick(next);
  };
  const show = () => {
    setActive(selected);
    setOpen(true);
  };
  const onListKey = (e) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End', ' ', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'ArrowUp') setActive(Math.max(0, active - 1));
    else if (e.key === 'ArrowDown') setActive(Math.min(options.length - 1, active + 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(options.length - 1);
    else if (options[active]) choose(options[active].spec);
  };
  return (
    <div className="setting painter-color" ref={ref} onBlur={(e) => {
      if (e.relatedTarget && !ref.current?.contains(e.relatedTarget) && !menu.current?.contains(e.relatedTarget)) setOpen(false);
    }} onKeyDown={(e) => {
      if (open && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }}>
      <span className="setting-label" id={id + '-label'}>{t('Favourite colour')}</span>
      <button ref={trigger} type="button" className="paint-select" aria-haspopup="listbox" aria-expanded={open}
        aria-labelledby={id + '-label ' + id + '-value'} aria-controls={open ? id : undefined}
        onClick={() => open ? close() : show()}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            show();
          }
        }}>
        <ColourMarble colour={current.colour} />
        <span id={id + '-value'}>{current.label}</span>
      </button>
      {open && createPortal(
        <div className="paint-select-menu" ref={menu} onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          if (e.shiftKey && e.target === list.current) {
            e.preventDefault();
            close();
          } else if (!e.shiftKey && menu.current.lastElementChild.lastElementChild.contains(e.target)) {
            close();
          }
        }}>
          <div ref={list} id={id} role="listbox" className="paint-select-options" tabIndex={0} aria-labelledby={id + '-label'}
            aria-activedescendant={options[active] ? id + '-' + active : undefined} onKeyDown={onListKey}>
            {options.map((option, i) => (
              <button key={option.spec || 'any'} id={id + '-' + i} type="button" role="option" tabIndex={-1}
                aria-selected={i === selected} className={i === active ? 'active' : undefined} onClick={() => choose(option.spec)}>
                <ColourMarble colour={option.colour} />
                {option.label}
                {i === selected && <Check size={16} />}
              </button>
            ))}
          </div>
          <div className="paint-pop-foot">
            <label className="paint-chip hex" title={t('Pick any colour')}>
              {t('Custom')}
              <HexInput
                value={current.colour?.main || '#8a5cf6'}
                onCommit={(value) => {
                  saveCustomColor(value);
                  choose(value.toLowerCase());
                }}
                aria-label={t('Custom Painter colour')}
              />
            </label>
            {hex && painterCustoms.includes(spec) && (
              <button type="button" className="paint-chip forget" title={t('Remove {color} from saved colours', { color: spec.toUpperCase() })} onClick={() => {
                list.current?.focus();
                removeCustomColor(spec);
              }}>
                {t('Forget')}
              </button>
            )}
          </div>
        </div>,
        trigger.current.closest('.modal-backdrop')
      )}
    </div>
  );
}

export function AutoRollToggle() {
  const t = useT();
  const { autoRoll } = useSettings();
  return (
    <label className="switch-row" title={t("Roll automatically when it's your turn")}>
      <input type="checkbox" checked={autoRoll} onChange={(e) => updateSettings({ autoRoll: e.target.checked })} />
      <span className="switch" aria-hidden="true" />
      <span className="switch-text">
        {t('Auto-roll')}
        <span className="switch-sub">{t("Roll the dice automatically when it's your turn. You still pick the marble.")}</span>
      </span>
    </label>
  );
}

export function SettingsButton({ className = 'icon-btn', onReport, account, onPainterColor, table = false }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  return (
    <>
      <button ref={trigger} className={className} onClick={() => setOpen(true)} aria-label={t('Settings')} title={t('Settings')}>
        <Gear />
      </button>
      {open && <SettingsModal onClose={() => setOpen(false)} onReport={onReport} account={account} onPainterColor={onPainterColor} table={table} returnFocus={trigger} />}
    </>
  );
}
