import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SEAT_COLORS } from '../game/geometry';
import { openExternal } from '../net/auth';
import { IS_ACTIVITY } from '../net/config';
import { useT } from '../i18n';

export const AUTHOR = {
  name: 'Ryan',
};

const SITE = IS_ACTIVITY ? 'https://marralhinha.app' : '';
export const LEGAL = { rules: `${SITE}/how-to-play`, terms: `${SITE}/terms`, privacy: `${SITE}/privacy` };
export const DISCORD_INVITE = 'https://discord.gg/T4Efqprrd8';

export function ExternalLink({ href, children, className }) {
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        e.preventDefault();
        openExternal(href);
      }}
    >
      {children}
    </a>
  );
}

export function LegalLinks({ className = '' }) {
  const t = useT();
  return (
    <div className={`legal-links ${className}`}>
      <ExternalLink href={LEGAL.terms}>{t('Terms of Service')}</ExternalLink>
      <span aria-hidden="true">·</span>
      <ExternalLink href={LEGAL.privacy}>{t('Privacy Policy')}</ExternalLink>
    </div>
  );
}

export const Heart = ({ size = 14 }) => (
  <svg className="heart" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M12 21s-7.5-4.6-10-9.3C.3 8.4 2.1 4.5 5.9 4.1 8.2 3.9 10 5.2 12 7.4c2-2.2 3.8-3.5 6.1-3.3 3.8.4 5.6 4.3 3.9 7.6C19.5 16.4 12 21 12 21z" />
  </svg>
);

export function AboutModal({ onClose }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal about" role="dialog" aria-label={t('About this game')} onClick={(e) => e.stopPropagation()}>
        <div className="about-marbles" aria-hidden="true">
          {SEAT_COLORS.map((c, i) => (
            <span key={i} className="marble-dot" style={{ '--seat': c.main, '--seat-light': c.light, '--i': i }} />
          ))}
        </div>
        <h2>{t('About this game')}</h2>
        <div className="about-body">
          <div className="about-story">
            <p>
              Hi, I'm <b>{AUTHOR.name}</b>! I played Marralhinha a ton with my mom, who was born in the Açores. It's the kind of game that turns a quiet evening
              into hours of lucky sixes, groans, and marbles getting sent back home.
            </p>
            <p>
              I built Marralhinha Online to eternalize the game we love and share it with everyone, whether you grew up playing it on Terceira or you're
              discovering it for the very first time.
            </p>
            <p className="about-dedication">
              <Heart /> For my mom :)
            </p>
          </div>
          <div className="about-contact">
            <div className="about-links">
              <ExternalLink className="btn ghost" href={DISCORD_INVITE}>
                Join the Discord
              </ExternalLink>
            </div>
            <p className="muted small-text">
              Questions, bugs, or a house rule I got wrong? Drop by the official Discord or send a note with the in-game Report button.
            </p>
          </div>
        </div>
        <button className="btn primary" onClick={onClose}>
          Thanks for playing!
        </button>
        <LegalLinks />
      </div>
    </div>,
    document.body
  );
}

export function Credit({ className = '' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`credit ${className}`} onClick={() => setOpen(true)}>
        Made with <Heart /> by {AUTHOR.name}
      </button>
      {open && <AboutModal onClose={() => setOpen(false)} />}
    </>
  );
}
