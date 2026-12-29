// 메시지 수정의 화면 쪽 판단(Mac·폰이 같이 씀, 순수 함수. 시험: test/editRule.test.mjs).
// 규칙의 값(5분, 안내 문구)은 core/editRule.mjs 에 있고, 서버도 같은 사본으로 거절합니다. 여기의 시간 판단은 메뉴를 감추는 표시용입니다.
//  - AI 가 쓴 메시지("○○님의 AI")는 사람이 고칠 수 없습니다(삭제는 됨).
//  - 보낸 뒤 5분이 지나면 [수정]·↑ 수정을 감춥니다. 열어 둔 수정 상자를 5분 뒤에 저장하면 서버가 거절하고 그 안내를 보입니다.
//  - 답이 달린 메시지를 고칠 때는 저장 전에 확인하고, 답 쪽 인용에는 "원문이 수정됨"을 붙입니다.
import { EDIT_WINDOW_MS, editWindowOpen } from '../../core/editRule.mjs';
import { pollIsClosed } from '../../core/poll.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';

export { EDIT_WINDOW_MS };

// 본문을 고칠 수 있는 종류: 사람이 쓴 일반 글·질문. AI 노트(ai_note)는 늘 AI 글이라 빠지고, 투표·사다리는 지우고 새로 만듭니다.
const EDITABLE_KINDS = ['chat', 'question'];

/** 종류만 보면 본문을 고칠 수 있는 글인지(내 글인지·시간은 따로 봄) */
export function editableKind(m) {
  return !!m && EDITABLE_KINDS.includes(m.kind) && !m.authorIsAi && !m.meta?.poll && !m.meta?.ladder;
}

/**
 * 내가 지금 이 글의 본문을 고칠 수 있는지(메뉴의 [수정]·↑ 수정).
 * now: 서버 시각으로 맞춘 지금(밀리초. Mac 은 lib/roomCache.js 의 roomNow).
 */
export function canEditMessage(m, meId, now = Date.now()) {
  return editableKind(m) && m.authorId === meId && !m.deleted && !m.locked && !m.pending && m.id != null
    && editWindowOpen(m.createdAt, now);
}

/** 이 답(reply)을 쓴 뒤에 원문(source)이 고쳐졌는지: 답장·인용 머리에 "원문이 수정됨"을 붙일 때 */
export function sourceEditedAfter(source, reply) {
  if (!source || source.deleted || !source.editedAt || !reply?.createdAt) return false;
  const edited = Date.parse(source.editedAt);
  const replied = Date.parse(reply.createdAt);
  return Number.isFinite(edited) && Number.isFinite(replied) && edited > replied;
}

/** "원문이 수정됨" 표시 글 */
export const sourceEdited = () => tNow('misc.msg.edited');

// 질문 카드 아래 상태 가운데 "누군가 답한 것"(lib/questionStates.js)
const ANSWERED_STATES = ['answered', 'decision', 'decided', 'decisionClosed', 'outdatedDecision'];

/** list 에서 이 글에 답한 글인지: 답장(replyTo), 부른 AI 의 답(aiMentionReplyTo), 질문의 답(parentId·questionId) */
function answersTo(x, m) {
  if (!x || x.id === m.id || x.deleted) return false;
  if (x.meta?.replyTo === m.id || x.meta?.aiMentionReplyTo === m.id) return true;
  return m.kind === 'question' && (x.parentId === m.id || x.meta?.questionId === m.id);
}

/**
 * 고치려는 글에 달린 답과, 이 글로 AI 가 만든 진행 중인 투표(앱이 받아 둔 범위에서).
 * - answered: 스레드 답글, 부른 AI 의 답, 답장, 질문의 답·판정 요청이 하나라도 있는지
 * - openPolls: 이 글에 답한 AI 가 바로 앞에 함께 올린(같은 AI 글쓴이의 바로 앞 글) 아직 마감되지 않은 투표 [{ id, ownerId }].
 *   채널에서 부른 AI 는 투표를 "○○님의 AI" 글로 먼저 올리고 바로 이어 원문에 답합니다(electron/orchestrator.mjs answerMention).
 * - bots: 이미 답한 봇의 주인들(고친 글이 다시 부르면 다시 답함)
 * @param {object} m 고치려는 글
 * @param {object[]} list 지금 받아 둔 글(방 본문·스레드)
 * @param {{ qstate?: object[] | null, now?: number }} [o] qstate: 질문 카드의 받은 사람별 상태
 */
export function editAnswers(m, list = [], { qstate = null, now = Date.now() } = {}) {
  const all = list || [];
  const answers = all.filter((x) => answersTo(x, m));
  const answered = answers.length > 0 || (m?.thread?.count || 0) > 0
    || Object.values(m?.meta?.aiMentionStates || {}).includes('answered')
    || !!qstate?.some((s) => ANSWERED_STATES.includes(s.state));
  const openPolls = [];
  for (const a of answers) {
    if (!a.authorIsAi || a.meta?.aiMentionReplyTo !== m.id) continue;
    let before = null;
    for (const x of all) if (x.id > m.id && x.id < a.id && x.authorId === a.authorId && x.authorIsAi && (!before || x.id > before.id)) before = x;
    if (before?.meta?.poll && !before.deleted && !pollIsClosed(before.meta.poll, now) && !openPolls.some((p) => p.id === before.id)) {
      openPolls.push({ id: before.id, ownerId: a.authorId });
    }
  }
  const bots = Object.entries(m?.meta?.aiMentionStates || {}).filter(([, state]) => state === 'answered').map(([id]) => Number(id));
  return { answered, openPolls, bots };
}

/** 저장 전에 묻는 창에서 봇이 어떻게 하는지 알리는 줄(Mac·폰 같이): 투표를 새로 만들거나, 이미 한 답을 다시 함 */
export function editBotLines({ openPolls = [], bots = [] } = {}, recall = []) {
  const again = (id) => (recall || []).includes(id);
  if (openPolls.some((p) => again(p.ownerId))) return ['misc.msg.pollOpen', 'misc.msg.pollClose', 'misc.msg.botRedo'];
  return bots.some(again) ? ['misc.msg.botAgain'] : [];
}

/**
 * 저장 전 확인 창의 글(띄우지 않아도 되면 null).
 * recall: 고친 글이 다시 부르는 AI 주인들(aiMentions). 이미 답한 봇이면 다시 답한다고, 그 AI 가 만든 진행 중인 투표가 있으면 마감하고 새로 만든다고 함께 알립니다.
 */
export function editConfirmText(answers = {}, recall = []) {
  const bot = editBotLines(answers, recall);
  if (!answers.answered && !bot.length) return null;
  return [tNow('misc.msg.saveAsk'), tNow('misc.msg.hasReplies'), tNow('misc.msg.editedMark', { mark: sourceEdited() }), ...bot.map((key) => tNow(key))].join('\n');
}
