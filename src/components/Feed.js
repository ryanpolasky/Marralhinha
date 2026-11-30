import React, { useState } from 'react';
import { SEAT_COLORS } from '../game/geometry';
import { useRainbow } from '../game/rainbow';
import { useT } from '../i18n';

// 2v2: Tab or the pill switches Team/All, "/t msg" or "/a msg" sends one message without switching
function ChatInput({ onSend, teams = false }) {
  const t = useT();
  const [text, setText] = useState('');
  const [channel, setChannel] = useState('all');
  const active = teams ? channel : 'all';
  const toggle = () => setChannel((c) => (c === 'team' ? 'all' : 'team'));
  const submit = async (e) => {
    e.preventDefault();
    let message = text.trim();
    let target = active;
    const shortcut = teams && message.match(/^\/(t|a)\s+(.+)/i);
    if (shortcut) {
      target = shortcut[1].toLowerCase() === 't' ? 'team' : 'all';
      message = shortcut[2].trim();
    }
    if (!message) return;
    setText('');
    const sent = await onSend(message, target).catch(() => false);
    if (!sent) setText((current) => (current.trim() ? current : text));
  };
  return (
    <form className={`chat-form${active === 'team' ? ' team' : ''}`} onSubmit={submit}>
      {teams && (
        <button type="button" className={`chat-channel ${active}`} onClick={toggle} title={t('Switch between team and all chat (Tab)')} aria-label={`Chatting to ${active === 'team' ? 'your team' : 'everyone'}, click to switch`}>
          {active === 'team' ? t('Team') : t('All')}
        </button>
      )}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (teams && e.key === 'Tab') {
            e.preventDefault();
            toggle();
          }
        }}
        maxLength={280}
        placeholder={t(active === 'team' ? 'Message your team… (Tab: all)' : teams ? 'Message everyone… (Tab: team)' : 'Say something…')}
        aria-label={active === 'team' ? t('Team chat message') : t('Chat message')}
      />
      <button className="chat-send" type="submit" disabled={!text.trim()} aria-label={t('Send message')}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 12h15M13 6l6 6-6 6" />
        </svg>
      </button>
    </form>
  );
}

export default function Feed({ entries, colors: seatPalette = SEAT_COLORS, open, onToggle, showLogs, onToggleLogs, unread, isMine, teams, onSend, lifted = false, docked = false, compact = false }) {
  const t = useT();
  const colors = useRainbow(seatPalette);
  const shown = open || docked ? entries : entries.slice(0, 4);
  const empty = !compact && !open && !entries.length;
  return (
    <div className={`feed${open || docked ? ' open' : ''}${lifted ? ' lifted' : ''}${docked ? ' docked' : ''}${compact ? ' compact' : ''}`}>
      <div className="feed-tools">
        {docked ? (
          <span className="sheet-label">{onToggleLogs ? t('Chat & log') : t('Chat')}</span>
        ) : (
          <button type="button" className="feed-toggle" onClick={empty ? undefined : onToggle} aria-disabled={empty} aria-expanded={open} aria-controls="feed-list" title={empty ? t("There's nothing in the chat yet!") : undefined}>
            {open ? t('Hide') : t('View all')}
            {unread > 0 && <span className="unread">{unread}</span>}
          </button>
        )}
        {onToggleLogs && (
          <button type="button" className={`feed-logs${showLogs ? ' on' : ''}`} onClick={onToggleLogs} aria-pressed={showLogs} title={t('Show moves, rolls and captures in the chat')}>
            {showLogs ? t('Hide logs') : t('Show logs')}
          </button>
        )}
      </div>
      <div className="feed-list" id="feed-list">
        {docked && !shown.length && <div className="feed-empty">{t('No messages yet. Say hi!')}</div>}
        {shown.map((entry, i) => (
          <div
            key={`${entry.t}-${i}`}
            className={`feed-entry${entry.chat ? ' chat' : ''}${entry.team ? ' team' : ''}`}
            style={{ '--seat': entry.seat === null ? '#8aa' : (colors[entry.seat] || SEAT_COLORS[entry.seat]).main }}
          >
            {entry.chat && (
              <b className="chat-name">
                {entry.team && <span className="chat-team-tag">{t('Team')}</span>}
                {entry.spectator && '👻 '}
                {isMine(entry) ? t('You') : entry.name}
                {' '}
              </b>
            )}
            {entry.text}
          </div>
        ))}
      </div>
      <ChatInput teams={teams} onSend={onSend} />
    </div>
  );
}
