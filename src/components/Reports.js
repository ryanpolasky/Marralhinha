import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, post } from '../net/api';
import { CURRENCY, BOXES, ITEMS, SETS } from '../game/catalog';
import { sfx } from '../game/sound';
import { Coin, TagBadge } from './Economy';
import { Bug, Close } from './Icons';
import { ago } from './Stats';
import { useT } from '../i18n';

export const KIND_LABEL = { bug: 'Bug report', idea: 'Feature idea' };

export const PACK_LABEL = { supporter: 'Supporter Pack', halloween: 'Halloween Pack', christmas: 'Christmas Pack', painter: 'Painter Pack' };

// Human-readable label for a resolution gift
export const giftLabel = (gift) => {
  if (!gift) return null;
  if (gift.type === 'coins') return `${Number(gift.amount).toLocaleString()} ${CURRENCY}`;
  if (gift.type === 'box') return BOXES.find((b) => b.id === gift.box)?.name || 'a chest';
  if (gift.type === 'item') return ITEMS[gift.item]?.name || 'a cosmetic';
  if (gift.type === 'pack') return PACK_LABEL[gift.pack] || 'a pack';
  return null;
};

export const StatusPill = ({ status }) => <span className={`report-status ${status}`}>{status}</span>;

export function ReportModal({ onClose, notify, reports }) {
  const t = useT();
  const [kind, setKind] = useState('bug');
  const [text, setText] = useState('');
  const [mine, setMine] = useState(reports || null);
  const [busy, setBusy] = useState(false);
  const firstKind = useRef(null);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    firstKind.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (reports) return undefined;
    let cancelled = false;
    api('/reports')
      .then((res) => !cancelled && setMine(res.reports))
      .catch(() => !cancelled && setMine([]));
    return () => {
      cancelled = true;
    };
  }, [reports]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy || text.trim().length < 5) return;
    setBusy(true);
    try {
      const res = await post('/reports', { kind, text });
      setMine((list) => [res.report, ...(list || [])]);
      setText('');
      sfx.pop();
      notify('Thanks! Your report is in the pile.', 'good');
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal report-modal" role="dialog" aria-modal="true" aria-label={t('Report a bug or suggest a feature')} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>
            <Bug /> {t('Report & ideas')}
          </h2>
          <button className="icon-close" onClick={onClose} aria-label={t('Close')}>
            <Close />
          </button>
        </div>

        <form className="report-form" onSubmit={submit}>
          <div className="report-kinds" role="radiogroup" aria-label={t('Report type')}>
            {[
              ['bug', 'Found a bug'],
              ['idea', 'Suggest a feature'],
            ].map(([key, label]) => (
              <button key={key} ref={key === 'bug' ? firstKind : null} type="button" role="radio" aria-checked={kind === key} className={`report-kind${kind === key ? ' on' : ''}`} onClick={() => setKind(key)}>
                {t(label)}
              </button>
            ))}
          </div>
          <textarea
            className="admin-input grow report-text"
            value={text}
            maxLength={600}
            rows={4}
            onChange={(e) => setText(e.target.value)}
            placeholder={kind === 'bug' ? t('What happened? What were you doing when it went wrong?') : t('What would make the game better? (Cosmetic ideas welcome!)')}
            aria-label={kind === 'bug' ? t('Describe the bug') : t('Describe your idea')}
          />
          <div className="report-form-foot">
            <span className="muted small-text">{t("Ryan can reply here - you'll see it next time you log in.")}</span>
            <button className="btn primary" type="submit" disabled={busy || text.trim().length < 5}>
              {t('Send')}
            </button>
          </div>
        </form>

        {mine?.length > 0 && (
          <>
            <h3 className="profile-section">{t('Your reports')}</h3>
            <div className="report-list ideas-reports">
              {mine.map((r) => (
                <div key={r.id} className={`report ${r.status}`}>
                  <div className="report-head">
                    <span className={`report-kind-tag ${r.kind}`}>{KIND_LABEL[r.kind]}</span>
                    <StatusPill status={r.status} />
                    <span className="muted small-text">{ago(r.createdAt)}</span>
                  </div>
                  <p className="report-text-view">{r.text}</p>
                  {r.response && <p className="report-response">“{r.response}”</p>}
                  {r.gift && <p className="report-gift muted small-text">{t('Gift attached:')} {t(giftLabel(r.gift))}{r.claimed ? ` ${t('· claimed')}` : ''}</p>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// The "you've got mail" modal: dev replies to your reports, with claim buttons for attached gifts
export function RepliesModal({ replies: incoming, onClose, onClaim }) {
  const t = useT();
  // Snapshot the pile on open: claimed reports drop out of the profile, but the "Claimed!" line should stay
  const [replies] = useState(incoming);
  const [results, setResults] = useState({});
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = async (r) => {
    if (busy) return;
    setBusy(r.id);
    try {
      if (r.gift) {
        const res = await post(`/reports/${r.id}/claim`);
        const got = res.result?.set ? `the ${SETS[res.result.set].name} set` : res.result?.item ? ITEMS[res.result.item]?.name : t(giftLabel(r.gift));
        const note = res.result?.duplicate ? `${got} (dupe, refunded ${res.result.refund} ${CURRENCY})` : res.result?.refund ? `Claimed ${got}! (+${res.result.refund} ${CURRENCY} for pieces you had)` : t('Claimed {gift}!', { gift: got });
        setResults((m) => ({ ...m, [r.id]: note }));
        sfx.coins();
        onClaim?.(res.profile);
      } else {
        await post(`/reports/${r.id}/seen`);
        setResults((m) => ({ ...m, [r.id]: 'ok' }));
      }
    } catch (err) {
      setResults((m) => ({ ...m, [r.id]: err.message }));
    } finally {
      setBusy(null);
    }
  };

  const remaining = replies.filter((r) => !results[r.id]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal report-modal" role="dialog" aria-modal="true" aria-label={t('Replies to your reports')} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t("You've got mail!")}</h2>
          <button className="icon-close" onClick={onClose} aria-label={t('Close')}>
            <Close />
          </button>
        </div>
        <p className="muted">{t(replies.length === 1 ? 'Ryan answered your report:' : 'Ryan answered {count} of your reports:', { count: replies.length })}</p>

        <div className="report-list">
          {replies.map((r) => {
            const done = results[r.id];
            return (
              <div key={r.id} className={`report resolved${done ? ' done' : ''}`}>
                <div className="report-head">
                  <span className={`report-kind-tag ${r.kind}`}>{KIND_LABEL[r.kind]}</span>
                  <TagBadge tag="dev" small title={t('Replied by a Dev')} />
                  <span className="muted small-text">{ago(r.resolvedAt || r.createdAt)}</span>
                </div>
                <p className="report-text-view muted">{r.text}</p>
                {r.response && <p className="report-response big">{r.response}</p>}
                {done ? (
                  <p className="report-gift-result">{done === 'ok' ? t('Marked as read') : done}</p>
                ) : (
                  <button className={`btn ${r.gift ? 'primary' : 'secondary'}`} disabled={busy === r.id} onClick={() => act(r)}>
                    {r.gift ? (
                      <>
                        <Coin size={16} /> {t('Claim')} {t(giftLabel(r.gift))}
                      </>
                    ) : (
                      t('Got it, thanks!')
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {!remaining.length && (
          <button className="btn primary block" onClick={onClose}>
            {t('Done')}
          </button>
        )}
      </div>
    </div>
  );
}
