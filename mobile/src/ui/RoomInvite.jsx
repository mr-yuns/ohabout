// 초대하기 시트(Mac 의 "사람 초대" 창과 같은 순서·같은 말): 사람 검색으로 고른 사람을 바로 초대하거나, 이메일을 정해 초대 링크를 만들어요.
// 링크는 만들 때만 서버가 줘서 이 시트에만 두고 복사해요(닫으면 다시 복사할 수 없음). 만든 링크 목록과 [회수]는 서버 기록으로 봐요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { makeInviteLink } from '@core/inviteLinks.mjs';
import { roleText, STAGE_ROLE_MAX } from '@app/lib/stages.js';
import { copyText } from '@app/lib/copy.js';
import { Busy, Icon, LoadingLine, Sheet, SheetAction, errorText, haptic } from './parts.jsx';
import { PickList, usePeople } from './PeoplePick.jsx';

const STATUS_LABEL = { active: '사용 가능', expired: '만료됨', revoked: '회수됨', accepted: '참여 완료' };
const when = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const unavailable = (e) => [403, 404, 405, 501].includes(e?.status) || ['forbidden', 'not_found', 'no_room', 'not_member', 'no_invite', 'archived', 'dm_room'].includes(e?.code);
const statusAt = (invite, now) => (invite.status === 'active' && Date.parse(invite.expiresAt) <= now ? 'expired' : invite.status);

/** 초대 링크 만들기·목록(이메일 하나에 링크 하나, 그 이메일 계정만 참여) */
function LinkPane({ room, roomId, toast, onBack }) {
  const path = `/api/rooms/${roomId}/invite-links`;
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [invites, setInvites] = useState(null);
  const [problem, setProblem] = useState('');
  const [noLinks, setNoLinks] = useState(false); // 이 채널에서는 링크를 쓸 수 없음(서버 답)
  const [confirm, setConfirm] = useState(null); // 회수 확인을 기다리는 링크
  const [issued, setIssued] = useState(() => new Map()); // 이 시트에서 만든 링크(번호 → 주소)
  const submitting = useRef(false);
  const load = () => room.api('GET', path).then(({ invites: list }) => {
    if (!Array.isArray(list)) { setNoLinks(true); setProblem('이 채널에서는 초대 링크를 사용할 수 없어요. 사람 검색으로 초대하세요.'); setInvites([]); return; }
    setNoLinks(false); setProblem(''); setInvites(list);
  }).catch((e) => {
    const none = unavailable(e);
    setNoLinks(none);
    setProblem(none ? '이 채널에서는 초대 링크를 사용할 수 없어요. 사람 검색으로 초대하세요.' : '초대 링크를 불러오지 못했어요. 연결을 확인하고 다시 열어 주세요.');
    setInvites((x) => x || []);
  });
  useEffect(() => { load(); }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = Date.now();
  const issue = async () => {
    const address = email.trim();
    if (!address || submitting.current) return;
    submitting.current = true;
    try {
      const { invite, token } = await room.api('POST', path, { email: address, role: roleText(role) });
      const url = makeInviteLink(token);
      setInvites((cur) => [invite, ...(cur || []).filter((i) => i.id !== invite.id)]);
      setIssued((cur) => new Map(cur).set(invite.id, url));
      setEmail(''); setRole('');
      haptic('ok');
      toast('초대 링크를 만들었어요. 링크를 복사해 전달해 주세요.');
    } catch (e) {
      if (e?.code === 'too_many_invite_links') toast('사용 가능한 링크가 많아요. 필요 없는 링크를 먼저 회수해 주세요.', 'bad');
      else if (e?.code === 'not_space_admin') toast('워크스페이스에 새 사람을 초대하는 링크는 워크스페이스 관리자만 만들 수 있어요.', 'bad');
      else if (unavailable(e)) toast('이 채널에서는 초대 링크를 만들 수 없어요. 참여 권한을 확인해 주세요.', 'bad');
      else toast('초대 링크를 만들지 못했어요. 이메일을 확인한 뒤 다시 시도해 주세요.', 'bad');
    } finally { submitting.current = false; }
  };
  const copy = async (id) => {
    const ok = await copyText(issued.get(id) || '');
    toast(ok ? '초대 링크를 복사했어요.' : '초대 링크를 복사하지 못했어요. 다시 시도해 주세요.', ok ? '' : 'bad');
  };
  const revoke = async (invite) => {
    try {
      const { invite: final } = await room.api('DELETE', `${path}/${invite.id}`);
      setIssued((cur) => { const next = new Map(cur); next.delete(invite.id); return next; });
      if (final?.id === invite.id) setInvites((cur) => cur.map((i) => (i.id === final.id ? final : i)));
      else await load();
      toast(final?.status === 'accepted' ? '이미 참여했어요. 구성원 목록에서 관리해 주세요.' : '초대 링크를 회수했어요.');
    } catch (e) {
      if (e?.status === 404 || e?.code === 'no_invite') { toast('이미 없어진 링크예요. 목록을 새로 읽었어요.', 'bad'); load(); }
      else if (e?.status === 403) toast('이 링크를 회수할 권한이 없어요.', 'bad');
      else toast('서버에 닿지 못해 회수 결과를 확인하지 못했어요. 연결을 확인한 뒤 다시 열어 확인해 주세요.', 'bad');
    }
  };
  return (
    <div className="invite-pane">
      <button type="button" className="link-btn invite-back" onClick={onBack}><Icon.Left size={14} />사람 검색으로</button>
      <label className="invite-field"><span>받는 사람 이메일</span><input type="email" autoComplete="off" placeholder="name@company.com" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="invite-field"><span>담당 역할(선택)</span><input type="text" maxLength={STAGE_ROLE_MAX} value={role} onChange={(e) => setRole(e.target.value)} /></label>
      <p className="sheet-note">지정한 이메일 계정만 참여할 수 있어요. 링크는 만든 뒤 이 시트에서만 복사할 수 있어요. 사람 검색으로 넘어가면 만든 링크는 다시 복사할 수 없어요.</p>
      <Busy className="btn primary wide" disabled={!email.trim() || noLinks} onClick={issue}>초대 링크 만들기</Busy>
      {problem ? <p className="room-details-error" role="alert">{problem}</p> : null}
      <h3 className="invite-h">링크 상태</h3>
      {invites === null ? <p className="sheet-note" role="status"><LoadingLine active text="초대 링크를 불러오는 중" /></p> : null}
      {invites?.length === 0 && !problem ? <p className="sheet-note">아직 발급한 링크가 없어요.</p> : null}
      <ul className="rows invite-links">
        {(invites || []).map((invite) => {
          const status = statusAt(invite, now);
          const at = status === 'accepted' ? invite.acceptedAt : status === 'revoked' ? invite.revokedAt : invite.expiresAt;
          return (
            <li key={invite.id} className="invite-link">
              <span className="invite-link-text">
                <span className="invite-link-mail">{invite.email}</span>
                <small>{STATUS_LABEL[status]}{invite.role ? ` · ${invite.role}` : ''}{at ? ` · ${when.format(new Date(at))}${status === 'active' ? ' 만료' : ''}` : ''}</small>
              </span>
              {status === 'active' && issued.has(invite.id) ? <Busy className="btn small" onClick={() => copy(invite.id)}>링크 복사</Busy> : null}
              {status === 'active' ? <button type="button" className="btn small" onClick={() => { haptic('tap'); setConfirm(invite); }}>회수</button> : null}
            </li>
          );
        })}
      </ul>
      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title="이 초대 링크를 회수할까요?">
        <p className="sheet-note">아직 참여하지 않은 사람은 들어올 수 없어요.</p>
        <SheetAction icon="Trash" danger onClick={() => { const invite = confirm; setConfirm(null); revoke(invite); }}>링크 회수</SheetAction>
      </Sheet>
    </div>
  );
}

/** 채널 정보 시트의 [초대]로 여는 시트. members: 이미 참여 중인 사람(목록에서 뺌) */
export default function RoomInvite({ room, roomId, info, members = [], user, open, onClose, toast, onDone }) {
  const [mode, setMode] = useState('people');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const people = usePeople(room, info?.spaceId ?? null, query);
  useEffect(() => { if (open) { setMode('people'); setQuery(''); setPicked([]); } }, [open]);
  const inRoom = useMemo(() => new Set(members.map((m) => m.userId)), [members]);
  const shown = useMemo(() => ({ ...people, users: people.users ? people.users.filter((u) => !inRoom.has(u.id)) : people.users }), [people, inRoom]);
  const toggle = (u) => setPicked((cur) => (cur.some((p) => p.id === u.id) ? cur.filter((p) => p.id !== u.id) : [...cur, u]));
  const invite = async () => {
    const done = [];
    try {
      for (const u of picked) {
        await room.api('POST', `/api/rooms/${roomId}/members`, { userId: u.id, role: '' });
        done.push(u.id);
      }
      haptic('ok');
      toast(`${picked.length}명을 초대했어요.`);
      onDone?.();
      onClose();
    } catch (e) {
      setPicked((cur) => cur.filter((p) => !done.includes(p.id)));
      if (done.length) onDone?.();
      toast(errorText(e), 'bad');
    }
  };
  const head = (
    <div className="invite-head">
      <h2 tabIndex={-1} className="sheet-title">초대하기</h2>
      {info?.title ? <p className="invite-sub">{info.title}</p> : null}
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} head={head} title="초대하기">
      {mode === 'people' ? (
        <>
          <PickList people={shown} query={query} onQuery={setQuery} favorites={[]} user={user} mode="multi" picked={picked} onPick={toggle} onProfile={toggle} subOf={(u) => [u.title, u.email].filter(Boolean).join(' · ')} boxed />
          <button type="button" className="nav-row invite-link-row" onClick={() => { haptic('tap'); setMode('link'); }}>
            <span className="nav-icon tone-accent" aria-hidden="true"><Icon.Link size={18} /></span>
            <span className="nav-text"><span className="nav-title">초대 링크 만들기</span><span className="nav-sub">이메일을 정해 링크로 초대해요</span></span>
            <Icon.Right size={16} />
          </button>
          <div className="invite-foot">
            <span>{picked.length ? `${picked.length}명 선택` : '선택한 사람이 없어요'}</span>
            <Busy className="btn primary" disabled={!picked.length} onClick={invite}>초대</Busy>
          </div>
        </>
      ) : <LinkPane room={room} roomId={roomId} toast={toast} onBack={() => setMode('people')} />}
    </Sheet>
  );
}
