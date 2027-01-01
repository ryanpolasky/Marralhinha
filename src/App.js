import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import { socket, request } from './net/socket';
import { mergeRoomState, patchRoomState } from './net/roomState';
import { api, post, setToken } from './net/api';
import { bootstrapAuth, startDiscordLogin, logout, onPreviewMode } from './net/auth';
import { IS_ACTIVITY } from './net/config';
import { unlockAudio, sfx } from './game/sound';
import { getSettings, updateSettings, useSettings } from './game/settings';
import { LocaleContext, translate, useLanguage } from './i18n';
import PingMenu from './components/PingMenu';
import Toast from './components/Toast';
import { setBoardMusic, setChristmasMusic, startMusic } from './game/music';
import { useChristmasEnabled } from './game/christmas';
import { CURRENCY } from './game/catalog';
import { warmBoardSkin } from './game/skinWarm';
import { quality } from './three/quality';
import { PING_LIFE_MS, START_WHEEL_SPIN_MS, coveringTurn } from './game/moves';
import { useHandoff, useRollPending, useStartPending } from './game/pending';
import BOARDS from './shared/boards.json';
import Home from './components/Home';
import ChristmasHome from './components/ChristmasHome';
import ChristmasWipe from './components/ChristmasWipe';
import Lobby from './components/Lobby';
import { ActiveRules, useLobbyRules } from './components/HouseRules';
import LocalLobby from './components/LocalLobby';
import { LocalRoom, loadLocal, loadLocalLobby, savedGameExists, savedGameAt, discardSavedGame } from './local/LocalRoom';
import { applyUpdate } from './serviceWorkerRegistration';
import { useWakeLock } from './game/wakeLock';
import Game, { FLOAT_MS } from './components/Game';
import useMedia, { PHONE_QUERY } from './components/useMedia';
import AccountBar from './components/AccountBar';
import FirstLanguagePrompt from './components/FirstLanguagePrompt';
import Shop from './components/Shop';
import Locker from './components/Locker';
import Admin from './components/Admin';
import Profile from './components/Profile';
import PlayerCard from './components/PlayerCard';
import Leaderboard from './components/Leaderboard';
import ChillZoneBoard from './components/ChillZoneBoard';
import VcHub from './components/VcHub';
import LuckyClaim from './components/LuckyClaim';
import { ReportModal, RepliesModal } from './components/Reports';
import { ThanksModal } from './components/Thanks';
import { DialogHost, ask } from './components/Dialog';

const Scene = lazy(() => import(/* webpackPreload: true */ './three/Scene'));

const ROOM_KEY = 'marralhinha:room';
const NO_NAMES = [null, null, null, null];
const NO_PINGS = [];

const base = { zone: 'base' };
const track = (idx) => ({ zone: 'track', idx });
const home = (slot) => ({ zone: 'home', slot });
const DEMO_BOARD = {
  active: [0, 1, 2, 3],
  marbles: [
    [track(5), track(13), base, base, base],
    [track(27), home(4), track(20), base, base],
    [{ zone: 'center' }, track(44), track(36), base, base],
    [track(58), track(52), home(4), home(3), base],
  ],
  lastMove: null,
  lastRoll: null,
  turn: null,
};
const DEMO_SKINS = [null, { marble: 'marble.galaxy', dice: 'dice.gold' }, { marble: 'marble.gold' }, { marble: 'marble.lava' }];

class SceneBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <div className="scene-error">Your browser couldn't start the 3D board. Try enabling hardware acceleration or another browser.</div>;
    return this.props.children;
  }
}

// The starter's board is part of the wheel's reveal: keep your own board until the wheel lands
function useBoardRevealed(game) {
  const pick = game?.pick;
  const wait = pick?.reason === 'wheel' ? START_WHEEL_SPIN_MS - (Date.now() - pick.t) : 0;
  const [, tick] = useState(0);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => tick((n) => n + 1), wait + 20);
    return () => clearTimeout(timer);
  }, [wait > 0, pick?.t]); // eslint-disable-line react-hooks/exhaustive-deps
  return wait <= 0;
}

// Favourite colour from Settings, sent whenever we take a seat so the server can give it to us if it's free
const favorite = () => getSettings().favoriteSeat;
const creationPreferences = () => ({ prefer: favorite(), defaults: getSettings().defaultRules });

const storedRoom = () => {
  try {
    return localStorage.getItem(ROOM_KEY);
  } catch {
    return null;
  }
};
const urlCode = () => (new URLSearchParams(window.location.search).get('room') || '').toUpperCase();
const setUrl = (code) => {
  if (IS_ACTIVITY) return;
  const christmas = new URLSearchParams(window.location.search).get('christmas');
  const params = new URLSearchParams();
  if (code) params.set('room', code);
  if (christmas === 'on' || christmas === 'off') params.set('christmas', christmas);
  const search = params.toString();
  window.history.replaceState(null, '', search ? `?${search}` : window.location.pathname);
};

const App = () => {
  const [account, setAccount] = useState(null);
  const language = useLanguage(account?.locale);
  const { language: chosenLanguage } = useSettings();
  const languageSync = useRef(null);
  useEffect(() => {
    if (!account?.id) return;
    const local = chosenLanguage || 'auto';
    if (languageSync.current?.id !== account.id) {
      languageSync.current = { id: account.id, value: account.language };
      if (account.language && account.language !== local) {
        updateSettings({ language: account.language === 'auto' ? null : account.language, languagePromptSeen: true });
        return;
      }
    }
    if (local === languageSync.current.value || (!languageSync.current.value && local === 'auto')) return;
    languageSync.current.value = local;
    post('/me/language', { language: local }).catch(() => {});
  }, [account?.id, account?.language, chosenLanguage]);
  const t = (text) => translate(language, text);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const [authError, setAuthError] = useState('');
  const [config, setConfig] = useState({ discord: false });
  const [name, setName] = useState('');
  const [session, setSession] = useState(null);
  const [room, setRoom] = useState(null);
  const roomRevRef = useRef({ code: null, rev: null });
  const [localView, setLocalView] = useState(null);
  const localLaunch = useRef(!IS_ACTIVITY && new URLSearchParams(window.location.search).has('local'));
  const localRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setInviteGone] = useState(0);
  const [toast, setToast] = useState(null);
  const [reactions, setReactions] = useState([]);
  const [floaters, setFloaters] = useState([]);
  const [pings, setPings] = useState([]);
  const [pingMenu, setPingMenu] = useState(null);
  const [preview, setPreview] = useState(false);
  // Team chat arrives on its own channel (never in the shared room state), tagged with the room it belongs to
  const [teamLog, setTeamLog] = useState({ code: null, entries: [] });
  const mySeatRef = useRef(-1);
  const [modal, setModal] = useState(null);
  const [luckyLater, setLuckyLater] = useState(false);
  const [unluckyLater, setUnluckyLater] = useState(false);
  // The player card being peeked at (right-clicked nameplates, end-screen rows, leaderboard rows)
  const [peek, setPeek] = useState(null);
  const [vcTables, setVcTables] = useState([]);
  const [vcHubMode, setVcHubMode] = useState(false);
  const [activityGuildId, setActivityGuildId] = useState(null);
  const mailShown = useRef(false);
  const sessionRef = useRef(null);
  const instanceRef = useRef(null);
  const guildRef = useRef(null);
  const channelRef = useRef(null);
  const vcHubRef = useRef(false);

  const notify = useCallback((text, tone = 'bad') => setToast({ text, tone, id: Math.random() }), []);
  const dismissToast = useCallback((id) => setToast((t) => (t && t.id === id ? null : t)), []);

  const saveSession = useCallback((next) => {
    sessionRef.current = next;
    setSession(next);
    try {
      if (next) localStorage.setItem(ROOM_KEY, next.code);
      else localStorage.removeItem(ROOM_KEY);
    } catch {}
    if (next) setUrl(next.code);
    else {
      roomRevRef.current = { code: null, rev: null };
      setRoom(null);
    }
  }, []);

  const enter = useCallback((res) => saveSession({ code: res.code, playerId: res.playerId }), [saveSession]);

  useEffect(() => {
    let cancelled = false;
    let unPreview = () => {};
    const resume = async () => {
      try {
        if (IS_ACTIVITY && instanceRef.current) {
          const base = { instanceId: instanceRef.current, guildId: guildRef.current, channelId: channelRef.current };
          if (vcHubRef.current) {
            const res = await request('room:listInstance', base);
            setVcTables(res.tables || []);
            return undefined;
          }
          // A reconnect claims its old seat back (prefer) instead of landing as a spectator after a restart
          const seat = mySeatRef.current;
          const prevCode = sessionRef.current?.code || undefined;
          const res = await request('room:joinInstance', {
            ...base,
            code: prevCode,
            seated: seat >= 0,
            spectate: prevCode ? seat < 0 : undefined,
            prefer: seat >= 0 ? seat : favorite(),
            defaults: getSettings().defaultRules,
          });
          request('room:listInstance', base).then((list) => setVcTables(list.tables || [])).catch(() => {});
          return enter(res);
        }
        const invite = urlCode();
        const saved = sessionRef.current?.code || storedRoom();
        // No saved room on this device? Pick up wherever this account is already seated (e.g. on another device)
        const code = invite ? (saved === invite ? invite : null) : saved || (await request('room:current')).code;
        if (code) {
          try {
            enter(await request('room:join', { code, prefer: favorite() }));
          } catch (err) {
            // Rooms live in server memory, so a missing saved room almost always means it closed or the server restarted
            if (/not found/i.test(err.message) && code === saved) throw new Error(`Room ${code} has closed (the game server may have restarted). Start a new one!`);
            throw err;
          }
        } else if (invite && !(await request('room:exists', { code: invite })).exists) {
          setUrl(null);
          setInviteGone((n) => n + 1);
        }
      } catch (err) {
        if (!IS_ACTIVITY) saveSession(null);
        notify(err.message);
      }
      return undefined;
    };
    const onConnect = () => {
      setConnected(true);
      setRestarting(false);
      resume();
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = async (err) => {
      if (err.message !== 'unauthorized' || cancelled) return;
      setToken(null);
      try {
        const res = await bootstrapAuth(name);
        setAccount(res.profile);
        socket.connect();
      } catch (e) {
        setAuthError(e.message);
      }
    };
    const onReaction = (reaction) => {
      const id = `${reaction.t}-${reaction.seat}-${Math.random()}`;
      if (reaction.spectator) {
        setFloaters((list) => [...list.slice(-23), { ...reaction, id, spread: list.length > 0 }]);
        sfx.pop();
        setTimeout(() => setFloaters((list) => list.filter((r) => r.id !== id)), FLOAT_MS);
        return;
      }
      setReactions((list) => [...list.filter((r) => r.seat !== reaction.seat), { ...reaction, id }]);
      sfx.pop();
      setTimeout(() => setReactions((list) => list.filter((r) => r.id !== id)), reaction.text ? 4500 : 2600);
    };
    const onRoomLeft = ({ code, reason, rejoin }) => {
      if (sessionRef.current?.code !== code) return;
      saveSession(null);
      setUrl(null);
      if (reason) notify(reason, 'good');
      if (rejoin && IS_ACTIVITY && instanceRef.current) resume();
    };
    // Newest two pings per sender; your own always show, others respect the "Show pings" setting
    const onPing = (ping) => {
      const mine = ping.seat !== null && ping.seat === mySeatRef.current;
      if (!mine && !getSettings().showPings) return;
      const sender = (p) => (p.seat === null ? `dev:${p.name}` : p.seat);
      setPings((list) => {
        const fromSender = list.filter((p) => sender(p) === sender(ping));
        const drop = fromSender.length >= 2 ? fromSender[0].id : null;
        return [...list.filter((p) => p.id !== drop), ping];
      });
      sfx.ping(ping.type, ping.scope === 'team');
      setTimeout(() => setPings((list) => list.filter((p) => p.id !== ping.id)), PING_LIFE_MS + 200);
    };
    const onTeamChat = (entry) => setTeamLog((log) => ({ ...log, entries: [...log.entries, entry].slice(-60) }));
    const onTeamLog = ({ code, entries }) => setTeamLog({ code, entries });
    const onLuckyChange = (message) => notify(message, 'good');
    const onMerged = () => {
      socket.once('disconnect', () => socket.connect());
      api('/me')
        .then(({ profile }) => {
          setAccount(profile);
          setName(profile.name);
          notify(`Account recovered. Welcome back, ${profile.name}!`, 'good');
        })
        .catch(() => {});
    };
    const onHost = ({ id, name }) => {
      const mine = id === sessionRef.current?.playerId;
      notify(mine ? "You're the host now. Start when ready." : `${name} is the host now`, 'good');
      (mine ? sfx.turn : sfx.pop)();
    };
    const onRematchVote = ({ id, name, on, fired }) => {
      if (id === sessionRef.current?.playerId || fired) return;
      notify(on ? `${name} wants a rematch` : `${name} backed out of the rematch`, 'good');
      sfx.pop();
    };
    const onTableEnded = ({ id, name }) => {
      setPings([]);
      setReactions([]);
      setFloaters([]);
      setTeamLog({ code: null, entries: [] });
      notify(id === sessionRef.current?.playerId ? 'You ended the game. Back to lobby.' : `${name} ended the game. Back to lobby.`, 'good');
      sfx.pop();
    };
    const onInactive = ({ minutes }) => notify(`This table closes in about ${minutes} minute${minutes === 1 ? '' : 's'} if nobody plays.`);
    const listeners = {
      connect: onConnect,
      disconnect: onDisconnect,
      connect_error: onConnectError,
      'room:joined': enter,
      'room:state': (next) => {
        roomRevRef.current = { code: next?.code || null, rev: typeof next?._rev === 'number' ? next._rev : null };
        setRoom((prev) => mergeRoomState(prev, next));
      },
      'room:patch': (patch) => {
        const cur = roomRevRef.current;
        if (!cur.code || cur.code !== patch?.code || cur.rev !== patch?.base) {
          socket.emit('room:resync');
          return;
        }
        roomRevRef.current = { code: patch.code, rev: patch.rev };
        setRoom((prev) => patchRoomState(prev, patch) || prev);
      },
      'room:reaction': onReaction,
      'room:ping': onPing,
      'room:teamChat': onTeamChat,
      'room:teamLog': onTeamLog,
      'room:left': onRoomLeft,
      'room:host': onHost,
      'room:rematch': onRematchVote,
      'room:tableEnded': onTableEnded,
      'room:inactive': onInactive,
      'instance:tables': ({ tables }) => Array.isArray(tables) && setVcTables(tables),
      'account:update': setAccount,
      'account:merged': onMerged,
      'luckiest:change': onLuckyChange,
      'server:restarting': () => setRestarting(true),
    };
    Object.entries(listeners).forEach(([event, fn]) => socket.on(event, fn));

    bootstrapAuth()
      .then(({ profile, notice, instanceId, guildId, channelId }) => {
        if (cancelled) return;
        instanceRef.current = instanceId || null;
        guildRef.current = guildId || null;
        channelRef.current = channelId || null;
        setActivityGuildId(guildId || null);
        setAccount(profile);
        setName(profile.name);
        if (notice) notify(notice, 'good');
        unPreview = onPreviewMode(setPreview);
        socket.connect();
      })
      .catch((err) => !cancelled && setAuthError(err.message));
    if (!IS_ACTIVITY) api('/config').then(setConfig).catch(() => {});

    return () => {
      cancelled = true;
      unPreview();
      Object.entries(listeners).forEach(([event, fn]) => socket.off(event, fn));
      socket.disconnect();
    };
  }, [enter, saveSession, notify]); // eslint-disable-line react-hooks/exhaustive-deps

  const christmas = useChristmasEnabled();
  const inChillZoneVc = Boolean(IS_ACTIVITY && activityGuildId && account?.chillZoneGuildId && activityGuildId === account.chillZoneGuildId);
  useEffect(() => setChristmasMusic(christmas && !inChillZoneVc), [christmas, inChillZoneVc]);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-christmas-ui', christmas && !inChillZoneVc);
    document.documentElement.toggleAttribute('data-chillzone-ui', inChillZoneVc);
  }, [christmas, inChillZoneVc]);

  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      startMusic();
    };
    const onDown = (e) => {
      unlock();
      const button = e.target.closest?.('button');
      if (button && !button.disabled) sfx.click();
    };
    // pointerdown isn't a user activation everywhere (e.g. iOS Safari), so click/touchend/keydown also unlock
    const gestures = ['click', 'touchend', 'keydown'];
    window.addEventListener('pointerdown', onDown);
    gestures.forEach((type) => window.addEventListener(type, unlock));
    return () => {
      window.removeEventListener('pointerdown', onDown);
      gestures.forEach((type) => window.removeEventListener(type, unlock));
    };
  }, []);

  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Same cleanup the server does, so we never re-send a name it already normalized
  const cleanName = name.replace(/\s+/g, ' ').trim();

  const ensureName = async () => {
    if (cleanName && account && cleanName !== account.name) setAccount((await post('/me/name', { name: cleanName })).profile);
  };

  // Save name edits on their own once typing pauses, instead of only when a room gets created
  useEffect(() => {
    if (!cleanName || !account || cleanName === account.name) return undefined;
    const t = setTimeout(() => {
      post('/me/name', { name: cleanName })
        .then((res) => setAccount(res.profile))
        .catch((err) => notify(err.message));
    }, 900);
    return () => clearTimeout(t);
  }, [cleanName, account?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const onAction = useCallback(
    (event, payload) => {
      if (localRef.current) {
        try {
          return Promise.resolve(localRef.current.action(event, payload));
        } catch (err) {
          notify(err.message);
          return Promise.reject(err);
        }
      }
      return request(event, payload).catch((err) => notify(err.message));
    },
    [notify]
  );

  const openLocal = useCallback(
    (resume = false) => {
      localRef.current?.dispose();
      const local = new LocalRoom(resume ? loadLocal() : loadLocalLobby());
      local.setSkin(account?.equipped || null);
      local.subscribe(setLocalView);
      localRef.current = local;
      setLocalView(local.view());
      setUrl(null);
    },
    [account?.equipped]
  );

  const [, setSavedTick] = useState(0);
  const discardSaved = useCallback(async () => {
    const at = savedGameAt();
    const when = at ? ` from ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : '';
    const ok = await ask({ title: 'Delete saved game?', message: `Delete your pass & play game${when}? This can't be undone.`, confirm: 'Delete', cancel: 'Keep it', tone: 'danger' });
    if (!ok) return;
    discardSavedGame();
    setSavedTick((n) => n + 1);
  }, []);

  const closeLocal = useCallback(() => {
    localRef.current?.dispose();
    localRef.current = null;
    setLocalView(null);
    setViewOverride(null);
  }, []);

  useEffect(() => {
    const wake = () => !document.hidden && localRef.current?.resume();
    document.addEventListener('visibilitychange', wake);
    return () => document.removeEventListener('visibilitychange', wake);
  }, []);

  const equip = useCallback(
    async (slot, item) => {
      try {
        setAccount((await post('/me/equip', { slot, item })).profile);
        sfx.pop();
      } catch (err) {
        notify(err.message);
      }
    },
    [notify]
  );

  const setPainterColor = useCallback(
    async (color) => {
      try {
        setAccount((await post('/me/painter-color', { color })).profile);
        sfx.pop();
      } catch (err) {
        notify(err.message);
      }
    },
    [notify]
  );

  const setTagLoadout = useCallback(
    async (main, shorthands) => {
      try {
        setAccount((await post('/me/tag-loadout', { main, shorthands })).profile);
        sfx.pop();
      } catch (err) {
        notify(err.message);
      }
    },
    [notify]
  );

  const claimDaily = async () => {
    try {
      const res = await post('/daily');
      setAccount(res.profile);
      sfx.coins();
      notify(`+${res.reward} ${CURRENCY}! Day ${res.streak} streak${res.streak > 1 ? ', keep it going' : ''}`, 'good');
    } catch (err) {
      notify(err.message);
    }
  };

  const [thanksLater, setThanksLater] = useState(null);
  const [thanksShown, setThanksShown] = useState(null);
  const [thanksManual, setThanksManual] = useState(false);
  const thanksClaiming = useRef(false);
  const repliesAfterThanks = useRef(false);
  useEffect(() => {
    if (thanksClaiming.current || thanksManual) return;
    const pending = account?.thanks;
    setThanksShown(pending && pending.id !== thanksLater ? (shown) => (shown?.id === pending.id ? shown : pending) : null);
  }, [account?.thanks, thanksLater, thanksManual]);
  const openLetter = (letter) => {
    if (!letter) return;
    thanksOpened.current = letter.id;
    setThanksManual(true);
    setThanksShown(letter);
    setModal(null);
  };
  const closeThanks = () => {
    thanksClaiming.current = false;
    setThanksManual(false);
    setThanksLater(thanksShown?.id ?? null);
    setThanksShown(null);
    if (repliesAfterThanks.current) {
      repliesAfterThanks.current = false;
      if (account?.replies?.length) setModal('replies');
    }
  };
  // Dev replies to your reports pop once per session, on first profile load
  useEffect(() => {
    if (account?.replies?.length && !mailShown.current) {
      mailShown.current = true;
      setModal('replies');
    }
  }, [account?.replies?.length]);

  const view = localView || room;
  const sess = localView ? { code: localView.code, playerId: localView.activePlayerId } : session;
  const lobbyRules = useLobbyRules(view, view?.hostId === sess?.playerId, onAction);
  const inRoom = !!(sess && view && view.code === sess.code);
  const mySeat = inRoom ? view.seats.findIndex((p) => p && p.id === sess.playerId) : -1;
  mySeatRef.current = mySeat;
  const thanksOpened = useRef(null);
  const liveSeat = mySeat >= 0 && !!view?.game && view.game.phase !== 'over';
  const thanksUp = !!thanksShown && !preview && (thanksOpened.current === thanksShown.id || !liveSeat || (view.game.turn === mySeat && !view.seats[mySeat]?.away && !view.seats[mySeat]?.idle));
  if (thanksUp) thanksOpened.current = thanksShown.id;
  const pauseForThanks = thanksUp && liveSeat && !localView && view.game.turn === mySeat;
  useEffect(() => {
    if (!pauseForThanks) return undefined;
    onAction('game:thanksClock', { on: true });
    return () => onAction('game:thanksClock', { on: false });
  }, [pauseForThanks, onAction]);
  useWakeLock(!!localView?.game && localView.game.phase !== 'over');

  useEffect(() => {
    if (!localRef.current) return;
    localRef.current.setSkin(account?.equipped || null);
    setLocalView(localRef.current.view());
  }, [account?.equipped]);

  useEffect(() => {
    if (!localLaunch.current) return;
    openLocal(savedGameExists());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [swUpdate, setSwUpdate] = useState(null);
  useEffect(() => {
    const on = (e) => setSwUpdate(e.detail);
    window.addEventListener('sw-update', on);
    return () => window.removeEventListener('sw-update', on);
  }, []);
  useEffect(() => {
    if (!swUpdate || inRoom) return;
    setSwUpdate(null);
    ask({ title: 'Update ready', message: 'A new version of Marralhinha is ready. Reload to get it.', confirm: 'Reload', cancel: 'Later' }).then((ok) => ok && applyUpdate(swUpdate));
  }, [swUpdate, inRoom]);

  const leave = async () => {
    if (localView) {
      if (localView.game && localView.game.phase !== 'over') {
        const ok = await ask({ title: 'Leave this game?', message: 'Your game stays saved on this device. Pick it back up from the menu.', confirm: 'Leave game', cancel: 'Keep playing' });
        if (!ok) return;
      }
      openLocal(false);
      setViewOverride(null);
      return;
    }
    // With another device still in the room, leaving here just hands control to that device
    const onlyDevice = (view?.seats[mySeat]?.devices ?? 1) <= 1;
    if (mySeat >= 0 && onlyDevice && view?.game && view.game.phase !== 'over' && !view.game.placements?.includes(mySeat)) {
      const ok = await ask({ title: 'Leave this game?', message: 'A bot will take over your seat and you forfeit the rewards.', confirm: 'Leave game', cancel: 'Keep playing', tone: 'danger' });
      if (!ok) return;
    }
    request('room:leave').catch(() => {});
    saveSession(null);
    setUrl(null);
  };

  const game = inRoom ? view.game : null;
  // Clicking a nameplate in-game swings the board round to that player's side; cleared per game
  const [viewOverride, setViewOverride] = useState(null);
  const gameKey = game ? `${view.code}:${game.pick?.t}` : null;
  useEffect(() => setViewOverride(null), [gameKey]);

  useEffect(() => {
    document.body.classList.toggle('preview', preview);
    return () => document.body.classList.remove('preview');
  }, [preview]);
  const [rollPending, stuck] = useRollPending(game?.lastRoll, !!localView);
  const handoff = useHandoff(game, view?.seats, !!localView);
  const held = rollPending || stuck || handoff;
  const heldView = useRef(0);
  const [startPending, dismissStart] = useStartPending(game);
  // The server chooses one board for everyone once a game starts; before that everyone previews their own
  const boardRevealed = useBoardRevealed(game);
  // A Dev's mid-game pick wins over the starter's board
  const tableBoard = game?.boardOverride || (game && game.boardSeat !== null && boardRevealed ? view.seats[game.boardSeat]?.cosmetics?.board : null);
  const boardSkinId = tableBoard || account?.equipped?.board;
  const musicBoard = game && (boardRevealed || game.boardOverride) ? tableBoard : null;
  useEffect(() => setBoardMusic(musicBoard), [musicBoard]);
  // The dev kit takes a seated dev's color, mine first; red when no dev is playing
  const devSeats = inRoom ? [0, 1, 2, 3].filter((s) => view.seats[s]?.tags?.includes('dev')) : [];
  const devSeat = devSeats.includes(mySeat) ? mySeat : devSeats[0] ?? -1;
  // Build the starter's board while the wheel spins (after the camera has settled) so the reveal swaps instead of hitching
  const pendingBoard = game && !boardRevealed && game.boardSeat !== null ? view.seats[game.boardSeat]?.cosmetics?.board : null;
  useEffect(() => {
    if (!pendingBoard) return undefined;
    const t = setTimeout(() => warmBoardSkin(pendingBoard), 1600);
    return () => clearTimeout(t);
  }, [pendingBoard]);

  const sceneProps = useMemo(() => {
    if (!inRoom) {
      const cosmetics = DEMO_SKINS.map((skin, s) => (s === 0 ? account?.equipped : skin));
      return { mode: 'idle', board: DEMO_BOARD, names: NO_NAMES, viewSeat: 0, cosmetics };
    }
    const names = view.seats.map((p) => p?.name ?? null);
    const cosmetics = view.seats.map((p) => p?.cosmetics || null);
    const locked = !!(view.local && view.table);
    const viewSeat = locked ? 0 : Math.max(mySeat, 0);
    if (!view.game) {
      const active = [0, 1, 2, 3].filter((s) => view.seats[s]);
      const spec = BOARDS[view.variant] || BOARDS.classic;
      const marbles = [0, 1, 2, 3].map((s) => (view.seats[s] ? Array.from({ length: spec.marbles }, () => base) : []));
      return { mode: 'lobby', board: { variant: spec.id, active, marbles, colors: view.colors, lastMove: null, lastRoll: null, turn: null }, colors: view.colors, names, viewSeat, cosmetics };
    }
    const g = view.game;
    const diceBit = (g.stunts || []).find((s) => s.kind === 'dice' && !s.cut);
    const myTurn = (g.turn === mySeat || coveringTurn(g, view.seats, mySeat) || (!!account?.admin && !!diceBit)) && g.phase !== 'over' && !view.paused;
    if (!(view.local && (held || !boardRevealed))) heldView.current = locked ? 0 : (viewOverride ?? viewSeat);
    const turnSeat = held ? g.lastRoll.seat : g.turn;
    const leanSeat = !locked ? null : startPending ? 0 : g.phase === 'over' || view.seats[turnSeat]?.isBot ? Math.max(mySeat, 0) : turnSeat;
    return {
      mode: 'game',
      board: held ? { ...g, turn: g.lastRoll.seat } : startPending ? { ...g, turn: null } : g,
      colors: g.colors || view.colors,
      names,
      viewSeat: heldView.current,
      lockCamera: locked,
      leanSeat,
      cosmetics,
      moves: myTurn && g.phase === 'move' && !held ? g.legalMoves : undefined,
      canRoll: myTurn && g.phase === 'roll' && !held && !startPending,
      canPickDie: myTurn && !!diceBit && !held,
    };
  }, [inRoom, view, mySeat, account?.equipped, account?.admin, held, startPending, viewOverride, boardRevealed]); // eslint-disable-line react-hooks/exhaustive-deps

  const phoneScreen = useMedia(PHONE_QUERY);
  const phonePlates = phoneScreen && !!view?.game && !view.table && !view.activity;
  const [resetKey, setResetKey] = useState(0);
  // True while the camera is panned/zoomed/orbited away from the default view (pulses the reset button)
  const [cameraOff, setCameraOff] = useState(false);
  const sceneRoll = useCallback(() => onAction('game:roll'), [onAction]);
  const sceneMove = useCallback(
    (moveId) => {
      sfx.click();
      onAction('game:move', { moveId });
    },
    [onAction]
  );
  const scenePickDie = useCallback(
    (dieId) => {
      sfx.click();
      onAction('game:pickStuntDie', { dieId });
    },
    [onAction]
  );
  // Seated players can ping; spectators only if they're Dev (the server enforces this too)
  const canPing = !!game && !localView && (mySeat >= 0 || !!account?.admin);
  const teamMode = game?.mode === 'teams' && mySeat >= 0;
  const sendPing = useCallback((ping) => onAction('game:ping', ping), [onAction]);
  const sceneStuntWarm = useCallback((id) => onAction('game:stuntWarm', { id }), [onAction]);
  const myTeamLog = inRoom && teamLog.code === view.code && game ? teamLog.entries.filter((e) => e.t >= (game.pick?.t || 0)) : [];

  const accountBar = (
    <AccountBar
      account={account}
      discordEnabled={config.discord}
      onShop={() => setModal('shop')}
      onLocker={() => setModal('locker')}
      onProfile={() => setModal('profile')}
      onAdmin={() => setModal('admin')}
      onBoards={() => setModal('boards')}
      onChillZone={inChillZoneVc ? () => setModal('chillZone') : undefined}
      onMail={account?.thanks && thanksLater === account.thanks.id ? () => { repliesAfterThanks.current = !!account.replies?.length; setThanksLater(null); } : account?.replies?.length ? () => setModal('replies') : undefined}
      onDaily={claimDaily}
      onReport={() => setModal('report')}
      onPainterColor={setPainterColor}
      onDiscord={() => startDiscordLogin().catch((err) => notify(err.message))}
      onSignOut={async () => {
        const ok = await ask({ title: 'Sign out of Discord?', message: 'Your progress stays saved to your Discord account for next time.', confirm: 'Sign out' });
        if (!ok) return;
        await logout();
        localStorage.removeItem(ROOM_KEY);
        window.location.assign(window.location.pathname);
      }}
    />
  );

  let screen;
  let christmasHome = false;
  if (localView && !localView.game) {
    screen = <LocalLobby room={localView} onAction={onAction} onBack={closeLocal} onResume={savedGameExists() ? () => openLocal(true) : undefined} onDiscard={discardSaved} />;
  } else if (authError && !localView) {
    screen = (
      <div className="screen">
        <div className="panel boot">
          <h2>{t("Couldn't sign you in")}</h2>
          <p className="muted">{authError}</p>
          <div className="boot-actions">
            <button className="btn primary" onClick={() => window.location.reload()}>
              {t('Try again')}
            </button>
            <button className="btn secondary" onClick={() => openLocal(savedGameExists())}>
              {t(savedGameExists() ? 'Resume your pass & play game' : 'Play pass & play offline')}
            </button>
          </div>
        </div>
      </div>
    );
  } else if (!localView && (!account || (IS_ACTIVITY && !inRoom && !vcHubMode))) {
    screen = (
      <div className="screen">
        <div className="boot-spinner">
          <span className="marble-dot" />
          <span>{t(account ? 'Joining your friends…' : 'Warming up the marbles…')}</span>
        </div>
      </div>
    );
  } else if (!inRoom && IS_ACTIVITY && vcHubMode) {
    screen = (
      <VcHub
        tables={vcTables}
        busy={busy || !connected}
        onCreate={() =>
          run(async () => {
            const res = await request('room:createInstance', { instanceId: instanceRef.current, guildId: guildRef.current, channelId: channelRef.current, ...creationPreferences() });
            vcHubRef.current = false;
            setVcHubMode(false);
            enter(res);
          })
        }
        onJoin={(code, spectate) =>
          run(async () => {
            const res = await request('room:joinInstance', { instanceId: instanceRef.current, guildId: guildRef.current, channelId: channelRef.current, code, spectate, prefer: favorite() });
            vcHubRef.current = false;
            setVcHubMode(false);
            enter(res);
          })
        }
      />
    );
  } else if (!inRoom) {
    christmasHome = christmas && !inChillZoneVc;
    screen = (
      <Home
        name={name}
        onNameChange={setName}
        initialCode={urlCode()}
        busy={busy || !connected}
        onCreate={() =>
          run(async () => {
            await ensureName();
            enter(await request('room:create', creationPreferences()));
          })
        }
        onQuickPlay={() =>
          run(async () => {
            await ensureName();
            enter(await request('room:quickPlay', creationPreferences()));
          })
        }
        onLocal={() => openLocal(false)}
        onResume={savedGameExists() ? () => openLocal(true) : undefined}
        onDiscard={discardSaved}
        onJoin={(code) =>
          run(async () => {
            await ensureName();
            enter(await request('room:join', { code, prefer: favorite() }));
          })
        }
      />
    );
  } else if (!game) {
    screen = (
      <Lobby
        room={view}
        playerId={sess.playerId}
        isAdmin={account.admin}
        onAction={onAction}
        onLeave={IS_ACTIVITY ? () => { vcHubRef.current = true; setVcHubMode(true); leave(); } : leave}
        onTables={IS_ACTIVITY ? () => setModal('vcHub') : undefined}
        vcTableCount={vcTables.length}
        onReport={() => setModal('report')}
        onPlayerStats={(p) => p?.userId && setPeek(p)}
        {...lobbyRules}
      />
    );
  } else {
    screen = (
      <Game
        room={view}
        activeRules={<ActiveRules selected={game.houseRules} />}
        playerId={sess.playerId}
        reactions={reactions}
        floaters={floaters}
        teamLog={myTeamLog}
        isAdmin={!!account?.admin}
        rollPending={rollPending}
        stuck={stuck}
        handoff={handoff}
        startPending={startPending}
        onDismissStart={dismissStart}
        onAction={onAction}
        onLeave={IS_ACTIVITY ? null : leave}
        onTables={IS_ACTIVITY ? () => setModal('vcHub') : undefined}
        vcTableCount={vcTables.length}
        cameraOff={cameraOff}
        onResetView={() => {
          setViewOverride(null);
          setResetKey((k) => k + 1);
        }}
        viewSeat={viewOverride ?? Math.max(mySeat, 0)}
        onViewSeat={(seat) => {
          setViewOverride(seat === Math.max(mySeat, 0) ? null : seat);
          setResetKey((k) => k + 1);
        }}
        onShop={() => setModal('shop')}
        onReport={() => setModal('report')}
        onPlayerStats={(p) => p?.userId && setPeek(p)}
        coins={account?.coins ?? 0}
      />
    );
  }

  const showHomeDialogs = !modal && !game && !localView;
  const showLuckyClaim = showHomeDialogs && account?.lucky?.pending?.length > 0 && !luckyLater;
  const showUnluckyClaim = showHomeDialogs && !account?.lucky?.pending?.length && account?.unlucky?.pending?.length > 0 && !unluckyLater;

  return (
    <LocaleContext.Provider value={language}>
    <ChristmasWipe home={christmasHome} destination={!!localView || inRoom}>
    {(wipe, returning) => (
    <div className={`app mode-${sceneProps.mode}${quality.glass ? '' : ' flat-glass'}`} data-christmas={christmasHome ? '' : undefined} inert={returning ? '' : undefined}>
      <svg className="puddle-filter-defs" aria-hidden="true" focusable="false">
        <filter id="puddle-wave" x="-10%" y="-10%" width="120%" height="125%">
          <feTurbulence type="fractalNoise" baseFrequency="0.018 0.08" numOctaves="2" seed="8">
            <animate attributeName="baseFrequency" dur="8s" values="0.018 0.08;0.025 0.06;0.018 0.08" repeatCount="indefinite" />
          </feTurbulence>
          <feDisplacementMap in="SourceGraphic" scale="2.2" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      {christmasHome && <ChristmasHome />}
      <div className="scene-layer">
        <SceneBoundary>
          <Suspense fallback={<div className="scene-loading" aria-hidden="true" />}>
            <Scene
              {...sceneProps}
              phonePlates={phonePlates}
              preview={preview}
              paused={(!!modal && sceneProps.mode !== 'game') || !boardRevealed || christmasHome}
              mySeat={inRoom ? mySeat : -1}
              boardSkinId={boardSkinId}
              devSeat={devSeat}
              onRoll={sceneRoll}
              onMove={sceneMove}
              onPickDie={sceneProps.canPickDie ? scenePickDie : undefined}
              resetKey={resetKey}
              pings={game ? pings : NO_PINGS}
              teams={game?.mode === 'teams'}
              canPing={canPing}
              onPing={sendPing}
              onStuntWarm={sceneStuntWarm}
              onPingMenu={setPingMenu}
              onCameraOffView={setCameraOff}
            />
          </Suspense>
        </SceneBoundary>
      </div>
      <div className="vignette" />
      {preview && sceneProps.mode === 'game' && (sceneProps.canRoll || sceneProps.moves) && <div className="preview-turn">{t('Your turn!')}</div>}
      {account && !game && !localView && accountBar}
      {account && !connected && !localView && <div className="banner">{t(restarting ? 'Updating the game server, hang tight…' : 'Connecting to the game server…')}</div>}
      {toast && <Toast key={toast.id} toast={toast} onDone={dismissToast} />}
      {screen}
      {wipe}
      {account && !account.discordLinked && !account.language && showHomeDialogs && !showLuckyClaim && !showUnluckyClaim && !localLaunch.current && <FirstLanguagePrompt locale={account.locale} notify={notify} />}
      {modal === 'shop' && account && <Shop account={account} onClose={() => setModal(null)} onProfile={setAccount} onEquip={equip} notify={notify} />}
      {modal === 'locker' && account && <Locker account={account} onClose={() => setModal(null)} onEquip={equip} onTagLoadout={setTagLoadout} onShop={() => setModal('shop')} />}
      {modal === 'admin' && account?.admin && (
        <Admin
          account={account}
          onClose={() => setModal(null)}
          notify={notify}
          currentCode={inRoom ? room.code : null}
          onSpectate={(code) =>
            run(async () => {
              enter(await request('room:join', { code, spectate: true }));
              setModal(null);
            })
          }
        />
      )}
      {modal === 'profile' && account && <Profile account={account} onClose={() => setModal(null)} onLocker={() => setModal('locker')} onReadLetter={account.letters?.length || account.letter ? openLetter : undefined} onClaimLucky={() => { setModal(null); setLuckyLater(false); }} onClaimUnlucky={() => { setModal(null); setUnluckyLater(false); }} />}
      {modal === 'boards' && account && <Leaderboard meId={account.id} onClose={() => setModal(null)} onPlayer={(u) => setPeek({ ...u, userId: u.id })} />}
      {modal === 'chillZone' && inChillZoneVc && <ChillZoneBoard meId={account.id} onClose={() => setModal(null)} onPlayer={(u) => setPeek({ ...u, userId: u.id })} />}
      {modal === 'vcHub' && IS_ACTIVITY && account && (
        <VcHub
          modal
          tables={vcTables}
          currentCode={inRoom ? room.code : null}
          busy={busy || !connected}
          onClose={() => setModal(null)}
          onCreate={() =>
            run(async () => {
              vcHubRef.current = false;
              setVcHubMode(false);
              enter(await request('room:createInstance', { instanceId: instanceRef.current, guildId: guildRef.current, channelId: channelRef.current, ...creationPreferences() }));
              setModal(null);
            })
          }
          onJoin={(code, spectate) =>
            run(async () => {
              vcHubRef.current = false;
              setVcHubMode(false);
              enter(await request('room:joinInstance', { instanceId: instanceRef.current, guildId: guildRef.current, channelId: channelRef.current, code, spectate, prefer: favorite() }));
              setModal(null);
            })
          }
        />
      )}
      {modal === 'report' && account && <ReportModal onClose={() => setModal(null)} notify={notify} />}
      {showLuckyClaim && <LuckyClaim key={`lucky:${account.lucky.pending[0].month}`} race="lucky" account={account} onClaimed={setAccount} onLater={() => setLuckyLater(true)} notify={(text) => notify(text, 'good')} />}
      {showUnluckyClaim && <LuckyClaim key={`unlucky:${account.unlucky.pending[0].month}`} race="unlucky" account={account} onClaimed={setAccount} onLater={() => setUnluckyLater(true)} notify={(text) => notify(text, 'good')} />}
      {thanksUp && <ThanksModal key={thanksShown.id} thanks={thanksShown} name={account?.name} owned={account?.inventory} onClaimStart={() => { thanksClaiming.current = true; }} onClaimFail={() => { thanksClaiming.current = false; }} onClaim={setAccount} onLater={closeThanks} />}
      {modal === 'replies' && account && <RepliesModal replies={account.replies || []} onClose={() => setModal(null)} onClaim={setAccount} />}
      {peek && <PlayerCard userId={peek.userId} hint={peek} onClose={() => setPeek(null)} />}
      {pingMenu && canPing && (
        <PingMenu
          menu={pingMenu}
          teams={teamMode}
          onClose={() => setPingMenu(null)}
          onPick={(type, scope) => {
            sendPing({ x: pingMenu.x, z: pingMenu.z, type, scope });
            setPingMenu(null);
          }}
        />
      )}
      <DialogHost />
    </div>
    )}
    </ChristmasWipe>
    </LocaleContext.Provider>
  );
};

export default App;
