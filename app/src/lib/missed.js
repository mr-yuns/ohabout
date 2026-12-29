// "안 읽은 메시지 N개 · [요약]" 띠를 언제 보일지(Mac). 채널을 열 때·돌아올 때·창으로 돌아올 때마다 그때의 안 읽은 글로 새로 정해요. 시험: test/missed.test.mjs
import { countsUnread } from './roomCache.js';

export const MISSED_MIN = 10; // 안 읽은 글이 이만큼 넘으면 "놓친 내용 요약"을 권합니다.

/**
 * 지금 띠를 보일지와 요약할 구간. 읽음으로 바뀐 뒤에도 구간을 알 수 있게 읽은 곳(afterId)을 함께 돌려줘요.
 * @param {object} snap 방 내용 { me, messages }
 * @param {object} o
 * @param {number|null} [o.count] 서버가 방금 준 안 읽은 수(snap.me.lastReadId 뒤의 것). 기억해 둔 화면으로 열 때는 없음
 * @param {number} [o.unread] 방 목록의 안 읽은 수(스레드 답글도 셈). 다른 기기에서 읽었으면 0
 * @param {number} [o.readTo] 이 앱이 읽음으로 알린 곳(서버에 아직 닿지 않았을 수 있음)
 * @param {number} [o.doneTo] 요약했거나 띠를 닫은 때의 마지막 글: 그 앞은 다시 권하지 않아요
 * @returns {{ afterId: number, count: number } | null}
 */
export function missedOf(snap, { count = null, unread = Infinity, readTo = 0, doneTo = 0, meId } = {}) {
  if (!snap?.me || snap.me.ai === 'none') return null;
  const read = snap.me.lastReadId || 0;
  const afterId = Math.max(read, readTo, doneTo);
  // 서버의 수는 서버가 아는 읽은 곳부터 센 것이라, 그 뒤로 더 보았으면 받아 둔 글에서 세요.
  const n = count !== null && afterId === read ? count
    : Math.min(count ?? unread, (snap.messages || []).filter((m) => m.id > afterId && countsUnread(m, meId)).length);
  return n >= MISSED_MIN ? { afterId, count: n } : null;
}
