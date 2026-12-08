// 프로필 창: 다른 사람(또는 나)의 사진·이름·접속 여부·직무·상태 메시지·메일과, 방 맥락이 있으면 이 방에서의 역할과 쓰는 AI 를 보입니다.
// 메시지의 이름·아바타, 구성원 목록, 방 정보의 구성원 줄, 접속 중인 사람 목록이 같은 창을 엽니다(lib/profileCard.js 의 openProfile).
// 보일 줄과 단추는 lib/members.js 가 정합니다.
import React, { useEffect, useState } from 'react';
import { Avatar, Icon, IconButton, Modal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { copyLabel, useCopy } from '../lib/copy.js';
import { useProfile } from '../lib/profiles.js';
import { closeProfile, useProfileTarget } from '../lib/profileCard.js';
import { presenceText, profileAction, profileLines, profilePerson } from '../lib/members.js';
import ReportDialog from './ReportDialog.jsx';
import { ProfileBlockAction } from '../components/UserBlocks.jsx';

export default function ProfileDialog({ person, lines, presence, online, action, favorite = null, onToggleFavorite, onDm, onEdit, onClose, onReport, canBlock }) {
  const { t } = useT();
  const [copied, runCopy] = useCopy();
  return (
    <Modal title={t('account.profileCard.title')} size="profile-dialog" onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" data-autofocus={action ? undefined : true} onClick={onClose}>{t('common.close')}</button>
        {favorite !== null && onToggleFavorite && <button type="button" className="btn text" aria-pressed={favorite} onClick={onToggleFavorite}><Icon.Star size={14} filled={favorite} />{favorite ? t('account.profileCard.unfavorite') : t('account.profileCard.favorite')}</button>}
        {action === 'dm' && <button type="button" className="btn primary" data-autofocus onClick={onDm}><Icon.Chat size={14} />{t('account.profileCard.dm')}</button>}
        {action === 'edit' && <button type="button" className="btn primary" data-autofocus onClick={onEdit}><Icon.Edit size={14} />{t('account.profileCard.edit')}</button>}
      </>
    )}>
      <div className="profile-card">
        <span className="avatar-wrap"><Avatar id={person.userId} name={person.name} size="xl" />{online && <i className="presence" />}</span>
        <div className="profile-card-who">
          <div className="profile-card-name selectable">{person.name || t('account.profileCard.unknownName')}{person.me && <span className="me-tag">{t('account.profileCard.me')}</span>}{person.disabled && <span className="me-tag">{t('account.profileCard.disabled')}</span>}</div>
          {presence && <div className={`profile-card-presence${online ? ' on' : ''}`}>{presence}</div>}
        </div>
      </div>
      {lines.length > 0 && (
        <dl className="profile-lines">
          {lines.map((l) => (
            <div key={l.key} className="profile-line">
              <dt>{l.label}</dt>
              <dd className="selectable">
                <span className="profile-line-value">{l.value}</span>
                {l.copy && <IconButton label={copyLabel(copied, t('account.profileCard.copy', { label: l.label }))} onClick={() => runCopy(l.value)}>{copied === 'ok' ? <Icon.Check size={14} /> : <Icon.Copy size={14} />}</IconButton>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {onReport && <button type="button" className="btn text danger" onClick={onReport}><Icon.Megaphone size={14} />{t('account.profileCard.report')}</button>}
      {canBlock && <ProfileBlockAction key={person.userId} person={person} api={window.room.api} />}
    </Modal>
  );
}

// App 에 한 번 둡니다. 열려 있는 방(snap)이 프로필을 연 방이면 그 방의 구성원 자료를 함께 보입니다.
export function ProfileHost({ snap, user, online, connected = true, favorites = [], onToggleFavorite, onDm, onEdit, onToast }) {
  const target = useProfileTarget();
  const profile = useProfile(target?.userId || 0);
  const [report, setReport] = useState(null);
  useEffect(() => () => closeProfile(), []); // 로그아웃 등으로 화면이 사라지면 닫아 둡니다
  if (!target || !user) return null;
  const inRoom = !!snap && target.roomId === snap.room.id;
  const person = profilePerson({ userId: target.userId, person: target.person, members: inRoom ? snap.members : [], profile, me: user });
  if (report?.targetUserId === target.userId) {
    return <ReportDialog target={report} onClose={() => setReport(null)} onToast={onToast} />;
  }
  const known = connected && online instanceof Set ? online : null;
  const action = profileAction(person, { dmHere: inRoom && !!snap.room.dm });
  return (
    <ProfileDialog person={person} lines={profileLines(person, { dm: inRoom && !!snap.room.dm })} presence={person.disabled ? '' : presenceText(known, person.userId)} online={!person.disabled && !!known?.has(person.userId)} action={action} favorite={onToggleFavorite && !person.me && !person.disabled ? favorites.includes(person.userId) : null} onToggleFavorite={() => onToggleFavorite?.(person.userId)}
      onClose={closeProfile} onDm={() => { closeProfile(); onDm?.(person.userId); }} onEdit={() => { closeProfile(); onEdit?.(); }}
      canBlock={user.userBlocks === true && !person.me && !person.disabled}
      onReport={user.moderationReports === true && !person.me && !person.disabled ? () => setReport({ kind: 'user', targetUserId: person.userId, name: person.name }) : undefined} />
  );
}
