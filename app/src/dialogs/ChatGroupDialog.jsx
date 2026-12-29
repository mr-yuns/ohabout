import React, { useState } from 'react';
import { BusyButton, Field, Icon, Modal } from '../ui.jsx';
import { GROUP_NAME_MAX, groupLists, groupNameProblem, pickRooms } from '../lib/chatGroups.js';
import { useT } from '../lib/i18n.jsx';

// 즐겨찾는 그룹 만들기·이름 바꾸기·방 고르기. fields: 'both'(새 그룹) · 'name'(이름 바꾸기) · 'rooms'(방 고르기)
// kind: 그룹을 다루는 목록('channel' | 'dm'). 그 목록의 종류만 고르고 글도 그 종류로 써요(lib/navLists.js, 즐겨찾는 그룹은 목록마다 따로).
// rooms: 내가 참여한 그 종류의 방(보관한 방 제외). initialIds: 지금 그룹에 든 방 번호(연 때의 것이 처음 체크이고, 저장할 때는 그것과 견줘 더하고 뺀 것만 지금 것에 얹음).
// kindOf: 방 번호 → 종류(lib/chatGroups.js kindIndex). 같은 이름 검사는 이 그룹이 보이는 목록의 그룹끼리만 해요.
export default function ChatGroupDialog({ kind = 'channel', kindOf = () => null, fields = 'both', groups, group = null, rooms, initialIds = [], onSubmit, onClose }) {
  const { t } = useT();
  const k = kind === 'dm' ? 'dm' : 'channel'; // 글은 목록 종류별 키(nav.group.channel.* · nav.group.dm.*)
  const [name, setName] = useState(group?.name || '');
  const [first] = useState(initialIds); // 창을 연 때 들어 있던 방
  const [ids, setIds] = useState(() => new Set(initialIds));
  const [q, setQ] = useState('');
  const withName = fields !== 'rooms';
  const withRooms = fields !== 'name';
  const problem = withName ? groupNameProblem(groups, name, group?.id, { list: group ? groupLists(group, kindOf) : kind, kindOf }) : '';
  const wrong = !!problem && !!name.trim(); // 적은 이름을 쓸 수 없음(같은 이름): 칸 아래에. 빈 이름의 까닭은 꺼진 단추의 말풍선에만
  const key = q.trim().toLowerCase();
  const list = key ? rooms.filter((r) => r.title.toLowerCase().includes(key)) : rooms;
  const toggle = (id) => setIds((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const submit = (e) => {
    e?.preventDefault();
    if (problem) return;
    onSubmit({ name: name.replace(/\s+/g, ' ').trim(), roomIds: pickRooms(first, initialIds, ids) });
  };
  const dirty = name !== (group?.name || '') || ids.size !== new Set(initialIds).size || initialIds.some((id) => !ids.has(id)); // 찾는 말은 고친 것이 아니에요
  const title = fields === 'both' ? t('nav.group.create') : fields === 'name' ? t('nav.group.rename') : t(`nav.group.${k}.addTitle`, { name: group?.name });
  return (
    <Modal title={title} onClose={onClose} dirty={dirty}
      foot={(close) => (
        <>
          <button type="button" className="btn text" onClick={close}>{t('common.cancel')}</button>
          <BusyButton type="submit" form="chat-group-form" className="btn primary" disabled={!!problem} why={problem}>{fields === 'both' ? t('nav.group.make') : t('common.save')}</BusyButton>
        </>
      )}>
      <form id="chat-group-form" className="form-stack" onSubmit={submit}>
        {withName && (
          <Field label={t('nav.group.name')} htmlFor="chat-group-name">
            <input id="chat-group-name" className="input" autoFocus={fields !== 'rooms'} maxLength={GROUP_NAME_MAX} value={name} placeholder={t('nav.group.namePlaceholder')} onChange={(e) => setName(e.target.value)} aria-invalid={wrong} aria-describedby={wrong ? 'chat-group-err' : undefined} />
            {wrong && <p id="chat-group-err" className="error-text" role="alert">{problem}</p>}
          </Field>
        )}
        {withRooms && (
          <div className="chat-pick">
            {rooms.length > 8 && <label className="search-field"><Icon.Search size={16} /><input value={q} placeholder={t(`nav.group.${k}.search`)} aria-label={t(`nav.group.${k}.search`)} onChange={(e) => setQ(e.target.value)} /></label>}
            <ul className="chat-pick-list" aria-label={t(`nav.group.${k}.listLabel`)}>
              {list.map((r) => (
                <li key={r.id}><label className="chat-pick-row"><span className="chat-pick-title">{r.title}</span><input type="checkbox" checked={ids.has(r.id)} onChange={() => toggle(r.id)} /></label></li>
              ))}
              {list.length === 0 && <li className="user-empty">{key ? t(`nav.group.${k}.noMatch`, { q: q.trim() }) : t(`nav.group.${k}.none`)}</li>}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  );
}
