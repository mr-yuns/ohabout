// 구성원 전체 목록(방 머리글의 아바타 묶음, 좁을 때는 ⋯ 메뉴의 "구성원"에서 엽니다). 한 사람을 누르면 프로필 창이 뜹니다.
// 접속 중인 사람이 위, 그다음 이름순(lib/members.js). 많으면 스크롤되고, ↑↓·Home·End 로 옮깁니다(ui.jsx 의 Menu).
// 방은 초대받은 사람만 들어오므로, 초대할 수 있는 방이면(onInvite) 목록 맨 아래에 [사람 초대]를 둡니다.
import React from 'react';
import { Avatar, Icon, Menu, MenuItem } from '../ui.jsx';
import { dupNameSet } from '../lib/format.js';
import { activeCount, memberRows, onlineCount } from '../lib/members.js';
import { openProfile } from '../lib/profileCard.js';

export function MembersMenu({ anchor, members, online = null, meId, roomId, align = 'right', onClose, onInvite }) {
  const rows = memberRows(members, { online, meId, dups: dupNameSet(members) });
  const on = onlineCount(members, online);
  return (
    <Menu anchor={anchor} align={align} width={280} onClose={onClose}>
      <div className="menu-label">구성원 {activeCount(members)}명{on !== null && ` · 접속 중 ${on}명`}</div>
      {rows.map((r) => (
        <button key={r.userId} type="button" role="menuitem" className="menu-item member-item" aria-label={`${r.name}${r.me ? ' (나)' : ''}${r.disabled ? ', 사용 중지' : ''}${r.online ? ', 접속 중' : ''}${r.sub ? `, ${r.sub}` : ''}. 프로필 보기`}
          onClick={() => { onClose(); openProfile({ userId: r.userId, roomId }); }}>
          <span className="avatar-wrap"><Avatar id={r.userId} name={r.name} size="sm" />{r.online && <i className="presence" />}</span>
          <span className="member-text">
            <span className="member-name">{r.name}{r.me && <span className="me-tag">나</span>}{r.disabled && <span className="me-tag">사용 중지</span>}</span>
            {r.sub && <span className="member-sub">{r.sub}</span>}
          </span>
        </button>
      ))}
      {onInvite && <hr />}
      {onInvite && <MenuItem icon={<Icon.PersonAdd size={16} />} onClick={() => { onClose(); onInvite(); }}>사람 초대</MenuItem>}
    </Menu>
  );
}
