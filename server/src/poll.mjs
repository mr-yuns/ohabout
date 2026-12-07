// 투표(#11)의 모양 확인과 옛 앱용 본문. 잠그기 계층(content.mjs)과 화면(Poll.jsx)이 같이 씁니다(암호 계산 없음).
// 이 파일의 사본이 server/src/poll.mjs와 server/test/support/poll.mjs에 있습니다. 고치면 함께 맞춥니다.
export const POLL_OPTIONS_MAX = 10; // 투표 선택지 수 상한(server.js 의 POLL_OPTIONS_MAX 와 같은 값)
export const POLL_QUESTION_MAX = 200; // 투표 질문 글자 수
export const POLL_OPTION_MAX = 80; // 선택지 하나의 글자 수

/** 투표 모양을 확인합니다. 문제가 있으면 안내 문구, 없으면 null. */
export function pollProblem(poll, { fresh = false, now = Date.now() } = {}) {
  if (!poll || typeof poll !== 'object' || Array.isArray(poll)) return '투표 내용을 확인해 주세요.';
  const question = String(poll.question ?? '').trim();
  if (!question) return '투표 질문을 입력해 주세요.';
  if (question.length > POLL_QUESTION_MAX) return `투표 질문은 ${POLL_QUESTION_MAX}자까지 입력할 수 있어요.`;
  const options = Array.isArray(poll.options) ? poll.options.map((o) => String(o ?? '').trim()).filter(Boolean) : [];
  if (options.length < 2) return '선택지를 2개 이상 입력해 주세요.';
  if (options.length > POLL_OPTIONS_MAX) return `선택지는 ${POLL_OPTIONS_MAX}개까지 만들 수 있어요.`;
  if (options.some((o) => o.length > POLL_OPTION_MAX)) return `선택지는 ${POLL_OPTION_MAX}자까지 입력할 수 있어요.`;
  if (new Set(options).size !== options.length) return '같은 선택지가 있어요.';
  if (poll.closesAt !== undefined) {
    const deadline = pollDeadline(poll.closesAt);
    if (!deadline) return '마감 날짜와 시간을 확인해 주세요.';
    if (fresh && Date.parse(deadline) <= now) return '마감 시간은 지금보다 뒤로 정해 주세요.';
  }
  return null;
}
/** 확인을 거친 투표를 잠글 모양으로 다듬습니다. */
export const cleanPoll = (poll) => ({
  question: String(poll.question).trim(),
  options: poll.options.map((o) => String(o ?? '').trim()).filter(Boolean),
  ...(poll.multi === true ? { multi: true } : {}),
  ...(poll.closesAt !== undefined ? { closesAt: pollDeadline(poll.closesAt) } : {}),
});
/** 시간대가 빠진 시각·없는 날짜는 받지 않고 UTC ISO 시각으로 맞춥니다. */
export function pollDeadline(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  const iso = new Date(at).toISOString();
  return iso.slice(0, 19) === value.slice(0, 19) ? iso : null;
}
/** 마감 시각과 같은 순간부터 투표·변경·취소를 모두 막습니다. */
export const pollIsClosed = (poll, now = Date.now()) => !!poll?.closedAt || (!!poll?.closesAt && Date.parse(poll.closesAt) <= now);
/** 투표를 모르는 앱(옛 Mac 앱·폰)과 찾기에 보이는 본문 */
export const pollText = (poll) => [
  `📊 투표: ${poll.question}`, ...poll.options.map((o, i) => `${i + 1}. ${o}`),
  ...(poll.closesAt ? [`마감: ${new Date(poll.closesAt).toLocaleString('ko-KR', { timeZoneName: 'short' })}`] : []),
].join('\n');
