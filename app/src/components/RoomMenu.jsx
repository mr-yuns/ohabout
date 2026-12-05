import React from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { canArchiveRoom, roomExitAction } from '../lib/roomExit.js';
import { infoTitle } from '../../core/roomTerms.mjs';

// 방 메뉴(⋯): 사이드바의 방 줄과 방 머리글이 같은 항목·같은 동작을 씁니다. 권한이 없는 항목은 보이지 않습니다.
// info: 방 목록의 한 줄 { id, joined, archived, dm, favorite, muted, unread, createdBy, canArchive, memberCount }
// folded: 머리글이 좁아 아이콘 대신 메뉴 안으로 접힌 항목 [{ label, icon, run }]
// header: 방 머리글에서 연 메뉴(방 정보 단추가 따로 있어 "방 정보 보기" 대신 "내 역할과 AI"를 보여 줍니다)
// beside: 목록 줄 메뉴의 '옆에 나란히 열기'(한 작업 공간, 다른 쪽 책상 옆에 이 채팅을 나란히 엶)
export default function RoomMenu({ anchor, info, user, header = false, groups = null, align = 'left', folded = [], beside = false, onClose, onAction }) {
  const owner = canArchiveRoom(info, user); // 보관·보관 해제(방 서버의 canArchive, 예전 서버면 만든 사람·서버 관리자)
  const dm = !!info.dm;
  const go = (type) => () => { onClose(); onAction(info.id, type); };
  const manage = info.joined && !dm;
  // 구성원이 나 혼자면 나가기 대신 삭제를 보입니다(마지막 구성원은 나갈 수 없음, lib/roomExit.js).
  const exit = roomExitAction(info);
  return (
    <Menu anchor={anchor} align={align} onClose={onClose} width={210}>
      {beside && !header && <><MenuItem icon={<Icon.Split size={16} />} onClick={go('beside')}>옆에 나란히 열기</MenuItem><hr /></>}
      <MenuItem icon={<Icon.Star size={16} filled={info.favorite} />} onClick={go('favorite')}>{info.favorite ? '즐겨찾기 해제' : '즐겨찾기에 추가'}</MenuItem>
      {info.joined && <MenuItem icon={info.muted ? <Icon.Bell size={16} /> : <Icon.BellOff size={16} />} onClick={go('mute')}>{info.muted ? '알림 켜기' : '알림 끄기'}</MenuItem>}
      {info.joined && <MenuItem icon={<Icon.CheckAll size={16} />} disabled={!info.unread} onClick={go('readAll')}>모두 읽음으로 표시</MenuItem>}
      {/* 즐겨찾는 그룹에 넣기(사이드바 줄의 메뉴에서만) */}
      {groups && info.joined && (
        <>
          <hr />
          <div className="menu-label">그룹에 넣기</div>
          {groups.map((g) => <MenuItem key={g.id} checked={g.roomIds.includes(info.id)} onClick={go(`group:${g.id}`)}><span className="space-menu-name" title={g.name}>{g.name}</span></MenuItem>)}
          <MenuItem icon={<Icon.Plus size={16} />} onClick={go('groupNew')}>새 그룹 만들기…</MenuItem>
          <hr />
        </>
      )}
      {folded.map((f) => <MenuItem key={f.label} icon={f.icon} onClick={() => { onClose(); f.run(); }}>{f.label}</MenuItem>)}
      {(!header || info.joined) && <hr />}
      {!header && <MenuItem icon={<Icon.Panel size={16} />} onClick={go('info')}>{infoTitle(info)}</MenuItem>}
      {info.joined && <MenuItem icon={<Icon.Clip size={16} />} onClick={go('files')}>파일·링크</MenuItem>}
      {header && info.joined && <MenuItem icon={<Icon.Person size={16} />} onClick={go('join')}>내 역할과 봇 플랫폼</MenuItem>}
      {manage && !info.archived && <MenuItem icon={<Icon.PersonAdd size={16} />} onClick={go('invite')}>사람 초대</MenuItem>}
      {/* 서비스 봇(설계안 7.5): 서버가 켜 둔 계정만, 채널·다이렉트 메시지 모두 [서비스 봇] 창 */}
      {user?.features?.serviceBots === true && info.joined && !info.archived && <MenuItem icon={<Icon.ServiceBot size={16} />} onClick={go('svcBots')}>서비스 봇</MenuItem>}
      {manage && !info.archived && <MenuItem icon={<Icon.Gear size={16} />} onClick={go('roomSettings')}>채널 설정</MenuItem>}
      {/* 1:1 대화는 나가도 대화가 남고(두 사람 사이에 하나), 지금까지의 대화만 내 화면에서 지워집니다. */}
      {dm && info.joined && (
        <>
          <hr />
          <MenuItem icon={<Icon.Exit size={16} />} danger onClick={go('leaveDm')}>다이렉트 메시지 나가기</MenuItem>
        </>
      )}
      {manage && (
        <>
          <hr />
          {owner && <MenuItem icon={<Icon.Archive size={16} />} onClick={go(info.archived ? 'unarchive' : 'archive')}>{info.archived ? '보관 해제' : '보관'}</MenuItem>}
          {exit === 'deleteRoom'
            ? <MenuItem icon={<Icon.Trash size={16} />} danger onClick={go('deleteRoom')}>채널 삭제</MenuItem>
            : <MenuItem icon={<Icon.Exit size={16} />} danger onClick={go('leave')}>채널 나가기</MenuItem>}
        </>
      )}
    </Menu>
  );
}
