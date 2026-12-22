import React, { useEffect, useState } from 'react';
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

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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
      <div className="panel modal board-modal cz-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Chill Zone Leaderboard">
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
            {data.inviteUrl && (
              <ExternalLink href={data.inviteUrl} className="btn cz-join-btn small">
                Join Chill Zone
              </ExternalLink>
            )}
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
    </div>
  );
}
