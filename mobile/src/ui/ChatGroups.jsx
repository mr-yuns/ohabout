// 즐겨찾는 그룹(Mac 과 함께 쓰는 설정 chatGroups): 채널 탭·DM 탭 위의 칩([전체][안 읽음] + 그 탭의 그룹 + [+]), 칩을 길게 눌러 나오는 메뉴,
// 방 줄을 길게 눌러 "그룹에 넣기", 그룹 만들기·이름 바꾸기·방 고르기 화면. 규칙은 Mac 과 같은 app/src/lib/chatGroups.js 를 씁니다.
// 저장 모양은 그대로 두고 탭마다 그 종류의 방만 보이고 고르게 해요(navLists.js). 어느 칩을 보고 있는지는 탭마다·기기마다 따로입니다.
import React, { useState } from 'react';
import { Busy, Header, Icon, Sheet, SheetAction, errorText, haptic, useLongPress, useTick } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import { ALL_GROUP, GROUP_NAME_MAX, addGroup, groupLists, groupNameProblem, groupUnread, kindIndex, newGroupId, renameGroup, toggleRoomInGroup } from '@app/lib/chatGroups.js';
import { hasOtherKind, removeKindFromGroup, roomsOfKind, setKindRooms } from './navLists.js';

const KIND_NAME = { channel: '채널', dm: '다이렉트 메시지' };
const OTHER_LIST = { channel: '다이렉트 메시지 목록', dm: '채널 목록' };
const KIND_SUBJ = { channel: '채널이', dm: '다이렉트 메시지가' };
const KIND_TOPIC = { channel: '채널은', dm: '다이렉트 메시지는' };

function Chip({ g, on, n, onSelect, onMenu }) {
  const press = useLongPress(() => onMenu(g), { onTap: () => { haptic('select'); onSelect(g.id); } });
  return (
    <button type="button" className={`chat-chip${on ? ' on' : ''}`} aria-pressed={on} aria-label={`${g.name} 그룹${n ? `, 안 읽은 글 ${n}개` : ''}. 길게 누르면 메뉴`} {...press}>
      <Icon.Star size={14} /><span className="chat-chip-name">{g.name}</span>{n > 0 ? <span className="chat-chip-n" aria-hidden="true">{n > 99 ? '99+' : n}</span> : null}
    </button>
  );
}

/** 칩 줄 + 칩 메뉴(이름 바꾸기 · 채널/다이렉트 메시지 고르기 · 그룹 지우기) */
// kind: 탭의 종류('channel' · 'dm'). groups 는 그 탭에 보일 그룹(그 종류의 방만 남긴 것), 지울 때는 저장된 전체 그룹(c.shared.chatGroups)을 고쳐요.
// kinds/kindValue/onKind: 그룹 칩 앞의 거르기 칩(전체·안 읽음, Chats.jsx). 없으면 예전처럼 [전체] + 그룹 칩
export function GroupChips({ c, kind = 'channel', label, groups, rooms, selected, onSelect, kinds = null, kindValue = '', onKind = null }) {
  const [menu, setMenu] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const close = () => setMenu(null);
  const edit = (fields) => { const g = menu; if (!g) return; close(); c.go('chatGroup', { fields, groupId: g.id, kind }); }; // 닫히는 동안(menu 가 null)에는 무시
  return (
    <>
      <div className="chat-chips" role="group" aria-label={label || `${KIND_NAME[kind]} 거르기`}>
        {kinds ? kinds.map((k) => (
          <button key={k.id} type="button" className={`chat-chip${kindValue === k.id ? ' on' : ''}`} aria-pressed={kindValue === k.id} onClick={() => { haptic('select'); onKind?.(k.id); }}>
            <span className="chat-chip-name">{k.label}</span>{k.n ? <ChipCount n={k.n} /> : null}
          </button>
        )) : <button type="button" className={`chat-chip${selected === ALL_GROUP ? ' on' : ''}`} aria-pressed={selected === ALL_GROUP} onClick={() => { haptic('select'); onSelect(ALL_GROUP); }}>{ALL_GROUP}</button>}
        {groups.map((g) => <Chip key={g.id} g={g} on={selected === g.id} n={groupUnread(rooms, g)} onSelect={onSelect} onMenu={setMenu} />)}
        <button type="button" className="chat-chip add" aria-label="즐겨찾는 그룹 만들기" onClick={() => { haptic('tap'); c.go('chatGroup', { fields: 'both', kind }); }}><Icon.Plus size={16} /></button>
      </div>
      <Sheet open={!!menu} onClose={close} title={menu?.name || '그룹'}>
        <SheetAction icon="Edit" onClick={() => edit('name')}>이름 바꾸기</SheetAction>
        <SheetAction icon="CheckAll" onClick={() => edit('rooms')}>{KIND_NAME[kind]} 선택</SheetAction>
        <SheetAction icon="Trash" danger onClick={() => { if (!menu) return; setConfirm(menu); close(); }}>그룹 지우기</SheetAction>
      </Sheet>
      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `‘${confirm.name}’ 그룹을 지울까요?` : ''}>
        {/* 다른 종류의 방도 든 그룹은 이 탭의 방만 빼서 다른 탭에는 그룹이 남아요 */}
        <p className="sheet-note">{confirm && hasOtherKind(c.shared.chatGroups.find((x) => x.id === confirm.id), c.rooms, kind) ? `${KIND_NAME[kind]}만 그룹에서 빠지고, ${OTHER_LIST[kind]}의 ‘${confirm.name}’ 그룹은 그대로 남아요.` : `${KIND_TOPIC[kind]} 그대로 남아요.`}</p>
        <Busy className="sheet-item danger strong" onClick={async () => {
          const g = confirm;
          if (!g) return; // 닫히는 동안 다시 눌린 경우
          setConfirm(null);
          if (selected === g.id) onSelect(ALL_GROUP);
          await c.setShared('chatGroups', removeKindFromGroup(c.shared.chatGroups, g.id, c.rooms, kind));
        }}><Icon.Trash size={20} /><span>지우기</span></Busy>
      </Sheet>
    </>
  );
}

/** 방 줄을 길게 눌렀을 때: 그룹에 넣기·빼기, 새 그룹 만들기(그 탭의 종류로). groups: 그 탭에 보이는 그룹만(다른 탭 전용 그룹에는 넣지 않게), 저장은 전체 그룹에 해요. */
export function RoomGroupSheet({ c, kind = 'channel', groups, room, onClose }) {
  return (
    <Sheet open={!!room} onClose={onClose} title={room ? `${room.title} · 그룹에 넣기` : '그룹에 넣기'}>
      {room ? groups.map((g) => {
        const on = g.roomIds.includes(room.id);
        return <SheetAction key={g.id} icon={on ? 'Check' : null} onClick={() => { if (!room) return; onClose(); c.setShared('chatGroups', toggleRoomInGroup(c.shared.chatGroups, g.id, room.id)); }}>{on ? `${g.name} (넣음)` : g.name}</SheetAction>;
      }) : null}
      <SheetAction icon="Plus" onClick={() => { if (!room) return; const id = room.id; onClose(); c.go('chatGroup', { fields: 'both', roomId: id, kind }); }}>새 그룹 만들기…</SheetAction>
    </Sheet>
  );
}

/** 그룹 만들기·이름 바꾸기·방 고르기. fields: 'both'(새 그룹) · 'name' · 'rooms'. kind: 고를 방의 종류(그 탭의 종류만 고름) */
export function GroupEdit({ c, fields = 'both', groupId = null, roomId = null, kind = 'channel' }) {
  const groups = c.shared.chatGroups;
  const group = groups.find((g) => g.id === groupId) || null;
  const noun = KIND_NAME[kind];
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
  const title = fields === 'both' ? '즐겨찾는 그룹 만들기' : fields === 'name' ? '그룹 이름 바꾸기' : `‘${group?.name || ''}’에 넣을 ${noun}`;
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
  if (fields !== 'both' && !group) return <div className="screen"><Header title="그룹" onBack={c.back} /></div>;
  return (
    <div className="screen">
      <Header title={title} onBack={c.back} />
      <div className="scroll list-scroll new-chat">
        {withName ? (
          <label className="field new-chat-title">
            <span className="field-label">그룹 이름</span>
            <input value={name} maxLength={GROUP_NAME_MAX} autoFocus={fields !== 'rooms'} placeholder="예: 우리 팀" onChange={(e) => setName(e.target.value)} aria-invalid={touched && !!problem} />
            {touched && problem ? <span className="field-hint bad" role="alert">{problem}</span> : null}
          </label>
        ) : null}
        {withRooms ? (
          <>
            {joined.length > 8 ? <SearchField value={q} onChange={setQ} placeholder={`${noun} 이름 검색`} /> : null}
            <ul className="rows pick-rows" aria-label={`그룹에 넣을 ${noun}`}>
              {list.map((r) => (
                <li key={r.id} className="pick-li">
                  <button type="button" className="pick-body wide" role="checkbox" aria-checked={ids.has(r.id)} onClick={() => toggle(r.id)}>
                    <span className="person-main"><span className="person-name">{r.title}</span></span>
                    <span className={`check${ids.has(r.id) ? ' on' : ''}`} aria-hidden="true">{ids.has(r.id) ? <Icon.Check size={14} sw={2.6} /> : null}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!list.length ? <p className="dock-hint">{key ? `‘${q.trim()}’에 맞는 ${KIND_SUBJ[kind]} 없어요.` : kind === 'dm' ? '다이렉트 메시지가 없어요.' : '참여한 채널이 없어요.'}</p> : null}
          </>
        ) : null}
      </div>
      <div className="dock-action">
        <Busy className="btn primary big wide" disabled={withName && !name.trim()} onClick={save}>{fields === 'both' ? '만들기' : '저장'}</Busy>
      </div>
    </div>
  );
}

// 칩 숫자: 그린 뒤 바뀔 때만 톡 나타납니다(parts.jsx 의 useTick).
function ChipCount({ n }) {
  const tick = useTick(n);
  return <span key={tick ? n : 'n'} className={`chat-chip-count${tick ? ' tick' : ''}`}>{n > 99 ? '99+' : n}</span>;
}
