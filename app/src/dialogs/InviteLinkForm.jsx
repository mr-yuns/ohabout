import React, { useEffect, useId, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Field, Icon, IconButton, LoadFail, LoadingText, Menu, MenuItem } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { roleLabel, STAGE_ROLE_MAX } from '../lib/stages.js';
import { canCopyInvite, inviteLine, inviteRows, inviteStatusAt as statusAt, inviteTo, inviteUrl, invitesOff as unavailable, makeFailText, makeInvite, revokeInvites } from '../lib/inviteLinks.js';
import { useT } from '../lib/i18n.jsx';
import { dateText } from '../lib/format.js';
import { copyText } from '../lib/copy.js';
import { useReread } from '../lib/useReread.js';

const INVITE_STATUSES = ['active', 'expired', 'revoked', 'accepted'];

// canCopy(줄): [복사]와 [공유…]를 둘지. onShare(줄, ⋯ 단추): macOS 공유 메뉴
export function InviteLinkList({ invites, onCopy, onShare, onRevoke, canCopy = () => true, now = Date.now(), loading = false }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null); // { anchor, invite }
  return (
    <ul className="user-list" aria-label={t('chat.invite.issued')} aria-busy={loading}>
      {inviteRows(invites, now).map((invite) => {
        const { id, role, expiresAt, revokedAt, acceptedAt } = invite;
        const email = inviteTo(t, invite);
        const status = statusAt(invite, now);
        const showDate = status === 'accepted' ? acceptedAt : status === 'revoked' ? revokedAt : expiresAt;
        const words = [status === 'active' ? '' : t(INVITE_STATUSES.includes(status) ? `chat.invite.status.${status}` : 'chat.invite.status.unknown'), role ? roleLabel(role, t) : ''].filter(Boolean).join(' · ');
        return (
          <li key={id}>
            <span className="member-text">
              <span className="member-name" title={email} style={{ display: 'block', overflowWrap: 'anywhere' }}>{email}</span>
              <span className="member-sub">
                {/* 쓸 수 있는 링크는 "QA · 12월 29일까지"처럼 짧게, 나머지는 상태부터(DM-134). 정확한 시각은 말풍선 */}
                {words}{showDate ? <>{words ? ' · ' : ''}<time dateTime={showDate} title={dateText(showDate, { time: true })}>{status === 'active' ? t('chat.invite.until', { date: dateText(showDate) }) : dateText(showDate)}</time></> : null}
              </span>
            </span>
            {status === 'active' && canCopy(invite) && (
              <BusyButton className="btn sm" aria-label={t('chat.invite.copyAria', { email })} onClick={() => onCopy(invite)}>{t('chat.invite.copy')}</BusyButton>
            )}
            {status === 'active' && (
              <IconButton label={t('chat.invite.menuAria', { email })} title={t('nav.row.more')} aria-haspopup="menu" aria-expanded={menu?.invite.id === id} onClick={(e) => setMenu({ anchor: e.currentTarget, invite })}><Icon.More size={16} /></IconButton>
            )}
          </li>
        );
      })}
      {menu && <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)}>
        {onShare && canCopy(menu.invite) && <MenuItem aria-label={t('chat.invite.shareAria', { email: inviteTo(t, menu.invite) })} icon={<Icon.Share size={16} />} onClick={() => { const { invite, anchor } = menu; setMenu(null); onShare(invite, anchor); }}>{t('chat.invite.share')}</MenuItem>}
        <MenuItem danger aria-label={t('chat.invite.revokeAria', { email: inviteTo(t, menu.invite) })} icon={<Icon.Link size={16} />} onClick={() => { const { invite } = menu; setMenu(null); onRevoke(invite); }}>{t('chat.invite.revokeLink')}</MenuItem>
      </Menu>}
    </ul>
  );
}

// owner: 서버와 계정(inviteOwner). 만든 주소를 누구의 것으로 기억할지. from·title: 공유할 말에 넣는 내 이름과 채널 이름
export default function InviteLinkForm({ roomId, active, owner = '', from = '', title = '' }) {
  const { t } = useT();
  const path = `/api/rooms/${roomId}/invite-links`;
  const emailId = useId();
  const roleId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [invites, setInvites] = useState([]);
  const [loadState, setLoadState] = useState('loading');
  const failedWith = useRef(null); // 'failed' 의 까닭
  const again = useReread();
  const [now, setNow] = useState(Date.now);
  const [revokeAsk, setRevokeAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // 목록 새로 고침은 위로 당겨서(창 맨 위에서). 실패하면 짧은 알림 줄이 알리고 보이던 목록은 그대로 둡니다.
  const pull = usePullRefresh(async () => {
    const { invites: latest } = await window.room.api('GET', path);
    if (!Array.isArray(latest)) { setLoadState('unavailable'); return; }
    setInvites(latest);
    setNow(Date.now());
    setLoadState('ready');
  }, { disabled: !active || loadState !== 'ready' });
  const { markFresh } = pull;

  useEffect(() => {
    if (!active) return undefined;
    let ignore = false;
    if (!again.again.current) setLoadState('loading');
    window.room.api('GET', path).then(({ invites }) => {
      if (ignore) return;
      if (!Array.isArray(invites)) {
        setLoadState('unavailable');
        return;
      }
      setInvites(invites);
      setNow(Date.now());
      setLoadState('ready');
      markFresh(); // 방금 읽었으니 창 포커스가 돌아와도 곧바로 또 읽지 않게
    }).catch((err) => {
      if (!ignore) { failedWith.current = err; setLoadState(unavailable(err) ? 'unavailable' : 'failed'); }
    }).finally(() => { if (!ignore) again.done(); });
    return () => { ignore = true; };
  }, [active, path, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return undefined;
    const next = Math.min(...invites.filter((invite) => statusAt(invite, now) === 'active').map((invite) => Date.parse(invite.expiresAt)));
    if (!Number.isFinite(next)) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, next - Date.now()));
    return () => clearTimeout(timer);
  }, [active, invites, now]);

  async function issue(event) {
    event.preventDefault();
    const address = email.trim();
    if (loadState !== 'ready' || !address) return;
    await once(async () => {
      setBusy(true);
      const made = await makeInvite(window.room.api, path, { email: address, role }, owner);
      setInvites((current) => [made.invite, ...current.filter((item) => item.id !== made.invite.id)]);
      setNow(Date.now());
      setEmail('');
      setRole('');
      await putOnClipboard(made.url); // 만들면 바로 복사돼요(붙여 넣어 보내기만 하면 됨)
    });
  }

  // 만들기·복사는 한 번에 하나: 처리하는 동안 또 누르면 링크가 하나 더 생겨요
  async function once(work) {
    if (submitting.current) return;
    submitting.current = true;
    setError('');
    setMessage('');
    try { await work(); } catch (err) { setError(makeFailText(t, err)); } finally { setBusy(false); submitting.current = false; }
  }

  const putOnClipboard = async (url) => {
    if (await copyText(url)) setMessage(t('chat.invite.copied')); else setError(t('chat.invite.copyFail'));
  };

  const urlOf = async (row) => {
    const { url, invite } = await inviteUrl(window.room.api, path, row, owner);
    if (invite) { setInvites((current) => [invite, ...current]); setNow(Date.now()); }
    return url;
  };
  const copy = (row) => once(async () => putOnClipboard(await urlOf(row)));
  // 공유 메뉴를 열지 못하면 복사해요
  const share = (row, anchor) => once(async () => {
    const { left: x, bottom: y } = anchor.getBoundingClientRect();
    const url = await urlOf(row);
    const opened = await window.room.shareInvite({ url, line: inviteLine(t, { name: from, title }), x, y }).catch(() => false);
    if (!opened) await putOnClipboard(url);
  });

  async function revoke(row) {
    setMessage('');
    setError('');
    try {
      const out = await revokeInvites(window.room.api, path, row, { owner });
      setInvites(out.update);
      setNow(Date.now());
      if (out.joined) setMessage(t('chat.invite.alreadyJoined'));
    } catch {
      setError(t('chat.invite.revokeFail'));
    } finally {
      setRevokeAsk(null);
    }
  }

  if (loadState === 'unavailable') return <p className="hint">{t('chat.invite.unavailable')}</p>;
  if (loadState === 'failed') return <LoadFail error={failedWith.current} onRetry={again.reread} />;
  if (loadState === 'loading' && !invites.length) return <p className="hint" role="status"><LoadingText text={t('chat.invite.loading')} /></p>;

  return (
    <section className="field" aria-label={t('chat.invite.section')}>
      <form className="field" onSubmit={issue}>
        <div className="field-row wide-first">
          <Field label={t('chat.invite.email')} htmlFor={emailId}>
            <input id={emailId} className="input" type="email" autoComplete="off" required maxLength={120} value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />
          </Field>
          <Field label={t('chat.invite.role')} htmlFor={roleId} optional>
            <input id={roleId} className="input" type="text" maxLength={STAGE_ROLE_MAX} value={role} onChange={(event) => setRole(event.target.value)} disabled={busy} />
          </Field>
        </div>
        <p className="hint">{t('chat.invite.hint')}</p>
        <div className="invite-make">
          <BusyButton className="btn primary" type="submit" busy={busy} disabled={busy || loadState !== 'ready' || !email.trim()} why={email.trim() ? '' : t('common.need.email')}>{t('chat.invite.make')}</BusyButton>
        </div>
      </form>
      {message && <span className="row-note ok" role="status">{message}</span>}
      {error && <ErrorLine text={error} />}
      {/* 만든 링크가 없으면 제목도 두지 않아요(DM-134) */}
      <PullRefresh pull={pull} />
      {invites.length > 0 && <Field label={t('chat.invite.state')}>
        <InviteLinkList invites={invites} onCopy={copy} onShare={share} onRevoke={setRevokeAsk} canCopy={(row) => canCopyInvite(path, row, owner)} now={now} loading={loadState === 'loading'} />
      </Field>}
      {revokeAsk && <Confirm title={t('chat.invite.revokeAsk')}
        confirmLabel={t('chat.invite.revokeLink')} danger onClose={() => setRevokeAsk(null)} onConfirm={() => revoke(revokeAsk)} />}
    </section>
  );
}
