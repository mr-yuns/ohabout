import React, { useEffect, useId, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Field, LoadingText } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { roleLabel, roleText, STAGE_ROLE_MAX } from '../lib/stages.js';
import { makeInviteLink } from '../../core/inviteLinks.mjs';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import { intlLocale } from '../lib/format.js';

const linkDate = () => new Intl.DateTimeFormat(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' });

const unavailable = (error) => [403, 404, 405, 501].includes(error?.status)
  || ['forbidden', 'not_found', 'no_room', 'not_member', 'no_invite', 'archived', 'dm_room'].includes(error?.code);

const INVITE_STATUSES = ['active', 'expired', 'revoked', 'accepted'];
function statusAt(invite, now) {
  return invite.status === 'active' && Date.parse(invite.expiresAt) <= now ? 'expired' : invite.status;
}

export function InviteLinkList({ invites, issued, onCopy, onRevoke, now = Date.now(), loading = false }) {
  const { t } = useT();
  const fmt = linkDate();
  return (
    <ul className="user-list" aria-label={t('chat.invite.issued')} aria-busy={loading}>
      {invites.map((invite) => {
        const { id, email, role, expiresAt, revokedAt, acceptedAt } = invite;
        const status = statusAt(invite, now);
        const showDate = status === 'accepted' ? acceptedAt : status === 'revoked' ? revokedAt : expiresAt;
        return (
          <li key={id}>
            <span className="member-text">
              <span className="member-name" title={email} style={{ display: 'block', overflowWrap: 'anywhere' }}>{email}</span>
              <span className="member-sub">
                {t(INVITE_STATUSES.includes(status) ? `chat.invite.status.${status}` : 'chat.invite.status.unknown')}{role && ` · ${roleLabel(role, t)}`}{!showDate ? null : <> · {status === 'active' ? tSlots(t, 'chat.invite.expiresOn', { date: <time dateTime={showDate}>{fmt.format(new Date(showDate))}</time> }) : <time dateTime={showDate}>{fmt.format(new Date(showDate))}</time>}</>}
              </span>
            </span>
            {status === 'active' && issued.has(id) && (
              <BusyButton className="btn sm" aria-label={t('chat.invite.copyAria', { email })} onClick={() => onCopy(id)}>{t('chat.invite.copy')}</BusyButton>
            )}
            {status === 'active' && (
              <button className="btn text sm" type="button" aria-label={t('chat.invite.revokeAria', { email })} onClick={() => onRevoke(invite)}>{t('chat.invite.revoke')}</button>
            )}
          </li>
        );
      })}
      {!loading && invites.length === 0 && <li className="user-empty">{t('chat.invite.none')}</li>}
    </ul>
  );
}

export default function InviteLinkForm({ roomId, active }) {
  const { t } = useT();
  const path = `/api/rooms/${roomId}/invite-links`;
  const emailId = useId();
  const roleId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [invites, setInvites] = useState([]);
  // 서버는 발급할 때만 링크를 줍니다. 이 창의 메모리에만 두고, 닫은 뒤에는 다시 복사할 수 없습니다.
  const [issued, setIssued] = useState(() => new Map());
  const [loadState, setLoadState] = useState('loading');
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [revokeAsk, setRevokeAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // 목록 새로 고침은 위로 당겨서(창 맨 위에서). 실패하면 앱 맨 위 안내 띠가 알리고 보이던 목록은 그대로 둡니다.
  const pull = usePullRefresh(async () => {
    const { invites: latest } = await window.room.api('GET', path);
    if (!Array.isArray(latest)) { setLoadState('unavailable'); return; }
    setInvites(latest);
    setNow(Date.now());
    setLoadState('ready');
  }, { disabled: !active || loadState !== 'ready' });
  const { markFresh } = pull;

  function refresh() {
    setLoadState('loading');
    setRevision((n) => n + 1);
  }

  useEffect(() => {
    if (!active) return undefined;
    let ignore = false;
    setLoadState('loading');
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
      if (!ignore) setLoadState(unavailable(err) ? 'unavailable' : 'failed');
    });
    return () => { ignore = true; };
  }, [active, path, revision]);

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
    if (loadState !== 'ready' || !address || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { invite, token } = await window.room.api('POST', path, { email: address, role: roleText(role) });
      const url = makeInviteLink(token);
      setInvites((current) => [invite, ...current.filter((item) => item.id !== invite.id)]);
      setIssued((current) => new Map(current).set(invite.id, url));
      setNow(Date.now());
      setEmail('');
      setRole('');
      setMessage(t('chat.invite.made'));
    } catch (err) {
      if (err?.code === 'too_many_invite_links') setError(t('chat.invite.tooMany'));
      else if (err?.code === 'not_space_admin') setError(t('chat.invite.adminOnly'));
      else if (unavailable(err)) setError(t('chat.invite.cantMake'));
      else setError(t('chat.invite.makeFail'));
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  async function copy(id) {
    const url = issued.get(id);
    const invite = invites.find((item) => item.id === id);
    if (!url || !invite || statusAt(invite, Date.now()) !== 'active') return;
    setError('');
    setMessage('');
    try {
      await window.room.copyText(url);
      setMessage(t('chat.invite.copied'));
    } catch {
      setError(t('chat.invite.copyFail'));
    }
  }

  async function revoke(invite) {
    setMessage('');
    setError('');
    try {
      const { invite: final } = await window.room.api('DELETE', `${path}/${invite.id}`);
      setIssued((current) => {
        const next = new Map(current);
        next.delete(invite.id);
        return next;
      });
      // 다른 기기가 먼저 참여하거나 만료됐으면 회수 요청이 성공해도 서버 상태는 그대로일 수 있습니다.
      let status = final?.status;
      if (final?.id === invite.id) setInvites(current => current.map(item => item.id === final.id ? final : item));
      else {
        const { invites: latest } = await window.room.api('GET', path);
        setInvites(latest);
        status = latest.find(item => item.id === invite.id)?.status;
      }
      setNow(Date.now());
      setMessage(status === 'revoked' ? t('chat.invite.revoked')
        : status === 'accepted' ? t('chat.invite.alreadyJoined')
          : t('chat.invite.checkStatus'));
    } catch {
      setError(t('chat.invite.revokeUnknown'));
    } finally {
      setRevokeAsk(null);
    }
  }

  // 못 불러왔으면 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(active && loadState === 'failed' ? t('chat.invite.loadFail') : '', () => refresh());
  if (loadState === 'unavailable') return <p className="hint">{t('chat.invite.unavailable')}</p>;
  if (loadState === 'failed') return <p className="hint">{t('misc.notice.notLoaded')}</p>;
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
        <div>
          <BusyButton className="btn primary" type="submit" busy={busy} disabled={busy || loadState !== 'ready' || !email.trim()}>{t('chat.invite.make')}</BusyButton>
        </div>
      </form>
      {message && <span className="row-note ok" role="status">{message}</span>}
      {error && <ErrorLine text={error} />}
      <Field label={t('chat.invite.state')}>
        <PullRefresh pull={pull} />
        <InviteLinkList invites={invites} issued={issued} onCopy={copy} onRevoke={setRevokeAsk} now={now} loading={loadState === 'loading'} />
      </Field>
      {revokeAsk && <Confirm title={t('chat.invite.revokeAsk')}
        confirmLabel={t('chat.invite.revokeLink')} onClose={() => setRevokeAsk(null)} onConfirm={() => revoke(revokeAsk)} />}
    </section>
  );
}
