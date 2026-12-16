import React from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { roomActions } from '../lib/roomActions.js';
import { useT } from '../lib/i18n.jsx';

// 방 메뉴(⋯·우클릭): 목록 줄·홈 보드(surface 'row')와 방 머리(surface 'header')가 같은 목록(lib/roomActions.js, ACTION-MAP §2)에서
// 그곳에서 달리 닿을 수 없는 항목만 그려요. 권한이 없는 항목은 보이지 않아요.
// info: 방 목록의 한 줄 { id, joined, archived, dm, favorite, muted, unread, createdBy, canArchive, memberCount }
// folded: 머리가 좁아 아이콘 대신 메뉴로 접힌 단추 [{ label, icon, hint?, run }] → 맨 위 '이 화면' 묶음(머리에서만)
// beside: '옆에 나란히 열기'를 보일지(목록 줄)
// onNewWindow(id): 있으면 '새 창에서 열기'를 보이고 누르면 불러요(목록 줄, App 의 openRoomWindow)
// 그 밖의 항목은 onAction(info.id, id) 로 넘겨요(App.jsx roomAction).
export default function RoomMenu({ anchor, info, user, surface = 'row', align = 'left', folded = [], beside = false, onNewWindow = null, onClose, onAction }) {
  const { t } = useT();
  const items = roomActions(info, user, { surface, platform: 'mac', beside, newWindow: typeof onNewWindow === 'function', folded });
  const pick = (x) => () => {
    onClose();
    if (x.run) return x.run();
    if (x.id === 'newWindow') return onNewWindow(info.id);
    return onAction(info.id, x.id);
  };
  return (
    <Menu anchor={anchor} align={align} onClose={onClose} width={210}>
      {items.map((x, i) => {
        if (x.sep) return <hr key={`sep${i}`} />;
        if (x.title) return <div key={`title${i}`} className="menu-label">{t(x.title)}</div>;
        const Glyph = x.icon ? Icon[x.icon] : null;
        const icon = x.iconEl || (Glyph ? <Glyph size={16} filled={x.filled || undefined} /> : null);
        // 흐린 항목은 까닭(hint), 아니면 단축키(keys, 접힌 머리 단추)를 오른쪽에(분할 메뉴와 같은 모양, 소유자 결정 MX-P06)
        const hint = x.disabled && x.hint ? t(x.hint) : x.keys;
        return (
          <MenuItem key={x.id} icon={icon} danger={!!x.danger} disabled={!!x.disabled} hint={hint} onClick={pick(x)}>
            {x.text ?? t(x.label)}
          </MenuItem>
        );
      })}
    </Menu>
  );
}
