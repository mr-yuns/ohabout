// 고친 글로 다시 불린 AI 가 새 투표·사다리를 올릴 때, 같은 원문의 앞 판에서 올린 진행 중인 투표를 먼저 마감합니다(시험: test/activityReplace.test.mjs).
// 사용자 결정: 원문을 고쳐 AI 가 다시 답하면 이전 투표는 "마감" 상태로 기록에 남고 새 투표로 바뀝니다. 사다리는 마감이 없어 그대로 둡니다.
// 앞 판의 활동은 orchestrator.answerMention 이 붙인 전송 번호(ai-activity-<원문>-<판>-<주인>)로 서버에서 찾습니다(GET .../messages/sent/<번호>).
// 그 투표의 글쓴이가 이 주인(○○님의 AI)이라 마감할 수 있습니다(POST .../poll/close).
import { pollIsClosed } from '../core/poll.mjs';

/** 앞 판을 몇 개까지 거슬러 볼지(고치기는 5분 안에만 되어 판이 많지 않음. 지나치게 많은 요청을 막는 상한) */
export const EARLIER_REVS = 20;

/** 채널에서 부른 AI 가 올리는 투표·사다리 글의 전송 번호 */
export const activityClientId = (messageId, revision, owner) => `ai-activity-${messageId}-${revision}-${owner}`;

/**
 * @param {(method: string, path: string, body?: object) => Promise<any>} api 방 서버 요청(잠그고 푸는 내용 계층)
 * @param {{ roomId: number, messageId: number, revision: number, owner: number, now?: number, warn?: (text: string, error: unknown) => void }} o
 * @returns {Promise<number[]>} 마감한 투표 글 번호
 */
export async function closeEarlierPolls(api, { roomId, messageId, revision, owner, now = Date.now(), warn = () => {} }) {
  if (!Number.isSafeInteger(revision) || revision <= 0) return [];
  const revs = [];
  for (let rev = revision - 1; rev >= Math.max(0, revision - EARLIER_REVS); rev--) revs.push(rev);
  const found = await Promise.all(revs.map(rev => api('GET', `/api/rooms/${roomId}/messages/sent/${activityClientId(messageId, rev, owner)}`).catch(() => null)));
  const closed = [];
  for (const sent of found) {
    for (const p of sent?.messages || []) {
      // 이 주인의 AI 가 올린, 지우지 않았고 아직 마감되지 않은 투표만
      if (!p?.meta?.poll || p.deleted || p.authorId !== owner || !p.authorIsAi || pollIsClosed(p.meta.poll, now) || closed.includes(p.id)) continue;
      try {
        await api('POST', `/api/rooms/${roomId}/messages/${p.id}/poll/close`, {});
        closed.push(p.id);
      } catch (error) {
        // 마감하지 못해도(이미 지워짐 등) 새 활동은 올립니다.
        warn('고친 글의 이전 투표를 마감하지 못했어요.', error); // hangul-ok: log
      }
    }
  }
  return closed;
}
