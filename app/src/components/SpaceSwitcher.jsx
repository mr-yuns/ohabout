import React, { useState } from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { orderSpaces } from '../lib/spaceGroups.js';
import { spaceMenuSub, subSpaceParent } from '../lib/spaceMenu.js';
import { useT } from '../lib/i18n.jsx';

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
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  if (!space) return <div className="space-switch tb-ws glass chrome placeholder" />;
  const close = () => setAnchor(null);
  const shownName = space.isDefault ? t('nav.allWorkspaces') : space.name;
  // 다른 공간에 쌓인 것(안 읽은 메시지·내 판정 대기)이 있으면 단추에 점으로 알려 줍니다.
  // 지금 공간에서 보이지 않는 방만 셉니다(lib/spaces.js elsewhereBadge). 옛 호출(값을 넘기지 않음)은 공간별 합계로.
  const elsewhere = elsewhereMark ? elsewhereMark.count : spaces.filter((s) => s.id !== space.id).reduce((n, s) => n + (badges[s.id]?.unread || 0) + (badges[s.id]?.waiting || 0), 0);
  const waitingElsewhere = elsewhereMark ? elsewhereMark.waiting : spaces.some((s) => s.id !== space.id && badges[s.id]?.waiting > 0);
  const mark = elsewhere > 0 && <i className={`space-dot${waitingElsewhere ? ' accent' : ''}`} title={t('nav.space.elsewhere')} />;
  const ordered = orderSpaces(spaces).filter((s) => !s.isDefault).map((item) => ({ item, depth: item.treeDepth }));
  const allSpace = spaces.find((s) => s.isDefault);
  // 하위 워크스페이스 만들기: 지금 보는 워크스페이스를 관리할 수 있을 때만 그 이름으로(lib/spaceMenu.js)
  const parent = subSpaceParent(space, user.orgAdmin);
  return (
    <>
      <button className={`space-switch tb-ws glass chrome${anchor ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={!!anchor} aria-label={t('nav.space.switchLabel', { name: shownName })} title={t('nav.space.title', { name: shownName })}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <SpaceTile space={space} size="lg" />{mark}
        <span className="tb-ws-name">{shownName}</span><Icon.Down size={14} />
      </button>
      {anchor && (
        <Menu anchor={anchor} onClose={close} width={280}>
          <div className="menu-label">{t('nav.space.mine')}</div>
          {ordered.map(({ item: s, depth }) => (
            <MenuItem key={s.id} className="menu-item two-line space-menu-item" icon={<SpaceTile space={s} size="sm" />} checked={s.id === space.id} title={s.name} onClick={() => { close(); onSwitch(s.id); }}>
              {/* 긴 이름은 말줄임으로 줄이고 전체 이름은 title 로 보여 줍니다. 하위 워크스페이스는 들여써요. */}
              <span className="mi-name space-menu-name" style={{ paddingInlineStart: `${depth * 14}px` }}>{s.name}</span>
              <span className="mi-sub-line" style={{ paddingInlineStart: `${depth * 14}px` }}>{spaceMenuSub(s, badges[s.id])}</span>
            </MenuItem>
          ))}
          {parent && (
            <MenuItem className="menu-item two-line" icon={<Icon.Plus size={16} />} onClick={() => { close(); onCreate(parent.id); }}>
              <span className="mi-name">{t('nav.space.createSub', { name: parent.name })}</span>
              <span className="mi-sub-line">{t('nav.space.createSubHint')}</span>
            </MenuItem>
          )}
          {allSpace && (
            <MenuItem className="menu-item two-line space-menu-item" icon={<SpaceTile space={allSpace} size="sm" />} checked={allSpace.id === space.id} onClick={() => { close(); onSwitch(allSpace.id); }}>
              <span className="mi-name">{t('nav.allWorkspaces')}</span>
              <span className="mi-sub-line">{t('nav.space.allHint')}</span>
            </MenuItem>
          )}
          <hr />
          {user.orgAdmin && <MenuItem icon={<Icon.Plus size={16} />} onClick={() => { close(); onCreate(null); }}>{t('nav.space.create')}</MenuItem>}
          <MenuItem icon={space.canManage || space.canStages ? <Icon.Gear size={16} /> : <Icon.People size={16} />} onClick={() => { close(); onSettings(); }}>
            {space.canManage || space.canStages ? t('nav.space.manage') : t('nav.space.viewMembers')}
          </MenuItem>
        </Menu>
      )}
    </>
  );
}
