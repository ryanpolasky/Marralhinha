import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, post } from '../net/api';
import { CURRENCY, BOXES, DROPPABLE, ITEMS, SLOTS, SLOT_KEYS, TAGS, TAG_KEYS, rarityOf } from '../game/catalog';
import { sfx } from '../game/sound';
import { Coin, Coins, TagBadge, TagBadges, visibleTags } from './Economy';
import { Close, Search, DiscordMark, Bug } from './Icons';
import { ask } from './Dialog';
import { giftLabel, KIND_LABEL, PACK_LABEL, StatusPill } from './Reports';
import { SEAT_COLORS } from '../game/geometry';
import BOARDS from '../shared/boards.json';
import { COLOR_BY_ID, rawTripletFromHex } from '../game/colors';

const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const dur = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

const LinkBadge = ({ user }) =>
  user.discordLinked ? (
    <span className="badge link-badge discord" title="Signed in with Discord">
      <DiscordMark size={12} /> Discord
    </span>
  ) : (
    <span className="badge link-badge guest" title="Guest account, lives in one browser">
      guest
    </span>
  );

const PHASE_LABEL = { playing: 'Playing', lobby: 'Lobby', over: 'Results' };

const ROW_TAGS = 3;

function RowTags({ tags }) {
  const all = visibleTags(tags);
  const hidden = all.slice(ROW_TAGS);
  return (
    <>
      {all.slice(0, ROW_TAGS).map((tag, i) => <TagBadge key={tag} tag={tag} small icon={i > 0} />)}
      {hidden.length > 0 && (
        <span className="badge admin-tag-overflow" title={hidden.map((tag) => TAGS[tag]?.label || tag).join(', ')}>+{hidden.length}</span>
      )}
    </>
  );
}

// Every room with a human in it, refreshed while the panel is open; Spectate drops you in as a watcher
function ActiveGames({ currentCode, onSpectate, notify }) {
  const [rooms, setRooms] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api('/admin/rooms')
        .then((res) => !cancelled && setRooms(res.rooms))
        .catch((err) => !cancelled && notify(err.message));
    load();
    const t = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [notify]);

  return (
    <div className="admin-games">
      <h4>
        Active games <span className="muted">{rooms ? rooms.length : '…'}</span>
      </h4>
      {rooms && rooms.length === 0 && <div className="muted small-text">Nobody's playing right now.</div>}
      <div className="admin-games-list">
        {(rooms || []).map((r) => (
          <div key={r.code} className={`admin-game phase-${r.phase}`}>
            <div className="admin-game-head">
              <span className="room-pill">{r.code}</span>
              <span className={`admin-game-phase is-${r.phase}`}>{PHASE_LABEL[r.phase]}</span>
              {r.activity && <span className="badge">Discord</span>}
              {r.empty && <span className="badge warn">no one connected</span>}
              {r.teams && <span className="badge">2v2</span>}
              {r.variant && <span className="badge">{BOARDS[r.variant]?.label || r.variant}</span>}
              <span className="muted small-text">
                {r.spectators ? `${r.spectators} watching · ` : ''}
                {r.startedAt ? `${dur(r.startedAt)} · ` : ''}
                {ago(r.lastActive)}
              </span>
            </div>
            <div className="admin-game-players">
              {r.players.map((p) => (
                <span key={p.seat} className={`admin-game-player${p.away ? ' away' : ''}`} style={{ '--seat': SEAT_COLORS[p.seat].main }}>
                  <span className="admin-game-dot" />
                  {p.name}
                  {p.isBot && <span className="muted"> (bot)</span>}
                  {r.phase !== 'lobby' && <span className="muted"> {p.home}/{BOARDS[r.variant]?.marbles || 5}</span>}
                </span>
              ))}
            </div>
            {r.code === currentCode ? (
              <span className="muted small-text">You're here</span>
            ) : (
              <button className="btn tiny secondary" onClick={() => onSpectate(r.code)}>
                Spectate
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const AccountMark = ({ user }) => (user.discordLinked ? <DiscordMark size={14} className="admin-row-discord" /> : <span className="admin-row-guest" aria-label="Guest" title="Guest account" />);

// Recovery for guests who lost their browser: fold one account into another, the folded one's sessions follow
function MergeAccounts({ user, me, onMerged, notify }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState([]);
  const [other, setOther] = useState(null);
  const [keepOther, setKeepOther] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setQuery('');
    setOther(null);
  }, [user.id]);

  useEffect(() => {
    const q = query.trim();
    if (!q || other) {
      setFound([]);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      api(`/admin/users?q=${encodeURIComponent(q)}&guests=1`)
        .then((res) => !cancelled && setFound(res.users.filter((u) => u.id !== user.id).slice(0, 5)))
        .catch((err) => !cancelled && notify(err.message));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, other, user.id, notify]);

  const foldable = (u) => !u.discordLinked && u.id !== me.id;
  const pick = (u) => {
    setOther(u);
    setKeepOther(foldable(user) && (!foldable(u) || u.createdAt < user.createdAt));
  };

  const kept = keepOther ? other : user;
  const gone = keepOther ? user : other;
  const possible = other && (foldable(user) || foldable(other));

  const merge = async () => {
    const ok = await ask({
      title: `Merge ${gone.name} into ${kept.name}?`,
      message: `${gone.name} gets deleted. Their ${CURRENCY}, items, tags, stats and match history move to ${kept.name}, and any browser signed in as ${gone.name} switches over.`,
      confirm: 'Merge',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await post(`/admin/users/${encodeURIComponent(gone.id)}/merge`, { into: kept.id });
      sfx.pop();
      notify(`${gone.name} merged into ${kept.name}`, 'good');
      setOther(null);
      setQuery('');
      onMerged(res.user, res.merged);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-section">
      <h4>Merge accounts</h4>
      {other ? (
        <>
          <div className="merge-pair">
            {[user, other].map((u) => {
              const keep = u === kept;
              return (
                <button key={u.id} className={`admin-row${keep ? ' active' : ''}`} disabled={busy || !foldable(u === user ? other : user)} onClick={() => setKeepOther(u === other)}>
                  <span className={`badge${keep ? '' : ' warn'}`}>{keep ? 'keep' : 'fold in'}</span>
                  <span className="admin-row-name">
                    <AccountMark user={u} />
                    {u.name}
                  </span>
                  <span className="admin-row-meta">
                    Lv {u.level} · <Coin size={12} /> {u.coins.toLocaleString()} · {u.stats.games} games
                  </span>
                  <span className="admin-row-meta">made {ago(u.createdAt)} · seen {ago(u.lastSeen)}</span>
                </button>
              );
            })}
          </div>
          <p className="muted small-text">{possible ? `${gone.name} folds into ${kept.name} and gets deleted. Tap a side to keep it instead.` : "Discord accounts and your own can't be folded in, so there's nothing to merge here."}</p>
          <div className="admin-row-inline">
            <button className="btn secondary" disabled={busy || !possible} onClick={merge}>
              Merge
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => setOther(null)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <input className="admin-input grow" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find the other account by name or id…" aria-label="Find account to merge" />
          {found.length > 0 && (
            <div className="merge-results">
              {found.map((u) => (
                <button key={u.id} className="admin-row" onClick={() => pick(u)}>
                  <span className="admin-row-name">
                    <AccountMark user={u} />
                    {u.name}
                    <TagBadges tags={u.tags} small full />
                  </span>
                  <span className="admin-row-meta">
                    Lv {u.level} · <Coin size={12} /> {u.coins.toLocaleString()} · made {ago(u.createdAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
          <p className="muted small-text">Lost guest? Find the account they're on now and keep the old one. Their new browser gets signed into it.</p>
        </>
      )}
    </div>
  );
}

function UserEditor({ user, me, onChange, onMerged, notify }) {
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState(500);
  const [item, setItem] = useState(DROPPABLE[0].id);
  const [drop, setDrop] = useState('');
  const [name, setName] = useState(user.name);
  const [reason, setReason] = useState('');
  const [banIp, setBanIp] = useState(!user.discordLinked && !!user.lastIp);
  const [thankMessage, setThankMessage] = useState('');
  const [thankCoins, setThankCoins] = useState(1350);
  const [thankBox, setThankBox] = useState('box.gold');
  const isMe = user.id === me.id;

  useEffect(() => setName(user.name), [user.id, user.name]);
  useEffect(() => {
    setReason('');
    setBanIp(!user.discordLinked && !!user.lastIp);
    setThankMessage('');
    setThankCoins(1350);
    setThankBox('box.gold');
  }, [user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (path, body, okMessage) => {
    setBusy(true);
    try {
      const res = await post(`/admin/users/${encodeURIComponent(user.id)}${path}`, body);
      onChange(res.user);
      sfx.pop();
      if (okMessage) notify(okMessage, 'good');
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleTag = (tag) => {
    const stored = user.tags.filter((t) => !TAGS[t]?.auto);
    const next = stored.includes(tag) ? stored.filter((t) => t !== tag) : [...stored, tag];
    act('/tags', { tags: next }, `${user.name} ${user.tags.includes(tag) ? 'lost' : 'got'} the ${TAGS[tag].label} tag`);
  };

  const grouped = useMemo(() => SLOT_KEYS.map((slot) => [slot, DROPPABLE.filter((i) => i.slot === slot)]), []);
  const owned = SLOT_KEYS.map((slot) => [slot, (user.owned || []).filter((id) => ITEMS[id]?.slot === slot)]).filter(([, ids]) => ids.length);
  const dropping = owned.some(([, ids]) => ids.includes(drop)) ? drop : owned[0]?.[1][0];

  return (
    <div className="admin-editor">
      <div className="admin-editor-head">
        <div>
          <div className="admin-user-name">
            {user.name} <TagBadges tags={user.tags} small full />
            <LinkBadge user={user} />
            {isMe && <span className="badge">you</span>}
          </div>
          <div className="muted small-text">
            id <code>{user.id}</code> · Lv {user.level} · {user.stats.games} games, {user.stats.wins} wins · {user.items} items · made {ago(user.createdAt)} · seen {ago(user.lastSeen)}
          </div>
        </div>
        <Coins amount={user.coins} className="coins-pill" />
      </div>

      <div className="admin-section">
        <h4>Tags</h4>
        <div className="tag-toggles">
          {TAG_KEYS.filter((tag) => !TAGS[tag].auto).map((tag) => {
            const on = user.tags.includes(tag);
            const locked = isMe && on && TAGS[tag].admin;
            return (
              <button key={tag} className={`tag-toggle${on ? ' on' : ''}`} style={{ '--tag': TAGS[tag].color }} disabled={busy || locked} onClick={() => toggleTag(tag)} title={locked ? "You can't remove your own admin tag" : TAGS[tag].blurb}>
                <span className="tag-toggle-dot" />
                {TAGS[tag].label}
                {TAGS[tag].admin && <span className="tag-toggle-note">admin</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="admin-section">
        <h4>Packs</h4>
        <div className="tag-toggles">
          <button className={`tag-toggle${user.allPacks ? ' on' : ''}`} style={{ '--tag': '#ffd166' }} disabled={busy} onClick={() => act('/packs', { pack: '*', granted: !user.allPacks }, `All packs ${user.allPacks ? 'removed from' : 'granted to'} ${user.name}`)} title="Every current and future paid pack">
            <span className="tag-toggle-dot" />
            All packs forever
          </button>
          {Object.keys(PACK_LABEL).map((pack) => {
            const on = !!user.packs?.[pack];
            return (
              <button key={pack} className={`tag-toggle${on ? ' on' : ''}`} style={{ '--tag': TAGS[pack].color }} disabled={busy || user.allPacks} onClick={() => act('/packs', { pack, granted: !on }, `${PACK_LABEL[pack]} ${on ? 'removed from' : 'granted to'} ${user.name}`)} title={user.allPacks ? 'Covered by all packs forever' : TAGS[pack].blurb}>
                <span className="tag-toggle-dot" />
                {PACK_LABEL[pack]}
              </button>
            );
          })}
        </div>
        <p className="muted small-text">Same tag and cosmetics as buying it. Real purchases are unaffected.</p>
      </div>

      <div className="admin-section">
        <h4>Custom thank-you <span className="muted">(popup now, keepsake later)</span></h4>
        <textarea
          className="admin-input grow report-text"
          rows={5}
          maxLength={600}
          value={thankMessage}
          onChange={(e) => setThankMessage(e.target.value)}
          placeholder="You're the first person ever to buy the Supporter Pack…"
          aria-label="Custom thank-you message"
        />
        <div className="admin-row-inline thank-controls">
          <select className="admin-input" value={thankCoins} onChange={(e) => setThankCoins(Number(e.target.value))} aria-label="Thank-you coin amount">
            {[900, 1350, 2250].map((n) => <option key={n} value={n}>{n.toLocaleString()} {CURRENCY}</option>)}
          </select>
          <select className="admin-input" value={thankBox} onChange={(e) => setThankBox(e.target.value)} aria-label="Thank-you chest">
            {BOXES.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button className="btn secondary" disabled={busy || !thankCoins || !thankMessage.trim()} onClick={() => act('/thank', { coins: thankCoins, box: thankBox, message: thankMessage, allowRepeat: true }, `Thank-you sent to ${user.name}`)}>
            Send thank-you
          </button>
        </div>
        <p className="muted small-text">They pick the coins, the same value in chests, or an emote pack. After claiming, the letter stays reopenable from their profile.</p>
      </div>

      {user.painterColor && <PainterColorRow user={user} busy={busy} act={act} />}

      <div className="admin-section">
        <h4>{CURRENCY}</h4>
        <div className="admin-row-inline">
          <input type="number" className="admin-input" value={amount} min={-1000000} max={1000000} onChange={(e) => setAmount(Number(e.target.value))} aria-label="Amount" />
          <button className="btn secondary" disabled={busy || !amount} onClick={() => act('/coins', { delta: amount }, `${amount > 0 ? '+' : ''}${amount} ${CURRENCY} for ${user.name}`)}>
            <Coin size={16} /> Give {amount}
          </button>
          <button className="btn ghost" disabled={busy || !amount} onClick={() => act('/coins', { delta: -Math.abs(amount) })}>
            Take {Math.abs(amount)}
          </button>
        </div>
      </div>

      <div className="admin-section">
        <h4>Give an item</h4>
        <div className="admin-row-inline">
          <select className="admin-input grow" value={item} onChange={(e) => setItem(e.target.value)} aria-label="Item">
            {grouped.map(([slot, items]) => (
              <optgroup key={slot} label={SLOTS[slot].label}>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({rarityOf(i).label})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button className="btn secondary" disabled={busy} onClick={() => act('/items', { item }, `${ITEMS[item].name} given to ${user.name}`)}>
            Give
          </button>
        </div>
        <p className="muted small-text">Dev and Beta cosmetics come with the tag, so hand those out with the toggles above.</p>
      </div>

      <div className="admin-section">
        <h4>Remove an item</h4>
        {dropping ? (
          <div className="admin-row-inline">
            <select className="admin-input grow" value={dropping} onChange={(e) => setDrop(e.target.value)} aria-label="Owned item">
              {owned.map(([slot, ids]) => (
                <optgroup key={slot} label={SLOTS[slot].label}>
                  {ids.map((id) => (
                    <option key={id} value={id}>
                      {ITEMS[id].name} ({rarityOf(ITEMS[id]).label})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button className="btn ghost" disabled={busy} onClick={() => act('/items/remove', { item: dropping }, `${ITEMS[dropping].name} taken from ${user.name}`)}>
              Remove
            </button>
          </div>
        ) : (
          <p className="muted small-text">{user.name} doesn't own any items yet.</p>
        )}
      </div>

      <div className="admin-section">
        <h4>Luckiest picks {user.luckyPicks > 0 && <span className="badge">{user.luckyPicks} waiting</span>}</h4>
        <div className="admin-row-inline">
          <button className="btn secondary" disabled={busy} onClick={() => act('/luckiest-picks', { delta: 1 }, `${user.name} got a Luckiest pick`)}>
            Grant a pick
          </button>
          <button className="btn ghost" disabled={busy || !user.luckyPicks} onClick={() => act('/luckiest-picks', { delta: -1 }, `Took a Luckiest pick back from ${user.name}`)}>
            Take one back
          </button>
        </div>
        <p className="muted small-text">They choose any Luckiest set piece they don't own yet, the same picker monthly winners get.</p>
      </div>

      <div className="admin-section">
        <h4>Unluckiest picks {user.unluckyPicks > 0 && <span className="badge">{user.unluckyPicks} waiting</span>}</h4>
        <div className="admin-row-inline">
          <button className="btn secondary" disabled={busy} onClick={() => act('/unluckiest-picks', { delta: 1 }, `${user.name} got an Unluckiest pick`)}>
            Grant a pick
          </button>
          <button className="btn ghost" disabled={busy || !user.unluckyPicks} onClick={() => act('/unluckiest-picks', { delta: -1 }, `Took an Unluckiest pick back from ${user.name}`)}>
            Take one back
          </button>
        </div>
        <p className="muted small-text">They choose any Unluckiest set piece they don't own yet, the same picker monthly winners get.</p>
      </div>

      <MergeAccounts user={user} me={me} onMerged={onMerged} notify={notify} />

      {!isMe && !user.tags.some((t) => TAGS[t]?.admin) && (
        <div className="admin-section">
          <h4>Ban {user.banned && <span className="badge warn">banned</span>}</h4>
          {user.banned ? (
            <>
              <p className="muted small-text">
                {user.banReason || 'No reason given'}
                {user.ipBanned ? ` · IP ${user.lastIp} banned too` : ''}
              </p>
              <button className="btn secondary" disabled={busy} onClick={() => act('/unban', {}, `${user.name} unbanned`)}>
                Unban
              </button>
            </>
          ) : (
            <>
              <div className="admin-row-inline">
                <input className="admin-input grow" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown to them)" aria-label="Ban reason" />
                <button
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => window.confirm(`Ban ${user.name}${banIp ? ' and their IP' : ''}?`) && act('/ban', { reason, ip: banIp }, `${user.name} banned`)}
                >
                  Ban
                </button>
              </div>
              <label className="switch-row compact">
                <input type="checkbox" checked={banIp} disabled={!user.lastIp} onChange={(e) => setBanIp(e.target.checked)} />
                <span className="switch" aria-hidden="true" />
                <span className="switch-text">{user.lastIp ? `Also ban IP ${user.lastIp}` : 'No IP on record yet'}</span>
              </label>
            </>
          )}
        </div>
      )}

      <div className="admin-section">
        <h4>Rename</h4>
        <form
          className="admin-row-inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== user.name) act('/name', { name }, 'Renamed');
          }}
        >
          <input className="admin-input grow" value={name} maxLength={16} onChange={(e) => setName(e.target.value)} aria-label="New name" />
          <button className="btn secondary" type="submit" disabled={busy || !name.trim() || name.trim() === user.name}>
            Rename
          </button>
        </form>
      </div>
    </div>
  );
}

// A single report in the admin queue: the text, a reply box and an optional thank-you gift
function ReportEditor({ report, onDone, notify }) {
  const [response, setResponse] = useState(report.response || '');
  const [giftType, setGiftType] = useState(report.gift?.type || '');
  const [giftAmount, setGiftAmount] = useState(report.gift?.amount || 250);
  const [giftItem, setGiftItem] = useState(report.gift?.item || DROPPABLE[0].id);
  const [giftBox, setGiftBox] = useState(report.gift?.box || BOXES[0].id);
  const [giftPack, setGiftPack] = useState(report.gift?.pack || 'supporter');
  const [busy, setBusy] = useState(false);
  const grouped = useMemo(() => SLOT_KEYS.map((slot) => [slot, DROPPABLE.filter((i) => i.slot === slot)]), []);

  useEffect(() => {
    setResponse(report.response || '');
    setGiftType(report.gift?.type || '');
    if (report.gift?.amount) setGiftAmount(report.gift.amount);
    if (report.gift?.item) setGiftItem(report.gift.item);
    if (report.gift?.box) setGiftBox(report.gift.box);
    if (report.gift?.pack) setGiftPack(report.gift.pack);
  }, [report.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const gift =
    giftType === 'coins' ? { type: 'coins', amount: giftAmount } : giftType === 'box' ? { type: 'box', box: giftBox } : giftType === 'item' ? { type: 'item', item: giftItem } : giftType === 'pack' ? { type: 'pack', pack: giftPack } : null;

  const resolve = async () => {
    setBusy(true);
    try {
      const res = await post(`/admin/reports/${report.id}/resolve`, { response, gift });
      sfx.pop();
      notify(`Resolved${gift ? ` with ${giftLabel(gift)}` : ''}. ${report.userName || 'the player'} sees it next login`, 'good');
      onDone(res.report);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    setBusy(true);
    try {
      const res = await post(`/admin/reports/${report.id}/reopen`);
      onDone(res.report);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-editor">
      <div className="admin-editor-head">
        <div>
          <div className="admin-user-name">
            <span className={`report-kind-tag ${report.kind}`}>{KIND_LABEL[report.kind]}</span>
            <StatusPill status={report.status} />
            {report.claimed && <span className="badge">gift claimed</span>}
          </div>
          <div className="muted small-text">
            from <b>{report.userName || 'a deleted account'}</b> · {ago(report.createdAt)}
            {report.resolvedAt ? ` · resolved ${ago(report.resolvedAt)}` : ''}
          </div>
        </div>
      </div>

      <p className="report-text-view big">{report.text}</p>

      <div className="admin-section">
        <h4>Reply <span className="muted">(they see this next time they log in)</span></h4>
        <textarea
          className="admin-input grow report-text"
          rows={3}
          maxLength={600}
          value={response}
          onChange={(e) => setResponse(e.target.value)}
          placeholder="Thanks for reporting! Fixed in the next update…"
          aria-label="Reply to the player"
        />
      </div>

      <div className="admin-section">
        <h4>Thank-you gift</h4>
        <div className="admin-row-inline">
          <select className="admin-input" value={giftType} onChange={(e) => setGiftType(e.target.value)} aria-label="Gift type">
            <option value="">No gift</option>
            <option value="coins">{CURRENCY}</option>
            <option value="box">Chest</option>
            <option value="item">Cosmetic</option>
            <option value="pack">Pack</option>
          </select>
          {giftType === 'pack' && (
            <select className="admin-input" value={giftPack} onChange={(e) => setGiftPack(e.target.value)} aria-label="Pack">
              {Object.entries(PACK_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          )}
          {giftType === 'coins' && <input type="number" className="admin-input" min={1} max={100000} value={giftAmount} onChange={(e) => setGiftAmount(Number(e.target.value))} aria-label="Coin amount" />}
          {giftType === 'box' && (
            <select className="admin-input" value={giftBox} onChange={(e) => setGiftBox(e.target.value)} aria-label="Chest">
              {BOXES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          {giftType === 'item' && (
            <select className="admin-input grow" value={giftItem} onChange={(e) => setGiftItem(e.target.value)} aria-label="Cosmetic">
              {grouped.map(([slot, items]) => (
                <optgroup key={slot} label={SLOTS[slot].label}>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({rarityOf(i).label})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="admin-row-inline">
        <button className="btn primary" disabled={busy} onClick={resolve}>
          {report.status === 'resolved' ? 'Update resolution' : 'Resolve & send'}
        </button>
        {report.status === 'resolved' && (
          <button className="btn ghost" disabled={busy} onClick={reopen}>
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}

// The bug/idea queue: open reports first, optionally the resolved history
function ReportList({ notify }) {
  const [all, setAll] = useState(false);
  const [reports, setReports] = useState(null);
  const [selected, setSelected] = useState(null);

  const load = (include = all) =>
    api(`/admin/reports${include ? '?all=1' : ''}`)
      .then((res) => setReports(res.reports))
      .catch((err) => notify(err.message));

  useEffect(() => {
    let cancelled = false;
    api(`/admin/reports${all ? '?all=1' : ''}`)
      .then((res) => !cancelled && setReports(res.reports))
      .catch((err) => !cancelled && notify(err.message));
    return () => {
      cancelled = true;
    };
  }, [all, notify]);

  const onDone = (report) => {
    setReports((list) => (list || []).map((r) => (r.id === report.id ? report : r)).filter((r) => all || r.status === 'open'));
    setSelected(report);
    load();
  };

  const current = selected && (reports || []).find((r) => r.id === selected.id);

  return (
    <div className={`admin-body${current ? ' has-selection' : ''}`}>
      <div className="admin-list">
        <label className="switch-row compact">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          <span className="switch" aria-hidden="true" />
          <span className="switch-text">Show resolved too</span>
        </label>
        {(reports || []).length === 0 && <div className="muted center admin-empty">No {all ? '' : 'open '}reports. The mailbox is empty!</div>}
        {(reports || []).map((r) => (
          <button key={r.id} className={`admin-row${current?.id === r.id ? ' active' : ''}`} onClick={() => setSelected(r)}>
            <span className="admin-row-name">
              <span className={`report-kind-tag ${r.kind}`}>{r.kind === 'bug' ? <Bug size={13} /> : '💡'} {KIND_LABEL[r.kind]}</span>
              <StatusPill status={r.status} />
            </span>
            <span className="admin-row-meta">
              {r.userName || 'deleted'} · {ago(r.createdAt)}
              {r.gift && !r.claimed ? ' · gift waiting' : ''}
            </span>
            <span className="admin-row-text">{r.text.length > 90 ? `${r.text.slice(0, 90)}…` : r.text}</span>
          </button>
        ))}
      </div>
      <div className="admin-detail">
        {current ? (
          <>
            <button className="btn tiny ghost admin-back" onClick={() => setSelected(null)}>
              ← Reports
            </button>
            <ReportEditor report={current} onDone={onDone} notify={notify} />
          </>
        ) : (
          <div className="admin-editor muted center admin-empty">Pick a report to reply or attach a thank-you gift.</div>
        )}
      </div>
    </div>
  );
}

function BanList({ notify }) {
  const [bans, setBans] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api('/admin/bans')
      .then((res) => !cancelled && setBans(res.bans))
      .catch((err) => !cancelled && notify(err.message));
    return () => {
      cancelled = true;
    };
  }, [notify]);

  const remove = async (ip) => {
    try {
      setBans((await post('/admin/bans/ip/remove', { ip })).bans);
      notify(`${ip} unbanned`, 'good');
    } catch (err) {
      notify(err.message);
    }
  };

  return (
    <div className="admin-games">
      <h4>
        Banned IPs <span className="muted">{bans ? bans.length : '…'}</span>
      </h4>
      {bans && bans.length === 0 && <div className="muted small-text">No IP bans. Banned accounts live under Players, filter Banned.</div>}
      <div className="admin-games-list">
        {(bans || []).map((b) => (
          <div key={b.ip} className="admin-game">
            <div className="admin-game-head">
              <code>{b.ip}</code>
              <span className="muted small-text">
                {b.name || 'unknown'} · {ago(b.createdAt)}
                {b.reason ? ` · ${b.reason}` : ''}
              </span>
            </div>
            <button className="btn tiny secondary" onClick={() => remove(b.ip)}>
              Unban
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function PainterColorRow({ user, busy, act }) {
  const hex = user.painterColor.startsWith('#');
  const color = hex ? rawTripletFromHex(user.painterColor) : COLOR_BY_ID[user.painterColor];
  const active = user.tags.some((t) => t === 'painter' || t === 'dev');
  return (
    <div className="admin-section">
      <h4>Painter colour</h4>
      <div className="admin-row-inline admin-painter-color">
        <span className="marble-dot mini" style={{ '--seat': color?.main, '--seat-light': color?.light }} />
        <span>{hex ? user.painterColor.toUpperCase() : color?.name || user.painterColor}</span>
        {!active && <span className="muted small-text">inactive, no Painter Pack</span>}
        <button className="btn ghost" disabled={busy} onClick={() => act('/painter-color', { color: null }, `Cleared ${user.name}'s Painter colour`)}>
          Clear
        </button>
      </div>
    </div>
  );
}

function ChillZoneEvent({ notify }) {
  const [data, setData] = useState(null);
  const [excludeTop, setExcludeTop] = useState(true);
  const [raffle, setRaffle] = useState(null);
  const [drawing, setDrawing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api('/admin/events/chill-zone'));
    } catch (err) {
      notify(err.message);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const draw = async () => {
    setDrawing(true);
    try {
      const res = await post('/admin/events/chill-zone/raffle', { excludeTop });
      setRaffle(res);
      if (res.winner) notify(`Raffle winner: ${res.winner.name} (${res.winner.tickets} tickets)`, 'good');
      else notify('No eligible raffle tickets yet');
    } catch (err) {
      notify(err.message);
    } finally {
      setDrawing(false);
    }
  };

  if (!data) return <p className="muted center">Loading…</p>;
  if (!data.configured) return <p className="muted center">Set CHILL_ZONE_GUILD_ID in the server environment to enable the Chill Zone event tracker.</p>;

  return (
    <div className="admin-list">
      <div className="cz-admin-bar">
        <div>
          <b>Chill Zone Event</b>
          <div className="muted small-text">
            Guild {data.guildId} · {data.totalMatches} matches · {data.entrants} players · {data.totalTickets} raffle tickets
          </div>
        </div>
        <div className="cz-admin-actions">
          <label className="small-text">
            <input type="checkbox" checked={excludeTop} onChange={(e) => setExcludeTop(e.target.checked)} /> Exclude #1
          </label>
          <button type="button" className="btn primary small" disabled={drawing || !data.totalTickets} onClick={draw}>
            {drawing ? 'Drawing…' : 'Draw raffle'}
          </button>
          <button type="button" className="btn ghost small" onClick={load}>
            Refresh
          </button>
        </div>
      </div>
      {raffle?.winner && (
        <div className="cz-raffle-result">
          <b>Raffle Winner:</b> {raffle.winner.name}
          {raffle.winner.discordId && <span className="muted small-text"> ({raffle.winner.discordId})</span>}
          <span className="muted small-text"> · {raffle.winner.tickets} / {raffle.totalTickets} tickets</span>
        </div>
      )}
      {data.rows.map((u, i) => (
        <div key={u.id} className="admin-row cz-event-row">
          <span className="board-rank">{i + 1}</span>
          <div className="cz-event-main">
            <b>{u.name}</b>
            <span className="muted small-text">
              {u.discordId || u.id} · {u.games}G · {u.wins}W · {u.tickets} tickets
            </span>
          </div>
          <b>{u.points.toLocaleString()} pts</b>
        </div>
      ))}
      {data.rows.length === 0 && <p className="muted center">No Chill Zone matches recorded yet.</p>}
    </div>
  );
}

export default function Admin({ account, onClose, notify, currentCode, onSpectate }) {
  const [tab, setTab] = useState('players');
  const [query, setQuery] = useState('');
  const [guests, setGuests] = useState(false);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      api(`/admin/users?q=${encodeURIComponent(query)}&guests=${guests ? 1 : 0}`)
        .then((res) => !cancelled && setResult(res))
        .catch((err) => !cancelled && notify(err.message))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, guests, notify]);

  const users = result?.users || [];
  const current = selected && (users.find((u) => u.id === selected.id) || selected);
  const markSeen = async () => {
    try {
      const res = await post('/admin/users/seen');
      setResult((r) => r && { ...r, newSince: res.newSince, newCount: 0, users: r.users.map((u) => ({ ...u, fresh: u.fresh && u.createdAt > res.newSince })) });
      sfx.pop();
      notify('All caught up', 'good');
    } catch (err) {
      notify(err.message);
    }
  };
  const onChange = (user) => {
    setSelected(user);
    setResult((r) => r && { ...r, users: r.users.map((u) => (u.id === user.id ? user : u)) });
  };
  const onMerged = (kept, goneId) => {
    setSelected(kept);
    setResult((r) => r && { ...r, users: r.users.filter((u) => u.id !== goneId).map((u) => (u.id === kept.id ? kept : u)) });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal admin-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Admin">
        <div className="modal-head admin-head">
          <h2>Admin</h2>
          <span className="muted admin-count">
            {result && tab === 'players' ? (
              <span title="Players have Discord linked or progress; drive-by guests do not yet">
                {result.linked.toLocaleString()} on Discord · {(result.total - result.throwaway).toLocaleString()} players total · {result.throwaway.toLocaleString()} drive-by guests
              </span>
            ) : (
              ''
            )}
            {tab === 'players' && result?.newCount > 0 && (
              <button type="button" className="btn tiny secondary admin-new-count" onClick={markSeen} title="Accounts created since you last checked. Click to clear the NEW badges.">
                {result.newCount} new · mark seen
              </button>
            )}
          </span>
          <button className="icon-close" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </div>
        <div className="admin-tabs" role="tablist">
          {[
            ['players', 'Players'],
            ['reports', 'Reports'],
            ['games', 'Games'],
            ['bans', 'Bans'],
            ['events', 'Events'],
          ].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} className={`board-tab${tab === key ? ' on' : ''}`} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
          <a className="btn tiny ghost admin-analytics" href="/analytics" target="_blank" rel="noreferrer">
            Stats ↗
          </a>
        </div>

        {tab === 'games' && <ActiveGames currentCode={currentCode} onSpectate={onSpectate} notify={notify} />}

        {tab === 'bans' && <BanList notify={notify} />}

        {tab === 'reports' && <ReportList notify={notify} />}

        {tab === 'events' && <ChillZoneEvent notify={notify} />}

        {tab === 'players' && (
          <>
            <label className="admin-search">
              <Search />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, account id or Discord id…" autoFocus aria-label="Search players" />
              <button type="button" className={`btn tiny ${query === '#tagged' ? 'secondary' : 'ghost'}`} onClick={() => setQuery(query === '#tagged' ? '' : '#tagged')}>
                Tagged
              </button>
              <button type="button" className={`btn tiny ${query === '#banned' ? 'secondary' : 'ghost'}`} onClick={() => setQuery(query === '#banned' ? '' : '#banned')}>
                Banned
              </button>
              <button type="button" className={`btn tiny ${query === '#new' ? 'secondary' : 'ghost'}`} onClick={() => setQuery(query === '#new' ? '' : '#new')} title="Accounts made since you last checked">
                New
              </button>
              <button type="button" className={`btn tiny ${guests ? 'secondary' : 'ghost'}`} onClick={() => setGuests((g) => !g)} title="Include guest accounts that never played (every fresh browser makes one)">
                Guests
              </button>
            </label>

            <div className={`admin-body${current ? ' has-selection' : ''}`}>
              <div className={`admin-list${loading ? ' loading' : ''}`}>
                {users.length === 0 && !loading && <div className="muted center admin-empty">No players match.{!guests && ' Drive-by guests are hidden; hit Guests to include them.'}</div>}
                {users.map((u) => (
                  <button key={u.id} className={`admin-row${current?.id === u.id ? ' active' : ''}`} onClick={() => setSelected(u)}>
                    <span className="admin-row-name">
                      <AccountMark user={u} />
                      {u.name}
                      <RowTags tags={u.tags} />
                      {u.fresh && <span className="badge gold">new</span>}
                    </span>
                    <span className="admin-row-meta">
                      Lv {u.level} · <Coin size={12} /> {u.coins.toLocaleString()} · {ago(u.lastSeen)}
                    </span>
                  </button>
                ))}
              </div>
              <div className="admin-detail">
                {current ? (
                  <>
                    <button className="btn tiny ghost admin-back" onClick={() => setSelected(null)}>
                      ← Players
                    </button>
                    <UserEditor user={current} me={account} onChange={onChange} onMerged={onMerged} notify={notify} />
                  </>
                ) : (
                  <div className="admin-editor muted center admin-empty">Pick a player to manage their tags, {CURRENCY} and items.</div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
