import React, { useState } from 'react';
import { Field, Icon, Modal } from '../ui.jsx';
import { GROUP_NAME_MAX, groupLists, groupNameProblem } from '../lib/chatGroups.js';

// 즐겨찾는 그룹 만들기·이름 바꾸기·방 고르기. fields: 'both'(새 그룹) · 'name'(이름 바꾸기) · 'rooms'(방 고르기)
// kind: 그룹을 다루는 목록('channel' | 'dm'). 그 목록의 종류만 고르고 글도 그 종류로 써요(lib/navLists.js, 즐겨찾는 그룹은 목록마다 따로).
// rooms: 내가 참여한 그 종류의 방(보관한 방 제외). initialIds: 처음에 체크해 둘 방 번호.
const KIND_WORD = { channel: { name: '채널', obj: '채널을', none: '참여한 채널이 없어요.', search: '채널 이름 검색' }, dm: { name: '다이렉트 메시지', obj: '다이렉트 메시지를', none: '다이렉트 메시지가 없어요.', search: '이름 검색' } };
// kindOf: 방 번호 → 종류(lib/chatGroups.js kindIndex). 같은 이름 검사는 이 그룹이 보이는 목록의 그룹끼리만 해요.
export default function ChatGroupDialog({ kind = 'channel', kindOf = () => null, fields = 'both', groups, group = null, rooms, initialIds = [], onSubmit, onClose }) {
  const w = KIND_WORD[kind] || KIND_WORD.channel;
  const [name, setName] = useState(group?.name || '');
  const [ids, setIds] = useState(() => new Set(initialIds));
  const [q, setQ] = useState('');
  const [touched, setTouched] = useState(false);
  const withName = fields !== 'rooms';
  const withRooms = fields !== 'name';
  const problem = withName ? groupNameProblem(groups, name, group?.id, { list: group ? groupLists(group, kindOf) : kind, kindOf }) : '';
  const key = q.trim().toLowerCase();
  const list = key ? rooms.filter((r) => r.title.toLowerCase().includes(key)) : rooms;
  const toggle = (id) => setIds((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const submit = (e) => {
    e?.preventDefault();
    if (problem) { setTouched(true); return; }
    onSubmit({ name: name.replace(/\s+/g, ' ').trim(), roomIds: [...ids] });
  };
  const title = fields === 'both' ? '즐겨찾는 그룹 만들기' : fields === 'name' ? '그룹 이름 바꾸기' : `‘${group?.name}’에 넣을 ${w.name}`;
  return (
    <Modal title={title} desc={fields === 'both' ? `자주 보는 ${w.obj} 묶어 두면 ${w.name} 목록에서 한 번에 모아 볼 수 있어요. ${w.name}${kind === 'dm' ? '는' : '은'} 그대로 남아요.` : undefined} onClose={onClose}
      foot={(
        <>
          <button type="button" className="btn text" onClick={onClose}>취소</button>
          <button type="submit" form="chat-group-form" className="btn primary">{fields === 'both' ? '만들기' : '저장'}</button>
        </>
      )}>
      <form id="chat-group-form" className="form-stack" onSubmit={submit}>
        {withName && (
          <Field label="그룹 이름" htmlFor="chat-group-name">
            <input id="chat-group-name" className="input" autoFocus={fields !== 'rooms'} maxLength={GROUP_NAME_MAX} value={name} placeholder="예: 우리 팀" onChange={(e) => setName(e.target.value)} aria-invalid={touched && !!problem} aria-describedby={touched && problem ? 'chat-group-err' : undefined} />
            {touched && problem && <p id="chat-group-err" className="error-text" role="alert">{problem}</p>}
          </Field>
        )}
        {withRooms && (
          <div className="chat-pick">
            {rooms.length > 8 && <div className="search-field"><Icon.Search size={16} /><input value={q} placeholder={w.search} aria-label={w.search} onChange={(e) => setQ(e.target.value)} /></div>}
            <ul className="chat-pick-list" aria-label={`그룹에 넣을 ${w.name}`}>
              {list.map((r) => (
                <li key={r.id}><label className="chat-pick-row"><input type="checkbox" checked={ids.has(r.id)} onChange={() => toggle(r.id)} /><span className="chat-pick-title">{r.title}</span></label></li>
              ))}
              {list.length === 0 && <li className="user-empty">{key ? `‘${q.trim()}’에 맞는 ${w.name}${kind === 'dm' ? '가' : '이'} 없어요.` : w.none}</li>}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  );
}
