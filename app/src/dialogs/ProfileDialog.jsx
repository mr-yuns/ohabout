// 프로필 창: 다른 사람(또는 나)의 사진·이름·접속 여부·직무·상태 메시지·메일과, 방 맥락이 있으면 이 방에서의 역할과 쓰는 AI 를 보입니다.
// 메시지의 이름·아바타, 구성원 목록, 방 정보의 구성원 줄, 접속 중인 사람 목록이 같은 창을 엽니다(lib/profileCard.js 의 openProfile).
// 보일 줄과 단추는 lib/members.js 가 정합니다.
import React, { useEffect, useState } from 'react';
import { Avatar, Confirm, FailRow, Icon, IconButton, Menu, MenuItem, Modal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { copyLabel, useCopy } from '../lib/copy.js';
import { keepPeople, useProfile } from '../lib/profiles.js';
import { closeProfile, useProfileTarget } from '../lib/profileCard.js';
import { presenceText, profileAction, profileLines, profilePerson } from '../lib/members.js';
import { PEOPLE_LIST_MAX } from '../lib/people.js';
import ReportDialog from './ReportDialog.jsx';
import { PlatformIcon } from '../components/AgentIcon.jsx';
import { useReread } from '../lib/useReread.js';

// 내 차단 목록(차단·차단 해제 메뉴 이름을 정하는 데 씀). on 이 거짓이면 읽지 않아요.
function useBlocks(on) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    setError(false);
    window.room.api('GET', '/api/me/blocks').then((out) => { if (alive) setItems(out?.items || []); }, () => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [on, attempt]);
  return { items, setItems, error, reload: () => setAttempt((n) => n + 1) };
}

// 발판(U-037, ACTION-MAP §5): 왼쪽 ⋯ = 사람 동작(이메일 복사 · 사용자 차단/차단 해제 · 사용자 신고), 오른쪽 = ☆/★(즐겨찾는 사람) · [메시지 보내기].
// 차단·차단 해제는 지금처럼 확인을 받은 뒤에 해요. load: 이름을 아직 모르면 'loading'(뼈대), 읽지 못하면 'failed'(한 줄, 누르면 다시).
export default function ProfileDialog({ person, lines, presence, online, action, favorite = null, onToggleFavorite, onDm, onEdit, onClose, onReport, canBlock, load = null, onRetry, onToast }) {
  const { t } = useT();
  const [copied, runCopy] = useCopy();
  const [more, setMore] = useState(null);
  const [asking, setAsking] = useState(false); // 차단(해제) 확인 창
  const blocks = useBlocks(!!canBlock);
  const blocked = !!blocks.items?.some((item) => item.userId === person.userId);
  const email = lines.find((l) => l.key === 'email' && l.copy);
  const items = [
    email && { key: 'copyEmail', icon: <Icon.Copy size={16} />, label: t('account.profileCard.copy', { label: email.label }), run: () => runCopy(email.value) },
    canBlock && blocks.items && { key: 'block', icon: <Icon.Ban size={16} />, label: blocked ? t('misc.block.unblock') : t('misc.block.block'), danger: !blocked, run: () => setAsking(true) },
    canBlock && blocks.error && { key: 'blockRecheck', icon: <Icon.Refresh size={16} />, label: t('misc.block.recheck'), run: () => blocks.reload() },
    onReport && { key: 'report', icon: <Icon.Flag size={16} />, label: t('account.profileCard.report'), danger: true, run: onReport },
  ].filter(Boolean).map((it, i, list) => ({ ...it, sep: i > 0 && list[i - 1].key === 'copyEmail' }));
  const loading = load === 'loading';
  const setBlocked = async () => {
    try {
      const result = await window.room.api(blocked ? 'DELETE' : 'PUT', `/api/me/blocks/${person.userId}`);
      blocks.setItems((prior) => (result.blocked ? [...(prior || []), { ...person, createdAt: result.createdAt }] : (prior || []).filter((item) => item.userId !== person.userId)));
      setAsking(false);
    } catch (e) {
      onToast?.(e.message || t('misc.block.changeFail'), null, 'error');
    }
  };
  return (
    <Modal title={t('account.profileCard.title')} size="profile-dialog" onClose={onClose} foot={(
      <>
        {items.length > 0 && <IconButton className="profile-more" label={t('room.people.more')} aria-haspopup="menu" aria-expanded={!!more} active={!!more} onClick={(e) => setMore(more ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>}
        {!action && <button type="button" className="btn text" data-autofocus onClick={onClose}>{t('common.close')}</button>}
        {/* 즐겨찾는 사람: 글 단추 대신 ☆/★ 아이콘 하나(누르면 바뀜, 이름은 말풍선) */}
        {favorite !== null && onToggleFavorite && <IconButton className={`profile-fav${favorite ? ' on' : ''}`} label={favorite ? t('account.profileCard.unfavorite') : t('account.profileCard.favorite')} aria-pressed={favorite} onClick={onToggleFavorite}><Icon.Star size={16} filled={favorite} /></IconButton>}
        {action === 'dm' && <button type="button" className="btn primary" data-autofocus onClick={onDm}><Icon.Chat size={14} />{t('account.profileCard.dm')}</button>}
        {action === 'edit' && <button type="button" className="btn primary" data-autofocus onClick={onEdit}><Icon.Edit size={14} />{t('account.profileCard.edit')}</button>}
      </>
    )}>
      <div className="profile-card" aria-busy={loading || undefined}>
        <span className="avatar-wrap"><Avatar id={person.userId} name={person.name} size="xl" />{online && <i className="presence" />}</span>
        <div className="profile-card-who">
          {loading && !person.name
            ? <div className="profile-card-name" role="status" aria-label={t('nav.people.loading')}><b className="sk profile-sk-name" /></div>
            : <div className="profile-card-name selectable">{person.name || t('account.profileCard.unknownName')}{person.me && <span className="me-tag">{t('account.profileCard.me')}</span>}{person.disabled && <span className="me-tag">{t('account.profileCard.disabled')}</span>}</div>}
          {presence && <div className={`profile-card-presence${online ? ' on' : ''}`}>{presence}</div>}
        </div>
      </div>
      {loading && !lines.length && <div className="profile-lines" aria-hidden="true">{[0, 1].map((i) => <b key={i} className="sk profile-sk-line" style={{ '--sk-i': i }} />)}</div>}
      {lines.length > 0 && (
        <dl className="profile-lines">
          {lines.map((l) => (
            <div key={l.key} className="profile-line">
              <dt>{l.label}</dt>
              <dd className="selectable">
                <span className="profile-line-value">{l.parts ? l.parts.map((x, i) => <React.Fragment key={i}>{i > 0 && ' · '}{typeof x === 'string' ? x : <span className="plat-inline"><PlatformIcon id={x.platform} label={x.text} size={13} />{x.text}</span>}</React.Fragment>) : l.value}</span>
                {l.copy && <IconButton label={copyLabel(copied, t('account.profileCard.copy', { label: l.label }))} onClick={() => runCopy(l.value)}>{copied === 'ok' ? <Icon.Check size={14} /> : <Icon.Copy size={14} />}</IconButton>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {load === 'failed' && <FailRow later={lines.length > 0} onRetry={onRetry} />}
      {more && (
        <Menu anchor={more} up keyNav onClose={() => setMore(null)} width={220} label={t('room.people.more')}>
          {items.map((it) => (
            <React.Fragment key={it.key}>
              {it.sep && <div className="menu-sep" role="separator" />}
              <MenuItem icon={it.icon} danger={it.danger} onClick={() => { setMore(null); it.run(); }}>{it.label}</MenuItem>
            </React.Fragment>
          ))}
        </Menu>
      )}
      {asking && <Confirm title={blocked ? t('misc.block.askUnblock', { name: person.name }) : t('misc.block.askBlock', { name: person.name })} confirmLabel={blocked ? t('misc.block.unblock') : t('misc.block.block')} danger={!blocked}
        onConfirm={setBlocked} onClose={() => setAsking(false)} />}
    </Modal>
  );
}

// App 에 한 번 둡니다. 열려 있는 방(snap)이 프로필을 연 방이면 그 방의 구성원 자료를 함께 보입니다.
export function ProfileHost({ snap, spaceOf = null, user, online, connected = true, favorites = [], onToggleFavorite, onDm, onEdit, onToast }) {
  const target = useProfileTarget();
  const profile = useProfile(target?.userId || 0);
  const [report, setReport] = useState(null);
  useEffect(() => () => closeProfile(), []); // 로그아웃 등으로 화면이 사라지면 닫아 둡니다
  const inRoom = !!target && !!snap && target.roomId === snap.room.id;
  const base = target && user ? profilePerson({ userId: target.userId, person: target.person, members: inRoom ? snap.members : [], profile, me: user }) : null;
  // 이름을 모르고 연 프로필(접속 중인 사람 목록 등): 사람 목록에서 찾아 채워요. 찾는 동안 뼈대, 읽지 못하면 한 줄(U-037). 읽었는데 없는 사람은 다시 해도 같아 이름 자리의 '알 수 없음'으로만 알려요.
  // 같은 사람도 회사 워크스페이스와 그 밖에서 이름이 다를 수 있어, 카드를 연 자리의 워크스페이스를 함께 물어요(spaceOf: 방 번호 → 워크스페이스 번호). 1:1 대화는 두 사람의 사이로 정해서 워크스페이스를 붙이지 않아요.
  const [lookup, setLookup] = useState(null); // { key, state: 'loading'|'failed'|'done', person }
  const again = useReread();
  const needLookup = !!base && !base.name;
  const lookupId = needLookup ? base.userId : 0;
  const spaceId = (inRoom ? (snap.room.kind === 'dm' ? 0 : snap.room.spaceId) : target?.roomId ? spaceOf?.(target.roomId) : 0) || 0;
  const lookupKey = `${lookupId}:${spaceId}`;
  useEffect(() => {
    if (!lookupId) return undefined;
    let alive = true;
    if (!again.again.current) setLookup({ key: lookupKey, state: 'loading' });
    window.room.api('GET', `/api/users?q=&limit=${PEOPLE_LIST_MAX}${spaceId ? `&spaceId=${spaceId}` : ''}`).then(keepPeople).then((r) => {
      const u = (r?.users || []).find((x) => Number(x.id) === lookupId);
      if (alive) setLookup({ key: lookupKey, state: 'done', person: u });
    }).catch(() => { if (alive) setLookup({ key: lookupKey, state: 'failed' }); }).finally(() => { if (alive) again.done(); });
    return () => { alive = false; };
  }, [lookupKey, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!target || !user) return null;
  const found = needLookup && lookup?.key === lookupKey ? lookup : null;
  const person = found?.person ? profilePerson({ userId: target.userId, person: { ...found.person, ...(target.person || {}) }, members: inRoom ? snap.members : [], profile, me: user }) : base;
  const load = needLookup ? (found?.state === 'failed' ? 'failed' : found?.state === 'done' ? null : 'loading') : null;
  if (report?.targetUserId === target.userId) {
    return <ReportDialog target={report} onClose={() => setReport(null)} onToast={onToast} />;
  }
  const known = connected && online instanceof Set ? (person.me ? new Set([...online, person.userId]) : online) : null; // 지금 쓰고 있는 나는 늘 접속 중
  const action = profileAction(person, { dmHere: inRoom && !!snap.room.dm });
  return (
    <ProfileDialog load={load} onRetry={again.reread} onToast={onToast} person={person} lines={profileLines(person, { dm: inRoom && !!snap.room.dm })} presence={person.disabled ? '' : presenceText(known, person.userId)} online={!person.disabled && !!known?.has(person.userId)} action={action} favorite={onToggleFavorite && !person.me && !person.disabled ? favorites.includes(person.userId) : null} onToggleFavorite={() => onToggleFavorite?.(person.userId)}
      onClose={closeProfile} onDm={() => { closeProfile(); onDm?.(person.userId); }} onEdit={() => { closeProfile(); onEdit?.(); }}
      canBlock={user.userBlocks === true && !person.me && !person.disabled}
      onReport={user.moderationReports === true && !person.me && !person.disabled ? () => setReport({ kind: 'user', targetUserId: person.userId, name: person.name }) : undefined} />
  );
}
