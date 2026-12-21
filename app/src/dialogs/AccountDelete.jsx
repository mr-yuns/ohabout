import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, FailRetry, Field, Icon, Modal, RetryButton } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';
import { handoffPlace, handoffText } from '../lib/accountDeletion.js';

// 설정 › 계정 맨 아래 "위험 영역": 계정 삭제 카드와 확인 창. 서버가 계정 삭제를 켠 경우(health 의 accountDeletion)에만 보여요.
// 삭제하면 이 Mac 의 그 계정 자료와 로그인이 정리되고, 다른 계정이 남아 있으면 그 계정으로, 없으면 로그인 화면으로 가요(App.jsx).

function DeleteDialog({ onClose, onPending, onOpenTab }) {
  const { t } = useT();
  const [handoffs, setHandoffs] = useState(null);
  const [problem, setProblem] = useState('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rechecked, setRechecked] = useState(false); // [다시 확인] 뒤에도 남아 있으면 '다시 확인했어요.' 한 줄
  const load = useCallback(async () => {
    setProblem('');
    try { setHandoffs((await window.room.api('GET', '/api/me/account-deletion')).handoffs || []); } catch (e) { setProblem(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const recheck = async () => { setRechecked(false); await load(); setRechecked(true); };
  const ready = handoffs !== null && !handoffs.length;
  async function submit(event) {
    event.preventDefault();
    if (busy || !ready || !password || !confirmed) return;
    setBusy(true);
    setProblem('');
    try {
      await window.room.deleteAccount(password);
    } catch (e) {
      if (e.code === 'account_deletion_handoff' && Array.isArray(e.detail?.handoffs)) setHandoffs(e.detail.handoffs);
      const pending = await window.room.accountDeletionPending().catch(() => false);
      onPending(pending);
      setProblem(pending && e.code !== 'deletion_cleanup' ? t('account.deletion.noAnswer') : e.message);
      if (pending) onClose();
    } finally {
      setPassword('');
      setConfirmed(false);
      setBusy(false);
    }
  }
  return (
    <Modal size="sm" title={t('account.deletion.title')} desc={t('account.deletion.desc')} onClose={busy ? undefined : onClose} lockOutside={busy ? 'strict' : false} lockEscape={busy} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        {handoffs?.length
          ? <RetryButton className="btn" onClick={recheck}>{t('account.deletion.recheck')}</RetryButton>
          : <BusyButton type="submit" form="account-delete-form" className="btn danger-solid" busy={busy} busyText={t('account.deletion.requesting')} disabled={!ready || !password || !confirmed}>{t('account.deletion.title')}</BusyButton>}
      </>
    )}>
      <form id="account-delete-form" className="account-delete-body" onSubmit={submit} aria-busy={busy}>
        {handoffs?.length ? (
          <div className="account-delete-block" role="alert">
            <b>{t('account.deletion.handoffTitle')}</b>
            {/* 줄마다 그 권한을 넘기는 자리로 가는 링크(설정 안에 자리가 있을 때) */}
            <ul>{handoffs.map((item, index) => {
              const place = onOpenTab ? handoffPlace(item) : null;
              return (
                <li key={item.spaceId || `${item.kind}:${index}`}>{handoffText(item)}
                  {place && <> <button type="button" className="link-btn" onClick={() => { onClose(); onOpenTab(place); }}>{t('account.deletion.goFix')}</button></>}
                </li>
              );
            })}</ul>
            <span className="hint">{t('account.deletion.handoffHint')}</span>
            {rechecked && <span className="hint" role="status">{t('account.deletion.rechecked')}</span>}
          </div>
        ) : (
          <>
            <Field label={t('account.deletion.password')} htmlFor="account-delete-password">
              <input id="account-delete-password" className="input" type="password" autoComplete="current-password" data-autofocus value={password} disabled={busy || !ready} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <label className="account-delete-check"><input id="account-delete-confirm" type="checkbox" checked={confirmed} disabled={busy || !ready} onChange={(e) => setConfirmed(e.target.checked)} /> {t('account.deletion.confirm')}</label>
          </>
        )}
        {/* 넘길 권한 목록을 읽지 못함: 실패 글 옆 ↻ 로 다시 읽어요(아래 [계정 삭제]는 꺼진 채, 2026-12-21 소유자: 글자 다시 시도 단추 없이 아이콘) */}
        {problem && <div className="error-text" role="alert"><Icon.Info size={14} /> {handoffs === null ? <FailRetry text={sentenceLines(problem)} onClick={load} /> : sentenceLines(problem)}</div>}
      </form>
    </Modal>
  );
}

export default function DeleteAccount({ onOpenTab }) {
  const { t } = useT();
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    window.room.serverInfo().then((h) => { if (alive) setEnabled(h?.accountDeletion === true); }).catch(() => {});
    window.room.accountDeletionPending().then((p) => { if (alive) setPending(p === true); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  async function check() {
    setError('');
    setNotice('');
    try {
      const result = await window.room.checkAccountDeletion();
      if (!result || result.state === 'not_received') {
        setPending(false);
        if (result) setNotice(t('account.deletion.notReceived'));
      }
    } catch (e) { setError(e.message); }
  }
  if (!enabled && !pending) return null;
  return (
    <>
      <h3>{t('account.deletion.danger')}</h3>
      {/* 카드 안 제목 없이 [계정 삭제] 단추가 먼저, 그 아래 작은 설명(소유자 결정). 처리 결과·오류 줄은 단추 바로 아래. */}
      <div className="set-group set-card account-delete">
        <div className="set-actions left">
          {pending
            ? <BusyButton className="btn" onClick={check}>{t('account.deletion.checkResult')}</BusyButton>
            : <button type="button" className="btn danger" onClick={() => { setNotice(''); setOpen(true); }}>{t('account.deletion.card')}</button>}
        </div>
        {pending && <div className="error-text" role="alert"><Icon.Info size={14} /> {t('account.deletion.noAnswer')}</div>}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        {notice && <div className="hint" role="status">{notice}</div>}
        <div className="account-delete-text">
          <p className="set-row-desc">{t('account.deletion.cardDesc1')}</p>
          <p className="set-row-desc">{t('account.deletion.cardDesc2')}</p>
        </div>
      </div>
      {open && <DeleteDialog onClose={() => setOpen(false)} onPending={setPending} onOpenTab={onOpenTab} />}
    </>
  );
}
