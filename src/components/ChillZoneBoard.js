import React, { useEffect, useRef, useState } from 'react';
import { api } from '../net/api';
import { TagBadges } from './Economy';
import { Close } from './Icons';
import { ExternalLink } from './About';
import czMark from '../assets/cz-mark.png';
import { useT } from '../i18n';

export default function ChillZoneBoard({ meId, onClose, onPlayer }) {
  const t = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [rewardsOpen, setRewardsOpen] = useState(false);
  const rewardsCloseRef = useRef(null);

  useEffect(() => {
    if (rewardsOpen) rewardsCloseRef.current?.focus();
  }, [rewardsOpen]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (rewardsOpen) setRewardsOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, rewardsOpen]);

  useEffect(() => {
    let cancelled = false;
    api('/events/chill-zone')
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = data?.rows || [];
  const ranks = rows.reduce((acc, u, i) => [...acc, i && u.points === rows[i - 1].points ? acc[i - 1] : i + 1], []);
  const daysLeft = data?.endAt ? Math.max(0, Math.ceil((data.endAt - Date.now()) / 86400000)) : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal board-modal cz-modal" inert={rewardsOpen ? '' : undefined} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Chill Zone Leaderboard">
        <div className="modal-head cz-modal-head">
          <h2 className="cz-modal-title">
            <span className="cz-head-mark" aria-hidden="true">
              <img src={czMark} alt="" />
            </span>
            Chill Zone Event
          </h2>
          <button className="icon-close" onClick={onClose} aria-label={t('Close')}>
            <Close />
          </button>
        </div>

        {data?.active && (
          <div className="cz-board-banner">
            <div>
              <strong>Chill Zone Leaderboard</strong>
              <span className="small-text">
                {data.totalMatches} {data.totalMatches === 1 ? 'match' : 'matches'} · {data.totalTickets} raffle {data.totalTickets === 1 ? 'ticket' : 'tickets'}
                {daysLeft !== null && (daysLeft > 0 ? ` · ${daysLeft}d left` : ' · ended')}
              </span>
            </div>
            <div className="cz-banner-actions">
              <button type="button" className="btn secondary small cz-rewards-btn" onClick={() => setRewardsOpen(true)}>
                Check rewards
              </button>
              {data.inviteUrl && (
                <ExternalLink href={data.inviteUrl} className="btn cz-join-btn small">
                  Join Chill Zone
                </ExternalLink>
              )}
            </div>
          </div>
        )}

        <div className="board-list">
          {error && <p className="error-msg">{error}</p>}
          {!data && !error && <p className="muted center">{t('Loading…')}</p>}
          {data && !rows.length && <p className="muted center">Play from a Chill Zone voice channel on Discord to get on the board.</p>}
          {rows.map((u, i) => {
            const rank = ranks[i];
            const isMe = u.id === meId;
            return (
              <button
                key={u.id}
                type="button"
                className={`board-row cz-board-row${isMe ? ' me' : ''}`}
                disabled={!onPlayer}
                onClick={() => onPlayer && onPlayer(u)}
                title={`See ${u.name}'s stats`}
              >
                <span className={`board-rank${rank <= 3 ? ` top${rank}` : ''}`}>{rank}</span>
                <span className="board-name">
                  {isMe ? t('You') : u.name}
                  <TagBadges tags={u.tags} badges={u.badges} small />
                </span>
                <span className="board-detail muted">
                  {u.games} {u.games === 1 ? 'game' : 'games'} · {u.wins}W · {u.tickets} {u.tickets === 1 ? 'ticket' : 'tickets'}
                </span>
                <b className="board-value">{u.points.toLocaleString()} pts</b>
              </button>
            );
          })}
        </div>
      </div>

      {rewardsOpen && (
        <div className="modal-backdrop cz-rewards-backdrop" onClick={(e) => { e.stopPropagation(); setRewardsOpen(false); }}>
          <div className="panel modal cz-modal cz-rewards-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Chill Zone Event Rewards">
            <div className="modal-head">
              <h3 className="cz-modal-title">
                <span className="cz-head-mark" aria-hidden="true">
                  <img src={czMark} alt="" />
                </span>
                Event Rewards
              </h3>
              <button ref={rewardsCloseRef} className="icon-close" onClick={() => setRewardsOpen(false)} aria-label={t('Close')}>
                <Close />
              </button>
            </div>
            <div className="cz-rewards-list">
              <div className="cz-reward-item">
                <span className="cz-reward-tier">1st Place</span>
                <div>
                  <strong>1 Year of Discord Nitro</strong>
                  <p>Top points finisher on the Chill Zone leaderboard at the end of the event.</p>
                </div>
              </div>
              <div className="cz-reward-item">
                <span className="cz-reward-tier">Top 10</span>
                <div>
                  <strong>Mythic Set Pick or Marbucks</strong>
                  <p>Top 10 finishers choose a full 6-piece Mythic set or an in-game Marbucks bundle.</p>
                </div>
              </div>
              <div className="cz-reward-item">
                <span className="cz-reward-tier">Raffle</span>
                <div>
                  <strong>1 Month of Discord Nitro</strong>
                  <p>1 ticket per completed Chill Zone VC game (up to 5 tickets per day).</p>
                </div>
              </div>
              <div className="cz-reward-item">
                <span className="cz-reward-tier">Everyone</span>
                <div>
                  <strong>Chill Zone Marble</strong>
                  <p>Unlocked automatically in your Locker when you play from a Chill Zone voice channel.</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
