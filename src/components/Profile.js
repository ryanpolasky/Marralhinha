import React, { useEffect, useState } from 'react';
import { api } from '../net/api';
import { ITEMS, SLOTS, SLOT_KEYS, canUse, collectible } from '../game/catalog';
import { ItemThumb, Nameplate, TagBadges } from './Economy';
import { StatGrid, MatchHistory, RacePanels, MATCH_LIMIT } from './Stats';
import { Close } from './Icons';
import { useT } from '../i18n';

export default function Profile({ account, onClose, onLocker, onReadLetter, onClaimLucky, onClaimUnlucky, history }) {
  const t = useT();
  const [matches, setMatches] = useState(history || null);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Match history piggybacks on the public player endpoint, same one other players see
  useEffect(() => {
    if (history) return undefined;
    let cancelled = false;
    api(`/players/${encodeURIComponent(account.id)}`)
      .then((res) => !cancelled && setMatches(res.matches))
      .catch(() => !cancelled && setMatches([]));
    return () => {
      cancelled = true;
    };
  }, [account.id, history]);

  const { stats } = account;
  const letters = account.letters?.length ? account.letters : (account.letter ? [account.letter] : []);
  const pool = collectible(account);
  const collected = pool.filter((item) => canUse(account, item.id)).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal profile-modal" role="dialog" aria-modal="true" aria-label={t('Your profile')} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t('Profile')}</h2>
          <button className="icon-close" onClick={onClose} aria-label={t('Close')}>
            <Close />
          </button>
        </div>

        <Nameplate plate={account.equipped.nameplate} className="account-plate profile-plate">
          <span className="level-badge">{account.level}</span>
          <span className="account-info">
            <span className="account-name-row">
              <span className="account-name">{account.name}</span>
              <TagBadges tags={account.tags} badges={account.badges} small />
            </span>
            <span className="xp-bar" title={`${account.into} / ${account.need} XP`}>
              <span style={{ width: `${Math.min(100, (account.into / account.need) * 100)}%` }} />
            </span>
          </span>
        </Nameplate>
        <p className="profile-xp muted">
          {t('Level')} {account.level} · {account.into.toLocaleString()} / {account.need.toLocaleString()} XP to level {account.level + 1}
        </p>

        {onReadLetter && letters.length > 0 && (
          <div className="profile-letters">
            {letters.map((letter) => (
              <button key={letter.id} className="btn secondary block profile-letter" onClick={() => onReadLetter(letter)}>
                <span>{t("Read Ryan's letter")}</span>
                <span className="muted small-text">{new Date(letter.createdAt).toLocaleDateString()}</span>
              </button>
            ))}
          </div>
        )}

        <StatGrid stats={stats} />

        <RacePanels lucky={account.lucky} unlucky={account.unlucky} onClaimLucky={onClaimLucky} onClaimUnlucky={onClaimUnlucky} />

        <h3 className="profile-section">{t('Match history')} <span className="muted small-text">(last {MATCH_LIMIT})</span></h3>
        <MatchHistory matches={matches} meId={account.id} />

        <h3 className="profile-section">{t('Loadout')}</h3>
        <div className="profile-loadout">
          {SLOT_KEYS.map((slot) => {
            const item = ITEMS[account.equipped[slot]];
            return (
              <div key={slot} className="profile-slot">
                <span className="profile-slot-thumb">
                  <ItemThumb itemId={item.id} />
                </span>
                <span className="profile-slot-name">{item.name}</span>
                <span className="muted small-text">{SLOTS[slot].label}</span>
              </div>
            );
          })}
        </div>

        <div className="profile-footer">
          <span className="muted">
            {collected} / {pool.length} cosmetics collected
          </span>
          <button className="btn secondary" onClick={onLocker}>
            {t('Open locker')}
          </button>
        </div>
      </div>
    </div>
  );
}
