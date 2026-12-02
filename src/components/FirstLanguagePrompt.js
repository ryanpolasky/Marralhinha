import React, { useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { updateSettings, useSettings } from '../game/settings';
import { detectLanguage, LANGUAGE_OPTIONS, translate } from '../i18n';
import { Check, Close } from './Icons';

function finish(language, notify) {
  updateSettings(language ? { language, languagePromptSeen: true } : { languagePromptSeen: true });
  if (language && language !== 'en') notify?.(translate(language, 'This language was auto-translated — please report any weird translations in Report & ideas.'));
}

export default function FirstLanguagePrompt({ locale, notify }) {
  const { language, languagePromptSeen } = useSettings();
  const title = useId();
  const panel = useRef(null);
  const visible = !language && !languagePromptSeen;
  useLayoutEffect(() => {
    if (!visible) return;
    const previous = document.activeElement;
    panel.current?.focus();
    return () => previous?.focus();
  }, [visible]);

  if (!visible) return null;
  const detected = detectLanguage(locale || navigator.language);
  const t = (text) => translate(detected || 'en', text);
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish();
    }
    if (e.key === 'Tab') {
      const buttons = panel.current.querySelectorAll('button');
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (e.shiftKey && (e.target === first || e.target === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && e.target === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  return createPortal(
    <div className="modal-backdrop first-language-backdrop" onClick={() => finish()}>
      <section ref={panel} tabIndex={-1} className="panel modal first-language" role="dialog" aria-modal="true" aria-labelledby={title} lang={detected || 'en'} onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id={title}>{t('Choose your language')}</h2>
          <button type="button" className="icon-close" onClick={() => finish()} aria-label={t('Close')}><Close /></button>
        </div>
        <ul className="first-language-options">
          {Object.entries(LANGUAGE_OPTIONS).map(([code, name]) => (
            <li key={code}>
              <button type="button" className={detected === code ? 'detected' : undefined} onClick={() => finish(code, notify)}>
                <span lang={code}>{name}</span>
                {detected === code && <span className="first-language-detected"><Check />{t('Detected')}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>,
    document.querySelector('.app') || document.body
  );
}
