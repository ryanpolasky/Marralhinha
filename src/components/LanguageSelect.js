import React from 'react';
import { LANGUAGE_OPTIONS } from '../i18n';

export default function LanguageSelect({ placeholder, onSelect, ...props }) {
  return (
    <select className="language-select" onChange={(e) => onSelect(e.target.value || null)} {...props}>
      <option value="">{placeholder}</option>
      {Object.entries(LANGUAGE_OPTIONS).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
  );
}
