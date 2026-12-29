// 어느 방에서든 내 AI·나를 부른 것이 보이게: 사이드바 방 줄 표시, 홈의 "내 AI" 묶음, 내 AI 답 알림의 판단(순수 함수. 시험: test/aiRooms.test.mjs)
// 비공개 대화(내 AI 와 나눈 말)의 진행은 서버로 보내지 않습니다. 여기 쓰는 값은 모두 이 Mac 의 메인 프로세스가 화면에 알려 준 것입니다.

import { roomKind, roomPlace } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';

// 방 줄 표시의 우선순위: 보내지 못한 글 > 확인 대기 > 나를 부름 > AI 작업 중 > 쓰던 글. 한 줄에는 둘까지만 붙입니다.
export const MARK_ORDER = ['unsent', 'wait', 'mention', 'busy', 'draft'];
export const MARK_MAX = 2;

const WAIT_KINDS = ['approval', 'choice', 'review', 'flow', 'incoming'];
const waitText = (why) => t(`ai.rooms.wait.${WAIT_KINDS.includes(why) ? why : 'approval'}`);

/**
 * 방마다 내 AI 상태를 하나로 모읍니다.
 * @param {{ activity?: object, approvals?: object[], reviews?: object, flowChecks?: object }} p
 *   activity: 방 번호 → 지금 하는 일(없으면 null), approvals: 승인·선택 요청 목록, reviews: 방 번호 → 확인 대기 답 수,
 *   flowChecks: 방 번호 → { plans, results, … }(작업 흐름의 확인할 것)
 * @returns {Record<number, { state: 'wait'|'busy', why?: string }>}
 */
export function aiRoomStates({ activity = {}, approvals = [], reviews = {}, flowChecks = {} } = {}) {
  const out = {};
  for (const [id, act] of Object.entries(activity || {})) if (act) out[id] = { state: 'busy' };
  for (const [id, c] of Object.entries(flowChecks || {})) {
    if ((c?.plans || 0) + (c?.results || 0) > 0) out[id] = { state: 'wait', why: 'flow' };
    else if ((c?.incoming || 0) > 0) out[id] = { state: 'wait', why: 'incoming' }; // 3a-2: [시작]을 기다리는 할 일(멈춘 것으로 보이지 않게)
  }
  for (const [id, n] of Object.entries(reviews || {})) if (n > 0) out[id] = { state: 'wait', why: 'review' };
  for (const a of approvals || []) if (a?.roomId) out[a.roomId] = { state: 'wait', why: a.choice ? 'choice' : 'approval' };
  return out;
}

/**
 * 방 줄에 붙일 표시(우선순위대로 둘까지).
 * @param {{ ai?: { state, why }, mentions?: number, draft?: boolean, active?: boolean, unsent?: { n, inThread } }} p active: 지금 보고 있는 방(쓰던 글 표시는 빼요), unsent: 보내지 못한 글(lib/unsentMarks.js)
 * @returns {{ kind: string, title: string, n?: number }[]}
 */
export function roomMarks({ ai = null, mentions = 0, draft = false, active = false, unsent = null } = {}) {
  const have = {
    unsent: unsent?.n > 0 ? { kind: 'unsent', title: t(unsent.inThread ? 'ai.rooms.unsentReplies' : 'ai.rooms.unsent', { n: unsent.n }) } : null,
    wait: ai?.state === 'wait' ? { kind: 'wait', title: waitText(ai.why) } : null,
    mention: mentions > 0 ? { kind: 'mention', n: mentions, title: mentions > 99 ? t('ai.rooms.mentionOver') : t('ai.rooms.mention', { n: mentions }) } : null,
    busy: ai?.state === 'busy' ? { kind: 'busy', title: t('ai.rooms.busy') } : null,
    draft: draft && !active ? { kind: 'draft', title: t('ai.rooms.draft') } : null,
  };
  return MARK_ORDER.map((k) => have[k]).filter(Boolean).slice(0, MARK_MAX);
}

/**
 * 쓰다 만 글이 남은 방 번호. 입력칸 초안(draft:<서버>:<계정>:<방>[:t<스레드>|:popout…])을 봅니다. 보내지 못한 글(:unsent)은 느낌표로 따로 알려요(lib/unsentMarks.js).
 * 내 AI 입력칸(:ai)과 다시 올릴 AI 지침·링크(guideDraftKey)는 "쓰던 글"로 치지 않습니다.
 */
export function draftRooms(keys, serverUrl, userId, read) {
  const base = `draft:${serverUrl}:${userId}:`;
  const out = new Set();
  for (const k of keys || []) {
    if (!k.startsWith(base)) continue;
    const rest = k.slice(base.length).split(':');
    const id = Number(rest[0]);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (rest.includes('ai') || rest.includes('unsent')) continue;
    if (String(read(k) || '').trim()) out.add(id);
  }
  return out;
}

/** 서버가 알려 준 방 목록의 "나를 부른 글" 수(예전 서버면 0). */
export const mentionCount = (r) => (r?.joined && Number.isFinite(r.mentions) ? r.mentions : 0);

// ---------- 내 AI 가 끝낸 일 알림

/** 내 비공개 대화의 답인지(흐름 작업의 답·놓친 내용 요약은 아님). "내 AI가 답했어요" 알림은 이것에만 띄웁니다. */
export const isChatReply = (entry) => entry?.type === 'ai' && !entry.flowWork && !entry.summary;

/**
 * 내 비공개 대화의 답(type 'ai')이 끝났을 때 앱 안 알림 줄을 띄울지.
 * 그 방의 내 AI 창을 보고 있으면(seen: 옆 칸이나 작업 칸에 보임, lib/shownRooms.js) 띄우지 않고, 알림을 꺼 두었거나 방해 금지면 띄우지 않습니다.
 */
export function aiDoneToast({ entry, roomId, currentId, aiShown, seen = false, prefs = {} }) {
  if (!isChatReply(entry) || !roomId) return false;
  if (prefs.notifications === false || prefs.dnd) return false;
  if (seen || (roomId === currentId && aiShown)) return false;
  return true;
}

/** 알림 줄 글: ‘○○’ 채널의·○○ 님과의 다이렉트 메시지의 작업 공간에서 답했어요. room: 방 목록 줄 또는 room.dm(모르면 이름만, core/roomTerms.mjs) */
export function aiDoneText(title, room = null) {
  const name = String(title || '').trim();
  return name ? t('ai.rooms.done', { where: roomPlace(room, name, '의', t), title: name, kind: roomKind(room) }) : t('ai.rooms.doneNoTitle'); // hangul-ok: josa arg of the core helper
}
