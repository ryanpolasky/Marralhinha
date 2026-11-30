import React, { useState } from 'react';
import { SEAT_COLORS } from '../game/geometry';
import { randomNickname } from '../game/fun';
import RulesButton from './Rules';
import { DieIcon } from './Icons';
import { Credit, LegalLinks } from './About';
import InstallButton from './Install';
import ResumeSaved from './ResumeSaved';
import { useT } from '../i18n';

export function Logo() {
  return (
    <h1 className="logo" aria-label="Marralhinha">
      {'Marralhinha!'.split('').map((ch, i) => (
        <span key={i} style={{ '--c': SEAT_COLORS[i % 4].main, '--d': `${i * 0.07}s` }}>
          {ch}
        </span>
      ))}
    </h1>
  );
}

const PRONUNCIATION_HINT = 'IPA /mɐʁɐˈʎiɲɐ/. Stress on "LEEN". The "rr" is a throaty sound, like a soft French R (an "h" is a good stand-in), "lh" sounds like the "lli" in million, and "nh" like the "ny" in canyon.';

function sayIt() {
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel();
  const voices = synth.getVoices();
  const voice = voices.find((v) => v.lang === 'pt-PT') || voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
  const utterance = new SpeechSynthesisUtterance(voice ? 'Marralhinha' : 'mah hah LEEN yah');
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = 0.85;
  synth.speak(utterance);
}

const SpeakerIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 9v6h4l5 4V5L8 9H4z" />
    <path d="M16.5 8.5a5 5 0 0 1 0 7" />
  </svg>
);

export function Pronunciation() {
  const t = useT();
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const content = (
    <>
      {canSpeak && <SpeakerIcon />}
      <span>
        {t('say it like')} <b>mah-hah-LEEN-yah</b>
      </span>
    </>
  );
  return canSpeak ? (
    <button type="button" className="pronounce" onClick={sayIt} title={t(PRONUNCIATION_HINT)} aria-label={t('Hear how to pronounce Marralhinha')}>
      {content}
    </button>
  ) : (
    <span className="pronounce" title={t(PRONUNCIATION_HINT)}>
      {content}
    </span>
  );
}

export default function Home({ name, onNameChange, initialCode, busy, onCreate, onQuickPlay, onJoin, onLocal, onResume, onDiscard, onDeparture }) {
  const t = useT();
  const [code, setCode] = useState(initialCode || '');
  const [spin, setSpin] = useState(0);
  const nameOk = name.trim().length > 0;
  const invited = /^[A-Z0-9]{4}$/.test(initialCode || '');
  // Only grab focus on mouse/trackpad devices without a name yet, so phones don't pop the keyboard over the menu
  const [autoFocusName] = useState(() => !name.trim() && window.matchMedia?.('(pointer: fine)').matches);
  const depart = (action) => (event) => {
    onDeparture?.(event.currentTarget);
    action();
  };

  return (
    <div className="screen">
      <div className="panel home">
        <div className="home-brand">
          <div className="logo-wrap">
            <div className="logo-marbles" aria-hidden="true">
              {SEAT_COLORS.map((c, i) => (
                <span key={i} className="marble-dot" style={{ '--seat': c.main, '--seat-light': c.light, '--i': i }} />
              ))}
            </div>
            <Logo />
          </div>
          <Pronunciation />
          <p className="tagline">{t('The marble game from Terceira, Açores')}</p>
        </div>
        <div className="home-main">
        {invited && <div className="invite-banner">{t("You've been invited to a game! Pick a name, then hop in.")}</div>}

        <label className="field">
          <span>{t('Your name')}</span>
          <div className="name-row">
            <input value={name} maxLength={16} placeholder={t('Enter a nickname')} onChange={(e) => onNameChange(e.target.value)} autoFocus={autoFocusName} />
            <button
              type="button"
              className="dice-btn"
              title={t('Random nickname')}
              aria-label={t('Random nickname')}
              style={{ '--spin': `${spin * 360}deg` }}
              onClick={() => {
                setSpin((s) => s + 1);
                onNameChange(randomNickname());
              }}
            >
              <DieIcon size={24} />
            </button>
          </div>
        </label>

        {invited ? (
          <>
            <button className="btn primary big block play-btn" disabled={!nameOk || busy} onClick={depart(() => onJoin(initialCode))}>
              {t('Join room {code}', { code: initialCode })}
            </button>
            <button className="btn ghost block" disabled={!nameOk || busy} onClick={depart(onCreate)}>
              {t('Create my own room instead')}
            </button>
          </>
        ) : (
          <>
            <button className="btn primary big block play-btn" disabled={!nameOk || busy} onClick={depart(onCreate)}>
              {t('Create a room for friends')}
            </button>
            <div className="home-pair">
              <button className="btn secondary" disabled={!nameOk || busy} onClick={depart(onQuickPlay)} title={t('Quick play against bots')}>
                {t('vs. Bots')}
              </button>
              <button className="btn secondary" onClick={depart(onLocal)} title={t('Pass & play or round the table on one device')}>
                {t('Local')}
              </button>
            </div>
            {onResume && <ResumeSaved label={t('Resume your pass & play game')} onResume={depart(onResume)} onDiscard={onDiscard} />}
          </>
        )}

        {!invited && (
          <>
            <div className="divider">
              <span>{t('got a code?')}</span>
            </div>
            <form
              className="join-row"
              onSubmit={(e) => {
                e.preventDefault();
                const button = e.nativeEvent.submitter || e.currentTarget.querySelector('button[type="submit"]');
                if (button) onDeparture?.(button);
                onJoin(code);
              }}
            >
              <input
                className="code-input"
                value={code}
                maxLength={4}
                placeholder={t('CODE')}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                aria-label={t('Room code')}
              />
              <button className="btn secondary" type="submit" disabled={!nameOk || code.length !== 4 || busy}>
                {t('Join')}
              </button>
            </form>
          </>
        )}

        {!nameOk && <p className="hint">{t('Pick a name (or roll one) to start playing')}</p>}
        </div>
        <div className="home-footer">
          <RulesButton className="btn link" />
          <InstallButton />
          <LegalLinks className="inline" />
        </div>
      </div>
      <div className="screen-foot">
        <Credit className="corner" />
      </div>
    </div>
  );
}
