import { answerOf, failureOf, questionTargets } from './flow.mjs';
import { threadPages } from './threadReplies.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

// 구형 서버에서는 조회를 시작한 시점의 최신 글까지만 순회합니다.
async function* legacyActivity(request, roomId, ids) {
  const room = `/api/rooms/${roomId}`;
  const questions = [];
  for (const id of ids) {
    try {
      const { message } = await request('GET', `${room}/messages/${id}`);
      if (message?.id !== id) throw localError(t('main.questionActivity.couldntCheckWaitingQuestions'));
      questions.push(message);
    } catch (e) {
      if (e.code !== 'no_message') throw e;
    }
  }
  yield { questions, messages: [] };
  if (!questions.some(q => !q.deleted)) return;
  let cursor = Math.min(...ids), end;
  for (;;) {
    const page = await request('GET', `${room}?after=${cursor}`);
    if (!Array.isArray(page?.messages)) throw localError(t('main.questionActivity.couldntCheckAnswersQuestion'));
    if (page.hasNewer && end === undefined) {
      const latest = await request('GET', `${room}?latest=1&limit=1`);
      end = latest?.messages?.at(-1)?.id;
      if (!Number.isSafeInteger(end)) throw localError(t('main.questionActivity.couldntCheckRecentMessages'));
    }
    yield { messages: page.messages.filter(m => end === undefined || m.id <= end) };
    if (!page.hasNewer) break;
    const next = page.messages.at(-1)?.id;
    if (!Number.isSafeInteger(next) || next <= cursor) throw localError(t('main.questionActivity.couldntLoadNextMessages'));
    if (next >= end) break;
    cursor = next;
  }
  for (const q of questions) {
    if (q.deleted || !q.thread?.count) continue;
    for await (const page of threadPages(request, roomId, q.id)) yield { messages: page.replies };
  }
}

async function* activityPages(request, roomId, ids) {
  const path = `/api/rooms/${roomId}/question-activity?ids=${ids.join(',')}&limit=80`;
  let before;
  for (;;) {
    let page;
    try {
      page = await request('GET', before === undefined ? path : `${path}&before=${before}`);
    } catch (e) {
      if (before !== undefined || e.code !== 'not_found') throw e;
      yield* legacyActivity(request, roomId, ids);
      return;
    }
    if (!Array.isArray(page?.questions) || !Array.isArray(page.messages)) throw localError(t('main.questionActivity.couldntReadAnswersQuestion'));
    yield page;
    if (!page.hasMore) return;
    const next = page.messages[0]?.id;
    if (!Number.isSafeInteger(next) || next <= 0 || (before !== undefined && next >= before)) throw localError(t('main.questionActivity.couldntLoadEarlierAnswers'));
    before = next;
  }
}

export async function readQuestionActivity(request, roomId, questionIds, meId) {
  const ids = [...new Set(questionIds)];
  let version;
  const byQuestion = new Map(ids.map(id => [id, { question: null, replies: new Map() }]));
  const targets = new Map();
  for await (const page of ids.length ? activityPages(request, roomId, ids) : []) {
    if (page.answerVersion) {
      if (version && version !== page.answerVersion) throw Object.assign(localError(t('main.questionActivity.teamsAnswersChangedWhile')), {code:'answer_changed'});
      version = page.answerVersion;
    }
    if (page.questions) {
      const visible = new Map(page.questions.filter(q => q.kind === 'question').map(q => [q.id, q]));
      for (const [id, entry] of byQuestion) {
        entry.question = visible.get(id) || null;
        targets.set(id, entry.question && !entry.question.deleted && !entry.question.locked ? questionTargets(entry.question) : []);
        if (!targets.get(id).length) entry.replies.clear();
      }
    }
    for (const m of page.messages) {
      const id = answerOf(m, targets, meId) || failureOf(m, targets, meId);
      if (id) byQuestion.get(id).replies.set(m.id, m);
    }
  }
  let count = 0, last = 0, failedAt = 0;
  const answers = [];
  for (const [id, entry] of byQuestion) {
    const replies = [];
    for (const m of entry.replies.values()) {
      if (answerOf(m, targets, meId) === id) { replies.push(m); last = Math.max(last, m.id); }
      else if (failureOf(m, targets, meId)) failedAt = Math.max(failedAt, m.id);
    }
    replies.sort((a, b) => a.id - b.id);
    count += replies.length;
    answers.push({ question: entry.question, replies });
  }
  return { answers, count, last, failedAt, ...(version ? {version} : {}) };
}
