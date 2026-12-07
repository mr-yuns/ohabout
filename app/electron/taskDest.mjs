// 옛 "내 AI에게 맡기기" 기록 줄(type 'aitask')을 읽기 전용 카드로 보이는 데 쓰는 이름·글(순수 함수, 순수 모듈 core/roomTerms.mjs 만 가져옴).
// 3b 에서 맡기기 창·조정부의 맡기기 길(보낼 곳·참고 범위 고르기·기간 지정 확인)은 없앴어요(docs/ACP.md "봇 → 작업 공간 넘기기").
// 남긴 것은 옛 카드(AiTaskCard.jsx)가 실제로 쓰는 것뿐이에요: 카드 제목(taskTitle)·맡긴 메시지 이름(originLabel)·기간 글(rangeText)·
// 옛 결과의 투표·사다리 미리보기 번호(taskActivitySource·taskLegacyKey)·이름(activityName).

const pad2 = (n) => String(n).padStart(2, '0');
/** 기간을 사람이 읽는 짧은 글로("11월 28일 09:00 ~ 11월 29일 18:30") */
import { thisRoom } from '../core/roomTerms.mjs';

export function rangeText(range) {
  const f = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const a = f(range?.from); const b = f(range?.to);
  return a && b ? `${a} ~ ${b}` : '';
}

// ---------- 결과에 붙은 투표·사다리(```ohabout-activity, core/activityRequest.mjs): 검토 카드의 미리보기와 보내기가 같은 전송 번호를 씁니다.
/** 검토 카드의 미리보기(ActivityPreview 의 sourceId, revision 0)와 같은 전송 번호. 어느 쪽으로 올려도 한 번만 올라갑니다. */
export const taskActivitySource = (activity) => `task-${activity?.key || ''}`;
/** 블록을 빼지 않고 저장된 예전 결과(또는 고친 글에 남은 블록)의 제안에 쓰는 번호: 요청한 일 번호에서 만들어 카드와 보내기가 같게 */
export const taskLegacyKey = (entryId) => `l${String(entryId || '').replace(/[^0-9a-f]/gi, '').slice(0, 15)}`;
/** 결과의 투표·사다리 이름(안내 글에 씀) */
export const activityName = (kind) => (kind === 'ladder' ? '사다리' : kind === 'game' ? '게임' : '투표');

const KIND_LABEL = { chat: '메시지', question: '질문', ai_draft: '봇 답', ai_note: '봇 메모', decision: '판정', decision_request: '판정 요청' };
const who = (m) => `${String(m?.authorName || '알 수 없음').replace(/\s+/g, ' ').trim().slice(0, 80)}${m?.authorIsAi ? '님의 봇' : ''}`;

/** 맡긴 메시지의 짧은 이름(카드·작업 기록에 씀): "최유나의 질문", "박지민의 메시지", "판정 요청". 입력칸에서 맡긴 일은 "이 채널"·"이 다이렉트 메시지"·"이 스레드"
 *  dm: 방 종류(room.dm, 모르면 null → "이곳", core/roomTerms.mjs) */
export function originLabel(origin, dm = null) {
  if (!origin) return '메시지';
  if (origin.composer) return origin.threadId ? '이 스레드' : thisRoom(dm);
  if (origin.kind === 'decision_request') return '판정 요청';
  return `${who(origin)}의 ${KIND_LABEL[origin.kind] || '메시지'}`;
}

/** 검토 카드의 제목: 보낼 곳마다("최유나의 질문에 보낼 답", "박지민 메시지에 보낼 답장", "판정 초안") */
export function taskTitle(entry, dm = null) {
  const o = entry?.origin || {};
  const name = String(o.authorName || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (entry?.dest === 'answer') return `${name || '질문한 사람'}의 질문에 보낼 답`;
  if (entry?.dest === 'decision') return '판정 초안';
  if (entry?.dest === 'post') return o.threadId ? '이 스레드에 보낼 글' : `${thisRoom(dm, '에')} 보낼 글`;
  if (entry?.dest === 'reply') return `${name ? `${name}${o.authorIsAi ? '님의 봇' : ''} ` : ''}메시지에 보낼 답장`;
  return `${originLabel(o, dm)} · 나만 보기`;
}
