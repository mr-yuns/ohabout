// 즐겨찾는 그룹(Mac 과 함께 쓰는 설정 chatGroups): 채널·DM 목록의 거르기 단추 시트(전체·안 읽음 + 그 종류의 그룹 + 새 그룹), 고른 그룹의 메뉴,
// 그룹 만들기·이름 바꾸기·방 고르기 화면. 규칙은 Mac 과 같은 app/src/lib/chatGroups.js 를 씁니다.
// 저장 모양은 그대로 두고 탭마다 그 종류의 방만 보이고 고르게 해요(navLists.js). 어느 그룹을 보고 있는지는 탭마다·기기마다 따로입니다.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, Busy, ConfirmSheet, Header, Icon, Sheet, SheetAction, errorText, haptic, Choice, Section } from './parts.jsx';
import { ListFilter } from './slimRow.jsx';
import { SearchField } from './tabParts.jsx';
import { num } from '@app/lib/format.js';
import { ALL_GROUP, GROUP_NAME_MAX, addGroup, groupLists, groupNameProblem, groupUnread, kindIndex, newGroupId, pickRooms, renameGroup } from '@app/lib/chatGroups.js';
import { removeKindFromGroup, roomsOfKind, setKindRooms } from './navLists.js';
import { edgeFade } from '@app/lib/edgeFade.js';
import { LeaveAsk } from './leaveAsk.jsx';
import { leaveSaved } from './leaveThen.js';

/**
 * 가로로 넘치는 칩 줄의 끝을 흐리게(U-105·U-108): 뒤에 더 있으면 fade-end, 앞으로 밀어 둔 게 있으면 fade-start.
 * 넘칠 때만, 끝에 닿은 쪽은 흐리지 않아요. 앞·뒤는 글 방향 기준이라 오른쪽에서 왼쪽으로 쓰는 언어에서는 좌우가 바뀌어요(판단은 Mac 과 같은 edgeFade).
 * ref 를 칩 줄에 걸어요. 밀 때, 줄 크기가 바뀔 때, 칩이 늘고 줄거나 글자가 바뀔 때(보낸 사람 이름 등) 다시 봐요.
 */
export function useFadeEdges(deps = []) {
  const ref = useRef(null);
  const [edges, setEdges] = useState('');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = () => {
      const side = edgeFade(el);
      setEdges(`${side.includes('end') ? ' fade-end' : ''}${side.includes('start') ? ' fade-start' : ''}`);
    };
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(check) : null;
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { el.removeEventListener('scroll', check); ro?.disconnect(); mo?.disconnect(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, edges];
}

/** 칩이 줄 안에 다 보이면 null, 아니면 줄을 옮길 자리(양옆에 다음 칩이 조금 보이게 24). */
export function chipScroll(row, chip, pad = 24) {
  const r = row.getBoundingClientRect();
  const c = chip.getBoundingClientRect();
  if (!r.width) return null;
  if (c.left < r.left + (row.scrollLeft > 0 ? pad : 0)) return Math.max(0, row.scrollLeft + c.left - r.left - pad);
  if (c.right > r.right - pad) { const to = Math.min(row.scrollWidth - row.clientWidth, row.scrollLeft + c.right - r.right + pad); return to === row.scrollLeft ? null : to; }
  return null;
}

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

const PickLabel = ({ name, n }) => <>{name}{n > 0 ? <span className="task-pick-n">{num(n)}</span> : null}</>;

/** 거르기 단추와 시트 + 고른 그룹의 메뉴(이름 바꾸기 시트 · 채널/다이렉트 메시지 고르기 · 그룹 삭제) */
// kind: 탭의 종류('channel' · 'dm'). groups 는 그 탭에 보일 그룹(그 종류의 방만 남긴 것), 지울 때는 저장된 전체 그룹(c.shared.chatGroups)을 고쳐요.
// kinds/kindValue/onKind: 그룹 앞의 거르기(전체·안 읽음, Chats.jsx)
export function GroupFilter({ c, rooms, kind = 'channel', label, groups, selected, onSelect, kinds, kindValue = '', onKind }) {
  const { t } = useT();
  const [pickOpen, setPickOpen] = useState(false);
  const [menu, setMenu] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const close = () => setMenu(null);
  const edit = (fields) => { const g = menu; if (!g) return; close(); c.go('chatGroup', { fields, groupId: g.id, kind }); }; // 닫히는 동안(menu 가 null)에는 무시
  const mine = groups.find((g) => g.id === selected) || null;
  const choose = (fn) => { setPickOpen(false); fn(); };
  const create = () => c.go('chatGroup', { fields: 'both', kind });
  return (
    <>
      <ListFilter label={label} on={!!mine || kindValue !== 'all'} open={pickOpen} setOpen={setPickOpen}>
        <Section>
          {kinds.map((k) => <Choice key={k.id} name="list-filter" checked={!mine && kindValue === k.id} onSame={() => setPickOpen(false)} onChange={() => choose(() => onKind(k.id))} label={<PickLabel name={k.label} n={k.n} />} />)}
          {groups.map((g) => <Choice key={g.id} name="list-filter" checked={mine === g} onSame={() => setPickOpen(false)} onChange={() => choose(() => onSelect(g.id))} label={<PickLabel name={g.name} n={groupUnread(rooms, g)} />} />)}
        </Section>
        {mine ? <SheetAction icon="Edit" onClick={() => choose(() => setMenu(mine))}>{t('mobile.side.editGroup', { name: mine.name })}</SheetAction> : null}
        <SheetAction icon="Plus" onClick={() => choose(create)}>{t('nav.group.create')}</SheetAction>
      </ListFilter>
      <Sheet open={!!menu} onClose={close} title={menu?.name || t('mobile.groups.title')}>
        <SheetAction icon="Edit" onClick={() => { const g = menu; if (!g) return; close(); setRenaming(g); }}>{t('mobile.groups.rename')}</SheetAction>
        <SheetAction icon="CheckAll" onClick={() => edit('rooms')}>{t(kind === 'dm' ? 'nav.group.dm.pick' : 'nav.group.channel.pick')}</SheetAction>
        <SheetAction icon="Trash" danger onClick={() => { if (!menu) return; setConfirm(menu); close(); }}>{t('nav.group.delete')}</SheetAction>
      </Sheet>
      {/* 다른 종류의 방도 든 그룹은 이 탭의 방만 빼서 다른 탭에는 그룹이 남아요 */}
      <ConfirmSheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? t('mobile.groups.deleteTitle', { name: confirm.name }) : ''}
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

export function GroupEdit({ c, fields = 'both', groupId = null, kind = 'channel' }) {
  const { t } = useT();
  const groups = c.shared.chatGroups;
  const group = groups.find((g) => g.id === groupId) || null;
  const dm = kind === 'dm';
  const joined = roomsOfKind(c.rooms, kind).filter((r) => r.joined && !r.archived);
  const [name, setName] = useState(group?.name || '');
  // 고르는 칸에는 이 종류의 방만: 다른 종류의 방은 저장할 때 그대로 둬요(setKindRooms)
  const inGroup = (group ? group.roomIds : []).filter((id) => joined.some((r) => r.id === id));
  const [first] = useState(inGroup); // 화면을 연 때 들어 있던 방: 저장할 때 이것과 견줘 더하고 뺀 것만 지금 그룹에 얹어요
  const [ids, setIds] = useState(() => new Set(inGroup));
  const [q, setQ] = useState('');
  const [touched, setTouched] = useState(false);
  const withName = fields !== 'rooms';
  const withRooms = fields !== 'name';
  const key = q.trim().toLowerCase();
  // 처음 들어 있던 방을 위에(고르는 동안에는 줄이 움직이지 않게 연 때의 것으로)
  const ordered = [...joined].sort((a, b) => first.includes(b.id) - first.includes(a.id));
  const list = key ? ordered.filter((r) => String(r.title || '').toLowerCase().includes(key)) : ordered;
  // 같은 이름 검사·목록 나누기는 Mac 과 같은 규칙(@app/lib/chatGroups.js): 이 그룹이 보이는 탭의 그룹끼리만
  const kindOf = kindIndex(c.rooms);
  const problem = withName ? groupNameProblem(groups, name, group?.id, { list: group ? groupLists(group, kindOf) : kind, kindOf }) : '';
  const toggle = (id) => { haptic('select'); setIds((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; }); };
  // 제목은 짧게, 어느 그룹인지는 아래 한 줄로(PA3b-04: 긴 제목이 '다이렉트 …'에서 잘렸어요)
  const title = fields === 'both' ? t('nav.group.create') : fields === 'name' ? t('nav.group.rename') : t(dm ? 'nav.group.dm.pick' : 'nav.group.channel.pick');
  const was = useRef(null);
  if (!was.current) was.current = { name: group?.name || '', ids: [...ids].sort().join() };
  const dirty = (withName && name.trim() !== was.current.name) || (withRooms && [...ids].sort().join() !== was.current.ids); // 뒤로 갈 때 버릴지 묻기(PA3b-06)
  const save = async () => {
    if (problem) { setTouched(true); throw new Error(problem); }
    try {
      if (fields === 'both') {
        const id = newGroupId(kind); // 만든 탭의 앞 글자(c-·d-): 비어 있어도 그 탭에만 보여요(Mac 과 같은 규칙)
        await c.setShared('chatGroups', addGroup(groups, { id, name, roomIds: [...ids] }, { kindOf }));
        c.setGroupSel(kind, id);
      } else if (fields === 'name') await c.setShared('chatGroups', renameGroup(groups, group.id, name, { kindOf }));
      else await c.setShared('chatGroups', setKindRooms(groups, group.id, c.rooms, kind, pickRooms(first, inGroup, ids)));
      leaveSaved();
      c.back();
    } catch (e) { c.toast(errorText(e), 'bad'); throw e; }
  };
  if (fields !== 'both' && !group) return <div className="screen"><Header title={t('mobile.groups.title')} onBack={c.back} /></div>;
  return (
    <div className="screen">
      <Header title={title} sub={fields === 'rooms' ? group?.name : ''} onBack={c.back} />
      <LeaveAsk dirty={dirty} />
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
            {joined.length > 8 ? <SearchField value={q} onChange={setQ} label={t(dm ? 'mobile.groups.searchDm' : 'nav.group.channel.search')} /> : null}
            <ul className="rows pick-rows" aria-label={t(dm ? 'nav.group.dm.listLabel' : 'nav.group.channel.listLabel')}>
              {list.map((r) => (
                <li key={r.id} className="pick-li">
                  <button type="button" className="pick-body wide" role="checkbox" aria-checked={ids.has(r.id)} onClick={() => toggle(r.id)}>
                    {r.dm ? <Avatar id={r.dm.userId} name={r.title} tone={r.dm.tone} photoV={r.dm.photoV} size="lg" /> : <Avatar id={r.id} name={r.title} channel size="lg" />}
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
        {/* 이름이 비어도 누를 수 있어요: 누르면 이름 칸 아래에 까닭(이름을 적어 주세요)을 보여요(Mac ChatGroupDialog 와 같음, PH-011) */}
        <Busy className="btn primary lg wide" disabled={fields === 'name' && name.trim() === (group?.name || '')} onClick={save}>{fields === 'both' ? t('nav.group.make') : t('common.save')}</Busy>
      </div>
    </div>
  );
}
