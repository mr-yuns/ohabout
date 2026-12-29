// 방 정보 창(한 화면)의 구역과 접힘 규칙(시험: test/infoPanel.test.mjs). 화면(components/InfoPanel.jsx)은 여기서 만든 값을 그리기만 합니다.
//   기능 개발 방: AI 지침(접힘) → 내가 확인할 것(있을 때만, 늘 펼침) → 진행 단계(늘 펼침) → 구성원(접힘) → 기록(접힘: 산출물·판정 기록)
//   자유 논의 방: AI 지침 → 구성원 → 기록. 1:1 대화: 구성원(늘 펼침) → 기록.
//   접힘·펼침은 방마다 이 Mac 에 기억합니다(localStorage, 읽고 쓰기는 실패해도 화면은 그대로).

import { t } from '../../core/i18n/index.mjs';

export const FOLDABLE = ['guide', 'members', 'files', 'flow', 'activities', 'records'];
const DEFAULT_OPEN = Object.fromEntries(FOLDABLE.map((k) => [k, false]));
const foldKey = (roomId) => `infoOpen:${roomId}`;

/** 이 방에서 펼쳐 둔 구역 { guide, members, flow, … }. 기억이 없거나 읽지 못하면 모두 접힘. */
export function readFolds(storage, roomId) {
  try {
    const v = JSON.parse(storage?.getItem(foldKey(roomId)) || 'null');
    if (!v || typeof v !== 'object') return { ...DEFAULT_OPEN };
    return Object.fromEntries(FOLDABLE.map((k) => [k, v[k] === true]));
  } catch {
    return { ...DEFAULT_OPEN };
  }
}

export function writeFolds(storage, roomId, open) {
  try { storage?.setItem(foldKey(roomId), JSON.stringify(Object.fromEntries(FOLDABLE.map((k) => [k, !!open[k]])))); } catch {}
}

/** 접힌 AI 지침 제목 옆의 한 줄: 지침의 첫 줄(마크다운 표지는 뗌). 길면 말줄임은 화면(CSS)이 합니다. */
export function guideSummary(text) {
  const line = String(text || '').split('\n').map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, '').replace(/[*_`]/g, '').trim()).find(Boolean);
  return line ? line.slice(0, 200) : '';
}

/** 접힌 기록 제목 옆의 요약: "자료 2 · 판정 3"(한쪽만 없으면 0). 둘 다 없으면 "없음". */
export const recordSummary = (artifacts, decisions) => (!artifacts && !decisions ? t('room.info.none') : t('presets.record.summary', { a: artifacts || 0, d: decisions || 0 }));

/** 접힌 구성원 제목 옆의 아바타 줄: 최대 max 명과 나머지 수. total: 전체 구성원 수(많은 채널은 명단을 일부만 받아서 따로 줘요). 남은 수가 두 자리부터는 한 명을 덜 그려 "+1,229" 자리를 비워요. */
export function avatarRow(members, max = 6, total = 0) {
  const list = members || [];
  const all = Math.max(list.length, total || 0);
  const shown = list.slice(0, all - max > 9 ? max - 1 : max);
  return { shown, more: all - shown.length };
}

/** 지침을 펼쳐 길어졌을 때 위에 붙는 바로 가기 줄 [[구역 id, 이름]]. */
export function jumpTargets({ feature, checks }) {
  return [
    feature && checks > 0 && ['info-checks', t('presets.jump.checks')],
    feature && ['info-stages', t('room.dlg.stages')],
    ['info-members', t('room.info.members')],
    ['info-files', t('room.info.shelf')],
    ['info-records', t('room.info.records')],
  ].filter(Boolean);
}

/**
 * 진행 줄·"내 차례"·알림에서 들어올 때 보일 구역. 'flow' 는 확인할 것이 있으면 그 구역, 없으면 진행 단계입니다.
 * 기능 개발 방이 아니면 흐름 구역이 없어 맨 위에 둡니다(null). 'guide' 는 AI 지침(펼침)입니다.
 */
export function focusTarget(section, { feature, checks }) {
  if (section === 'guide') return 'info-guide';
  if (section === 'members') return 'info-members';
  if (section === 'files') return 'info-files';
  if (!feature) return null;
  if (section === 'stages') return 'info-stages';
  if (section === 'direction') return 'info-direction';
  return checks > 0 ? 'info-checks' : 'info-stages';
}

// Offline and older servers can still show unanswered questions from the current window.
export function pendingDecisionQuestions(snap) {
  const { messages = [], members = [], openRequests = [] } = snap;
  const handled = new Map();
  const record = (questionId, target) => {
    if (!questionId || !target) return;
    if (!handled.has(questionId)) handled.set(questionId, new Set());
    handled.get(questionId).add(target);
  };
  for (const request of openRequests) record(request.questionId, request.targetUserId);
  for (const m of messages) {
    if (m.deleted) continue;
    if (m.kind === 'decision_request') record(m.meta?.questionId, m.targetUserId);
    if (m.kind === 'ai_draft') record(m.parentId, m.authorId);
    if (m.kind === 'chat') record(m.meta?.replyTo ?? m.threadId, m.authorId);
  }
  return messages.flatMap(m => {
    if (m.kind !== 'question' || !m.meta?.needsDecision || m.deleted || m.locked || m.concealed || !m.body) return [];
    if (m.meta.closed || m.meta.closedByServer || (snap.hasNewer && !Array.isArray(m.questionDecisions))) return [];
    for (const answer of m.questionDecisions || []) record(m.id, answer.targetUserId);
    for (const id of m.thread?.participants || []) record(m.id, id);
    const targets = m.meta.targets?.length ? m.meta.targets : [{ userId: m.targetUserId }];
    const names = targets.flatMap(({ userId }) => {
      const member = members.find(person => person.userId === userId && !person.disabled);
      return !member || handled.get(m.id)?.has(userId) || m.meta.closedBy?.includes(userId) ? [] : [member.name];
    });
    return names.length ? [{ id: m.id, title: m.body, names }] : [];
  });
}
