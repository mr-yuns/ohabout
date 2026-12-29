// 협의 요청(선택지로 묻는 질문)을 그릴 때 Mac 과 폰이 함께 쓰는 것.
import { consultOptionLine } from '../../electron/consult.mjs';
import { activityPlainText } from '../../core/activityRequest.mjs';
import { plainPreview } from '../../core/notificationPreview.mjs';

/** 이 글이 선택지가 있는 협의 요청이면 그 내용(없거나 아직 읽지 못했으면 null). */
export function consultOf(m) {
  const c = m?.kind === 'question' && !m.deleted ? m.meta?.consult : null;
  return c && typeof c === 'object' && Array.isArray(c.options) && c.options.length ? c : null;
}

/** 협의 글에서 선택지 줄을 뺀 글: 선택지는 고르는 칸이 보여 주므로 같은 글을 두 번 보이지 않게. 사람이 고쳐 모양이 달라진 글은 그대로 둬요. */
export function consultLead(m) {
  const c = consultOf(m);
  const body = String(m?.body || '');
  if (!c) return body;
  const tail = `\n${c.options.map(consultOptionLine).join('\n')}`;
  return body.endsWith(tail) ? body.slice(0, -tail.length) : body;
}

/**
 * 판정 카드·판정 기록에 보일 "무엇을 물었는지" 한 줄: 질문 글의 첫 줄(선택지 줄은 뺌). 질문이 화면에 없거나(옛 글) 읽지 못했으면 빈 값.
 * 카드 제목(meta.title)은 답의 첫 줄이라, 빠른 판정에서는 사유와 같은 글이 두 번 보이고 물은 것이 안 보였어요(MA4b-13, DM-99).
 */
export function askedLine(question, t) {
  if (!question || question.kind !== 'question' || question.deleted || question.locked) return '';
  return leadLine(consultLead(question), t, 80);
}
/** 글의 첫 줄(서식 표시는 빼고). 길면 max 자에서 자르고 … */
const leadLine = (body, t, max) => {
  const line = plainPreview(activityPlainText(String(body || ''), t)).split('\n').map((l) => l.replace(/^[#>\-*\s]+/, '').trim()).find(Boolean) || '';
  return line.length > max ? `${line.slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : line;
};
/** 판정 카드에 미리 보일 답 한 줄. 지웠거나 읽지 못한 답이면 빈 값 */
export const answerLead = (m, t) => (m && !m.deleted && !m.locked ? leadLine(m.body, t, 60) : '');
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** 답의 제목이 사유와 같은 글인지(사유의 첫 줄을 자른 것이면 같은 글). */
export const sameAnswer = (title, note) => !!flat(note) && flat(note).startsWith(flat(title).replace(/…$/, ''));

/** 저장된 제목이 답의 첫 줄을 자른 것이면 …를 붙여요(옛 글의 제목은 60자에서 … 없이 잘려 있음). */
export const cutTitle = (title, body) => {
  const line = String(body || '').split('\n')[0].trim(), short = String(title || '').trim();
  return short.length >= 58 && line.length > short.length && line.startsWith(short) ? `${short}…` : title;
};

/** 고른 답('A'·'B'·'C'·'other'). 판정 기록(server questionDecisions)의 요청 글에서 찾고, 화면에 없으면 빈 값. */
export function consultChoice(requestId, { getMsg, decisionOf } = {}) {
  if (!requestId) return '';
  return getMsg?.(requestId)?.decision?.choice || decisionOf?.(requestId)?.meta?.choice || '';
}

/** 답을 보내다 거절당했을 때의 안내 글 키. */
export function consultAnswerErrorKey(e) {
  if (e?.code === 'question_changed' || e?.code === 'consult_changed') return 'flow.consult.changed';
  if (e?.code === 'consult_not_target' || e?.code === 'decided' || e?.code === 'stale_consult') return 'flow.consult.closed';
  return 'flow.consult.answerFailed';
}
