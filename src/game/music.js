import { getSettings, onSettingsChange } from './settings';
import catalog from '../shared/cosmetics.json';

const MUSIC_GAIN = 0.5;
const NORMAL_TRACK = `${process.env.PUBLIC_URL || ''}/audio/marralhinha.mp3`;
const CHRISTMAS_TRACK = `${process.env.PUBLIC_URL || ''}/audio/marralhinha-christmas.mp3`;
const BOARD_TRACKS = Object.fromEntries(catalog.items.filter((item) => item.music).map((item) => [item.id, `${process.env.PUBLIC_URL || ''}/audio/${item.music}`]));

let track = null;
let christmas = false;
let board = null;
let source = null;
let hidden = false;
let duck = 1;
let duckTimer = null;
let fadeFrame = null;

const targetVolume = () => MUSIC_GAIN * getSettings().music * duck;

function applyPlayback() {
  if (!track) return;
  if (hidden || getSettings().music <= 0) {
    track.pause();
  } else if (track.paused) {
    track.play().catch((error) => {
      if (error.name !== 'AbortError' && error.name !== 'NotSupportedError') console.warn('Background music playback failed', error);
    });
  }
}

function applySettings() {
  if (!track) return;
  cancelAnimationFrame(fadeFrame);
  track.volume = targetVolume();
  applyPlayback();
}

const currentTrack = () => BOARD_TRACKS[board] || (christmas ? CHRISTMAS_TRACK : NORMAL_TRACK);

function selectTrack(next) {
  if (!track || source === next) return;
  source = next;
  track.src = next;
  applyPlayback();
}

export function setChristmasMusic(enabled) {
  if (christmas === enabled) return;
  christmas = enabled;
  selectTrack(currentTrack());
}

export function setBoardMusic(itemId) {
  const next = BOARD_TRACKS[itemId] ? itemId : null;
  if (board === next) return;
  board = next;
  selectTrack(currentTrack());
}

function fadeTo(volume, ms) {
  if (!track) return;
  cancelAnimationFrame(fadeFrame);
  const from = track.volume;
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    track.volume = Math.max(0, Math.min(1, from + (volume - from) * t));
    if (t < 1) fadeFrame = requestAnimationFrame(step);
  };
  fadeFrame = requestAnimationFrame(step);
}

// Softens the music under a fanfare (e.g. the win jingle), then fades it back
export function duckMusic(ms = 3000, level = 0.25) {
  if (!track) return;
  clearTimeout(duckTimer);
  duck = level;
  fadeTo(targetVolume(), 250);
  duckTimer = setTimeout(() => {
    duck = 1;
    fadeTo(targetVolume(), 1200);
  }, ms);
}

// Silence that holds until unduckMusic; works before the track exists too, since startMusic reads duck
export function muteMusic() {
  clearTimeout(duckTimer);
  duck = 0;
  fadeTo(targetVolume(), 250);
}

export function unduckMusic(ms = 600) {
  clearTimeout(duckTimer);
  duck = 1;
  fadeTo(targetVolume(), ms);
}

// Called on every user gesture: if an earlier play() was blocked by autoplay rules, the next gesture retries it
export function startMusic() {
  if (track) return applySettings();
  track = new Audio();
  hidden = document.hidden;
  track.loop = true;
  track.preload = 'auto';
  track.volume = targetVolume();
  track.addEventListener('error', () => {
    if (!track.error || source === NORMAL_TRACK) return;
    selectTrack(source === CHRISTMAS_TRACK ? NORMAL_TRACK : christmas ? CHRISTMAS_TRACK : NORMAL_TRACK);
  });
  selectTrack(currentTrack());
  onSettingsChange(applySettings);
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    applySettings();
  });
}
