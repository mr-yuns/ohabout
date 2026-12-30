// 초대하기 시트(Mac 의 "사람 초대" 창과 같은 말): 맨 위 두 칸 [사람 | 초대 링크](B6). 사람 검색으로 고른 사람을 바로 초대하거나, 이메일을 정해 초대 링크를 만들어요.
// 링크를 만들면 공유 창(카카오톡·메일 등)이 바로 열리고, 목록의 링크는 언제든 다시 공유해요(@app/lib/inviteLinks.js). 공유 창이 없는 곳(웹 화면)에서는 복사해요. 만든 링크 목록과 [사용 중지]는 서버 기록으로 봐요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { canCopyInvite, inviteLine, inviteOwner, inviteRows, inviteStatusAt as statusAt, inviteTo, inviteUrl, invitesOff as unavailable, makeFailText, makeInvite, revokeInvites } from '@app/lib/inviteLinks.js';
import { roleLabel, STAGE_ROLE_MAX } from '@app/lib/stages.js';
import { PEOPLE_LIST_MAX } from '@app/lib/people.js';
import { inviteHistoryNote } from '@app/lib/historyText.js';
import { addEach, whyText } from '@app/lib/addEach.js';
import { copyText } from '@app/lib/copy.js';
import { dateText } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { myNameIn } from '@core/botName.mjs';
import { canShareText, shareText } from '../bridge/shareFile.js';
import { Busy, ConfirmSheet, FailRow, IconButton, LoadingLine, Sheet, SheetFooter, SlideGroup, errorText, haptic } from './parts.jsx';
import { PickList, usePeople } from './PeoplePick.jsx';

const STATUS_KEY = { expired: 'chat.invite.status.expired', revoked: 'chat.invite.status.revoked', accepted: 'chat.invite.status.accepted' };

/** 초대 링크 만들기·목록(이메일 하나에 링크 하나, 그 이메일 계정만 참여) */
function LinkPane({ room, roomId, userId, members, title, toast }) {
  const { t } = useT();
  const path = `/api/rooms/${roomId}/invite-links`;
  const owner = inviteOwner(room.serverUrl, userId);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [invites, setInvites] = useState(null);
  const [failed, setFailed] = useState(null); // 목록을 못 읽은 오류
  const [noLinks, setNoLinks] = useState(false); // 이 채널에서는 링크를 쓸 수 없음(서버 답)
  const [confirm, setConfirm] = useState(null); // 사용 중지 확인을 기다리는 링크
  const [working, setWorking] = useState(0); // 주소를 받거나 사용 중지하는 줄(그동안 그 줄의 단추가 돌아요)
  const submitting = useRef(false);
  const canShare = canShareText();
  // 만들기·공유·사용 중지는 한 번에 하나: 처리하는 동안 또 누르면 링크가 하나 더 생겨요
  const once = async (id, work, failText = (e) => makeFailText(t, e)) => {
    if (submitting.current) return;
    submitting.current = true;
    setWorking(id);
    let url = '';
    try { url = await work((...a) => room.api(...a)); } catch (e) { toast(failText(e), 'bad'); }
    setWorking(0); // 기다림 표시는 공유 창이 뜨는 순간 거둬요(창 뒤에서 계속 돌지 않게)
    if (url) void give(url).finally(() => { submitting.current = false; }); else submitting.current = false;
  };
  const load = () => room.api('GET', path).then(({ invites: list }) => {
    if (!Array.isArray(list)) { setNoLinks(true); setInvites([]); return; }
    setNoLinks(false); setFailed(null); setInvites(list);
  }).catch((e) => {
    setNoLinks(unavailable(e));
    setFailed(unavailable(e) ? null : e || new Error());
    setInvites((x) => x || []);
  });
  useEffect(() => { load(); }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = Date.now();
  // 공유 창을 닫기만 해도 링크는 목록에 남아요. 공유 창을 열 수 없으면 복사해요
  const give = async (url) => {
    const line = inviteLine(t, { name: myNameIn(members, room.user), title });
    if (canShare && await shareText({ title: line, text: `${line}\n${url}` })) return;
    const ok = await copyText(url);
    toast(t(ok ? 'chat.invite.copied' : 'chat.invite.copyFail'), ok ? '' : 'bad');
  };
  const issue = async () => {
    const address = email.trim();
    if (!address) return;
    await once(0, async (api) => {
      const { invite, url } = await makeInvite(api, path, { email: address, role }, owner);
      setInvites((cur) => [invite, ...(cur || []).filter((i) => i.id !== invite.id)]);
      setEmail(''); setRole('');
      haptic('ok');
      return url;
    });
  };
  const share = (row) => once(row.id, async (api) => {
    const { url, invite } = await inviteUrl(api, path, row, owner);
    if (invite) setInvites((cur) => [invite, ...(cur || [])]);
    return url;
  });
  const revoke = (row) => once(row.id, async (api) => {
    const out = await revokeInvites(api, path, row, { owner });
    setInvites(out.update);
    if (out.joined) toast(t('chat.invite.alreadyJoined'), 'note');
    return '';
  }, (e) => t(e?.status === 403 ? 'mobile.invite.noRevokeRight' : 'chat.invite.revokeFail'));
  if (noLinks) return <div className="invite-pane"><p className="sheet-note">{t('chat.invite.unavailable')}</p></div>;
  return (
    <div className="invite-pane">
      <label className="invite-field"><span>{t('chat.invite.email')}</span><input type="email" autoComplete="off" placeholder="name@company.com" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="invite-field"><span>{t('mobile.invite.roleOpt')}</span><input type="text" maxLength={STAGE_ROLE_MAX} value={role} onChange={(e) => setRole(e.target.value)} /></label>
      <p className="sheet-note">{t('chat.invite.hint')}</p>
      <Busy className="btn primary lg wide" disabled={!email.trim()} onClick={issue}>{t('chat.invite.make')}</Busy>
      {invites?.length ? <h3 className="invite-h">{t('chat.invite.state')}</h3> : null}{/* 만든 링크가 없으면 제목도 두지 않아요(DM-134) */}
      {invites === null ? <p className="sheet-note" role="status"><LoadingLine active text={t('chat.invite.loading')} /></p> : null}
      {failed ? <FailRow later={!!invites?.length} error={failed} onRetry={load} /> : null}
      <ul className="rows invite-links">
        {inviteRows(invites, now).map((invite) => {
          const status = statusAt(invite, now);
          const at = status === 'accepted' ? invite.acceptedAt : status === 'revoked' ? invite.revokedAt : invite.expiresAt;
          return (
            <li key={invite.id} className="invite-link">
              <span className="invite-link-text">
                <span className="invite-link-mail">{inviteTo(t, invite)}</span>
                <small>{[STATUS_KEY[status] ? t(STATUS_KEY[status]) : '', roleLabel(invite.role, t), at ? (status === 'active' ? t('chat.invite.until', { date: dateText(at) }) : dateText(at)) : ''].filter(Boolean).join(' · ')}</small>
              </span>
              {/* 공유(할 수 없으면 복사)·사용 중지는 아이콘 단추(B6, 이름은 화면 읽기에: 누구의 링크인지 함께) */}
              {status === 'active' && canCopyInvite(path, invite, owner) ? <IconButton icon={canShare ? 'Share' : 'Copy'} label={t(canShare ? 'chat.invite.shareAria' : 'chat.invite.copyAria', { email: inviteTo(t, invite) })} onClick={() => share(invite)} size={20} busy={working === invite.id} /> : null}
              {status === 'active' ? <IconButton icon="Trash" label={t('chat.invite.revokeAria', { email: inviteTo(t, invite) })} onClick={() => setConfirm(invite)} size={20} disabled={working === invite.id} /> : null}
            </li>
          );
        })}
      </ul>
      <ConfirmSheet open={!!confirm} onClose={() => setConfirm(null)} title={t('mobile.invite.revokeAsk')} note={t('mobile.invite.revokeNote')} confirm={t('chat.invite.revokeLink')} danger
        onConfirm={() => { const invite = confirm; setConfirm(null); return revoke(invite); }} />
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
  useEffect(() => { if (open) { setMode('people'); setQuery(''); setPicked((cur) => cur.filter((p) => !members.some((m) => m.userId === p.id))); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- 고른 사람은 시트를 실수로 내려도 남아요(PA4-09)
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
  // 부를 사람이 모두 이미 있으면(목록이 상한 아래일 때만 알 수 있음) 까닭과 [초대 링크]로 가는 길을 보여요(DM-110)
  const allIn = !query.trim() && people.users?.length > 0 && people.users.length < PEOPLE_LIST_MAX && !shown.users.length;
  const note = inviteHistoryNote(info);
  const sending = useRef(false); // 보내는 동안에는 고른 사람을 바꾸지 않아요(끝나면 안 된 사람만 남기므로)
  const toggle = (u) => pending.has(u.id) || sending.current ? undefined : setPicked((cur) => (cur.some((p) => p.id === u.id) ? cur.filter((p) => p.id !== u.id) : [...cur, u]));
  const invite = async () => {
    sending.current = true;
    const { left, why } = await addEach(picked, (u) => room.api('POST', `/api/rooms/${roomId}/members`, { userId: u.id, role: '' }));
    sending.current = false;
    setPicked(left); // 안 된 사람만 고른 채로 남겨요
    if (left.length < picked.length) {
      setFound((f) => new Set([...f, ...picked.filter((u) => !left.includes(u)).map((u) => u.id)])); // 방금 초대한 사람은 목록을 다시 읽기 전에도 빼요
      onDone?.();
    }
    if (left.length) { toast(whyText({ left, why }, errorText), 'bad'); return; }
    haptic('ok');
    toast(picked.length > 1 ? t('room.dlg.invitedN', { n: picked.length }) : t('room.dlg.invited', { name: picked[0].name }));
    onClose();
  };
  const head = (
    <div className="invite-head">
      <h2 tabIndex={-1} className="sheet-title">{t('mobile.invite.title')}</h2>
      {info?.title ? <p className="invite-sub">{info.title}</p> : null}
      {note ? <p className="invite-sub">{note}</p> : null}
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
          {allIn ? <div className="invite-all-in"><p>{t('room.dlg.allIn')}</p><button type="button" className="btn" onClick={() => { haptic('select'); setMode('link'); }}>{t('mobile.invite.segLink')}</button></div> : <PickList people={shown} query={query} onQuery={setQuery} favorites={[]} user={user} mode="multi" picked={picked} onPick={toggle} onProfile={toggle} offOf={(u) => pending.has(u.id)} subOf={(u) => [u.title, u.email].filter(Boolean).join(' · ')} boxed />}
          {allIn ? null : <SheetFooter>{/* 더 초대할 사람이 없으면 누를 수 없는 줄도 두지 않아요 */}
            {picked.length ? <span className="invite-picked">{picked.map((p) => p.name).join(', ')}</span> : null}
            <Busy className="btn primary lg wide" disabled={!picked.length} onClick={invite}>{picked.length ? t('room.dlg.inviteN', { n: picked.length }) : t('room.dlg.inviteBtn')}</Busy>
          </SheetFooter>}
        </>
      ) : <LinkPane room={room} roomId={roomId} userId={user?.id} members={members} title={info?.title} toast={toast} />}
    </Sheet>
  );
}
