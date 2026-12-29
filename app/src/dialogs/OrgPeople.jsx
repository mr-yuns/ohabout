// 설정 › 사용자 관리의 사용 중인 회사 사람(회사 관리자·서브 관리자, 소유자 결정 D-28). 앱 관리자의 사용자 목록과 같은 줄이에요.
// 관리자는 바로 아래 '관리자' 묶음(Settings.jsx OrgAdmins)에만 보여요: 한 화면에 같은 사람이 두 번 나오지 않게.
// 임시 비밀번호를 만들 수 있는지는 서버가 사람마다 알려 준 값(canResetPassword)만 봐요. 값이 없는 옛 서버에서는 목록을 그리지 않아요.
// 그 사람이 비밀번호를 새로 정하는 중인지, 막혀 있는지는 여기서 알 수 없어요(D-20).
import React, { useState } from 'react';
import { Avatar, Icon, Menu, MenuItem } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { num } from '../lib/format.js';
import { copyText } from '../lib/copy.js';
import { openProfile } from '../lib/profileCard.js';

const known = (members) => Array.isArray(members) && members.some((u) => 'canResetPassword' in u);

/** 사람 줄의 ⋯ 메뉴. members: 회사 사람(GET /api/org). → { on(u): 줄의 오른쪽 클릭, more(u): ⋯ 단추, menu: 열린 메뉴 }. 내 줄과 옛 서버에는 없어요 */
export function useOrgMenu({ members, meId, onReset, onToast }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null); // ⋯ 메뉴를 연 줄 { u, el }
  const has = (u) => u.id !== meId && known(members);
  const pick = (run) => () => { const { u } = menu; setMenu(null); run(u); };
  const copy = (u) => copyText(u.email).then((ok) => onToast(t(ok ? 'settings.users.emailCopied' : 'settings.users.copyFailed'), null, ok ? undefined : 'error'));
  return {
    on: (u) => (has(u) ? { onContextMenu: (e) => { e.preventDefault(); setMenu({ u, el: e.currentTarget.querySelector('.user-actions .icon-btn') }); } } : {}),
    more: (u) => has(u) && (
      <span className="user-actions">
        <button type="button" className="icon-btn" aria-label={t('settings.users.menuFor', { name: u.name })} aria-haspopup="menu" title={t('settings.users.more')} onClick={(e) => setMenu({ u, el: e.currentTarget })}><Icon.More size={16} /></button>
      </span>
    ),
    menu: menu && (
      <Menu anchor={menu.el} align="right" width={210} onClose={() => setMenu(null)}>
        <MenuItem icon={<Icon.Person size={15} />} onClick={pick((u) => openProfile({ userId: u.id, person: { name: u.name, title: u.title, email: u.email } }))}>{t('settings.users.viewProfile')}</MenuItem>
        <MenuItem icon={<Icon.Copy size={15} />} onClick={pick(copy)}>{t('settings.users.copyEmail')}</MenuItem>
        {menu.u.canResetPassword === true && <><div className="menu-sep" role="separator" /><MenuItem danger icon={<Icon.Lock size={15} />} onClick={pick(onReset)}>{t('settings.users.reset')}</MenuItem></>}
      </Menu>
    ),
  };
}

export default function OrgPeople({ members, admins, meId, guard, onReset, onToast }) {
  const { t } = useT();
  const row = useOrgMenu({ members, meId, onReset, onToast });
  if (!known(members)) return null;
  const below = new Set((Array.isArray(admins) ? admins : []).map((u) => u.id));
  const people = members.filter((u) => !below.has(u.id));
  if (!people.length) return null;
  return (
    <div className="user-group" data-section="org-people" {...guard}>
      <div className="mini-label">{t('settings.users.active')}<span className="set-countchip">{num(people.length)}</span></div>
      <ul className="user-list flat set-card">
        {people.map((u) => (
          <li key={u.id} {...row.on(u)}>
            <Avatar id={u.id} name={u.name} />
            <span className="member-text">
              <span className="member-name">{u.name}{u.id === meId && <span className="me-tag">{t('settings.users.me')}</span>}{u.role && <span className="me-tag org">{t(u.role === 'sub' ? 'settings.users.subAdmin' : 'settings.users.orgAdmin')}</span>}</span>
              <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>
            </span>
            {row.more(u)}
          </li>
        ))}
      </ul>
      {row.menu}
    </div>
  );
}
