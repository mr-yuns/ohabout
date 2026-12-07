import React, { useEffect, useId, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Field, LoadingText } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { roleText, STAGE_ROLE_MAX } from '../lib/stages.js';
import { makeInviteLink } from '../../core/inviteLinks.mjs';

const STATUS_LABEL = {
  active: '사용 가능',
  expired: '만료됨',
  revoked: '회수됨',
  accepted: '참여 완료',
};

const linkDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });

const unavailable = (error) => [403, 404, 405, 501].includes(error?.status)
  || ['forbidden', 'not_found', 'no_room', 'not_member', 'no_invite', 'archived', 'dm_room'].includes(error?.code);

function statusAt(invite, now) {
  return invite.status === 'active' && Date.parse(invite.expiresAt) <= now ? 'expired' : invite.status;
}

export function InviteLinkList({ invites, issued, onCopy, onRevoke, now = Date.now(), loading = false }) {
  return (
    <ul className="user-list" aria-label="발급한 초대 링크" aria-busy={loading}>
      {invites.map((invite) => {
        const { id, email, role, expiresAt, revokedAt, acceptedAt } = invite;
        const status = statusAt(invite, now);
        const showDate = status === 'accepted' ? acceptedAt : status === 'revoked' ? revokedAt : expiresAt;
        return (
          <li key={id}>
            <span className="member-text">
              <span className="member-name" title={email} style={{ display: 'block', overflowWrap: 'anywhere' }}>{email}</span>
              <span className="member-sub">
                {STATUS_LABEL[status]}{role && ` · ${role}`}{!showDate ? null : <> · <time dateTime={showDate}>{linkDate.format(new Date(showDate))}</time>{status === 'active' && ' 만료'}</>}
              </span>
            </span>
            {status === 'active' && issued.has(id) && (
              <BusyButton className="btn sm" aria-label={`${email} 링크 복사`} onClick={() => onCopy(id)}>링크 복사</BusyButton>
            )}
            {status === 'active' && (
              <button className="btn text sm" type="button" aria-label={`${email} 링크 회수`} onClick={() => onRevoke(invite)}>회수</button>
            )}
          </li>
        );
      })}
      {!loading && invites.length === 0 && <li className="user-empty">아직 발급한 링크가 없어요.</li>}
    </ul>
  );
}

export default function InviteLinkForm({ roomId, active }) {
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

  // 목록 새로 고침은 위로 당겨서(창 맨 위에서). 실패하면 목록 위에 한 줄로 알리고 보이던 목록은 그대로 둡니다.
  const pull = usePullRefresh(async () => {
    const { invites: latest } = await window.room.api('GET', path);
    if (!Array.isArray(latest)) { setLoadState('unavailable'); return; }
    setInvites(latest);
    setNow(Date.now());
    setLoadState('ready');
  }, { disabled: !active || loadState !== 'ready', failText: '초대 링크 목록을 새로 읽지 못했어요.' });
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
      setMessage('초대 링크를 만들었어요. 목록에서 링크를 복사해 전달하세요.');
    } catch (err) {
      if (err?.code === 'too_many_invite_links') setError('사용 가능한 링크가 많아요. 필요 없는 링크를 먼저 회수해 주세요.');
      else if (err?.code === 'not_space_admin') setError('워크스페이스에 새 사람을 초대하는 링크는 워크스페이스 관리자만 만들 수 있어요.');
      else if (unavailable(err)) setError('이 채널에서는 초대 링크를 만들 수 없어요. 참여 권한을 확인해 주세요.');
      else setError('초대 링크를 만들지 못했어요. 이메일을 확인한 뒤 다시 시도해 주세요.');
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
      setMessage('초대 링크를 복사했어요.');
    } catch {
      setError('초대 링크를 복사하지 못했어요. 다시 시도해 주세요.');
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
      setMessage(status === 'revoked' ? '초대 링크를 회수했어요.'
        : status === 'accepted' ? '이미 참여했어요. 구성원 목록에서 관리해 주세요.'
          : '목록에서 현재 링크 상태를 확인해 주세요.');
    } catch {
      setError('회수 결과를 확인하지 못했어요. 창 맨 위에서 위로 당겨 목록을 새로 고쳐 주세요.');
    } finally {
      setRevokeAsk(null);
    }
  }

  if (loadState === 'unavailable') return <p className="hint">이 채널에서는 초대 링크를 사용할 수 없어요. 사람 검색으로 초대하세요.</p>;
  if (loadState === 'failed') return <ErrorLine text="초대 링크를 불러오지 못했어요." onRetry={refresh} />;
  if (loadState === 'loading' && !invites.length) return <p className="hint" role="status"><LoadingText text="초대 링크를 불러오는 중" /></p>;

  return (
    <section className="field" aria-label="이메일 초대 링크">
      <form className="field" onSubmit={issue}>
        <div className="field-row wide-first">
          <Field label="받는 사람 이메일" htmlFor={emailId}>
            <input id={emailId} className="input" type="email" autoComplete="off" required maxLength={120} value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />
          </Field>
          <Field label="담당 역할" htmlFor={roleId} optional>
            <input id={roleId} className="input" type="text" maxLength={STAGE_ROLE_MAX} value={role} onChange={(event) => setRole(event.target.value)} disabled={busy} />
          </Field>
        </div>
        <p className="hint">지정한 이메일 계정만 참여할 수 있어요. 링크는 발급한 창에서 복사할 수 있어요.</p>
        <div>
          <BusyButton className="btn primary" type="submit" busy={busy} disabled={busy || loadState !== 'ready' || !email.trim()}>초대 링크 만들기</BusyButton>
        </div>
      </form>
      {message && <span className="row-note ok" role="status">{message}</span>}
      {error && <ErrorLine text={error} />}
      <Field label="링크 상태">
        <PullRefresh pull={pull} />
        <InviteLinkList invites={invites} issued={issued} onCopy={copy} onRevoke={setRevokeAsk} now={now} loading={loadState === 'loading'} />
      </Field>
      {revokeAsk && <Confirm title="이 초대 링크를 회수할까요?\n아직 참여하지 않은 사람은 들어올 수 없어요."
        confirmLabel="링크 회수" onClose={() => setRevokeAsk(null)} onConfirm={() => revoke(revokeAsk)} />}
    </section>
  );
}
