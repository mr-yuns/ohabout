// 이 창에서 고친 칸만 담습니다. AI 원안이나 서버 기록은 바꾸지 않습니다.
export function editReviewField(rooms, roomId, entry, field, value) {
  const edits = rooms.get(roomId) ?? new Map();
  const draft = { ...edits.get(entry.id), [field]: value };
  if (value === (entry[field] ?? '')) delete draft[field];
  if (Object.keys(draft).length) {
    edits.set(entry.id, draft);
    rooms.set(roomId, edits);
  } else {
    edits.delete(entry.id);
    if (!edits.size) rooms.delete(roomId);
  }
  return draft;
}

// 폰이 담은 고친 글(room.answerEdit 뒤 주 창에 오는 ai:reviewDraft)을 창의 맵에 옮겨요. draft 가 비면 그 답의 고친 글을 지워요.
export function putReviewDraft(rooms, roomId, entryId, draft) {
  const edits = rooms.get(roomId) ?? new Map();
  if (draft && Object.keys(draft).length) {
    edits.set(entryId, draft);
    rooms.set(roomId, edits);
  } else {
    edits.delete(entryId);
    if (!edits.size) rooms.delete(roomId);
  }
}

// 보이는 답 카드에 폰이 고친 글을 얹어요. 지금 치고 있는 칸(typing)은 내 글을 그대로 두고, 그 칸의 폰 글은 later 로 남겨
// 칸을 떠날 때(그사이 더 치지 않았으면) 얹어요. 나중에 친 쪽이 보관소에도 남으니(Mac 은 글자마다 ai:reviewEdit) 화면도 같은 글이 돼요.
export function remoteReviewDraft(local, remote, typing = '') {
  const draft = {};
  for (const f of ['share', 'sources']) {
    const v = f === typing ? local?.[f] : remote?.[f];
    if (typeof v === 'string') draft[f] = v;
  }
  return { draft: Object.keys(draft).length ? draft : undefined, later: typing && remote?.[typing] !== local?.[typing] ? { field: typing, value: remote?.[typing] } : null };
}

// 고친 글의 한 칸만 바꾼 새 값(value 가 글이 아니면 그 칸은 원안으로). 남은 칸이 없으면 undefined
export function withReviewField(draft, field, value) {
  const next = { ...draft };
  if (typeof value === 'string') next[field] = value;
  else delete next[field];
  return Object.keys(next).length ? next : undefined;
}

// 메인 프로세스의 현재 로그인에만 존재합니다. 방 별도 창의 편집은 같은 방의 주 창 편집과 구별합니다.
export class ReviewDraftMemory {
  main = new Map();
  popouts = new Map();

  edit(popoutRoom, roomId, entry, field, value) {
    if (entry.status !== 'pending' || entry.type !== 'answer' || (popoutRoom && popoutRoom !== roomId)) return;
    editReviewField(popoutRoom ? this.popouts : this.main, roomId, entry, field, value);
  }

  restore(popoutRoom) {
    const rooms = popoutRoom ? this.popouts : this.main;
    return Array.from(rooms)
      .filter(([roomId]) => !popoutRoom || roomId === popoutRoom)
      .map(([roomId, edits]) => [roomId, [...edits]]);
  }

  drop(roomId, entryId) {
    for (const rooms of [this.main, this.popouts]) {
      if (roomId == null) rooms.clear();
      else if (entryId == null) rooms.delete(roomId);
      else {
        const edits = rooms.get(roomId);
        edits?.delete(entryId);
        if (!edits?.size) rooms.delete(roomId);
      }
    }
  }
}
