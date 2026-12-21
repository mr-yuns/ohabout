import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { tSlots } from '@app/lib/tSlots.jsx';
import { Busy, RetryButton, Sheet } from './parts.jsx';

const PROBLEMS = {
  invalid_invite: 'mobile.inviteSheet.invalid',
  retry: 'mobile.inviteSheet.retry',
  switch: 'mobile.inviteSheet.switch',
  logout: 'mobile.inviteSheet.logout',
}; // 값은 사전 키

export default function InviteSheet({ user, invite, onAccept, onSwitch, onClose }) {
  const { t } = useT();
  const { pending, busy, problem } = invite;
  return (
    <Sheet open={pending} title={t('mobile.inviteSheet.title')} onClose={() => { if (!busy) onClose(); }}>
      <p className="sheet-note">{tSlots(t, 'mobile.inviteSheet.note', { account: <strong>{user.email || user.name}</strong> })}</p>
      {problem ? <p className="inline-error" role="alert">{t(PROBLEMS[problem])}</p> : null}
      <div className="sheet-actions stack">
      {/* 처음 참여는 ↻ 없이 글자만, 실패 뒤엔 같은 단추(포커스 그대로)가 '↻ 다시 시도'가 돼요 */}
      {problem === 'invalid_invite' ? null
        : <RetryButton className="btn primary lg wide" first={problem !== 'retry'} disabled={busy} onClick={onAccept}>{t(problem === 'retry' ? 'common.retry' : 'mobile.inviteSheet.join')}</RetryButton>}
      {problem === 'logout' ? (
        <Busy className="btn lg wide" disabled={busy} onClick={() => onSwitch({ logout: true })}>{t('mobile.inviteSheet.logoutSwitch')}</Busy>
      ) : (
        <Busy className="btn text lg wide" disabled={busy} onClick={() => onSwitch()}>{t('mobile.inviteSheet.switchAccount')}</Busy>
      )}
      </div>
    </Sheet>
  );
}
