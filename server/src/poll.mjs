// 투표(#11)의 모양 확인과 옛 앱용 본문. 잠그기 계층(content.mjs)과 화면(Poll.jsx)이 같이 씁니다(암호 계산 없음).
// 이 파일의 사본이 server/src/poll.mjs와 server/test/support/poll.mjs에 있습니다. 고치면 함께 맞춥니다.
import { koT } from './i18n/index.mjs';

export const POLL_OPTIONS_MAX = 10; // 투표 선택지 수 상한(server.js 의 POLL_OPTIONS_MAX 와 같은 값)
export const POLL_QUESTION_MAX = 200; // 투표 질문 글자 수
export const POLL_OPTION_MAX = 80; // 선택지 하나의 글자 수

/** 투표 모양을 확인합니다. 문제가 있으면 안내 문구, 없으면 null. */
export function pollIssue(poll, { fresh = false, now = Date.now() } = {}) {
  if (!poll || typeof poll !== 'object' || Array.isArray(poll)) return { key: 'core.poll.invalid' };
  const question = String(poll.question ?? '').trim();
  if (!question) return { key: 'core.poll.questionEmpty' };
  if (question.length > POLL_QUESTION_MAX) return { key: 'core.poll.questionMax', params: { max: POLL_QUESTION_MAX } };
  const options = Array.isArray(poll.options) ? poll.options.map((o) => String(o ?? '').trim()).filter(Boolean) : [];
  if (options.length < 2) return { key: 'core.poll.optionsMin' };
  if (options.length > POLL_OPTIONS_MAX) return { key: 'core.poll.optionsMax', params: { max: POLL_OPTIONS_MAX } };
  if (options.some((o) => o.length > POLL_OPTION_MAX)) return { key: 'core.poll.optionMax', params: { max: POLL_OPTION_MAX } };
  if (new Set(options).size !== options.length) return { key: 'core.poll.dupOption' };
  if (poll.closesAt !== undefined) {
    const deadline = pollDeadline(poll.closesAt);
    if (!deadline) return { key: 'core.poll.deadlineInvalid' };
    if (fresh && Date.parse(deadline) <= now) return { key: 'core.poll.deadlineFuture' };
  }
  return null;
}

/** 안내 문구(t 로 그림, 기본은 한국어). 문제가 없으면 null. 던지는 쪽은 pollIssue 의 key·params 를 오류에 싣습니다. */
export function pollProblem(poll, opts, t = koT) {
  const issue = pollIssue(poll, opts);
  return issue ? t(issue.key, issue.params) : null;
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
// hangul-ok-start: 옛 앱·찾기가 읽는 본문(기기를 떠나는 글이라 한국어를 지킴)
export const pollText = (poll) => [
  `📊 투표: ${poll.question}`, ...poll.options.map((o, i) => `${i + 1}. ${o}`),
  ...(poll.closesAt ? [`마감: ${new Date(poll.closesAt).toLocaleString('ko-KR', { timeZoneName: 'short' })}`] : []),
].join('\n');
// hangul-ok-end
