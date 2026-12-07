import { t } from '../core/i18n/index.mjs';
// 대화 되감기("여기서부터 다시"): 내 말 하나를 골라 그 말과 그 뒤의 대화를 내 AI 가 잊게 하고, 고르면 그 뒤에 고친 파일도 되돌립니다.
// - Claude: 그 말 바로 앞까지만 담은 갈래 세션을 만들어(forkSession, upToMessageId) 그 세션으로 이어 갑니다. 원래 세션은 그대로 남습니다.
//   그 말이 세션의 첫 말이면 다음 요청을 새 세션으로 시작합니다.
// - Codex: thread/revert(beforeTurnId)로 그 차례와 뒤의 기록을 지웁니다(파일은 되돌리지 않음).
// - 파일: 두 플랫폼 모두 ohabout 이 답마다 보관해 둔 수정 전 내용(undo.mjs)으로 되돌립니다(편집 도구로 고친 파일만, 명령으로 바꾼 파일은 빠짐).
// 여기는 순수 함수만 둡니다(시험: test/rewind.test.mjs). 실제 실행은 orchestrator.rewind 가 합니다.

function bad(message) {
  const e = new Error(message);
  e.friendly = true;
  e.local = true;
  return e;
}

/**
 * 되감을 범위: 고른 내 말부터 끝까지의 줄, 그 안의 되돌릴 수 있는 파일 보관(뒤의 것부터).
 * 그 말의 자리(세션과 번호)는 그 말에 대한 답 줄에 rewind: { ai, sid, ref, me(내 말의 id) } 로 적혀 있습니다.
 * @returns {{ target: object, rewind: object, ids: string[], undos: Array<{ entryId: string, id: string, files: number }> }}
 */
export function rewindPlan(entries, entryId) {
  const list = Array.isArray(entries) ? entries : [];
  const i = list.findIndex((e) => e?.id === entryId);
  if (i < 0) throw bad(t('main.rewind.couldntFindMessage'));
  const target = list[i];
  const rewind = list.slice(i + 1).find((e) => e?.rewind?.me === entryId)?.rewind;
  if (target.type !== 'me' || target.rewound || !rewind?.ref || !rewind?.sid) throw bad(t('main.rewind.cantGoBackMessage'));
  const after = list.slice(i);
  const undos = after.filter((e) => e.undo?.id && !e.undo.done).map((e) => ({ entryId: e.id, id: e.undo.id, files: (e.undo.files || []).length, legacy: e.undo.version !== 2 })).reverse();
  return { target, rewind, ids: after.map((e) => e.id), undos };
}

/** 되감을 수 있는 내 말들의 id(순수 함수): 답 줄에 자리가 적혀 있고 아직 되감지 않은 것 */
export function rewindable(entries) {
  return new Set((entries || []).filter((e) => e?.rewind?.me && !e.rewound).map((e) => e.rewind.me));
}

/** 화면에 보일 되돌릴 파일 수(순수 함수): 고른 말부터 끝까지의 답에서 아직 되돌리지 않은 파일 */
export function rewindFileCount(entries, entryId) {
  return rewindFileSelection(entries, entryId).files;
}

export function rewindFileSelection(entries, entryId) {
  try {
    const { undos } = rewindPlan(entries, entryId);
    return { files: undos.reduce((n, u) => n + u.files, 0), legacy: undos.some(u => u.legacy) };
  } catch { return { files: 0, legacy: false }; }
}

/**
 * Claude 세션의 메시지에서 갈래를 낼 자리(순수 함수). ref: 그 말을 보낼 때 정한 uuid.
 * → { first: true }(세션의 첫 말이라 새 세션으로) · { upTo: 바로 앞 메시지의 uuid } · null(찾지 못함)
 */
export function claudeForkPoint(messages, ref) {
  const list = Array.isArray(messages) ? messages : [];
  const i = list.findIndex((m) => m?.uuid === ref);
  if (i < 0) return null;
  if (i === 0) return { first: true };
  const prev = list[i - 1]?.uuid;
  return prev ? { upTo: prev } : null;
}

export const REWOUND_LINE = (text) => t('main.rewind.restartFrom', { text: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 40) || t('main.rewind.selectedMessage') });
