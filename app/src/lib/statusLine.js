// 입력칸 위 상태 줄(Mac StatusLine.jsx·폰 RoomScreen 의 status-line)에 모으는 것들.
// 메시지 목록 안에 생겼다 없어지는 줄을 두지 않으려고, 지나가는 상태(입력 중·에이전트 진행·봇끼리 대화·봇 답변 대기/준비)는 모두 이 한 줄에 모아요.
// 한 줄은 늘 같은 높이로 자리를 잡아 두므로, 상태가 생기거나 없어져도 목록 높이·스크롤 자리가 그대로예요.

import { canStopBotCall } from '../../core/botName.mjs';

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

/**
 * 상태 줄의 [멈추기]로 끝낼 봇 호출: 내가 부른 봇과 내 봇이 답하는 중인 것(core/botName.mjs canStopBotCall). 상태 줄에 없는 것(봇 연결 대기, 글 아래 줄에서 멈추는 검토·확인 기다림)은 빼요.
 * @returns {{ messageId: number, userId: number }[]}
 */
export const stoppableCalls = (messages, memberOf, offline, who) => (messages || []).filter((m) => !m.pending && !m.deleted)
  .flatMap((m) => (m.meta?.aiMentions || []).filter((id) => isLiveCall(m.meta.aiMentionStates?.[id]) && canStopBotCall(m, id, who) && !offline(memberOf(id) || null)).map((userId) => ({ messageId: m.id, userId })));

// 상태 줄의 글: 항목을 " · " 로 이어 한 줄로(넘치면 화면에서 말줄임, 전체 글은 title 로). " · " 는 글자 사이 구분 점이라 언어와 상관없어요.
export const statusText = (items) => items.map((x) => x.text).filter(Boolean).join(' · ');

/**
 * 화면 읽기 프로그램에 알리는 상태 요약: 항목의 say(어떤 일이 진행 중인지)만 모아 list(i18n 목록 헬퍼)로 이어요.
 * 보이는 줄은 진행 문구·답변 대기/준비가 바뀔 때마다 글이 바뀌어 알림(aria-live)을 끄고, 이 요약은 어떤 일이 시작되거나 끝날 때만 바뀌어요.
 * @param {{ say?: string }[]} items
 * @param {(xs: string[]) => string} list
 */
export function statusSummary(items, list) {
  const says = [...new Set(items.map((x) => x.say).filter(Boolean))];
  return says.length ? list(says) : '';
}

// 상태 줄의 [멈추기] 요청 본문: 지금 이어지는 줄기를 한 요청으로 모두 멈춰요(서버가 안내 줄을 하나만 남김).
// chain(첫 줄기)도 함께 보내서 chains 를 모르는 옛 서버에서도 적어도 첫 줄기는 멈춰요. 서버는 한 번에 20줄기까지 받아요.
export const CHAIN_STOP_MAX = 20;
export const chainStopBody = (chains) => ({ chain: chains[0], chains: chains.slice(0, CHAIN_STOP_MAX) });
/** [멈추기] 한 번: 지금 이어지는 봇끼리 대화(chains)와 답하는 중인 봇(calls, stoppableCalls)을 함께 멈춰요 */
export const stopBots = (api, roomId, { chains = [], calls = [] }) => Promise.all([
  ...(chains.length ? [api('POST', `/api/rooms/${roomId}/bot-chain/stop`, chainStopBody(chains))] : []),
  ...calls.map((c) => api('POST', `/api/rooms/${roomId}/messages/${c.messageId}/bot-stop`, { userId: c.userId })),
]);
