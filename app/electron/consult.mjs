// Consult requests (the asker's AI cannot decide and asks the stage's decider to choose among 2-3 options).
// Pure rules shared by the main process (runner) and the screen. No Electron imports.
// Nothing here picks an option or decides on someone's behalf: a status never turns into "answered" from time, and the
// target is only a suggestion the asker can change.
// app/core/content.mjs has its own copy of the shape check (it is copied to the server tests and cannot import this file):
// keep the limits below equal to those in consultShape there.
import { roleKey } from './stageRoles.mjs';

export const CONSULT_OPTIONS_MIN = 2;
export const CONSULT_OPTIONS_MAX = 3;
export const ISSUE_MAX = 300;
export const WHY_MAX = 300;
export const OPTION_TEXT_MAX = 200;
export const IMPACT_MAX = 200;
export const CONSULT_QUOTES_MAX = 3;
const QUOTE_SRC_MAX = 200;
const QUOTE_TEXT_MAX = 160;
const STAGE_ID_MAX = 100;
const LABELS = ['A', 'B', 'C'];

const line = (v, max) => String(v ?? '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Tidy a consult an AI or the screen proposes. Labels are renamed A..C in order. Returns null when it cannot be sent (issue missing, not 2-3 options, an option without text). */
export function cleanConsult(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const issue = line(raw.issue, ISSUE_MAX);
  if (!issue || !Array.isArray(raw.options) || raw.options.length < CONSULT_OPTIONS_MIN || raw.options.length > CONSULT_OPTIONS_MAX) return null;
  const options = raw.options.map((o, i) => ({ label: LABELS[i], text: line(o?.text, OPTION_TEXT_MAX), impact: line(o?.impact, IMPACT_MAX) }));
  if (options.some((o) => !o.text)) return null;
  const quotes = (Array.isArray(raw.quotes) ? raw.quotes : [])
    .map((q) => ({ src: line(q?.src, QUOTE_SRC_MAX), text: line(q?.text, QUOTE_TEXT_MAX) }))
    .filter((q) => q.src && q.text)
    .slice(0, CONSULT_QUOTES_MAX);
  return { issue, why: line(raw.why, WHY_MAX), options, quotes, stageId: line(raw.stageId, STAGE_ID_MAX) };
}

/** 협의 글에 적는 선택지 한 줄. 화면은 이 모양의 줄을 글에서 빼고 고르는 칸으로 보여요(src/lib/consultView.js). */
export const consultOptionLine = (o) => `${o.label}. ${o.text}${o.impact ? ` — ${o.impact}` : ''}`;

const active = (members) => (members || []).filter((m) => m && !m.disabled && Number.isSafeInteger(m.userId));

/**
 * Who should get the consult for a stage: the current direction row's decider. A row that is not agreed yet still counts.
 * An AI-named person who is not the decider is replaced by the decider and reported in hint.
 * userId is null when there is nobody to ask: emptySeat (no decider), solo (the only member), or self (the asker is the only decider).
 */
export function consultTarget({ direction, stages, members, stageId, named = null, meId = null }) {
  const list = active(members);
  const none = { userId: null, hint: null, emptySeat: false, solo: false };
  if (list.length <= 1) return { ...none, solo: true };
  const row = (Array.isArray(direction?.rows) ? direction.rows : []).find((r) => r?.stageId === stageId);
  const d = row?.decider;
  let ids = [];
  if (Number.isSafeInteger(d?.userId)) ids = list.some((m) => m.userId === d.userId) ? [d.userId] : [];
  else if (d?.role) ids = list.filter((m) => m.role && roleKey(m.role) === roleKey(d.role)).map((m) => m.userId);
  if (!ids.length) return { ...none, emptySeat: true };
  const others = ids.filter((id) => id !== meId);
  if (!others.length) return { ...none, self: true };
  const userId = others.includes(named) ? named : [...others].sort((a, b) => a - b)[0];
  return { userId, hint: Number.isSafeInteger(named) && named !== userId ? { named, decider: userId } : null, emptySeat: false, solo: false };
}

/**
 * 'sent' | 'answered' | 'closed' for a consult question, plus overdue. Shapes are the server's:
 * question: the opened question (meta.closed once the server closed it, meta.dueAt); request: the decision_request message
 * (meta.dueAt, and request.decision when decided); decision: the decision row (outcome 'chosen' | 'closed'), if any.
 * A due date never decides anything: past due stays 'sent' with overdue true.
 */
export function consultStatus(question, request, decision, now = Date.now()) {
  const done = decision || request?.decision || null;
  if (done?.outcome === 'chosen') return { status: 'answered', overdue: false };
  if (done?.outcome === 'closed' || question?.meta?.closed === true) return { status: 'closed', overdue: false };
  const due = Date.parse(request?.meta?.dueAt || question?.meta?.dueAt || '') || 0;
  return { status: 'sent', overdue: due > 0 && due < now };
}
