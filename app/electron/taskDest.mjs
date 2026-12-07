// 옛 "내 AI에게 맡기기" 기록 줄(type 'aitask')을 읽기 전용 카드로 보이는 데 쓰는 이름·글(순수 함수, 순수 모듈 core/roomTerms.mjs 만 가져옴).
// 3b 에서 맡기기 창·조정부의 맡기기 길(보낼 곳·참고 범위 고르기·기간 지정 확인)은 없앴어요(docs/ACP.md "봇 → 작업 공간 넘기기").
// 남긴 것은 옛 카드(AiTaskCard.jsx)가 실제로 쓰는 것뿐이에요: 카드 제목(taskTitle)·맡긴 메시지 이름(originLabel)·기간 글(rangeText)·
// 옛 결과의 투표·사다리 미리보기 번호(taskActivitySource·taskLegacyKey)·이름(activityName).

const pad2 = (n) => String(n).padStart(2, '0');
/** 기간을 사람이 읽는 짧은 글로("11월 28일 09:00 ~ 11월 29일 18:30") */
import { roomKind, thisRoom } from '../core/roomTerms.mjs';
import { t } from '../core/i18n/index.mjs';

export function rangeText(range) {
  const f = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : t('main.taskDest.dateTime', { month: d.getMonth() + 1, day: d.getDate(), time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` }); };
  const a = f(range?.from); const b = f(range?.to);
  return a && b ? `${a} ~ ${b}` : '';
}

// ---------- 결과에 붙은 투표·사다리(```ohabout-activity, core/activityRequest.mjs): 검토 카드의 미리보기와 보내기가 같은 전송 번호를 씁니다.
/** 검토 카드의 미리보기(ActivityPreview 의 sourceId, revision 0)와 같은 전송 번호. 어느 쪽으로 올려도 한 번만 올라갑니다. */
export const taskActivitySource = (activity) => `task-${activity?.key || ''}`;
/** 블록을 빼지 않고 저장된 예전 결과(또는 고친 글에 남은 블록)의 제안에 쓰는 번호: 요청한 일 번호에서 만들어 카드와 보내기가 같게 */
export const taskLegacyKey = (entryId) => `l${String(entryId || '').replace(/[^0-9a-f]/gi, '').slice(0, 15)}`;
/** 결과의 투표·사다리 이름(안내 글에 씀) */
export const activityName = (kind) => t(`main.taskDest.activity.${kind === 'ladder' ? 'ladder' : kind === 'game' ? 'game' : 'poll'}`);

const KINDS = ['chat', 'question', 'ai_draft', 'ai_note', 'decision', 'decision_request'];
const kindLabel = (k) => t(`main.taskDest.kind.${KINDS.includes(k) ? k : 'chat'}`);
const who = (m) => {
  const name = String(m?.authorName || t('main.taskDest.unknown')).replace(/\s+/g, ' ').trim().slice(0, 80);
  return m?.authorIsAi ? t('main.taskDest.botOf', { name }) : name;
};

/** 맡긴 메시지의 짧은 이름(카드·작업 기록에 씀): "최유나의 질문", "박지민의 메시지", "판정 요청". 입력칸에서 맡긴 일은 "이 채널"·"이 다이렉트 메시지"·"이 스레드"
 *  dm: 방 종류(room.dm, 모르면 null → "이곳", core/roomTerms.mjs) */
export function originLabel(origin, dm = null) {
  if (!origin) return t('main.taskDest.kind.chat');
  if (origin.composer) return origin.threadId ? t('main.taskDest.thisThread') : t('main.taskDest.thisRoom', { where: thisRoom(dm), kind: roomKind(dm) });
  if (origin.kind === 'decision_request') return t('main.taskDest.kind.decision_request');
  return t('main.taskDest.originOf', { who: who(origin), kind: kindLabel(origin.kind) });
}

/** 검토 카드의 제목: 보낼 곳마다("최유나의 질문에 보낼 답", "박지민 메시지에 보낼 답장", "판정 초안") */
export function taskTitle(entry, dm = null) {
  const o = entry?.origin || {};
  const name = String(o.authorName || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (entry?.dest === 'answer') return t('main.taskDest.answerTo', { name: name || t('main.taskDest.asker') });
  if (entry?.dest === 'decision') return t('main.taskDest.decisionDraft');
  if (entry?.dest === 'post') return o.threadId ? t('main.taskDest.postThread') : t('main.taskDest.postRoom', { where: thisRoom(dm, '에'), kind: roomKind(dm) }); // hangul-ok: Korean-only josa argument of a dictionary sentence
  if (entry?.dest === 'reply') return name ? t('main.taskDest.replyTo', { who: o.authorIsAi ? t('main.taskDest.botOf', { name }) : name }) : t('main.taskDest.replyPlain');
  return t('main.taskDest.onlyYou', { originLabel: originLabel(o, dm) });
}
