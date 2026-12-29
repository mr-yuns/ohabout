// 보이는 글이 하나도 없는 채널·다이렉트 메시지의 첫 화면: 이름과 한 줄 안내, [첫 메시지 쓰기]·[사람 초대](채널만. 소유자 결정 MX-P05).
// hidden: 글이 없는 것이 아니라 볼 수 없는 것(이전 메시지를 보이지 않는 채널에 들어옴). Mac 과 같이 그렇다고만 하고 첫 메시지를 권하지 않아요.
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, haptic } from './parts.jsx';

export default function RoomIntro({ roomId, title, dm = null, description = '', hidden = false, onWrite = null, onInvite = null }) {
  const { t } = useT();
  return (
    <div className="room-intro">
      {dm ? <Avatar id={dm.userId} name={title} tone={dm.tone} photoV={dm.photoV} size="xl" /> : <Avatar id={roomId} name={title} channel size="xl" />}
      <p className="room-intro-title">{title}</p>
      <p className="room-intro-text">{hidden ? t('chat.room.olderGone') : dm ? t('mobile.room.firstMsgDm', { title }) : description || t('mobile.room.firstMsg')}</p>
      {!hidden && onWrite ? (
        <div className="room-intro-actions">
          <button type="button" className="btn sm primary" onClick={(e) => { haptic('tap'); onWrite(e); }}>{t('chat.room.firstMessage')}</button>
          {onInvite ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); onInvite(); }}>{t('chat.room.invite')}</button> : null}
        </div>
      ) : null}
    </div>
  );
}
