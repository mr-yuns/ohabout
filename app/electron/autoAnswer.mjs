// 다른 사람의 질문·판정 요청에 내 AI를 바로 쓸지(자동 사용)를 정하는 순수 함수들.
// 기본은 막기: 남이 보낸 요청이 내 토큰을 바로 쓰지 않게 하고, 내가 질문 카드의 [내 AI로 조사]를 눌렀을 때만 그 질문 하나를 조사합니다.
// 전역 기본값은 설정(prefs.aiAutoAnswer), 방별 값은 이 Mac 의 방 상태(store.room(roomId).autoAnswer: true/false, 없으면 기본값 따름).
// 켠 뒤에 온 질문만 스스로 맡습니다: 바로 쓰기가 꺼짐에서 켜짐으로 바뀐 방은 그때의 마지막 글 번호를 기준(autoAnswerFrom)으로 적어 두고,
// 그 번호까지의 질문은 스스로 조사하지 않습니다(밀려 있던 질문을 한꺼번에 조사하지 않게. 카드의 [내 AI로 조사]는 그대로).
// 기준은 방 서버의 글 번호라 이 Mac 의 시계와 상관없습니다. 켠 직후에는 번호를 아직 몰라 "정하는 중"(autoAnswerPending)으로 두고,
// 다음에 방 목록을 읽을 때 정합니다(조정부 syncOnce). 정하는 중에 실시간으로 도착한 질문은 켠 뒤에 온 것이므로 맡습니다.

/** 방별 값: true/false 만 값으로 보고, 그 밖은 "기본값 따름"(null). */
import { t } from '../core/i18n/index.mjs';
export function roomAutoAnswer(local) {
  return typeof local?.autoAnswer === 'boolean' ? local.autoAnswer : null;
}

/** 이 방에서 남의 질문·판정 요청에 내 AI를 바로 쓰는지. 방별 값이 있으면 그 값, 없으면 전역 기본값(없으면 막기). */
export function autoAnswerOn(prefs, local) {
  const room = roomAutoAnswer(local);
  return room !== null ? room : prefs?.aiAutoAnswer === true;
}

/** 이 방의 기준 번호: 이 번호보다 큰 질문만 스스로 맡습니다. 없으면 0(이 규칙이 생기기 전부터 켜 둔 방: 모두 맡음). */
export function autoAnswerFrom(local) {
  const n = Number(local?.autoAnswerFrom);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * 이 방의 기준 번호를 아직 정하지 못했는지. 이 방에서 켰으면 방의 표시(autoAnswerPending), 설정의 기본값을 켰으면 전역 표시(globalPending)를 봅니다.
 * 전역 표시는 기본값을 따르는 방에만 해당합니다(방에서 따로 켜 둔 방은 이미 켜져 있었으므로 기준을 다시 잡지 않음).
 */
export function baselinePending(local, globalPending = false) {
  return local?.autoAnswerPending === true || (globalPending === true && roomAutoAnswer(local) === null);
}

/** 꺼짐에서 켜짐으로 바뀌었는지(이때만 기준을 다시 잡습니다). */
export const switchedOn = (before, after) => !before && !!after;

/** 기준을 정할 때 방 상태에 쓸 값: 그 방에서 지금까지 온 글·질문의 가장 큰 번호. */
export function baselinePatch(lastId, questionIds = []) {
  const ids = [lastId, ...questionIds].map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
  return { autoAnswerFrom: ids.length ? Math.max(...ids) : 0, autoAnswerPending: undefined };
}

/**
 * 내 AI를 지금 돌릴지.
 * @param {'question'|'decision'|'manual'|'mine'} trigger
 *   question·decision: 다른 구성원이 보낸 질문·판정 요청이 계기(자동 사용이 켜져 있고, 켠 뒤에 온 질문일 때만)
 *   manual: 내가 질문 카드에서 [내 AI로 조사]·[다시 조사]를 누름, mine: 내가 내 AI에게 직접 시킨 일(늘 돎)
 * questionId: 그 질문의 글 번호(주지 않으면 번호를 보지 않음). live: 방금 실시간으로 도착한 질문인지(다시 훑다가 본 질문이면 false).
 * globalPending: 설정의 기본값을 켠 뒤 기준을 아직 정하지 못했는지.
 */
export function shouldRunAi({ trigger, prefs, local, questionId, live = false, globalPending = false } = {}) {
  if (trigger === 'manual' || trigger === 'mine') return true;
  if (trigger !== 'question' && trigger !== 'decision') return false; // 모르는 계기는 돌리지 않습니다.
  if (!autoAnswerOn(prefs, local)) return false;
  if (questionId === undefined) return true;
  // 기준을 정하는 중: 실시간으로 도착한 질문만(밀려 있던 질문인지 아직 가릴 수 없음)
  if (baselinePending(local, globalPending)) return live === true;
  return Number(questionId) > autoAnswerFrom(local);
}

// 막혀서 맡지 않은 질문이 처음 생겼을 때 한 번만 보이는 안내
// 지금 언어의 안내 글(부르는 곳이 이 함수로 바꿀 때까지 아래 옛 이름도 그대로 둬요).
export const autoAnswerNotice = () => t('main.autoAnswer.notice');
export const AUTO_ANSWER_NOTICE = '받은 질문은 내 봇이 바로 조사하지 않아요. 설정에서 바꿀 수 있어요.'; // hangul-ok: kept for the orchestrator caller until it switches to autoAnswerNotice()
