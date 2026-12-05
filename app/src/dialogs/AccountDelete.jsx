import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Field, Icon, Modal } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { handoffText } from '../lib/accountDeletion.js';

// 설정 › 계정 맨 아래 "위험 영역": 계정 삭제 카드와 확인 창. 서버가 계정 삭제를 켠 경우(health 의 accountDeletion)에만 보여요.
// 삭제하면 이 Mac 의 그 계정 자료와 로그인이 정리되고, 다른 계정이 남아 있으면 그 계정으로, 없으면 로그인 화면으로 가요(App.jsx).
const NOT_RECEIVED = '삭제 요청이 접수되지 않았어요. 삭제하려면 다시 본인 확인을 해 주세요.';
const NO_ANSWER = '삭제 요청의 응답을 받지 못했어요. 먼저 처리 결과를 확인해 주세요.';

function DeleteDialog({ onClose, onPending }) {
  const [handoffs, setHandoffs] = useState(null);
  const [problem, setProblem] = useState('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setProblem('');
    try { setHandoffs((await window.room.api('GET', '/api/me/account-deletion')).handoffs || []); } catch (e) { setProblem(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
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
      setProblem(pending && e.code !== 'deletion_cleanup' ? NO_ANSWER : e.message);
      if (pending) onClose();
    } finally {
      setPassword('');
      setConfirmed(false);
      setBusy(false);
    }
  }
  return (
    <Modal size="sm" title="계정 영구 삭제" desc="삭제한 계정은 되돌릴 수 없어요." onClose={busy ? undefined : onClose} lockOutside={busy ? 'strict' : false} lockEscape={busy} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>취소</button>
        {handoffs?.length
          ? <BusyButton className="btn" onClick={load}>인계 상태 다시 확인</BusyButton>
          : handoffs === null && problem
          ? <BusyButton className="btn" onClick={load}>다시 시도</BusyButton>
          : <BusyButton type="submit" form="account-delete-form" className="btn danger-solid" busy={busy} busyText="삭제를 요청하는 중" disabled={!ready || !password || !confirmed}>계정 영구 삭제</BusyButton>}
      </>
    )}>
      <form id="account-delete-form" className="account-delete-body" onSubmit={submit} aria-busy={busy}>
        {handoffs?.length ? (
          <div className="account-delete-block" role="alert">
            <b>먼저 넘겨야 할 권한</b>
            <ul>{handoffs.map((item, index) => <li key={item.spaceId || `${item.kind}:${index}`}>{handoffText(item)}</li>)}</ul>
            <span className="hint">다른 관리자를 지정한 뒤 다시 확인해 주세요.</span>
          </div>
        ) : (
          <>
            <Field label="지금 비밀번호" htmlFor="account-delete-password">
              <input id="account-delete-password" className="input" type="password" autoComplete="current-password" data-autofocus value={password} disabled={busy || !ready} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <label className="account-delete-check"><input id="account-delete-confirm" type="checkbox" checked={confirmed} disabled={busy || !ready} onChange={(e) => setConfirmed(e.target.checked)} /> 삭제한 계정을 되돌릴 수 없다는 점을 확인했어요.</label>
          </>
        )}
        {problem && <div className="error-text" role="alert"><Icon.Info size={14} /> {sentenceLines(problem)}</div>}
      </form>
    </Modal>
  );
}

export default function DeleteAccount() {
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
        if (result) setNotice(NOT_RECEIVED);
      }
    } catch (e) { setError(e.message); }
  }
  if (!enabled && !pending) return null;
  return (
    <>
      <h3>위험 영역</h3>
      <div className="set-group set-card account-delete">
        <div className="account-delete-text">
          <b>계정 삭제</b>
          <p className="set-row-desc">계정과 프로필, 내가 작성한 메시지와 첨부가 삭제돼요. 모든 기기의 로그인이 끝나요.</p>
          <p className="set-row-desc">동료가 작성한 자료는 남아요. 백업과 외부 서비스에 있는 사본은 별도 절차에 따라 정리돼요.</p>
        </div>
        {pending && <div className="error-text" role="alert"><Icon.Info size={14} /> {NO_ANSWER}</div>}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        {notice && <div className="hint" role="status">{notice}</div>}
        <div className="set-actions left">
          {pending
            ? <BusyButton className="btn" onClick={check}>삭제 결과 확인</BusyButton>
            : <button type="button" className="btn danger" onClick={() => { setNotice(''); setOpen(true); }}>계정 삭제</button>}
        </div>
      </div>
      {open && <DeleteDialog onClose={() => setOpen(false)} onPending={setPending} />}
    </>
  );
}
