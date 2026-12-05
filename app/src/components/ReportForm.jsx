import React, { useRef, useState } from 'react';
import { REPORT_CONSENT_VERSION, REPORT_EXCERPT_MAX, REPORT_NOTE_MAX, REPORT_REASONS } from '../lib/reports.js';
import './reports.css';

export default function ReportForm({ target, api, onSent }) {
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
      setError(err?.message || '신고를 보내지 못했어요.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="report-form" onSubmit={submit} aria-busy={busy}>
      {target.name && <p className="report-intro"><strong>신고 대상</strong> {target.name}</p>}
      <p className="report-intro">신고자 계정과 신고 대상, 이유, 입력한 내용을 ohabout 운영자에게 보내요.{isMessage ? ' 채널·다이렉트 메시지 번호와 메시지 번호·버전도 포함돼요.' : ''}</p>
      <fieldset disabled={busy || stale}>
        <label className="report-field">신고 이유
          <select value={reason} onChange={(event) => change(setReason, event.target.value)}>
            <option value="">선택해 주세요</option>
            {Object.entries(REPORT_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {isMessage && (
          <label className="report-field"><span className="label-line">보낼 메시지 발췌문<span className="optional">(선택)</span></span>
            <textarea rows={2} maxLength={REPORT_EXCERPT_MAX} value={excerpt} onChange={(event) => change(setExcerpt, event.target.value)} />
          </label>
        )}
        {isMessage && !!target.text && !excerpt && (
          <button type="button" className="btn" onClick={() => change(setExcerpt, target.text.slice(0, REPORT_EXCERPT_MAX))}>본문에서 발췌 가져오기</button>
        )}
        <label className="report-field"><span className="label-line">추가 설명<span className="optional">(선택)</span></span>
          <textarea rows={2} maxLength={REPORT_NOTE_MAX} value={note} onChange={(event) => change(setNote, event.target.value)} />
        </label>
        <label className="report-confirm"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />운영자에게 전달될 내용을 확인했어요.</label>
      </fieldset>
      {error && <p className="report-error" role="alert">{error}</p>}
      {/* 처리 중 단추는 앞 아이콘 자리에 스피너 + '~하는 중'(말줄임표 없음, BusyButton 과 같은 모양) */}
      <button type="submit" className={`btn primary${busy ? ' busy' : ''}`} aria-busy={busy || undefined} disabled={!reason || !consent || busy || stale}>{busy && <i className="spin sm" aria-hidden="true" />}{busy ? '보내는 중' : '신고 보내기'}</button>
    </form>
  );
}
