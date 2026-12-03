const NORMAL = '/audio/marralhinha.mp3';
const CHRISTMAS = '/audio/marralhinha-christmas.mp3';
const WELLSPRING = '/audio/marralhinha-wellspring.mp3';
const BLITZ = '/audio/marralhinha-blitz.mp3';

const audioInstances = [];
const originalAudio = global.Audio;
const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
let visibility;
let settings;
let changed;
let music;
let addListener;

class TestAudio extends EventTarget {
  constructor() {
    super();
    this.paused = true;
    this.pause = jest.fn(() => { this.paused = true; });
    this.play = jest.fn(async () => { this.paused = false; });
    audioInstances.push(this);
  }

  set src(value) {
    this.path = value;
    this.paused = true;
    this.error = null;
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  audioInstances.length = 0;
  settings = { music: 0.8 };
  global.Audio = TestAudio;
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const listen = document.addEventListener;
  addListener = jest.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type === 'visibilitychange') visibility = listener;
    listen.call(document, type, listener, options);
  });
  jest.isolateModules(() => {
    jest.doMock('./settings', () => ({
      getSettings: () => settings,
      onSettingsChange: (fn) => { changed = fn; },
    }));
    music = require('./music');
  });
});

function startPlayer() {
  music.startMusic();
  addListener.mockRestore();
  return audioInstances[0];
}

afterEach(() => {
  if (visibility) document.removeEventListener('visibilitychange', visibility);
  visibility = null;
  jest.restoreAllMocks();
  global.Audio = originalAudio;
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
  else delete document.hidden;
  jest.useRealTimers();
});

test('seasonal selection is gesture gated, falls back on a missing asset, and retries next season', () => {
  music.setChristmasMusic(true);
  expect(audioInstances).toHaveLength(0);
  const player = startPlayer();
  expect(player.path).toBe(CHRISTMAS);
  expect(player.loop).toBe(true);
  expect(player.play).toHaveBeenCalledTimes(1);
  player.error = { code: 4 };
  player.dispatchEvent(new Event('error'));
  expect(player.path).toBe(NORMAL);
  expect(player.play).toHaveBeenCalledTimes(2);
  music.startMusic();
  expect(audioInstances).toHaveLength(1);
  expect(player.path).toBe(NORMAL);
  music.setChristmasMusic(false);
  music.setChristmasMusic(true);
  expect(player.path).toBe(CHRISTMAS);
  music.setChristmasMusic(false);
  expect(player.path).toBe(NORMAL);
});

test('board music wins over seasonal music and follows live board swaps', () => {
  music.setChristmasMusic(true);
  const player = startPlayer();
  expect(player.path).toBe(CHRISTMAS);
  music.setBoardMusic('board.wellspring');
  expect(player.path).toBe(WELLSPRING);
  music.setChristmasMusic(false);
  expect(player.path).toBe(WELLSPRING);
  music.setBoardMusic('board.blitz');
  expect(player.path).toBe(BLITZ);
  music.setChristmasMusic(true);
  expect(player.path).toBe(BLITZ);
  music.setBoardMusic('board.oak');
  expect(player.path).toBe(CHRISTMAS);
  music.setBoardMusic('board.wellspring');
  music.setBoardMusic(null);
  expect(player.path).toBe(CHRISTMAS);
  music.setChristmasMusic(false);
  expect(player.path).toBe(NORMAL);
});

test('track changes keep current duck, activity mute, and user volume and visibility', () => {
  const player = startPlayer();
  expect(player.volume).toBeCloseTo(0.4);
  music.duckMusic(1000, 0.25);
  jest.advanceTimersByTime(300);
  music.setChristmasMusic(true);
  expect(player.volume).toBeCloseTo(0.1);
  jest.advanceTimersByTime(2000);
  expect(player.volume).toBeCloseTo(0.4);
  music.muteMusic();
  jest.advanceTimersByTime(300);
  music.setChristmasMusic(false);
  expect(player.volume).toBe(0);
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new Event('visibilitychange'));
  music.setChristmasMusic(true);
  expect(player.paused).toBe(true);
  settings.music = 0;
  changed();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(player.paused).toBe(true);
  settings.music = 0.6;
  music.unduckMusic();
  changed();
  expect(player.paused).toBe(false);
  expect(player.volume).toBeCloseTo(0.3);
});
