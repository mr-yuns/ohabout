import React from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { canArchiveRoom, roomExitAction } from '../lib/roomExit.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// 방 메뉴(⋯): 사이드바의 방 줄과 방 머리글이 같은 항목·같은 동작을 씁니다. 권한이 없는 항목은 보이지 않습니다.
// info: 방 목록의 한 줄 { id, joined, archived, dm, favorite, muted, unread, createdBy, canArchive, memberCount }
// folded: 머리글이 좁아 아이콘 대신 메뉴 안으로 접힌 항목 [{ label, icon, run }]
// header: 방 머리글에서 연 메뉴(방 정보 단추가 따로 있어 "방 정보 보기" 대신 [내 봇 설정](머리글 내 봇 창)과 [내 역할](채널 정보 구성원 구역)을 보여 줍니다)
// beside: 목록 줄 메뉴의 '옆에 나란히 열기'(한 작업 공간, 다른 쪽 책상 옆에 이 채팅을 나란히 엶)
export default function RoomMenu({ anchor, info, user, header = false, groups = null, align = 'left', folded = [], beside = false, onClose, onAction }) {
  const owner = canArchiveRoom(info, user); // 보관·보관 해제(방 서버의 canArchive, 예전 서버면 만든 사람·서버 관리자)
  const { t } = useT();
  const dm = !!info.dm;
  const go = (type) => () => { onClose(); onAction(info.id, type); };
  const manage = info.joined && !dm;
  // 구성원이 나 혼자면 나가기 대신 삭제를 보입니다(마지막 구성원은 나갈 수 없음, lib/roomExit.js).
  const exit = roomExitAction(info);
  return (
    <Menu anchor={anchor} align={align} onClose={onClose} width={210}>
      {beside && !header && <><MenuItem icon={<Icon.Split size={16} />} onClick={go('beside')}>{t('chat.roomMenu.beside')}</MenuItem><hr /></>}
      <MenuItem icon={<Icon.Star size={16} filled={info.favorite} />} onClick={go('favorite')}>{info.favorite ? t('chat.roomMenu.unfavorite') : t('chat.roomMenu.favorite')}</MenuItem>
      {info.joined && <MenuItem icon={info.muted ? <Icon.Bell size={16} /> : <Icon.BellOff size={16} />} onClick={go('mute')}>{info.muted ? t('chat.roomMenu.unmute') : t('chat.roomMenu.mute')}</MenuItem>}
      {info.joined && <MenuItem icon={<Icon.CheckAll size={16} />} disabled={!info.unread} hint={info.unread ? undefined : t('chat.roomMenu.noUnread')} onClick={go('readAll')}>{t('chat.roomMenu.readAll')}</MenuItem>}
      {/* 즐겨찾는 그룹에 넣기(사이드바 줄의 메뉴에서만) */}
      {groups && info.joined && (
        <>
          <hr />
          <div className="menu-label">{t('chat.roomMenu.addToGroup')}</div>
          {groups.map((g) => <MenuItem key={g.id} checked={g.roomIds.includes(info.id)} onClick={go(`group:${g.id}`)}><span className="space-menu-name" title={g.name}>{g.name}</span></MenuItem>)}
          <MenuItem icon={<Icon.Plus size={16} />} onClick={go('groupNew')}>{t('chat.roomMenu.newGroup')}</MenuItem>
          <hr />
        </>
      )}
      {/* 단축키가 있는 항목은 오른쪽에 키(분할 메뉴와 같은 모양, 소유자 결정 MX-P06) */}
      {folded.map((f) => <MenuItem key={f.label} icon={f.icon} hint={f.hint} onClick={() => { onClose(); f.run(); }}>{f.label}</MenuItem>)}
      {(!header || info.joined) && <hr />}
      {!header && <MenuItem icon={<Icon.Panel size={16} />} hint="⌘I" onClick={go('info')}>{t('chat.roomMenu.info', { kind: roomKind(info) || '' })}</MenuItem>}
      {info.joined && <MenuItem icon={<Icon.Clip size={16} />} onClick={go('files')}>{t('chat.roomMenu.files')}</MenuItem>}
      {/* 채널 봇(플랫폼·모델·부르기)은 내 봇 창 한곳, 내 역할은 채널 정보 구성원 구역(2026-12-13 봇 설정을 한곳으로 모음) */}
      {header && info.joined && !info.archived && <MenuItem icon={<Icon.Bot size={16} />} onClick={go('botSetup')}>{t('chat.roomMenu.botSetup')}</MenuItem>}
      {header && info.joined && !dm && <MenuItem icon={<Icon.Person size={16} />} onClick={go('members')}>{t('chat.roomMenu.myRole')}</MenuItem>}
      {manage && !info.archived && <MenuItem icon={<Icon.PersonAdd size={16} />} onClick={go('invite')}>{t('chat.room.invite')}</MenuItem>}
      {/* 서비스 봇(설계안 7.5): 서버가 켜 둔 계정만, 채널·다이렉트 메시지 모두 [서비스 봇] 창 */}
      {user?.features?.serviceBots === true && info.joined && !info.archived && <MenuItem icon={<Icon.ServiceBot size={16} />} onClick={go('svcBots')}>{t('chat.roomMenu.svcBots')}</MenuItem>}
      {manage && !info.archived && <MenuItem icon={<Icon.Gear size={16} />} onClick={go('roomSettings')}>{t('room.dlg.settingsTitle')}</MenuItem>}
      {/* 1:1 대화는 나가도 대화가 남고(두 사람 사이에 하나), 지금까지의 대화만 내 화면에서 지워집니다. */}
      {dm && info.joined && (
        <>
          <hr />
          <MenuItem icon={<Icon.Exit size={16} />} danger onClick={go('leaveDm')}>{t('chat.roomMenu.leaveDm')}</MenuItem>
        </>
      )}
      {manage && (
        <>
          <hr />
          {owner && <MenuItem icon={<Icon.Archive size={16} />} onClick={go(info.archived ? 'unarchive' : 'archive')}>{info.archived ? t('chat.roomMenu.unarchive') : t('solo.verb.archiveLabel')}</MenuItem>}
          {exit === 'deleteRoom'
            ? <MenuItem icon={<Icon.Trash size={16} />} danger onClick={go('deleteRoom')}>{t('chat.roomMenu.deleteRoom')}</MenuItem>
            : <MenuItem icon={<Icon.Exit size={16} />} danger onClick={go('leave')}>{t('chat.roomMenu.leave')}</MenuItem>}
        </>
      )}
    </Menu>
  );
}
