// Year-agnostic Central-time windows like { from: '10-01', to: '10-31' }, inclusive; from > to wraps past New Year
const SEASON_TZ = 'America/Chicago';
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: SEASON_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

const wallClock = (now) => Object.fromEntries(fmt.formatToParts(new Date(now)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));

const monthDay = (now) => {
  const { month, day } = wallClock(now);
  return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

const offsetAt = (t) => {
  const w = wallClock(t);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - t;
};

const nextSeasonMidnight = (now = Date.now()) => {
  const t = Math.floor(now / 1000) * 1000;
  const w = wallClock(t);
  const midnight = Date.UTC(w.year, w.month - 1, w.day + 1);
  return midnight - offsetAt(midnight - offsetAt(t));
};

const inSeason = (season, now = Date.now()) => {
  if (!season) return true;
  const today = monthDay(now);
  return season.from <= season.to ? today >= season.from && today <= season.to : today >= season.from || today <= season.to;
};

module.exports = { inSeason, nextSeasonMidnight };
