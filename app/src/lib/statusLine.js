// 입력칸 위 상태 줄(Mac StatusLine.jsx·폰 RoomScreen 의 status-line)에 모으는 것들.
// 메시지 목록 안에 생겼다 없어지는 줄을 두지 않으려고, 지나가는 상태(입력 중·에이전트 진행·봇끼리 대화·봇 답변 대기/준비)는 모두 이 한 줄에 모아요.
// 한 줄은 늘 같은 높이로 자리를 잡아 두므로, 상태가 생기거나 없어져도 목록 높이·스크롤 자리가 그대로예요.

// 입력 중 표시에 보일 사람 이름: 이벤트에 실린 글자가 아니라 방 구성원 목록(사용자 번호로 찾음)의 이름. 나와 이 방 구성원이 아닌 사람은 빼요.
export function typingNames(typing, members, meId) {
  const list = Array.isArray(members) ? members : [];
  return (typing || [])
    .filter((x) => x.userId !== meId && list.some((m) => m.userId === x.userId))
    .map((x) => String(list.find((m) => m.userId === x.userId).name || '').normalize('NFC'));
}

// 봇 호출 가운데 지금 진행 중인 것(답변 대기·준비 중). 이 상태는 글 아래 줄 대신 상태 줄에 보여요.
export const LIVE_CALL_STATES = new Set(['pending', 'working']);
export const isLiveCall = (state) => LIVE_CALL_STATES.has(state);

/**
 * 불러온 글에서 진행 중인 봇 호출을 봇마다 하나씩(가장 나중 글 기준).
 * memberOf(id) 로 봇 주인 구성원 줄을 찾고, offline(member) 이 참이면 빼요(봇 연결 대기는 글 아래에 따로 오래 남는 줄이라).
 * @returns {{ id: number, state: string, member: object|null, messageId: number }[]}
 */
export function liveBotCalls(messages, memberOf, offline) {
  const out = new Map();
  for (const m of messages || []) {
    const states = m?.meta?.aiMentionStates;
    if (!states || m.pending || m.deleted) continue;
    for (const id of m.meta.aiMentions || []) {
      if (!isLiveCall(states[id])) continue;
      const member = memberOf(id) || null;
      if (offline(member)) continue;
      out.delete(id);
      out.set(id, { id, state: states[id], member, messageId: m.id });
    }
  }
  return [...out.values()];
}

// 상태 줄의 글: 항목을 " · " 로 이어 한 줄로(넘치면 화면에서 말줄임, 전체 글은 title 로).
export const statusText = (items) => items.map((x) => x.text).filter(Boolean).join(' · ');
