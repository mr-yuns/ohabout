// 내용 잠그기·풀기 계층(메인 프로세스). 방 서버로 나가는 내용은 여기서 방 열쇠로 잠그고, 서버에서 받은 것은 여기서 풉니다.
// 화면(렌더러)과 내 AI 조정부(orchestrator)는 이 계층을 거쳐 평문만 주고받습니다. 열쇠는 이 계층 밖으로 나가지 않습니다.
// Electron·Node 전용 API 를 쓰지 않는 방 핵심 모듈입니다(Mac 과 폰 앱이 같이 씀). 방 서버와는 생성자에 넘긴 함수(api·upload·download)로만,
// 이 기기의 사본과는 생성자에 넘긴 보관소(store, 모양은 store.mjs 의 RoomStore)로만 이야기합니다. 암호 계산·난수·해시는 ./e2ee.mjs 로만 합니다.
// 이 파일과 keys.mjs 의 사본이 server/test/support/ 에 있습니다(방 서버 시험이 앱을 흉내 낼 때 씀. 거기의 e2ee.mjs 는 같은 이름의 node:crypto 판).
// 고치면 사본도 같게 맞춥니다.
//
// 무엇을 어떤 이름(kind, 잠글 때 함께 묶는 글 = AAD)으로 잠그는지 (docs/e2ee-design.md 3절·8절 "내용 잠그기")
//   msg.<글 종류>   글 한 편의 내용 덩어리(JSON). 글 종류는 chat·question·ai_draft·ai_note·redraft·decision_request·decision
//                   { by, mid, rev, text, title?, sources?, note?, files?: [{ id, name, mime, size, key, w?, h? }], quotes?: [고른 글] }
//                   - 투표(방 본문의 일반 글만. 채널에서 부른 AI 가 사람 대신 올리는 AI 글도 됨): poll?: { question, options: [글자], multi? } 를 본문과 함께 잠그고, text 에는 옛 앱·폰·찾기용으로
//                     "📊 투표: 질문 / 1. 선택지 …" 를 둡니다. 서버에는 선택지 수·여러 개 고르기 여부·마감 시각(meta.poll)만 평문으로 갑니다.
//                   - 사다리 게임(일반 글만): ladder?: { title?, players, results, rows, rungs } 를 본문과 함께 잠그고(ladder.mjs), text 에는
//                     "🪜 사다리 게임 / 참가: … / 결과: …" 를 둡니다. 서버로는 아무것도 평문으로 가지 않습니다.
//                   - 대화방 게임(일반 글만, games/index.mjs): game?: { type, title } 를 본문과 함께 잠그고 text 에는 옛 앱용 한 줄을 둡니다.
//                     서버에는 종류·평문 설정·참가자 번호·심판 번호·salt(meta.game)만 갑니다. 게임 상태(수·점수·역할)는 서버 평문이에요(사용자 확정).
//                   - 질문에 붙인 고른 글(quotes.mjs)은 본문과 함께 잠깁니다. 옛 앱도 고른 글이 있다는 것을 알게, 본문 끝에 꼬리 한 줄을 붙여 잠그고
//                     새 앱은 풀 때 그 꼬리를 뗍니다(quoteTail).
//                   - 질문·AI 답의 제목과 "조사한 곳", 판정의 제목·메모, 첨부의 이름·종류·파일 열쇠가 본문과 함께 잠깁니다.
//                   - 넘기기 카드(봇 답, 3b): handoff?: { title, summary, prints? } 를 본문과 함께 잠가요(prints: 봇이 읽은 요청 글 지문). 서버에는 상태(meta.botHandoff { state, open?, result?, token? })만 평문으로 가요.
//                   - 번역 칸(l10n.mjs): l10n?: { key, params, lang? } 를 본문과 함께 잠가요(앱이 대신 쓰는 봇·AI·흐름·웹훅 글). 평문 meta 로는 보내지 않아요.
//                     text 는 쓴 사람의 언어(lang, 없으면 ko)이고, 받는 앱은 풀 때 cleanL10n·l10nMatches 로 맞는 칸만 남겨 보는 사람 언어로 그려요(messageText).
//                     사람이 글을 고치면 l10n 을 떼요(그 사람의 말이 이겨요).
//                   - 판정 기록(decisions)에는 판정 글(msg.decision)과 같은 값을 둡니다.
//   msg.relay       봇이 에이전트 결과를 채널 말투로 다시 쓴 글(봇 글)에 접어 붙이는 에이전트 원문 { by, mid, text }. mid 는 그 글 본문 덩어리의 mid 와 같아요
//                   (다른 글의 원문을 옮겨 붙이면 풀지 않음). 서버로는 meta.relay { original: 잠긴 값, keyVersion } 만 가요(잠긴 글 상한 SEALED_MAX).
//                   - by 는 글쓴이 번호, mid 는 앱이 만든 무작위 글 식별자, rev 는 고친 횟수입니다. 풀 때 서버가 알려 준 글쓴이와
//                     by 가 다르거나, 같은 mid 가 한 방의 다른 글에서 또 나오면 "열 수 없는 글"로 봅니다
//                     (같은 방 안에서 잠긴 글을 맞바꾸거나 베껴 넣어 글쓴이가 바뀌어 보이게 하지 못하게).
//   room.guide      방별 AI 지침 { by, text }
//   room.bot        채팅방 봇(채널마다 하나, server/src/roomBot.js)의 항목 하나 { by, item, kind: 'join'|'leave'|'macro', name?, desc?, text }
//                   item 은 앱이 만든 무작위 항목 식별자(고쳐도 그대로)이고, kind 는 서버가 아는 항목 종류와 같아야 풀려요. name·desc 는 매크로만.
//                   서버가 올리는 봇 글(kind 'system', meta.event 'room_bot')의 meta.roomBot { sealed, keyVersion } 도 항목의 잠긴 값을 그대로 옮긴 것이라
//                   같은 이름(room.bot)으로 풀어요(올린 때의 문구 그대로 보임).
//   artifact        산출물의 { by, kind, title, url, ref }
//   task            할 일의 { by, owner?, title, note, workNote?, waitReason?, returnReason?, handoff?, authors? } (by 는 잠근 사람(createdBy), owner 는 맡은 사람이 by 와 다를 때만. docs/flow-design.md 3절)
//                   authors(3a-2): { title?, note?, handoff?, result? } 그 칸을 처음 쓴 사람. 다시 잠가도(승인·상태 바꾸기) 고치지 않은 칸은 그대로 넘겨요(taskAuthors).
//   stage.pass      "이 단계에서 할 일 없음" 표시의 { by, stageId, note } (by 는 표시한 사람, note 는 이유 한 줄)
//   file            첨부 파일의 내용. 방 열쇠가 아니라 파일마다 새로 만든 열쇠로 잠급니다(그 열쇠는 위의 글 덩어리 안에 들어감).
// 방 번호와 열쇠 번호도 함께 묶이므로, 잠긴 값을 다른 방이나 다른 종류의 자리로 옮겨 붙이면 풀리지 않습니다.
import * as e2ee from './e2ee.mjs';
import { koT, t } from './i18n/index.mjs';
import { attachmentIssue, messageIssue } from './moderation.mjs';
import { messagePreview } from './notificationPreview.mjs';
import { PICTURE_MIME, cleanDims, imageDims } from './imageBytes.mjs';
import { clearPlace, placeLeft } from './placeless.mjs';
import { cleanLinks } from './roomLink.mjs';
import { QUOTE_CHARS, cleanQuotes, quoteIssue, quoteTail, withoutTail, questionBasisPreview } from './quotes.mjs';
import { cleanPoll, pollIssue, pollProblem, pollText } from './poll.mjs';
import { cleanLadder, ladderIssue, ladderProblem, ladderText } from './ladder.mjs';
import { activityForPost } from './activityRequest.mjs';
import { cleanL10n, l10nMatches, previewFields, sharedText, LAST_PREVIEW_MAX } from './l10n.mjs';
import { cleanTyped, drawPeople, drawText, hidePeople, needsPeople, peopleIn } from './people.mjs';
import { COMMIT_RE, SEED_RE, gameLine, gameProblem, gameContent, gamePlainMeta, gameText, matchGame, seedHashOf, startsAtCreate } from './games/index.mjs';
export { POLL_OPTIONS_MAX, POLL_QUESTION_MAX, POLL_OPTION_MAX, pollProblem, cleanPoll, pollText } from './poll.mjs';

export const TEXT_MAX = 20000; // 글 하나의 글자 수(서버는 잠긴 크기만 보므로 앱이 확인)
export const GUIDE_MAX = 100000; // 방별 AI 지침 글자 수
export const FILE_MAX = 20 * 1024 * 1024; // 첨부 파일 하나(잠그기 전 크기)
export const TASK_TITLE_MAX = 200; // 할 일 한 줄
// 완료 글은 담당자가 편집한 결과에 할 일 제목과 고정 안내 두 줄(doneBody, 쓴 사람의 언어)을 더해 게시합니다. 여유분은 어느 언어 팩의 고정 글도 들어가게(app/test/l10nWriterLangFlow.test.mjs).
export const COMPLETION_BODY_MAX = TEXT_MAX + TASK_TITLE_MAX + 256;
export const TASK_NOTE_MAX = 2000; // 할 일의 작업 메모·결과 요약·막힌 이유 각각의 최대 길이
const TASK_HANDOFF_MAX = 4000; // 끝낸 할 일의 "넘길 내용"(다음 담당자가 이어서 일할 수 있게 적은 전체 내용)
export const DIRECTION_NOTE_MAX = 200; // 방향에 답할 때 붙이는 고칠 내용·반대 까닭 한 줄
export const PASS_NOTE_MAX = 200; // "이 단계에서 할 일 없음" 표시의 이유 한 줄
// 채팅방 봇(room.bot): 문구 글자 수, 매크로 이름(/ 뒤 낱말)·설명 한 줄, 매크로 수(서버 roomBot.js 와 같은 값), 잠긴 값의 크기 상한(서버와 같은 값)
export const ROOM_BOT_TEXT_MAX = 2000;
export const ROOM_MACRO_NAME_RE = /^[\p{L}\p{N}_-]{1,32}$/u;
export const ROOM_MACRO_DESC_MAX = 100;
export const ROOM_MACROS_MAX = 30;
const ROOM_BOT_KINDS = ['join', 'leave', 'macro'];
const ROOM_BOT_SEALED_MAX = 20000;
export const KIND = { message: (kind) => `msg.${kind}`, guide: 'room.guide', link: 'room.link', artifact: 'artifact', task: 'task', pass: 'stage.pass', file: 'file', direction: 'room.direction', directionNote: 'room.direction.note', roomBot: 'room.bot' };
// 파일은 파일마다 다른 열쇠를 한 번만 쓰므로 열쇠 번호가 따로 없습니다. 묶는 글의 번호 자리에는 늘 1 을 둡니다.
const FILE_KEY_VERSION = 1;
// 글에 잠겨 들어가는 첨부 하나. 그림이면 가로·세로(w·h)도 잠긴 덩어리 안에만 실어요(받는 앱이 그림을 받기 전에 자리를 잡음). 서버는 볼 수 없고, 모르는 옛 앱은 그냥 지나쳐요.
const sealedFile = (id, f, look) => ({ id, name: f.name, mime: f.mime, size: f.size, key: e2ee.toBase64url(f.key), ...(f.w ? { w: f.w, h: f.h } : {}), ...(look ? { look } : {}) });
// 동영상의 작은 첫 장면 { p: JPEG(base64), s: 길이(초) }: 받는 앱은 동영상을 누르기 전에 내려받지 않으므로(하나에 20MB 까지) 보낼 때 잠긴 글 안에 함께 담아요.
// 서버에는 보이지 않고, 모르는 앱은 지나쳐요. 화면·AI 로 가는 글 정보(meta.files)에는 싣지 않고 Content.lookOf 로 따로 찾아요.
export const LOOK_MAX = 12000; // base64 글자 수(JPEG 약 9KB). 넘으면 담지 않아요
const LOOK_ROOM = 18000; // 첫 장면을 담은 글에 남겨 두는 자리(한글 4,500자쯤): 첫 장면을 모르는 앱(1.0.97)은 글을 길게 고칠 때 빼지 못해요
const LOOKS_MAX = 400; // 기기 메모리에 들고 있을 수. 버려도 글을 다시 풀면 돌아와요
const isVideo = (f) => /^video\//.test(String(f?.mime || '')) || /\.(?:mp4|mov|m4v|webm)$/i.test(String(f?.name || ''));
function cleanLook(v) {
  if (typeof v?.p !== 'string' || v.p.length > LOOK_MAX || !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(v.p)) return null; // JPEG 만
  return { p: v.p, ...(Number.isFinite(v.s) && v.s > 0 && v.s < 360000 ? { s: Math.round(v.s * 10) / 10 } : {}) };
}
/** 기기에 남길 파일 하나의 열쇠와 nonce. digest: 그 파일 내용의 지문(같은 열쇠·nonce 로 다른 내용을 잠그지 않게 uploadFile 이 확인) */
export const newSeal = (digest) => ({ key: e2ee.toBase64url(e2ee.newKey()), nonce: e2ee.toBase64url(e2ee.randomBytes(12)), digest });
/** 찍은 위치를 빼고 남았는지 봄(부른 자리에서 바로) */
const cleanHere = async (bytes) => { const plain = clearPlace(new Uint8Array(bytes).slice()); return { bytes: plain, left: placeLeft(plain) }; };
const openSeal = ({ key, nonce }) => ({ key: e2ee.fromBase64url(key), nonce: e2ee.fromBase64url(nonce) });
// 화면에 넘기는 첨부 하나(열쇠는 넘기지 않음)
const shownFile = (id, f) => ({ id, name: f.name, mime: f.mime, size: f.size, image: PICTURE_MIME.includes(f.mime), ...(f.w ? { w: f.w, h: f.h } : {}) });
// 받은 첨부 정보에서 쓸 것만(열쇠는 따로 확인함)
const fileFacts = (f) => ({ name: String(f.name || '파일').slice(0, 200), mime: String(f.mime || 'application/octet-stream').slice(0, 100), size: Number(f.size) || 0, ...cleanDims(f.w, f.h) }); // hangul-ok: fallback file name kept in the stored message text
/**
 * 스레드 답글을 채널에도 올린 사본이 가리키는 파일 → { reply: 답글 번호, files } | null. 파일은 답글에 붙은 것 하나뿐이라(서버도 두 글에 붙이지 않음)
 * 사본에는 보일 것만 있고 열쇠는 없어요. 열쇠는 늘 서버가 알려 주는 주인 글(답글)에서 찾아, 남의 파일에 엉뚱한 열쇠를 적어 넣을 수 없어요.
 */
// ids: 서버가 그 답글(meta.fromThreadReply)에 실제로 붙었다고 적어 준 파일 번호. 있으면 그 번호만 받아요(남의 파일 번호를 적어 이름과 열쇠를 바꿔치기하지 못하게). 옛 서버는 적지 않아요
function cleanThreadFiles(v, { fromThreadReply: reply, fromThreadFileIds: ids }) {
  if (!v || !Number.isSafeInteger(v.reply) || v.reply <= 0 || !Array.isArray(v.files)) return null;
  const own = (id) => !Array.isArray(ids) || (v.reply === reply && ids.includes(id));
  const files = v.files.slice(0, 20).filter((f) => /^[\w-]+$/.test(String(f?.id ?? '')) && own(String(f.id))).map((f) => shownFile(String(f.id), fileFacts(f)));
  return files.length ? { reply: v.reply, files } : null;
}
const MESSAGE_KINDS = ['chat', 'question', 'ai_draft', 'ai_note', 'redraft', 'decision_request', 'decision'];
const MID_MAX = 50000; // 한 방에서 기억해 두는 글 식별자 수(넘으면 비우고 다시 모음)

// 글을 올릴 때 서버로 보내는 칸(이 밖의 칸은 보내지 않습니다. 내용이 든 칸이 잠기지 않은 채 섞여 나가지 않게).
const MESSAGE_FIELDS = ['kind', 'asAi', 'files', 'parentId', 'threadId', 'targetUserId', 'targetUserIds', 'clientId']; // clientId: 화면이 붙인 글 식별자(다시 보내도 서버가 한 번만 만듦)
// botRequestBy: 남이 부른 봇 호출의 답에 붙는 "○○님의 요청"(부른 사람 번호). 서버가 원문 글쓴이와 같은지 확인해요(docs/features.md "봇").
// botHop: 봇끼리 이어 부르기 횟수(3.7). 서버가 부모 글로 다시 계산하고 다르면 거절해요(앱은 보통 보내지 않음).
// botHandoffOf: 작업 공간 결과를 [방에 올리기]로 올린 글이 이어지는 넘기기 카드(봇 답) 번호(3b). 서버가 그 카드의 주인·상태를 확인하고 카드를 done 으로 바꿔요.
// botHandoff(넘기기 카드)는 아래에서 따로 다뤄요: 제목·요약은 잠긴 덩어리(handoff)에만, 서버로는 상태 { state:'ask', open? }만 가요.
// svcMentions·svcBot·svcAskedBy: 서비스 봇 부르기와 봇 결과 글 표지(서버가 확인하는 번호만, server/src/svcBots.js)
const MESSAGE_META_FIELDS = ['replyTo', 'decisionMessageId', 'error', 'shared', 'needsDecision', 'dueAt', 'decisionKind', 'redraft', 'mentionAll', 'questionChanged', 'botRequestBy', 'botHop', 'botHandoffOf',
  'svcMentions', 'svcBot', 'svcAskedBy', 'fromThread', 'fromThreadFiles', 'fromThreadReply', 'draftId', 'roomMacro', 'botPlatform']; // botPlatform: 공유한 작업 공간 답을 만든 플랫폼 id(표시만, 서버가 형식 확인), roomMacro: 채팅방 봇 매크로 부르기 { item, rev? }(서버가 확인, server/src/roomBot.js), fromThread: 스레드 답글을 채널에도 올린 글의 원글 번호(서버가 확인), fromThreadFiles: 그 답글에 붙은 파일 수(표시만), draftId: 판정 요청이 달린 봇 답 글 번호(서버가 정함)
// 서버가 준 meta 가운데 내용이 들어갈 수 있는 칸. 풀기 전에 지워, 잠긴 덩어리에서 나온 값만 화면·찾기·AI 로 가게 합니다.
const CONTENT_META = ['title', 'sources', 'note', 'text', 'body', 'quotes', 'questionBasis', 'ladder', 'l10n', 'consult', 'relay', 'threadFiles'];
// 봇이 다시 쓴 글에 접어 붙이는 에이전트 원문(b.relay { original }): 봇 글에만, 원문은 본문과 같은 글자 수 상한 안에서 따로 잠가요(msg.relay).
const RELAY_KINDS = ['chat', 'question', 'ai_draft', 'ai_note'];
// 협의 요청(질문의 consult 칸): 선택지·영향·인용은 잠긴 덩어리에만 두고 서버에는 meta.consult {v:1, n:선택지 수}만 보냅니다(평문 meta 로는 통과시키지 않아 MESSAGE_META_FIELDS 에 없음).
// 모양의 한도는 app/electron/consult.mjs 와 같아야 합니다(이 파일은 서버 시험에 복사되어 다른 모듈을 더 들일 수 없음).
const CONSULT_LABELS = ['A', 'B', 'C'];
const CONSULT_CHOICES = [...CONSULT_LABELS, 'other'];
function consultShape(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const issue = oneLine(raw.issue, 300);
  if (!issue || !Array.isArray(raw.options) || raw.options.length < 2 || raw.options.length > CONSULT_LABELS.length) return null;
  const options = raw.options.map((o, i) => ({ label: CONSULT_LABELS[i], text: oneLine(o?.text, 200), impact: oneLine(o?.impact, 200) }));
  if (options.some((o) => !o.text)) return null;
  const quotes = (Array.isArray(raw.quotes) ? raw.quotes : []).map((q) => ({ src: oneLine(q?.src, 200), text: oneLine(q?.text, 160) })).filter((q) => q.src && q.text).slice(0, 3);
  return { issue, why: oneLine(raw.why, 300), options, quotes, stageId: oneLine(raw.stageId, 100) };
}
// 고른 답이 맞지 않으면 true: 안 이름은 A~C 나 other 이고, 안을 골랐으면 그 안의 글이, other 면 메모가 있어야 합니다. labels 를 주면(그 질문의 안 이름들) 그 안에서만 고를 수 있어요.
function badConsultChoice(c, labels = null) {
  const choice = c?.choice;
  if (!CONSULT_CHOICES.includes(choice) || (labels && choice !== 'other' && !labels.includes(choice))) return true;
  if (choice === 'other') return !String(c.note ?? '').trim();
  return typeof c.optionText !== 'string' || !c.optionText.trim();
}
// 채팅방 봇 항목의 문구 칸을 다듬고 확인해요(잠그기 전). 문구는 비울 수 없고, 매크로는 / 뒤에 쓰는 이름(띄어쓰기 없음)과 한 줄 설명을 함께 잠가요.
function roomBotValue(kind, v) {
  const text = String(v.text ?? '').trim();
  if (!text) throw refuse('empty', 'errors.empty');
  if (text.length > ROOM_BOT_TEXT_MAX) throw refuse('too_long', 'core.content.tooLong', { limit: ROOM_BOT_TEXT_MAX, size: text.length });
  if (kind !== 'macro') return { text };
  const name = String(v.name ?? '').trim().replace(/^\/+/, '');
  if (!ROOM_MACRO_NAME_RE.test(name)) throw refuse('bad_room_macro_name', 'core.content.badRoomMacroName', { max: 32 });
  return { name, desc: oneLine(v.desc, ROOM_MACRO_DESC_MAX), text };
}
// 서비스 봇 글의 봇 이름 칸(core/botName.mjs svcNameField 와 같은 규칙. 이 파일은 server/test/support 에 사본이 있어 다른 핵심 모듈을 더 들이지 않아요)
const svcNameField = (m) => {
  if (!m?.authorIsAi) return {};
  const raw = typeof m.meta?.svcBot?.name === 'string' ? m.meta.svcBot.name : typeof m.svcName === 'string' ? m.svcName : '';
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
  return name ? { svcName: name } : {};
};
// 줄인 사본의 봇 이름 칸: 서비스 봇 이름, 사람의 봇이면 서버가 실은 별칭
const botNameField = (m) => {
  const svc = svcNameField(m);
  return m?.authorIsAi && !svc.svcName && typeof m.authorBotAlias === 'string' && m.authorBotAlias ? { authorBotAlias: m.authorBotAlias.slice(0, 40) } : svc;
};
const SEALED_MAX = 100000; // 서버가 받는 잠긴 글의 크기 상한(server.js 의 SEALED_MAX 와 같은 값). 고른 글을 붙인 질문은 앱이 먼저 확인합니다.

// 본문(JSON)이 있어도 잠글 것이 없는 요청(허용 목록). 여기에도 없고 아래 seal 의 규칙에도 맞지 않는 본문 있는 요청은 보내지 않습니다.
// 방·공간의 이름과 설명, 역할은 서버가 아는 값입니다(docs/e2ee-design.md 3절). 열쇠·열쇠 기억은 이미 잠긴 값입니다.
const ID = '\\d+';
const PLAIN_BODY = [
  ['POST', `/api/rooms`], ['POST', `/api/dm`], ['POST', `/api/spaces`],
  ['POST', `/api/rooms/${ID}/invite-links`], ['POST', '/api/invite-links/accept'],
  ['PATCH', `/api/me`], ['PATCH', `/api/admin/settings`], ['POST', `/api/admin/users/${ID}`], ['PATCH', `/api/admin/users/${ID}`],
  // 회사 관리(가입 승인·거절, 서브·대표 관리자, 가입 방식, 구성원 목록에서 숨기기)와 나를 구성원 목록에서 숨기기는 상태·번호·켬/끔만 담는 평문이에요.
  ['PATCH', `/api/org/users/${ID}`], ['PATCH', `/api/org/users/${ID}/hidden`], ['PATCH', `/api/org/users/${ID}/scope`], ['PUT', '/api/org/home'], ['PATCH', `/api/org/admins/${ID}`], ['PATCH', `/api/org/admins/main/${ID}`],
  ['PATCH', `/api/org/settings`], ['PUT', `/api/me/directory-hidden`],
  ['PATCH', `/api/spaces/${ID}`], ['POST', `/api/spaces/${ID}/(?:delete|restore|members|keys)`], ['PATCH', `/api/spaces/${ID}/members/${ID}`],
  ['POST', `/api/keys/(?:requests|requests/review|grants|trust|pins)`],
  ['POST', `/api/rooms/${ID}/(?:join|join-public|reopen|leave|clear|members|read|keys)`], ['POST', `/api/rooms/${ID}/stage/(?:advance|pass/cancel)`], ['PATCH', `/api/rooms/${ID}/prefs`],
  ['POST', `/api/rooms/${ID}/threads/${ID}/read`], ['POST', `/api/rooms/${ID}/messages/${ID}/(?:reactions|pin|close|claim|poll|poll/close)`],
  // 대화방 게임의 행동(참가·나가기·시작·수·취소·끝내기)은 번호·좌표·선택만 담는 평문입니다(games/index.mjs, docs/e2ee-design.md 3절).
  // AI 심판 말놀이(5단계)의 판정·출제·심판 바꾸기·사람끼리 판정도 게임 상태라 평문이에요(사용자 확정: 퀴즈 정답·끝말잇기 단어는 서버 평문 게임 상태).
  ['POST', `/api/rooms/${ID}/games/${ID}/(?:join|leave|start|move|cancel|end|judge|hidden|referee|human|judge-claim)`],
  ['POST', `/api/logout`],
  // 개선 요청은 서버 관리자가 읽는 평문입니다(방 대화처럼 잠그지 않음).
  ['POST', `/api/feedback`], ['PATCH', `/api/feedback/${ID}`], ['POST', `/api/feedback/${ID}/(?:submit|issue)`],
  // 내 진행 방식(단계·작업 흐름·AI 지침 서식)은 본인만 읽는 평문입니다(방 설명처럼 서버가 볼 수 있음, 화면에 안내).
  ['POST', `/api/me/stage-presets`], ['PATCH', `/api/me/stage-presets/${ID}`],
  // 사용자별 설정(즐겨찾는 사람·대화 그룹)은 본인만 읽는 평문입니다(서버가 값의 모양을 검사함, server/src/userSettings.mjs).
  ['PUT', `/api/me/settings/[A-Za-z]+`],
  // 북마크 함께 쓰기(core/bookmarkSync.mjs)는 채널·메시지 번호와 누른 때만 보내요(글 내용·미리보기 없음).
  ['POST', '/api/me/bookmarks'],
  // 사람의 봇 별칭과 대화별 "다른 사람이 내 봇 부르기"는 서버가 알아야 하는 평문입니다(다른 사람이 @별칭 으로 부르고, 서버가 호출을 막음).
  ['PUT', `/api/me/bot`], ['PUT', `/api/rooms/${ID}/me/bot-others`],
  // 봇 기본 플랫폼을 따르게 대화 고정 풀기(평문 번호·플랫폼 id), 봇끼리 대화 [이어 하기]·[멈추기](내용 없음), docs/features.md "봇"
  ['POST', `/api/me/bot/unpin`], ['POST', `/api/rooms/${ID}/messages/${ID}/bot-continue`], ['POST', `/api/rooms/${ID}/messages/${ID}/bot-again`], ['POST', `/api/rooms/${ID}/messages/${ID}/bot-stop`], ['POST', `/api/rooms/${ID}/bot-chain/stop`],
  // 넘기기 카드 상태(3b): { state } 만 보내요(제목·요약은 봇 답의 잠긴 본문 안)
  ['PATCH', `/api/rooms/${ID}/messages/${ID}/bot-handoff`],
  // 채팅방 봇 켜기·끄기·이름(채널 제목처럼 평문). 문구·매크로는 아래 seal 의 #sealRoomBotItem 이 잠가요.
  ['PATCH', `/api/rooms/${ID}/bot`],
  // 나만 읽는 잠긴 값(방 기억): 본문은 이미 내 공개 열쇠로 잠근 값이에요(core/sealed.mjs, 서버는 읽지 못함).
  ['PUT', `/api/me/sealed/[a-z]{1,20}:[A-Za-z0-9_-]{1,64}`],
  // 작업 공간 상태(docs/features.md "작업 공간"): 있음·상태·플랫폼만 평문이고, 보이기용 값(sealed)은 이미 내 공개 열쇠로 잠근 값이에요.
  ['PUT', `/api/rooms/${ID}/workspace`],
  // 서비스 봇(server/src/svcBots.js): 이름·핸들·상태·누가 부를 수 있나·배치·대기열 받기·실행 상태는 서버가 알아야 하는 평문이고,
  // 목적·지시(sealed)·실행 요약(summary)은 이미 내 공개 열쇠로 잠근 값이에요. 사진은 사람 사진처럼 평문이에요.
  ['POST', '/api/svc-bots'], ['PATCH', `/api/svc-bots/${ID}`], ['PUT', `/api/svc-bots/${ID}/photo`], ['PUT', `/api/rooms/${ID}/svc-bots/mine`],
  ['POST', '/api/svc-bots/inbox/claim'], ['POST', '/api/svc-bots/inbox/[A-Za-z0-9_-]{22}/(?:lease|ack|release|retry)'], ['PATCH', `/api/svc-bots/runs/${ID}`], ['POST', `/api/svc-bots/runs/${ID}/stop`],
  // 봇 대화·[지금 실행](server/src/svcBots.js ask): 종류·결과 올릴 곳은 평문이고, 대화 글(sealed)은 이미 내 공개 열쇠로 봉한 값이에요.
  ['POST', `/api/svc-bots/${ID}/ask`],
  // 트리거(server/src/svcTriggers.js): 예약 시각·동작·상태·거르기는 서버가 알아야 하는 평문이고, 지시문(sealed)은 이미 내 공개 열쇠로 잠근 값이에요.
  ['POST', `/api/svc-bots/${ID}/triggers`], ['PATCH', `/api/svc-bots/${ID}/triggers/${ID}`], ['POST', `/api/svc-bots/${ID}/triggers/${ID}/rotate`],
  // 외부 연결(server/src/svcConnect.js, PR 8): 봇마다 연결 켜기·끄기, 외부 계정 잇기, 목록 밖 요청에 답하기, 공개 주소 확인은 평문(번호·상태·외부 계정 번호)이에요.
  // 원본에 답(reply)의 본문은 서버가 외부(GitHub·Slack 등)에 쓰는 글이라 평문으로 보내고, 서버는 메모리에서만 다뤄요(설계안 4.4·공급자별 정리 표).
  ['PUT', `/api/svc-bots/${ID}/connectors/[a-z][a-z0-9-]{1,20}`], ['POST', '/api/svc-connect/identities(?:/unlink)?'], ['POST', '/api/svc-connect/server/check'],
  ['POST', '/api/svc-bots/ext-asks/[A-Za-z0-9_-]{22}'], ['POST', `/api/svc-bots/${ID}/ext-allow/remove`], ['POST', `/api/svc-bots/runs/${ID}/reply`],
  // GitHub 앱 연결(server/src/connectors/github.js, PR 9): 앱 만들기·손 입력(관리자가 GitHub 에서 받은 앱 번호·개인 키·웹훅 비밀값을 서버가 받아
  // 서버 보관 열쇠로 잠가 둠), 설치·계정 잇기 시작(봇 번호만)은 서버가 알아야 하는 평문이에요.
  ['POST', '/api/svc-connect/github/(?:manifest|app|app/key|app/webhook-secret|link|install)'], ['POST', `/api/svc-connect/github/installs/${ID}/again`],
  // GitLab·Jira 연결(server/src/connectors/gitlab.js·jira.js, PR 10): 사람이 넣은 주소·토큰(서버가 확인해 서버 보관 열쇠로 잠가 둠)·웹훅 다시 만들기·비밀값 바꾸기·접두어
  ['POST', '/api/svc-connect/gitlab'], ['POST', '/api/svc-connect/gitlab/link'], ['POST', `/api/svc-connect/gitlab/${ID}/(?:hooks|secret)`],
  ['POST', '/api/svc-connect/jira'], ['POST', '/api/svc-connect/jira/link'], ['PATCH', `/api/svc-connect/jira/${ID}`], ['POST', `/api/svc-connect/jira/${ID}/(?:hook|secret)`],
  // Slack 연결(server/src/connectors/slack.js, PR 11): 워크스페이스 구성 토큰(서버가 바로 갱신해 서버 보관 열쇠로 잠가 둠)·토큰 잊기·계정 잇기 시작(팀 번호),
  // 봇 앱 다시 만들기·설치 시작·관리자 승인 표시·DM 받기 켬/끔(번호·켬/끔만)
  ['POST', '/api/svc-connect/slack'], ['POST', '/api/svc-connect/slack/link'], ['POST', `/api/svc-connect/slack/${ID}/forget`],
  ['POST', `/api/svc-bots/${ID}/slack/(?:app|install|admin|dm)`],
  // Google 연결(server/src/connectors/google.js, PR 12): 이 Mac 의 로그인 알림(메일·이은 Mac·범위·테스트 모드, 토큰은 보내지 않음)·상태(다시 로그인 필요)는 평문이고,
  // 새 메일·일정(google/event)은 이미 내 공개 열쇠로 봉한 값(번호는 해시)이에요. Mac 이 쓴 원본 답의 결과(local-reply)는 상태만이에요.
  // 회사가 함께 쓰는 클라이언트(google/company)는 서버가 받아 서버 보관 열쇠로 잠가 둬요.
  ['PUT', '/api/svc-connect/google(?:/company)?'], ['POST', '/api/svc-connect/google/company/client'], ['POST', `/api/svc-connect/google/${ID}/state`], ['POST', `/api/svc-bots/${ID}/google/event`], ['POST', `/api/svc-bots/runs/${ID}/local-reply`],
  // 둘러보기·기억 정리(PR 13): 끝난 실행에 주인이 다는 표시(제안 번호·asked·dismissed, 기억 정리 reverted)는 내용 없는 평문이에요.
  ['POST', `/api/svc-bots/runs/${ID}/marks`],
  // 내 메모(홈 대시보드, core/memos.mjs): 번호·고정·판 번호는 평문이고, 글(sealed)은 이미 내 공개 열쇠로 잠근 값이에요.
  ['POST', '/api/me/memos'], ['PATCH', '/api/me/memos/[A-Za-z0-9_-]{22}'],
  // 로그인한 기기 이름 바꾸기: 기기 이름은 앱이 알려 주는 기기 이름처럼 서버가 아는 평문이에요(설정 › 로그인한 기기).
  ['PATCH', '/api/me/devices/[0-9a-f]{24}'],
].map(([method, pattern]) => [method, new RegExp(`^${pattern}$`)]);

// 앱이 보내기 전에 돌려보내는 요청(서버가 400 으로 거절하던 것과 같은 코드·문구)
// 화면에 보이는 오류: 메시지는 한국어(옛 호출자·로그)로 두고 key·params 에 사전 열쇠를 실어, 화면이 보는 사람의 언어로 그려요.
const shown = (code, key, params) => Object.assign(new e2ee.E2eeError(code, koT(key, params)), { key, params });
const refuse = (code, key, params = {}, status = 400) => Object.assign(shown(code, key, params), { status });
// The mobile outbox renders Error.message directly. Keep the key for other views.
function rejectBlocked(code) {
  if (!code) return;
  const key = 'core.moderation.' + code;
  throw Object.assign(new e2ee.E2eeError(code, t(key)), { key, status: 400 });
}
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const oneLine = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
// 첫 줄(max 자까지). 자르면 끝에 …(글자 반쪽은 남기지 않음)
const firstLine = (text, max) => {
  const line = String(text || '').split('\n')[0];
  return line.length > max ? `${line.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : line;
};
// 풀지 못한 까닭: 열쇠를 아직 못 받았으면(또는 로그인 전이면) 'waiting', 내용이 바뀌었거나 다른 자리의 값이면 'failed',
// 서버에 본문이 없는 옛 글인데 이 Mac 에 받아 둔 것도 없으면 'gone'(볼 수 없는 글. 화면에 그리지 않음)
const lockOf = (e) => (e?.code === 'gone' ? 'gone' : ['key_waiting', 'locked'].includes(e?.code) ? 'waiting' : 'failed');
// 서버에 본문이 없는 글인지(서버가 대화를 보관하기 전에 내용이 지워진 옛 글, 1:1 대화를 둘 다 나간 글). 줄은 남아 있고 body 가 비어 있습니다.
const isPurged = (m) => !!m && !m.deleted && m.kind !== 'system' && (m.purged === true || m.body === '');

/** 이름을 그리기 전의 값(찾기 색인이 저장할 것). 기호 열쇠라 화면으로 넘어가지 않아요 */
export const STORED = Symbol('stored');
const SEEN_NAMES_MAX = 5000; // 방마다 기억하는 이름 수
const NOT_NAMES = new Set(['삭제된 계정', '알 수 없음']); // hangul-ok: 서버가 이름 대신 싣는 저장 값(displayNames.mjs)

export function hideDeletedAuthor(message, authors) {
  if (!message || !authors.has(message.authorId)) return message;
  const { keyVersion, deleteSig, decision, ...rest } = message;
  return { ...rest, authorName: '삭제된 계정', body: '', meta: {}, reactions: [], deleted: true }; // hangul-ok: 서버가 지운 계정에 남기는 이름과 같은 저장 값(server/test/accountDeletion.test.js)
}

export function hideBlockedAuthor(message, authors) {
  if (!message || message.kind === 'system' || message.concealed) return message;
  if (!authors.has(message.authorId)) {
    const quotes = message.meta?.quotes;
    const hideQuote = quotes?.some((q) => authors.has(q.authorId));
    const hideDecision = authors.has(message.decision?.decidedBy);
    if (!hideQuote && !hideDecision) return message;
    return { ...message,
      ...(hideQuote ? { meta: { ...message.meta, quotes: quotes.filter((q) => !authors.has(q.authorId)) } } : {}),
      ...(hideDecision ? { decision: { ...message.decision, title: '', note: '' } } : {}) };
  }
  const { id, roomId, threadId, authorId, bodyRev, createdAt, deleted, kind, thread } = message;
  return { id, roomId, threadId, authorId, bodyRev, createdAt, deleted, kind, thread,
    body: '', meta: {}, reactions: [], blockedByViewer: true, concealed: true };
}

/**
 * 본문에서 @이름 으로 부른 사람을 찾습니다(방 구성원 기준). 서버는 본문을 읽지 않으므로 앱이 골라서 번호 목록만 보냅니다.
 * 화면이 자동완성에서 고른 사람(picked)을 주면 그 사람만 부릅니다(동명이인 전원에게 알림이 가지 않게).
 * 고른 사람 정보가 없으면 본문에서 찾되, 긴 이름부터 맞춰 "@김민수"가 "김민"까지 부르지 않게 합니다.
 * @param {Array<{userId: number, name: string}>} members
 */
export function findMentions(text, members, picked = null) {
  if (Array.isArray(picked)) {
    const ids = new Set(picked.map(Number));
    return members.filter((m) => ids.has(m.userId) && text.includes('@' + m.name)).map((m) => m.userId);
  }
  const names = [...new Set(members.map((m) => m.name))].sort((a, b) => b.length - a.length);
  const hit = new Set();
  let rest = text;
  for (const name of names) {
    if (!name || !rest.includes('@' + name)) continue;
    hit.add(name);
    rest = rest.split('@' + name).join(' ');
  }
  return members.filter((m) => hit.has(m.name)).map((m) => m.userId);
}

const knownPeople = (names) => Object.entries(names || {}).map(([id, name]) => ({ userId: Number(id), name })).filter((p) => p.userId > 0 && typeof p.name === 'string');

// 응답 안에 열쇠를 기다리느라 못 푼 것이 있는지(얕게 훑습니다: 응답 → 목록 → 항목 → 그 안의 한 겹).
function waitsForKey(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 3) return false;
  if (value.locked === 'waiting' || value.aiGuideLocked === 'waiting' || value.linkLocked === 'waiting' || value.directionLocked === 'waiting' || value.noteLocked === 'waiting' || value.keyState === 'waiting') return true;
  for (const v of Array.isArray(value) ? value : Object.values(value)) if (v && typeof v === 'object' && waitsForKey(v, depth + 1)) return true;
  return false;
}

// 같은 clientId 로 적어 둘 약속·salt 짝 수와 clientId 수(메모리 상한)
const PLEDGES_PER_CLIENT = 16;
const PLEDGE_CLIENTS_MAX = 64;
/**
 * 바로 시작하는 게임을 올린 응답의 게임이 약속대로 만들어졌는지 봅니다. 약속(seedHash)과 그 뒤에 만든 salt 가 한 짝으로 맞아야 해요
 * (서버가 앞 시도에서 본 salt 에 맞춰 고른 씨앗을 새 약속으로 줘도, 그 약속은 새 salt 와만 짝이라 알아채요).
 * repeated: 같은 clientId 로 이미 만든 글을 서버가 돌려준 것이라 이번 약속은 쓰이지 않았어요. 앞 시도의 짝(prior) 가운데 하나와 맞아야 하고,
 * 앞 시도를 모르면(앱을 다시 켬) 거짓 경고 대신 공개된 씨앗(끝·취소 뒤)이 seedHash 와 맞는지만 봐요.
 */
function checkPledge(out, pledged, prior) {
  const game = out?.messages?.[0]?.game;
  const same = (p) => game?.seedHash === p.seedHash && game?.salt === p.salt;
  if (out?.repeated) {
    if (!game) return;
    if (prior.length ? prior.some(same) : game.seed == null || (SEED_RE.test(game.seed) && seedHashOf(game.seed) === game.seedHash)) return;
  } else if (same(pledged)) return;
  throw shown('seed_mismatch', 'core.content.seedMismatch');
}

// 이름·제목처럼 한 줄이어야 하는 값: 줄바꿈과 제어 문자·zero-width·bidi 문자를 빈칸으로 바꾸고, 넘치면 자르고 "…"(블록 안에서 새 줄로 지시를 흉내 내지 못하게).
// 앱 전체가 이 함수 하나를 써요(electron/prompts.mjs 가 다시 내보냄).
export function oneLineName(text, max = 200) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

// 맡겨진 할 일을 [승인]할 때 보내는 제목·메모(flowRunner.resolveAssigned)와, 그 값을 잠글 때 적히는 꼴(#sealTaskEdit).
// 글쓴이 비교는 앞 값에도 이 두 함수를 똑같이 적용해 "그대로 승인"을 고친 것으로 보지 않아요(3a-2 4차).
export const sentTaskTitle = (v) => oneLineName(v, TASK_TITLE_MAX);
export const sentTaskNote = (v) => String(v ?? '').trim().slice(0, TASK_NOTE_MAX);
/** 앞 값을 "그대로 승인해 보냈다면 잠길 꼴"로(순수, #sealTaskEdit 의 oneLine·clean 과 같음). 글쓴이 비교에 써요. */
// ── 넘기기 카드(docs/ACP.md "봇 → 작업 공간 넘기기"): 봇이 낸 제목·요약은 남의 글에서 나올 수 있어 카드에서 주인을 속이지 못하게 모양을 좁혀요.
// 제목은 한 줄(제어·zero-width·bidi 문자 없음) 60자, 요약은 줄마다 같은 문자를 지우고 빈 줄을 줄여 6줄·600자까지. 잠글 때와 풀 때 같은 함수를 써요.
export const HANDOFF_TITLE_MAX = 60;
export const HANDOFF_SUMMARY_MAX = 600;
export const HANDOFF_SUMMARY_LINES = 6;
export const HANDOFF_STATES = Object.freeze(['ask', 'accepted', 'declined', 'done']);
// [넘기기] 한 번의 시도 표(3b 검토 F2): accepted 로 바꿀 때 함께 보내 서버가 카드에 적어요. 응답을 잃어도 다시 읽어 내 시도인지 알아요.
export const HANDOFF_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
export const cleanHandoffTitle = (v) => oneLineName(v, HANDOFF_TITLE_MAX);
export function cleanHandoffSummary(v) {
  const lines = String(v ?? '').split(/\r\n|\r|\n|\u2028|\u2029/).map((l) => oneLineName(l, HANDOFF_SUMMARY_MAX)).filter(Boolean);
  let out = lines.slice(0, HANDOFF_SUMMARY_LINES).join('\n');
  const cut = lines.length > HANDOFF_SUMMARY_LINES || out.length > HANDOFF_SUMMARY_MAX;
  if (out.length > HANDOFF_SUMMARY_MAX) out = out.slice(0, HANDOFF_SUMMARY_MAX);
  return cut ? `${out.replace(/…$/, '')}…` : out;
}
// 넘기기 카드의 요청 글 지문(3b 검토 F1): 봇이 읽은 부른 글·인용 글마다 { id, h }(풀린 본문·첨부 목록의 SHA-256, 64자 16진).
// 카드가 생긴 뒤 글이 바뀌면 [넘기기]가 넘기지 않아요. 지문은 잠긴 덩어리에만 두고 모양만 확인해요(만드는 곳은 electron/workspaceHandoff.mjs).
export const HANDOFF_PRINTS_MAX = 6;
export function cleanHandoffPrints(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const p of v.slice(0, HANDOFF_PRINTS_MAX)) {
    if (!p || typeof p !== 'object' || !Number.isSafeInteger(p.id) || p.id <= 0 || typeof p.h !== 'string' || !/^[0-9a-f]{64}$/.test(p.h)) return [];
    out.push({ id: p.id, h: p.h });
  }
  return out;
}
export const asApprovedTitle = (v) => oneLine(sentTaskTitle(v), TASK_TITLE_MAX);
export const asApprovedNote = (v) => clean(sentTaskNote(v), TASK_NOTE_MAX);

/**
 * 할 일 칸마다 처음 쓴 사람(3a-2, 순수). prev: 앞 판의 authors(openAuthors 로 믿을 수 있는 것만), by: 지금 잠그는 사람,
 * fields: { 칸: [고치려고 보냈는지, 새 값, 앞 값] }. 보냈고 값이 실제로 달라졌을 때만 by, 아니면 앞 사람(없으면 넣지 않음 = 모름).
 */
export function taskAuthors(prev, by, fields) {
  const out = {};
  // 빈칸만 다른 것은 고친 것이 아니에요(보내는 쪽이 앞뒤 빈칸·겹친 빈칸을 정리해 보내도 글쓴이가 바뀌지 않게: 남이 쓴 칸을 그대로 [승인]해 내 글로 세탁하지 못함)
  const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  for (const [key, [sent, next, before]] of Object.entries(fields)) {
    if (!norm(next)) continue;
    const changed = sent && norm(next) !== norm(before);
    const who = changed ? by : prev?.[key];
    if (Number.isSafeInteger(who)) out[key] = who;
  }
  return out;
}

/** 잠긴 authors 를 풀어 믿을 수 있는 것만(순수): "보는 사람(나)이 썼다"는 표시는 내가 잠근 판에서만 받아요. → { title, note, handoff, result } (모르면 null) */
export function openAuthors(raw, by, viewer) {
  const pick = (v) => (Number.isSafeInteger(v) && (v !== viewer || by === viewer) ? v : null);
  const a = raw && typeof raw === 'object' ? raw : {};
  return { title: pick(a.title), note: pick(a.note), handoff: pick(a.handoff), result: pick(a.result) };
}

export class Content {
  /**
   * @param {object} o
   * @param {import('./keys.mjs').KeyVault} o.vault 열쇠 보관소
   * @param {(method: string, path: string, body?: object) => Promise<object>} o.api 방 서버에 요청을 보내는 함수(실패하면 code 가 붙은 오류를 던짐)
   * @param {(path: string, bytes: Uint8Array, headers?: object) => Promise<{file: {id: string}}>} [o.upload] 잠근 첨부를 올리는 함수
   * @param {(path: string) => Promise<{bytes: Uint8Array, messageId?: number}>} [o.download] 잠긴 첨부를 받는 함수
   * @param {number} [o.resyncGapMs] 열쇠가 없어 못 푼 응답을 보고 열쇠를 다시 맞추는 최소 간격
   * @param {(messages: object[]) => void} [o.onMessages] 응답·실시간 이벤트의 글을 푼 뒤에 그 글들을 알려 줄 곳(이 Mac 의 찾기 색인이 받음)
   * @param {import('./store.mjs').RoomStore} [o.store] 이 기기의 대화 보관소(사본. Mac 은 chatStore.mjs 의 ChatStore, 폰은 store.mjs 의 MemoryStore). 푼 글의 내용과 첨부를 여기에 두어 빨리 보여 주고,
   *   서버에 본문이 없는 옛 글(서버가 대화를 보관하기 전에 내용이 지워진 글)은 여기서 꺼내 보여 줍니다. 없으면(시험 등) 서버에 있는 것만 봅니다.
   * @param {'always'|'open'} [o.keepFiles] 글에 붙은 첨부를 이 기기로 받아 두는 때. 'always'(Mac: 글을 푸는 대로 미리 받음) ·
   *   'open'(저장 공간이 작은 기기: 미리 받지 않고 그 파일을 열 때만 받음). 원본은 방 서버에 있으므로 어느 쪽이든 열 수 있습니다.
   * @param {(file: { name: string, bytes: Uint8Array }) => Promise<{ p: string, s?: number } | null>} [o.videoLook] 올리는 동영상의 첫 장면을 읽는 함수(Mac electron/videoLook.mjs)
   * @param {(files: { names: string[], attaching: boolean }) => Promise<boolean>} [o.askPlace] 찍은 위치를 빼지 못한 사진·동영상들을 그대로 붙일지(attaching)·보낼지 한 번에 묻는 함수. 없으면 묻지 않고 보냄
   * @param {(bytes: Uint8Array) => Promise<{ bytes: Uint8Array, left: boolean }>} [o.cleanPlace] 찍은 위치를 빼고 남았는지 보는 일(20MB 면 1초쯤). 앱은 화면을 막지 않는 자리에서 하는 것을 넘김
   */
  constructor({ vault, api, upload = null, download = null, resyncGapMs = 3000, onMessages = null, store = null, keepFiles = 'always', videoLook = null, askPlace = null, cleanPlace = cleanHere, liveNames = null }) {
    this.vault = vault;
    this.liveNames = liveNames; // 방 서버가 글마다 지금 이름을 실어 주는지(/api/health 의 liveNames). 옛 서버면 이름을 글자 그대로 둬요
    this.videoLook = videoLook;
    this.askPlace = askPlace;
    this.cleanPlace = cleanPlace;
    this.placeKept = new Set(); // 위치가 남은 채로 보내겠다고 한 파일의 지문(다시 보낼 때 또 묻지 않게). 메모리에만
    this.placeAsks = new Map(); // 물어야 하는 파일의 지문 → 이름
    this.placeTurn = null; // 묻는 창은 한 번에 하나
    this.keepFilesWhen = keepFiles === 'open' ? 'open' : 'always';
    this.onMessages = onMessages;
    this.store = store;
    this.caching = new Set(); // 이 Mac으로 받아 두는 중인 첨부 번호
    // 받은 응답에 "열쇠를 기다리는 중"인 것이 있으면 열쇠를 한 번 다시 맞춰 봅니다. 그 일을 되풀이하는 최소 간격입니다.
    this.resyncGapMs = resyncGapMs;
    this.resyncAt = 0;
    this.api = api;
    this.upload = upload;
    this.download = download;
    // 첨부를 푸는 데 필요한 것(파일 번호 → { roomId, key, name, mime, size }). 글을 풀 때와 내가 올릴 때 채웁니다. 메모리에만 둡니다.
    this.files = new Map();
    // 응답이 끊긴 업로드를 다시 보낼 때 같은 암호문·파일 열쇠를 재사용합니다.
    this.uploadDrafts = new Map(); // 재시도에 필요한 키·nonce·내용 지문만 보관합니다.
    this.uploadEpoch = 0;
    // "방 번호:파일 번호" → 글 번호: 채널 정보의 파일·링크에 보인 첨부가 어느 글에 붙었는지. 이번 실행에서 아직 풀지 않은 글의 첨부를 열 때
    // 그 글을 서버에서 다시 받아 열쇠를 얻는 데만 씁니다(열쇠는 여전히 서버가 그 글에 붙었다고 알려 준 파일만 받음). 메모리에만 둡니다.
    this.fileOwners = new Map();
    this.copiedFiles = new Map(); // "방 번호:파일 번호" → 채널 사본에 든 답글의 파일(열쇠 포함). 답글을 읽을 수 없을 때(원글보다 늦게 들어옴)만 써요
    this.looks = new Map(); // 동영상 첨부 번호 → 첫 장면(cleanLook)
    // 방마다 본 글 식별자(mid → 그 식별자를 쓴 가장 앞의 글 번호). 같은 잠긴 글을 다른 자리에 베껴 넣은 것을 알아보는 데 씁니다. 메모리에만 둡니다.
    this.mids = new Map();
    this.deletedAuthors = new Set();
    this.blockedAuthors = new Set();
    this.directRooms = new Set();
    this.reportedUnverifiedLookups = new Set();
    this.deletedFiles = new Set();
    // 바로 시작하는 게임을 올린 요청(잠근 본문) → 그 시도의 { seedHash(서버가 salt 를 보기 전에 약속한 값), salt(약속 뒤에 만든 값) }. 응답의 게임과 맞춰 봅니다(request).
    this.seedPledges = new WeakMap();
    // "주소|clientId" → 같은 글을 올린 시도들의 약속·salt 짝. 응답이 끊겨 같은 clientId 로 다시 올리면 서버가 처음 만든 글을 돌려주므로(repeated)
    // 그 글을 이번 약속이 아니라 앞 시도의 짝과 견줍니다. 메모리에만 둡니다(앱을 다시 켜면 모름 → 공개된 씨앗만 확인).
    this.gamePledges = new Map();
    // 방마다 이 기기가 본 이름 → 사람 번호. 이름을 바꿨거나 방을 나간 사람의 옛 이름이 든 글(바뀌기 전에 쓴 글·인용)을 잠글 때 누구인지 알아봐요. 메모리에만 둡니다.
    this.seenNames = new Map();
  }

  /** 이 방에서 본 이름을 기억해요. names: { 번호: 이름 } */
  rememberNames(roomId, names) {
    if (!Number.isSafeInteger(roomId)) return;
    for (const [id, name] of Object.entries(names || {})) {
      if (typeof name !== 'string' || !name.trim() || NOT_NAMES.has(name)) continue;
      const seen = this.seenNames.get(roomId) || this.seenNames.set(roomId, new Map()).get(roomId);
      seen.delete(name); // 마지막에 본 사람이 이기고, 오래된 것부터 버려요
      seen.set(name, Number(id));
      if (seen.size > SEEN_NAMES_MAX) seen.delete(seen.keys().next().value);
    }
  }
  #rememberMembers(roomId, members) {
    this.rememberNames(roomId, Object.fromEntries((Array.isArray(members) ? members : []).filter((m) => m?.userId).map((m) => [m.userId, m.name])));
  }
  // 지금 이 방의 누구의 이름도 아닌 것만(지금 구성원의 이름이 먼저예요)
  #oldNames(roomId, members) {
    const now = new Set(members.map((m) => m.name));
    return [...(this.seenNames.get(roomId) || [])].filter(([name]) => !now.has(name)).map(([name, userId]) => ({ userId, name }));
  }

  /** 로그아웃·로그인 만료: 가지고 있던 파일 열쇠를 지웁니다. */
  forget() {
    for (const f of this.files.values()) f.key.fill(0);
    this.files.clear();
    this.fileOwners.clear();
    for (const f of this.copiedFiles.values()) f.key.fill(0);
    this.copiedFiles.clear();
    this.looks.clear();
    this.placeKept.clear();
    this.placeAsks.clear();
    this.mids.clear();
    this.deletedAuthors.clear();
    this.blockedAuthors.clear();
    this.directRooms.clear();
    this.reportedUnverifiedLookups.clear();
    this.deletedFiles.clear();
    this.gamePledges.clear();
    this.seenNames.clear();
    this.uploadEpoch++;
    for (const draft of this.uploadDrafts.values()) draft.key.fill(0);
    this.uploadDrafts.clear();
  }

  /** 채널 정보의 파일·링크가 모은 첨부의 주인 글(owners: 파일 번호 → 글 번호, roomShelf.mjs). */
  fileHints(roomId, owners) {
    for (const [id, messageId] of owners) this.fileOwners.set(`${roomId}:${id}`, messageId);
  }

  /** 전부터 기억한 작성자 서명으로 확인된 계정 삭제만 기기의 대화·첨부 사본에 적용합니다. */
  async reconcileDeletedAuthors(serverId, extraAuthors = []) {
    const empty = { authors: [], removed: [] };
    if (!serverId || !this.vault.unlocked || !this.store?.cachedMessages) return empty;
    const generation = this.vault.generation;
    await this.store.ready;
    if (generation !== this.vault.generation) return empty;
    const candidates = new Set(extraAuthors);
    for (const { content } of this.store.cachedMessages()) candidates.add(content.by);
    const lookups = new Map();
    for (const author of candidates) {
      if (!Number.isSafeInteger(author) || author <= 0 || this.deletedAuthors.has(author)) continue;
      const key = this.vault.rememberedSigningKey(author);
      if (key) lookups.set(author, e2ee.authorDeletionLookup(serverId, author, key));
    }
    const ids = [...lookups.keys()];
    const authors = new Set();
    const pending = new Map();
    for (let start = 0; start < ids.length; start += 100) {
      const chunk = ids.slice(start, start + 100);
      const expected = new Map(chunk.map((id) => [lookups.get(id), id]));
      const out = await this.api('POST', '/api/me/deleted-author-proofs', { lookups: [...expected.keys()] });
      if (generation !== this.vault.generation) return empty;
      for (const item of Array.isArray(out?.proofs) ? out.proofs.slice(0, 100) : []) {
        if (!chunk.includes(item?.userId) || typeof item.requestId !== 'string' || typeof item.signature !== 'string') continue;
        if (item.requestId.length === 36 && !this.deletedAuthors.has(item.userId) &&
            this.vault.signedByCurrent(item.userId, e2ee.authorDeletionText(serverId, item.userId, item.requestId), item.signature)) authors.add(item.userId);
      }
      for (const lookup of Array.isArray(out?.unverified) ? out.unverified.slice(0, 100) : []) {
        if (expected.has(lookup)) pending.set(lookup, expected.get(lookup));
      }
    }
    const removed = [];
    for (const author of authors) this.deletedAuthors.add(author);
    if (authors.size) {
      for (const { roomId, id, content } of this.store.cachedMessages()) {
        if (!authors.has(content.by)) continue;
        const listed = (list, copy) => (Array.isArray(list) ? list : []).map((file) => ({ fileId: String(file?.id ?? ''), copy }));
        for (const { fileId, copy } of [...listed(content.files, false), ...listed(content.threadFiles?.files, true)]) {
          // 글에 적힌 번호는 쓴 사람의 말일 뿐이라, 다른 사람의 파일로 아는 것은 두어요. 사본에 적힌 것은 그 사람의 파일로 확인된 것만
          const known = this.files.get(fileId) || (copy ? this.copiedFiles.get(`${roomId}:${fileId}`) : null);
          if (!fileId || (known || copy) && known?.authorId !== content.by) continue;
          this.deletedFiles.add(fileId);
          this.copiedFiles.get(`${roomId}:${fileId}`)?.key.fill(0);
          this.copiedFiles.delete(`${roomId}:${fileId}`);
          this.files.get(fileId)?.key.fill(0);
          this.files.delete(fileId);
          this.fileOwners.delete(`${roomId}:${fileId}`);
          this.looks.delete(fileId);
        }
        this.store.remove(roomId, id);
        removed.push({ id, roomId, authorId: content.by, authorName: '삭제된 계정', body: '', meta: {}, deleted: true }); // hangul-ok: 서버가 지운 계정에 남기는 이름과 같은 저장 값(server/test/accountDeletion.test.js)
      }
      this.#tell(removed);
      await this.store.flush?.();
      if (generation === this.vault.generation) this.store.compactDeletedMessages?.();
    }
    if (generation !== this.vault.generation) return empty;
    const unverified = [];
    for (const [lookup, id] of pending) {
      if (this.deletedAuthors.has(id) || this.reportedUnverifiedLookups.has(lookup)) continue;
      this.reportedUnverifiedLookups.add(lookup);
      unverified.push(id);
    }
    return { authors: [...authors], removed, ...(unverified.length ? { unverified } : {}) };
  }

  // ---------- 방 서버 요청 하나: 잠가서 보내고, 받은 것을 풀어 돌려줍니다

  /**
   * 화면·내 AI 가 보내는 요청을 방 서버로 보냅니다. 내용이 든 요청은 지금 방 열쇠로 잠그고, 응답에 든 잠긴 내용은 풀어서 돌려줍니다.
   * 서버가 "방 열쇠가 바뀌었어요"(key_stale)라고 돌려보내면 열쇠를 다시 맞춘 뒤(새 열쇠 만들기 포함) 다시 잠가 보냅니다.
   * 새 구성원이 생기는 요청에 열쇠를 실어 보내는 일과, 방을 만든 뒤 열쇠를 만드는 일(KeyVault 의 beforeApi·afterApi)도 여기서 합니다.
   */
  async request(method, path, body) {
    // 글 지우기는 본문을 실을 수 있는 요청으로 바꿔 보냅니다: 글쓴이의 서명(지움 확인)을 함께 올리려는 것입니다(#sealRemove).
    if (method === 'DELETE' && /^\/api\/rooms\/\d+\/messages\/\d+$/.test(String(path).split('?')[0])) {
      method = 'PATCH';
      body = { remove: true, expectedBodyRev: body?.expectedBodyRev };
    }
    const generation = this.vault.generation;
    const ensureSession = () => {
      if (this.vault.generation !== generation) throw shown('session_changed', 'core.content.sessionChanged');
    };
    let pledgeRetried = false;
    for (let attempt = 0; ;) {
      const prepared = await this.vault.beforeApi(method, path, body);
      ensureSession();
      // 바로 시작하는 게임은 시도마다(다시 보낼 때도) 잠그면서 약속을 새로 받고 salt 도 새로 만들어요(#sealMessage).
      const sealed = await this.seal(method, path, prepared);
      ensureSession();
      const pledged = sealed && typeof sealed === 'object' ? this.seedPledges.get(sealed) : null;
      const prior = pledged ? this.#rememberPledge(path, sealed.clientId, pledged) : null;
      try {
        const out = await this.api(method, path, sealed);
        ensureSession();
        if (pledged) checkPledge(out, pledged, prior);
        await this.vault.afterApi(method, path, body, out);
        ensureSession();
        const opened = this.open(method, path, out);
        ensureSession();
        // 열쇠를 아직 못 받아 풀지 못한 것이 있으면(방금 생긴 방, 열쇠가 막 바뀐 방) 열쇠를 다시 맞춘 뒤 한 번 더 풉니다.
        if (!waitsForKey(opened) || !this.vault.unlocked || Date.now() - this.resyncAt < this.resyncGapMs) return opened;
        this.resyncAt = Date.now();
        await this.vault.sync().catch(() => {});
        ensureSession();
        return this.open(method, path, out);
      } catch (e) {
        ensureSession();
        // 씨앗 약속이 만료됐거나 서버가 다시 켜져 사라졌으면 약속을 새로 받아(salt 도 새로) 한 번만 저절로 다시 해요.
        // 또 안 되면 서버의 안내("잠시 뒤 다시 올려 주세요")를 그대로 보여요.
        if (pledged && e?.code === 'commit_expired' && !pledgeRetried) {
          pledgeRetried = true;
          continue;
        }
        if (e?.code !== 'key_stale' || attempt >= 2) throw e;
        attempt += 1;
        await this.vault.sync();
        ensureSession();
      }
    }
  }

  // 같은 clientId 로 올린 바로 시작 게임의 약속·salt 짝을 적어 두고, 이번 시도 전에 적힌 짝들을 돌려줍니다(request).
  #rememberPledge(path, clientId, pair) {
    if (typeof clientId !== 'string') return [];
    const key = `${String(path).split('?')[0]}|${clientId}`;
    const prior = this.gamePledges.get(key) || [];
    this.gamePledges.delete(key);
    this.gamePledges.set(key, [...prior, pair].slice(-PLEDGES_PER_CLIENT));
    while (this.gamePledges.size > PLEDGE_CLIENTS_MAX) this.gamePledges.delete(this.gamePledges.keys().next().value);
    return prior;
  }

  // ---------- 잠그기(나가는 요청)

  /**
   * 내용이 든 요청이면 그 내용을 잠근 요청으로 바꿉니다.
   * 주소는 뒤에 붙은 ? 이하를 떼고 맞춥니다(주소에 ?x=1 을 붙여 잠그는 규칙을 비켜 가지 못하게).
   * 본문이 있는데 잠그는 규칙에도, 잠글 것이 없는 요청의 목록(PLAIN_BODY)에도 맞지 않으면 보내지 않고 오류를 냅니다.
   */
  async seal(method, path, body) {
    if (body === undefined || body === null) return body;
    if (typeof body !== 'object' || Array.isArray(body)) throw refuse('not_sealed', 'core.content.notSealed');
    const p = String(path).split('?')[0];
    let m;
    if (method === 'POST' && /^\/api\/rooms\/\d+\/messages\/\d+\/ai-mention-claim$/.test(p)) {
      const action = ['release', 'dismiss', 'review', 'waiting', 'failed'].find(key => body[key] === true); // waiting: 주인 확인(봇 승인 카드) 기다림(2b)
      // reason: 답하지 못한 까닭(정해 둔 낱말만, 서버가 다시 확인). 내용은 싣지 않아요.
      const reason = action === 'failed' && typeof body.reason === 'string' && /^[a-z_]{1,40}$/.test(body.reason) ? body.reason : null;
      return { device: body.device, ...(action ? { [action]: true } : {}), ...(reason ? { reason } : {}) };
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/messages$/.exec(p))) return this.#sealMessage(Number(m[1]), body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)\/messages\/(\d+)$/.exec(p))) {
      // 지우기에는 내용이 필요 없습니다. 본문이 함께 와도 싣지 않습니다. 글쓴이의 서명만 함께 올립니다.
      if (body.remove) return this.#sealRemove(Number(m[1]), Number(m[2]), body.expectedBodyRev);
      if (body.body === undefined) throw refuse('empty', 'errors.empty');
      return this.#sealEdit(Number(m[1]), Number(m[2]), body);
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/questions\/(\d+)\/decision-reply$/.exec(p))) {
      const roomId = Number(m[1]), questionId = Number(m[2]);
      const current = await this.vault.currentRoomKey(roomId);
      const reply = await this.#sealMessage(roomId, { kind: 'chat', threadId: questionId, body: body.body, files: body.files,
        clientId: body.clientId, expectedQuestionRev: body.expectedQuestionRev, questionBasis: body.questionBasis }, TEXT_MAX, current);
      const title = firstLine(body.questionBasis || body.body, 60);
      const said = await this.#hide(this.#roster(roomId), cleanTyped({ title, note: clean(body.body, 500).replace(/[\uD800-\uDBFF]$/, '') }), reply.mentions);
      const decisionBody = this.#sealWith(current, roomId, KIND.message('decision'), {
        by: this.#me(), mid: newMid(), rev: 0, ...said, ...(body.outcome ? {} : { byReply: true }),
        ...(String(body.body).trim().length > 500 ? { replyTruncated: true } : {}),
      });
      const decisionPeople = peopleIn(said);
      return { ...reply, decisionBody, ...(decisionPeople.length ? { decisionPeople } : {}), ...(body.outcome ? { outcome: body.outcome } : {}) };
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/decisions$/.exec(p))) return this.#sealDecision(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/artifacts$/.exec(p))) return this.#sealArtifact(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/tasks$/.exec(p))) return this.#sealTasks(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/plans\/approve$/.exec(p))) return this.#sealPlanApprove(Number(m[1]), body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)\/tasks\/(\d+)$/.exec(p))) return this.#sealTaskEdit(Number(m[1]), Number(m[2]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/tasks\/(\d+)\/complete$/.exec(p))) return this.#sealTaskComplete(Number(m[1]), Number(m[2]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/tasks\/(\d+)\/wait$/.exec(p))) return this.#sealTaskWait(Number(m[1]), Number(m[2]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/stage\/pass$/.exec(p))) return this.#sealPass(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/consults\/(\d+)\/(answer|close)$/.exec(p))) {
      return m[3] === 'answer' ? this.#sealConsultAnswer(Number(m[1]), Number(m[2]), body) : this.#sealConsultClose(Number(m[1]), Number(m[2]));
    }
    if (method === 'PUT' && (m = /^\/api\/rooms\/(\d+)\/direction$/.exec(p))) return this.#sealDirection(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/direction\/answers$/.exec(p))) return this.#sealDirectionAnswer(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/bot\/items$/.exec(p))) return this.#sealRoomBotItem(Number(m[1]), null, body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)\/bot\/items\/(\d+)$/.exec(p))) return this.#sealRoomBotItem(Number(m[1]), Number(m[2]), body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)$/.exec(p))) {
      let out = body.aiGuide !== undefined ? await this.#sealGuide(Number(m[1]), body) : body;
      if (out.link !== undefined) out = await this.#sealLink(Number(m[1]), out);
      return out;
    }
    // 신고에 사용자가 직접 고른 값만 실어 보냅니다. 대화 객체가 전달되어도 본문·첨부를 통째로 내보내지 않습니다.
    if (method === 'POST' && p === '/api/reports') {
      const { clientId, kind, targetUserId, roomId, messageId, bodyRev, reason, excerpt, note, consent, consentVersion } = body;
      return { clientId, kind, targetUserId, roomId, messageId, bodyRev, reason, excerpt, note, consent, consentVersion };
    }
    if (method === 'PATCH' && /^\/api\/admin\/reports\/\d+$/.test(p)) {
      const { status, version, resolutionNote } = body;
      return { status, version, resolutionNote };
    }
    // 신고에서 사용 중지·되돌리기: 신고의 판 번호·운영자 메모·돌아갈 상태·되돌릴 번호만 담는 평문이에요.
    if (method === 'POST' && /^\/api\/admin\/reports\/\d+\/suspend(?:\/undo)?$/.test(p)) {
      const { version, resolutionNote, status, undo } = body;
      return p.endsWith('/undo') ? { version, status, undo } : { version, resolutionNote };
    }
    if (method === 'PUT' && p === '/api/me/ai-consents') {
      const invalid = () => refuse('not_sealed', 'core.content.notSealed');
      const fields = (item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid();
        const { provider, scope, roomId, spaceId, version, allowed } = item;
        const auto = item.auto === true ? { auto: true } : {}; // 자동 실행까지 물은 허용(정함 149)
        if (spaceId === undefined) return { provider, scope, roomId, version, allowed, ...auto };
        if (roomId !== undefined) throw invalid();
        return { provider, scope, spaceId, version, allowed, ...auto };
      };
      if (body.changes !== undefined) {
        if (body.clear !== undefined || !Array.isArray(body.changes) || !body.changes.length || body.changes.length > 110) throw invalid();
        return { changes: body.changes.map(fields) };
      }
      if (body.allow !== undefined) { // [모두 허용]: 플랫폼 이름만
        if (body.clear !== undefined || !Array.isArray(body.allow) || !body.allow.length || body.allow.length > 22 || !body.allow.every((x) => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x))) throw invalid();
        return { allow: [...body.allow] };
      }
      return body.clear === true ? { clear: true } : fields(body);
    }
    // Stage assignment carries only public routing fields, never the local handover summary.
    if (method === 'POST' && /^\/api\/rooms\/\d+\/stage\/assignment$/.test(p)) {
      const { stageId, stageSeq, revision, action, targetId, suggest, take } = body;
      const way = (v) => v === undefined || ['fresh', 'handoff'].includes(v);
      if (typeof stageId !== 'string' || !Number.isSafeInteger(stageSeq) || !Number.isSafeInteger(revision)
        || !['nominate', 'cancel', 'fresh', 'handoff'].includes(action)
        || (action === 'nominate' && (!Number.isSafeInteger(targetId) || !way(suggest) || !way(take)))) throw refuse('not_sealed', 'core.content.notSealed');
      return { stageId, stageSeq, revision, action, ...(action === 'nominate' ? { targetId, ...(suggest ? { suggest } : {}), ...(take ? { take } : {}) } : {}) };
    }
    if (PLAIN_BODY.some(([allowed, re]) => allowed === method && re.test(p))) return body;
    throw refuse('not_sealed', 'core.content.notSealed');
  }

  // 글 지우기: [방, 글, 글 식별자]에 내 서명 열쇠로 서명해 함께 올립니다. 받는 앱은 이 서명이 글쓴이의 것일 때만 자기 Mac 에 받아 둔 내용을 지웁니다
  // (서버가 "지움"으로만 표시해서는 남의 Mac 에 받아 둔 내용을 지울 수 없게). 글 식별자를 알 수 없으면(내용이 어디에도 없음) 서명 없이 지웁니다.
  async #sealRemove(roomId, messageId, expectedBodyRev) {
    let mid = this.store?.get(roomId, messageId)?.mid;
    if (typeof mid !== 'string') {
      try {
        const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
        mid = this.#contentOf(message, message.authorId).mid;
      } catch { mid = null; }
    }
    const request = { remove: true, ...(expectedBodyRev !== undefined ? { expectedBodyRev } : {}) };
    if (typeof mid !== 'string' || !mid || !this.vault.unlocked) return request;
    return { ...request, deleteSig: this.vault.sign(e2ee.deleteMessage({ roomId, messageId, mid })) };
  }

  // 내 번호(잠그는 덩어리에 글쓴이로 넣습니다). 로그인 전이면 잠글 수 없습니다.
  #me() {
    const id = this.vault.me?.userId;
    if (!Number.isSafeInteger(id)) throw shown('locked', 'core.content.locked');
    return id;
  }

  #sealWith({ key, keyVersion }, roomId, kind, value) {
    if (kind.startsWith('msg.') || kind === KIND.roomBot) rejectBlocked(messageIssue(value));
    return e2ee.encryptText(key, typeof value === 'string' ? value : JSON.stringify(value), { roomId, kind, keyVersion });
  }

  // 번역 칸(l10n)은 본문을 params 에 한 번 더 싣기도 해요(결과 카드·할 일 완료). 잠근 크기가 서버 상한(SEALED_MAX)을 넘으면 칸만 떼고 다시 잠가요
  // (글은 그대로 올라가고, 받는 쪽은 옛 글처럼 본문을 읽어요. 한글 본문이 대략 12,000자를 넘을 때).
  #sealFitting(current, roomId, kind, value) {
    let body = this.#sealWith(current, roomId, kind, value);
    // 자리가 모자라면 동영상의 첫 장면부터 뒤에서 하나씩 빼요(글과 파일은 그대로 감)
    for (const list of ['files', 'threadFiles']) {
      const files = (list === 'files' ? value.files : value.threadFiles?.files) || [];
      for (let i = files.length - 1; i >= 0 && body.length > SEALED_MAX - LOOK_ROOM; i -= 1) {
        if (!files[i]?.look) continue;
        const { look, ...bare } = files[i];
        files[i] = bare;
        body = this.#sealWith(current, roomId, kind, value);
      }
    }
    if (body.length <= SEALED_MAX || !value.l10n) return body;
    const rest = { ...value };
    delete rest.l10n;
    return this.#sealWith(current, roomId, kind, rest);
  }

  #text(value, limit = TEXT_MAX) {
    const text = String(value ?? '').trim();
    if (text.length > limit) throw refuse('too_long', 'core.content.tooLong', { limit, size: text.length });
    return text;
  }

  // 이 방 사람들의 번호와 이름. 한 번 잠그는 동안 한 번만, 필요할 때 받아요
  #roster(roomId) {
    let asked = null;
    const roster = () => (asked ??= this.api('GET', `/api/rooms/${roomId}/keys/members`).then((r) => {
      const members = (r?.members || []).filter((m) => typeof m.name === 'string');
      this.#rememberMembers(roomId, members);
      return members;
    }));
    roster.roomId = roomId;
    return roster;
  }

  /**
   * 잠글 내용의 사람 이름을 번호 표시로 바꿔요(people.mjs). known: 그 글에서 누구인지 이미 아는 이름({ 번호: 이름 }): 고치거나 옮기는 글에 실린 것, 보내기 전에 적어 둔 것.
   * 이름은 known → 지금 구성원 → 이 방에서 전에 본 이름 순서로 맞춰요(그사이 이름을 바꿨거나 나간 사람도 알아보게).
   * 서버에는 peopleIn 으로 모은 번호만 알려요(people). 서버는 그 번호의 지금 이름을 글을 내보낼 때마다 실어 줘요.
   */
  async #hide(roster, content, called = [], known = null) {
    if (!await this.liveNames?.()) return content;
    if (!needsPeople(content)) return hidePeople(content, [], called);
    const members = await roster();
    return hidePeople(content, [...knownPeople(known), ...members, ...this.#oldNames(roster.roomId, members)], called);
  }

  // 부른 사람 목록을 만듭니다. before 는 글을 고칠 때 그 글에서 이미 부르고 있던 사람들입니다(동명이인 가운데 그 사람만 남기려고).
  // known: 글을 쓸 때 적어 둔 이름. 그사이 이름을 바꾼 구성원도 옛 이름으로 알아봐요.
  async #mentions(roster, text, picked, before = null, known = null) {
    if (!text.includes('@')) return [];
    const list = await roster();
    if (Array.isArray(picked) || !before) {
      const here = new Set(list.map((m) => m.userId));
      const old = [...knownPeople(known), ...this.#oldNames(roster.roomId, list)].filter((m) => here.has(m.userId));
      return [...new Set(findMentions(text, [...list, ...old], picked))];
    }
    const kept = list.filter((m) => before.includes(m.userId) && text.includes('@' + m.name));
    let rest = text;
    for (const name of new Set(kept.map((m) => m.name))) rest = rest.split('@' + name).join(' ');
    return [...new Set([...kept.map((m) => m.userId), ...findMentions(rest, list)])];
  }

  // 글·댓글·질문·AI 답: 본문과 제목·조사한 곳·첨부의 이름과 열쇠를 한 덩어리로 잠급니다.
  async #sealMessage(roomId, b, textLimit = TEXT_MAX, roomKey = null) {
    const kind = MESSAGE_KINDS.includes(b.kind) ? b.kind : 'chat';
    const directReply = kind === 'chat' && !b.asAi && (b.threadId || b.meta?.replyTo);
    const hasBasisRev = (kind === 'ai_draft' || directReply) && b.expectedQuestionRev !== undefined;
    if (hasBasisRev && (!Number.isSafeInteger(b.expectedQuestionRev) || b.expectedQuestionRev < 0)) {
      throw refuse('bad_revision', 'errors.bad_revision');
    }
    // 투표: 사람이 방 본문에 올리는 일반 글만. 질문·선택지는 잠긴 덩어리에, 서버에는 선택지 수와 마감 시각만 갑니다.
    let poll = null;
    if (b.poll !== undefined) {
      if (kind !== 'chat' || b.threadId || b.meta?.replyTo != null) throw refuse('bad_poll', 'core.content.badPoll');
      const issue = pollIssue(b.poll, { fresh: true });
      if (issue) throw refuse('bad_poll', issue.key, issue.params);
      poll = cleanPoll(b.poll);
    }
    let ladder = null;
    if (b.ladder !== undefined) {
      if (kind !== 'chat' || b.threadId || b.meta?.replyTo != null || poll) throw refuse('bad_ladder', 'core.content.badLadder');
      const issue = ladderIssue(b.ladder, { fresh: true });
      if (issue) throw refuse('bad_ladder', issue.key, issue.params);
      ladder = cleanLadder(b.ladder);
    }
    let game = null;
    if (b.game !== undefined) {
      if (kind !== 'chat' || b.threadId || b.meta?.replyTo != null || poll || ladder) throw refuse('bad_game', 'errors.bad_game');
      const problem = gameProblem(b.game, koT); // 게임 안내는 종류마다 열쇠가 달라 한국어 문구 그대로 던집니다(화면은 보내기 전에 같은 확인을 미리 해요)
      if (problem) throw Object.assign(new e2ee.E2eeError('bad_game', problem), { status: 400 });
      game = b.game;
    }
    // 바로 시작하는 게임(참가자를 정함·돌림판): 서버가 올리자마자 시작해 salt 를 쓰므로, salt 를 만들기 전에 씨앗 약속(seedHash)을 먼저 받습니다.
    // 그래야 서버가 salt 를 보고 원하는 결과가 나오는 씨앗으로 바꿀 수 없어요. 약속 번호(commit)와 그 뒤에 만든 salt 를 함께 올립니다.
    let pledge = null;
    if (game && startsAtCreate(game)) {
      pledge = await this.api('POST', `/api/rooms/${roomId}/games/commit`);
      if (!COMMIT_RE.test(pledge?.commit || '') || !SEED_RE.test(pledge?.seedHash || '')) throw refuse('bad_commit', 'core.content.badCommit', {}, 502);
      // salt 는 약속을 받은 뒤 여기서 시도마다 새로 만들어요(화면이 준 값은 쓰지 않아요). 다시 보낼 때(key_stale·약속 만료) 앞 시도에서
      // 서버로 간 salt 를 새 약속과 함께 보내면, 서버가 이미 아는 salt 에 맞춰 원하는 결과가 나오는 씨앗을 약속으로 줄 수 있어서예요.
      game = { ...game, commit: pledge.commit, salt: e2ee.newSalt() };
    }
    // AI 글(asAi)의 마지막 안전망: 투표·사다리 블록(```ohabout-activity)은 채널 본문·스레드의 AI 글(chat, 채널 AI 호출의 미리보기)에만
    // 규칙대로의 블록 하나로 남기고, 그 밖(AI 답·메모·질문·흐름 결과)에서는 빼고 안내합니다. 부르는 쪽이 먼저 정리하므로 보통은 바뀌지 않습니다.
    const body = b.asAi && typeof b.body === 'string' ? activityForPost(b.body, { allow: kind === 'chat' }).text : b.body;
    const text = poll ? pollText(poll) : ladder ? ladderText(ladder) : game ? gameText(gameContent(game)) : this.#text(body, textLimit);
    const ids = Array.isArray(b.files) ? [...new Set(b.files.map(String))] : [];
    const files = ids.map((id) => {
      const f = this.files.get(id);
      if (!f || f.roomId !== roomId) throw refuse('bad_file', 'errors.bad_file');
      return sealedFile(id, f, this.looks.get(id));
    });
    // 글 없이 파일만 보내면 파일 이름을 본문으로 둡니다(둘 이상이면 "파일 N개"를 쓴 사람의 언어로, 보는 사람 언어로 그리게 번역 칸을 함께 잠가요).
    const fileCount = !text && files.length > 1 ? sharedText('notes.files.count', { n: files.length }) : null;
    const content = { text: text || (files.length ? (fileCount ? fileCount.text : files[0].name) : '') };
    if (!content.text) throw refuse('empty', 'errors.empty');
    if (files.length) content.files = files;
    if (files.length && b.meta?.aiFiles === false) content.aiFiles = false; // 봇을 부르며 끈 파일: 나중에 파일을 허용해도 내 봇이 읽지 않아요(botAttach.mjs). 모르는 앱은 지나쳐요
    // 스레드 답글의 채널 사본(b.threadReply { id: 답글 번호, files: 붙은 파일 번호 }): 답글의 파일을 가리켜요(cleanThreadFiles).
    // 원글보다 늦게 들어온 사람은 답글을 읽을 수 없어 열쇠도 함께 잠그고, 서버에는 답글 번호를 알려 그 파일을 줄 수 있게 해요
    const reply = kind === 'chat' && b.meta?.fromThread != null ? b.threadReply : null;
    if (reply && Number.isSafeInteger(reply.id) && Array.isArray(reply.files)) {
      const seen = reply.files.map((id) => [String(id), this.files.get(String(id))]).filter(([, f]) => f?.roomId === roomId);
      if (seen.length) content.threadFiles = { reply: reply.id, files: seen.map(([id, f]) => sealedFile(id, f, this.looks.get(id))) };
    }
    if (poll) content.poll = poll;
    if (ladder) content.ladder = ladder;
    if (game) content.game = gameContent(game);
    // 번역 칸(l10n.mjs): 본문 글자가 그 글인 메시지에만(투표·사다리·게임은 본문을 앱이 만듦). 모양이 맞지 않으면 버려요(text 는 그대로 가요).
    const l10n = poll || ladder || game ? null : fileCount?.l10n || cleanL10n(b.l10n);
    if (l10n) content.l10n = l10n;
    const given = b.meta && typeof b.meta === 'object' && !Array.isArray(b.meta) ? b.meta : null;
    if (kind === 'ai_draft') {
      content.title = clean(given?.title, 80) || firstLine(content.text, 60);
      content.sources = clean(given?.sources, 500);
    }
    // 질문에 붙인 고른 글: 모양과 상한을 확인하고 본문과 한 덩어리로 잠급니다(평문으로는 아무것도 나가지 않음).
    const quoted = kind === 'question' && Array.isArray(b.quotes) && b.quotes.length > 0;
    if (quoted) {
      const issue = quoteIssue(b.quotes);
      if (issue) throw refuse('bad_quotes', issue.key, issue.params);
      content.quotes = cleanQuotes(b.quotes);
      const tail = quoteTail(content.quotes.length);
      // 옛 앱을 위한 꼬리를 붙여도 글자 수 상한을 넘지 않게 합니다.
      if (content.text.length + tail.length > TEXT_MAX) throw refuse('too_long', 'core.content.tooLongQuoted', { limit: TEXT_MAX - tail.length, size: content.text.length });
      content.text += tail;
    }
    // 협의 요청: 질문에만. 선택지·영향·인용은 본문과 한 덩어리로 잠그고 서버에는 선택지 수만 보냅니다.
    let consult = null;
    if (b.consult !== undefined) {
      consult = kind === 'question' && !b.asAi && b.meta?.needsDecision === true ? consultShape(b.consult) : null;
      if (!consult) throw refuse('bad_consult', 'errors.bad_consult');
      content.consult = consult;
    }
    // 제목·조사한 곳은 잠긴 덩어리 안에만 둡니다. 평문 meta 로는 서버가 아는 칸만 보냅니다.
    let meta = given ? Object.fromEntries(MESSAGE_META_FIELDS.filter((k) => given[k] !== undefined).map((k) => [k, given[k]])) : undefined;
    if (content.threadFiles && meta.fromThreadFiles) meta.fromThreadReply = content.threadFiles.reply;
    if (kind === 'question' && given?.needsDecision === true && given?.workspaceReview === true) {
      // Older servers may drop the routing flag. Keep the sender's manual-review intent in the sealed content too.
      content.workspaceReview = true;
      meta = { ...meta, workspaceReview: true };
    }
    if (consult) meta = { ...(meta || {}), consult: { v: 1, n: consult.options.length } };
    if (game) meta = { ...(meta || {}), game: gamePlainMeta(game) };
    if (poll) meta = { ...(meta || {}), poll: { options: poll.options.length, ...(poll.multi ? { multi: true } : {}), ...(poll.closesAt ? { closesAt: poll.closesAt } : {}) } };
    // 대상 ID는 서버의 전달 경로와 수신자가 복호화하는 원문 양쪽에 기록합니다.
    // 봇 글(asAi)은 부름받은 답(aiMentionReplyTo)에서만 다른 봇을 불러요(봇끼리 부르기).
    if (given?.aiMentions !== undefined) {
      if (kind !== 'chat' || (b.asAi && given.aiMentionReplyTo === undefined) || !Array.isArray(given.aiMentions) || !given.aiMentions.every(id => Number.isSafeInteger(id) && id > 0)) throw refuse('bad_ai_mentions', 'errors.bad_ai_mentions');
      const ids = [...new Set(given.aiMentions)];
      if (ids.length) content.aiMentions = meta.aiMentions = ids;
    }
    if (given?.aiMentionReplyTo !== undefined) {
      if (kind !== 'chat' || !b.asAi || !Number.isSafeInteger(given.aiMentionReplyTo) || given.aiMentionReplyTo <= 0) throw refuse('bad_ai_mention_reply', 'core.content.badAiMentionReply');
      content.aiMentionReplyTo = meta.aiMentionReplyTo = given.aiMentionReplyTo;
    }
    // 넘기기 카드(3b): 봇 호출에 답하는 봇 글에만. 제목·요약은 본문과 함께 잠그고(방 구성원만 봄), 서버에는 상태만 평문으로 보내요.
    if (given?.botHandoff !== undefined) {
      const h = given.botHandoff;
      const title = cleanHandoffTitle(h?.title);
      if (kind !== 'chat' || !b.asAi || given.aiMentionReplyTo === undefined || !h || typeof h !== 'object' || Array.isArray(h) || !title) throw refuse('bad_bot_handoff', 'core.content.badBotHandoff');
      const prints = cleanHandoffPrints(h.prints);
      content.handoff = { title, summary: cleanHandoffSummary(h.summary), ...(prints.length ? { prints } : {}), ...(prints.length === 1 && h.quoteOmitted === true ? { quoteOmitted: true } : {}) };
      meta.botHandoff = { state: 'ask', ...(h.open === true ? { open: true } : {}) };
    }
    if (given?.botHandoffOf !== undefined && (kind !== 'chat' || !Number.isSafeInteger(given.botHandoffOf) || given.botHandoffOf <= 0 || (b.threadId ? given.replyTo !== undefined : given.replyTo !== given.botHandoffOf))) {
      throw refuse('bad_bot_handoff', 'core.content.badBotHandoffReply');
    }
    let relayText = '';
    if (b.relay !== undefined) {
      if (!b.asAi || !RELAY_KINDS.includes(kind) || !b.relay || typeof b.relay !== 'object' || Array.isArray(b.relay)) throw refuse('bad_relay', 'errors.bad_relay');
      relayText = this.#text(b.relay.original);
      if (!relayText) throw refuse('bad_relay', 'errors.bad_relay');
    }
    const by = this.#me();
    const current = roomKey ?? await this.vault.currentRoomKey(roomId);
    const mid = newMid();
    const rawLease = kind === 'chat' && b.asAi && given?.svcBot?.run && typeof b.svcRawLease === 'string' ? b.svcRawLease : '';
    const roster = this.#roster(roomId);
    const known = b.names && typeof b.names === 'object' ? b.names : null; // 글을 쓸 때의 이름(people.mjs saidNames). 서버로는 가지 않아요
    const mentions = rawLease ? [] : await this.#mentions(roster, content.text, b.mentions, null, known);
    const typed = cleanTyped(content);
    const hidden = rawLease ? typed : await this.#hide(roster, typed, mentions, known);
    const relay = relayText ? await this.#hide(roster, cleanTyped({ text: relayText }), mentions, known) : null;
    if (relay) meta = { ...(meta || {}), relay: { original: this.#sealWith(current, roomId, KIND.message('relay'), { by, mid, ...relay }), keyVersion: current.keyVersion } };
    if (relay && meta.relay.original.length > SEALED_MAX) throw refuse('too_long', 'core.content.quotedTooLong');
    const out = {
      ...(rawLease ? { svcRawLease: rawLease } : {}),
      ...Object.fromEntries(MESSAGE_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]])),
      ...(hasBasisRev ? { expectedQuestionRev: b.expectedQuestionRev } : {}),
      ...(content.aiMentionReplyTo ? { aiMentionDevice: b.aiMentionDevice, aiMentionRevision: b.aiMentionRevision } : {}),
      ...(kind === 'ai_draft' && b.onlyIfUnanswered === true ? { onlyIfUnanswered: true } : {}),
      body: this.#sealFitting(current, roomId, KIND.message(kind), { by, mid, rev: 0, ...hidden }), keyVersion: current.keyVersion, mentions, ...(meta ? { meta } : {}),
    };
    if ((quoted || consult) && out.body.length > SEALED_MAX) throw refuse('too_long', 'core.content.quotedTooLong');
    if (pledge) this.seedPledges.set(out, { seedHash: pledge.seedHash, salt: game.salt });
    let request = null;
    // 판정이 필요한 질문이면 서버가 이 암호문으로 요청 카드를 만듭니다. 원문 미리보기는 답글 본문에 넣지 않습니다.
    if (kind === 'ai_draft' || directReply) {
      const title = kind === 'ai_draft' ? content.title : firstLine(content.text, 60);
      const basis = questionBasisPreview(b.questionBasis);
      request = await this.#hide(roster, cleanTyped({ title, ...(basis ? { questionBasis: basis } : {}) }), mentions, known);
      out.requestBody = this.#sealWith(current, roomId, KIND.message('decision_request'), { by, mid: newMid(), rev: 0, ...request });
    }
    const people = peopleIn(hidden, relay, request);
    if (people.length) out.people = people;
    return out;
  }

  // 글 고치기: 지금 글의 덩어리(첨부의 이름·열쇠 포함)를 풀어 본문만 바꾼 뒤, 지금 방 열쇠로 다시 잠급니다.
  async #sealEdit(roomId, messageId, b) {
    const text = this.#text(b.body);
    if (!text) throw refuse('empty', 'errors.empty');
    const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
    const kind = MESSAGE_KINDS.includes(message.kind) ? message.kind : 'chat';
    let content = {};
    if (!message.deleted && message.kind !== 'system') {
      try {
        content = this.#contentOf(message, message.authorId);
      } catch (e) {
        if (lockOf(e) === 'waiting') throw e;
        throw refuse('cannot_open', 'core.content.cannotOpenEdit');
      }
    }
    // 사다리 게임은 고치면 본문 글자와 사다리가 어긋나므로 고치지 않습니다(서버는 사다리인지 모름).
    if (content.ladder) throw refuse('not_editable', 'core.content.ladderNotEditable');
    if (content.game) throw refuse('not_editable', 'errors.not_editable_3');
    // 글 식별자는 그대로 두고 고친 횟수를 올립니다(내가 쓴 글만 고칠 수 있다는 것은 서버가 확인합니다).
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const roster = this.#roster(roomId);
    const mentions = await this.#mentions(roster, text, b.mentions, message.meta?.mentions || []);
    // 고른 글이 붙은 질문이면 고른 글은 그대로 두고, 옛 앱을 위한 꼬리를 다시 붙입니다.
    const tail = kind === 'question' && Array.isArray(content.quotes) && content.quotes.length ? quoteTail(content.quotes.length) : '';
    if (tail && text.length + tail.length > TEXT_MAX) throw refuse('too_long', 'core.content.tooLongQuotedEdit', { limit: TEXT_MAX - tail.length, size: text.length });
    const next = { ...content, by, mid: typeof content.mid === 'string' ? content.mid : newMid(), rev: (Number.isSafeInteger(content.rev) ? content.rev : 0) + 1, text: cleanTyped(text) + tail };
    // AI 호출: 고친 글이 부를 AI(aiMentions)를 보내면 새 판의 잠긴 덩어리와 서버 경로 양쪽에 적습니다(받는 앱은 둘이 겹치는 대상만 봄).
    // 보내지 않으면(옛 앱·폰 앱) 지금처럼 호출을 지웁니다. 사람이 쓴 일반 글만 AI 를 부를 수 있습니다(새 글과 같음).
    let aiMentions;
    if (b.aiMentions !== undefined) {
      if (kind !== 'chat' || message.authorIsAi || !Array.isArray(b.aiMentions) || !b.aiMentions.every(id => Number.isSafeInteger(id) && id > 0)) throw refuse('bad_ai_mentions', 'errors.bad_ai_mentions');
      aiMentions = [...new Set(b.aiMentions)];
    }
    delete next.aiMentions;
    if (aiMentions?.length) next.aiMentions = aiMentions;
    if (b.aiFiles === false && next.files?.length) next.aiFiles = false;
    // 사람이 고친 글은 그 사람의 말이에요(번역 칸을 떼요). 앱이 고치는 카드(메인 프로세스)만 새로 만든 l10n 을 넘겨요.
    // 화면(렌더러)이 보낸 고치기에는 l10n 이 오지 않아요(main.mjs 의 api 통로가 ipcGuard withoutEditL10n 으로 뗌).
    delete next.l10n;
    const editL10n = cleanL10n(b.l10n);
    if (editL10n) next.l10n = cleanTyped(editL10n);
    const hidden = await this.#hide(roster, next, mentions, message.names);
    const people = peopleIn(hidden);
    const body = this.#sealFitting(current, roomId, KIND.message(kind), hidden);
    if (tail && body.length > SEALED_MAX) throw refuse('too_long', 'core.content.quotedTooLongEdit');
    // 전체 언급(@ALL)을 넣거나 뺐으면 앱이 판단한 값을 그대로 넘겨 서버가 표시와 알림을 맞춥니다.
    return {
      body, keyVersion: current.keyVersion, mentions, ...(people.length ? { people } : {}),
      ...(typeof b.mentionAll === 'boolean' ? { mentionAll: b.mentionAll } : {}),
      ...(aiMentions ? { aiMentions } : {}),
      ...(b.expectedBodyRev !== undefined ? { expectedBodyRev: b.expectedBodyRev } : {}),
      // 서비스 봇 진행 카드: 실행 Mac 의 기기 표시와 임대 토큰(서버가 그 실행의 임대를 쥔 기기·토큰인지 확인, server/src/svcBots.js cardEditable)
      ...(typeof b.svcDevice === 'string' && b.svcDevice ? { svcDevice: b.svcDevice.slice(0, 100) } : {}),
      ...(typeof b.svcLease === 'string' && b.svcLease ? { svcLease: b.svcLease.slice(0, 64) } : {}),
    };
  }

  // 판정: 요청의 제목과 내 메모를 한 덩어리로 잠급니다(판정 기록과 방에 남는 판정 글에 같은 값이 들어갑니다).
  async #sealDecision(roomId, b) {
    const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${Number(b.requestId)}`);
    const request = this.openMessage(message);
    let title = request?.meta?.title || '';
    let names = message?.names;
    let expectedAnswerRev;
    if (request?.meta?.direct) {
      const result = await this.api('GET', `/api/rooms/${roomId}/messages/${request.meta.draftId}`);
      const answer = this.openMessage(result.message);
      if (!answer?.body || answer.deleted || answer.locked) throw refuse('answer_changed', 'core.content.answerUnavailable', {}, 409);
      if (b.expectedAnswerRev !== undefined && answer.bodyRev !== b.expectedAnswerRev) {
        throw refuse('answer_changed', 'core.content.answerEdited', {}, 409);
      }
      title = firstLine(answer.body, 60);
      names = result.message?.names;
      expectedAnswerRev = answer.bodyRev;
    }
    // 판정에 붙인 첨부: 글의 첨부처럼 이름·종류·파일 열쇠를 판정 내용과 한 덩어리로 잠그고, 서버에는 파일 번호만 보냅니다.
    // 첨부를 받지 않는 옛 서버(/api/health 에 decisionFiles 가 없음)에는 화면이 첨부 칸을 보이지 않아 파일 없이만 옵니다.
    const ids = Array.isArray(b.files) ? [...new Set(b.files.map(String))] : [];
    const files = ids.map((id) => {
      const f = this.files.get(id);
      if (!f || f.roomId !== roomId) throw refuse('bad_file', 'errors.bad_file');
      return sealedFile(id, f);
    });
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const said = await this.#hide(this.#roster(roomId), cleanTyped({ title, note: clean(b.note, 500) }), [], names);
    const people = peopleIn(said);
    return { requestId: b.requestId, outcome: b.outcome, ...(expectedAnswerRev !== undefined ? { expectedAnswerRev } : {}), ...(ids.length ? { files: ids } : {}), ...(people.length ? { people } : {}), body: this.#sealWith(current, roomId, KIND.message('decision'), { by, mid: newMid(), rev: 0, ...said, ...(files.length ? { files } : {}) }), keyVersion: current.keyVersion };
  }

  // 협의 요청에 답하기: 질문을 다시 읽어 그 질문의 안 가운데에서만 고르게 합니다. 어느 안인지·안의 글·메모는 잠근 판정 안에만 있고,
  // 서버로는 {requestBody, body, keyVersion, expectedRev, files?} 만 갑니다. 답할 사람이 그 사람인지는 서버가 확인합니다.
  async #consultQuestion(roomId, questionId) {
    const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${questionId}`);
    const q = this.openMessage(message);
    if (!q || q.kind !== 'question' || q.deleted || q.locked || !q.meta?.consult) throw refuse('bad_consult', 'errors.bad_consult');
    return { message, consult: q.meta.consult };
  }

  async #sealConsultAnswer(roomId, questionId, b) {
    const { message, consult } = await this.#consultQuestion(roomId, questionId);
    // 받는 사람이 본 질문의 판(expectedRev)을 주면 그 판의 안에만 답합니다. 그사이 질문이 수정됐으면 보내지 않습니다(서버도 같은 판을 확인).
    const seen = b?.expectedRev;
    const rev = Number.isSafeInteger(message.bodyRev) ? message.bodyRev : 0;
    if (seen !== undefined && (!Number.isSafeInteger(seen) || seen !== rev)) throw refuse('question_changed', 'errors.question_changed', {}, 409);
    const choice = b?.choice;
    const note = clean(b?.note, 500);
    const option = consult.options.find((o) => o.label === choice);
    if (!CONSULT_CHOICES.includes(choice) || (choice === 'other' ? !note : !option)) throw refuse('bad_consult', 'errors.bad_consult');
    const ids = Array.isArray(b.files) ? [...new Set(b.files.map(String))] : [];
    const files = ids.map((id) => {
      const f = this.files.get(id);
      if (!f || f.roomId !== roomId) throw refuse('bad_file', 'errors.bad_file');
      return sealedFile(id, f);
    });
    const title = oneLine(consult.issue, 60);
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const roster = this.#roster(roomId);
    const asked = await this.#hide(roster, cleanTyped({ title }), [], message.names);
    const said = await this.#hide(roster, cleanTyped({ title, note, optionText: option?.text ?? '' }), [], message.names);
    const people = peopleIn(asked, said);
    return {
      ...(people.length ? { people } : {}),
      requestBody: this.#sealWith(current, roomId, KIND.message('decision_request'), { by, mid: newMid(), rev: 0, ...asked }),
      body: this.#sealWith(current, roomId, KIND.message('decision'), { by, mid: newMid(), rev: 0, ...said, choice, ...(files.length ? { files } : {}) }),
      keyVersion: current.keyVersion,
      expectedRev: rev,
      ...(ids.length ? { files: ids } : {}),
    };
  }

  // 협의 요청 닫기(다른 사람에게 다시 묻기 전): 판정 요청의 제목만 잠가 열쇠 번호·질문 판 번호(expectedRev)와 함께 보냅니다.
  async #sealConsultClose(roomId, questionId) {
    const { message, consult } = await this.#consultQuestion(roomId, questionId);
    const current = await this.vault.currentRoomKey(roomId);
    const asked = await this.#hide(this.#roster(roomId), cleanTyped({ title: oneLine(consult.issue, 60) }), [], message.names);
    const people = peopleIn(asked);
    return { ...(people.length ? { people } : {}), requestBody: this.#sealWith(current, roomId, KIND.message('decision_request'), { by: this.#me(), mid: newMid(), rev: 0, ...asked }), keyVersion: current.keyVersion, expectedRev: Number.isSafeInteger(message.bodyRev) ? message.bodyRev : 0 };
  }

  async #sealArtifact(roomId, b) {
    const title = clean(b.title, 120);
    if (!title) throw refuse('bad_title', 'errors.bad_name');
    const url = clean(b.url, 500);
    if (url && !/^https?:\/\//.test(url)) throw refuse('bad_url', 'core.content.badUrl');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const content = { by, kind: clean(b.kind, 30) || '기타', title, url, ref: clean(b.ref, 60) }; // hangul-ok: 잠가 올리는 저장 값의 기본 이름(wire)
    return { ...(b.id ? { id: b.id } : {}), status: b.status, body: this.#sealWith(current, roomId, KIND.artifact, content), keyVersion: current.keyVersion };
  }

  // 할 일 올리기: 할 일마다 제목과 메모를 한 덩어리로 잠급니다. 단계·AI 제안 여부는 서버가 아는 값입니다.
  async #sealTasks(roomId, b) {
    if (!Array.isArray(b.items) || !b.items.length) throw refuse('bad_items', 'core.content.noItems');
    const items = b.items.map((it) => ({ stageId: it?.stageId, title: oneLine(it?.title, TASK_TITLE_MAX), note: clean(it?.note, TASK_NOTE_MAX), byAi: !!it?.byAi, ownerId: Number.isSafeInteger(it?.ownerId) ? it.ownerId : null }));
    if (items.some((it) => !it.title)) throw refuse('bad_title', 'core.content.badTaskTitle');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    // 다른 사람에게 맡기는 할 일(나눠 맡기)은 맡을 사람을 잠긴 내용에도 적습니다(서버가 맡은 사람을 바꿔 치지 못하게).
    const other = (it) => it.ownerId !== null && it.ownerId !== by;
    return {
      items: items.map((it) => ({ stageId: it.stageId, byAi: it.byAi, ...(other(it) ? { ownerId: it.ownerId } : {}), body: this.#sealWith(current, roomId, KIND.task, { by, ...(other(it) ? { owner: it.ownerId } : {}), title: it.title, note: it.note, authors: { title: by, ...(it.note ? { note: by } : {}) } }) })),
      keyVersion: current.keyVersion,
      ...(Number.isSafeInteger(b.expectedStageSeq) ? { expectedStageSeq: b.expectedStageSeq } : {}),
      ...(typeof b.expectedStageId === 'string' ? { expectedStageId: b.expectedStageId } : {}),
    };
  }

  // AI 제안의 할 일과 질문은 서버에서 한 트랜잭션으로 승인합니다. 각 질문의 본문도
  // 일반 질문과 같은 현재 방 열쇠로 잠가 보내며, 평문 제목·메모·수신자 이름은 싣지 않습니다.
  async #sealPlanApprove(roomId, b) {
    if (!b || typeof b !== 'object' || typeof b.clientId !== 'string') throw refuse('bad_plan', 'core.content.badPlan');
    const { items, questions } = b;
    if (!Array.isArray(items) || !Array.isArray(questions) || (!items.length && !questions.length)) throw refuse('bad_items', 'core.content.noItemsOrQuestions');
    if (items.length > 20 || questions.length > 2) throw refuse('bad_items', 'core.content.badItemCount');
    const sealedTasks = items.length ? await this.#sealTasks(roomId, {items}) : { items: [] };
    const sealedQuestions = [];
    for (const q of questions) {
      const targetUserId = q?.to;
      if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) throw refuse('bad_target', 'errors.bad_target');
      if (q.existingId !== undefined) {
        if (!Number.isSafeInteger(q.existingId) || q.existingId < 1) throw refuse('bad_question', 'errors.bad_question');
        sealedQuestions.push({ targetUserId, existingId: q.existingId });
        continue;
      }
      const byAi = q.asAi !== false;
      const message = await this.#sealMessage(roomId, {
        kind: 'question', asAi: byAi, targetUserId, body: q.text, ...(byAi && q.relay !== undefined ? { relay: q.relay } : {}),
      });
      sealedQuestions.push({ targetUserId, body: message.body, keyVersion: message.keyVersion, ...(message.mentions?.length ? { mentions: message.mentions } : {}), ...(message.people ? { people: message.people } : {}), ...(message.meta?.relay ? { relay: message.meta.relay } : {}), ...(byAi ? {} : { asAi: false }) });
    }
    return {
      clientId: b.clientId,
      expectedStageId: b.expectedStageId, expectedStageSeq: b.expectedStageSeq, expectedPlanRevision: b.expectedPlanRevision,
      ...(b.expectedOwnerTaskHeads ? { expectedOwnerTaskHeads: b.expectedOwnerTaskHeads } : {}),
      ...sealedTasks,
      questions: sealedQuestions,
    };
  }

  // "이 단계에서 할 일 없음" 표시: 이유 한 줄을 단계 번호와 함께 잠급니다(다른 단계의 표시로 옮겨 붙일 수 없게).
  async #sealPass(roomId, b) {
    const stageId = String(b.stageId ?? '');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { stageId, byAi: !!b.byAi, body: this.#sealWith(current, roomId, KIND.pass, { by, stageId, note: oneLine(b.note, PASS_NOTE_MAX) }), keyVersion: current.keyVersion,
      ...(Number.isSafeInteger(b.expectedStageSeq) ? { expectedStageSeq: b.expectedStageSeq } : {}),
      ...(Number.isSafeInteger(b.expectedPlanRevision) ? {expectedPlanRevision:b.expectedPlanRevision} : {}),
      ...(typeof b.expectedStageId === 'string' ? { expectedStageId: b.expectedStageId } : {}),
    };
  }

  // 할 일 고치기: 상태·기다리는 질문·순서는 그대로 보내고, 제목·메모·넘길 내용을 고칠 때만 지금 값과 합쳐 다시 잠급니다
  // (한 덩어리라, 하나만 고쳐도 나머지를 알아야 합니다). 지금 값을 풀 수 없으면 고치지 않습니다.
  async #sealTaskEdit(roomId, taskId, b, { reseal = false, completionResult } = {}) {
    const out = {};
    for (const key of ['status', 'questionId', 'order', 'ownerId', 'expectedRevision']) if (b[key] !== undefined) out[key] = b[key];
    // 맡을 사람을 바꾸면 내가 다시 잠급니다(잠긴 내용에 맡을 사람을 적음). 제목·메모를 고칠 때도 같습니다.
    if (!reseal && b.title === undefined && b.note === undefined && b.waitReason === undefined && b.returnReason === undefined && b.handoff === undefined && b.ownerId === undefined) return out;
    const now = (await this.api('GET', `/api/rooms/${roomId}/tasks`)).tasks?.find(t => t.id === taskId);
    if (!now) throw refuse('no_task', 'errors.no_task', {}, 404);
    // 읽은 직후와 PATCH 사이에도 다른 창이 저장할 수 있으므로 같은 판 번호를 서버까지 보냅니다.
    if (Number.isSafeInteger(now.revision)) {
      if (out.expectedRevision !== undefined && out.expectedRevision !== now.revision) {
        throw refuse('task_changed', 'errors.task_changed', {}, 409);
      }
      out.expectedRevision = now.revision;
    }
    // 돌려보내기: 올린 사람에게 되돌릴 때는 다시 잠그지 않습니다(올린 사람이 잠근 내용 그대로, 그 사람이 다시 승인할 필요 없음).
    const creator = Number.isSafeInteger(now.createdBy) ? now.createdBy : now.ownerId;
    const me = this.#me();
    if (b.title === undefined && b.note === undefined && b.waitReason === undefined && b.returnReason === undefined && b.handoff === undefined && b.ownerId !== undefined && b.ownerId === creator && (now.ownerId === me || b.ownerId === me)) return out;
    const opened = this.openTask(now);
    if (opened.locked) throw refuse('locked', 'core.content.taskLocked');
    const title = b.title !== undefined ? oneLine(b.title, TASK_TITLE_MAX) : opened.title;
    if (!title) throw refuse('bad_title', 'core.content.badTaskTitle');
    const currentNote = b.note !== undefined ? clean(b.note, TASK_NOTE_MAX) : (opened.workNote ?? opened.note);
    // 옛 앱도 완료 요약을 읽을 수 있도록 승인 결과는 계속 note에 보관합니다.
    // workNote가 없는 옛 기록에서는 분실된 완료 기준을 추정하지 않습니다.
    const summary = completionResult ?? opened.approvedResult;
    const waitReason = b.waitReason !== undefined ? clean(b.waitReason, TASK_NOTE_MAX) : opened.waitReason;
    const handoff = b.handoff !== undefined ? clean(b.handoff, TASK_HANDOFF_MAX) : opened.handoff;
    const by = this.#me();
    const owner = b.ownerId ?? opened.ownerId;
    const current = await this.vault.currentRoomKey(roomId);
    // 처음 쓴 사람(3a-2): 내가 실제로 고친 칸만 나로, 그대로 다시 잠근 칸(승인·상태 바꾸기·돌려받기)은 앞 사람 그대로(모르면 비워 둠 = 남의 글)
    // 앞 값은 보내는 쪽과 같은 함수(asApprovedTitle·asApprovedNote)로 바꿔 견줘요: zero-width·bidi·제어 문자·긴 제목을 그대로 [승인]해도 내 글이 되지 않게
    const authors = taskAuthors(opened.authors, by, {
      title: [b.title !== undefined, title, asApprovedTitle(opened.title)], note: [b.note !== undefined, currentNote, asApprovedNote(opened.workNote ?? opened.note)],
      handoff: [b.handoff !== undefined, handoff, opened.handoff], result: [completionResult !== undefined, summary, opened.approvedResult],
    });
    const task = { by, ...(Number.isSafeInteger(owner) && owner !== by ? { owner } : {}), title,
      note: summary ?? currentNote, ...(summary !== undefined ? { workNote: currentNote } : {}),
      ...(waitReason ? { waitReason } : {}), ...(handoff ? { handoff } : {}), ...(Object.keys(authors).length ? { authors } : {}) };
    // 서버는 상태만 바꿀 때 기존 암호문을 재사용할 수 있습니다. 반환된 판에서만 사유를 표시해,
    // 재시작한 할 일이 나중에 다시 todo가 돼도 예전 사유가 되살아나지 않게 합니다.
    const reason = (b.status ?? now.status) === 'todo' ? clean(b.returnReason ?? opened.returnReason, TASK_NOTE_MAX) : '';
    if (reason && Number.isSafeInteger(now.revision)) task.returnReason = { text: reason, revision: now.revision + 1 };
    return { ...out, body: this.#sealWith(current, roomId, KIND.task, task), keyVersion: current.keyVersion };
  }

  // 할 일의 완료 상태와 AI 결과 글을 한 서버 트랜잭션으로 넘깁니다.
  // 서버는 taskId·clientId를 기준으로 두 결과를 한 번만 저장합니다.
  async #sealTaskComplete(roomId, taskId, b) {
    if (!b || typeof b !== 'object' || !b.task || !b.message) throw refuse('bad_complete', 'core.content.badComplete');
    const task = await this.#sealTaskEdit(roomId, taskId, {
      handoff: clean(b.task.handoff, TASK_HANDOFF_MAX),
      waitReason: '',
      expectedRevision: b.task.expectedRevision,
    }, { reseal: true, completionResult: clean(b.task.note, TASK_NOTE_MAX) });
    // 봇이 다시 쓴 결과는 봇 글(ai_note)에 원문을 접어 붙이고, 다시 쓰지 않은 결과(asAi:false)는 담당자 이름의 글(chat)이에요.
    const byAi = b.message.asAi !== false;
    const message = await this.#sealMessage(roomId, { kind: byAi ? 'ai_note' : 'chat', asAi: byAi, body: b.message.body, l10n: b.message.l10n, meta: { shared: true }, ...(byAi && b.message.relay !== undefined ? { relay: b.message.relay } : {}) }, COMPLETION_BODY_MAX);
    return {
      clientId: b.clientId, task, ...(b.answerGuard ? {answerGuard:b.answerGuard} : {}),
      message: { body: message.body, keyVersion: message.keyVersion, ...(message.mentions?.length ? { mentions: message.mentions } : {}), ...(message.people ? { people: message.people } : {}), ...(message.meta?.relay ? { relay: message.meta.relay } : {}), ...(byAi ? {} : { asAi: false }) },
    };
  }

  async #sealTaskWait(roomId, taskId, b) {
    if (!b || typeof b !== 'object' || typeof b.clientId !== 'string' || !b.task || !b.question) throw refuse('bad_wait', 'core.content.badWait');
    if (!Number.isSafeInteger(b.question.to) || b.question.to <= 0) throw refuse('bad_target', 'errors.bad_target');
    const task = await this.#sealTaskEdit(roomId, taskId, { waitReason: b.task.waitReason, expectedRevision:b.task.expectedRevision }, { reseal: true });
    if (Number.isSafeInteger(b.question.existingId)) return { clientId: b.clientId, task, question: { targetUserId: b.question.to, existingId: b.question.existingId } };
    const byAi = b.question.asAi !== false;
    const question = await this.#sealMessage(roomId, { kind: 'question', asAi: byAi, targetUserId: b.question.to, body: b.question.text, mentions: b.question.mentions, ...(byAi && b.question.relay !== undefined ? { relay: b.question.relay } : {}) });
    return { clientId: b.clientId, task, question: { targetUserId: b.question.to, body: question.body, keyVersion: question.keyVersion, ...(question.mentions?.length ? { mentions: question.mentions } : {}), ...(question.people ? { people: question.people } : {}), ...(question.meta?.relay ? { relay: question.meta.relay } : {}), ...(byAi ? {} : { asAi: false }) } };
  }

  async #sealGuide(roomId, b) {
    const text = String(b.aiGuide ?? '').trim();
    if (text.length > GUIDE_MAX) throw refuse('too_long', 'core.content.guideTooLong', { limit: GUIDE_MAX, size: text.length });
    if (!text) return { ...b, aiGuide: '' }; // 빈 값은 지우기입니다.
    // 지금 지침과 같은 글이면 보내지 않습니다. 잠근 값은 잠글 때마다 달라서, 서버는 같은 내용인지 알 수 없습니다
    // (그대로 보내면 방에 "AI 지침을 바꿨어요" 줄이 또 남습니다).
    const now = await this.api('GET', `/api/rooms/${roomId}`).then((snap) => this.openRoom(snap.room), () => null);
    if (now && !now.aiGuideLocked && now.aiGuide === text) {
      const { aiGuide, ...rest } = b;
      return rest;
    }
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { ...b, aiGuide: this.#sealWith(current, roomId, KIND.guide, { by, text }), aiGuideKey: current.keyVersion };
  }

  // 채널 방향: 방 열쇠로 잠가 올립니다. 보내는 것은 {baseRev, body, keyVersion} 뿐이고, 잠긴 안에 쓴 사람과 새 판 번호를 함께 넣어
  // 다른 판·다른 사람의 것과 맞바꾼 값을 받는 쪽이 알아봅니다. 행의 내용 검사는 direction.mjs(cleanRows)가 먼저 합니다.
  async #sealDirection(roomId, b) {
    const d = b.direction;
    if (!Number.isSafeInteger(b.baseRev) || b.baseRev < 0 || !d || typeof d !== 'object' || Array.isArray(d.rows) === false) throw refuse('bad_direction', 'errors.bad_direction');
    // 행마다 since(withSince 가 붙인 판 번호)가 있어야 합니다. since 는 올리는 사람이 잠긴 안에 적으므로 받는 쪽이 맞는지 확인할 수는 없습니다.
    if (d.rows.some((r) => !r || !Number.isSafeInteger(r.since) || r.since < 1 || r.since > b.baseRev + 1)) throw refuse('bad_direction', 'errors.bad_direction');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const body = this.#sealWith(current, roomId, KIND.direction, { ...d, by, rev: b.baseRev + 1 });
    if (body.length > SEALED_MAX) throw refuse('too_long', 'errors.too_long');
    return { baseRev: b.baseRev, body, keyVersion: current.keyVersion };
  }

  // 방향에 대한 내 답: 행별 값(agree·change·object)은 평문 낱말이고, 고칠 내용·반대 까닭 한 줄만 잠급니다.
  async #sealDirectionAnswer(roomId, b) {
    if (!Number.isSafeInteger(b.rev) || b.rev < 1 || !b.rows || typeof b.rows !== 'object' || Array.isArray(b.rows)) throw refuse('bad_direction', 'errors.bad_direction');
    const out = { rev: b.rev, rows: b.rows };
    const text = oneLine(b.note, DIRECTION_NOTE_MAX);
    if (text) {
      const current = await this.vault.currentRoomKey(roomId);
      out.note = this.#sealWith(current, roomId, KIND.directionNote, { by: this.#me(), rev: b.rev, text });
      out.noteKey = current.keyVersion;
    } else if (b.note === '') out.note = ''; // 사유 지우기(모든 줄을 동의로 되돌릴 때 앱이 보냄): 서버가 옛 잠긴 사유를 지워요
    if (b.agreedNow) out.agreedNow = true;
    return out;
  }

  // 이 방의 참고 링크(http·https 주소, 한 줄에 하나씩 여러 개). 지침처럼 방 열쇠로 잠가 올리고, 같은 값이면 보내지 않습니다(방에 "바꿨어요" 줄이 또 남지 않게).
  async #sealLink(roomId, b) {
    const { value, problem, issue } = cleanLinks(b.link);
    if (problem) throw refuse('bad_link', issue.key, issue.params);
    if (!value) return { ...b, link: '' }; // 빈 값은 지우기입니다.
    const now = await this.api('GET', `/api/rooms/${roomId}`).then((snap) => this.openRoom(snap.room), () => null);
    if (now && !now.linkLocked && now.link === value) {
      const { link, ...rest } = b;
      return rest;
    }
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { ...b, link: this.#sealWith(current, roomId, KIND.link, { by, text: value }), linkKey: current.keyVersion };
  }

  // 채팅방 봇 항목(room.bot, 서버 roomBot.js): 문구와 매크로 이름·설명을 한 덩어리로 잠가요. 평문으로는 종류·동작·켬/끔·순서·판 번호만 보내요.
  // 고칠 때 문구 칸을 하나라도 바꾸면 지금 항목을 풀어 바꾸지 않은 칸을 채우고 같은 항목 식별자(item)로 다시 잠가요(열 수 없는 항목은 모든 칸을 새로 받아야 해요).
  async #sealRoomBotItem(roomId, itemId, b) {
    if (itemId === null && !ROOM_BOT_KINDS.includes(b.kind)) throw refuse('bad_room_bot', 'errors.bad_room_bot');
    const plain = itemId === null ? { kind: b.kind } : { baseRev: b.baseRev };
    for (const k of ['mode', 'on', 'sort']) if (b[k] !== undefined) plain[k] = b[k];
    if (itemId !== null && ['name', 'desc', 'text'].every((k) => b[k] === undefined)) return plain;
    let kind = b.kind, uid = '', now = {};
    if (itemId !== null) {
      const raw = ((await this.api('GET', `/api/rooms/${roomId}/bot`))?.items || []).find((it) => it?.id === itemId);
      if (!raw) throw refuse('no_room_bot_item', 'errors.no_room_bot_item', {}, 404);
      kind = raw.kind;
      const opened = this.openRoomBotItem(raw, roomId);
      if (!opened.locked) ({ uid, ...now } = opened);
    }
    const value = roomBotValue(kind, { name: b.name ?? now.name, desc: b.desc ?? now.desc, text: b.text ?? now.text });
    const current = await this.vault.currentRoomKey(roomId);
    const sealed = this.#sealWith(current, roomId, KIND.roomBot, { by: this.#me(), item: uid || newMid(), kind, ...value });
    if (sealed.length > ROOM_BOT_SEALED_MAX) throw refuse('too_long', 'errors.too_long');
    return { ...plain, sealed, keyVersion: current.keyVersion };
  }

  // ---------- 풀기(받은 응답·실시간 이벤트)

  // 잠긴 글을 풀고, 안에 적힌 글쓴이(by)가 서버가 알려 준 글쓴이(authorId)와 같은지 봅니다.
  // messageId 를 주면 글 식별자(mid)가 이 방의 다른 글에서 이미 나왔는지도 봅니다(같은 잠긴 글을 베껴 넣은 것).
  #parse(m, authorId, messageId = null) {
    // 열쇠 번호가 없거나 잠긴 값의 모양이 아니면(잠기지 않은 채 온 글) 풀 것이 없습니다. 열 수 없는 글로 봅니다.
    if (!Number.isSafeInteger(m.keyVersion) || m.keyVersion <= 0 || typeof m.body !== 'string') throw new e2ee.E2eeError('decrypt_failed', '잠기지 않은 메시지예요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    const content = JSON.parse(this.vault.decryptForRoom(m.roomId, KIND.message(m.kind), m.keyVersion, m.body));
    if (!content || typeof content !== 'object' || Array.isArray(content)) throw new e2ee.E2eeError('decrypt_failed', '메시지의 모양이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    if (!Number.isSafeInteger(content.by) || content.by !== authorId) throw new e2ee.E2eeError('decrypt_failed', '글쓴이가 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    if (typeof content.mid !== 'string' || !content.mid) throw new e2ee.E2eeError('decrypt_failed', '메시지의 모양이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    // 이 글 번호로 이미 받아 둔 내용이 있고 글 식별자가 다르면, 서버가 다른 글의 잠긴 값을 이 자리에 넣은 것입니다. 받아 둔 것을 덮지 않고 열 수 없는 글로 봅니다
    // (이때는 그 식별자를 "이 자리에서 처음 쓰인 것"으로 적지 않습니다. 진짜 글이 제자리에서 열리지 않게 되는 일을 막습니다).
    const had = messageId !== null && Number.isSafeInteger(messageId) ? this.store?.get(m.roomId, messageId) : null;
    if (had && typeof had.mid === 'string' && had.mid !== content.mid) throw new e2ee.E2eeError('decrypt_failed', '이 Mac에 받아 둔 메시지와 다른 메시지가 같은 자리에 왔어요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    if (messageId !== null && !this.#firstUse(m.roomId, content.mid, messageId)) throw new e2ee.E2eeError('decrypt_failed', '같은 메시지가 다른 자리에 또 있어요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    return content;
  }

  // 글의 내용 덩어리를 얻습니다. 서버에 잠긴 내용이 있으면 풀어서(그리고 이 Mac 의 보관소에 사본을 넣어 두고),
  // 서버에 본문이 없는 옛 글(서버가 대화를 보관하기 전에 내용이 지워진 글)은 이 Mac 에 받아 둔 것을 씁니다. 받아 둔 것이 없으면 'gone' 오류입니다.
  #contentOf(m, authorId, messageId = null) {
    const id = Number.isSafeInteger(m.id) ? m.id : messageId;
    if (isPurged(m)) {
      const kept = Number.isSafeInteger(id) ? this.store?.get(m.roomId, id) : null;
      // 받아 둔 내용의 글쓴이가 서버가 지금 알려 준 글쓴이와 달라도 보여 주지 않습니다(서버가 글쓴이 줄을 바꿔, 받아 둔 글을 남의 글로 보이게 하지 못하게).
      if (!kept || kept.by !== authorId) throw shown('gone', 'core.content.noLocalCopy');
      return kept;
    }
    let content;
    try {
      content = this.#parse(m, authorId, messageId);
    } catch (e) {
      // 열쇠가 없어 풀지 못한 글(비밀번호를 재설정해 열쇠를 다시 받는 중, 어디에도 남지 않은 열쇠): 이 Mac 에 받아 둔 내용이 있으면 그것을 보여 줍니다.
      // 받아 둔 내용은 전에 이 글을 풀어 확인한 것입니다. 내용이 바뀌었거나 글쓴이가 맞지 않는 글(decrypt_failed)에는 쓰지 않습니다.
      const kept = ['key_waiting', 'key_lost'].includes(e?.code) && Number.isSafeInteger(id) ? this.store?.get(m.roomId, id) : null;
      if (!kept || kept.by !== authorId) throw e;
      return kept;
    }
    if (Number.isSafeInteger(id) && id > 0 && this.store) {
      // 이 글 번호로 이미 받아 둔 내용과 글 식별자가 다르면(서버가 다른 글의 잠긴 값을 이 자리에 넣음) 받아 둔 것을 덮지 않고, 열 수 없는 글로 봅니다.
      if (!this.store.put(m.roomId, id, content)) throw new e2ee.E2eeError('decrypt_failed', '이 Mac에 받아 둔 메시지와 다른 메시지가 같은 자리에 왔어요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      this.#keepFiles(m.roomId, content.files);
    }
    return content;
  }

  // 받은 첨부 바이트가 그 글에 든 파일 열쇠로 실제로 풀리는지(풀리지 않는 바이트를 이 Mac 의 사본으로 받아 두지 않게).
  async #fileOpens(roomId, bytes, key) {
    try {
      const k = e2ee.fromBase64url(String(key || ''));
      if (k.length !== 32) return false;
      await e2ee.decryptBytesAsync(k, bytes, { roomId, kind: KIND.file, keyVersion: FILE_KEY_VERSION });
      return true;
    } catch {
      return false;
    }
  }

  // 글에 붙은 첨부의 잠긴 내용을 이 Mac 으로 미리 받아 둡니다(빨리 열고, 연결이 없을 때도 열 수 있게). 뒤에서 하나씩 받고, 실패하면 다음에 다시 봅니다.
  // keepFiles 가 'open' 인 기기는 미리 받지 않습니다(그 파일을 열 때 downloadFile 이 받아 둠).
  #keepFiles(roomId, files) {
    if (this.keepFilesWhen !== 'always' || !this.store?.persistent || !this.download) return;
    for (const f of Array.isArray(files) ? files : []) {
      const id = String(f?.id ?? '');
      if (!/^[\w-]+$/.test(id) || this.caching.has(id) || this.store.hasFile(id)) continue;
      this.caching.add(id);
      this.keeping = (this.keeping || Promise.resolve()).then(async () => {
        try {
          const { bytes } = await this.download(`/api/rooms/${roomId}/files/${id}`);
          if (await this.#fileOpens(roomId, bytes, f.key) && !this.deletedFiles.has(id)) this.store?.writeFile(id, bytes); // 그 글의 파일 열쇠로 풀리는 것만 받아 둡니다.
        } catch { /* 연결 문제 등: 다음에 그 글을 다시 볼 때 다시 받습니다 */ }
        this.caching.delete(id);
      });
    }
  }

  // 이 글 식별자를 이 방에서 처음 쓴 글이 이 글인지. 같은 식별자가 두 글에서 나오면 번호가 큰(뒤의) 글을 열 수 없는 글로 봅니다.
  #firstUse(roomId, mid, messageId) {
    if (!Number.isSafeInteger(messageId)) return true;
    let seen = this.mids.get(roomId);
    if (!seen || seen.size > MID_MAX) this.mids.set(roomId, (seen = new Map()));
    const first = seen.get(mid);
    if (first === undefined || messageId <= first) {
      seen.set(mid, messageId);
      return true;
    }
    return false;
  }

  /**
   * 글 하나를 풉니다. 화면이 쓰던 모양 그대로(body 는 본문, meta.title·sources·note·files) 돌려줍니다.
   * 풀지 못하면 body 를 비우고 locked 를 붙입니다: 'waiting'(열쇠를 기다리는 중) · 'failed'(열 수 없는 글). 오류를 던지지 않습니다.
   */
  openMessage(m) {
    if (!m || typeof m !== 'object') return m;
    if (this.deletedAuthors.has(m.authorId)) return hideDeletedAuthor(m, this.deletedAuthors);
    if (m.concealed) return m;
    const { keyVersion, ...rest } = m;
    const out = { ...rest, meta: { ...(m.meta || {}) } };
    delete out.l10n; // 번역 칸은 잠긴 덩어리에서 나온 것만(아래에서 붙임)
    delete out.meta.aiMentions;
    delete out.meta.aiMentionStates;
    delete out.meta.aiMentionReplyTo;
    if (m.decision) out.decision = this.openDecision(m.decision);
    if (m.deleted) {
      // 지운 글: 화면에는 지운 메시지로 보입니다. 이 Mac 에 받아 둔 내용과 첨부는 글쓴이 본인이 지운 것이 확인될 때만 지웁니다
      // (글쓴이의 앱이 [방, 글, 글 식별자]에 서명해 올린 값을, 내가 기억해 둔 글쓴이의 서명 열쇠로 확인). 서버가 "지움"으로만 표시한 글은 남겨 둡니다.
      const kept = Number.isSafeInteger(m.id) ? this.store?.get(m.roomId, m.id) : null;
      if (kept && typeof kept.mid === 'string' && kept.by === m.authorId && typeof m.deleteSig === 'string') {
        let signed = false;
        try { signed = this.vault.signedByCurrent(m.authorId, e2ee.deleteMessage({ roomId: m.roomId, messageId: m.id, mid: kept.mid }), m.deleteSig); } catch {}
        if (signed) this.store.remove(m.roomId, m.id);
      }
      delete out.deleteSig;
      return { ...out, body: '' };
    }
    // 받는 사람이 나가 서버가 닫은 협의 요청 카드(본문 없음·열쇠 번호 0·meta.consult true): 지운 글이 아니라 닫힘 표지로 돌려줍니다.
    if (m.kind === 'decision_request' && m.purged === true && m.body === '' && m.keyVersion === 0 && m.meta?.consult === true) {
      delete out.purged;
      return { ...out, body: '', meta: { ...out.meta, consult: true, closedByServer: true } };
    }
    delete out.purged;
    // 서버가 만든 안내 글(누가 AI 지침을 바꿨다 등)만 평문입니다. 그 밖의 글이 잠기지 않은 채 오면 열 수 없는 글로 봅니다.
    if (m.kind === 'system') return m.meta?.event === 'room_bot' ? this.#openRoomBotPost(m, out) : out;
    // 서버가 준 meta 에 내용처럼 보이는 칸이 있으면 지웁니다. 제목·조사한 곳·메모는 잠긴 덩어리에서 나온 값만 씁니다.
    const serverConsult = out.meta.consult;
    const serverRelay = out.meta.relay;
    for (const k of CONTENT_META) delete out.meta[k];
    // 투표: 서버가 아는 것은 선택지 수뿐입니다. 질문·선택지는 아래에서 잠긴 덩어리와 맞춰 본 뒤에만 다시 붙입니다.
    const serverPoll = out.meta.poll;
    delete out.meta.poll;
    // 게임: 서버가 아는 것은 종류뿐입니다. 제목은 잠긴 덩어리와 종류가 맞을 때만 붙입니다(공개 상태 game 은 글자 없이 그대로 둠).
    const serverGame = out.meta.game;
    delete out.meta.game;
    let content;
    try {
      content = this.#contentOf(m, m.authorId, m.id ?? null);
    } catch (e) {
      delete out.meta.files;
      delete out.meta.botHandoff;
      return { ...out, body: '', locked: lockOf(e) };
    }
    // 사람 번호 표시를 서버가 실어 준 지금 이름으로 그려요. 보관소에는 표시 그대로 있어 이름이 바뀌면 다음에 열 때 새 이름이에요
    const stored = content;
    content = drawPeople(stored, m.names);
    this.rememberNames(m.roomId, m.names);
    if (!m.authorBot && m.authorId) this.rememberNames(m.roomId, { [m.authorId]: m.authorName });
    if (content !== stored) {
      // 질문에 붙은 고른 글의 꼬리(옛 앱용)는 본문이 아니에요
      const text = typeof stored.text === 'string' && m.kind === 'question' && Array.isArray(stored.quotes) && stored.quotes.length ? withoutTail(stored.text, stored.quotes.length) : stored.text;
      out[STORED] = { text, title: stored.title, note: stored.note, l10n: stored.l10n };
      if (typeof text === 'string' && peopleIn(text).length && !['decision', 'decision_request'].includes(m.kind) && !stored.ladder && !stored.game) out.said = text; // 이름을 그리기 전의 본문(people.mjs renamePerson, 넘기기 지문)
      if (peopleIn(stored.ladder?.players).length) out.saidPlayers = stored.ladder.players;
    }
    if (m.kind === 'question' && content.workspaceReview === true) out.meta.workspaceReview = true;
    const text = typeof content.text === 'string' ? content.text : '';
    // 봇 호출: 사람 글과 봇 글(봇끼리 부르기) 모두 잠긴 덩어리와 서버 경로 양쪽에 있는 대상만 봐요.
    // held(이어 부르기 상한을 넘어 [이어 하기]를 기다림)·stopped(봇끼리 대화를 멈춤)는 2단계의 상태예요.
    if (m.kind === 'chat' && Array.isArray(m.meta?.aiMentions) && Array.isArray(content.aiMentions)) {
      const ids = content.aiMentions.filter(id => Number.isSafeInteger(id) && id > 0 && m.meta.aiMentions.includes(id));
      if (ids.length) {
        out.meta.aiMentions = [...new Set(ids)];
        if (m.meta.aiMentionStates) out.meta.aiMentionStates = Object.fromEntries(out.meta.aiMentions.map(id => [id, m.meta.aiMentionStates[id]])
          .filter(([, state]) => ['pending', 'working', 'review', 'waiting', 'answered', 'declined', 'failed', 'held', 'stopped'].includes(state)));
      }
    }
    if (m.kind === 'chat' && m.authorIsAi && Number.isSafeInteger(content.aiMentionReplyTo) && content.aiMentionReplyTo === m.meta?.aiMentionReplyTo) {
      out.meta.aiMentionReplyTo = content.aiMentionReplyTo;
    }
    // 넘기기 카드(3b): 서버가 아는 상태와 잠긴 덩어리의 제목·요약이 함께 있는 봇 글에서만 카드로 보여요(서버가 준 meta 의 글자는 쓰지 않음).
    const hs = m.meta?.botHandoff;
    if (m.kind === 'chat' && m.authorIsAi && hs && typeof hs === 'object' && HANDOFF_STATES.includes(hs.state) && content.handoff && typeof content.handoff === 'object' && cleanHandoffTitle(content.handoff.title)) {
      out.meta.botHandoff = { state: hs.state, ...(hs.open === true ? { open: true } : {}), ...(Number.isSafeInteger(hs.result) && hs.result > 0 ? { result: hs.result } : {}),
        title: cleanHandoffTitle(content.handoff.title), summary: cleanHandoffSummary(content.handoff.summary) };
      const prints = cleanHandoffPrints(content.handoff.prints);
      if (prints.length) out.meta.botHandoff.prints = prints;
      if (prints.length === 1 && content.handoff.quoteOmitted === true) out.meta.botHandoff.quoteOmitted = true;
      // 넘긴 시도의 표(F2): 봇 주인의 기기만 이어 하기 판단에 써요. 다른 구성원의 화면에는 넘기지 않아요.
      if (typeof hs.token === 'string' && HANDOFF_TOKEN.test(hs.token) && m.authorId === this.vault.me?.userId) out.meta.botHandoff.token = hs.token;
    } else delete out.meta.botHandoff;
    if (typeof content.title === 'string') out.meta.title = content.title;
    if (typeof content.sources === 'string') out.meta.sources = content.sources;
    if (m.kind === 'decision') {
      // 협의 답(outcome 'chosen')은 고른 안(choice)과 그 안의 글(optionText)이 모양에 맞아야 열립니다.
      if (m.meta?.outcome === 'chosen') {
        if (badConsultChoice(content)) return { ...out, body: '', locked: 'failed' };
        out.meta.choice = content.choice;
        out.meta.optionText = typeof content.optionText === 'string' ? content.optionText : '';
      } else if (content.byReply === true) out.meta.choice = 'reply'; // 답을 그대로 결정으로 남긴 것: 서버 값은 approve 하나라 "동의"로 읽히지 않게
      out.meta.note = typeof content.note === 'string' ? content.note : '';
      out.body = out.meta.note || String(m.meta?.outcome || '');
    } else if (m.kind === 'decision_request') {
      out.body = out.meta.title || '';
      if (typeof content.questionBasis === 'string' && content.questionBasis) out.meta.questionBasis = content.questionBasis;
      if (serverConsult === true) out.meta.consult = true; // 협의 답으로 만든 요청 표지(서버가 정함, 글자 없음)
    }
    else out.body = text;
    // 투표: 서버가 아는 선택지 수와 잠긴 덩어리의 선택지가 맞을 때만 투표로 보입니다(아니면 본문 글자만).
    if (m.kind === 'chat' && serverPoll && content.poll && !pollProblem(content.poll)) {
      const poll = cleanPoll(content.poll);
      if (poll.options.length === serverPoll.options && (poll.closesAt || null) === (serverPoll.closesAt || null)) {
        out.meta.poll = { question: poll.question, options: poll.options, multi: serverPoll.multi === true, ...(poll.closesAt ? { closesAt: poll.closesAt } : {}), ...(serverPoll.closedAt ? { closedAt: serverPoll.closedAt } : {}) };
      }
    }
    // 협의 요청: 서버가 아는 선택지 수와 잠긴 덩어리의 선택지 수가 같을 때만(아니면 보통 질문으로 보입니다).
    if (m.kind === 'question' && serverConsult && typeof serverConsult === 'object' && serverConsult.v === 1 && content.consult) {
      const consult = consultShape(content.consult);
      if (consult && consult.options.length === serverConsult.n) out.meta.consult = consult;
    }
    // 사다리 게임: 잠긴 덩어리에서 나온 모양이 맞을 때만(아니면 본문 글자만). 채널에서 부른 AI 가 올린 사다리(AI 글)도 카드로 보입니다.
    if (m.kind === 'chat' && content.ladder && !ladderProblem(content.ladder)) out.meta.ladder = cleanLadder(content.ladder);
    if (m.kind === 'chat' && serverGame && content.game) {
      const game = matchGame(serverGame, content.game);
      // 카드로 그릴 수 있으면 본문은 한 줄로(대화 목록 미리보기·알림·찾기)
      if (game) { out.meta.game = game; out.body = gameLine(game, koT); } // 본문은 AI 로 가고 기기에 저장·검색되므로 늘 한국어(화면 언어를 따르지 않음)
    }
    // 길이는 잠글 때 확인했어요. 글 속의 이름이 길어졌다고 인용이 빠지지 않게 넉넉히 받아요.
    // 질문에 붙은 고른 글: 알려진 칸만 남겨 meta.quotes 로 넘기고, 본문 끝의 옛 앱용 꼬리를 뗍니다.
    if (m.kind === 'question' && Array.isArray(content.quotes) && content.quotes.length) {
      const quotes = cleanQuotes(content.quotes, QUOTE_CHARS * 2).filter((q) => !this.blockedAuthors.has(q.authorId));
      if (quotes.length) out.meta.quotes = quotes;
      out.body = withoutTail(text, content.quotes.length);
    }
    // 번역 칸(l10n.mjs): 본문이 그 글인 메시지에서, 잠긴 text 와 맞을 때만 붙여요(l10nMatches: 칸의 lang(없으면 ko) 사전으로 그린 글 === text).
    // 맞는지를 보면 보이는 글과 찾기·AI·복사·신고가 읽는 text 가 다른 말일 수 없어서, 글쓴이나 글 종류로는 막지 않아요.
    // 3.3 의 흐름 메모처럼 사람 계정으로(그 사람의 Mac 이) 올리는 글도 번역 칸을 실을 수 있어야 하기 때문이에요.
    if (!['decision', 'decision_request'].includes(m.kind) && !out.meta.game) {
      const l10n = cleanL10n(content.l10n);
      if (l10n && l10nMatches(l10n, out.body)) out.l10n = l10n;
    }
    // 봇이 다시 쓴 글의 접힌 원문: 봇 글에서, 같은 글쓴이·같은 글 식별자(mid)로 잠근 것만 풀어요(못 풀면 locked 만).
    if (m.authorIsAi && serverRelay && typeof serverRelay === 'object' && typeof serverRelay.original === 'string') {
      try {
        const r = JSON.parse(this.vault.decryptForRoom(m.roomId, KIND.message('relay'), serverRelay.keyVersion, serverRelay.original));
        out.meta.relay = r && r.by === m.authorId && r.mid === content.mid && typeof r.text === 'string' ? { original: drawText(r.text, m.names) } : { locked: 'failed' };
      } catch (e) {
        out.meta.relay = { locked: lockOf(e) };
      }
    }
    out.meta.files = this.#rememberFiles(m, content.files);
    if (!out.meta.files.length) delete out.meta.files;
    if (content.aiFiles === false) out.meta.aiFiles = false; // 다시 부르며(↻) 끈 것은 서버가 적어요(bot-again)
    // 스레드 답글의 채널 사본: 서버가 확인한 표시(meta.fromThread)가 있는 채널 글에서만
    const linked = m.kind === 'chat' && !m.threadId && Number.isSafeInteger(m.meta?.fromThread) ? cleanThreadFiles(content.threadFiles, m.meta) : null;
    if (linked) {
      out.meta.threadFiles = linked;
      for (const f of linked.files) if (!this.looks.has(f.id)) this.#keepLook(f, content.threadFiles.files.find((x) => String(x?.id) === f.id)?.look);
      for (const f of linked.files) if (!this.fileOwners.has(`${m.roomId}:${f.id}`)) this.fileOwners.set(`${m.roomId}:${f.id}`, linked.reply);
      if (Array.isArray(m.meta.fromThreadFileIds)) this.#rememberCopied(m, linked, content.threadFiles.files);
    }
    return out;
  }

  // 글에 든 첨부 정보를 기억하고(파일 열쇠는 여기에만 둠), 화면에는 이름·종류·크기만 넘깁니다.
  // 서버가 그 글에 붙었다고 알려 준 파일 번호만 받습니다(남의 파일 번호를 적어 넣어 그 파일의 열쇠를 바꿔치기하지 못하게).
  #rememberFiles(m, files) {
    const attached = new Set((m.meta?.files || []).map((f) => String(f?.id)));
    const out = [];
    for (const f of Array.isArray(files) ? files : []) {
      const id = String(f?.id ?? '');
      if (!attached.has(id) || !/^[\w-]+$/.test(id) || typeof f.key !== 'string') continue;
      const key = e2ee.fromBase64url(f.key);
      if (key.length !== 32) continue;
      const info = { roomId: m.roomId, authorId: m.authorId, key, ...fileFacts(f) };
      this.files.set(id, info);
      this.#keepLook({ id, ...info }, f.look);
      out.push(shownFile(id, info));
    }
    return out;
  }

  // linked: 서버가 확인한 파일만 남긴 것(cleanThreadFiles), files: 열쇠가 든 원래 목록
  #rememberCopied(m, linked, files) {
    for (const { id } of linked.files) {
      const f = files.find((x) => String(x?.id) === id);
      const key = typeof f.key === 'string' ? e2ee.fromBase64url(f.key) : null;
      if (key?.length === 32) this.copiedFiles.set(`${m.roomId}:${id}`, { roomId: m.roomId, authorId: m.authorId, reply: linked.reply, key, ...fileFacts(f) });
    }
  }
  /** 답글이 지워짐: 사본에서 알게 된 파일의 열쇠와 받아 둔 내용도 지움 */
  #forgetCopied(roomId, reply) {
    for (const [at, f] of this.copiedFiles) if (f.roomId === roomId && f.reply === reply) { f.key.fill(0); this.copiedFiles.delete(at); this.store?.removeFile?.(at.slice(at.indexOf(':') + 1)); }
  }

  #keepLook(f, given) {
    const look = isVideo(f) ? cleanLook(given) : null;
    if (!look) return;
    this.looks.delete(f.id);
    this.looks.set(f.id, look);
    if (this.looks.size > LOOKS_MAX) this.looks.delete(this.looks.keys().next().value);
  }

  /** 동영상 첨부의 첫 장면 { p: JPEG(base64), s?: 길이(초) } | null */
  lookOf(fileId) { return this.looks.get(String(fileId)) || null; }

  /** 판정 기록 하나: 잠긴 제목·메모를 풀어 title·note 로 돌려줍니다. 서버가 닫은 요청(새 답으로 바뀜·나감)은 내용이 없습니다. */
  openDecision(d, labels = null) {
    if (!d || typeof d !== 'object') return d;
    const { body, keyVersion, ...out } = d;
    if (!body || this.blockedAuthors.has(d.decidedBy)) return { ...out, title: '', note: '' };
    try {
      // 판정 기록에는 방에 남는 판정 글과 같은 값이 들어 있습니다(식별자가 같으므로 여기서는 견주지 않음). 판정한 사람이 올린 것이어야 합니다.
      const content = drawPeople(this.#parse({ roomId: d.roomId, kind: 'decision', keyVersion, body }, d.decidedBy), d.names);
      if (d.outcome === 'chosen') {
        if (badConsultChoice(content, labels)) return { ...out, title: '', note: '', locked: 'failed' };
        return { ...out, title: String(content.title || ''), note: String(content.note || ''), choice: content.choice, optionText: typeof content.optionText === 'string' ? content.optionText : '' };
      }
      return { ...out, title: String(content.title || ''), note: String(content.note || ''), ...(content.byReply === true ? { choice: 'reply' } : {}), ...(content.replyTruncated === true ? { replyTruncated: true } : {}) };
    } catch (e) {
      return { ...out, title: '', note: '', locked: lockOf(e) };
    }
  }

  openArtifact(a) {
    if (!a || typeof a !== 'object') return a;
    const { body, keyVersion, ...out } = a;
    try {
      const c = JSON.parse(this.vault.decryptForRoom(a.roomId, KIND.artifact, keyVersion, body));
      // 마지막으로 고친 사람이 올린 것이어야 합니다(같은 방의 다른 산출물과 맞바꾼 것을 알아봄).
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== a.updatedBy) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      const url = typeof c.url === 'string' && /^https?:\/\//.test(c.url) ? c.url : ''; // 풀어 보니 http(s) 주소가 아니면 링크로 쓰지 않습니다.
      return { ...out, kind: String(c.kind || '기타'), title: String(c.title || ''), url, ref: String(c.ref || '') }; // hangul-ok: 잠가 올리는 저장 값의 기본 이름(wire)
    } catch (e) {
      return { ...out, kind: '', title: '', url: '', ref: '', locked: lockOf(e) };
    }
  }

  /** 할 일 하나를 풉니다: 잠긴 body·keyVersion 대신 title·note 를 채웁니다. 풀지 못하면 빈 값과 locked 를 붙입니다. */
  openTask(t) {
    if (!t || typeof t !== 'object') return t;
    const { body, keyVersion, ...out } = t;
    try {
      const c = JSON.parse(this.vault.decryptForRoom(t.roomId, KIND.task, keyVersion, body));
      // 올린 사람(createdBy, 예전 행은 맡은 사람)이 잠근 것이고, 잠긴 내용의 맡을 사람(owner, 없으면 잠근 사람)이 맡은 사람과 같아야 합니다
      // (같은 방의 다른 사람의 할 일과 맞바꾸거나, 서버가 맡은 사람을 바꿔 친 것을 알아봄).
      const creator = Number.isSafeInteger(t.createdBy) ? t.createdBy : t.ownerId;
      // 돌려보낸 할 일은 잠근 사람 자신이 맡은 사람이 되므로 그것도 받습니다(남의 것을 내 것처럼 바꿀 수는 없음).
      const owner = c && Object.hasOwn(c, 'owner') ? c.owner : c?.by;
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== creator || (owner !== t.ownerId && t.ownerId !== c.by)) throw new e2ee.E2eeError('decrypt_failed', '맡은 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      const note = String(c.note || '');
      const hasWorkNote = typeof c.workNote === 'string';
      const reason = c.returnReason;
      const returnReason = t.status === 'todo' && typeof reason?.text === 'string' && Number.isSafeInteger(t.revision) && reason.revision === t.revision ? reason.text : '';
      // 처음 쓴 사람: 잠근 사람이 "그 칸은 당신(나)이 썼다"고 적은 것은 내가 잠근 것일 때만 믿어요(남이 나로 꾸밀 수 없게). 없거나 못 믿으면 null(남의 글).
      let viewer = null;
      try { viewer = this.#me(); } catch { viewer = null; }
      const authors = openAuthors(c.authors, c.by, viewer);
      return { ...out, authors, title: String(c.title || ''), note: t.status !== 'done' && hasWorkNote ? c.workNote : note,
        ...(hasWorkNote ? { workNote: c.workNote, approvedResult: note } : {}),
        waitReason: t.status === 'waiting' ? String(c.waitReason || '') : '', handoff: String(c.handoff || ''), ...(returnReason ? { returnReason } : {}) };
    } catch (e) {
      return { ...out, title: '', note: '', handoff: '', locked: lockOf(e) };
    }
  }

  /** "이 단계에서 할 일 없음" 표시 하나를 풉니다: 잠긴 body·keyVersion 대신 note 를 채웁니다. 풀지 못하면 빈 값과 locked 를 붙입니다. */
  openPass(p) {
    if (!p || typeof p !== 'object') return p;
    const { body, keyVersion, ...out } = p;
    try {
      const c = JSON.parse(this.vault.decryptForRoom(p.roomId, KIND.pass, keyVersion, body));
      // 표시한 사람이 그 단계에 잠근 것이어야 합니다(다른 사람·다른 단계의 표시와 맞바꾼 것을 알아봄).
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== p.userId || c.stageId !== p.stageId) throw new e2ee.E2eeError('decrypt_failed', '표시한 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      return { ...out, note: String(c.note || '') };
    } catch (e) {
      return { ...out, note: '', locked: lockOf(e) };
    }
  }

  /** 지금 단계에 "이 단계에서 할 일 없음"을 표시합니다. 표시한 뒤의 전체 목록(푼 것)을 돌려줍니다. */
  async passStage(roomId, stageId, { note = '', byAi = false } = {}) {
    return (await this.request('POST', `/api/rooms/${roomId}/stage/pass`, { stageId, note, byAi })).passes;
  }

  /** 내 "할 일 없음" 표시를 지웁니다. */
  async cancelPass(roomId, stageId) {
    return (await this.request('POST', `/api/rooms/${roomId}/stage/pass/cancel`, { stageId })).passes;
  }

  // ---------- 작업 흐름: 할 일과 단계 넘기기(화면은 api 통로로, 내 AI 실행부는 이 함수들로 씁니다. docs/flow-design.md 8절)

  /** 이 방의 할 일 목록(푼 것). */
  async listTasks(roomId) {
    return (await this.request('GET', `/api/rooms/${roomId}/tasks`)).tasks;
  }

  /** 할 일을 올립니다. items: [{ stageId, title, note?, byAi? }]. 올린 뒤의 전체 목록(푼 것)을 돌려줍니다. */
  async addTasks(roomId, items) {
    return (await this.request('POST', `/api/rooms/${roomId}/tasks`, { items })).tasks;
  }

  /** 할 일을 고칩니다. patch: { status?, title?, note?, questionId?, order? }. 고친 뒤의 전체 목록(푼 것)을 돌려줍니다. */
  async updateTask(roomId, taskId, patch) {
    return (await this.request('PATCH', `/api/rooms/${roomId}/tasks/${taskId}`, patch)).tasks;
  }

  /** 지금 단계(from)를 끝내고 다음 단계로 넘깁니다. 끝나지 않은 할 일이 있으면 open_tasks 오류가 나고, force 면 그대로 넘깁니다. */
  async advanceStage(roomId, from, { force = false } = {}) {
    return (await this.request('POST', `/api/rooms/${roomId}/stage/advance`, { from, ...(force ? { force: true } : {}) })).room;
  }

  // 방 정보의 AI 지침과 참고 링크. 링크를 모르는 예전 서버의 방 정보에는 link 가 없습니다(그대로 둠: 화면이 링크 칸을 숨김).
  openRoom(room) {
    if (!room || typeof room !== 'object') return room;
    let out = room;
    if (room.aiGuide !== undefined) out = this.#openGuide(out);
    if (room.link !== undefined) out = this.#openLink(out);
    if (room.direction !== undefined) out = this.#openDirection(out);
    return out;
  }

  // 채널 방향을 풀고, 올린 사람(directionBy)과 판 번호(directionRev)가 잠긴 안의 값과 같은지 봅니다.
  #openDirection(room) {
    const { direction, directionKey, directionBy, ...out } = room;
    if (!direction) return { ...out, direction: null };
    try {
      const c = JSON.parse(this.vault.decryptForRoom(room.id, KIND.direction, directionKey, direction));
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== directionBy || c.rev !== room.directionRev || !Array.isArray(c.rows)) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      return { ...out, direction: { rev: c.rev, basis: c.basis ?? null, rows: c.rows, ai: c.ai ?? null, solo: !!c.solo, by: c.by } };
    } catch (e) {
      return { ...out, direction: null, directionLocked: lockOf(e) };
    }
  }

  /** 방향에 단 내 답 하나를 풉니다(note 를 풀어 채움). 쓴 사람·판이 맞지 않거나 풀지 못하면 note 는 비우고 noteLocked 를 붙입니다. */
  openDirectionAnswer(a, roomId) {
    if (!a || typeof a !== 'object') return a;
    const { note, noteKey, ...out } = a;
    if (!note) return { ...out, note: '' };
    try {
      const c = JSON.parse(this.vault.decryptForRoom(roomId, KIND.directionNote, noteKey, note));
      if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !Number.isSafeInteger(c.by) || c.by !== a.userId || c.rev !== a.rev) throw new e2ee.E2eeError('decrypt_failed', '쓴 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      return { ...out, note: c.text };
    } catch (e) {
      return { ...out, note: '', noteLocked: lockOf(e) };
    }
  }

  /**
   * 채팅방 봇 항목 하나를 풀어요(GET·POST·PATCH /api/rooms/:id/bot… 의 items[]·item). 잠근 사람(sealedBy)과 종류가 잠긴 안의 값과 같아야 해요.
   * 푼 항목: { id, kind, mode, on, sort, rev, …, uid, text, name?, desc? }. 못 풀면 글자 칸을 비우고 locked('waiting'|'failed')를 붙여요.
   */
  openRoomBotItem(it, roomId) {
    if (!it || typeof it !== 'object' || typeof it.sealed !== 'string') return it;
    const { sealed, keyVersion, ...out } = it;
    try {
      const c = this.#roomBotValue(roomId, keyVersion, sealed);
      if (c.by !== it.sealedBy || c.kind !== it.kind) throw new e2ee.E2eeError('decrypt_failed', '잠근 사람이나 종류가 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      return { ...out, uid: c.item, text: c.text, ...(c.kind === 'macro' ? { name: c.name, desc: c.desc } : {}) };
    } catch (e) {
      return { ...out, text: '', ...(it.kind === 'macro' ? { name: '', desc: '' } : {}), locked: lockOf(e) };
    }
  }

  // 채팅방 봇의 잠긴 값 하나를 풀고 모양을 봐요(항목·봇 글이 같이 씀)
  #roomBotValue(roomId, keyVersion, sealed) {
    const c = JSON.parse(this.vault.decryptForRoom(roomId, KIND.roomBot, keyVersion, sealed));
    if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || typeof c.item !== 'string' || !c.item || !ROOM_BOT_KINDS.includes(c.kind) || typeof c.text !== 'string'
      || (c.kind === 'macro' && (typeof c.name !== 'string' || !ROOM_MACRO_NAME_RE.test(c.name) || typeof c.desc !== 'string'))) {
      throw new e2ee.E2eeError('decrypt_failed', '채널 봇 항목의 모양이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
    }
    return c;
  }

  // 서버가 올린 채팅방 봇 글(kind 'system', meta.event 'room_bot'): meta.roomBot 의 잠긴 값을 풀어 text(·name·desc)로 바꿔요.
  // 잠긴 안의 종류가 글의 event 와, 잠근 사람이 meta 의 by 와 같아야 해요. 못 풀면 text 를 비우고 locked 를 붙여요(화면은 기본 문구로 그림).
  #openRoomBotPost(m, out) {
    const rb = out.meta.roomBot;
    if (!rb || typeof rb !== 'object' || Array.isArray(rb)) {
      delete out.meta.roomBot;
      return out;
    }
    const people = (Array.isArray(rb.people) ? rb.people : []).filter((p) => Number.isSafeInteger(p?.id)).map((p) => ({ id: p.id, name: typeof p.name === 'string' ? p.name : '' }));
    const base = { event: ROOM_BOT_KINDS.includes(rb.event) ? rb.event : '', item: Number.isSafeInteger(rb.item) ? rb.item : null, people,
      botName: oneLineName(rb.botName, 40), ...(Number.isSafeInteger(rb.replyTo) ? { replyTo: rb.replyTo } : {}) };
    try {
      const c = this.#roomBotValue(m.roomId, rb.keyVersion, rb.sealed);
      if (c.kind !== rb.event || c.by !== rb.by) throw new e2ee.E2eeError('decrypt_failed', '잠근 사람이나 종류가 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      out.meta.roomBot = { ...base, text: c.text, ...(c.kind === 'macro' ? { name: c.name, desc: c.desc } : {}) };
    } catch (e) {
      out.meta.roomBot = { ...base, text: '', locked: lockOf(e) };
    }
    return out;
  }

  #openGuide(room) {
    const { aiGuideKey, aiGuideBy, ...out } = room;
    if (!room.aiGuide) return { ...out, aiGuide: '' };
    try {
      const c = JSON.parse(this.vault.decryptForRoom(room.id, KIND.guide, aiGuideKey, room.aiGuide));
      if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !Number.isSafeInteger(c.by) || c.by !== aiGuideBy) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      return { ...out, aiGuide: c.text, aiGuideBy: c.by }; // 올린 사람(잠근 글 안의 값과 서버 값이 같을 때만): 내 대화가 남이 쓴 지침을 가려요(보안 검토 3)
    } catch (e) {
      return { ...out, aiGuide: '', aiGuideLocked: lockOf(e) };
    }
  }

  // 링크를 풀고, 올린 사람이 맞는지와 http·https 주소인지 다시 봅니다(잠근 값을 바꿔 다른 스킴을 넣지 못하게).
  #openLink(room) {
    const { linkKey, linkBy, ...out } = room;
    if (!room.link) return { ...out, link: '' };
    try {
      const c = JSON.parse(this.vault.decryptForRoom(room.id, KIND.link, linkKey, room.link));
      if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !Number.isSafeInteger(c.by) || c.by !== linkBy) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      const { value, problem } = cleanLinks(c.text);
      if (problem || !value) throw new e2ee.E2eeError('decrypt_failed', '링크 모양이 맞지 않아요.'); // hangul-ok: 화면에는 e2ee PLAIN 표의 글이 보이고 이 글은 로그용(logDetail)
      return { ...out, link: value, linkBy: c.by };
    } catch (e) {
      return { ...out, link: '', linkLocked: lockOf(e) };
    }
  }

  // 고정된 글의 미리보기(제목과 본문 앞부분)
  #openPin(p) {
    const m = this.openMessage({ id: p.messageId, roomId: p.roomId, kind: p.kind, authorId: p.authorId, keyVersion: p.keyVersion, body: p.body, meta: {}, names: p.names });
    const { body, keyVersion, ...out } = p;
    // body 는 공지 줄의 한 줄 미리보기, full 은 펼쳤을 때 보여 줄 원문(줄바꿈·코드 블록 그대로)입니다.
    // svcName: 서비스 봇 글이면 서버가 실은 봇 이름(서버 pinsOut). 받은 값만 한 줄로 다듬어요.
    // l10n: 화면이 보는 사람 언어로 다시 그리는 데 써요(l10n.mjs, body·full 은 저장된 글 그대로).
    return { ...out, ...svcNameField(p), title: m.meta.title || '', body: oneLine(m.body, 140), full: typeof m.body === 'string' ? m.body : '', ...(m.locked ? { locked: m.locked } : {}), ...(m.l10n ? { l10n: m.l10n } : {}) };
  }

  // 방 목록의 마지막 글 미리보기
  #preview(last) {
    const m = this.openMessage(last);
    // id: 그 글의 번호(내 AI 바로 쓰기를 켠 때의 기준 번호를 잡는 데 씁니다. autoAnswer.mjs)
    // 서비스 봇 글(meta.svcBot)은 봇 이름(svcName)을 실어요. 줄인 사본에는 meta 가 없어 목록이 "○○님의 봇"으로 보이지 않게(서비스 봇 v2 설계안 2.3 가).
    // l10n·meta.game: 화면이 보는 사람 언어로 다시 그리는 데 써요(l10n.mjs messageText, body 는 저장된 글 그대로).
    // bodyRev: 글 내용의 판 번호. 방 목록이 "그 글이 고쳐졌나"를 내용 없이 알아보는 데 써요(roomListEvents updateNeedsList).
    // authorId·names: 그 사람이 이름을 바꾸면 이 줄도 바로 새 이름으로(people.mjs renamePerson)
    return { id: m.id, ...(Number.isSafeInteger(m.bodyRev) ? { bodyRev: m.bodyRev } : {}), ...(Number.isSafeInteger(m.authorId) ? { authorId: m.authorId } : {}), ...(m.names ? { names: m.names } : {}), authorName: m.authorName, authorIsAi: m.authorIsAi, ...botNameField(m), kind: m.kind, body: oneLine(m.body, LAST_PREVIEW_MAX), createdAt: m.createdAt, ...(m.locked ? { locked: m.locked } : {}),
      ...previewFields(m) };
  }

  // 제목만 필요한 줄(내 차례, 열린 판정 요청): 판정 요청은 그 제목, 질문은 첫 줄
  #titled(item) {
    const { body, keyVersion, ...out } = item;
    const m = this.openMessage({ id: item.messageId ?? item.id, roomId: item.roomId, kind: item.kind, authorId: item.authorId, keyVersion, body, meta: {}, names: item.names });
    // 번역 칸이 있는 글(앱이 올린 메모)은 화면이 보는 사람 언어로 첫 줄을 다시 그리게 칸을 함께 넘겨요(MyTurnDialog).
    return { ...out, title: item.kind === 'decision_request' ? m.meta.title || '' : firstLine(m.body, 80), ...(m.l10n && item.kind !== 'decision_request' ? { l10n: m.l10n } : {}), ...(m.locked ? { locked: m.locked } : {}) };
  }

  /** 방 서버 응답에 든 잠긴 내용을 풉니다. 모양을 모르는 응답은 그대로 돌려줍니다. */
  open(method, path, out) {
    if (!out || typeof out !== 'object') return out;
    const p = String(path).split('?')[0];
    if (p === '/api/my-turn') {
      const list = (items) => (Array.isArray(items) ? items.map((it) => this.#titled(it)) : items);
      return { ...out, decisions: list(out.decisions), questions: list(out.questions), waiting: list(out.waiting) };
    }
    if (p === '/api/rooms' && method === 'GET') {
      for (const room of out.rooms || []) if (room.dm) this.directRooms.add(room.id);
      return { ...out, rooms: Array.isArray(out.rooms) ? out.rooms.map((r) => (r.last ? { ...r, last: this.#preview(r.last) } : r)) : out.rooms };
    }
    if (/^\/api\/rooms\/\d+\/decisions\/export$/.test(p)) return this.#openExport(out);
    // 채팅방 봇(GET /bot 과 쓰는 경로의 응답 { bot, items, item? }): 항목을 풀고, 같은 항목 식별자(uid)가 두 번 나오면 뒤의 것은 열 수 없는 항목으로 봐요.
    if (/^\/api\/rooms\/\d+\/bot(\/items(\/\d+)?)?$/.test(p)) {
      const roomId = Number(p.split('/')[3]);
      const seen = new Set();
      const once = (it) => {
        const x = this.openRoomBotItem(it, roomId);
        if (!x?.uid) return x;
        if (seen.has(x.uid)) {
          const { uid, ...rest } = x;
          return { ...rest, text: '', ...(x.kind === 'macro' ? { name: '', desc: '' } : {}), locked: 'failed' };
        }
        seen.add(x.uid);
        return x;
      };
      return { ...out, ...(Array.isArray(out.items) ? { items: out.items.map(once) } : {}), ...(out.item ? { item: this.openRoomBotItem(out.item, roomId) } : {}) };
    }
    // 내 스레드(새 답글이 있는 것: 알림 목록, 모두: [스레드] 목록): 스레드마다 실린 원글을 풀어요.
    if ((p === '/api/my-threads/unread' || p === '/api/my-threads') && Array.isArray(out.threads)) return { ...out, threads: out.threads.map((t) => (t?.root && typeof t.root === 'object' ? { ...t, root: this.openMessage(t.root) } : t)) };
    const o = { ...out };
    if (o.room?.dm) this.directRooms.add(o.room.id);
    const seen = [];
    for (const key of ['messages', 'replies', 'questions']) if (Array.isArray(o[key])) seen.push(...(o[key] = o[key].map((m) => this.openMessage(m))));
    for (const key of ['message', 'root']) if (o[key] && typeof o[key] === 'object') seen.push((o[key] = this.openMessage(o[key])));
    this.#tell(seen);
    if (o.room) o.room = this.openRoom(o.room);
    if (Array.isArray(o.pins)) o.pins = o.pins.map((x) => this.#openPin(x));
    if (Array.isArray(o.artifacts)) o.artifacts = o.artifacts.map((a) => this.openArtifact(a));
    if (Array.isArray(o.tasks)) o.tasks = o.tasks.map((t) => this.openTask(t));
    if (Array.isArray(o.passes)) o.passes = o.passes.map((x) => this.openPass(x));
    if (Array.isArray(o.directionAnswers)) o.directionAnswers = o.directionAnswers.map((x) => this.openDirectionAnswer(x, o.room?.id));
    // PUT /direction and POST /direction/answers answer with { room, answers } (the same shape as the direction.updated event)
    if (Array.isArray(o.answers) && /^\/api\/rooms\/\d+\/direction(\/|$)/.test(p)) o.answers = o.answers.map((x) => this.openDirectionAnswer(x, o.room?.id));
    if (Array.isArray(o.decisions)) o.decisions = o.decisions.map((d) => this.openDecision(d));
    if (o.decision && typeof o.decision === 'object') o.decision = this.openDecision(o.decision);
    if (o.request && typeof o.request === 'object') o.request = this.openMessage(o.request);
    if (Array.isArray(o.openRequests)) o.openRequests = o.openRequests.map((r) => this.#titled(r));
    // 방을 통째로 읽은 응답에는 이 방의 열쇠 상태를 붙입니다(화면이 "열쇠를 기다리는 중"을 보여 주는 데 씀).
    if (o.room?.id && Array.isArray(o.members)) this.#rememberMembers(o.room.id, o.members);
    if (o.room?.id && Array.isArray(o.members)) o.keyState = this.vault.roomState(o.room.id);
    return o;
  }

  // 푼 글(풀지 못해 locked 가 붙은 것, 지운 것 포함)을 찾기 색인에 알립니다. 알리다 난 오류가 응답을 막지 않게 합니다.
  #tell(messages) {
    if (!this.onMessages || !messages.length) return;
    try { this.onMessages(messages); } catch {}
  }

  // 이 Mac의 최신 답을 덮어쓰거나 이전 판에 현재 사본을 대신 쓰지 않고, 동일한 글의 두 판인지 확인합니다.
  #answerAtDecision(snapshot, raw, question, decision) {
    if (!snapshot || !raw || !question || question.deleted || question.locked || decision.locked ||
      raw.deleted || raw.kind !== 'chat' || raw.roomId !== decision.roomId || raw.roomId !== question.roomId ||
      snapshot.kind !== raw.kind || snapshot.roomId !== raw.roomId || snapshot.id !== raw.id ||
      snapshot.authorId !== raw.authorId || !Number.isSafeInteger(snapshot.bodyRev) || snapshot.bodyRev >= raw.bodyRev) return null;
    try {
      const current = this.#parse(raw, raw.authorId, raw.id);
      const earlier = this.#parse(snapshot, raw.authorId, raw.id);
      return current.mid === earlier.mid && typeof earlier.text === 'string' ? drawText(earlier.text, raw.names) : null;
    } catch { return null; }
  }

  // 결정 내보내기: 판정과 그 질문·AI 답을 풀어, 화면이 Markdown 으로 만들 수 있는 모양으로 돌려줍니다.
  #openExport(out) {
    return {
      ...out,
      decisions: (out.decisions || []).map((d) => {
        const question = d.question ? this.openMessage(d.question) : null;
        const answer = d.answer ? this.openMessage(d.answer) : null;
        const currentAnswer = answer ? {
          id: answer.id, roomId: answer.roomId, kind: answer.kind, authorId: answer.authorId,
          title: answer.meta.title || '', body: answer.body, sources: answer.meta.sources || '',
          questionRev: answer.meta.questionRev, authorName: answer.authorName, authorIsAi: answer.authorIsAi, ...botNameField(answer),
          createdAt: answer.createdAt, editedAt: answer.editedAt,
          ...(answer.locked ? { locked: answer.locked } : {}),
        } : null;
        const { approvedAnswer: snapshot, answerChanged: knownChange, ...fields } = d;
        const decision = this.openDecision(fields, Array.isArray(question?.meta?.consult?.options) ? question.meta.consult.options.map((o) => o.label) : null);
        const answerChanged = knownChange ?? !!(answer?.kind === 'chat' && answer.editedAt && decision.createdAt &&
          answer.editedAt >= decision.createdAt);
        return {
          ...decision,
          question: question ? { id: question.id, body: question.body, authorName: question.authorName, authorIsAi: question.authorIsAi, ...botNameField(question), createdAt: question.createdAt, editedAt: question.editedAt, bodyRev: question.bodyRev, ...(question.locked ? { locked: question.locked } : {}) } : null,
          answer: currentAnswer,
          ...(answerChanged ? { answerChanged: true, approvedAnswerText: this.#answerAtDecision(snapshot, d.answer, question, decision) } : {}),
        };
      }),
    };
  }

  /** 방 서버가 보낸 실시간 메시지에 든 잠긴 내용을 풉니다(그 밖의 메시지는 그대로). */
  openEvent(msg) {
    if (msg?.type !== 'event' || !msg.data) return msg;
    if (msg.event === 'member.changed' && msg.data.member) this.#rememberMembers(Number(msg.roomId), [msg.data.member]);
    if (msg.event === 'message.created' || msg.event === 'message.updated') {
      const data = this.openMessage(msg.data);
      this.#tell([data]);
      return { ...msg, data };
    }
    if (msg.event === 'thread.reply_deleted') this.#forgetCopied(Number(msg.roomId), msg.data.id);
    if (msg.event === 'decision.created') return { ...msg, data: this.openDecision(msg.data) };
    if (msg.event === 'pins.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((p) => this.#openPin(p)) };
    if (msg.event === 'artifacts.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((a) => this.openArtifact(a)) };
    if (msg.event === 'tasks.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((t) => this.openTask(t)) };
    if (msg.event === 'passes.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((x) => this.openPass(x)) };
    if (msg.event === 'room.changed') return { ...msg, data: this.openRoom(msg.data) };
    // direction.changed: 옛 서버가 보내는 이름(방 전체를 실음). 모든 서버가 direction.updated 를 보내게 되면 지워요.
    if ((msg.event === 'direction.updated' || msg.event === 'direction.changed') && msg.data.room) {
      const room = this.openRoom(msg.data.room);
      return { ...msg, data: { ...msg.data, room, answers: Array.isArray(msg.data.answers) ? msg.data.answers.map((x) => this.openDirectionAnswer(x, room.id)) : [] } };
    }
    return msg;
  }

  /**
   * 알림(멘션·질문·스레드·판정 요청·답·판정·기한)에 보여 줄 글을 채웁니다. 서버는 어느 방의 어느 글인지만 알려 주므로,
   * 그 글을 받아 풀어서 body 를 만듭니다. 받지 못했거나 풀지 못하면 body 없이 돌려줍니다(알림은 제목만으로 뜹니다).
   */
  async describeNotify(msg) {
    // 분담 요청·돌려보냄 알림: 그 할 일을 풀어 제목을 채웁니다(서버는 제목을 모름).
    if (msg?.type === 'notify' && ['assign', 'returned'].includes(msg.kind) && msg.roomId && msg.taskId) {
      try {
        const t = this.openTask((await this.api('GET', `/api/rooms/${msg.roomId}/tasks`)).tasks?.find((x) => x.id === msg.taskId));
        return t && !t.locked ? { ...msg, taskTitle: oneLine(t.title, 60) } : msg;
      } catch {
        return msg;
      }
    }
    if (msg?.type !== 'notify' || !msg.roomId || !msg.messageId || !['mention', 'thread', 'reply', 'question', 'decision_request', 'answer', 'decision', 'due'].includes(msg.kind)) return msg;
    try {
      const { message: m } = await this.request('GET', `/api/rooms/${msg.roomId}/messages/${msg.messageId}`);
      if (!m || m.locked || m.deleted) return msg;
      const body = messagePreview(msg.kind === 'due' ? { ...m, body: firstLine(m.body, 80) } : m);
      return { ...msg, body };
    } catch {
      return msg;
    }
  }

  // ---------- 첨부 파일

  /**
   * 파일을 새 열쇠로 잠가 올립니다. 서버에는 잠긴 내용과 크기만 남습니다.
   * 이름·종류·열쇠는 이 파일을 붙인 글을 보낼 때 그 글 안에 잠겨 들어갑니다(#sealMessage).
   * look: 동영상의 첫 장면(약속도 됨, 폰은 화면이 읽은 것을 넘김). 없으면 생성자의 videoLook 이 읽어요(Mac). 읽지 못해도 파일은 그대로 가요.
   * seal(newSeal): 기기에 남겨 둔 파일 열쇠·nonce. 앱을 껐다 켜고 다시 올려도 같은 바이트가 되어, 서버에 이미 있으면 그 번호를 돌려받습니다.
   * placeOk·attaching·later: checkPlace 를 보세요.
   */
  async uploadFile(roomId, bytes, { name, mime, uploadId = '', look = null, seal = null, placeOk = '', attaching = false, later = false }) {
    if ((bytes.byteLength ?? bytes.length) > FILE_MAX) throw refuse('file_too_large', 'core.content.fileTooLarge', { name });
    rejectBlocked(attachmentIssue(name, mime, bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes));
    const epoch = this.uploadEpoch;
    const draftKey = uploadId && `${roomId}:${uploadId}`;
    // 다시 보낼 때 쓸 초안은 기다리기 전에 잡아 둡니다(해시를 계산하는 동안 온 취소도 이 초안에 남게).
    let draft = seal ? { ...openSeal(seal), digest: seal.digest } : draftKey && this.uploadDrafts.get(draftKey);
    const fresh = !draft;
    if (fresh) {
      draft = { key: e2ee.newKey(), nonce: e2ee.randomBytes(12), digest: '' };
      if (draftKey) this.uploadDrafts.set(draftKey, draft);
    }
    // 찍은 자리는 어디서 온 사진·동영상이든 빼요
    const { bytes: plain } = await this.checkPlace(bytes, { name, placeOk, attaching, later }).catch((e) => { if (draftKey) this.forgetUpload(roomId, uploadId); throw e; });
    const scene = isVideo({ name, mime }) ? Promise.resolve(look || this.videoLook?.({ name, bytes: plain })).catch(() => null) : null; // 올리는 동안 함께 읽음
    // 큰 파일의 해시·잠그기는 비동기 경로로 합니다(같은 결과. 기기의 웹 crypto 로 계산해 그동안 다른 일이 멈추지 않게).
    const digest = (uploadId || seal) && await e2ee.sha256HexAsync(plain);
    if (fresh) draft.digest = digest;
    else if (seal && draft.digest !== digest) throw Object.assign(new Error('file_changed'), { code: 'file_changed', digest }); // 남겨 둔 열쇠는 그 내용에만 써요: 부른 쪽이 이 지문의 새 열쇠를 남기고 다시 올려요
    else if (draft.digest !== digest && !draft.cancelled) { // 고른 뒤에 파일이 바뀜: 바뀐 내용을 새 열쇠로 처음부터(다른 내용에 같은 열쇠·nonce 를 쓰지 않음)
      this.forgetUpload(roomId, uploadId);
      draft = { key: e2ee.newKey(), nonce: e2ee.randomBytes(12), digest };
      this.uploadDrafts.set(draftKey, draft);
    }
    // 기다리는 동안 취소됐으면(열쇠가 0 으로 지워짐) 잠그지도 올리지도 않습니다.
    const cancelled = () => epoch !== this.uploadEpoch || draft.cancelled;
    if (cancelled()) throw refuse('cancelled', 'core.content.cancelled');
    const encrypted = await e2ee.encryptBytesAsync(draft.key, plain, { roomId, kind: KIND.file, keyVersion: FILE_KEY_VERSION }, { nonce: draft.nonce });
    if (cancelled()) throw refuse('cancelled', 'core.content.cancelled');
    const headers = uploadId || seal ? { 'X-Upload-Id': await e2ee.sha256HexAsync(encrypted) } : undefined;
    const { file } = await this.upload(`/api/rooms/${roomId}/files`, encrypted, headers);
    if (cancelled()) throw refuse('cancelled', 'core.content.cancelled');
    const info = { roomId, key: draft.key, name: String(name || '파일').slice(0, 200), mime: String(mime || 'application/octet-stream').slice(0, 100), size: plain.length, ...imageDims(plain) }; // hangul-ok: 잠가 올리는 저장 값의 기본 이름(wire)
    this.files.set(String(file.id), info);
    if (draftKey) this.uploadDrafts.delete(draftKey);
    if (scene) {
      const seen = await scene;
      if (epoch === this.uploadEpoch) this.#keepLook({ id: String(file.id), ...info }, seen);
    }
    return shownFile(String(file.id), info);
  }

  /**
   * 찍은 위치를 뺀 내용(받은 바이트는 고치지 않음). 다 빼지 못하는 사진·동영상이면 그대로 둘지 한 번 물어요: 붙이는 때(attaching, 기기에 남기기 전)나 바로 보내는 때.
   * placeOk: 그대로 두겠다고 한 내용의 지문. 남긴 파일의 기록에 함께 적어 두면 보낼 때나 앱을 껐다 켠 뒤에 다시 묻지 않고, 내용이 달라졌으면 다시 물어요.
   * later: 여러 개를 다룰 때. 묻지 않고 그 지문(ask)이 든 오류를 던져요: 부른 쪽이 모아서 askPlaces 로 한 번에 묻고 다시 불러요(placeAsk.mjs askTogether).
   * 그대로 두지 않겠다고 하면 cancelled(place: true)
   */
  async checkPlace(bytes, { name, placeOk = '', attaching = false, later = false }) {
    const epoch = this.uploadEpoch;
    const still = () => { if (epoch !== this.uploadEpoch) throw refuse('cancelled', 'core.content.cancelled'); }; // 그사이 로그인이 끝남
    const { bytes: plain, left } = await this.cleanPlace(bytes);
    still();
    if (!left || !this.askPlace) return { bytes: plain, placeOk: '' };
    const id = await e2ee.sha256HexAsync(plain);
    still();
    if (placeOk === id) this.placeKept.add(id);
    if (!this.placeKept.has(id)) {
      this.placeAsks.set(id, name);
      if (later || !(await this.askPlaces([id], { attaching })).length) throw Object.assign(refuse('cancelled', 'core.content.cancelled'), { place: true, ...(later ? { ask: id } : {}) });
    }
    return { bytes: plain, placeOk: id };
  }

  /** 물어야 하는 파일들(checkPlace 가 준 지문)을 창 하나로 물어요. 먼저 뜬 창에서 답한 것은 다시 묻지 않아요. → 그대로 두겠다고 한 지문들 */
  async askPlaces(ids, { attaching = false } = {}) {
    const epoch = this.uploadEpoch;
    const before = this.placeTurn;
    let done;
    this.placeTurn = new Promise((ok) => { done = ok; });
    try {
      await before;
      const asks = [...new Set(ids)].filter((id) => !this.placeKept.has(id) && this.placeAsks.has(id));
      const yes = asks.length > 0 && epoch === this.uploadEpoch && await this.askPlace({ names: asks.map((id) => this.placeAsks.get(id)), attaching });
      if (epoch !== this.uploadEpoch) throw refuse('cancelled', 'core.content.cancelled'); // 그사이 로그인이 끝남
      for (const id of asks) { this.placeAsks.delete(id); if (yes) this.placeKept.add(id); }
      return ids.filter((id) => this.placeKept.has(id));
    } finally { done(); }
  }

  /** 앱을 끄기 전에 올려 둔 파일을 다시 글에 붙일 수 있게 합니다(번호와 열쇠는 기기에 남겨 둔 것). 서버에 아직 있는지는 글을 보낼 때 서버가 봅니다. */
  async adoptFile(roomId, id, { seal, name, mime, size, w, h, look = null }) {
    const epoch = this.uploadEpoch;
    const info = { roomId, key: openSeal(seal).key, name, mime, size, ...(w > 0 && h > 0 ? { w, h } : {}) };
    if (!this.files.has(String(id))) this.files.set(String(id), info);
    const scene = look && await Promise.resolve(look).catch(() => null);
    if (scene && epoch === this.uploadEpoch) this.#keepLook({ id: String(id), ...info }, scene);
  }

  forgetUpload(roomId, uploadId) {
    const id = `${roomId}:${uploadId}`;
    const draft = this.uploadDrafts.get(id);
    if (draft) { draft.cancelled = true; draft.key.fill(0); this.uploadDrafts.delete(id); }
  }

  /** 첨부를 받아 풉니다. 열쇠를 아직 모르는 파일이면 그 파일이 붙은 글을 받아 풀어서 열쇠를 찾습니다. */
  async downloadFile(roomId, fileId) {
    const id = String(fileId);
    const available = () => {
      if (this.deletedFiles.has(id)) throw shown('gone', 'core.content.fileDeleted');
      if (!this.directRooms.has(roomId) && this.blockedAuthors.has(this.files.get(id)?.authorId)) {
        throw shown('gone', 'core.content.fileBlocked');
      }
    };
    available();
    // 이 Mac 에 받아 둔 잠긴 내용이 있으면 그것을 쓰고, 없으면 서버에서 받아 이 Mac 에도 둡니다.
    let bytes = this.store?.readFile(id) || null;
    let messageId = null;
    if (!bytes) {
      try {
        ({ bytes, messageId } = await this.download(`/api/rooms/${roomId}/files/${id}`));
      } catch (e) {
        if (e?.code === 'no_file' || e?.status === 404) throw shown('gone', 'core.content.fileMissing');
        throw e;
      }
      available();
      this.store?.writeFile(id, bytes);
    }
    let f = this.files.get(id);
    if (!messageId) messageId = this.fileOwners.get(`${roomId}:${id}`) ?? null;
    if ((!f || f.roomId !== roomId) && messageId) {
      await this.request('GET', `/api/rooms/${roomId}/messages/${Number(messageId)}`).catch(() => {});
      f = this.files.get(id) ?? this.copiedFiles.get(`${roomId}:${id}`);
    }
    if (!f || f.roomId !== roomId) throw shown('key_waiting', 'core.content.noFileKey');
    available();
    const opened = await e2ee.decryptBytesAsync(f.key, bytes, { roomId, kind: KIND.file, keyVersion: FILE_KEY_VERSION });
    available();
    return { bytes: opened, name: f.name, mime: f.mime };
  }
}

// 글 식별자: 앱이 글마다 새로 만드는 무작위 값(16바이트).
function newMid() {
  return e2ee.toBase64url(e2ee.randomBytes(16));
}
