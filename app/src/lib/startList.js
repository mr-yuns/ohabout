// 시작 목록(Mac, components/Onboarding.jsx StartList)에서 이미 이룬 항목을 찾아요(U-019).
// 번호는 START_TASKS 와 같아요: 0 채널 만들기 · 1 사람 초대 · 2 @봇 부르기 · 3 에이전트에게 맡기기.
// - 0: 참여한 채널(다이렉트 메시지·보관 제외)이 있음
// - 1: 그런 채널 중 구성원이 2명 이상인 곳이 있음
// - 2: 채널의 마지막 글이 봇 답이거나(서비스 봇 글 제외), 보고 있는 대화에 내가 봇을 부른 글이 있음
// 3(맡기기)은 이 계산으로 알 수 없어 사람이 체크하거나 [해 보기]로 채워요.
// 시험: test/macShellUnify.test.mjs
export const START_COUNT = 4;

export function startAchieved({ rooms = [], messages = [], userId = null } = {}) {
  const channels = rooms.filter((r) => r && !r.dm && !r.archived && r.joined !== false);
  const out = [];
  if (channels.length) out.push(0);
  if (channels.some((r) => (r.memberCount || 0) >= 2)) out.push(1);
  const botReplied = channels.some((r) => r.last?.authorIsAi && !r.last?.svcName);
  const iCalled = userId != null && messages.some((m) => m?.authorId === userId && (m.meta?.aiMentions || []).length > 0);
  if (botReplied || iCalled) out.push(2);
  return out;
}

/** 저장된 체크(done)에 이룬 항목을 더한 새 목록 값. 바뀐 것이 없으면 null. 넷이 다 차면 접어요(folded). */
export function startListPatch(list, achieved) {
  const done = list?.done || [];
  const add = achieved.filter((i) => !done.includes(i));
  if (!add.length) return null;
  const next = [...done, ...add];
  return { ...list, done: next, folded: next.length >= START_COUNT ? true : !!list?.folded };
}
