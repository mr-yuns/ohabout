// ↑ 로 마지막 글 고치기(Slack 과 같게, 순수 함수. 시험: test/upEdit.test.mjs)
import { canEditMessage } from './msgEdit.js';
import { t as tNow } from '../../core/i18n/index.mjs';
// - 입력칸이 비어 있고(글자·첨부 없음, 질문 모드 아님) 꾸밈 키 없이 ↑ 를 누르면 그 방(또는 그 스레드)의 내 마지막 글을 고치기로 엽니다.
// - ⌥↑ 는 방 이동(묶음 2)이라 여기서는 받지 않습니다. 한글 조합 중이거나 목록(@·/)이 열려 있으면 받지 않습니다.

/** 이 키로 고치기를 열지 */
export function upEditKey(e, { empty = false, asking = false, listOpen = false } = {}) {
  if (!e || e.key !== 'ArrowUp' || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing) return false;
  return empty && !asking && !listOpen;
}

// 고칠 수 있는 내 글: 메뉴의 [수정]과 같은 판단(lib/msgEdit.js canEditMessage). 사람이 쓴 일반 글·질문이고, 지우지 않았고 풀린 글, 보내는 중이 아닌 것,
// 그리고 보낸 지 5분 안인 글만입니다(AI 글·투표·사다리·5분 지난 글은 ↑ 로도 열지 않고 그 앞의 글을 봄).
// now: 서버 시각으로 맞춘 지금(lib/roomCache.js roomNow). 서버도 같은 규칙으로 거절하므로 여기는 표시용입니다.
export function canUpEdit(m, meId, now = Date.now()) {
  return canEditMessage(m, meId, now);
}

/** 예전 메시지 범위를 보는 중에 ↑ 를 눌렀을 때의 안내(옛 글이 고치기로 열리지 않게) */
export const upEditOldRange = () => tNow('misc.msg.upOld');

/** 고칠 글: 목록 끝에서부터 처음 만나는 내 글(그 방의 본문이면 스레드 댓글은 이미 빠져 있음). 없으면 null */
export function upEditTarget(messages, meId, now = Date.now()) {
  const list = messages || [];
  for (let i = list.length - 1; i >= 0; i--) if (canUpEdit(list[i], meId, now)) return list[i];
  return null;
}
