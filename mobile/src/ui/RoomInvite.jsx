// 초대하기 시트(Mac 의 "사람 초대" 창과 같은 말): 맨 위 두 칸 [사람 | 초대 링크](B6). 사람 검색으로 고른 사람을 바로 초대하거나, 이메일을 정해 초대 링크를 만들어요.
// 링크는 만들 때만 서버가 줘서 이 시트에만 두고 복사해요(닫으면 다시 복사할 수 없음). 만든 링크 목록과 [회수]는 서버 기록으로 봐요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { makeInviteLink } from '@core/inviteLinks.mjs';
import { roleLabel, roleText, STAGE_ROLE_MAX } from '@app/lib/stages.js';
import { copyText } from '@app/lib/copy.js';
import { dateText } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, IconButton, LoadingLine, Sheet, SheetAction, SlideGroup, errorText, haptic } from './parts.jsx';
import { PickList, usePeople } from './PeoplePick.jsx';

const STATUS_KEY = { active: 'chat.invite.status.active', expired: 'chat.invite.status.expired', revoked: 'chat.invite.status.revoked', accepted: 'chat.invite.status.accepted' };
const unavailable = (e) => [403, 404, 405, 501].includes(e?.status) || ['forbidden', 'not_found', 'no_room', 'not_member', 'no_invite', 'archived', 'dm_room'].includes(e?.code);
const statusAt = (invite, now) => (invite.status === 'active' && Date.parse(invite.expiresAt) <= now ? 'expired' : invite.status);

/** 초대 링크 만들기·목록(이메일 하나에 링크 하나, 그 이메일 계정만 참여) */
function LinkPane({ room, roomId, toast }) {
  const { t } = useT();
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
    if (!Array.isArray(list)) { setNoLinks(true); setProblem(t('chat.invite.unavailable')); setInvites([]); return; }
    setNoLinks(false); setProblem(''); setInvites(list);
  }).catch((e) => {
    const none = unavailable(e);
    setNoLinks(none);
    setProblem(none ? t('chat.invite.unavailable') : t('mobile.invite.loadFailed'));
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
      toast(t('mobile.invite.made'));
    } catch (e) {
      if (e?.code === 'too_many_invite_links') toast(t('chat.invite.tooMany'), 'bad');
      else if (e?.code === 'not_space_admin') toast(t('chat.invite.adminOnly'), 'bad');
      else if (unavailable(e)) toast(t('chat.invite.cantMake'), 'bad');
      else toast(t('chat.invite.makeFail'), 'bad');
    } finally { submitting.current = false; }
  };
  const copy = async (id) => {
    const ok = await copyText(issued.get(id) || '');
    toast(ok ? t('chat.invite.copied') : t('chat.invite.copyFail'), ok ? '' : 'bad');
  };
  const revoke = async (invite) => {
    try {
      const { invite: final } = await room.api('DELETE', `${path}/${invite.id}`);
      setIssued((cur) => { const next = new Map(cur); next.delete(invite.id); return next; });
      if (final?.id === invite.id) setInvites((cur) => cur.map((i) => (i.id === final.id ? final : i)));
      else await load();
      toast(final?.status === 'accepted' ? t('chat.invite.alreadyJoined') : t('chat.invite.revoked'));
    } catch (e) {
      if (e?.status === 404 || e?.code === 'no_invite') { toast(t('mobile.invite.gone'), 'bad'); load(); }
      else if (e?.status === 403) toast(t('mobile.invite.noRevokeRight'), 'bad');
      else toast(t('mobile.invite.revokeUnknown'), 'bad');
    }
  };
  return (
    <div className="invite-pane">
      <label className="invite-field"><span>{t('chat.invite.email')}</span><input type="email" autoComplete="off" placeholder="name@company.com" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="invite-field"><span>{t('mobile.invite.roleOpt')}</span><input type="text" maxLength={STAGE_ROLE_MAX} value={role} onChange={(e) => setRole(e.target.value)} /></label>
      <p className="sheet-note">{t('mobile.invite.note')}</p>
      <Busy className="btn primary lg wide" disabled={!email.trim() || noLinks} onClick={issue}>{t('chat.invite.make')}</Busy>
      {problem ? <p className="room-details-error" role="alert">{problem}</p> : null}
      <h3 className="invite-h">{t('chat.invite.state')}</h3>
      {invites === null ? <p className="sheet-note" role="status"><LoadingLine active text={t('chat.invite.loading')} /></p> : null}
      {invites?.length === 0 && !problem ? <p className="sheet-note">{t('chat.invite.none')}</p> : null}
      <ul className="rows invite-links">
        {(invites || []).map((invite) => {
          const status = statusAt(invite, now);
          const at = status === 'accepted' ? invite.acceptedAt : status === 'revoked' ? invite.revokedAt : invite.expiresAt;
          return (
            <li key={invite.id} className="invite-link">
              <span className="invite-link-text">
                <span className="invite-link-mail">{invite.email}</span>
                <small>{[t(STATUS_KEY[status]), roleLabel(invite.role, t), at ? (status === 'active' ? t('chat.invite.expiresOn', { date: dateText(at, { time: true }) }) : dateText(at, { time: true })) : ''].filter(Boolean).join(' · ')}</small>
              </span>
              {/* 복사·회수는 아이콘 단추(B6, 이름은 화면 읽기에) */}
              {status === 'active' && issued.has(invite.id) ? <IconButton icon="Copy" label={t('chat.invite.copy')} onClick={() => copy(invite.id)} size={20} /> : null}
              {status === 'active' ? <IconButton icon="Trash" label={t('chat.invite.revoke')} onClick={() => setConfirm(invite)} size={20} /> : null}
            </li>
          );
        })}
      </ul>
      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title={t('mobile.invite.revokeAsk')}>
        <p className="sheet-note">{t('mobile.invite.revokeNote')}</p>
        <SheetAction icon="Trash" danger onClick={() => { const invite = confirm; setConfirm(null); revoke(invite); }}>{t('chat.invite.revokeLink')}</SheetAction>
      </Sheet>
    </div>
  );
}

/** 채널 정보 시트의 [초대]로 여는 시트. members: 이미 참여 중인 사람(목록에서 뺌) */
export default function RoomInvite({ room, roomId, info, members = [], lite = false, user, open, onClose, toast, onDone }) {
  const { t } = useT();
  const [mode, setMode] = useState('people');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const people = usePeople(room, info?.spaceId ?? null, query);
  useEffect(() => { if (open) { setMode('people'); setQuery(''); setPicked([]); } }, [open]);
  // 이미 채널에 있는 사람: 핵심 구성원만 받은 방(lite, Mac 초대 창과 같음)은 찾은 사람 가운데 모르는 사람만 ids= 로 물어요(100명씩, 한 번만).
  // 묻는 답이 오기 전에는 그 줄을 고를 수 없어요(pending). 묻지 못했으면 고를 수 있게 두고(서버가 이미 구성원이면 받지 않음), 작은 방·옛 서버는 구성원 줄 그대로예요.
  const [found, setFound] = useState(() => new Set());
  const [pending, setPending] = useState(() => new Set());
  const asked = useRef(new Set());
  useEffect(() => {
    if (!lite || !people.users) return;
    const known = new Set(members.map((m) => m.userId));
    const ask = people.users.map((u) => u.id).filter((id) => !known.has(id) && !asked.current.has(id));
    (async () => {
      for (let i = 0; i < ask.length; i += 100) {
        const part = ask.slice(i, i + 100);
        part.forEach((id) => asked.current.add(id));
        setPending((p) => new Set([...p, ...part]));
        try {
          const r = await room.api('GET', `/api/rooms/${roomId}/members?ids=${part.join(',')}`);
          const ids = (r?.members || []).map((m) => m.userId);
          if (ids.length) setFound((f) => new Set([...f, ...ids]));
        } catch { part.forEach((id) => asked.current.delete(id)); }
        setPending((p) => new Set([...p].filter((id) => !part.includes(id))));
      }
    })();
  }, [lite, people.users, members, room, roomId]);
  const inRoom = useMemo(() => new Set([...members.map((m) => m.userId), ...found]), [members, found]);
  const shown = useMemo(() => ({ ...people, users: people.users ? people.users.filter((u) => !inRoom.has(u.id)) : people.users }), [people, inRoom]);
  const toggle = (u) => pending.has(u.id) ? undefined : setPicked((cur) => (cur.some((p) => p.id === u.id) ? cur.filter((p) => p.id !== u.id) : [...cur, u]));
  const invite = async () => {
    const done = [];
    try {
      for (const u of picked) {
        await room.api('POST', `/api/rooms/${roomId}/members`, { userId: u.id, role: '' });
        done.push(u.id);
      }
      haptic('ok');
      toast(t('mobile.invite.invited', { n: picked.length }));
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
      <h2 tabIndex={-1} className="sheet-title">{t('mobile.invite.title')}</h2>
      {info?.title ? <p className="invite-sub">{info.title}</p> : null}
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} head={head} title={t('mobile.invite.title')}>
      <SlideGroup variant="seat" className="seg invite-seg" role="radiogroup" aria-label={t('mobile.invite.title')}>
        {['people', 'link'].map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => { if (mode !== m) { haptic('select'); setMode(m); } }}>
            {t(m === 'people' ? 'mobile.invite.segPeople' : 'mobile.invite.segLink')}
          </button>
        ))}
      </SlideGroup>
      {mode === 'people' ? (
        <>
          <PickList people={shown} query={query} onQuery={setQuery} favorites={[]} user={user} mode="multi" picked={picked} onPick={toggle} onProfile={toggle} offOf={(u) => pending.has(u.id)} subOf={(u) => [u.title, u.email].filter(Boolean).join(' · ')} boxed />
          <div className="invite-foot">
            <span>{picked.length ? t('room.dlg.pickedCount', { n: picked.length }) : t('mobile.invite.nonePicked')}</span>
            <Busy className="btn primary" disabled={!picked.length} onClick={invite}>{t('room.dlg.inviteBtn')}</Busy>
          </div>
        </>
      ) : <LinkPane room={room} roomId={roomId} toast={toast} />}
    </Sheet>
  );
}
