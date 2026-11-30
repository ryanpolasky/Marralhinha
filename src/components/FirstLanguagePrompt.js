import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { updateSettings, useSettings } from '../game/settings';
import { detectLanguage, LANGUAGE_OPTIONS, translate } from '../i18n';
import { Close } from './Icons';
import LanguageSelect from './LanguageSelect';

function finish(language) {
  updateSettings(language ? { language, languagePromptSeen: true } : { languagePromptSeen: true });
}

export default function FirstLanguagePrompt({ locale }) {
  const { language, languagePromptSeen } = useSettings();
  const title = useId();
  const panel = useRef(null);
  const visible = !language && !languagePromptSeen;
  useLayoutEffect(() => {
    const el = panel.current;
    const app = el?.closest('.app');
    if (!app) return;
    const measure = () => app.style.setProperty('--first-language-height', `${el.offsetHeight}px`);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    measure();
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      app.style.removeProperty('--first-language-height');
    };
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented) finish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  if (!visible) return null;
  const detected = detectLanguage(locale || navigator.language);
  const t = (text, values) => translate(detected || 'en', text, values);
  return (
    <section ref={panel} className="panel first-language" aria-labelledby={title} lang={detected || 'en'}>
      <div className="first-language-head">
        <h2 id={title}>{detected ? t('Playing in {language}?', { language: LANGUAGE_OPTIONS[detected] }) : 'Choose your language'}</h2>
        <button type="button" className="icon-btn" onClick={() => finish()} aria-label={t('Close')}><Close /></button>
      </div>
      <div className="first-language-actions">
        {detected && <button type="button" className="btn primary" onClick={() => finish(detected)}>{t('Yes')}</button>}
        <LanguageSelect
          aria-label={detected ? t('Change language') : undefined}
          aria-labelledby={detected ? undefined : title}
          placeholder={detected ? t('Change') : 'Select a language'}
          value=""
          onSelect={(code) => code && finish(code)}
        />
      </div>
    </section>
  );
}
