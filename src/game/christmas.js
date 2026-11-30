import { useEffect, useState } from 'react';
import { packInSeason } from './catalog';

export const CHRISTMAS_HOME_STYLE = 'snow';
const PREVIEWS = ['snow', 'hearth', 'table'];

export function christmasStyle(search, now = Date.now()) {
  const override = new URLSearchParams(search).get('christmas');
  if (override === 'off') return null;
  if (PREVIEWS.includes(override)) return override;
  return packInSeason('christmas', now) ? CHRISTMAS_HOME_STYLE : null;
}

export function useChristmasStyle() {
  const [style, setStyle] = useState(() => christmasStyle(window.location.search));
  useEffect(() => {
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      setStyle(christmasStyle(window.location.search, now));
      const midnight = new Date(now).setUTCHours(24, 0, 0, 0);
      timer = setTimeout(refresh, midnight - now);
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('popstate', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('popstate', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return style;
}
