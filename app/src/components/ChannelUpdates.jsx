import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { whenText } from '../lib/format.js';
import { contextFiles, contextRows, pickSince, selectedContext, sinceWaiting } from '../lib/channelUpdates.js';
import { quoteWho } from '../../core/quotes.mjs';
import './channelUpdates.css';

// Only the user's current selection goes to the private composer. The list and
// the draft have separate lifetimes so cancelling never changes a draft.
export default function ChannelUpdates({ roomId, meId = null, messages, entries, draft, attached, onAdd, onFiles }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const recent = useMemo(() => contextRows(roomId, messages?.slice(-50) || [], entries, meId), [roomId, messages, entries, meId]);
  const changes = recent.filter(row => row.change && !draft.some(q => q.id === row.id && q.text === row.quote?.text)).length;
  return <>
    <button type="button" className="channel-updates" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Icon.Chat size={14} />{t('ai.updates.title')}
      {changes > 0 && <span>{t('ai.updates.changes', { n: changes })}</span>}
    </button>
    {open && <UpdatesDialog roomId={roomId} meId={meId} entries={entries} draft={draft} onAdd={onAdd} attached={attached} onFiles={onFiles} onClose={() => setOpen(false)} />}
  </>;
}

function UpdatesDialog({ roomId, meId, entries, draft, attached, onAdd, onFiles, onClose }) {
  const { t } = useT();
  const [messages, setMessages] = useState(null);
  const [picks, setPicks] = useState([]);
  const [uploads, setUploads] = useState([]);
  const alive = useRef(false);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [checking, setChecking] = useState(false);
  const [stale, setStale] = useState(false);
  const [skipped, setSkipped] = useState(0);
  const read = async () => {
    const snap = await window.room.api('GET', '/api/rooms/' + roomId + '?latest=1&limit=50');
    if (snap?.room?.id !== roomId || !snap.me || snap.room.archived) throw new Error();
    return snap.messages || [];
  };
  useEffect(() => {
    let active = true;
    alive.current = true;
    setError(false);
    read().then(rows => { if (active) setMessages(rows); }, () => { if (active) setError(true); });
    return () => { active = false; alive.current = false; };
  }, [roomId, refresh]);
  const rows = contextRows(roomId, messages || [], entries, meId);
  const files = contextFiles(rows);
  const result = selectedContext(rows, draft, picks);
  // A message and the files posted with it are one thing to the person choosing:
  // checking the message also checks its files (still shown and removable above).
  // Those ride along (auto): one that cannot be attached is skipped with a notice
  // instead of cancelling the whole selection. Files checked by hand stay all-or-nothing.
  const filesOf = id => files.filter(f => f.messageId === id && !attached.some(a => a.posted?.fileId === f.fileId));
  // Posts that are only files have nothing to quote: "pick all" takes their files instead.
  const since = sinceWaiting(rows, draft, picks, new Set([...attached.map(a => a.posted?.fileId), ...uploads.map(u => u.fileId)]));
  const loose = files.filter(f => since.files.some(x => x.messageId === f.messageId && x.fileId === f.fileId));
  const waiting = since.count;
  const pickAll = () => {
    const all = pickSince(rows, draft, picks);
    const added = [...all.picks.filter(q => !picks.some(p => p.id === q.id)).flatMap(q => filesOf(q.id)).filter(f => !uploads.some(u => u.fileId === f.fileId)), ...loose];
    setPicks(all.picks);
    setUploads([...uploads, ...added.map(f => ({ ...f, auto: true }))]);
    setSkipped(all.skipped);
  };
  const add = async () => {
    setChecking(true);
    try {
      const latest = await read();
      if (!alive.current) return;
      const checked = selectedContext(contextRows(roomId, latest, entries, meId), draft, picks);
      if (checked.stale || checked.issue) {
        setMessages(latest);
        setPicks([]);
        setUploads([]);
        setSkipped(0);
        setStale(true);
        return;
      }
      if (uploads.length && !await onFiles(uploads)) return;
      if (!alive.current) return;
      if (picks.length) onAdd(checked.quotes);
      onClose();
    } catch {
      setError(true);
      setMessages(null);
      setPicks([]);
      setUploads([]);
    } finally { setChecking(false); }
  };
  return <Modal title={t('ai.updates.title')} desc={t('ai.updates.help')} dirty={false} containFocus onClose={checking ? undefined : onClose}
    foot={<>
      <button type="button" className="btn text" disabled={checking} onClick={onClose}>{t('common.cancel')}</button>
      <button type="button" className="btn primary" disabled={(!picks.length && !uploads.length) || !!result.issue || checking} onClick={add}>{t('ai.updates.add', { n: picks.length + uploads.length })}</button>
    </>}>
    {error ? <p role="alert">{t('ai.updates.error')} <button type="button" className="link-btn" onClick={() => setRefresh(n => n + 1)}>{t('common.retry')}</button></p>
      : !messages ? <p role="status">{t('ai.updates.loading')}</p>
      : !rows.length && <p className="hint">{t('ai.updates.empty')}</p>}
    {stale && <p role="alert">{t('ai.updates.stale')}</p>}
    {files.length > 0 && <details className="update-files" open={files.length <= 3 || !rows.some(r => r.quote)}>
      <summary>{t('ai.updates.files', { n: files.length })}</summary>
      {files.map(f => {
        const included = attached.some(a => a.posted?.fileId === f.fileId);
        const picked = uploads.some(u => u.fileId === f.fileId);
        return <label key={f.messageId + ':' + f.fileId} className="update-item">
          <input type="checkbox" checked={included || picked} disabled={checking || included}
            onChange={() => { setSkipped(0); setUploads(picked ? uploads.filter(u => u.fileId !== f.fileId) : [...uploads, f]); }} />
          <Icon.Doc size={16} /><span>{f.name}<small>{f.author} · {whenText(f.at)} · #{f.messageId} {f.older && t('ai.updates.older')}</small></span>
        </label>;
      })}
    </details>}
    {messages && (waiting > 0 || skipped > 0) && <p className="update-since">
      {skipped > 0 ? <span role="status">{t('ai.updates.skipped', { n: skipped })}</span>
        : <button type="button" className="link-btn" disabled={checking} onClick={pickAll}>{t('ai.updates.pickSince', { n: waiting })}</button>}
    </p>}
    {rows.map(({ id, quote, change, files: own }) => {
      if (!quote) return null;
      const picked = picks.some(q => q.id === id);
      const included = draft.some(q => q.id === id && q.text === quote.text);
      const mine = filesOf(id);
      const toggle = () => {
        setSkipped(0);
        setPicks(picked ? picks.filter(q => q.id !== id) : [...picks, quote]);
        if (!mine.length) return;
        const rest = uploads.filter(u => !mine.some(f => f.fileId === u.fileId));
        setUploads(picked ? rest : [...rest, ...mine.map(f => ({ ...f, auto: true }))]);
      };
      return <label className="update-item" key={id}>
        <input type="checkbox" checked={included || picked} disabled={included || checking} onChange={toggle} />
        <span><small>{quoteWho(quote, t)} · {whenText(quote.at)}{own.length > 0 && ` · ${t('ai.updates.files', { n: own.length })}`} {change && <b>{t('ai.updates.' + change)}</b>}</small>{quote.text}</span>
      </label>;
    })}
    {result.issue && <p role="alert">{t(result.issue.key, result.issue.params)}</p>}
  </Modal>;
}
