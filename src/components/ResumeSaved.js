import React from 'react';
import { Trash } from './Icons';
import { useT } from '../i18n';

export default function ResumeSaved({ label, onResume, onDiscard }) {
  const t = useT();
  return (
    <div className="resume-saved">
      <button className="btn ghost block" onClick={onResume}>
        {label}
      </button>
      <button className="icon-btn resume-trash" onClick={onDiscard} aria-label={t('Delete saved game')} title={t('Delete saved game')}>
        <Trash />
      </button>
    </div>
  );
}
