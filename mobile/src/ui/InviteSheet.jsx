import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { tSlots } from '@app/lib/tSlots.jsx';
import { Busy, Sheet } from './parts.jsx';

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
      {problem !== 'invalid_invite' ? (
        <Busy className="sheet-item strong" disabled={busy} onClick={onAccept}>{problem === 'retry' ? t('common.retry') : t('mobile.inviteSheet.join')}</Busy>
      ) : null}
      {problem === 'logout' ? (
        <Busy className="sheet-item strong" disabled={busy} onClick={() => onSwitch({ logout: true })}>{t('mobile.inviteSheet.logoutSwitch')}</Busy>
      ) : (
        <Busy className="sheet-item" disabled={busy} onClick={() => onSwitch()}>{t('mobile.inviteSheet.switchAccount')}</Busy>
      )}
    </Sheet>
  );
}
