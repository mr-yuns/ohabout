// 채널 정보의 [구성원 ›]: 맨 위 [사람 초대], 그 아래 얼굴 · 이름 · 역할 한 줄. 봇이 있는 사람은 이름 옆에 플랫폼 그림 하나만(부를 수 없으면 흐리게)이고 자세한 것은 프로필에서 봐요.
// 줄을 누르면 프로필, 내 줄은 오른쪽 [역할 바꾸기].
import React, { useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { roleLabel } from '@app/lib/stages.js';
import { aiLabelOf, distinctInitials } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { botNameOf } from '@core/botName.mjs';
import { aiMentionStatus, aiMentionStatusLabel } from '../../../app/electron/aiMentionText.mjs';
import { Avatar, Icon, MoreRow, Sheet, SheetAction, haptic, useLongPress } from './parts.jsx';
import './roomDetails.css';

// 구성원 목록이 같으면 글자 표를 다시 만들지 않습니다.
const letterCache = new WeakMap();
/** 첫 글자가 겹치는 구성원은 Mac 얼굴 묶음처럼 구분되는 글자로('회사 관리자'·'회사 직원' → '관'·'직', 최종 검토 G15). */
export function lettersOf(members) {
  if (!letterCache.has(members)) letterCache.set(members, distinctInitials(members.map((x) => x.name)));
  return letterCache.get(members);
}

/** 그 사람의 봇 한마디: "지민님의 봇 · Claude Code · 부를 수 있음"(줄의 화면 읽기). 봇이 없으면 빈 글.
 *  short: 그 사람의 프로필처럼 누구의 봇인지 이미 보이는 곳. 따로 지은 이름만 적고 "○○님의 봇"은 되풀이하지 않아요. */
export const memberBotText = (m, t, { short = false } = {}) => (m?.ai && m.ai !== 'none' && !m.disabled
  ? [short && !m.botAlias?.trim() ? '' : botNameOf(m, t), aiLabelOf(m.ai) || m.ai, aiMentionStatusLabel(m)].filter(Boolean).join(' · ') : '');

function MemberRow({ member, letter, mine, onRole, onOpen, onMore }) {
  const { t } = useT();
  const tap = () => { haptic('tap'); onOpen(); };
  const press = useLongPress(() => onMore?.(), { onTap: tap });
  const role = roleLabel(member.role, t);
  const sub = member.disabled ? t('settings.users.disabled') : role || roleLabel(member.title, t) || (mine && onRole ? t('room.info.notSet') : '');
  const bot = memberBotText(member, t);
  const person = (
    <>
      <Avatar id={member.userId} name={member.name} tone={member.tone} photoV={member.photoV} size="lg" letter={letter} />
      <span className="sheet-person-text">
        <span className="rd-name">
          <span className="sheet-person-name">{member.name}</span>
          {bot ? <span className={`rd-bot ${aiMentionStatus(member)}`} aria-hidden="true"><PlatformIcon id={member.ai} label="" size={14} /></span> : null}
        </span>
        {sub ? <small>{sub}</small> : null}
      </span>
    </>
  );
  return (
    <li className={mine && onRole ? 'has-role' : undefined}>
      {onOpen ? (
        <button type="button" className="sheet-person" aria-label={[t('nav.people.viewProfileOf', { name: member.name }), sub, bot].filter(Boolean).join(', ')} {...(onMore ? press : { onClick: tap })}>{person}</button>
      ) : <div className="sheet-person">{person}{bot ? <span className="sr-only">{bot}</span> : null}</div>}
      {mine && onRole ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); onRole(); }}>{t('mobile.details.changeRole')}</button> : null}
    </li>
  );
}

/**
 * onKick(member): 채널 관리자의 [내보내기](Mac 정보 패널 구성원 줄과 같음). 프로필 맨 아래(onProfile 에 넘기는 kick)와 줄을 길게 눌러 여는 시트에 있어요.
 * 나와 채널을 만든 사람(createdBy)은 내보내지 못해요. onRole: 내 역할 고르기.
 */
export function RoomMembers({ members = [], onProfile, userId = null, onKick = null, createdBy = null, pages = null, listRef = null, onInvite = null, onRole = null }) {
  const { t } = useT();
  const [held, setHeld] = useState(null); // 길게 누른 사람 { member, open }
  const letters = lettersOf(members);
  const pick = (run) => () => { const now = held; setHeld(null); run(now); };
  return (
    <>
      {members.length > 0 ? (
        <section className="room-details-members">
          <ul ref={listRef} className="rows sheet-people">
            {onInvite ? <li><button type="button" className="sheet-person rd-invite" onClick={() => { haptic('tap'); onInvite(); }}><span className="rd-invite-i"><Icon.PersonAdd size={18} /></span><span>{t('room.dlg.inviteBtn')}</span></button></li> : null}
            {members.map((member) => {
              const kickable = !!onKick && member.userId !== userId && member.userId !== createdBy;
              const open = onProfile ? () => onProfile({ ...member, id: member.userId, kick: kickable }) : null;
              return <MemberRow key={member.userId} member={member} letter={letters.get(String(member.name || '').trim())} mine={member.userId === userId} onRole={onRole}
                onOpen={open} onMore={kickable && open ? () => setHeld({ member, open }) : null} />;
            })}
            {/* 구성원이 많은 채널(쪽으로 받음): 다음 쪽 불러오는 중·받지 못함 한 줄(접속자 목록 끝과 같음) */}
            {pages ? <MoreRow as="li" loading={pages.loading && pages.started} failed={pages.failed} error={pages.error} text={t('room.members.moreFailed')} onMore={pages.more} /> : null}
          </ul>
        </section>
      ) : null}
      <Sheet open={!!held} onClose={() => setHeld(null)} title={held?.member.name || ''}>
        <SheetAction icon="Person" onClick={pick((x) => x.open())}>{t('nav.people.viewProfile')}</SheetAction>
        <SheetAction icon="PersonRemove" danger onClick={pick((x) => onKick(x.member))}>{t('room.members.kick')}</SheetAction>
      </Sheet>
    </>
  );
}
