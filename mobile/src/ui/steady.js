// 채널 화면이 글 목록에 넘기는 값(이름·얼굴·진행·질문 줄)을, 보이는 것이 그대로면 같은 것으로 넘겨요: 새로 만들면 받아 둔 말풍선이 모두 다시 그려져요.
import { useRef } from 'react';

/** next 가 앞의 것과 같으면(same) 앞의 것을 그대로 돌려줘요 */
export function useSteady(next, same) {
  const kept = useRef(next);
  if (kept.current !== next && !same(kept.current, next)) kept.current = next;
  return kept.current;
}

export const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const sameMap = (a, b, same = Object.is) => a.size === b.size && [...a].every(([k, x]) => b.has(k) && same(x, b.get(k)));

// 말풍선이 보지 않는 칸: 작업 공간 에이전트의 상태와 그 까닭(질문 아래 줄은 asks 로 따로 받아요)
const UNSEEN = new Set(['aiStatus', 'aiWhy']);
const sameField = (a, b) => Object.is(a, b) || (!!a && !!b && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
/** 두 구성원 줄이 말풍선에 같게 보이는지 */
export function samePerson(a, b) {
  if (a === b) return true;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => UNSEEN.has(k) || sameField(a[k], b[k]));
}

/** 질문 줄(글 번호 → 줄들): 같은 줄은 앞의 것으로 바꿔 그 카드만 다시 그리게 */
export function keepRows(was, next) {
  for (const [id, rows] of next) { const old = was.get(id); if (old && JSON.stringify(old) === JSON.stringify(rows)) next.set(id, old); }
  return next;
}

/** 조사하는 에이전트가 바뀜(ai.progress): 화면이 쓰는 것(review·questionId)이 그대로면 같은 것을 돌려줘요. 이름표만 바뀌는 일이 잦아요 */
export function withProgress(progress, d) {
  const { [d.userId]: was, ...rest } = progress;
  if (!d.active) return was ? rest : progress;
  if (was && was.review === !!d.review && was.questionId === (d.questionId || undefined)) return progress;
  return { ...rest, [d.userId]: { review: !!d.review, ...(d.questionId ? { questionId: d.questionId } : {}) } };
}
