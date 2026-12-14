// 즐겨찾는 그룹(Mac 과 함께 쓰는 설정 chatGroups): 채널 탭·DM 탭 위의 칩([전체][안 읽음] + 그 탭의 그룹 + [+]), 칩을 길게 눌러 나오는 메뉴,
// 그룹 만들기·이름 바꾸기·방 고르기 화면. 규칙은 Mac 과 같은 app/src/lib/chatGroups.js 를 씁니다.
// 저장 모양은 그대로 두고 탭마다 그 종류의 방만 보이고 고르게 해요(navLists.js). 어느 칩을 보고 있는지는 탭마다·기기마다 따로입니다.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, ConfirmSheet, Header, Icon, Sheet, SheetAction, errorText, haptic, useLongPress, useTick } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import { ALL_GROUP, GROUP_NAME_MAX, addGroup, groupLists, groupNameProblem, groupUnread, kindIndex, newGroupId, renameGroup } from '@app/lib/chatGroups.js';
import { hasOtherKind, removeKindFromGroup, roomsOfKind, setKindRooms } from './navLists.js';

/**
 * 가로로 넘치는 칩 줄의 끝을 흐리게(U-105·U-108): 오른쪽에 더 있으면 fade-end, 왼쪽으로 밀어 둔 게 있으면 fade-start.
 * ref 를 칩 줄에 걸어요. 크기·내용이 바뀌거나 밀면 다시 봐요.
 */
export function useFadeEdges(deps = []) {
  const ref = useRef(null);
  const [edges, setEdges] = useState('');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = () => {
      const more = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
      const before = el.scrollLeft > 1;
      setEdges(`${more ? ' fade-end' : ''}${before ? ' fade-start' : ''}`);
    };
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', check); ro?.disconnect(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, edges];
}

// 고른 그룹 칩은 오른쪽에 [×](누르면 전체로, U-105). 길게 누르면 그룹 메뉴.
function Chip({ g, on, n, onSelect, onMenu, onClear }) {
  const { t } = useT();
  const press = useLongPress(() => onMenu(g), { onTap: () => { haptic('select'); onSelect(g.id); } });
  return (
    <span className={`chat-chip-wrap${on ? ' on' : ''}`}>
      <button type="button" className={`chat-chip${on ? ' on' : ''}`} aria-pressed={on} aria-label={n ? t('mobile.groups.chipUnread', { name: g.name, n }) : t('mobile.groups.chip', { name: g.name })} {...press}>
        <Icon.Folder size={14} /><span className="chat-chip-name">{g.name}</span>{n > 0 ? <span className="chat-chip-n" aria-hidden="true">{n > 99 ? '99+' : n}</span> : null}
      </button>
      {on ? <button type="button" className="chat-chip-x" aria-label={t('mobile.groups.clear', { name: g.name })} onClick={() => { haptic('select'); onClear(); }}><Icon.Close size={12} sw={2.2} /></button> : null}
    </span>
  );
}

/** 그룹 이름 바꾸기 시트(U-112): 바뀐 것이 있을 때만 [저장]. 같은 이름 검사는 Mac 과 같은 규칙(@app/lib/chatGroups.js). */
function RenameGroupSheet({ c, group, onClose }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (group) { setName(group.name || ''); setTouched(false); } }, [group]);
  const groups = c.shared?.chatGroups || [];
  const kindOf = kindIndex(c.rooms || []);
  const problem = group ? groupNameProblem(groups, name, group.id, { list: groupLists(group, kindOf), kindOf }) : '';
  const changed = !!group && !!name.trim() && name.trim() !== (group.name || '');
  const save = async () => {
    if (problem) { setTouched(true); throw new Error(problem); }
    try {
      await c.setShared('chatGroups', renameGroup(groups, group.id, name, { kindOf }));
      haptic('ok');
      onClose();
    } catch (e) { c.toast(errorText(e), 'bad'); throw e; }
  };
  return (
    <Sheet open={!!group} onClose={onClose} title={t('nav.group.rename')}>
      <label className="field row-rename">
        <span className="field-label">{t('nav.group.name')}</span>
        <input value={name} maxLength={GROUP_NAME_MAX} autoFocus enterKeyHint="done" placeholder={t('nav.group.namePlaceholder')} aria-invalid={touched && !!problem}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && changed) { e.preventDefault(); save().catch(() => {}); } }} />
        {touched && problem ? <span className="field-hint bad" role="alert">{problem}</span> : null}
      </label>
      <div className="sheet-actions">
        <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
        <Busy className="btn primary lg" disabled={!changed} onClick={save}>{t('common.save')}</Busy>
      </div>
    </Sheet>
  );
}

/** 칩 줄 + 칩 메뉴(이름 바꾸기 시트 · 채널/다이렉트 메시지 고르기 · 그룹 삭제) */
// kind: 탭의 종류('channel' · 'dm'). groups 는 그 탭에 보일 그룹(그 종류의 방만 남긴 것), 지울 때는 저장된 전체 그룹(c.shared.chatGroups)을 고쳐요.
// kinds/kindValue/onKind: 그룹 칩 앞의 거르기 칩(전체·안 읽음, Chats.jsx). 없으면 예전처럼 [전체] + 그룹 칩
export function GroupChips({ c, kind = 'channel', label, groups, rooms, selected, onSelect, kinds = null, kindValue = '', onKind = null }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [chipsRef, fade] = useFadeEdges([groups.length, kinds?.length, selected]);
  const close = () => setMenu(null);
  const edit = (fields) => { const g = menu; if (!g) return; close(); c.go('chatGroup', { fields, groupId: g.id, kind }); }; // 닫히는 동안(menu 가 null)에는 무시
  return (
    <>
      <div ref={chipsRef} className={`chat-chips${fade}`} role="group" aria-label={label || t(kind === 'dm' ? 'mobile.chats.dm.filter' : 'mobile.chats.channel.filter')}>
        {kinds ? kinds.map((k) => (
          <button key={k.id} type="button" className={`chat-chip${kindValue === k.id ? ' on' : ''}`} aria-pressed={kindValue === k.id} onClick={() => { haptic('select'); onKind?.(k.id); }}>
            <span className="chat-chip-name">{k.label}</span>{k.n ? <ChipCount n={k.n} /> : null}
          </button>
        )) : <button type="button" className={`chat-chip${selected === ALL_GROUP ? ' on' : ''}`} aria-pressed={selected === ALL_GROUP} onClick={() => { haptic('select'); onSelect(ALL_GROUP); }}>{t('nav.allGroups')}</button>}
        {groups.map((g) => <Chip key={g.id} g={g} on={selected === g.id} n={groupUnread(rooms, g)} onSelect={onSelect} onMenu={setMenu} onClear={() => onSelect(ALL_GROUP)} />)}
        <button type="button" className="chat-chip add" aria-label={t('nav.group.create')} onClick={() => { haptic('tap'); c.go('chatGroup', { fields: 'both', kind }); }}><Icon.Plus size={16} /></button>
      </div>
      <Sheet open={!!menu} onClose={close} title={menu?.name || t('mobile.groups.title')}>
        <SheetAction icon="Edit" onClick={() => { const g = menu; if (!g) return; close(); setRenaming(g); }}>{t('mobile.groups.rename')}</SheetAction>
        <SheetAction icon="CheckAll" onClick={() => edit('rooms')}>{t(kind === 'dm' ? 'nav.group.dm.pick' : 'nav.group.channel.pick')}</SheetAction>
        <SheetAction icon="Trash" danger onClick={() => { if (!menu) return; setConfirm(menu); close(); }}>{t('nav.group.delete')}</SheetAction>
      </Sheet>
      {/* 다른 종류의 방도 든 그룹은 이 탭의 방만 빼서 다른 탭에는 그룹이 남아요 */}
      <ConfirmSheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? t('mobile.groups.deleteTitle', { name: confirm.name }) : ''}
        note={confirm && hasOtherKind(c.shared.chatGroups.find((x) => x.id === confirm.id), c.rooms, kind) ? t(kind === 'dm' ? 'mobile.groups.deleteMixedDm' : 'mobile.groups.deleteMixedChannel', { name: confirm.name }) : t(kind === 'dm' ? 'mobile.groups.deleteKeepDm' : 'mobile.groups.deleteKeepChannel')}
        confirm={t('mobile.groups.erase')} onConfirm={async () => {
          const g = confirm;
          if (!g) return; // 닫히는 동안 다시 눌린 경우
          setConfirm(null);
          if (selected === g.id) onSelect(ALL_GROUP);
          await c.setShared('chatGroups', removeKindFromGroup(c.shared.chatGroups, g.id, c.rooms, kind));
        }} />
      <RenameGroupSheet c={c} group={renaming} onClose={() => setRenaming(null)} />
    </>
  );
}

export function GroupEdit({ c, fields = 'both', groupId = null, roomId = null, kind = 'channel' }) {
  const { t } = useT();
  const groups = c.shared.chatGroups;
  const group = groups.find((g) => g.id === groupId) || null;
  const dm = kind === 'dm';
  const joined = roomsOfKind(c.rooms, kind).filter((r) => r.joined && !r.archived);
  const [name, setName] = useState(group?.name || '');
  // 고르는 칸에는 이 종류의 방만: 다른 종류의 방은 저장할 때 그대로 둬요(setKindRooms)
  const [ids, setIds] = useState(() => new Set((group ? group.roomIds : roomId ? [roomId] : []).filter((id) => joined.some((r) => r.id === id))));
  const [q, setQ] = useState('');
  const [touched, setTouched] = useState(false);
  const withName = fields !== 'rooms';
  const withRooms = fields !== 'name';
  const key = q.trim().toLowerCase();
  const list = key ? joined.filter((r) => String(r.title || '').toLowerCase().includes(key)) : joined;
  // 같은 이름 검사·목록 나누기는 Mac 과 같은 규칙(@app/lib/chatGroups.js): 이 그룹이 보이는 탭의 그룹끼리만
  const kindOf = kindIndex(c.rooms);
  const problem = withName ? groupNameProblem(groups, name, group?.id, { list: group ? groupLists(group, kindOf) : kind, kindOf }) : '';
  const toggle = (id) => { haptic('select'); setIds((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; }); };
  const title = fields === 'both' ? t('nav.group.create') : fields === 'name' ? t('nav.group.rename') : t(dm ? 'nav.group.dm.addTitle' : 'nav.group.channel.addTitle', { name: group?.name || '' });
  const save = async () => {
    if (problem) { setTouched(true); throw new Error(problem); }
    try {
      if (fields === 'both') {
        const id = newGroupId(kind); // 만든 탭의 앞 글자(c-·d-): 비어 있어도 그 탭에만 보여요(Mac 과 같은 규칙)
        await c.setShared('chatGroups', addGroup(groups, { id, name, roomIds: [...ids] }, { kindOf }));
        c.setGroupSel(kind, id);
      } else if (fields === 'name') await c.setShared('chatGroups', renameGroup(groups, group.id, name, { kindOf }));
      else await c.setShared('chatGroups', setKindRooms(groups, group.id, c.rooms, kind, [...ids]));
      c.back();
    } catch (e) { c.toast(errorText(e), 'bad'); throw e; }
  };
  if (fields !== 'both' && !group) return <div className="screen"><Header title={t('mobile.groups.title')} onBack={c.back} /></div>;
  return (
    <div className="screen">
      <Header title={title} onBack={c.back} />
      <div className="scroll list-scroll new-chat">
        {withName ? (
          <label className="field new-chat-title">
            <span className="field-label">{t('nav.group.name')}</span>
            <input value={name} maxLength={GROUP_NAME_MAX} autoFocus={fields !== 'rooms'} placeholder={t('nav.group.namePlaceholder')} onChange={(e) => setName(e.target.value)} aria-invalid={touched && !!problem} />
            {touched && problem ? <span className="field-hint bad" role="alert">{problem}</span> : null}
          </label>
        ) : null}
        {withRooms ? (
          <>
            {joined.length > 8 ? <SearchField value={q} onChange={setQ} placeholder={t(dm ? 'mobile.groups.searchDm' : 'nav.group.channel.search')} /> : null}
            <ul className="rows pick-rows" aria-label={t(dm ? 'nav.group.dm.listLabel' : 'nav.group.channel.listLabel')}>
              {list.map((r) => (
                <li key={r.id} className="pick-li">
                  <button type="button" className="pick-body wide" role="checkbox" aria-checked={ids.has(r.id)} onClick={() => toggle(r.id)}>
                    <span className="person-main"><span className="person-name">{r.title}</span></span>
                    <span className={`check${ids.has(r.id) ? ' on' : ''}`} aria-hidden="true">{ids.has(r.id) ? <Icon.Check size={14} sw={2.6} /> : null}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!list.length ? <p className="dock-hint">{key ? t(dm ? 'nav.group.dm.noMatch' : 'nav.group.channel.noMatch', { q: q.trim() }) : t(dm ? 'nav.group.dm.none' : 'nav.group.channel.none')}</p> : null}
          </>
        ) : null}
      </div>
      <div className="dock-action">
        <Busy className="btn primary lg wide" disabled={(withName && !name.trim()) || (fields === 'name' && name.trim() === (group?.name || ''))} onClick={save}>{fields === 'both' ? t('nav.group.make') : t('common.save')}</Busy>
      </div>
    </div>
  );
}

// 칩 숫자: 그린 뒤 바뀔 때만 톡 나타납니다(parts.jsx 의 useTick).
function ChipCount({ n }) {
  const tick = useTick(n);
  return <span key={tick ? n : 'n'} className={`chat-chip-count${tick ? ' tick' : ''}`}>{n > 99 ? '99+' : n}</span>;
}
