// 요청 시작 시점의 스레드를 순회합니다. 응답에 방향 표지가 없는 구형 서버에서는 한 번만 읽습니다.
export async function* threadPages(request, roomId, rootId, { newestFirst = false } = {}) {
  const path = `/api/rooms/${roomId}/threads/${rootId}`;
  let cursor = null;
  let end;
  for (;;) {
    const suffix = cursor === null ? (newestFirst ? '?latest=1&limit=80' : '')
      : `?${newestFirst ? 'before' : 'after'}=${cursor}&limit=${newestFirst ? 80 : 500}`;
    const page = await request('GET', path + suffix);
    if (!Array.isArray(page?.replies)) throw new Error('스레드 답글을 불러오지 못했어요.');
    let previous = newestFirst ? 0 : cursor || 0;
    for (const reply of page.replies) {
      if (!Number.isSafeInteger(reply.id) || reply.id <= previous || (newestFirst && cursor !== null && reply.id >= cursor)) {
        throw new Error('답글을 이어서 불러오지 못했어요.');
      }
      previous = reply.id;
    }
    const more = newestFirst ? page.hasMore : page.hasNewer;
    if (more && !page.replies.length) throw new Error('다음 답글을 불러오지 못했어요.');
    if (cursor === null) end = page.root?.thread?.lastId;
    yield page;
    cursor = newestFirst ? page.replies[0]?.id : page.replies.at(-1)?.id;
    if (!more || (!newestFirst && Number.isSafeInteger(end) && cursor >= end)) return;
  }
}
