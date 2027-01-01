import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton, FailRow, Field, Icon, Modal, RetryButton } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';
import { handoffPlace, handoffText } from '../lib/accountDeletion.js';
import { useDeletionCheck } from '../lib/useDeletionCheck.js';

// 설정 › 계정 맨 아래 "위험 영역": 계정 삭제 카드와 확인 창. 서버가 계정 삭제를 켠 경우(health 의 accountDeletion)에만 보여요.
// 삭제하면 이 Mac 의 그 계정 자료와 로그인이 정리되고, 다른 계정이 남아 있으면 그 계정으로, 없으면 로그인 화면으로 가요(App.jsx).

function DeleteDialog({ onClose, onPending, onOpenTab, onOpenSpace }) {
  const { t } = useT();
  const [handoffs, setHandoffs] = useState(null);
  const [problem, setProblem] = useState('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rechecked, setRechecked] = useState(false); // [다시 확인] 뒤에도 남아 있으면 한 줄로 말해요
  // 넘길 권한 목록을 읽지 못함: 비밀번호 칸 대신 한 줄(↻)만. 다시 읽는 동안 그 줄을 두고, 눌러서 읽었으면 비밀번호 칸에 초점을 둬요(스스로 다시 읽을 때는 초점을 건드리지 않음).
  const unread = handoffs === null && !!problem;
  const pass = useRef(null);
  const load = useCallback(async () => {
    try { setHandoffs((await window.room.api('GET', '/api/me/account-deletion')).handoffs || []); setProblem(''); return true; } catch (e) { setProblem(e.message); return false; }
  }, []);
  const reread = async () => {
    const pressed = !!document.activeElement?.closest('.fail-row');
    await load();
    if (pressed) requestAnimationFrame(() => pass.current?.focus());
  };
  useEffect(() => { load(); }, [load]);
  // 다른 관리자를 정하고 이 창으로 돌아오면 저절로 다시 읽어요(폰과 같음). 못 읽으면 보이던 목록 그대로.
  const waiting = handoffs?.length > 0;
  useEffect(() => {
    if (!waiting) return undefined;
    const again = () => { window.room.api('GET', '/api/me/account-deletion').then((r) => { setHandoffs(r.handoffs || []); setRechecked(false); setProblem(''); }, () => {}); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [waiting]);
  const recheck = async () => { setRechecked(false); setProblem(''); setRechecked(await load()); }; // 못 읽었으면 까닭만 말해요
  const ready = handoffs !== null && !handoffs.length;
  // 창이 열릴 때는 확인하는 중이라 칸이 꺼져 있어요. 켜지는 대로 비밀번호 칸에 초점을 둬요
  useEffect(() => { if (ready) pass.current?.focus(); }, [ready]);
  async function submit(event) {
    event.preventDefault();
    if (busy || !ready || !password || !confirmed) return;
    setBusy(true);
    setProblem('');
    try {
      await window.room.deleteAccount(password);
    } catch (e) {
      const left = e.code === 'account_deletion_handoff' && Array.isArray(e.detail?.handoffs) ? e.detail.handoffs : null;
      if (left) setHandoffs(left);
      const pending = await window.room.accountDeletionPending().catch(() => false);
      onPending(pending);
      if (pending) onClose(); // 답을 모르는 요청: 카드가 결과를 스스로 확인해요
      else if (!left?.length) setProblem(e.message); // 넘길 권한이 남았으면 그 목록이 말해요
    } finally {
      setPassword(''); // 비밀번호만 다시 적게 비워요. 확인란은 그대로(꺼지면 단추가 왜 안 눌리는지 알 수 없었어요, MA1-05)
      setBusy(false);
    }
  }
  return (
    <Modal size="sm" title={t('account.deletion.title')} desc={`${t('account.deletion.cardDesc1')}\n${t('account.deletion.cardDesc2')}`} onClose={busy ? undefined : onClose} lockOutside={busy ? 'strict' : false} lockEscape={busy} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        {handoffs?.length
          ? <RetryButton className="btn" onClick={recheck}>{t('account.deletion.recheck')}</RetryButton>
          : <BusyButton type="submit" form="account-delete-form" className="btn danger-solid" busy={busy} busyText={t('account.deletion.requesting')} disabled={!ready || !password || !confirmed} why={ready ? t(password ? 'common.need.check' : 'common.need.password') : ''}>{t('account.deletion.title')}</BusyButton>}
      </>
    )}>
      <form id="account-delete-form" className="account-delete-body" onSubmit={submit} aria-busy={busy}>
        {handoffs?.length ? (
          <div className="account-delete-block" role="alert">
            <b><Icon.Alert size={16} />{t('account.deletion.handoffTitle')}</b>
            {/* 줄마다 그 권한을 넘기는 자리로 가는 단추: 앱·회사 관리자는 사용자 관리, 워크스페이스 관리자는 그 워크스페이스의 설정 창(DM-42) */}
            <ul>{handoffs.map((item, index) => {
              const place = onOpenTab ? handoffPlace(item) : null;
              const go = place ? () => onOpenTab(place) : item.kind === 'workspace' && item.spaceId && onOpenSpace ? () => onOpenSpace(item.spaceId) : null;
              return (
                <li key={item.spaceId || `${item.kind}:${index}`}><span>{handoffText(item)}</span>
                  {go && <button type="button" className="btn sm" onClick={() => { onClose(); go(); }}>{t('account.deletion.goFix')}</button>}
                </li>
              );
            })}</ul>
            <span className="hint">{t('account.deletion.handoffHint')}</span>
            {rechecked && <span className="hint" role="status">{t('account.deletion.rechecked')}</span>}
          </div>
        ) : unread ? <FailRow onRetry={reread} /> : (
          <>
            <Field label={t('account.deletion.password')} htmlFor="account-delete-password">
              <input ref={pass} id="account-delete-password" className="input" type="password" autoComplete="current-password" data-autofocus value={password} disabled={busy || !ready} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <label className="account-delete-check"><input id="account-delete-confirm" type="checkbox" checked={confirmed} disabled={busy || !ready} onChange={(e) => setConfirmed(e.target.checked)} /> {t('account.deletion.confirm')}</label>
          </>
        )}
        {problem && !unread && <div className="error-text" role="alert"><Icon.Info size={14} /> {sentenceLines(problem)}</div>}
      </form>
    </Modal>
  );
}

export default function DeleteAccount({ onOpenTab, onOpenSpace }) {
  const { t } = useT();
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const result = useDeletionCheck(pending, () => window.room.checkAccountDeletion(), (r) => { setPending(false); if (r) setNotice(t('account.deletion.notReceived')); });
  useEffect(() => {
    let alive = true;
    window.room.serverInfo().then((h) => { if (alive) setEnabled(h?.accountDeletion === true); }).catch(() => {});
    window.room.accountDeletionPending().then((p) => { if (alive) setPending(p === true); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!enabled && !pending) return null;
  return (
    <>
      <h3>{t('account.deletion.danger')}</h3>
      {/* 다른 설정 줄과 같게: 왼쪽 이름과 설명, 오른쪽 끝 빨간 글 단추. 이 Mac 에서 내 자료 지우기(앱 정보)와 같은 모양이에요(DM-86) */}
      <div className="set-rows set-danger-rows">
        <div className="set-row account-delete">
          <div className="set-title-wrap">
            <div className="set-title"><b>{t('account.deletion.card')}</b></div>
            <p className="set-row-desc">{t('account.deletion.cardDesc1')}</p>
            {pending && (result.error
              ? <div className="error-line"><FailRow local text={sentenceLines(result.error.code === 'deletion_cleanup' ? result.error.message : t('account.deletion.noAnswer'))} label={t('account.deletion.recheck')} onRetry={result.again} /></div> // local: 끊긴 동안에도 무엇을 모르는지 그대로 말해요(다시 묻는 일은 useDeletionCheck)
              : <div className="hint account-delete-wait" role="status"><i className="spin sm" aria-hidden="true" />{t('account.deletion.checking')}</div>)}
            {notice && <div className="hint" role="status">{notice}</div>}
          </div>
          {!pending && <button type="button" className="btn sm danger-text" onClick={() => { setNotice(''); setOpen(true); }}>{t('account.deletion.open')}</button>}
        </div>
      </div>
      {open && <DeleteDialog onClose={() => setOpen(false)} onPending={setPending} onOpenTab={onOpenTab} onOpenSpace={onOpenSpace} />}
    </>
  );
}
