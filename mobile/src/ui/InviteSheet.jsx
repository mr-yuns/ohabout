import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { tSlots } from '@app/lib/tSlots.jsx';
import { Busy, RetryButton, Sheet } from './parts.jsx';

const PROBLEMS = {
  ended: 'mobile.inviteSheet.ended',
  // Mac 과 같은 말이고 계정도 까닭에서 말해요
  account: 'nav.app.inviteOtherAccount',
  unknown: 'nav.app.inviteBadAccount', // 까닭을 알려 주지 않는 옛 서버: 링크가 끝났는지 다른 이메일의 것인지 모름
  retry: 'mobile.inviteSheet.retry',
  switch: 'mobile.inviteSheet.switch',
  logout: 'mobile.inviteSheet.logout',
}; // 값은 사전 키

export default function InviteSheet({ user, invite, onAccept, onSwitch, onClose }) {
  const { t } = useT();
  const { pending, quiet, naming, busy, problem, note, title } = invite;
  const over = problem === 'ended' || problem === 'refused'; // 다시 하거나 계정을 바꿔도 들어갈 수 없음
  const wrong = problem === 'account' || problem === 'unknown'; // 이 계정으로는 안 됨
  return (
    <Sheet open={pending && !quiet && !naming} title={t('mobile.inviteSheet.title')} onClose={() => { if (!busy) onClose(); }}>
      {title && !over && !wrong ? <p className="invite-room"># {title}</p> : null}
      {over || wrong ? null : <p className="sheet-note">{tSlots(t, 'mobile.inviteSheet.note', { account: <strong>{user.email || user.name}</strong> })}</p>}
      {problem ? <p className="inline-error invite-why" role="alert">{note || t(PROBLEMS[problem] || PROBLEMS.retry, { email: user.email || user.name })}</p> : null}
      <div className="sheet-actions stack">
      {over ? <button type="button" className="btn primary lg wide" onClick={onClose}>{t('common.close')}</button> : null}
      {/* 처음 참여는 ↻ 없이 글자만, 실패 뒤엔 같은 단추(포커스 그대로)가 '다시 시도'가 돼요 */}
      {over || wrong ? null
        : <RetryButton className="btn primary lg wide" disabled={busy} onClick={onAccept}>{t(problem === 'retry' ? 'common.retry' : 'mobile.inviteSheet.join')}</RetryButton>}
      {over ? null : problem === 'logout' ? (
        <Busy className="btn lg wide" disabled={busy} onClick={() => onSwitch({ logout: true })}>{t('mobile.inviteSheet.logoutSwitch')}</Busy>
      ) : (
        <Busy className="btn text lg wide" disabled={busy} onClick={() => onSwitch()}>{t('mobile.inviteSheet.switchAccount')}</Busy>
      )}
      </div>
    </Sheet>
  );
}
