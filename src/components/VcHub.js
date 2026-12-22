import React, { useEffect } from 'react';
import { SEAT_COLORS } from '../game/geometry';
import { Close, Eye } from './Icons';

const PHASE_LABEL = { lobby: 'Lobby', playing: 'Playing', over: 'Finished' };

export default function VcHub({ tables = [], currentCode = null, busy = false, modal = false, onJoin, onCreate, onClose }) {
  useEffect(() => {
    if (!modal || !onClose) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, onClose]);

  const body = (
    <div className={`panel${modal ? ' modal' : ''} vchub`} role={modal ? 'dialog' : undefined} aria-modal={modal || undefined} aria-label="Tables in this voice channel" onClick={modal ? (e) => e.stopPropagation() : undefined}>
      <div className="modal-head">
        <div>
          <h2>Tables in this VC</h2>
          <span className="muted small-text">
            {tables.length === 0 ? 'No active tables yet' : `${tables.length} active ${tables.length === 1 ? 'table' : 'tables'}`}
          </span>
        </div>
        {modal && onClose && (
          <button className="icon-close" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        )}
      </div>

      <button type="button" className="btn primary block" disabled={busy} onClick={onCreate}>
        New table
      </button>

      <div className="vchub-list">
        {tables.map((table) => {
          const isHere = currentCode && table.code === currentCode;
          const canSit = !isHere && table.phase === 'lobby' && table.openSeats > 0;
          return (
            <div key={table.code} className={`vchub-row${isHere ? ' current' : ''}`}>
              <div className="vchub-info">
                <div className="vchub-title">
                  <b>Table {table.tableNumber}</b>
                  <span className="vchub-code">{table.code}</span>
                  <span className={`vchub-phase vchub-phase-${table.phase}`}>{PHASE_LABEL[table.phase] || table.phase}</span>
                  {table.variant === 'blitz' && <span className="vchub-tag">Blitz</span>}
                  {table.teams && <span className="vchub-tag">2v2</span>}
                </div>
                <div className="vchub-seats">
                  {[0, 1, 2, 3].map((seat) => {
                    const p = table.players.find((pl) => pl.seat === seat);
                    return (
                      <span key={seat} className={`vchub-seat${p ? '' : ' open'}`}>
                        <span className="vchub-dot" style={{ '--c': SEAT_COLORS[seat].main }} />
                        <span>{p ? (p.isBot ? `${p.name} (Bot)` : p.name) : 'Open'}</span>
                      </span>
                    );
                  })}
                </div>
                {table.spectators > 0 && (
                  <span className="muted small-text vchub-watching">
                    <Eye /> {table.spectators} watching
                  </span>
                )}
              </div>
              <div className="vchub-actions">
                {isHere ? (
                  <span className="vchub-here">You are here</span>
                ) : (
                  <>
                    {canSit && (
                      <button type="button" className="btn primary small" disabled={busy} onClick={() => onJoin(table.code, false)}>
                        Join
                      </button>
                    )}
                    <button type="button" className="btn ghost small" disabled={busy} onClick={() => onJoin(table.code, true)}>
                      Watch
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {tables.length === 0 && <p className="muted center">Spin up a table to start playing with everyone in this voice channel.</p>}
      </div>
    </div>
  );

  if (modal) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        {body}
      </div>
    );
  }
  return <div className="screen">{body}</div>;
}
