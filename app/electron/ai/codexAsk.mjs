// Codex 가 답을 기다리지 않고 묻는 질문(request_user_input_async, 0.180.0 core/src/tools/handlers/request_user_input_async.rs).
// 따로 물어 오는 요청(item/tool/requestUserInput)이 아니라 답 글 모양으로 와요: agentMessage { delivery: 'async', questions: [{ title, options: [글] | null }], text: 질문과 보기를 이은 글 }.
// 답을 돌려줄 자리가 없어서, 사람의 다음 말로 보내요(도는 차례면 turn/steer, 끝났으면 다음 차례).

import { createHash, randomUUID } from 'node:crypto';

const Q_MAX = 20, OPTIONS_MAX = 30, TITLE_MAX = 2000, LABEL_MAX = 200; // 질문 카드가 자르지 않고 보일 수 있는 만큼(main.mjs askChoice)
const text = (v, max) => typeof v === 'string' && !!v.trim() && v.length <= max;

/** 답을 기다리지 않는 글인지(질문, 또는 모델이 도중에 전하는 말) */
export const isAsync = (item) => item?.type === 'agentMessage' && !!item.delivery;

/** 그 글의 질문들 → 질문 카드의 모양. 아는 모양이 아니거나 카드가 잘라야 하면 null(글로 보임) */
export function asyncQuestions(item) {
  const list = isAsync(item) && Array.isArray(item.questions) ? item.questions : [];
  if (!list.length || list.length > Q_MAX) return null;
  const out = [];
  for (const [i, q] of list.entries()) {
    const options = q?.options ?? [];
    if (!text(q?.title, TITLE_MAX) || !Array.isArray(options) || options.length > OPTIONS_MAX || new Set(options).size !== options.length || !options.every((o) => text(o, LABEL_MAX))) return null;
    out.push({ id: `${item.id}:${i}`, header: '', question: q.title, options: options.map((label) => ({ label, description: '' })) });
  }
  return out;
}

// 사람이 보낸 말의 번호(turn/start·turn/steer 의 clientUserMessageId). Codex 가 그 말의 clientId 로 기록에 남겨요.
// 비밀 값을 가려 남긴 답에는 표시를 붙여, 다시 열거나 갈라 내거나 채널과 홈을 오가도 어느 말인지 알고 가려요. 값은 어디에도 따로 적지 않아요
// 질문 카드의 답이면 어느 질문의 것인지도 붙여요(answerTag): 직접 쓴 답은 글만 보고는 답인지 다음 말인지 알 수 없어요. ask: 그 카드의 첫 질문 번호(asyncQuestions 의 id)
const MASKED = 'ohabout-masked-', ANSWER = 'ohabout-answer-';
const NO = /^ohabout-(?:masked|answer)-([\da-f]{8})-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
export const askTag = (id) => createHash('sha256').update(String(id)).digest('hex').slice(0, 8);
export const messageNo = (masked = false, ask = '') => `${masked ? MASKED : ask ? ANSWER : ''}${ask ? `${askTag(ask)}-` : ''}${randomUUID()}`;
/** 그 말이 답한 질문의 표시(askTag). 카드의 답이 아니거나 모르면 '' */
export const answerTag = (item) => NO.exec(typeof item?.clientId === 'string' ? item.clientId : '')?.[1] || '';
/** 앱이 비밀 값을 가려 남긴 답인지(Codex 기록의 userMessage) */
export const isMasked = (item) => typeof item?.clientId === 'string' && item.clientId.startsWith(MASKED);

/** 고른 답 { 질문 id: 글 } → 보낼 말. 여럿이면 질문의 차례대로 번호를 붙여요 */
export function answersText(questions, answers) {
  const said = (questions || []).map((q) => String(answers?.[q.id] ?? '').trim());
  return said.length === 1 ? said[0] : said.flatMap((a, i) => (a ? [`${i + 1}. ${a}`] : [])).join('\n');
}

/** 그 뒤에 온 내 말 → 질문마다의 답(지난 기록). answersText 의 거꾸로. 답인지 알 수 없으면 null(그 말은 바로 아래에 그대로 보여요) */
export function answersOf(questions, said) {
  const body = String(said ?? '').trim();
  if (!body) return null;
  if (questions.length === 1) return !questions[0].options.length || questions[0].options.some((o) => o.label === body) ? { [questions[0].id]: body } : null;
  const out = {};
  let at = -1;
  for (const line of body.split('\n')) {
    const m = /^(\d{1,2})\. (.*)$/.exec(line), n = m ? Number(m[1]) - 1 : -1;
    if (n > at && questions[n]) out[questions[at = n].id] = m[2];
    else if (at < 0) return null;
    else out[questions[at].id] += `\n${line}`;
  }
  return out;
}
