import React, { useRef, useState } from 'react';
import { REPORT_CONSENT_VERSION, REPORT_EXCERPT_MAX, REPORT_NOTE_MAX, REPORT_REASONS } from '../lib/reports.js';
import { useT } from '../lib/i18n.jsx';
import './reports.css';

export default function ReportForm({ target, api, onSent }) {
  const { t } = useT();
  const [reason, setReason] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const submitted = useRef(null);
  const inFlight = useRef(false);
  const isMessage = target.kind === 'message';
  function change(set, value) {
    if (inFlight.current) return;
    submitted.current = null;
    set(value);
    setConsent(false);
    setError('');
  }
  async function submit(event) {
    event.preventDefault();
    if (!reason || !consent || stale || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    const { kind, targetUserId, roomId, messageId, bodyRev } = target;
    const payload = submitted.current ??= {
      clientId: globalThis.crypto.randomUUID(), kind, targetUserId, reason, note: note.trim(), consent, consentVersion: REPORT_CONSENT_VERSION,
      ...(isMessage ? { roomId, messageId, bodyRev, excerpt: excerpt.trim() } : {}),
    };
    try {
      const { report } = await api('POST', '/api/reports', payload);
      onSent(report);
    } catch (err) {
      if (err?.code === 'report_message_changed') setStale(true);
      setError(err?.message || t('report.form.sendFailed'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="report-form" onSubmit={submit} aria-busy={busy}>
      {target.name && <p className="report-intro"><strong>{t('report.form.target')}</strong> {target.name}</p>}
      <p className="report-intro">{t(isMessage ? 'report.form.introMessage' : 'report.form.intro')}</p>
      <fieldset disabled={busy || stale}>
        <label className="report-field">{t('report.form.reason')}
          <select value={reason} onChange={(event) => change(setReason, event.target.value)}>
            <option value="">{t('report.form.choose')}</option>
            {Object.entries(REPORT_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {isMessage && (
          <label className="report-field"><span className="label-line">{t('report.form.excerpt')}<span className="optional">{t('report.form.optional')}</span></span>
            <textarea rows={2} maxLength={REPORT_EXCERPT_MAX} value={excerpt} onChange={(event) => change(setExcerpt, event.target.value)} />
          </label>
        )}
        {isMessage && !!target.text && !excerpt && (
          <button type="button" className="btn" onClick={() => change(setExcerpt, target.text.slice(0, REPORT_EXCERPT_MAX))}>{t('report.form.pullExcerpt')}</button>
        )}
        <label className="report-field"><span className="label-line">{t('report.form.note')}<span className="optional">{t('report.form.optional')}</span></span>
          <textarea rows={2} maxLength={REPORT_NOTE_MAX} value={note} onChange={(event) => change(setNote, event.target.value)} />
        </label>
        <label className="report-confirm"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />{t('report.form.consent')}</label>
      </fieldset>
      {error && <p className="report-error" role="alert">{error}</p>}
      {/* 처리 중 단추는 앞 아이콘 자리에 스피너 + '~하는 중'(말줄임표 없음, BusyButton 과 같은 모양) */}
      <button type="submit" className={`btn primary${busy ? ' busy' : ''}`} aria-busy={busy || undefined} disabled={!reason || !consent || busy || stale}>{busy && <i className="spin sm" aria-hidden="true" />}{busy ? t('report.form.sending') : t('report.form.send')}</button>
    </form>
  );
}
