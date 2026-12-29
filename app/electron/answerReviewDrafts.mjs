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
