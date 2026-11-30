import { useEffect, useState } from 'react';
import { packInSeason } from './catalog';

export function christmasEnabled(search, now = Date.now()) {
  const override = new URLSearchParams(search).get('christmas');
  if (override === 'on') return true;
  if (override === 'off') return false;
  return packInSeason('christmas', now);
}

export function useChristmasEnabled() {
  const [enabled, setEnabled] = useState(() => christmasEnabled(window.location.search));
  useEffect(() => {
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      setEnabled(christmasEnabled(window.location.search, now));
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
  return enabled;
}
