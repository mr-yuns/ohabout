import React, { useState } from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { orderSpaces } from '../lib/spaceGroups.js';

// 공간 표시: 전체 공간은 겹친 판 아이콘, 팀 공간은 이름 첫 글자
export function SpaceTile({ space, size = 'md' }) {
  return (
    <span className={`space-tile ${size}${space?.isDefault ? ' all' : ''}`} aria-hidden="true">
      {space?.isDefault ? <Icon.Layers size={size === 'sm' ? 12 : size === 'lg' ? 18 : 14} /> : (space?.name || '?').trim().slice(0, 1)}
    </span>
  );
}

// 위 막대 왼쪽 칸이자 앱의 유일한 워크스페이스 전환기: 칸 전체가 메뉴 단추(첫 글자 동그라미·이름·⌄), 메뉴는 아래로 펼쳐요.
export default function SpaceSwitcher({ space, spaces, badges = {}, elsewhereMark = null, user, onSwitch, onCreate, onSettings }) {
  const [anchor, setAnchor] = useState(null);
  if (!space) return <div className="space-switch tb-ws glass chrome placeholder" />;
  const close = () => setAnchor(null);
  const shownName = space.isDefault ? '전체 워크스페이스' : space.name;
  // 다른 공간에 쌓인 것(안 읽은 메시지·내 판정 대기)이 있으면 단추에 점으로 알려 줍니다.
  // 지금 공간에서 보이지 않는 방만 셉니다(lib/spaces.js elsewhereBadge). 옛 호출(값을 넘기지 않음)은 공간별 합계로.
  const elsewhere = elsewhereMark ? elsewhereMark.count : spaces.filter((s) => s.id !== space.id).reduce((n, s) => n + (badges[s.id]?.unread || 0) + (badges[s.id]?.waiting || 0), 0);
  const waitingElsewhere = elsewhereMark ? elsewhereMark.waiting : spaces.some((s) => s.id !== space.id && badges[s.id]?.waiting > 0);
  const mark = elsewhere > 0 && <i className={`space-dot${waitingElsewhere ? ' accent' : ''}`} title="다른 워크스페이스에 안 읽은 메시지나 판정 요청이 있어요." />;
  const ordered = orderSpaces(spaces).map((item) => ({ item, depth: item.treeDepth }));
  return (
    <>
      <button className={`space-switch tb-ws glass chrome${anchor ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={!!anchor} aria-label={`워크스페이스 바꾸기, 지금은 ${shownName}`} title={`워크스페이스: ${shownName}`}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <SpaceTile space={space} size="lg" />{mark}
        <span className="tb-ws-name">{shownName}</span><Icon.Down size={14} />
      </button>
      {anchor && (
        <Menu anchor={anchor} onClose={close} width={248}>
          <div className="menu-label">내 워크스페이스</div>
          {ordered.map(({ item: s, depth }) => {
            const b = badges[s.id] || {};
            return (
              <div className="space-menu-row" role="none" key={s.id}>
              <MenuItem icon={<SpaceTile space={s} size="sm" />} checked={s.id === space.id} onClick={() => { close(); onSwitch(s.id); }}
                hint={(b.waiting > 0 || b.unread > 0) && (
                  <span className="room-badges">
                    {b.waiting > 0 && <span className="badge accent" title="내 판정을 기다리는 요청">판정 {b.waiting}</span>}
                    {b.unread > 0 && <span className="badge" title="안 읽은 메시지">{b.unread > 99 ? '99+' : b.unread}</span>}
                  </span>
                )}>
                {/* 긴 이름은 말줄임으로 줄이고(사람 수는 늘 보이게) 전체 이름은 title 로 보여 줍니다. */}
                <span className="space-menu-name" style={{ paddingInlineStart: `${depth * 14}px` }} title={s.name}>{s.name}</span><span className="mi-sub">{s.memberCount}명</span>
              </MenuItem>
              {user.orgAdmin && s.canManage && !s.isDefault && <button type="button" role="menuitem" className="space-menu-add" aria-label={`${s.name} 하위 워크스페이스 만들기`} onClick={() => { close(); onCreate(s.id); }}><Icon.Plus size={14} /></button>}
              </div>
            );
          })}
          <hr />
          <MenuItem icon={space.canManage || space.canStages ? <Icon.Gear size={16} /> : <Icon.People size={16} />} onClick={() => { close(); onSettings(); }}>
            {space.canManage || space.canStages ? '워크스페이스 설정·구성원 관리' : '워크스페이스 구성원 보기'}
          </MenuItem>
          {user.orgAdmin && <MenuItem icon={<Icon.Plus size={16} />} onClick={() => { close(); onCreate(null); }}>워크스페이스 만들기</MenuItem>}
        </Menu>
      )}
    </>
  );
}
