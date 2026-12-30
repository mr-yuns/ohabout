// 작업 흐름의 실행부: 조정부(orchestrator.mjs)에 붙어, 내 차례가 오면 할 일을 제안하고 승인된 할 일을 하나씩 진행합니다.
// 판단과 글 만들기는 flow.mjs(순수 함수), 단계의 규칙(응답할 사람·넘기기 조건)은 stageRoles.mjs 에 있고, 여기는 방 서버·내 AI·이 Mac 의 기록을 잇습니다.
// 설계는 docs/flow-design.md 5절·9절.
// - 작업 흐름을 켠 방(room.flow)에서만 스스로 움직입니다. 꺼진 방에서는 단추를 눌렀을 때만 돕니다.
// - 제안(plan): 질문 조사와 같은 좁은 세션. "할 일이 있음"이면 이 Mac 의 기록에 "제안 확인 대기"로 남고 담당자가 승인해야 할 일이 됩니다.
//   "없음"이면 방에 "이 단계에서 할 일 없음"을 표시합니다.
// - 작업(work, 3a-2): 할 일이 와도 바로 시작하지 않아요. 흐름 카드·작업 공간 패널에 "할 일이 왔어요" [시작]·[지시 더하기]를 띄우고(state.incoming),
//   담당자가 [시작]하면 그 담당자의 작업 공간 세션·작업 폴더에서 고른 승인 방식으로 돌아요(작업 공간이 없으면 [시작]이 열어요).
//   자동 진행(flowAuto)을 켜도 제안과 다음 단계 알림까지만이에요. 다른 사람의 글은 flow_input 펜스로 넣고, 모든 권한 건너뛰기 + 남의 글이면 실행 전 확인 카드(flowGate.mjs).
//   끝나면 결과를 담당자가 승인한 뒤에만 방에 올리고, 막히면 질문을 올리고 답을 기다립니다.
// - 결정(할 일 확정·결과 확정·단계 넘기기)은 사람이 합니다. 이 파일은 묻고, 승인된 것만 방 서버에 올립니다.
// 이 Mac 에만 두는 값(방마다): flowAuto(자동 진행), flow.planned(단계 방문 → 조사한 지침의 지문), flow.tries(단계 방문 → 조사가 실패한 수),
//   flow.failed(조사를 끝내 못 한 단계 방문), flow.asked(단계 방문 → 넘길지 물은 구성), flow.fails(할 일 → 연달아 실패한 수),
//   flow.held(할 일 → 자동으로 다시 하지 않는 까닭), flow.mine(내 AI가 맡아 진행 중인 할 일),
//   flow.line(앞 일이 끝나면 시작할 [시작]의 줄), flow.doing(지금 도는 할 일, 끊겼는지 보는 데 씀), flow.lineHeld(앱을 다시 켠 뒤 시작하지 않은 것과 까닭),
//   flow.carried(할 일 → 받았지만 아직 에이전트에게 보내지 않은 [지시 더하기]),
//   flow.wait(할 일 → 올린 질문 번호·질문받은 사람·어디까지 답을 봤는지), flow.live(이어 볼 것이 남았는지)
// "단계 방문"은 단계 번호와 방의 stageSeq 를 묶은 열쇠입니다(같은 단계에 다시 들어오면 새로 시작).
import {
  advanceCheck, advanceQuestion, answerBasis, briefPrompt, checkDirectionDiff, checkDirectionQuotes, briefWaits, dependencyKey, uniqueHeld, flowHash, guideHash, currentStage, openSimilarQuestion, doneBody, doneNote, extraFolderPaths, flowOf, givenTask, noEvidence, parseBrief, parseBriefAnswer, planGrounds, groundedPlanItems, needsWorkEnvironment, undecidedPolicy, similarQuestion, verifyStage, joinQuestion, nextTask, parsePlan, parseWork, planCheck, planOwner, planPrompt, planText, splitMates,
  questionTargets, quoteGrounds, relativePaths, repliedQuestion, resolveQuestions, reviewPrompt, reviewSources, sensitiveReason, visitKey, workPrompt, workReadsOthers, SELF_ANSWER_MAX, SELF_ANSWERS_MAX, myStyleBlock,
  FAILS_MAX, HANDOFF_MAX, PLAN_ITEMS_MAX, PLAN_QUESTIONS_MAX, PLAN_TRIES_MAX, PLAN_WHY, TASK_NOTE_MAX, TASK_TITLE_MAX, WAIT_QUESTIONS_MAX, WORK_QUESTIONS_MAX,
  NOTES_MAX,
} from './flow.mjs';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as appLog from './appLog.mjs';
import { scopedAiOptions, storedAiOptions, normalizeAiOptions } from './aiOptions.mjs';
import { PLAN_READY_MAX, briefSources, briefSummary, checkEvidence, consultDraft, directionDiff, directionDraft, planCards, reviewAnswer, sourceStatus, takeJson, withCards } from './flowBrief.mjs';
import { alreadyIn, chatSources, checkReviewQuotes, diffSections, mergeChanges, newLinks, pickKeys, reviewFingerprint } from './review.mjs';
import { cleanConsult, consultOptionLine, consultTarget } from './consult.mjs';
import { relayOriginal, splitDelivery } from './relay.mjs';
import { collectAttachments, saveAttachments } from './attachments.mjs';
import { textAttachments } from './textAttachment.mjs';
import { readPlanDocument } from './linkPreview.mjs';
import { explainSensitive } from './secrets.mjs';
import { QUOTE_KINDS, QUOTE_MAX, quoteOf } from '../core/quotes.mjs';
import { DIRECTION_ROWS_MAX, ROW_TEXT_MAX, agreedShape, cleanRows, directionStatus, latestAnswers, mineOf, withSince } from './direction.mjs';
import { markHabit, pickPersonal, styleRowsOf } from './myStyleFlow.mjs';
import { styleSafe } from '../core/myStyle.mjs';
import { stoppedBy } from './aiError.mjs';
import { withoutActivity } from '../core/activityRequest.mjs';
import { myNameIn } from '../core/botName.mjs';
import { sentTaskNote, sentTaskTitle } from '../core/content.mjs';
import { fence, oneLineName } from './prompts.mjs';
import { connectorDocuments, followedDocuments, referencePrompt } from './referenceDocuments.mjs';
import { FLOW_START_TEXT, flowStartText, queuedStarts, reviewReasonOf } from '../core/flowStart.mjs';
import { keyedFriendly } from './keyedError.mjs';
import { workGrants } from './sendConsent.mjs';
import { gateDecision, hasFlowInput } from './flowGate.mjs';
import { wsText } from '../core/workspaceText.mjs';
import { handoffText } from '../core/botHandoff.mjs';
import { linkList } from './roomLink.mjs';
import { strongerKind } from './workspaceJournal.mjs';
import { readQuestionActivity } from './questionActivity.mjs';
import { uncertainPost } from './postReceipt.mjs';
import { ADVANCE_FIRST_MS, ADVANCE_GRACE_MS, ADVANCE_OPEN_MS, ADVANCE_TURN_MS, ADVANCE_WAIT_MS, PLAN_BUSY_MS, PLAN_TURN_MS, canActOnStage, claimOf, flowBasis, planTurn, roleKey, stageLabel as stageNameOf, stageOwnerId, stageResponders, taskCreator } from './stageRoles.mjs';
import { has, t, t as tr } from '../core/i18n/index.mjs'; // tr: 할 일을 t 로 부르는 자리에서 씀
import { l10nLang, sharedText } from '../core/l10n.mjs';
import { jobLabel } from '../core/jobLabel.mjs';

const GONE = new Set(['no_task', 'not_task_owner', 'no_room', 'not_member', 'private_room']);
// [지시 더하기]를 다시 담을 수 없게 된 까닭: 단계가 바뀜 · 끝남 · 남에게 넘어감 · 없어짐
const LINE_GONE = new Set(['no_task', 'not_task_owner', 'not_approved', 'bad_status', 'stage_changed', 'session_changed']); // 다시 [시작]할 수 없는 할 일
const NOTE_LOST = new Set(['stage_changed', 'bad_status', 'not_task_owner', 'no_task']);
const ADVANCE_QUIET = new Set(['stage_changed', 'open_tasks', 'last_stage']);
const SWEEP_ROOMS_MAX = 20; // 가끔 다시 확인할 때 한 번에 보는 방 수
export const REMIND_MS = 15 * 60e3; // 확인 대기 중인 제안·결과를 한 번 더 알리는 때
const PASS_QUIET = new Set(['stage_changed', 'has_tasks']);
const LIMIT_RETRY_MS = 30 * 60e3; // AI 사용 한도에 걸렸는데 풀리는 때를 모르면 이만큼 뒤에 다시 해 봄
// 멈춘 할 일의 까닭(flow.held): '@이름'으로 두고 화면이 보는 사람 언어로 그려요(src/lib/flow.js heldText). 옛 값은 한국어 글이라 함께 알아봐요.
const WAITING_AFTER_AI_FAILURE = '@askFailed';
const isAskFailed = (why) => why === WAITING_AFTER_AI_FAILURE || why === '질문받은 사람의 봇이 조사하지 못했어요.'; // hangul-ok: legacy flow.held value stored before codes
const isStopped = (why) => why === '@stopped' || why === '멈췄어요.'; // hangul-ok: legacy flow.held value stored before codes
// 알림 한 줄의 까닭(이 Mac 의 언어)
const heldLine = (why) => (typeof why === 'string' && why.startsWith('@') ? t(`notes.local.flow.held.${why.slice(1)}`) : why);
const retryNotice = (title, why) => t('notes.local.flow.retry', { title: short(title), why: heldLine(why) });

function deferredPlan(logs, roomId, id) {
  return id ? logs.readLog(roomId).find(entry => entry.id === id && entry.type === 'plan' && entry.held?.length && ['deferred','declined','approved'].includes(entry.status)) || null : null;
}

// 다시 해도 같은 까닭으로 실패하는 조사(안전 실행을 못 하는 플랫폼, 에이전트가 스스로 끝낸 차례, 실행 파일이 없음). [다시] 대신 까닭과 다음 할 일을 보여요.
const LASTING_BRIEF = new Set(['isolation', 'agent_cancelled', 'missing']);

function friendly(message, code) {
  const e = new Error(message);
  e.friendly = true;
  if (code) e.code = code;
  return e;
}
// 까닭(reason)은 실패한 때의 글 그대로 두고, 다음 할 일 안내는 지금 언어로 지어요(state 가 언어가 바뀐 뒤에도 다시 지음).
const blockedText = (reason) => t('notes.local.flowRun.baseDocBlocked', { reason: String(reason || '').trim() || t('notes.local.flowRun.baseDocBlockedWhy') });
const blocked = (code, reason) => Object.assign(friendly(blockedText(reason), code), { reason: String(reason || '') });
const short = (title) => oneLineName(title, 60);
// 채널로 가는 결과의 이름과 접힌 원문(에이전트 → 봇 → 채널): 봇이 다시 쓴 글이면 원문을 접어 붙이고, 다시 쓰지 않은 글이면 내 이름(asAi:false).
// 옛 기록(relayBy 없음)은 예전 그대로(봇 글).
const relayFields = (d) => (d?.relayBy === 'me' ? { asAi: false } : d?.relayBy === 'bot' && d.original ? { relay: { original: String(d.original) } } : {});

function uniqueQuestions(questions) {
  const seen = new Set();
  return questions.filter(q => {
    const key = JSON.stringify([q.to, q.to == null ? q.toName : '', dependencyKey(q.text)]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const lastOf = (obj, n = 30) => Object.fromEntries(Object.entries(obj || {}).slice(-n));
const without = (obj, key) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => k !== String(key)));
// 서버가 revision을 지원하면, GET으로 읽은 그 버전에서만 자동 흐름의 변경을 적용합니다.
// 구버전 서버 응답에는 revision이 없으므로 기존 PATCH 계약을 그대로 사용합니다.
const taskPatch = (task, patch) => Number.isSafeInteger(task?.revision) && task.revision >= 0
  ? { ...patch, expectedRevision: task.revision }
  : patch;

// 남겨 둔 [지시 더하기] 목록: [{ text, at }](at: 남긴 때, 이 Mac 시각). 시각이 없는 3차 전 개발판 값(글만)은 견줄 수 없어 그대로 담아요(at 없음).
// Channel direction (piece 1). The server caps a sealed direction at 64000 (server.js SEALED_DIRECTION_MAX), below the app-wide SEALED_MAX,
// so the runner checks the sealed size before PUT. The estimate follows e2ee.encryptText: "v1." + base64(nonce 12) + "." + base64(text + tag 16).
const DIRECTION_SEALED_MAX = 64000;
const sealedSize = (value) => 20 + 4 * Math.ceil((Buffer.byteLength(JSON.stringify(value), 'utf8') + 16) / 3);
const DIRECTION_ANSWERS = ['agree', 'change', 'object'];
const directionError = (code) => friendly(t(`errors.${code}`), code); // code: 'direction_stale' | 'bad_direction' (the screen maps them to its own toast)
const MY_DECISIONS_MAX = 6; // my own "@나" consult answers a brief or plan reads (newest)
const soloOf = (members) => (members || []).filter((m) => m && !m.disabled).length === 1; // same test as briefPrompt's solo
// The brief entry's own draft, while it is not posted or discarded yet.
// The brief's own draft is offered only while the room has no direction (rev: the room's directionRev as last seen). Once someone posted one,
// the posted version is shown instead; an old draft goes back up only through an explicit revision on that version.
const briefDraft = (entry, rev = 0) => (!rev && entry?.direction?.rows?.length && !entry.directionPosted && !entry.directionDropped ? entry.direction : null);
const rowSig = (r) => JSON.stringify({ ...r, since: 0 }); // same comparison as withSince

const carriedOf = (all, taskId) => ((all || {})[taskId] || []).map((x) => (typeof x === 'string' ? { text: x } : x)).filter((x) => x && typeof x.text === 'string');
const joinNotes = (notes) => notes.map((x) => x.text).filter(Boolean).join('\n\n');

// Re-review and consult requests (pieces 2·3). Review results stay in this Mac's private log; the store keeps pointers only.
const REVIEWS_MAX = 20; // remembered review fingerprints → log entry (same input → the same card, no AI run)
const REVIEW_DOCS_CHARS = 60000; // new links and files read for one review, together (the brief's context budget keeps room for the rest)
const CONSULT_PICK_KINDS = [...QUOTE_KINDS, 'decision']; // a consult answer reviews the question and its decision message
const CONSULT_CHOICES = ['A', 'B', 'C', 'other'];
const CONSULTS_SHOWN = 10;
const CATCH_UP_PAGES = 5; // pages of 120 messages read after a sent consult to find its answer on reconnect
const nameKey = (v) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
// Every json block at the end of an answer, last first (a consult may sit in its own block after the summary block).
function jsonBlocks(text, max = 3) {
  const out = [];
  let rest = String(text || '');
  for (let i = 0; i < max; i++) {
    const { json, rest: next } = takeJson(rest);
    if (next === rest) break;
    if (json) out.push(json);
    rest = next;
  }
  return out;
}
// A consult answer reads as its chosen option for the AI (the decision body alone is only the note). Same words as prompts.mjs decidedLabel.
function decisionSource(m) {
  if (m?.kind !== 'decision' || m.meta?.outcome !== 'chosen' || m.deleted || m.locked) return m;
  const { choice, optionText = '', note = '' } = m.meta;
  const head = choice === 'other' ? `다른 방법 — ${oneLineName(note, 200)}` : `${oneLineName(choice, 4)}안 선택${optionText ? ` — ${oneLineName(optionText, 200)}` : ''}`; // hangul-ok: AI 프롬프트 데이터(판정 줄, prompts.mjs decidedLabel 과 같은 말)
  return { ...m, body: [head, choice !== 'other' ? String(note || '').trim() : ''].filter(Boolean).join('\n') };
}
// The consult question's body: plain lines for old apps and for the AIs that read the channel (the options themselves are sealed in consult).
const consultBody = (c) => [c.issue, c.why, ...c.options.map(consultOptionLine)].filter(Boolean).join('\n');

// The one-row revise prompt (a tool-less once/safe run). Members' text goes in data fences.
// personal: my saved item for this stage only (my own redo, piece 4); it adds the one my_style block and the row's style field.
function reviseRowPrompt({ row, stage, instruction, members, guide = '', brief = '', personal = [] }) {
  const who = Number.isSafeInteger(row.decider?.userId) ? members.find((m) => m.userId === row.decider.userId)?.name || '' : row.decider?.role || '';
  const mine = myStyleBlock(personal);
  return [
    'Rewrite one row of this channel\'s direction: for one stage, what to make, who decides it and what "done" looks like. Use only what the channel guide and the base document below say.',
    `Stage (data):\n${fence(oneLineName(stage.label || stage.id, 40))}`,
    `Current row (data):\n${fence(JSON.stringify({ produce: row.produce || '', kind: row.kind || '', decider: who, done: row.done || '', doneKind: row.doneKind || '' }))}`,
    `What the person asked for (data):\n${fence(instruction)}`,
    String(guide || '').trim() ? `Channel guide (data):\n${fence(String(guide).slice(0, 8000))}` : '',
    String(brief || '').trim() ? `Base document (data):\n${fence(String(brief).slice(0, 8000))}` : '',
    'Answer with one ```json block only:',
    `{"row":{"produce":"","kind":"","decider":"","done":"","doneKind":"",${mine ? '"style":"",' : ''}"quotes":[{"src":"guide","text":""}],"certainty":"sure"}}`,
    `Write each field in the same language as the current row, within ${ROW_TEXT_MAX} characters. decider is a stage role name or one member name ("" if unknown). quotes copy the guide or base document word for word (up to 2); when there is no such text, use [] and "guess". Do not make up quotes.`,
    'kind is the general kind of what to make and doneKind the general kind of "done": 2 to 4 plain nouns each, with no channel-specific names, person names, numbers or dates, and the same words as the current row when they still fit.',
    mine,
  ].filter(Boolean).join('\n\n');
}

export class FlowRunner {
  /**
   * @param {object} orch 조정부(conn·store·logs·runAi·enqueue·flowLimiter·slots·emit 을 씁니다)
   * @param {{ askConfirm?: Function|null, delay?: number, waitMs?: number }} opts
   *   askConfirm({ roomId, message, signal }): 화면의 확인 창을 띄워 { ok, dismissed } 를 돌려줍니다. 지금 띄울 수 없으면 null. signal 로 거둘 수 있습니다.
   *   delay: 이벤트가 잇달아 올 때 한 번으로 모으는 시간(ms). waitMs: 응답 없는 사람을 기다리는 시간.
   *   openMs: 접속해 있는 응답할 사람이 아무도 응답하지 않을 때 넘길 권한을 구성원 모두에게 여는 시간.
   */
  constructor(orch, { askConfirm = null, delay = 600, waitMs = ADVANCE_WAIT_MS, openMs = ADVANCE_OPEN_MS, turnMs = ADVANCE_TURN_MS, graceMs = ADVANCE_GRACE_MS, remindMs = REMIND_MS, limitRetryMs = LIMIT_RETRY_MS, planTurnMs = PLAN_TURN_MS, planBusyMs = PLAN_BUSY_MS, firstMs = ADVANCE_FIRST_MS } = {}) {
    this.o = orch;
    this.askConfirm = askConfirm;
    this.delay = delay;
    this.waitMs = waitMs;
    this.openMs = openMs;
    this.remindMs = remindMs; // 확인 대기가 이만큼 남아 있으면 한 번 더 알립니다
    this.limitRetryMs = limitRetryMs;
    this.planTurnMs = planTurnMs; // 제안 차례: 앞사람이 아무것도 하지 않을 때 기다리는 시간
    this.planBusyMs = planBusyMs; // 제안 차례: 앞사람의 AI가 판단 중이거나 제안 확인 대기일 때 기다리는 시간
    this.turns = new Map(); // roomId → 제안 차례가 넘어오는 때에 다시 확인하려고 걸어 둔 타이머
    this.pauses = new Map(); // roomId → 한도가 풀리는 때에 다시 확인하려고 걸어 둔 타이머
    this.swept = new Map(); // roomId → 지난번 다시 확인(sweep) 때 본 "내 차례" 줄의 모양(달라진 방만 다시 읽음)
    this.titles = new Map(); // roomId → 방 이름(알림에 씀)
    this.given = new Map(); // 방 → 남이 나에게 맡긴 승인 전 할 일(확인 카드)
    this.turnMs = turnMs; // 넘길지 물음을 받은 사람이 답하지 않으면 다음 사람에게 넘어가는 시간
    this.graceMs = graceMs; // 손으로 "할 일 없음"을 표시한 직후 넘기기 물음을 미루는 시간
    this.firstMs = firstMs; // first-stage wait right after the channel is made (ADVANCE_FIRST_MS; short in the flow simulator, simHooks.mjs FLOW_FAST)
    this.joining = new Set(); // 내 AI가 참여할지 묻는 창이 떠 있거나, 이번 실행에서 답하지 않고 닫은 것("방:단계 방문". 다른 단계에서 다시 응답할 사람이 되면 다시 물음)
    this.joinOpen = new Set(); // 내 AI가 참여할지 묻는 창이 지금 떠 있는 방(그동안 넘기기 물음은 미룸)
    this.unshown = new Set(); // 확인 창을 띄울 수 없어 묻지 못한 방(창이 준비되면 다시 확인)
    this.missed = new Set(); // 확인하다 실패한 방(방 서버 요청 실패 등)
    this.timers = new Map(); // roomId → 예약된 확인
    this.later = new Map(); // roomId → 기다리는 시간이 끝날 때 다시 확인하려고 걸어 둔 타이머
    this.checking = new Map(); // roomId → 도는 확인
    this.dirty = new Set(); // 확인하는 사이에 또 바뀐 방
    this.active = new Map(); // roomId → 지금 도는 흐름 작업 { kind: 'plan'|'work', taskId, stageId, title }
    this.quitPlans = new Set(); // 앱을 끄는 중이라 세우지 않은 제안 조사의 방
    this.sent = new Map(); // roomId → 서버에 마지막으로 알린 흐름 상태
    this.shown = new Map(); // roomId → 화면에 마지막으로 알린 상태
    this.asking = new Set(); // 이번 실행에서 넘길지 물은 것("방:단계 방문:구성"). 거둔 물음도 남겨, 같은 구성으로는 다시 띄우지 않습니다.
    this.open = new Map(); // roomId → 지금 떠 있는 넘기기 확인 창 { key, abort, withdrawn }
    this.waiting = new Map(); // roomId → 내 할 일이 기다리는 질문 번호들
    this.resolving = new Set(); // 지금 처리하는 제안·결과(겹쳐 눌러도 한 번만)
    this.inflight = new Set(); // 끝나기를 기다릴 수 있는 일들(시험과 종료 정리에 씀)
    this.seen = new Map(); // roomId → 구성원별 AI 상태(userId → aiStatus). 켜짐·꺼짐이 바뀔 때 넘기기 조건을 다시 봅니다.
    this.seenAuto = new Map(); // roomId → 구성원별 "내 AI 참여" 값(userId → 'on'|'off'|'unset'|'')
    this.offRooms = new Set(); // 진행 단계를 끈 방(자유 논의로 바꿈): 켤 때까지 남은 제안을 보이지 않고 아무 일도 하지 않음
    this.plain = new Set(); // 흐름이 없는 것으로 본 방(기능 개발 방이 아니거나 내가 구성원이 아님). 방 정보가 바뀌면 다시 봅니다.
    this.arrived = new Map(); // roomId → [{ taskId, title, stageId, why }]: 담당자가 [시작]하기를 기다리는 할 일(3a-2, 바로 시작하지 않음)
    this.cards = new Map(); // roomId → { taskId, title, abort }: 지금 떠 있는 남의 글 확인 카드(실행 자리 밖에서 기다림)
    this.together = new Map(); // roomId → 모아서 한 번에 적을 방 상태(atOnce)
    this.quiet = new Map(); // roomId → 방금 실패해 돌아온 할 일(다시 알리지 않음, 화면 줄로만)
    this.lastRow = new Map(); // roomId → { taskId, id }: 마지막 흐름 작업 차례의 내 줄(보내기 전에 멈춰 카드로 다시 걸 때 이어 씀)
    this.startable = new Map(); // roomId → Set(지금 다시 [시작]할 수 있는 내 할 일 번호(글자)): 방을 마지막으로 읽은 때의 것
    this.lineCard = new Map(); // roomId → 줄에서 차례가 온 [시작]이 확인 카드를 띄웠다고 알리는 함수(runQueued)
    this.taskNames = new Map(); // roomId → Map(내 할 일 번호 → { title, stageId }): 방을 마지막으로 읽은 때의 것(기다리거나 되풀이 때문에 시작하지 않은 [시작] 줄의 이름)
    // roomId → [{ taskId, title, opts, mark, saved, back }]: 앞 일이 끝나면 건 차례대로 하나씩 시작할 [시작](사람이 누른 것만).
    // 방 상태(local.line)에도 적어 앱을 다시 켜면 이어 기다려요(loadLine). saved: 걸 때의 할 일 판·상태·플랫폼·승인 방식, back: 다시 켠 뒤 이어받은 것(시작하기 전에 saved 와 견줌)
    // 차례가 와도 시작이 정해질 때까지 줄에 남아요(startNow). mark: 같은 할 일을 다시 걸어도 이어지고, 거둔 뒤 새로 걸면 달라지는 표
    this.queued = new Map();
    this.loaded = new Set(); // 저장한 줄을 이어받은 방
    this.lineOff = false; // 로그아웃·앱 끄기로 멈춘 뒤: 저장한 줄을 읽지도 고치지도 않음(다시 로그인하면 풀림, signedIn)
    this.revs = new Map(); // roomId → Map(할 일 번호 → { rev, status }): 방을 마지막으로 읽은 때의 것
    // [지시 더하기]의 지시는 받은 때부터 에이전트에게 정말 보낼 때까지 방 상태(local.carried: { 할 일 번호: [{ text, at }] }) 한 곳에만 있어요. at 은 그 할 일 안에서 하나뿐이라 지시의 이름으로 써요.
    this.starting = new Map(); // roomId → { taskId, gen, item·mark(줄에 선 것이면), off(거뒀음: recall) }: [시작]을 처리하는 중(같은 방의 두 번째 [시작]은 기다리거나 같은 일로 봄)
    this.gen = new Map(); // roomId → 세대: 방에서 나가거나 방이 지워지면(dropRoom) 올려요. 그 전에 시작한 [시작]은 카드를 띄우거나 줄에 서기 전에 멈춰요.
    this.told = new Map(); // roomId → Set('taskId:why:arrival'): 이미 알린 도착(같은 뜻의 도착은 다시 알리지 않고, 뜻이 바뀐 새 도착은 알림)
    this.dirs = new Map(); // roomId → { room: { direction, directionRev, directionLocked, stages, aiGuide, link, guideLocked }, members, answers }: the last seen channel direction
    this.drafts = new Map(); // roomId → { id, rows, ai, person, baseRev }: a revision made by [이 줄 고치기], kept in memory until posted or discarded
    this.agreedRevs = new Map(); // roomId → Set(rev): revs the directionAgreed signal was already given for (memory only)
    this.applied = new Map(); // roomId → [stageId]: 내 방향 초안에서 앱이 "내 방식"(habit)으로 표시한 단계(이 Mac 메모리에만, 시뮬레이터 관측값)
    // 내 방식(piece 4): 합의가 끝나면 내가 직접 동의한 줄만 이 Mac 에서 셉니다. 신호는 메모리 안의 것이고 서버로 아무것도 보내지 않아요.
    if (typeof orch?.on === 'function') {
      orch.on('directionAgreed', (roomId, info) => { this.track(this.learnStyle(roomId, info)); });
      // 협의 답(consultAnswered)은 받기만 해요. 계획(piece 4 plan)이 이 신호로 무엇을 셀지 정하지 않아(나중 일) 이 판에서는 아무것도 세지 않아요.
      orch.on('consultAnswered', () => {});
    }
  }

  // ---------- 이 Mac 에 두는 값

  local(roomId) {
    return this.together.get(roomId) || this.o.store.room(roomId).flow || {};
  }
  setLocal(roomId, patch) {
    const flow = { ...this.local(roomId), ...patch };
    if (this.together.has(roomId)) this.together.set(roomId, flow); else this.o.store.setRoom(roomId, { flow });
  }
  /** 함께 바뀌는 칸을 한 번에 저장해요: run(기다리지 않는 함수) 안의 setLocal 을 모아 끝에 한 번 적어요(그 사이에 앱이 죽어도 반만 남지 않게) */
  atOnce(roomId, run) {
    if (this.together.has(roomId)) return run();
    const was = this.local(roomId);
    this.together.set(roomId, was);
    try { return run(); } finally {
      const flow = this.together.get(roomId);
      this.together.delete(roomId);
      if (flow !== was) this.o.store.setRoom(roomId, { flow });
    }
  }
  localWorkspace(roomId) {
    const ws = this.o.workspaces?.get(roomId);
    return ws && !ws.elsewhere ? ws : null;
  }
  requireWorkspace(roomId) {
    if (this.localWorkspace(roomId)) return;
    if (this.o.workspaces?.get(roomId)) throw keyedFriendly((tr) => handoffText(tr).otherMacHere, { code: 'ws_elsewhere' }); // 이 Mac 에도 열려 있지만 지금은 다른 Mac 의 것: 열라고 하지 않아요
    throw keyedFriendly((tr) => wsText(tr).openFirst, { code: 'no_workspace' });
  }
  // An explicitly opened collaboration session starts its own work. Legacy suggestions remain available on request.
  allowsBackgroundPlan(roomId) {
    const ws = this.localWorkspace(roomId);
    return !!ws && !ws.collaborationStart;
  }
  /**
   * 생각하는 일(기준 문서·방향 줄 고치기·할 일 제안·다시 검토)을 할 작업 공간 에이전트의 플랫폼(R2, orchestrator.agentAi). 없으면 null.
   * 먼저 이 방 정보의 봇 플랫폼으로 roomAi 를 맞춰요(봇이 꺼졌으면 빼요: 에이전트의 마지막 대체값이 봇 플랫폼이라).
   */
  agentOf(snap, roomId) {
    const o = this.o;
    if (!snap?.me) return null;
    const bot = snap.me.ai;
    if (bot && bot !== 'none') o.roomAi.set(roomId, bot);
    else o.roomAi.delete(roomId);
    return o.agentAi ? o.agentAi(roomId) : (bot && bot !== 'none' ? bot : null);
  }
  /** 생각하는 일 앞에서: 에이전트 플랫폼이 없으면(작업 공간 플랫폼도 기본값도 봇도 없음) 한 가지 안내로 멈춰요. 봇이 꺼진 것만으로는 멈추지 않아요(G6). → 플랫폼 */
  needAgent(snap, roomId, { opening = false } = {}) {
    if (!opening) this.requireWorkspace(roomId);
    const ai = this.agentOf(snap, roomId);
    if (!ai) throw friendly(t('notes.local.orch.agentOff'), 'no_agent');
    return ai;
  }
  // 이 방에서 내 AI가 알아서 진행하는지. 아직 정하지 않았으면(undefined) 돌지 않습니다(참여할지 한 번 묻고 정함).
  auto(roomId) {
    return this.o.store.room(roomId).flowAuto === true;
  }
  autoSet(roomId) {
    return typeof this.o.store.room(roomId).flowAuto === 'boolean';
  }
  /** 내가 이 방의 작업 흐름을 직접 켰음: 묻지 않고 내 AI도 참여합니다(이미 정해 둔 값은 그대로). */
  joined(roomId) {
    if (!this.autoSet(roomId)) this.o.store.setRoom(roomId, { flowAuto: true });
  }
  entries(roomId, type) {
    return this.o.logs.readLog(roomId).filter((x) => x.type === type && x.status === 'pending');
  }
  plans(roomId) {
    return this.entries(roomId, 'plan');
  }
  results(roomId) {
    return this.entries(roomId, 'result');
  }
  // 남이 보낸 질문에 내 AI가 쓴 답 가운데 내가 확인해야 올라가는 것(서로의 답을 기다리다 멈추지 않게 "내가 확인할 것"에 함께 보임)
  answers(roomId) {
    return this.entries(roomId, 'answer');
  }
  hold(roomId, taskId, reason) {
    this.setLocal(roomId, { held: { ...(this.local(roomId).held || {}), [taskId]: reason } });
  }
  // 할 일 하나에 붙여 둔 표시(실패 수·멈춤·진행 중·기다림)를 지웁니다. keep 에 적은 것은 남깁니다.
  clearMarks(roomId, taskId, keep = []) {
    const l = this.local(roomId);
    this.setLocal(roomId, {
      ...(keep.includes('fails') ? {} : { fails: without(l.fails, taskId) }),
      ...(keep.includes('held') ? {} : { held: without(l.held, taskId) }),
      ...(keep.includes('mine') ? {} : { mine: (l.mine || []).filter((id) => id !== taskId) }),
      ...(keep.includes('wait') ? {} : { wait: without(l.wait, taskId) }),
    });
  }

  matchingTask(existing, item, ownerId, stageId, stageSeq) {
    return existing.some(t => !t.locked && t.status !== 'dropped' && t.stageId === stageId && t.stageSeq === stageSeq &&
      t.ownerId === ownerId && t.title === item.title && (t.note || '') === item.note);
  }

  expiredPlan(entry, room, cur) {
    if (!cur || cur.stage.id !== entry.stageId || (entry.visit && entry.visit !== visitKey(cur.stage.id, room.stageSeq))) {
      return friendly(t('notes.local.flowRun.stageChanged'), 'stage_changed');
    }
    if (entry.source && entry.source !== this.projectKey(room.id)) return friendly(t('notes.local.flowRun.folderChanged'), 'folder_changed');
    if ((entry.guideHash && entry.guideHash !== flowHash(room)) ||
        (Number.isSafeInteger(entry.planRevision) && entry.planRevision !== room.planRevision)) {
      return friendly(t('notes.local.flowRun.guideChanged'), 'guide_changed');
    }
    return null;
  }

  /** 화면에 주는 이 방의 흐름 상태. */
  state(roomId) {
    this.loadLine(roomId);
    const plans = this.offRooms.has(roomId) ? [] : this.plans(roomId);
    const results = this.results(roomId);
    const active = this.active.get(roomId) || null;
    const l = this.local(roomId);
    const heldAll = this.offRooms.has(roomId) ? [] : this.heldByRepeats(roomId);
    const waiting = this.waitingStarts(roomId);
    const noted = this.noted(roomId);
    const [held] = heldAll;
    return {
      auto: this.auto(roomId), autoSet: this.autoSet(roomId),
      autoIdle: !this.allowsBackgroundPlan(roomId), // 켜도 스스로 제안하지 않는 채널(작업 공간이 없거나, 작업 공간에서 함께 정하는 방식): 스위치를 보이지 않아요(MR-02)
      ...flowOf({ active, plans, results, given: this.assigned(roomId), incoming: this.incoming(roomId), confirming: this.cards.get(roomId)?.taskId ?? null }),
      running: active ? { kind: active.kind, taskId: active.taskId ?? null, stageId: active.stageId ?? null } : null,
      runningTitle: active?.kind === 'work' ? String(active.title || '') : '',
      incoming: this.incoming(roomId), // [시작]을 기다리는 할 일(3a-2)
      byRepeats: held ? { taskId: held, taskIds: heldAll, n: this.o.claudeLive?.repeats?.(roomId) || 0, ...this.taskNames.get(roomId)?.get(held) } : null, // 저절로 이어 하려다 남은 되풀이 때문에 시작하지 않은 할 일(taskId 는 먼저 멈춘 것, taskIds 는 모두)과 지금 남은 수
      lineHeld: this.lineHeld(roomId), // 앱을 다시 켠 뒤 혼자 시작하지 않은 할 일과 까닭
      noted, notedTask: noted.length ? { taskId: noted[0], title: '', ...this.taskNames.get(roomId)?.get(noted[0]) } : null, // 더한 지시가 남아 있고 돌지도 기다리지도 않는 할 일들과 맨 앞의 것(작업 공간의 시작 줄)
      confirming: this.cards.get(roomId)?.taskId ?? null, confirmingTitle: this.cards.get(roomId)?.title || '', // 남의 글 확인 카드가 떠 있는 할 일
      queued: waiting.length ? { ...waiting[0], all: waiting } : null, // 앞 일이 끝나면 시작할 할 일(taskId·title 은 맨 앞의 것, all 은 건 차례대로 모두)
      plans, results, answers: this.answers(roomId),
      deferredPlan: deferredPlan(this.o.logs, roomId, l.deferredPlanId),
      held: { ...(l.held || {}) },
      assigned: this.assigned(roomId), // 남이 나에게 맡긴, 내가 아직 승인하지 않은 할 일(승인해야 내 AI가 작업)
      paused: this.pausedNow(roomId), // AI 사용 한도에 걸려 잠시 멈춤 { until, when }(없으면 null)
      planFailed: l.failed?.stageId || null, // 할 일이 있는지 판단하지 못한 단계([다시]를 누르면 다시 조사)
      planFailedWhy: l.failed?.code ? blockedText(l.failed.reason) : '', // 다시 해도 같은 까닭으로 실패함: [다시] 대신 보일 까닭과 다음 할 일(지금 언어)
      stopped: !!l.stopped, // 사람이 이 방의 흐름 작업을 멈춤([이어 하기]·[AI로 시작]·자동 진행 다시 켜기로 풀림)
      ...(() => { const ai = this.o.agentAi ? this.o.agentAi(roomId) : this.o.roomAi?.get(roomId); return { ready: this.o.isReady(roomId, ai), notReady: this.o.notReadyReason(roomId, ai) }; })(), // 할 일 제안 쪽도 작업 공간 에이전트의 플랫폼(R2)
      // [시작]·[지시 더하기]는 작업 공간 플랫폼의 준비로(4단계, 봇 플랫폼과 따로).
      ...(this.o.workspaceAi ? this.startReady(roomId) : {}),
      noFolder: this.o.folderState?.(roomId) === 'none', // 작업할 폴더를 아직 고르지 않음(단계 안내 줄의 [폴더 선택])
      brief: this.briefView(roomId), // 지금 기준 문서의 자료 읽기 상태와 채널 이해 요약(확인 대기면 confirm 'wait')
      direction: this.directionView(roomId), // channel direction: { rev, status, mine, draft, diff, locked } (rev·status·mine are the sim observation fields)
      review: this.reviewView(roomId), // re-review card (pieces 2·3): { status, logId, changes, basis, offer, … } or null
      consults: this.consultsView(roomId), // consult requests this person drafted or sent: [{ id, to, status, overdue, hinted, … }]
      consultOpinions: this.consultOpinionsView(roomId), // { [questionId]: { share, memo } }: my AI's opinion on consults sent to me (this Mac only)
      myStyle: this.myStyleView(roomId), // my style (piece 4, this Mac only): { asked, ask: { id, rows, evict? } | null, applied, muted } or null; asked·applied·muted are sim observation fields
    };
  }

  /** My style for this channel's screen: the open "next time too?" ask (no room, rev or safety context), the stages my draft took from my style, the muted count. */
  myStyleView(roomId) {
    const ms = this.o.myStyle;
    if (!ms) return null;
    const ask = ms.askFor?.(roomId) || null;
    let muted = 0;
    // only after this account's doc was read: an early cached() before unlock would hold an empty copy
    if (ms.known) try { muted = (ms.cached().muted || []).filter((m) => m && !m.deleted).length; } catch { /* not readable yet */ }
    return {
      asked: !!ask,
      ask: ask ? { id: ask.id, rows: (ask.rows || []).map((r) => ({ fp: r.fp, item: r.item })), ...(ask.evict ? { evict: ask.evict } : {}) } : null,
      applied: [...(this.applied.get(roomId) || [])],
      muted,
    };
  }

  /**
   * My saved items for my own draft or my own AI redo: read once for this account, each checked again with styleSafe (another device or an old app
   * may have stored anything), then one per stage (pickPersonal). None without a store or while learning is off.
   */
  async personalFor(stages) {
    const ms = this.o.myStyle;
    if (!ms) return [];
    const gen = ms.gen;
    const meId = this.o.me?.id;
    try {
      if (!ms.known) await ms.load().catch(() => null);
      if (gen !== ms.gen || this.o.me?.id !== meId) return []; // another account now: never its items in this account's prompt
      const safe = (ms.activeItems() || []).map((x) => styleSafe(x, {})).filter(Boolean);
      return pickPersonal(safe, stages);
    } catch (e) {
      appLog.warn('flow', 'my style: could not read the saved items', e);
      return [];
    }
  }

  /**
   * directionAgreed (only this person's own runner hears it): count the rows I agreed to myself as style shapes on this Mac (myStyle.observe),
   * which may make the one "next time too?" ask. Nothing is sent or stored on the server; an error is logged and never blocks the flow.
   * The store is read first so learning on/off is known before the first count. A guide or link that cannot be read yet stops the count
   * (styleSafe could not check the shapes against it).
   */
  async learnStyle(roomId, { rev } = {}) {
    const ms = this.o.myStyle;
    const meId = this.o.me?.id;
    if (!ms || !Number.isSafeInteger(meId)) return;
    // The agreement as seen now, and who saw it. The account may change while the store loads (sign-out → sign-in): then nothing is counted,
    // because cached() would open the next account's copy and count this account's rows into it.
    const d = this.dirs.get(roomId);
    const gen = ms.gen;
    const still = typeof this.o.roomGuard === 'function' ? this.o.roomGuard(roomId) : () => true;
    const same = () => gen === ms.gen && still() && this.o.me?.id === meId;
    try {
      if (!ms.known) await ms.load().catch(() => null);
      if (!same()) return;
      const room = d?.room;
      if (!room?.direction?.rows?.length || room.directionLocked || room.guideLocked || room.directionRev !== rev || !ms.learnOn()) return;
      const sourceTexts = (this.currentBrief(roomId)?.sourceTexts || []).flatMap((x) => [x?.url, x?.text]).filter((x) => typeof x === 'string' && x);
      const ctx = { members: d.members, guide: room.aiGuide || '', links: linkList(room.link), sourceTexts };
      const rows = styleRowsOf({ direction: room.direction, answers: d.answers, stages: room.stages, members: d.members, meId, ctx });
      ms.observe(roomId, rev, rows, ctx);
    } catch (e) {
      appLog.warn('flow', 'my style: could not count an agreement', e);
    }
    if (same() && this.dirs.has(roomId)) this.report(roomId);
  }

  // The current brief entry (this visit, guide and folder). null when there is none.
  currentBrief(roomId) {
    const mark = this.o.store.room(roomId).brief;
    if (!mark?.logId || mark.failed || mark.source !== this.projectKey(roomId)) return null;
    return this.o.logs.readLog(roomId).find((x) => x.id === mark.logId && x.type === 'brief') || null;
  }

  /** The channel direction for the screen: { rev, status, mine, draft: { id, rows, own?, solo? } | null, diff, locked }. own: my [이 줄 고치기] draft. */
  directionView(roomId, entry = this.currentBrief(roomId)) {
    const d = this.dirs.get(roomId);
    const meId = this.o.me?.id ?? null;
    const room = d?.room;
    const st = room?.direction?.rows?.length && !room.directionLocked ? directionStatus(room.direction, d.answers, d.members, room.stages, meId) : null;
    const own = this.drafts.get(roomId);
    const mine = briefDraft(entry, room?.directionRev);
    const solo = d?.members.length ? soloOf(d.members) : !!mine?.solo; // the members now (the brief-time value only when they are not known yet)
    const draft = own ? { id: own.id, rows: own.rows, own: true, ...(solo ? { solo: true } : {}) } : mine ? { id: entry.id, rows: mine.rows, ...(solo ? { solo: true } : {}) } : null;
    return {
      rev: room?.directionRev || 0, status: st?.status || null, mine: st ? mineOf(st, meId) : null, draft,
      diff: entry && Array.isArray(entry.diff) ? entry.diff : null, locked: room?.directionLocked || null,
    };
  }

  /** 지금 기준 문서(이 방문·지침·폴더의 것)의 { id, at, stageLabel, sources, summary, corrections, confirm }. 자료 상태도 요약도 없으면 null. */
  briefView(roomId) {
    const mark = this.o.store.room(roomId).brief;
    if (!mark?.logId || mark.failed || mark.source !== this.projectKey(roomId)) return null;
    const e = this.o.logs.readLog(roomId).find((x) => x.id === mark.logId && x.type === 'brief');
    const d = this.dirs.get(roomId);
    const draft = briefDraft(e, d?.room.directionRev);
    if (!e || (!e.sources?.length && !e.summary && !draft && !Array.isArray(e.diff))) return null;
    return { id: e.id, at: e.at, stageLabel: e.stageLabel || '', sources: e.sources || [], summary: e.summary || null, corrections: e.corrections || [], confirm: mark.confirm || '',
      solo: d?.members.length ? soloOf(d.members) : !!draft?.solo, ...(draft ? { draft: { rows: draft.rows } } : {}), ...(Object.hasOwn(e, 'diff') ? { diff: e.diff } : {}) };
  }

  /**
   * 채널 이해 요약에 대한 답: confirm 이면 확인한 그 기준 문서로 할 일을 제안받고, correct 면 고칠 내용을 기록에 더해 기준 문서를 다시 정리한 뒤 다시 묻습니다.
   * 제안을 시작하지 못하면(한도·준비 안 됨 등) 확인 대기로 되돌려 카드가 남게 합니다.
   */
  async answerBrief(roomId, action, entryId, text = '') {
    const o = this.o;
    const mark = o.store.room(roomId).brief;
    const entry = mark?.logId === entryId && mark.confirm === 'wait' && mark.source === this.projectKey(roomId)
      ? o.logs.readLog(roomId).find((x) => x.id === entryId && x.type === 'brief') : null;
    if (!entry) throw friendly(t('notes.local.flowRun.staleBrief'), 'stale_brief');
    // Solo channel with a direction draft: this one click saves the draft as the channel direction ("혼자 정함") and is this person's own agreement.
    // A lost race (posted first, e.g. from another device) drops the draft and plans with the posted direction: a solo person never waits on it.
    if (action === 'confirm' && briefDraft(entry)) {
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
      if (snap?.room) this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers);
      if (soloOf(snap?.members) && briefDraft(entry, snap.room?.directionRev)) {
        const r = await this.proposeDirection(roomId, { baseRev: 0, rows: briefDraft(entry).rows, solo: true, ai: true });
        if (!r.stale) await this.directionPosted(roomId, entry.id, r);
        else {
          const e = o.logs.updateLog(roomId, entry.id, { directionDropped: true });
          if (e) o.emit('log', roomId, e);
        }
      }
    }
    const corrections = [...(entry.corrections || [])]; // put back when the redo cannot start, so sending the same note again does not pile up
    if (action === 'correct') {
      const note = String(text || '').trim().slice(0, 1000);
      if (!note) throw friendly(t('notes.local.flowRun.editRequired'), 'bad_answer');
      o.emit('log', roomId, o.logs.updateLog(roomId, entryId, { corrections: [...corrections, note].slice(-5) }));
    }
    o.store.setRoom(roomId, { brief: action === 'correct' ? { ...mark, confirm: '', redo: true } : { ...mark, confirm: 'ok', reuse: true } });
    this.report(roomId);
    try {
      return await this.plan(roomId, false, null, { skipPrev: true });
    } catch (e) {
      if (o.store.room(roomId).brief?.logId === entryId) {
        o.store.setRoom(roomId, { brief: { ...mark, confirm: 'wait' } });
        if (action === 'correct') { const back = o.logs.updateLog(roomId, entryId, { corrections }); if (back) o.emit('log', roomId, back); }
      }
      this.report(roomId);
      throw e;
    }
  }

  // ---------- Channel direction (piece 1)
  // Answers are written only by this person's own clicks (IPC) and the solo confirm click. Nothing is inferred from time, silence or a stage
  // advance, and work never waits on agreement (not a gate). A direction change never bumps plan_revision or flowHash, so no brief re-runs.

  // The room's direction for prompts (null when there is none or the key is not here yet).
  directionFor(snap) {
    const room = snap?.room;
    return !room?.directionLocked && room?.direction?.rows?.length ? room.direction : null;
  }

  statusOf(d) {
    return d?.room.direction?.rows?.length && !d.room.directionLocked ? directionStatus(d.room.direction, d.answers, d.members, d.room.stages, this.o.me?.id ?? null) : null;
  }

  /**
   * Remembers the room's direction (members and answers when given; answers span revs, so they are kept across a rev change until new ones come).
   * When the status first reaches agreed (or solo: one person's own direction) for a rev, gives the directionAgreed signal once (piece 4 seam:
   * the shape only, in memory, nothing stored). The first sight of a room only notes it.
   */
  rememberDirection(roomId, room, members = null, answers = null) {
    if (!room || typeof room !== 'object') return null;
    const prev = this.dirs.get(roomId) || null;
    const rev = Number.isSafeInteger(room.directionRev) ? room.directionRev : 0;
    const next = {
      room: { direction: room.direction ?? null, directionRev: rev, directionLocked: room.directionLocked || null, stages: Array.isArray(room.stages) ? room.stages : prev?.room.stages || [],
        // the guide and link (for my style's safety check, piece 4); a room value without them keeps the last seen ones
        ...('aiGuide' in room || 'link' in room
          ? { aiGuide: String(room.aiGuide || ''), link: String(room.link || ''), guideLocked: !!(room.aiGuideLocked || room.linkLocked) }
          : { aiGuide: prev?.room.aiGuide || '', link: prev?.room.link || '', guideLocked: !!prev?.room.guideLocked }) },
      members: Array.isArray(members) ? members : prev?.members || [],
      answers: Array.isArray(answers) ? answers : prev?.answers || [],
      // answersFresh: the answers came with this value (or with an earlier value of the same rev). A room read without answers on a new rev
      // (the 409 detail in currentDirection) leaves old answers that may miss newer ones: nothing is worked out from them until a fresh read.
      answersFresh: Array.isArray(answers) || (!!prev?.answersFresh && prev.room.directionRev === rev),
    };
    this.dirs.set(roomId, next);
    const st = next.answersFresh ? this.statusOf(next) : null;
    if (st?.status === 'agreed' || st?.status === 'solo') {
      const done = this.agreedRevs.get(roomId) || new Set();
      if (!done.has(rev)) {
        done.add(rev);
        this.agreedRevs.set(roomId, done);
        if (prev) this.o.emit('directionAgreed', roomId, { rev, rows: agreedShape(next.room.direction, next.room.stages) });
      }
    }
    return { prev, next };
  }

  /** direction.updated (event) or a PUT/answers response: { room, answers }. */
  directionChanged(roomId, data, { event = false } = {}) {
    if (!data?.room) return;
    const seen = this.rememberDirection(roomId, data.room, null, Array.isArray(data.answers) ? data.answers : []);
    if (event && seen?.prev) this.objectionNotice(roomId, seen.prev, seen.next);
    this.report(roomId);
  }

  // A new objection on a row I decide: a local notice (nothing is sent).
  objectionNotice(roomId, prev, next) {
    const meId = this.o.me?.id;
    const rev = next.room.directionRev;
    if (!next.room.direction?.rows?.length || next.room.directionLocked || prev.room.directionRev !== rev) return;
    const me = next.members.find((m) => m.userId === meId);
    const decides = (d) => (Number.isSafeInteger(d?.userId) ? d.userId === meId : !!(d?.role && me?.role && roleKey(me.role) === roleKey(d.role)));
    for (const row of next.room.direction.rows.filter((r) => decides(r.decider))) {
      for (const a of next.answers) {
        if (a.userId === meId || a.rev !== rev || a.rows?.[row.stageId] !== 'object') continue;
        if (prev.answers.some((p) => p.userId === a.userId && p.rev === rev && p.rows?.[row.stageId] === 'object')) continue;
        const stage = next.room.stages.find((s) => s.id === row.stageId) || { label: row.stageId };
        const name = next.members.find((m) => m.userId === a.userId)?.name || t('flow.member');
        this.o.emit('notice', roomId, t('flow.direction.objectedNotice', { name, stage: stageNameOf(stage, t), reason: a.noteLocked ? '' : String(a.note || '') }));
      }
    }
  }

  // The direction now on the server, from a 409 detail ({ directionRev, direction, directionKey, directionBy }; it has no room id).
  async currentDirection(roomId, detail) {
    let room = detail && typeof detail === 'object' && this.o.conn.openRoom ? this.o.conn.openRoom({ id: roomId, ...detail }) : null;
    if (!room) room = (await this.o.conn.api('GET', `/api/rooms/${roomId}`).catch(() => null))?.room || null;
    if (room) this.rememberDirection(roomId, room); // the screen shows the posted version from now on (a brief draft is no longer offered)
    return { rev: room?.directionRev || 0, direction: room?.direction || null, locked: room?.directionLocked || null };
  }

  /**
   * The only PUT caller. Rows go through the source check (a quote not found is dropped and the row becomes 'guess') and withSince, then PUT.
   * A row unchanged from the posted one keeps its quotes (another member may have checked a source this Mac did not read); a person's own
   * edit (person: stage ids) has no quotes and stays 'sure'. On 409 → { stale: true, current } and no retry. Otherwise the server's { room, answers }.
   */
  async proposeDirection(roomId, { baseRev, rows, solo = false, ai = true, person = [] }) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const gone = () => friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    if (!Number.isSafeInteger(baseRev) || baseRev < 0) throw directionError('bad_direction');
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) throw gone();
    this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers);
    if (snap.room.directionLocked) throw directionError('direction_stale'); // the current one cannot be read yet: do not write over it
    const stages = snap.room.stages || [];
    const prev = snap.room.directionRev === baseRev ? snap.room.direction?.rows || [] : [];
    const sourceTexts = this.currentBrief(roomId)?.sourceTexts || [];
    const checked = cleanRows(rows, stages).map((row) => (prev.some((p) => p.stageId === row.stageId && rowSig(p) === rowSig(row)) ? row
      : person.includes(row.stageId) && !row.quotes.length ? { ...row, certainty: 'sure' } : checkDirectionQuotes([row], snap.room, sourceTexts)[0]));
    if (!checked.length) throw directionError('bad_direction');
    const basis = { flowHash: flowHash(snap.room), stagesHash: guideHash(JSON.stringify(stages.map((st) => [st.id, st.label, st.roles || []]))) };
    const direction = { v: 1, basis, rows: withSince(prev, checked, baseRev + 1), ai: !!ai, solo: !!solo || soloOf(snap.members) };
    if (sealedSize({ ...direction, by: o.me.id, rev: baseRev + 1 }) > DIRECTION_SEALED_MAX) throw directionError('bad_direction');
    let out;
    try {
      out = await o.conn.api('PUT', `/api/rooms/${roomId}/direction`, { baseRev, direction });
    } catch (e) {
      if (e?.status !== 409 && e?.code !== 'stale') throw e;
      if (!stillMember()) throw gone();
      return { stale: true, current: await this.currentDirection(roomId, e.detail) };
    }
    if (!stillMember()) throw gone();
    this.directionChanged(roomId, out);
    return out;
  }

  /**
   * This person's answer ({ stageId: agree|change|object }; a change or objection needs its reason on the same request).
   * Only the rows this person answered are sent (a row they were not asked about is never filled in). agreedNow: this answer is what makes
   * the whole direction agreed (only this person's answer is added; nobody else's is assumed); the server then writes the "everyone agreed"
   * line once. Switching every change/objection back to agree clears the old reason (note ''). → flow state, or { stale: true, current } on 409.
   */
  async answerDirection(roomId, { rev, rows, note = '' }) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const gone = () => friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    const values = rows && typeof rows === 'object' && !Array.isArray(rows) ? Object.entries(rows) : [];
    if (!Number.isSafeInteger(rev) || rev < 1 || !values.length || values.length > DIRECTION_ROWS_MAX || values.some(([, v]) => !DIRECTION_ANSWERS.includes(v))) throw directionError('bad_direction');
    const text = String(note || '').trim();
    if (values.some(([, v]) => v !== 'agree') && !text) throw directionError('bad_direction');
    let d = this.dirs.get(roomId);
    if (!d || d.room.directionRev !== rev || !d.members.length || !d.answersFresh) {
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
      if (!stillMember()) throw gone();
      d = this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers)?.next || d;
    }
    const stages = d?.room.stages || [];
    if (values.some(([k]) => !stages.some((st) => st.id === k))) throw directionError('bad_direction');
    const send = Object.fromEntries(values);
    let agreedNow = false;
    let clear = false;
    const meId = o.me.id;
    if (d.room.direction?.rows?.length && !d.room.directionLocked && d.room.directionRev === rev) {
      const before = Object.assign({}, ...d.answers.filter((a) => a.userId === meId && a.rev === rev).map((a) => a.rows || {}));
      const merged = { ...before, ...send };
      const after = [...d.answers.filter((a) => !(a.userId === meId && a.rev === rev)), { userId: meId, rev, rows: merged }];
      const was = directionStatus(d.room.direction, d.answers, d.members, stages).status;
      agreedNow = was !== 'agreed' && directionStatus(d.room.direction, after, d.members, stages).status === 'agreed';
      clear = !text && Object.values(before).some((v) => v !== 'agree') && Object.values(merged).every((v) => v === 'agree');
    }
    let out;
    try {
      out = await o.conn.api('POST', `/api/rooms/${roomId}/direction/answers`, { rev, rows: send, ...(text ? { note: text } : clear ? { note: '' } : {}), ...(agreedNow ? { agreedNow: true } : {}) });
    } catch (e) {
      if (e?.status !== 409 && e?.code !== 'stale') throw e;
      if (!stillMember()) throw gone();
      return { stale: true, current: await this.currentDirection(roomId, e.detail) };
    }
    if (!stillMember()) throw gone();
    this.directionChanged(roomId, out);
    return this.state(roomId);
  }

  // After a successful PUT: mark the brief draft posted and record the poster's own agreement (the same click, for this person only; the card
  // says "올리면 동의로 기록돼요"). A row this post changed is always the poster's agree. An unchanged row where the poster still has a change
  // or objection standing (answered on or after the row's since) is left as it is: posting never turns the poster's own objection into agree.
  async directionPosted(roomId, entryId, out) {
    const o = this.o;
    const rev = out?.room?.directionRev;
    if (entryId) {
      const e = o.logs.updateLog(roomId, entryId, { directionPosted: rev });
      if (e) o.emit('log', roomId, e);
    }
    const stages = (out?.room?.stages || []).slice(0, DIRECTION_ROWS_MAX);
    if (!Number.isSafeInteger(rev) || rev < 1 || !stages.length) return;
    const rows = Array.isArray(out.room.direction?.rows) ? out.room.direction.rows : [];
    const mine = latestAnswers(this.dirs.get(roomId)?.answers || (Array.isArray(out.answers) ? out.answers : []), rev).get(o.me.id);
    const standing = (stageId) => {
      const row = rows.find((r) => r.stageId === stageId);
      if (!row) return false;
      const since = Number.isSafeInteger(row.since) && row.since >= 1 && row.since <= rev ? row.since : rev;
      if (since === rev) return false; // changed in this post
      const a = mine?.get(stageId);
      return !!a && a.rev >= since && (a.value === 'change' || a.value === 'object');
    };
    const agree = stages.filter((st) => !standing(st.id));
    if (!agree.length) return;
    await this.answerDirection(roomId, { rev, rows: Object.fromEntries(agree.map((st) => [st.id, 'agree'])) });
  }

  // The save (a posted direction, an accepted review) stands on its own: when planning cannot start yet (the work area is closed, a limit),
  // the state comes back with why (planWaits) instead of an error that reads as "nothing was saved".
  async planAfterSave(roomId, run) {
    try { return await run(); } catch (e) {
      if (e?.code === 'session_changed' || !e?.message) throw e;
      this.report(roomId);
      return { ...this.state(roomId), planWaits: e.message };
    }
  }

  // A posted draft that held the brief's confirm wait: the post is the confirmation, so plan now.
  afterPost(roomId, entryId) {
    const mark = this.o.store.room(roomId).brief;
    if (entryId && mark?.logId === entryId && mark.confirm === 'wait') return this.planAfterSave(roomId, () => this.answerBrief(roomId, 'confirm', entryId));
    this.report(roomId);
    return this.state(roomId);
  }

  /** [채널에 올리기] on the brief's draft: PUT on baseRev 0, the poster's agree-all, the brief confirmed, then plan. → flow state or { stale, current }. */
  async postDirection(roomId, entryId) {
    const entry = this.currentBrief(roomId);
    const draft = entry?.id === entryId ? briefDraft(entry, this.dirs.get(roomId)?.room.directionRev) : null;
    if (!draft) throw directionError('direction_stale');
    const r = await this.proposeDirection(roomId, { baseRev: 0, rows: draft.rows, ai: true });
    if (r.stale) { this.report(roomId); return r; } // the draft stays local
    await this.directionPosted(roomId, entry.id, r);
    return this.afterPost(roomId, entry.id);
  }

  /** [올리기] on a local draft (a revision, or a brief draft that lost the race): PUT on baseRev (the rev the person sees). */
  async proposeDraft(roomId, draftId = null, baseRev = null) {
    const own = this.drafts.get(roomId);
    const entry = own ? null : this.currentBrief(roomId);
    const mine = briefDraft(entry, this.dirs.get(roomId)?.room.directionRev);
    const draft = own || (mine ? { id: entry.id, rows: mine.rows, ai: true, person: [], baseRev: 0 } : null);
    if (!draft || (draftId && draft.id !== draftId)) throw directionError('direction_stale');
    const r = await this.proposeDirection(roomId, { baseRev: Number.isSafeInteger(baseRev) ? baseRev : draft.baseRev, rows: draft.rows, ai: draft.ai, person: draft.person });
    if (r.stale) { this.report(roomId); return r; } // the draft stays local
    if (own && this.drafts.get(roomId) === own) this.drafts.delete(roomId);
    await this.directionPosted(roomId, own ? null : entry.id, r);
    return this.afterPost(roomId, own ? null : entry.id);
  }

  /** [그만두기]: drops the shown draft without posting. A brief draft that alone held the confirm wait lets planning go on. */
  async discardDirection(roomId) {
    if (this.drafts.delete(roomId)) { this.report(roomId); return this.state(roomId); }
    const entry = this.currentBrief(roomId);
    if (briefDraft(entry)) {
      const e = this.o.logs.updateLog(roomId, entry.id, { directionDropped: true });
      if (e) this.o.emit('log', roomId, e);
      const mark = this.o.store.room(roomId).brief;
      if (mark?.confirm === 'wait' && !entry.summary && !entry.diff?.length) return this.planAfterSave(roomId, () => this.answerBrief(roomId, 'confirm', entry.id));
    }
    this.report(roomId);
    return this.state(roomId);
  }

  /**
   * [이 줄 고치기]: fields ({ produce, done }) is a person's edit (no quotes, 'sure'); instruction makes one tool-less, once/safe AI run that
   * returns that row, checked against the sources. Either way the result is a local draft (nothing is posted); revisions stack on it.
   */
  async reviseDirection(roomId, { stageId, fields = null, instruction = '' }) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const gone = () => friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) throw gone();
    this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers);
    if (snap.room.directionLocked) throw directionError('direction_stale');
    const stages = snap.room.stages || [];
    const stage = stages.find((st) => st.id === stageId);
    if (!stage) throw directionError('bad_direction');
    const own = this.drafts.get(roomId);
    const entry = this.currentBrief(roomId);
    const base = own?.rows || snap.room.direction?.rows || briefDraft(entry)?.rows || [];
    const row = base.find((r) => r.stageId === stageId) || { stageId, produce: '', decider: { role: '' }, done: '', quotes: [], certainty: 'guess' };
    let next;
    if (fields) {
      // A person's edit: kind and doneKind (the general kinds my style learns from) are kept only for the text the edit left as it was.
      const produce = String(fields.produce ?? row.produce);
      const done = String(fields.done ?? row.done);
      const { kind, doneKind, ...rest } = row;
      next = { ...rest, produce, done, ...(kind && produce === row.produce ? { kind } : {}), ...(doneKind && done === row.done ? { doneKind } : {}), quotes: [], certainty: 'sure' };
    }
    else {
      const ask = String(instruction || '').trim();
      if (!ask) throw directionError('bad_direction');
      const ai = this.needAgent(snap, roomId); // the workspace agent redoes the row, with this channel's model and effort (no tools, one-off run as before)
      const personal = (await this.personalFor(stages)).filter((p) => p.stageId === stageId); // my own redo: my saved item for this stage only
      if (!stillMember()) throw gone();
      this.requireWorkspace(roomId);
      // stops with a withdrawn consent, a disconnected platform or a sign-out, like the channel's own work
      const off = new AbortController();
      (o.aborts ||= new Set()).add(off);
      const sent = o.whileSending(workGrants(ai, { roomId }), (why = 'consent') => off.abort(why));
      let answer;
      try {
        await o.checkConsent(ai, { roomId });
        if (!stillMember() || off.signal.aborted) throw gone();
        answer = await o.runAsk(ai, { roomId, purpose: 'redo', aiOptions: this.planOptions(roomId, ai), prompt: reviseRowPrompt({ row, stage, instruction: ask, members: snap.members || [], guide: snap.room.aiGuide, brief: entry?.text, personal }), signal: off.signal });
      } catch (e) {
        if (!stillMember()) throw gone();
        if (off.signal.aborted) throw friendly(t(off.signal.reason === 'consent' ? 'notes.local.orch.consentOff' : 'notes.local.orch.requestStopped'), 'stopped');
        throw e;
      } finally {
        sent();
        o.aborts.delete(off);
      }
      if (!stillMember()) throw gone();
      const got = takeJson(answer).json?.row;
      const rows = got && typeof got === 'object' ? directionDraft({ direction: { rows: [{ ...got, stageId }] } }, { stages, members: snap.members || [] }) : null;
      if (!rows) throw directionError('bad_direction');
      // quotes first, then the habit check; markHabit always drops the AI's style id (it never reaches the draft or the channel)
      const marked = markHabit(checkDirectionQuotes(rows, snap.room, entry?.sourceTexts || []), personal);
      next = marked.rows[0];
      const applied = new Set(this.applied.get(roomId) || []);
      if (marked.applied.includes(stageId)) applied.add(stageId); else applied.delete(stageId);
      this.applied.set(roomId, [...applied]);
      if (!next.decider?.role && !Number.isSafeInteger(next.decider?.userId)) next = { ...next, decider: row.decider };
    }
    const cleaned = cleanRows([next], stages)[0];
    if (!cleaned) throw directionError('bad_direction');
    const person = new Set(own?.person || []);
    if (fields) person.add(stageId); else person.delete(stageId);
    const rows = stages.map((st) => (st.id === stageId ? cleaned : base.find((r) => r.stageId === st.id))).filter(Boolean);
    this.drafts.set(roomId, { id: randomUUID(), rows, ai: fields ? !!own?.ai : true, person: [...person], baseRev: own?.baseRev ?? (snap.room.directionRev || 0) });
    this.report(roomId);
    return this.state(roomId);
  }

  // ---------- Re-review from picked messages and consult requests (pieces 2·3)
  // A review rewrites the current brief from the picked messages only (plus new links and files in them) and stays on this Mac: no route,
  // timer or event here writes review text to the server. A consult is only drafted by an AI; sending, answering and re-asking are each one
  // person's click (sendConsult / answerConsult / reaskConsult). Nothing picks an option for anyone, and a due date decides nothing.

  /** The re-review card for the screen: { status, logId, at, basis, basisAt, picked, newSources, changes, directionDiff, none, consultId, staleTasks, solo, offer } or null. */
  reviewView(roomId) {
    const r = this.o.store.room(roomId).review;
    if (!r || typeof r !== 'object') return null;
    const log = r.logId || r.offer ? this.o.logs.readLog(roomId) : [];
    const e = r.logId ? log.find((x) => x.id === r.logId && x.type === 'brief' && x.review) : null;
    const basis = e?.basis ? log.find((x) => x.id === e.basis && x.type === 'brief') : null;
    const d = this.dirs.get(roomId);
    return {
      status: r.status || null, logId: e ? e.id : null, at: e?.at || null, basis: e?.basis || null, basisAt: basis?.at || null,
      picked: e?.picks?.length || 0, newSources: e?.newSources || [], changes: e?.review?.changes || [], directionDiff: e?.review?.directionDiff || null,
      none: !!e?.review?.none, consultId: e?.consultId || null, staleTasks: Array.isArray(r.staleTasks) ? r.staleTasks : [], solo: d?.members.length ? soloOf(d.members) : false,
      offer: r.offer && Number.isSafeInteger(r.offer.questionId) ? { questionId: r.offer.questionId, decisionMsgId: r.offer.decisionMsgId } : null,
    };
  }

  /** My answers to "@나" consults of this stage (solo or self, this Mac's log only), oldest first: my brief and plan read them as my own decisions. */
  myDecisions(roomId, stageId) {
    if (!stageId) return [];
    return this.o.logs.readLog(roomId)
      .filter((e) => e.type === 'consult' && e.status === 'self' && e.stageId === stageId && String(e.answer || '').trim())
      .slice(-MY_DECISIONS_MAX).map((e) => ({ issue: e.issue || '', answer: e.answer }));
  }

  /** Consult requests this person's AI drafted or this person sent (newest last): drafts are local until a click sends them. */
  consultsView(roomId) {
    const now = Date.now();
    return this.o.logs.readLog(roomId).filter((e) => e.type === 'consult' && e.status !== 'discarded').slice(-CONSULTS_SHOWN).map((e) => ({
      id: e.id, status: e.status, to: e.to ?? null, overdue: e.status === 'sent' && Date.parse(e.dueAt || '') < now, hinted: !!e.hint, hint: e.hint || null,
      named: e.named ?? null, namedName: e.namedName || '', emptySeat: !!e.emptySeat, solo: !!e.solo, self: !!e.self, noGrounds: !e.quotes?.length,
      issue: e.issue || '', why: e.why || '', options: e.options || [], quotes: e.quotes || [], stageId: e.stageId || '', messageId: e.messageId ?? null,
      dueAt: e.dueAt || null, origin: e.origin || '', reaskedFrom: e.reaskedFrom ?? null, reaskPending: e.status === 'sent' && !!e.closedAt, at: e.at,
    }));
  }

  /** My AI's opinions on consults sent to me (consultOpinion entries, the latest per question). They stay in this Mac's log. */
  consultOpinionsView(roomId) {
    const out = {};
    for (const e of this.o.logs.readLog(roomId)) if (e.type === 'consultOpinion' && Number.isSafeInteger(e.questionId)) out[e.questionId] = { share: String(e.share || ''), memo: String(e.memo || '') };
    return out;
  }

  showReview(roomId, { status, logId = null, staleTasks }) {
    this.o.store.setRoom(roomId, { review: { status, logId, at: Date.now(), ...(staleTasks ? { staleTasks } : {}) } });
    this.report(roomId);
    return { status, logId };
  }

  // The accepted review entries the current brief stands on (itself, if it is one, and the reviews it was built from). A review that was
  // dismissed or never accepted is not in the brief, so its picks can be reviewed again (the same input still shows its stored card).
  reviewChain(roomId, entry) {
    const log = this.o.logs.readLog(roomId);
    const chain = [];
    const seen = new Set();
    for (let e = entry; e && !seen.has(e.id) && seen.size < 50; e = e.basis ? log.find((x) => x.id === e.basis && x.type === 'brief') : null) {
      seen.add(e.id);
      if (e.review) chain.push(e);
    }
    return chain;
  }

  /**
   * [다시 검토]: one AI run that rewrites the current brief from the picked messages (re-fetched from the server; screen copies are never
   * used). from: 'person' (the pick bar) | 'consult' (a consult answer: the question and its decision). Same input → the stored card (reused);
   * every pick already reviewed on this chain → alreadyIn. No server write. → { status: 'shown'|'reused'|'alreadyIn'|'none'|'failed', logId }
   */
  async reviewBrief(roomId, { picks = [], from = 'person', decisionId = null } = {}) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const gone = () => friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    const ids = [...new Set((Array.isArray(picks) ? picks : []).map((p) => (p && typeof p === 'object' ? p.id : p)).filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, QUOTE_MAX);
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) throw gone();
    this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers);
    const mark = o.store.room(roomId).brief;
    const prev = this.currentBrief(roomId);
    const cur = currentStage(snap.room);
    if (!snap.room?.flow || !cur || !prev || !ids.length) throw friendly(t('flow.review.pickNote'), 'no_brief');
    this.needAgent(snap, roomId);
    const kinds = from === 'consult' ? CONSULT_PICK_KINDS : QUOTE_KINDS;
    const got = await o.quoteOriginals(roomId, ids.map((id) => ({ id })));
    if (!stillMember()) throw gone();
    if (!got?.size) return this.showReview(roomId, { status: 'failed' }); // the originals could not be read: nothing is trusted
    const originals = new Map([...got].map(([id, m]) => [id, m ? decisionSource(m) : m]));
    const keys = pickKeys(originals, { kinds });
    // The pick is the server original itself (quoteCheck then only passes a live, readable message); a deleted or locked one is not a source.
    const chat = chatSources(ids.map((id) => { const m = originals.get(id); return m && !m.deleted && !m.locked && typeof m.body === 'string' ? quoteOf(m) : { id }; }), originals, { kinds });
    const used = chat.map((c) => originals.get(c.id));
    const links = newLinks(chat.map((c) => c.text), linkList(snap.room.link)); // channel links are never re-read here (a changed one re-runs the brief)
    const { files } = collectAttachments(used[0] || null, used.slice(1));
    const fp = reviewFingerprint({ mark, basisId: prev.id, picks: keys, links, files: files.map((f) => f.id), decisionId });
    const hit = (o.store.room(roomId).reviews || []).find((x) => x.fp === fp);
    if (hit) return this.showReview(roomId, { status: 'reused', logId: hit.logId });
    if (!chat.length && !links.length && !files.length) return this.showReview(roomId, { status: 'none' });
    if (alreadyIn(keys, this.reviewChain(roomId, prev), { decisionId, links, files: files.map((f) => f.id) })) return this.showReview(roomId, { status: 'alreadyIn' });
    o.store.setRoom(roomId, { review: { status: 'running', logId: null, at: Date.now() } });
    this.report(roomId);
    const job = (signal) => this.runReview(roomId, { snap, prev, chat, links, files, keys, fp, from, decisionId, cur, signal });
    const out = await o.enqueue(roomId, jobLabel('flowPlan'), job, { propagate: true, why: 'flow' }).catch((e) => {
      if (!stillMember()) throw gone();
      appLog.warn('flow', 're-review failed', e);
      return null;
    });
    return out || this.showReview(roomId, { status: 'failed' });
  }

  async runReview(roomId, { snap, prev, chat, links, files, keys, fp, from, decisionId, cur, signal }) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const streamId = `r${Date.now()}`;
    const task = o.logs.appendLog(roomId, { type: 'task', status: 'running', flow: 'review', text: t('flow.review.running'), streamId, reviewFp: fp, by: from });
    o.emit('log', roomId, task);
    const finish = (status) => o.emit('log', roomId, o.logs.updateLog(roomId, task.id, { status }));
    let dir = '';
    try {
      // New links: the same reader and filter as the brief's channel links (a body that looks like a secret is dropped), within one length budget.
      const read = o.readDocument || readPlanDocument;
      const documents = [];
      let size = 0;
      for (const doc of await Promise.all(links.map((url) => Promise.resolve().then(() => read(url, { signal })).catch(() => null)))) {
        if (!doc || typeof doc.text !== 'string' || !doc.text.trim() || explainSensitive(doc.text) || size + doc.text.length > REVIEW_DOCS_CHARS) continue;
        size += doc.text.length;
        documents.push({ url: String(doc.url || ''), text: doc.text });
      }
      // Files in the picked messages (collectAttachments limits): saved to a temp folder only for this run, text files read, the folder removed below.
      const fileTexts = [];
      if (files.length) {
        dir = mkdtempSync(join(tmpdir(), 'ohabout-review-'));
        const saved = await saveAttachments(dir, chat[0].id, files, (id) => o.conn.download(`/api/rooms/${roomId}/files/${id}`));
        for (const f of saved.saved) {
          let text = '';
          try { text = textAttachments({ saved: [f] }); } catch { continue; }
          if (!text || explainSensitive(text) || size + text.length > REVIEW_DOCS_CHARS) continue;
          size += text.length;
          fileTexts.push({ name: f.name, text });
        }
      }
      if (!stillMember() || signal?.aborted) throw friendly(t('notes.local.flowRun.researchStopped'), 'session_changed');
      const direction = this.directionFor(snap);
      const prompt = reviewPrompt({ snap, meId: o.me.id, prev, chat, documents, files: fileTexts, direction, personal: [] }); // personal: piece 4 fills it later
      this.requireWorkspace(roomId);
      const r = await o.runAi(roomId, prompt, {
        streamId, mode: 'question', brief: true, planning: true, noSession: true, snap, signal, purpose: 'review', asker: '이 채널의 기준 문서(현황 조사)', // hangul-ok: 승인 묻기에 넣는 요청 출처 이름(ensureBrief 와 같은 글)
      });
      if (!stillMember()) throw friendly(t('notes.local.flowRun.accountOrChannel'), 'session_changed');
      const roomLinks = linkList(snap.room.link);
      const { brief, text: answerText } = parseBriefAnswer(r.text, r.parts, { documentOnly: this.documentOnly(roomId, snap.me?.ai), noLinks: !roomLinks.length && !snap.room.linkLocked });
      if (!brief.ok) {
        finish('failed');
        return this.showReview(roomId, { status: 'failed' });
      }
      const blocks = jsonBlocks(answerText);
      const json = blocks.find((j) => j.review || j.summary) || null;
      const answer = reviewAnswer(json) || { none: true, changes: [] };
      // Quote checks: S# against the stored excerpts and the new documents and files, numbered as reviewSources numbers them; M# only against the
      // re-fetched originals (checkReviewQuotes). The direction diff grounds on both (checkDirectionDiff reads the room and these sources only).
      const all = reviewSources(prev, documents, fileTexts);
      // The quote checker (quoteGrounds) reads a source only when it is a channel link or marked followed: the stored excerpts keep their
      // own flags, the new documents and files and the plain (not tentative) picks are marked followed. A question or proposal never
      // grounds a sure row or a stored excerpt; its M# quote stays a guess (checkReviewQuotes).
      const fresh = all.filter((x) => x.kind !== 'excerpt').map((x) => ({ id: x.id, url: x.ref || x.id, text: x.text, followed: true }));
      const excerpts = [...(prev.sourceTexts || []).filter((x) => x && typeof x.text === 'string' && x.text.trim()), ...fresh];
      const picked = chat.filter((c) => c.state === 'ok' && !c.tentative).map((c) => ({ url: `message:${c.id}`, text: c.text, followed: true }));
      const asQuotes = (c) => (c.quote ? (c.src.length ? c.src : ['']).map((src) => ({ src, text: c.quote })) : []);
      const checked = checkReviewQuotes(answer.changes.map(({ src, quote, ...c }) => ({ ...c, certainty: 'firm', quotes: asQuotes({ src, quote }) })), { chat, room: snap.room, sourceTexts: excerpts, quoteGrounds })
        .map((c) => ({ ...c, quotes: c.quotes.filter((q, i, list) => list.findIndex((x) => x.text === q.text) === i) }));
      const changes = mergeChanges(checked, diffSections(prev.text, brief.text));
      // Direction differences: only the current stage's row (a model-chosen stageId never fills another stage).
      const dirDiff = direction ? checkDirectionDiff(directionDiff(blocks.find((j) => j.direction) || null, cur.stage.id), snap.room, [...excerpts, ...picked]) : null;
      const none = !changes.length && !dirDiff?.length;
      // Stored excerpts: the earlier verified ones as they were (with their S#), and from the new sources and picks only the quotes that matched.
      const verified = planGrounds(brief.text, snap.room, [...excerpts, ...picked]) || [];
      const quoteTexts = [...new Set([...verified.map((g) => g.quote), ...changes.flatMap((c) => c.quotes.map((q) => q.text)), ...(dirDiff || []).filter((x) => x.certainty === 'sure').map((x) => x.quote)].filter(Boolean))];
      const stored = (prev.sourceTexts || []).filter((x) => x && typeof x.text === 'string' && x.text.trim()).slice(0, all.filter((x) => x.kind === 'excerpt').length);
      const ids = new Map(stored.map((x, i) => [x, all[i].id]));
      const keep = (list) => list.map((x) => ({ ...x, text: quoteTexts.filter((q) => x.text.includes(q)).join('\n') })).filter((x) => x.text);
      const sourceTexts = [
        ...(prev.sourceTexts || []).map((x) => (ids.has(x) ? { ...x, id: ids.get(x) } : x)),
        ...keep(fresh),
        ...keep(picked),
      ];
      const summary = briefSummary(json, prev.sources || []) || prev.summary || null;
      const carried = Object.fromEntries(['sources', 'diff', 'direction', 'directionPosted', 'directionDropped'].filter((k) => Object.hasOwn(prev, k)).map((k) => [k, prev[k]]));
      const entry = o.logs.appendLog(roomId, {
        type: 'brief', stageLabel: prev.stageLabel || cur.stage.label || '', text: brief.text, unread: brief.unread, sourceTexts, ...carried, ...(summary ? { summary } : {}),
        basis: prev.id, picks: keys, review: { none, changes, directionDiff: dirDiff?.length ? dirDiff : null }, reviewFp: fp, by: from,
        newSources: [...documents.map((d) => d.url), ...fileTexts.map((f) => f.name)], ...(decisionId ? { decisionId } : {}),
      });
      o.emit('log', roomId, entry);
      o.store.setRoom(roomId, { reviews: [...(o.store.room(roomId).reviews || []).filter((x) => x.fp !== fp), { fp, logId: entry.id }].slice(-REVIEWS_MAX) });
      const consult = this.consultDraftFrom(roomId, answerText, { kind: 'review', stageId: cur.stage.id, snap, chat, sourceTexts: excerpts, logId: entry.id });
      if (consult) o.logs.updateLog(roomId, entry.id, { consultId: consult.id });
      finish('done');
      return this.showReview(roomId, { status: none ? 'none' : 'shown', logId: entry.id });
    } catch (e) {
      finish(stoppedBy(signal) ? 'stopped' : 'failed');
      throw e;
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * [이대로 쓰기]: the review entry becomes the current brief (same hash, key, source and revision, so ensureBrief reuses it and nothing re-reads),
   * proposals still waiting give way to a new one, approved tasks whose grounds are gone are marked (never dropped), then one plan.
   */
  async acceptReview(roomId, logId) {
    const o = this.o;
    const mark = o.store.room(roomId).brief;
    const prev = this.currentBrief(roomId);
    const entry = o.logs.readLog(roomId).find((x) => x.id === logId && x.type === 'brief' && x.review);
    if (!entry || !prev || entry.basis !== prev.id || entry.review.none) throw friendly(t('notes.local.flowRun.staleBrief'), 'stale_review');
    o.store.setRoom(roomId, { brief: { ...mark, logId: entry.id, at: entry.at, confirm: 'ok', reuse: true } });
    const pool = [entry.text, ...(entry.sourceTexts || []).map((x) => x.text)].join('\n').replace(/\s+/g, ' ');
    const staleTasks = [];
    for (const p of o.logs.readLog(roomId).filter((x) => x.type === 'plan' && x.status === 'approved' && Array.isArray(x.items))) {
      let changed = false;
      const items = p.items.map((i) => {
        const quote = String(i?.sourceQuote || '').replace(/\s+/g, ' ').trim();
        if (!quote || i.reviewStale || pool.includes(quote)) return i;
        changed = true;
        staleTasks.push(String(i.title || ''));
        return { ...i, reviewStale: true };
      });
      if (changed) o.emit('log', roomId, o.logs.updateLog(roomId, p.id, { items }));
    }
    for (const p of this.plans(roomId)) if (!p.publishPending) o.emit('log', roomId, o.logs.updateLog(roomId, p.id, { status: 'expired', reason: t('flow.review.staleTask') }));
    this.showReview(roomId, { status: 'accepted', logId: entry.id, staleTasks });
    o.emit('reviewAccepted', roomId, { sections: [...new Set(entry.review.changes.map((c) => c.section))] }); // piece 4 seam: section names only, in memory
    return this.planAfterSave(roomId, () => this.plan(roomId, false, null, { skipPrev: true }));
  }

  /** [닫기] on the review card: the card goes away (its fingerprint stays, so the same picks show it again without a run). */
  dismissReview(roomId) {
    this.o.store.setRoom(roomId, { review: null });
    this.report(roomId);
    return this.state(roomId);
  }

  /** [받은 답으로 다시 검토]: the offer left by a consult answer while auto progress is off. */
  async reviewFromAnswer(roomId) {
    const offer = this.o.store.room(roomId).review?.offer;
    if (!offer || !Number.isSafeInteger(offer.questionId) || !Number.isSafeInteger(offer.decisionMsgId)) throw friendly(t('notes.local.flowRun.staleBrief'), 'stale_review');
    return this.reviewBrief(roomId, { picks: [offer.questionId, offer.decisionMsgId], from: 'consult', decisionId: offer.decisionMsgId });
  }

  /**
   * A consult this person asked got its answer (the decision message, once per decision: handled key v<id>). Gives the piece 4 seam signal
   * consultAnswered(roomId, { stageIndex, deciderRole, n }) in memory only. With auto progress on, one review of the question and its answer
   * (no server write); otherwise only an offer on the card.
   */
  consultAnswered(roomId, { questionId, decisionMsgId, deciderId = null }) {
    const o = this.o;
    const key = `v${decisionMsgId}`;
    if (!Number.isSafeInteger(questionId) || !Number.isSafeInteger(decisionMsgId) || o.handled.has(key)) return Promise.resolve();
    // Only an answer to a consult this Mac sent (the opened decision carries no consult mark: the local record is what says so).
    const entry = o.logs.readLog(roomId).find((x) => x.type === 'consult' && x.messageId === questionId);
    if (!entry) return Promise.resolve();
    o.markHandled(key);
    return this.track((async () => {
      const stillMember = o.roomGuard(roomId);
      if (entry && entry.status !== 'answered') o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, { status: 'answered', decisionMsgId }));
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`).catch(() => null);
      if (!stillMember()) return;
      const question = (snap?.messages || []).find((m) => m.id === questionId);
      const stageId = entry?.stageId || question?.meta?.consult?.stageId || '';
      const decider = (snap?.members || []).find((m) => m.userId === deciderId);
      o.emit('consultAnswered', roomId, { stageIndex: (snap?.room?.stages || []).findIndex((st) => st.id === stageId), deciderRole: String(decider?.role || ''), n: entry?.options?.length || question?.meta?.consult?.options?.length || 0 });
      const offer = () => {
        o.store.setRoom(roomId, { review: { ...(o.store.room(roomId).review || {}), offer: { questionId, decisionMsgId } } });
        this.report(roomId);
      };
      if (!this.auto(roomId) || !this.allowsBackgroundPlan(roomId)) return offer();
      // A review that did not run through (failed, or an error) keeps the offer, so the person can still click it; the key above keeps
      // the automatic run to this one try.
      try {
        const r = await this.reviewBrief(roomId, { picks: [questionId, decisionMsgId], from: 'consult', decisionId: decisionMsgId });
        if (stillMember() && r?.status === 'failed') offer();
      } catch (e) {
        if (stillMember() && e?.code !== 'session_changed') offer();
      }
    })());
  }

  /**
   * After a reconnect (or an app start): answers to this Mac's sent consults that came while it was away. A chosen decision by the
   * addressee is looked up from the question onward (the snapshot's decisions have no question number) and handled like a live one, once.
   */
  async catchUpConsults(roomId) {
    const o = this.o;
    const sent = o.logs.readLog(roomId).filter((e) => e.type === 'consult' && e.status === 'sent' && Number.isSafeInteger(e.messageId));
    if (!sent.length) return;
    const stillMember = o.roomGuard(roomId);
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) return;
    const chosen = (snap.decisions || []).filter((d) => d?.outcome === 'chosen');
    for (const e of sent) {
      if (!chosen.some((d) => d.decidedBy === e.to)) continue; // the addressee has not answered anything here
      const found = (list) => (list || []).find((m) => m?.kind === 'decision' && m.meta?.outcome === 'chosen' && m.meta?.questionId === e.messageId && m.authorId !== o.me.id);
      let m = found(snap.messages);
      for (let after = e.messageId, page = 0; !m && page < CATCH_UP_PAGES; page++) {
        const out = await o.conn.api('GET', `/api/rooms/${roomId}?after=${after}&limit=120`);
        if (!stillMember()) return;
        const list = out?.messages || [];
        m = found(list);
        if (!list.length || !out.hasNewer) break;
        after = list.at(-1).id;
      }
      // Not awaited, like the live path: the review may take long, and sync() must not wait for it (consultAnswered tracks and catches it).
      if (m) void this.consultAnswered(roomId, { questionId: e.messageId, decisionMsgId: m.id, deciderId: m.authorId }).catch(() => {});
    }
  }

  /**
   * A consult draft from an AI answer (brief, plan, work or review): the json consult block, else the [협의] text block. Quotes are checked
   * against the sources (M# only against the re-fetched picks), the addressee is the stage's decider (an AI-named other person only makes a
   * hint). The draft stays in this Mac's log; nothing is sent. → the entry, or null.
   */
  consultDraftFrom(roomId, raw, { kind = '', stageId = '', snap, chat = [], sourceTexts = [], taskId = null, logId = null } = {}) {
    const o = this.o;
    try {
      if (!snap?.room || !stageId) return null;
      const d = consultDraft(jsonBlocks(raw).find((j) => j.consult) || null, raw);
      const c = d ? cleanConsult({ ...d, stageId }) : null;
      if (!c) return null;
      // the same consult of this stage is not drafted again while it is open, sent to me ("@나"), or answered
      if (o.logs.readLog(roomId).some((e) => e.type === 'consult' && (['draft', 'sent', 'self', 'answered'].includes(e.status) || !!e.answer) && e.stageId === stageId && e.issue === c.issue)) return null;
      const quotes = checkReviewQuotes([{ quotes: c.quotes }], { chat, room: snap.room, sourceTexts, quoteGrounds })[0].quotes;
      const members = (snap.members || []).filter((m) => m && !m.disabled && Number.isSafeInteger(m.userId));
      const hits = members.filter((m) => nameKey(m.name) === nameKey(d.to));
      const named = hits.length === 1 ? hits[0].userId : null;
      const direction = this.directionFor(snap) || briefDraft(this.currentBrief(roomId), snap.room.directionRev) || null;
      const target = consultTarget({ direction, stages: snap.room.stages || [], members, stageId, named, meId: o.me.id });
      const entry = o.logs.appendLog(roomId, {
        type: 'consult', status: 'draft', origin: kind, stageId, issue: c.issue, why: c.why, options: c.options, quotes,
        namedName: oneLineName(d.to, 80), named, to: target.userId, hint: target.hint, emptySeat: !!target.emptySeat, solo: !!target.solo, self: !!target.self,
        ...(taskId != null ? { taskId } : {}), ...(logId ? { reviewLogId: logId } : {}),
      });
      o.emit('log', roomId, entry);
      o.emit('flowReview', roomId, { kind: 'consult', entry, roomTitle: snap.room.title });
      this.report(roomId);
      return entry;
    } catch (e) {
      appLog.warn('flow', 'consult draft skipped', e);
      return null;
    }
  }

  // Posts one consult question (a person's own, single target, needs a decision). The options travel sealed in consult; the server sees v and n only.
  async postConsult(roomId, consult, to, dueAt) {
    const out = await this.o.conn.api('POST', `/api/rooms/${roomId}/messages`, {
      kind: 'question', asAi: false, body: consultBody(consult), targetUserId: to, consult, meta: { needsDecision: true, ...(dueAt ? { dueAt } : {}) },
    });
    return out?.messages?.[0] || null;
  }

  // The addressee for a send: an active member other than me (a draft with an empty seat needs one picked).
  consultTo(snap, to) {
    const ok = Number.isSafeInteger(to) && to !== this.o.me.id && (snap.members || []).some((m) => m && m.userId === to && !m.disabled);
    if (!ok) throw friendly(t('flow.consult.emptySeat'), 'empty_seat');
    return to;
  }

  /**
   * [보내기] on a consult draft (a click only). to: the member picked (default: the draft's decider), dueAt: ISO or null, edits:
   * { issue?, why?, options?, noGroundsShown? }. A draft whose quotes were all dropped is sent only once the screen showed flow.consult.noGrounds.
   * A solo channel never posts it: it goes to this person's own "@나" list. A draft whose stage decider is only me (self) takes the same
   * path unless another member was picked. → flow state
   */
  sendConsult(roomId, draftId, { to = null, dueAt = null, edits = {} } = {}) {
    return this.once(`consult:${draftId}`, async () => {
      const o = this.o;
      const stillMember = o.roomGuard(roomId);
      const entry = o.logs.readLog(roomId).find((x) => x.id === draftId && x.type === 'consult');
      if (!entry || entry.status !== 'draft') throw friendly(t('flow.consult.closed'), 'stale_consult');
      const e = edits && typeof edits === 'object' ? edits : {};
      const consult = cleanConsult({ issue: e.issue ?? entry.issue, why: e.why ?? entry.why, options: Array.isArray(e.options) ? e.options : entry.options, quotes: entry.quotes, stageId: entry.stageId });
      if (!consult) throw friendly(t('errors.bad_consult'), 'bad_consult');
      if (!consult.quotes.length && e.noGroundsShown !== true) throw friendly(t('flow.consult.noGrounds'), 'no_grounds');
      const due = dueAt == null || dueAt === '' ? null : Number.isFinite(Date.parse(dueAt)) ? new Date(Date.parse(dueAt)).toISOString() : undefined;
      if (due === undefined) throw friendly(t('errors.bad_consult'), 'bad_consult');
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
      if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
      const update = (patch) => o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, patch));
      // M2: who decides is checked again now (the direction or the members may have changed since the draft). A card that showed "to me" (self)
      // but now has another decider, or the other way round, is refreshed and nothing goes out: the person sees the new addressee first.
      const solo = soloOf(snap.members);
      if (!solo && !Number.isSafeInteger(to)) {
        const members = (snap.members || []).filter((m) => m && !m.disabled && Number.isSafeInteger(m.userId));
        const direction = this.directionFor(snap) || briefDraft(this.currentBrief(roomId), snap.room?.directionRev) || null;
        const now = consultTarget({ direction, stages: snap.room?.stages || [], members, stageId: entry.stageId, named: entry.named ?? null, meId: o.me.id });
        if (!!now.self !== (entry.self === true)) {
          update({ to: now.userId, hint: now.hint, emptySeat: !!now.emptySeat, solo: !!now.solo, self: !!now.self });
          this.report(roomId);
          throw friendly(t('flow.consult.changed'), 'consult_changed');
        }
      }
      if (solo || (entry.self === true && !entry.emptySeat && !Number.isSafeInteger(to))) {
        // Solo (or self: I am the stage's only decider): nobody else to ask. It joins my own "@나" question list (the same card as a solo work
        // question): a consult from a task joins that task's list; one without a to-do (brief, plan, review, or its to-do is gone) gets its own entry.
        const task = entry.taskId != null ? (snap.tasks || []).find((x) => x.id === entry.taskId && x.ownerId === o.me.id && !x.locked) : null;
        const questions = [{ toName: t('flow.panel.me'), text: consultBody(consult) }];
        const saved = o.logs.appendLog(roomId, task
          ? { type: 'result', taskId: task.id, stageId: task.stageId, stageSeq: task.stageSeq || 0, title: task.title, ...(Number.isSafeInteger(task.revision) ? { revision: task.revision } : {}),
            outcome: 'ask', share: '', questions, notes: [], status: 'pending', consultId: entry.id, text: t('notes.local.flowRun.askSelf', { title: short(task.title) }) }
          : { type: 'result', taskId: null, stageId: entry.stageId, stageSeq: Number(snap.room?.stageSeq) || 0, title: consult.issue,
            outcome: 'ask', share: consult.why, questions, notes: [], status: 'pending', consultId: entry.id, text: t('notes.local.flowRun.askSelfConsult', { title: short(consult.issue) }) });
        o.emit('log', roomId, saved);
        o.emit('flowReview', roomId, { kind: 'result', entry: saved, roomTitle: snap.room.title });
        update({ status: 'self', issue: consult.issue, why: consult.why, options: consult.options });
        this.report(roomId);
        return this.state(roomId);
      }
      const target = this.consultTo(snap, Number.isSafeInteger(to) ? to : entry.to);
      const m = await this.postConsult(roomId, consult, target, due);
      if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
      update({ status: 'sent', messageId: m?.id ?? null, to: target, dueAt: due, issue: consult.issue, why: consult.why, options: consult.options, sentAt: new Date().toISOString() });
      this.report(roomId);
      return this.state(roomId);
    });
  }

  /** [버리기] on a consult draft: it is never sent. */
  discardConsult(roomId, draftId) {
    const o = this.o;
    const entry = o.logs.readLog(roomId).find((x) => x.id === draftId && x.type === 'consult');
    if (!entry || entry.status !== 'draft') throw friendly(t('flow.consult.closed'), 'stale_consult');
    o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, { status: 'discarded' }));
    this.report(roomId);
    return this.state(roomId);
  }

  /**
   * The addressee's own click: choice A|B|C|other ('other' needs a note) on the question rev they saw (rev, required). The server checks
   * the target (403 consult_not_target), one answer (409 decided) and the rev (409 question_changed: the screen shows the new options).
   */
  async answerConsult(roomId, qid, { choice, note = '', files = [], rev } = {}) {
    const text = String(note || '').trim().slice(0, 500);
    if (!Number.isSafeInteger(qid) || !Number.isSafeInteger(rev) || rev < 0 || !CONSULT_CHOICES.includes(choice) || (choice === 'other' && !text)) throw friendly(t('errors.bad_consult'), 'bad_consult');
    const ids = Array.isArray(files) ? files.map(String) : [];
    const out = await this.o.conn.api('POST', `/api/rooms/${roomId}/consults/${qid}/answer`, { choice, note: text, expectedRev: rev, ...(ids.length ? { files: ids } : {}) });
    return { ok: true, decisionId: out?.decision?.id ?? null };
  }

  /**
   * [다른 사람에게 다시 묻기] (the asker's click): close first. A 409 decided means the answer (or another close) won: nothing new is sent.
   * Only after the close succeeded does a new consult with the same content go to `to`. → { answered, closed?, questionId? }
   */
  reaskConsult(roomId, qid, to) {
    // One re-ask per question at a time: a second click while the first is posting would otherwise see "closed by me" and post again.
    return this.once(`reask:${qid}`, () => this.reaskOnce(roomId, qid, to));
  }

  async reaskOnce(roomId, qid, to) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const gone = () => friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) throw gone();
    const target = this.consultTo(snap, to);
    const entry = o.logs.readLog(roomId).find((x) => x.type === 'consult' && x.messageId === qid);
    let consult = entry ? cleanConsult(entry) : null;
    if (!consult) {
      const { message } = await o.conn.api('GET', `/api/rooms/${roomId}/messages/${qid}`);
      consult = message?.authorId === o.me.id ? cleanConsult(message.meta?.consult) : null;
    }
    if (!consult) throw friendly(t('errors.bad_consult'), 'bad_consult');
    const reasked = () => o.logs.readLog(roomId).some((x) => x.type === 'consult' && x.reaskedFrom === qid);
    try {
      await o.conn.api('POST', `/api/rooms/${roomId}/consults/${qid}/close`, {});
    } catch (e) {
      if (e?.code !== 'decided') throw e;
      const won = e.detail?.decision;
      const closed = won?.outcome === 'closed';
      // This Mac closed it on an earlier click but the new consult did not go out: post it now (no second close is needed).
      if (!(closed && won.decidedBy === o.me.id && !reasked())) {
        if (entry && !closed) o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, { status: 'answered' }));
        this.report(roomId);
        return closed ? { answered: false, closed: true } : { answered: true };
      }
    }
    if (!stillMember()) throw gone();
    // Until the new consult is out the old card stays 'sent' with reaskPending, so the next click can finish the re-ask.
    if (entry && !entry.closedAt) o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, { closedAt: new Date().toISOString() }));
    const m = await this.postConsult(roomId, consult, target, null);
    if (!stillMember()) throw gone();
    if (entry) o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, { status: 'closed' }));
    o.emit('log', roomId, o.logs.appendLog(roomId, {
      type: 'consult', status: 'sent', origin: 'reask', stageId: consult.stageId || entry?.stageId || '', issue: consult.issue, why: consult.why, options: consult.options, quotes: consult.quotes,
      to: target, messageId: m?.id ?? null, reaskedFrom: qid, ...(entry?.taskId != null ? { taskId: entry.taskId } : {}), sentAt: new Date().toISOString(),
    }));
    this.report(roomId);
    return { answered: false, questionId: m?.id ?? null };
  }

  /** 담당자가 [시작]하기를 기다리는 할 일 [{ taskId, title, stageId, why: 'new'|'answers'|'resume' }](방을 마지막으로 확인한 때의 것). */
  incoming(roomId) {
    return this.arrived.get(roomId) || [];
  }

  /**
   * 도착한 할 일 목록을 바꿔요. 목록에 새로 들어온 것만 한 번 알려요(macOS 알림·폰 푸시, flowIncoming).
   * 담당자가 [시작]한 일이 실패해 바로 돌아온 것은 알리지 않아요(quiet: 화면 줄로만 다시 보임).
   */
  setIncoming(roomId, list, roomTitle = '') {
    const before = this.incoming(roomId);
    const keyOf = (x) => `${x.taskId}:${x.why}:${x.arrival ?? ''}`;
    const prev = new Set(before.map(keyOf));
    const quiet = this.quiet.get(roomId);
    const told = this.told.get(roomId) || new Set();
    const fresh = list.filter((x) => !prev.has(keyOf(x)) && quiet !== x.taskId && !told.has(keyOf(x)));
    if (fresh.length) this.told.set(roomId, new Set([...told, ...fresh.map(keyOf)].slice(-200)));
    if (list.some((x) => x.taskId === quiet)) this.quiet.delete(roomId);
    if (JSON.stringify(before) !== JSON.stringify(list)) {
      if (list.length) this.arrived.set(roomId, list); else this.arrived.delete(roomId);
    }
    for (const x of fresh) this.o.emit('flowIncoming', roomId, { taskId: x.taskId, title: x.title, why: x.why, roomTitle });
    this.o.workspaceWaiting?.(roomId);
  }

  /** 남이 맡긴 승인 전 할 일 [{ id, stageId, title, note, from, fromName, at }](방을 마지막으로 읽은 때의 것). */
  assigned(roomId) {
    return this.given.get(roomId) || [];
  }

  /** 이번 실행에서 상태를 알린 방들의 지금 상태(화면이 늦게 구독해도 놓치지 않게). */
  states() {
    return [...this.shown.keys()].map((roomId) => ({ roomId, state: this.state(roomId) }));
  }

  // 흐름 상태를 방 서버(다른 구성원의 화면)와 내 화면에 알립니다. 바뀐 것만 보냅니다.
  report(roomId) {
    const s = this.state(roomId);
    // 내 AI가 이 방의 흐름에 참여하는지(켜짐·꺼짐·정하지 않음)도 함께 알립니다. 참여하지 않는 사람은 다른 구성원이 "AI의 응답"을 기다리지 않습니다.
    // 알리지 않은 방은 서버가 참여하는 것으로 봅니다(그래서 '켜짐'뿐이면 보내지 않음).
    const auto = !this.allowsBackgroundPlan(roomId) ? 'off' : s.auto ? 'on' : s.autoSet ? 'off' : 'unset';
    // [시작] 대기(start_wait)는 그 값을 아는 서버(features.flowStart)에만 보내요. 옛 서버는 모르는 값이 든 알림을 통째로 버려 전의 상태가 남으니 빈 값으로 보내요.
    const flow = s.flow === 'start_wait' && this.o.me?.features?.flowStart !== true ? '' : s.flow;
    const arrival = flow === 'start_wait' ? String(s.arrival || '').slice(0, 80) : '';
    const text = `${flow}:${flow ? s.taskId ?? '' : ''}:${auto}${arrival ? `:${arrival}` : ''}`;
    if ((this.sent.get(roomId) || '::on') !== text && this.o.conn.connected) {
      this.sent.set(roomId, text);
      this.o.conn.send({ type: 'flow_status', roomId, flow, ...(s.taskId && flow ? { taskId: s.taskId } : {}), ...(arrival ? { arrival } : {}), auto });
    }
    // 이어 볼 것이 남은 방은 표시해 둡니다(다시 연결될 때 "내 차례" 목록에 없어도 훑게).
    const l = this.local(roomId);
    const live = !!(s.running || this.plans(roomId).length || s.results.length || (l.mine || []).length || Object.keys(l.wait || {}).length);
    if (!!l.live !== live) this.setLocal(roomId, { live });
    const sig = JSON.stringify([s.auto, s.autoSet, s.flow, s.taskId, s.running, s.plans.map((p) => [p.id, !!p.publishPending, p.reason]),
      s.results.map((r) => [r.id, !!r.publishPending, r.reason, r.basis?.stamp]), s.assigned.map((a) => [a.id, a.revision, a.at]),
      s.answers.map((a) => a.id), s.deferredPlan?.id, s.deferredPlan?.conditionAnswers, s.held, s.ready, s.wsReady, s.noFolder, s.planFailed, s.planFailedWhy, s.paused?.until || 0,
      s.brief?.id, s.brief?.confirm, s.brief?.corrections?.length, s.brief?.solo, !!s.brief?.draft, s.incoming.map((x) => [x.taskId, x.why, x.title]), s.byRepeats, s.lineHeld, s.noted, s.confirming, s.queued,
      s.direction.rev, s.direction.status, s.direction.mine, s.direction.draft?.id, s.direction.diff?.length, s.direction.locked,
      s.review?.status, s.review?.logId, s.review?.offer?.decisionMsgId, s.review?.staleTasks?.length, s.consults.map((c) => [c.id, c.status, c.to, c.overdue]), Object.keys(s.consultOpinions),
      s.myStyle?.ask?.id ?? null, s.myStyle?.applied, s.myStyle?.muted]);
    if (this.shown.get(roomId) !== sig) {
      this.shown.set(roomId, sig);
      this.o.emit('flow', roomId, s);
    }
    return s;
  }

  // ---------- AI 사용 한도에 걸렸을 때: 실패로 세지 않고, 풀리는 때(모르면 30분 뒤)에 한 번 다시 해 봅니다.

  /** 지금 한도로 멈춰 있으면 { until, when }, 아니면 null(때가 지났으면 표시를 지움). */
  pausedNow(roomId) {
    const p = this.local(roomId).paused;
    if (!p) return null;
    if (Date.now() < p.until) return p;
    this.setLocal(roomId, { paused: null });
    this.o.reportStatus?.(roomId);
    return null;
  }
  pause(roomId, e) {
    const until = Number(e?.limitUntil) > Date.now() ? Number(e.limitUntil) : Date.now() + this.limitRetryMs;
    this.setLocal(roomId, { paused: { until, when: String(e?.limitWhen || '') } });
    this.o.reportStatus?.(roomId); // 다른 구성원의 화면에도 "사용 한도로 멈췄어요"가 보이게
    this.resumeAt(roomId, until);
  }
  resumeAt(roomId, until) {
    clearTimeout(this.pauses.get(roomId));
    const epoch = this.o.epoch;
    const timer = setTimeout(() => {
      this.pauses.delete(roomId);
      if (epoch === this.o.epoch) this.schedule(roomId);
    }, Math.max(0, until - Date.now()) + 50);
    timer.unref?.();
    this.pauses.set(roomId, timer);
  }

  /** 흐름 상태를 이미 알린 방이면 지금 값으로 다시 알립니다(확인 대기 중인 답이 생기거나 없어졌을 때). */
  touch(roomId) {
    if (this.shown.has(roomId)) this.report(roomId);
  }

  // ---------- 언제 확인하나

  track(promise) {
    this.inflight.add(promise);
    promise.finally(() => this.inflight.delete(promise)).catch(() => {});
    return promise;
  }
  /** 예약된 확인과 도는 일이 모두 끝날 때까지 기다립니다. */
  async idle() {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  /** 이 방을 곧 확인합니다(잇달아 불러도 한 번으로 모음). */
  schedule(roomId) {
    if (!this.o.me || this.timers.has(roomId) || this.o.roomUnavailable(roomId)) return; // 삭제된 방은 다시 확인하지 않습니다.
    const epoch = this.o.epoch;
    this.track(new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.timers.delete(roomId);
        if (epoch !== this.o.epoch) return resolve();
        this.check(roomId).then(() => this.runQueued(roomId)).finally(resolve);
      }, this.delay);
      this.timers.set(roomId, { timer, resolve });
    }));
  }

  // 기다리는 시간이 끝나는 때에 한 번 더 확인합니다(응답 없는 사람을 더 기다리지 않고 넘길지 묻게).
  // now: 방 서버의 지금 시각(at 과 같은 시계). 이 Mac 의 시계가 어긋나 있어도 남은 시간만큼만 기다립니다.
  scheduleAt(roomId, at, now = Date.now()) {
    clearTimeout(this.later.get(roomId));
    this.later.delete(roomId);
    if (!at) return;
    const epoch = this.o.epoch;
    const timer = setTimeout(() => {
      this.later.delete(roomId);
      if (epoch === this.o.epoch) this.schedule(roomId);
    }, Math.max(0, at - now) + 20);
    timer.unref?.();
    this.later.set(roomId, timer);
  }

  /** 로그아웃·로그인 만료: 예약을 지우고 기억을 비웁니다(도는 작업은 조정부가 멈춥니다). */
  stop() {
    for (const { timer, resolve } of this.timers.values()) {
      clearTimeout(timer);
      resolve();
    }
    for (const timer of this.later.values()) clearTimeout(timer);
    for (const timer of this.pauses.values()) clearTimeout(timer);
    for (const timer of this.turns.values()) clearTimeout(timer);
    this.turns.clear();
    this.pauses.clear();
    for (const ask of this.open.values()) ask.abort.abort();
    for (const card of this.cards.values()) card.abort.abort(); // 로그아웃·앱 종료: 떠 있는 확인 카드를 거둬요(시작하지 않음)
    this.cards.clear();
    this.arrived.clear();
    this.taskNames.clear();
    this.startable.clear();
    this.quiet.clear();
    this.queued.clear(); // 저장한 줄은 그대로 둬요: 다시 켜면 이어 기다려요(로그아웃·계정 바꾸기는 그 앞에서 forgetLines 가 지움)
    this.loaded.clear();
    this.revs.clear();
    this.lineOff = true;
    this.starting.clear();
    this.told.clear();
    for (const [roomId] of this.gen) this.gen.set(roomId, (this.gen.get(roomId) || 0) + 1);
    this.stopped = (this.stopped || 0) + 1; // 로그아웃·앱 종료: 그 전에 시작한 [시작]은 모두 멈춤
    this.timers.clear();
    this.later.clear();
    this.open.clear();
    this.dirty.clear();
    this.active.clear();
    this.sent.clear();
    this.shown.clear();
    this.asking.clear();
    this.waiting.clear();
    this.resolving.clear();
    this.joining.clear();
    this.joinOpen.clear();
    this.unshown.clear();
    this.missed.clear();
    this.swept.clear();
    this.titles.clear();
    this.seen.clear();
    this.seenAuto.clear();
    this.offRooms.clear();
    this.plain.clear();
    // the channel direction and my style marks belong to this account: the next account on this Mac starts without them
    this.dirs.clear();
    this.drafts.clear();
    this.agreedRevs.clear();
    this.applied.clear();
    this.quitPlans.clear();
  }

  /** 로그인함: 저장한 줄을 다시 읽고 적어요(stop 이 멈춤) */
  signedIn() { this.lineOff = false; }

  /** 삭제된 방: 그 방의 예약·확인 창·기억을 지웁니다(도는 작업은 조정부가 멈춥니다). 다른 방은 그대로입니다. */
  dropRoom(roomId) {
    const pending = this.timers.get(roomId);
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve();
    }
    for (const timers of [this.later, this.pauses, this.turns]) clearTimeout(timers.get(roomId));
    this.open.get(roomId)?.abort.abort();
    const active = this.active.get(roomId);
    if (active) active.cancelled = true; // 줄 서 있던 흐름 작업은 시작하지 않습니다.
    this.cards.get(roomId)?.abort.abort(); // 방에서 나감·방 삭제: 떠 있는 확인 카드를 거둬요
    for (const byRoom of [this.cards, this.lastRow, this.arrived, this.taskNames, this.startable, this.quiet, this.queued, this.revs, this.told, this.timers, this.later, this.pauses, this.turns, this.open, this.active, this.sent, this.shown, this.waiting, this.swept, this.titles, this.given, this.seen, this.seenAuto, this.checking, this.dirs, this.drafts, this.agreedRevs, this.applied]) byRoom.delete(roomId);
    for (const rooms of [this.dirty, this.joinOpen, this.unshown, this.missed, this.offRooms, this.plain]) rooms.delete(roomId);
    this.forgetLine(roomId);
    // [시작] 처리 중 표시(starting)는 지우지 않고(그 [시작]이 finally 에서 풀어요) 세대만 올려, 처리 중이던 [시작]이 카드를 띄우거나 줄에 서지 않게 해요.
    this.gen.set(roomId, (this.gen.get(roomId) || 0) + 1);
    for (const marks of [this.asking, this.joining]) for (const mark of [...marks]) if (String(mark).startsWith(`${roomId}:`)) marks.delete(mark);
  }

  /** 새로 붙은 연결에는 흐름 상태를 처음부터 다시 알립니다. */
  reconnected() {
    this.sent.clear();
  }

  /** 구성원의 앱이 접속했거나 작업 흐름을 지원한다고 알렸을 때: 그 사람이 있는 방의 조건(기다릴 사람·열리는 때)을 다시 봅니다. */
  presence(userId) {
    for (const [roomId, seen] of this.seen) if (seen.has(userId)) this.schedule(roomId);
  }

  /** 확인 창을 띄울 수 있게 됐을 때(화면이 준비됨): 창을 띄우지 못해 묻지 못한 방을 다시 확인합니다. */
  confirmReady() {
    for (const roomId of this.unshown) this.schedule(roomId);
    this.unshown.clear();
  }

  /**
   * 가끔(1분마다) 부르는 안전망: 이벤트를 놓쳤어도 멈춰 있지 않게, 내 차례·넘길 차례인 방과 이 Mac 에 이어 볼 것이 남은 방을 다시 확인합니다.
   * 방 서버에는 "내 차례"를 한 번만 묻고, 한 번에 보는 방 수에 상한을 둡니다. 도는 작업이 있는 방은 끝날 때 스스로 다시 확인하므로 뺍니다.
   */
  async sweep() {
    const o = this.o;
    if (!o.me) return;
    this.remind();
    if (!o.conn.connected) return;
    const epoch = o.epoch;
    const turn = await o.conn.api('GET', '/api/my-turn').catch(() => null);
    if (epoch !== o.epoch) return;
    // 방을 통째로 다시 읽는 것은 "내 차례" 줄이 지난번과 달라진 방만(할 일 수·단계·방이 바뀐 때가 줄에 실려 있음).
    // 시간이 되면 열릴 예정인 줄(pending)은 뺍니다: 그 방은 걸어 둔 타이머가 그때 다시 확인합니다.
    // 내 AI 참여를 꺼 둔 방은 넘길 차례만 봅니다(내 AI가 스스로 할 일이 없음).
    const rows = new Map();
    for (const x of turn?.stages || []) if (o.store.room(x.roomId).flowAuto !== false) rows.set(x.roomId, [...(rows.get(x.roomId) || []), x]);
    for (const x of (turn?.advances || []).filter((a) => !a.pending)) rows.set(x.roomId, [...(rows.get(x.roomId) || []), x]);
    const ids = new Set([...this.unshown, ...this.missed]);
    const seen = new Map();
    for (const [roomId, list] of rows) {
      const sig = JSON.stringify(list.map(({ roomTitle, spaceName, ...rest }) => rest));
      seen.set(roomId, sig);
      if (this.swept.get(roomId) !== sig) ids.add(roomId);
    }
    if (turn) this.swept = seen;
    for (const roomId of [...ids].filter((id) => !this.active.has(id) && !this.plain.has(id)).slice(0, SWEEP_ROOMS_MAX)) this.schedule(roomId);
  }

  // 확인 대기 중인 제안·결과가 오래(remindMs) 남아 있으면 그 사람에게 한 번 더 알립니다(방마다 한 번에 하나, 기록마다 한 번만).
  remind(now = Date.now()) {
    for (const roomId of this.shown.keys()) {
      const old = [...this.plans(roomId), ...this.results(roomId)].filter((e) => !e.reminded && now - new Date(e.at).getTime() >= this.remindMs);
      if (!old.length) continue;
      for (const e of old) this.o.logs.updateLog(roomId, e.id, { reminded: true });
      this.o.emit('flowRemind', roomId, { roomTitle: this.titles.get(roomId) || '', count: old.length });
    }
  }

  /** 화면이 방 정보를 읽었을 때: 흐름이 없는 것으로 본 방이 아니면 곧 확인합니다. */
  opened(roomId) {
    if (!this.plain.has(roomId)) this.schedule(roomId);
  }

  onEvent(roomId, event, m) {
    // direction.changed: the old server's name for the same event (whole room). Remove once every server sends direction.updated.
    if (event === 'direction.updated' || event === 'direction.changed') return this.directionChanged(roomId, m, { event: true }); // never re-runs the brief or bumps anything
    if (event === 'room.changed' || event === 'member.changed') this.plain.delete(roomId);
    if (event === 'room.changed' || event === 'tasks.changed' || event === 'passes.changed') return this.schedule(roomId);
    if (event === 'member.changed') {
      if (m?.left === this.o.me?.id) {
        this.waiting.delete(roomId);
        this.sent.delete(roomId);
        return;
      }
      if (m?.member?.userId === this.o.me?.id) this.sent.set(roomId, '?'); // 서버가 이 방의 내 상태를 잊었을 수 있음: 다음에 지금 값을 다시 알립니다.
      return this.schedule(roomId);
    }
    // 누가 응답할 수 있는지(AI가 켜져 있는지)와 누가 일하는 중인지는 넘기기 물음의 조건입니다. 켜짐·꺼짐, 일하는 중·아님이 바뀔 때만 다시 봅니다.
    if (event === 'member.status' && this.seen.has(roomId)) {
      const seen = this.seen.get(roomId);
      const was = seen.get(m?.userId);
      seen.set(m?.userId, m?.aiStatus);
      if ((was === 'offline') !== (m?.aiStatus === 'offline')) this.schedule(roomId);
      return;
    }
    if (event === 'member.flow' && this.seen.has(roomId) && m?.userId !== this.o.me?.id) {
      // 일을 마쳤거나(flow 가 빔), 내 AI 참여 값이 바뀌었을 때
      const autos = this.seenAuto.get(roomId) || new Map();
      const was = autos.get(m?.userId) || '';
      autos.set(m?.userId, m?.flowAuto || '');
      this.seenAuto.set(roomId, autos);
      // 넘기기 물음이 떠 있으면 누가 일을 시작한 것도 봅니다(담당자가 움직이면 열렸던 권한이 닫혀 창을 거둠).
      if (!m?.flow || was !== (m?.flowAuto || '') || this.open.has(roomId) || this.turns.has(roomId)) this.schedule(roomId);
      return;
    }
    // 내 할 일이 기다리는 질문에 무엇인가 달렸는지(답인지는 확인할 때 질문받은 사람을 보고 가립니다)
    if ((event === 'message.created' || event === 'message.updated') && this.waiting.get(roomId)?.has(m?.kind === 'question' ? m.id : repliedQuestion(m))) this.schedule(roomId);
  }

  /** 이 방의 흐름을 한 번 확인합니다. 도는 중에 또 부르면 끝난 뒤 한 번 더 봅니다. */
  check(roomId) {
    const stillMember = this.o.roomGuard(roomId);
    if (!stillMember()) return Promise.resolve();
    if (this.checking.has(roomId)) {
      this.dirty.add(roomId);
      return this.checking.get(roomId);
    }
    const run = (async () => {
      do {
        this.dirty.delete(roomId);
        this.missed.delete(roomId);
        await this.checkOnce(roomId).catch(() => { if (stillMember()) this.missed.add(roomId); });
      } while (stillMember() && this.dirty.has(roomId));
    })().finally(() => { if (this.checking.get(roomId) === run) this.checking.delete(roomId); });
    this.checking.set(roomId, run);
    return this.track(run);
  }

  async checkOnce(roomId) {
    const o = this.o;
    if (!o.me) return;
    const stillMember = o.roomGuard(roomId);
    const meId = o.me.id;
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) return;
    // [시작]을 기다리는 할 일(3a-2): 이번 확인에서 정한 목록으로 바꾸고 상태를 알려요(아래의 끝마다 부름)
    const settle = (list = []) => { this.setIncoming(roomId, list, snap?.room?.title || ''); return void this.report(roomId); };
    if (!snap?.room || !snap.me) { this.setIncoming(roomId, []); return void this.plain.add(roomId); } // 이 방의 구성원이 아니거나 기능 개발 방이 아님
    this.taskNames.set(roomId, new Map((snap.tasks || []).filter((x) => x.ownerId === meId).map((x) => [x.id, { title: x.title, stageId: x.stageId }])));
    this.revs.set(roomId, new Map((snap.tasks || []).map((x) => [x.id, { rev: x.revision ?? null, status: x.status }])));
    this.loadLine(roomId);
    this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers);
    const cur = snap.room.archived ? null : currentStage(snap.room);
    // 되풀이 때문에 시작하지 않은 할 일: 이 단계에서 다시 [시작]할 수 없게 되면(끝남·넘어감·단계가 바뀜) 줄에서 빼요.
    // 저절로 이어 하기를 끈 채널(room.flow)에서는 사람이 건 것만 남겨요(S2A-20). 진행 단계를 껐다 켜는 사이에는 그대로 두고 보이지만 않아요(state)
    const asked = [...(this.local(roomId).askedRepeats || []), ...(this.local(roomId).lineHeld || []).map((x) => x.taskId)];
    if (snap.room.kind === 'feature') this.dropHeld(roomId, (id) => !(cur && (snap.room.flow || asked.includes(id)) && (snap.tasks || []).some((x) => x.id === id && x.ownerId === meId && !x.locked && !['done', 'dropped'].includes(x.status)
      && x.stageId === cur.stage.id && (Number(x.stageSeq) || 0) === (Number(snap.room.stageSeq) || 0))));
    if (snap.room.kind !== 'feature') { this.stagesOff(roomId); return void this.plain.add(roomId); }
    this.offRooms.delete(roomId);
    const waitingPlan = deferredPlan(o.logs, roomId, this.local(roomId).deferredPlanId);
    if (waitingPlan && this.expiredPlan(waitingPlan, snap.room, cur)) this.setLocal(roomId, { deferredPlanId:null });
    for (const entry of this.plans(roomId)) {
      const expired = !entry.publishPending && this.expiredPlan(entry, snap.room, cur);
      if (expired) o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, { status:'expired', reason:expired.message, code:expired.code }));
    }
    // 지침·링크·단계 방문·담당이 바뀌어 지난 기준 문서는 자료 상태·요약 확인에 보이지 않게 지웁니다(다음 조사에서 새로 만듦).
    const mark = o.store.room(roomId).brief;
    if (mark && !this.active.has(roomId) && (!cur || mark.hash !== flowHash(snap.room) || mark.key !== visitKey(cur.stage.id, snap.room.stageSeq) || (mark.revision ?? 0) !== (snap.room.planRevision ?? 0))) {
      o.store.setRoom(roomId, { brief: null });
    }
    // AI를 쓰지 않는 사람도 분담 요청을 확인하고 맡거나 돌려보낼 수 있습니다.
    const nameOf = (id) => (snap.members || []).find((m) => m.userId === id)?.name || t('flow.member');
    const given = cur ? (snap.tasks || []).filter((t) => t.stageId === cur.stage.id && !t.locked && givenTask(t, meId))
      .map((t) => ({ id: t.id, type: 'assigned', stageId: t.stageId, title: t.title, note: t.note || '', from: taskCreator(t), fromName: nameOf(taskCreator(t)), at: t.updatedAt,
        ...(Number.isSafeInteger(t.revision) ? { revision: t.revision } : {}) })) : [];
    if (JSON.stringify(given) !== JSON.stringify(this.assigned(roomId))) this.given.set(roomId, given);
    const seq = Number(snap.room.stageSeq) || 0;
    const tasks = snap.tasks || [];
    // 자동 진행을 꺼 둔 채널(새 채널의 기본)도 [시작]·[지시 더하기]는 같으니, 떠 있는 카드와 남은 지시는 여기서 함께 봐요. 보관한 채널은 해제할 수 있어 지우지 않고 보이지만 않아요
    if (cur) {
      // 확인 카드가 기다리는 할 일이 사라졌거나(취소·판정으로 안 함·끝남) 담당·단계가 바뀌었으면 카드를 거둬요(늦게 눌러도 시작하지 않음)
      const card = this.cards.get(roomId);
      const carded = card ? tasks.find((t) => t.id === card.taskId) : null;
      if (card && (!carded || carded.ownerId !== meId || !['todo', 'doing', 'waiting'].includes(carded.status) || carded.stageId !== cur.stage.id || (Number(carded.stageSeq) || 0) !== seq)) card.abort.abort();
      this.tidyNotes(roomId, tasks, cur, seq);
      // AI 사용 한도로 멈춘 채 앱을 다시 켰으면 풀리는 때를 다시 걸어요(걸어 둔 줄이 그때 이어지게)
      const until = this.pausedNow(roomId)?.until;
      if (until && !this.pauses.has(roomId)) this.resumeAt(roomId, until);
    } else this.startable.set(roomId, new Set());
    // 작업 흐름을 켜지 않은 방에서는 스스로 움직이지 않습니다(조사·작업·넘기기 물음 모두). 단추로 시킨 일의 상태만 알립니다.
    if (!cur || !snap.room.flow) {
      this.withdraw(roomId);
      this.scheduleAt(roomId, 0);
      this.seen.delete(roomId);
      this.seenAuto.delete(roomId);
      return settle();
    }
    this.titles.set(roomId, snap.room.title || '');
    this.seen.set(roomId, new Map((snap.members || []).map((m) => [m.userId, m.aiStatus])));
    this.seenAuto.set(roomId, new Map((snap.members || []).map((m) => [m.userId, m.flowAuto || ''])));
    this.tidy(roomId, tasks, cur, seq);
    this.waiting.set(roomId, new Set(tasks.filter((t) => t.ownerId === meId && t.status === 'waiting').flatMap((t) => [t.questionId, ...((this.local(roomId).wait || {})[t.id]?.qids || [])]).filter(Boolean)));
    // 내 AI가 이 방의 흐름에 참여할지 아직 정하지 않았으면 스스로 돌지 않습니다. 방을 만든 사람은 묻지 않고 참여하고(흐름을 직접 켠 사람도 같음),
    // 그 밖의 사람은 응답할 사람이 됐을 때 한 번 묻습니다. 참여 물음을 먼저 띄워, 넘기기 물음과 겹쳐 뜨지 않게 합니다.
    // 흐름에 AI 로 참여하는지는 작업 공간 에이전트로 봐요(봇이 꺼져도 에이전트 플랫폼이 있으면 참여, G6).
    const agent = this.agentOf(snap, roomId);
    const legacyAuto = this.allowsBackgroundPlan(roomId);
    const undecided = legacyAuto && !!agent && !this.autoSet(roomId) && stageOwnerId(cur.stage, snap.members) !== meId && cur.stage.assignment?.nextId !== meId;
    // 설정 › AI 의 "작업 흐름에 내 AI 자동 참여"(기본 켜짐)면 묻지 않고 참여하고 한 줄 남깁니다. 내 AI 는 제안·작업까지만 하고,
    // 할 일 확정·결과·단계 넘기기는 늘 사람이 승인하므로 참여 자체는 사람의 결정이 아닙니다. 끄면 예전처럼 한 번 묻습니다.
    const responder = undecided && flowBasis(snap.room) && stageResponders(cur.stage, snap.members || [], !cur.next).includes(meId);
    if (undecided && snap.room.createdBy === meId) this.joined(roomId);
    else if (responder && o.prefs?.().flowAutoJoin !== false) {
      this.joined(roomId);
      const note = o.logs.appendLog(roomId, { type: 'session', join: true, text: t('notes.local.flowRun.autoJoined') }); // join: 그 줄의 [그만두기](setAuto 끄기)
      if (note) o.emit('log', roomId, note);
    } else if (responder) this.askJoin(roomId, snap);
    // 단계를 넘길 때가 됐으면 묻습니다(AI를 쓰지 않는 사람도 같음). 답을 기다리지 않고 나머지를 이어 봅니다.
    this.askAdvance(roomId, snap);
    if (!agent) return settle();
    // 참여를 정하지 않았거나 자동 진행을 꺼도 할 일 도착 줄·알림은 그대로예요(자동 진행 스위치는 할 일 제안만 정함).
    const decided = this.autoSet(roomId);
    // 할 일 제안과 할 일 도착([시작]을 기다리는 줄) 모두 작업 공간 에이전트의 플랫폼 준비로 봐요(R2, 4단계 검토 K5).
    const ready = o.isReady(roomId, agent);
    // 할 일 도착은 폴더를 고르기 전에도 알려요([시작]을 누르면 그 자리에서 골라요). 할 일 제안(ready)은 폴더가 있어야 해요.
    const wsReady = o.workspaceAi ? this.startReady(roomId).wsReady : ready;
    // AI 사용 한도에 걸려 멈춰 있으면 풀리는 때까지 스스로 시작하지 않습니다(단추로는 됨).
    if (this.pausedNow(roomId)) return settle();
    // 한 방에서 도는 흐름 작업은 하나. 이 단계(이번 방문)의 결과를 확인하기 전에는 다음 일로 가지 않습니다(지난 단계의 결과는 막지 않음).
    // 그동안 이미 도착해 [시작]을 기다리던 할 일은 (아직 내 것이고 이 단계에 있으면) 그대로 둬요(지웠다 다시 알리지 않게).
    if (this.active.has(roomId) || this.blocking(roomId, cur.stage.id).length) {
      const still = (x) => tasks.some((t) => t.id === x.taskId && t.ownerId === meId && !t.locked && ['todo', 'doing', 'waiting'].includes(t.status) && t.stageId === cur.stage.id && (Number(t.stageSeq) || 0) === seq);
      return settle(this.incoming(roomId).filter((x) => x.taskId !== this.active.get(roomId)?.taskId && still(x)));
    }
    // 사람이 이 방의 흐름 작업을 멈췄으면 다음 할 일·제안으로 넘어가지 않습니다(앱을 다시 켜도 유지).
    if (this.local(roomId).stopped) return settle();
    const auto = legacyAuto && decided && this.auto(roomId);
    // 3a-2: 할 일이 와도 바로 시작하지 않아요(자동 진행을 켜도). [시작]을 기다리는 할 일로 모아 흐름 카드·작업 공간 패널에 보이고 한 번 알려요.
    const arrived = [];
    // arrival: 도착의 뜻(할 일 판이 아님). 같은 뜻의 도착은 다시 알리지 않고(상태 바꾸기·제목 고치기로는 되풀이하지 않음),
    // 뜻이 바뀐 새 도착은 알려요(told·서버 폰 알림): new 는 담당이 나로 바뀐 때·단계 방문, answers 는 마지막 답 글 번호, resume 은 끊긴 실행의 시작 시각.
    const arrive = (t, why, arrival) => { if (!arrived.some((x) => x.taskId === t.id)) arrived.push({ taskId: t.id, title: oneLineName(t.title, TASK_TITLE_MAX), stageId: t.stageId, why, arrival: String(arrival ?? '') }); };
    if (wsReady) {
      const local = this.local(roomId);
      const held = local.held || {};
      const mine = tasks.filter(t => t.ownerId === meId && t.stageId === cur.stage.id && !t.locked && (!held[t.id] || (t.status === 'waiting' && isAskFailed(held[t.id]))));
      // 이어 하기: 답을 기다리던 내 할 일에 질문받은 사람의 답이 왔으면 그 일부터 보여요([시작]을 누르면 받은 답과 함께 이어서 함).
      for (const t of mine.filter((x) => x.status === 'waiting' && x.questionId)) {
        const got = await this.newAnswers(roomId, t);
        if (!stillMember()) return;
        if (got.fresh) {
          if (isAskFailed(held[t.id])) this.clearMarks(roomId, t.id, ['wait', 'fails']);
          arrive(t, 'answers', `a${got.last || 0}`);
          continue;
        }
        // 기다리던 질문이 지워졌거나 읽을 수 없게 됨(다른 담당자의 질문을 함께 기다리던 경우 등): 답이 올 수 없으니 멈춰 두고 알립니다.
        if (got.gone) {
          await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${t.id}`, taskPatch(t, { status: 'todo' }));
          if (!stillMember()) return;
          this.hold(roomId, t.id, '@questionGone');
          const text = tr('notes.local.flowRun.questionGone', { title: short(t.title) });
          o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'error', text, flowTaskId: t.id }));
          o.emit('notice', roomId, text);
          continue;
        }
        // 상대의 AI가 그 질문을 조사하지 못했으면 멈춰 두고 알립니다(사람이 답해 주거나 내가 이어 줘야 함).
        if (got.failed) {
          this.markSeen(roomId, t, got);
          this.hold(roomId, t.id, WAITING_AFTER_AI_FAILURE);
          const text = tr('notes.local.flowRun.questionUnanswered', { title: short(t.title) });
          o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'error', text, flowTaskId: t.id }));
          o.emit('notice', roomId, text);
        }
      }
      // 하다가 끊긴 일(앱이 꺼졌음): 저절로 다시 하지 않고 [시작]을 기다려요.
      for (const t of mine.filter((x) => x.status === 'doing' && (local.mine || []).includes(x.id))) arrive(t, 'resume', `r${(local.startedAt || {})[t.id] || 0}`);
      const next = nextTask(tasks, { meId, stageId: cur.stage.id, held: this.local(roomId).held || {} });
      if (next) arrive(next, 'new', `n${next.ownerAt || next.createdAt || ''}:${Number(next.stageSeq) || 0}`);
      if (arrived.length) return settle(arrived);
    }
    // 도는 일이 없는데 조사하던 표시(planning)가 있으면 그 조사는 끝을 보지 못했어요(앱이 갑자기 꺼짐·로그아웃). 다시 조사할 수 있게 해요
    // 답을 읽는 사이 사람이 [할 일 제안받기]를 눌렀으면 그 조사가 도는 중이에요(끊긴 것이 아님)
    if (this.active.has(roomId)) return settle(arrived);
    const cut = this.local(roomId).planning;
    if (cut) {
      // 끊긴 것도 한 번으로 세요: 켤 때마다 갑자기 꺼지면 되풀이하지 않고 [다시]를 보여요
      const l = this.local(roomId), n = (l.tries?.[cut] || 0) + 1, over = n >= PLAN_TRIES_MAX;
      this.setLocal(roomId, { planning: undefined, tries: lastOf({ ...without(l.tries, cut), [cut]: n }), ...(over ? { failed: { key: cut, stageId: cur.stage.id } } : { planned: without(l.planned, cut) }) });
    }
    const previous = this.local(roomId);
    const planned = (previous.planRevision ?? 0) === (snap.room.planRevision ?? 0) ? previous.planned : {};
    const plan = planCheck({ snap, meId, ready, auto, planned, pendingPlan: this.plans(roomId).some((p) => p.stageId === cur.stage.id) });
    if (plan.run) {
      // 제안 차례: 같은 단계의 응답할 사람이 여럿이면 앞사람이 응답한 뒤에 조사합니다(같은 일을 각자 제안하지 않게. 앞사람의 할 일이 프롬프트에 실림).
      const now = Date.parse(snap.now || '') || Date.now();
      const turn = planTurn({ room: snap.room, members: snap.members || [], tasks, passes: snap.passes || [], meId, now, turnMs: this.planTurnMs, busyMs: this.planBusyMs });
      clearTimeout(this.turns.get(roomId));
      this.turns.delete(roomId);
      if (turn.mine && o.closing) this.quitPlans.add(roomId); // 끄는 중에는 세워도 돌지 않아요. 끄기를 그만두면 다시 확인해요(lineAfterQuit)
      else if (turn.mine) this.startPlan(roomId, plan);
      else {
        const stillMember = o.roomGuard(roomId);
        const timer = setTimeout(() => { this.turns.delete(roomId); if (stillMember()) this.schedule(roomId); }, Math.max(0, turn.until - now) + 30);
        timer.unref?.();
        this.turns.set(roomId, timer);
      }
    }
    settle(arrived);
  }

  // 이 단계의 확인 대기 결과(다음 일을 막는 것). 지난 단계의 결과는 진행 현황에 따로 보이고 막지 않습니다.
  blocking(roomId, stageId) {
    return this.results(roomId).filter((r) => r.stageId === stageId);
  }

  // 지워진 할 일의 표시, 지난 단계(지난 방문)의 확인 대기 제안과 기록을 정리합니다.
  tidy(roomId, tasks, cur, seq) {
    const l = this.local(roomId);
    const alive = new Set(tasks.filter((t) => !['done', 'dropped'].includes(t.status)).map((t) => String(t.id)));
    const keep = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => alive.has(k)));
    const key = visitKey(cur.stage.id, seq);
    const next = {
      fails: keep(l.fails), held: keep(l.held), wait: keep(l.wait), startedAt: keep(l.startedAt), mine: (l.mine || []).filter((id) => alive.has(String(id))),
      planned: lastOf(l.planned), tries: lastOf(l.tries), asked: lastOf(l.asked), failed: l.failed?.key === key ? l.failed : null,
    };
    const now = { fails: l.fails || {}, held: l.held || {}, wait: l.wait || {}, startedAt: l.startedAt || {}, mine: l.mine || [], planned: l.planned || {}, tries: l.tries || {}, asked: l.asked || {}, failed: l.failed || null };
    if (JSON.stringify(next) !== JSON.stringify(now)) this.setLocal(roomId, next);
  }

  // 남은 [지시 더하기]: 끝남·안 함·남에게 넘어감·없어짐·단계가 넘어간 할 일의 몫은 다시 [시작]할 수 없으니, 적은 글을 기록에 남기고 지워요. 알림은 여럿이어도 한 번
  tidyNotes(roomId, tasks, cur, seq) {
    const mine = new Set(tasks.filter((t) => !['done', 'dropped'].includes(t.status) && t.ownerId === this.o.me?.id
      && t.stageId === cur.stage.id && (Number(t.stageSeq) || 0) === seq).map((t) => String(t.id)));
    this.startable.set(roomId, mine);
    const active = this.active.get(roomId);
    if (active?.kind === 'work') active.gone = !mine.has(String(active.taskId));
    const begun = this.starting.get(roomId);
    const lost = Object.keys(this.local(roomId).carried || {}).filter((id) => !mine.has(id)).map((id) => {
      // 도는 차례에 담겨 곧 갈지도 모르는 것은 그 차례가 끝날 때(finished), 아직 받았다고 답하지 않은 것은 그 [시작]이 정리해요(start)
      const open = new Set([...(String(active?.taskId) === id ? active.notes || [] : []), ...(String(begun?.taskId) === id ? begun.notes : [])].map((x) => x.at));
      return { id: Number(id), notes: this.notesOf(roomId, id).filter((x) => !open.has(x.at)) };
    }).filter((x) => x.notes.length);
    if (lost.length) this.atOnce(roomId, () => {
      for (const { id, notes } of lost) {
        this.loseNotes(roomId, id, notes, { code: 'task_gone' }, { quiet: true });
        const q = this.lineItem(roomId, id);
        if (q) q.saved.told = true; // 줄에 섰으면 그 차례가 와도 같은 일을 다시 알리지 않아요(keepWhy)
      }
      this.saveLine(roomId);
      this.o.emit('notice', roomId, FLOW_START_TEXT.noteLost);
    });
  }

  // ---------- 단계 넘기기

  // 떠 있는 넘기기 확인 창을 거둡니다(다른 사람이 먼저 넘겼거나, 조건이 바뀌었거나, 차례가 다음 사람에게 넘어감).
  // 거둔 물음은 이번 실행에서 같은 구성으로는 다시 띄우지 않습니다(앱을 다시 켜면 한 번 다시 물음). again: 잠깐 미루는 것이라 곧 다시 물음.
  withdraw(roomId, exceptKey = '', { again = false } = {}) {
    const ask = this.open.get(roomId);
    if (!ask || ask.key === exceptKey) return;
    ask.withdrawn = true;
    if (again) this.asking.delete(ask.key);
    this.open.delete(roomId);
    ask.abort.abort();
  }

  // 내 AI가 이 방의 작업 흐름에 참여할지 한 번 묻습니다. 승인하면 자동 진행을 켜고, 거절하면 끕니다(진행 현황의 스위치로 언제든 바꿈).
  // 답하지 않고 닫으면 정하지 않은 채로 두고 다음에 앱을 켰을 때 다시 묻습니다. 창을 띄울 수 없었으면 다음 확인 때 다시 묻습니다.
  askJoin(roomId, snap) {
    const o = this.o;
    // 닫은(Esc) 물음은 같은 단계 방문에서는 다시 띄우지 않습니다. 다른 단계에서 다시 응답할 사람이 되면 다시 묻습니다.
    const mark = `${roomId}:${visitKey(snap.room.stage, snap.room.stageSeq)}`;
    if (!this.askConfirm || this.joinOpen.has(roomId) || this.joining.has(mark)) return;
    this.joining.add(mark);
    this.joinOpen.add(roomId);
    this.withdraw(roomId, '', { again: true }); // 두 물음이 겹쳐 뜨지 않게: 떠 있던 넘기기 물음은 참여 물음에 답한 뒤에 다시 묻습니다.
    const stillMember = o.roomGuard(roomId);
    const asked = Promise.resolve().then(() => this.askConfirm({ roomId, roomTitle: snap.room.title, message: joinQuestion(snap.room.title, t) }));
    asked.catch(() => null).then((answer) => this.track((async () => {
      if (!stillMember()) return;
      this.joinOpen.delete(roomId);
      if (!answer) {
        // 창을 띄울 수 없었음(화면이 아직 준비되지 않았거나, 떠 있던 창이 화면을 다시 읽으며 닫힘): 준비되면 다시 묻습니다.
        this.joining.delete(mark);
        this.unshown.add(roomId);
        return;
      }
      this.schedule(roomId); // 미뤄 둔 넘기기 물음을 이어 봅니다.
      if (answer.dismissed || this.autoSet(roomId)) return;
      o.store.setRoom(roomId, { flowAuto: answer.ok === true });
      this.joining.delete(mark);
      this.report(roomId);
      if (answer.ok) this.schedule(roomId);
    })().catch((e) => appLog.warn('flow', '작업 흐름 참여를 묻다 멈췄어요', e)))); // hangul-ok: 이 Mac 의 기록(appLog)
  }

  askAdvance(roomId, snap) {
    const o = this.o;
    const now = Date.parse(snap.now || '') || Date.now(); // 방 서버의 시각
    const a = advanceCheck({ snap, meId: o.me.id, now, waitMs: this.waitMs, openMs: this.openMs, turnMs: this.turnMs, graceMs: this.graceMs, firstMs: this.firstMs });
    this.scheduleAt(roomId, a.until || 0, now);
    // 내 차례일 때 묻습니다. 한 바퀴가 이미 끝났으면(over) 창을 더 돌리지 않지만, 이번 실행에서 이 구성으로 물은 적이 없는 사람에게는 한 번 묻습니다
    // (물음이 떠 있는 채로 앱을 껐다 켰거나, 한 바퀴가 도는 동안 앱이 꺼져 있던 사람).
    const mine = !!a.mine && (a.ask || a.over);
    const visit = mine ? visitKey(a.from, snap.room.stageSeq) : '';
    const key = mine ? `${roomId}:${visit}:${a.key}` : '';
    // 한 바퀴가 끝난 뒤에 떠 있는 창은 그대로 둡니다(더 넘어갈 다음 사람이 없음).
    this.withdraw(roomId, key);
    if (!mine || !this.askConfirm) return;
    if ((this.local(roomId).asked || {})[visit] === a.key) return; // 이 구성으로는 이미 물었음
    if (this.asking.has(key)) return;
    if (this.joinOpen.has(roomId)) return; // 내 AI가 참여할지 묻는 창이 떠 있는 동안은 미룹니다(답하면 다시 확인).
    this.asking.add(key);
    const stillMember = o.roomGuard(roomId);
    const ask = { key, abort: new AbortController(), withdrawn: false };
    this.open.set(roomId, ask);
    // 창이 떠 있는 동안은 "도는 일"로 세지 않습니다(사람의 답을 기다리는 것). 답이 온 뒤의 처리만 셉니다.
    const asked = Promise.resolve().then(() => !ask.withdrawn && this.askConfirm({ roomId, roomTitle: snap.room.title, message: advanceQuestion(snap.room.title, stageNameOf({ label: a.toLabel }, t), { empty: a.empty, unanswered: a.unanswered, judged: a.judged, fromLabel: stageNameOf({ label: a.fromLabel }, t), reviewer: a.reviewer, reviewers: a.reviewers }, t), signal: ask.abort.signal }));
    asked.catch(() => null).then((answer) => this.track((async () => {
      if (this.open.get(roomId) === ask) this.open.delete(roomId);
      if (!stillMember() || ask.withdrawn) return;
      if (!answer) {
        // 창을 띄울 수 없었음(화면이 아직 준비되지 않음): 준비되면 다시 묻습니다.
        this.asking.delete(key);
        this.unshown.add(roomId);
        return;
      }
      if (answer.dismissed) return; // 답하지 않고 닫음: 이번 실행에서는 다시 묻지 않습니다.
      this.setLocal(roomId, { asked: lastOf({ ...without(this.local(roomId).asked, visit), [visit]: a.key }) });
      if (!answer.ok) return;
      try {
        await o.conn.api('POST', `/api/rooms/${roomId}/stage/advance`, { from: a.from });
      } catch (e) {
        // 같은 단계의 다른 사람이 먼저 넘겼거나(stage_changed) 그 사이 할 일이 더해졌으면(open_tasks) 조용히 넘어갑니다.
        if (ADVANCE_QUIET.has(e.code)) return;
        // 묻는 사이에 담당자가 움직여 넘길 권한이 닫힘: 넘기지 않았다고 알리고, 물은 기록을 지웁니다(이번 실행에서는 같은 구성으로 다시 묻지 않음).
        if (e.code === 'not_assignee') {
          this.setLocal(roomId, { asked: without(this.local(roomId).asked, visit) });
          o.emit('notice', roomId, t('notes.local.flowRun.ownerBusy'));
          return;
        }
        // 연결 문제로 넘기지 못했으면 물은 것으로 치지 않습니다(다음 확인 때 다시 물음).
        this.setLocal(roomId, { asked: without(this.local(roomId).asked, visit) });
        this.asking.delete(key);
        o.emit('notice', roomId, t('notes.local.flowRun.advanceFailed', { error: e.message }));
      }
    })().catch((e) => appLog.warn('flow', '단계 넘기기를 묻다 멈췄어요', e)))); // hangul-ok: 이 Mac 의 기록(appLog)
  }

  /** 화면의 [다음 단계로 넘기기]: 사람이 직접 넘깁니다. force 면 끝나지 않은 할 일이 있어도 넘깁니다. next 는 함께 지목할 다음 단계 담당자({ targetId, suggest? }, 선택). */
  async advance(roomId, from, force = false, next = null) {
    return this.o.conn.api('POST', `/api/rooms/${roomId}/stage/advance`, { from, ...(force ? { force: true } : {}), ...(next ? { next } : {}) });
  }

  // ---------- 할 일 제안(판단)

  /** 화면의 [AI에게 할 일 제안받기]·[다시]. 흐름이 꺼진 방, 자동 진행이 꺼진 방, 이미 조사한 단계여도 돌립니다. */
  // skipPrev: 채널 이해 요약을 확인·고친 뒤에는 "이전 판단 유지"(보류·할 일 없음) 검사를 건너뜁니다. 건너뛰지 않으면 다시 조사한 뒤 확인해도 제안 없이 카드만 사라집니다.
  async plan(roomId, fresh = false, reply = null, { skipPrev = false } = {}) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    const agent = this.needAgent(snap, roomId);
    const basis = fresh || reply || skipPrev ? '' : await this.planBasis(this.withConditionAnswers(roomId, snap), agent).catch(() => '');
    if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
    const cur = currentStage(snap.room);
    const check = planCheck({
      snap, meId: o.me.id, ready: o.isReady(roomId, agent), manual: true, busy: this.active.has(roomId),
      pendingPlan: !!cur && this.plans(roomId).some((p) => p.stageId === cur.stage.id),
    });
    if (!check.run) throw friendly(check.why === 'not_ready' ? t('notes.local.flow.notReadyPlan', o.notReadyWhy(roomId, agent) || { code: 'noFolder' }) : t(`notes.local.flow.planWhy.${Object.hasOwn(PLAN_WHY, check.why) ? check.why : 'other'}`), check.why);
    if (reply) {
      const entry = deferredPlan(o.logs, roomId, this.local(roomId).deferredPlanId);
      if (!entry || entry.id !== reply.id || !entry.held?.includes(reply.condition)) {
        throw friendly(t('notes.local.flowRun.waitChanged'), 'stale_condition');
      }
      const expired = this.expiredPlan(entry, snap.room, cur);
      if (expired) throw expired;
      const answer = String(reply.answer || '').trim();
      if (!answer || answer.length > 4000) throw friendly(t('notes.local.flowRun.answerTooLong'), 'bad_answer');
      const answers = (entry.conditionAnswers || []).filter(item => item.condition !== reply.condition);
      answers.push({condition:reply.condition, answer});
      o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, {conditionAnswers:answers}));
      // 모델 호출이 실패해도 답은 현재 계정의 잠긴 기록에 남아 재시도할 수 있습니다.
      o.store.setRoom(roomId, {brief:null});
      this.report(roomId);
    }
    if (!reply && !fresh && !skipPrev && this.previousJudgment(roomId, basis, snap)) {
      o.emit('notice', roomId, this.local(roomId).deferredPlanId ? t('notes.local.flowRun.answerHeld') : t('notes.local.flowRun.kept'));
      return this.state(roomId);
    }
    this.startPlan(roomId, check, { manual: true, fresh });
    // 다시 제안받기로 했으니, 이 단계에 남겨 둔 내 "할 일 없음" 표시는 지웁니다.
    if ((snap.passes || []).some((x) => x.stageId === cur.stage.id && x.userId === o.me.id)) await o.conn.api('POST', `/api/rooms/${roomId}/stage/pass/cancel`, { stageId: cur.stage.id }).catch(() => {});
    return this.state(roomId);
  }

  // 제안 조사를 줄에 세웁니다. 스스로 하는 제안은 남이 보낸 질문의 한도와 따로 세는 흐름 한도(시간당 수)를 쓰고, 사람이 누른 것(manual)은 세지도 막지도 않아요.
  // 동시 실행 줄은 질문 조사와 같아요.
  startPlan(roomId, { stage, hash, key, revision }, { manual = false, fresh = false } = {}) {
    const o = this.o;
    const allowed = manual ? { ok: true } : o.flowLimiter.take(`plan:${roomId}`);
    if (!allowed.ok) {
      if (allowed.notify) o.emit('notice', roomId, t('notes.local.flowRun.planLimit', { limit: allowed.limit }), 'limits');
      return;
    }
    // 같은 (단계 방문, 지침 내용)으로는 다시 조사하지 않습니다. 거절해도 같습니다(지침이 바뀌거나 단추를 누르면 다시).
    // 조사가 실패하면 아래 planFailed 가 이 기록을 지워 한 번 더 돌게 하고, 판단하지 않고 끝났으면(active.judged 가 아님) 바로 아래에서 지워요.
    const l = this.local(roomId);
    this.setLocal(roomId, { planRevision: revision ?? 0, planned: lastOf({ ...without(l.planned, key), [key]: hash }), planning: key, ...(manual ? { tries: without(l.tries, key), failed: null } : {}) });
    const active = { kind: 'plan', stageId: stage.id, taskId: null, title: '' };
    this.active.set(roomId, active);
    this.report(roomId);
    const stillMember = o.roomGuard(roomId);
    const job = (signal) => {
      if (active.cancelled) return undefined; // 줄을 서 있는 사이에 멈춤
      active.started = true;
      return this.runPlan(roomId, stage.id, hash, key, signal, manual, revision, fresh).catch((e) => {
        e.flowWhy = ['quit', 'off'].includes(signal.reason) ? signal.reason : stoppedBy(signal) ? 'user' : '';
        throw e;
      });
    };
    this.track(o.slots.run(() => (stillMember() ? o.enqueue(roomId, jobLabel('flowPlan'), job, { propagate: true, why: 'flow' }) : undefined))
      // 줄에서 기다리는 사이 다른 사람이 맡았거나, 멈췄거나, 앱을 끄는 등으로 판단하지 않음: '조사함'을 남기면 그 까닭이 풀린 뒤에도 다시 조사하지 않아요
      .then(() => { if (!active.judged && stillMember()) this.setLocal(roomId, { planned: without(this.local(roomId).planned, key) }); })
      .catch((e) => (stillMember() ? this.planFailed(roomId, key, stage, e) : undefined)) // 실패 글은 조정부가 "내 AI" 창과 화면에 알립니다.
      .catch((e) => appLog.warn('flow', '할 일 정리 실패를 처리하지 못했어요', e)) // hangul-ok: 이 Mac 의 기록(appLog)
      .finally(() => { if (stillMember()) this.setLocal(roomId, { planning: undefined }); this.finished(roomId, stillMember); }));
  }

  // 조사가 실패함(오류·연결 끊김·형식 어긋남·표시 올리기 실패): 한 방문에 PLAN_TRIES_MAX 번까지는 기록을 지워 다시 돌게 하고,
  // 넘으면 멈춘 뒤 진행 현황의 내 줄에 "판단하지 못했어요"와 [다시]가 보이게 합니다. 사람이 멈춘 것은 바로 그렇게 둡니다.
  planFailed(roomId, key, stage, e) {
    const l = this.local(roomId);
    // AI 사용 한도: 실패 수에 세지 않고, 풀리는 때에 다시 조사합니다.
    if (e?.aiLimit) {
      this.setLocal(roomId, { planned: without(l.planned, key) });
      return void this.pause(roomId, e);
    }
    // 앱을 끄거나 진행 단계를 꺼서 멈춤: 실패로 세지 않고, 다음에 켜면 다시 판단합니다.
    if (e?.flowWhy === 'quit' || e?.flowWhy === 'off') return void this.setLocal(roomId, { planned: without(l.planned, key) });
    const tries = (l.tries?.[key] || 0) + 1;
    // 다시 해도 같은 까닭으로 실패하는 것은 저절로 되풀이하지 않고, [다시]를 권하지 않아요(까닭과 다음 할 일은 오류 줄과 진행 현황에 보임).
    const lasting = e?.flowWhy !== 'user' && LASTING_BRIEF.has(e?.code);
    if (e?.flowWhy !== 'user' && e?.code !== 'unread_basis' && !lasting && tries < PLAN_TRIES_MAX) return void this.setLocal(roomId, { tries: lastOf({ ...without(l.tries, key), [key]: tries }), planned: without(l.planned, key) });
    this.setLocal(roomId, { tries: lastOf({ ...without(l.tries, key), [key]: tries }), failed: { key, stageId: stage.id, ...(lasting ? { code: e.code, reason: String(e.reason || '') } : {}) } });
    if (e?.flowWhy !== 'user' && !lasting) this.o.emit('notice', roomId, t('notes.local.flowRun.planFailed', { stage: oneLineName(stageNameOf(stage, t), 40) }));
  }

  /**
   * 차례가 끝남. 끄느라 실행되지 못했거나(unrun) 보내기 전에 멈춰 확인 카드로 다시 걸 차례(regate), 끝냈는데 그사이 더한 지시가 남은 할 일은 줄의 맨 앞에 다시 서서 바로 이어 해요
   * ([시작]과 같은 검사·확인 카드). 그 밖에 보내지 못하고 남은 지시는 그 할 일의 다음 [시작]에 담겨요.
   */
  finished(roomId, stillMember) {
    if (!stillMember()) return;
    const o = this.o;
    const active = this.active.get(roomId);
    this.active.delete(roomId);
    const notes = this.notesOf(roomId, active?.taskId);
    if (active?.gone && notes.length) this.loseNotes(roomId, active.taskId, notes.splice(0), { code: 'task_gone' }); // 그 할 일을 더 할 수 없음
    const left = notes.length > 0;
    const again = active?.cancelled || active?.gone ? null : active?.again || (active?.done && left ? { asked: true, replace: true } : null);
    this.atOnce(roomId, () => {
      if (again) this.standAgain(roomId, active, again);
      if (!active?.cut) { if (this.local(roomId).doing) this.setLocal(roomId, { doing: undefined }); }
      else if (!o.closing) this.cutLine(roomId); // 끄면서 끊김. 아직 끄는 중이면 표시(doing)를 남겨, 다시 켜거나 그만둔 뒤 그 뒤에 선 것이 혼자 시작하지 않게 해요
      this.saveLine(roomId);
    });
    if (again) this.runQueued(roomId);
    else if (left) this.tellLeft(roomId);
    this.report(roomId);
    this.schedule(roomId);
  }

  documentOnly(roomId, ai) {
    return !this.o.store.room(roomId).folder;
  }

  // 입력 전체를 볼 수 있는 문서 전용 채널에서만 기존 판단을 다시 보여 줍니다.
  // 외부 자료가 있는 방에서는 이 키를 기존 보류 조건을 보여 줄 때만 사용합니다. 명시적 재조사는 항상 새로 실행합니다.
  // ai: 제안을 돌릴 작업 공간 에이전트의 플랫폼(주지 않으면 지금 값).
  async planBasis(snap, ai = this.o.agentAi?.(snap?.room?.id) || snap?.me?.ai) {
    const {room, me} = snap;
    if (!me || !ai || room.linkLocked || room.aiGuideLocked || snap.hasMore || snap.hasNewer) return '';
    const o = this.o;
    const models = await o.aiModels?.(ai);
    if (!models?.length) return '';
    // 저장된 값 그대로의 묶음으로 셉니다(고르지 않은 칸을 맨 위 값으로 채우면 목록이 바뀔 때마다 모든 방의 기준이 다시 돌아요).
    const opts = normalizeAiOptions(ai, this.planOptions(room.id, ai), models);
    const members = (snap.members || []).map(m => [m.userId,m.name,m.role,m.ai,m.disabled]);
    const passes = (snap.passes || []).filter(p => !(p.userId === o.me.id && p.byAi));
    return guideHash(JSON.stringify([o.me.id, room.id, room.title, room.stage, room.stageSeq, room.stages,
      room.planRevision, flowHash(room), this.projectKey(room.id), ai, opts, members,
      snap.artifacts, snap.decisions, snap.tasks, snap.messages, passes, room.conditionAnswers || []]));
  }

  // 할 일 제안·기준 문서에 쓰는 모델과 세부 설정: 이 채널에서 고른 값(시작 창·내 AI 창). 승인 방식·계획 모드는 질문 조사처럼 전역값을 따릅니다.
  planOptions(roomId, ai) {
    const prefs = this.o.prefs();
    const global = storedAiOptions(prefs, ai);
    const chosen = scopedAiOptions(prefs, ai, this.o.store.room(roomId).aiOptions?.[ai]);
    for (const k of ['permission', 'approval', 'collab']) {
      if (Object.hasOwn(global, k)) chosen[k] = global[k];
      else delete chosen[k];
    }
    return chosen;
  }

  previousJudgment(roomId, basis, snap) {
    if (!basis) return null;
    const last = this.o.logs.readLog(roomId).findLast(e => e.type === 'plan');
    if (!last || last.basis !== basis) return null;
    if (last.status === 'deferred' && this.local(roomId).deferredPlanId === last.id) return last;
    if (last.status === 'passed' && !snap.room.link && this.documentOnly(roomId, snap.me.ai) && (snap.passes || []).some(p => p.userId === this.o.me.id && p.byAi && p.stageId === snap.room.stage)) return last;
    return null;
  }

  // 이전 제안의 답은 같은 자료·폴더·단계 방문의 개인 조사에만 사용합니다.
  withConditionAnswers(roomId, snap) {
    const cur = currentStage(snap.room);
    const answers = new Map();
    for (const entry of this.o.logs.readLog(roomId)) {
      if (entry.type !== 'plan' || !entry.conditionAnswers?.length || this.expiredPlan(entry, snap.room, cur)) continue;
      for (const item of entry.conditionAnswers) {
        answers.delete(item.condition);
        answers.set(item.condition, item);
      }
    }
    if (!answers.size) return snap;
    return {...snap, room:{...snap.room, conditionAnswers:[...answers.values()].slice(-10)}};
  }

  projectKey(roomId) {
    const local = this.o.store.room(roomId);
    const paths = [local.folder || '', [...new Set(local.extraFolders || [])].sort()];
    return guideHash(JSON.stringify(paths));
  }

  projectChanged(roomId) {
    const o = this.o;
    o.store.setRoom(roomId, {brief:null});
    this.setLocal(roomId, {planned:{}, tries:{}, failed:null, deferredPlanId:null});
    for (const entry of this.plans(roomId)) {
      if (!entry.publishPending) o.emit('log', roomId, o.logs.updateLog(roomId, entry.id, {
        status:'expired', reason:t('notes.local.flowRun.folderChanged'),
      }));
    }
    this.report(roomId);
    this.schedule(roomId);
  }

  /**
   * 기준 문서(현황 조사)를 이 단계 방문·지침·링크에 맞게 준비합니다. 이미 있으면 그대로, 없거나 지난 것이면 새로 조사합니다.
   * 내 설정(연결된 도구)을 쓰는 읽기 전용 조사(question-own)이고, 승인은 이 채널에서 고른 방식(자동 등)을 따릅니다. 파일 수정은 하지 않습니다.
   * 결과는 이 Mac 에만 둡니다(방에 올라가지 않음).
   * 기준 문서 조사에 실패하면 제안을 보류합니다. 자료가 일부만 읽힌 경우에는 확인된 원문을 바탕으로 검토합니다.
   * @returns {Promise<string>} 기준 문서(없으면 '')
   */
  async ensureBrief(roomId, snap, { hash, key, signal, manual = false }) {
    const o = this.o;
    const source = this.projectKey(roomId);
    const current = o.roomGuard(roomId);
    const had = o.store.room(roomId).brief;
    const same = had && had.hash === hash && had.key === key && had.source === source && (had.revision ?? 0) === (snap.room.planRevision ?? 0);
    if (same) {
      if (had.failed) {
        if (!manual) return ''; // 자동 재시도는 같은 실패를 반복하지 않음
      } else if (!had.redo) {
        const text = this.briefText(roomId, had);
        // 같은 방문·지침·링크·폴더의 성공한 기준 문서는 수동 재시도에도 재사용함. 새로 읽는 것은 [다시 조사](fresh)나 지문이 바뀐 때뿐
        if (text) {
          if (had.reuse) o.store.setRoom(roomId, { brief: { ...had, reuse: false } });
          return text;
        }
      }
    }
    // 담당자가 요약을 보고 고쳐 달라고 한 것은 같은 방문·지침·폴더의 다시 조사에 이어 씁니다.
    const corrections = same && had.logId ? (o.logs.readLog(roomId).find((x) => x.id === had.logId && x.type === 'brief')?.corrections || []) : [];
    const folder = o.store.room(roomId).folder || '';
    const listed = briefSources({ room: snap.room, folder });
    const cur = currentStage(snap.room);
    const label = oneLineName(cur?.stage?.label || '', 40);
    const streamId = `b${Date.now()}`;
    const task = o.logs.appendLog(roomId, { type: 'task', status: 'running', flow: 'plan', text: t('notes.local.flowRun.briefTask', { stage: label }), streamId });
    o.emit('log', roomId, task);
    const finish = (status) => o.emit('log', roomId, o.logs.updateLog(roomId, task.id, { status }));
    const links = linkList(snap.room.link);
    // Channel direction: with none yet (rev 0, not locked) this same run drafts it (ensureBrief runs only on my plan turn); with one, it only looks for
    // differences in this stage's row. A locked one (key not here yet) gets neither. An old server without directionRev gets neither.
    const locked = !!snap.room.directionLocked;
    const direction = !locked && snap.room.direction?.rows?.length ? snap.room.direction : null;
    const drafting = !locked && !direction && snap.room.directionRev === 0;
    let sources;
    let r;
    let personal = [];
    try {
      // My style (piece 4) goes only into my own first draft; a member who finds a direction already there gets none.
      personal = drafting ? await this.personalFor(snap.room.stages || []) : [];
      sources = await referencePrompt(snap, briefPrompt({snap, meId:o.me.id, extraFolders:o.extraFolders?.(roomId) || [], sources:listed, corrections, direction, draft: drafting, personal, myDecisions: this.myDecisions(roomId, cur?.stage?.id)}), {name:myNameIn(snap.members, o.me), readDocument:o.readDocument, signal});
      if (!current() || signal?.aborted) throw friendly(t('notes.local.flowRun.researchStopped'), 'session_changed');
      const {prompt, documents} = sources;
      const own = links.some(url => !documents.some(doc => doc.url === url));
      this.requireWorkspace(roomId);
      r = await o.runAi(roomId, prompt, {
        streamId, mode: 'question', own, brief: true, planning: true, snap, signal, asker: '이 채널의 기준 문서(현황 조사)', noSession: true, // hangul-ok: 승인 묻기에 넣는 요청 출처 이름(AI 실행 맥락, app/src/lib/flow.js 가 같은 글로 알아봄)
      });
    } catch (e) {
      if (!current()) throw friendly(t('notes.local.flowRun.accountOrChannel'), 'session_changed');
      if (source !== this.projectKey(roomId)) { finish('stopped'); return ''; }
      finish(stoppedBy(signal) ? 'stopped' : 'failed');
      if (signal?.aborted) throw e;
      // 공급자 한도는 일반 기준 문서 실패로 바꾸지 않습니다. Orchestrator가 붙인
      // aiLimit·limitWhen·limitUntil을 FlowRunner까지 전달해야 자동 재시도 시각과
      // 사용자가 누를 수 있는 복구 상태가 화면에 남습니다.
      if (e?.aiLimit) throw e;
      appLog.warn('flow', '기준 문서 조사를 끝내지 못해 제안을 보류해요', e); // hangul-ok: 이 Mac 의 기록(appLog)
      // 앱이 쓴 까닭(friendly)과 code 는 남겨, 다시 해도 같은 실패(LASTING_BRIEF)면 runPlan 이 까닭을 보여요. 원문 오류·스택은 남기지 않아요.
      const why = e?.friendly && e.code ? { code: e.code, reason: String(e.message || '').slice(0, 300) } : {};
      o.store.setRoom(roomId, { brief: { hash, key, source, revision:snap.room.planRevision, failed: true, ...why } });
      return '';
    }
    if (!current()) throw friendly(t('notes.local.flowRun.accountOrChannel'), 'session_changed');
    if (source !== this.projectKey(roomId)) { finish('stopped'); return ''; }
    // 답 글이 형식에 맞지 않으면 최상위 글 조각을 이어 한 번 더 읽어요(ACP 는 마지막 글 조각만 답으로 줌). 원문 대조는 아래 그대로예요.
    const {brief, text:answerText} = parseBriefAnswer(r.text, r.parts, {documentOnly:this.documentOnly(roomId, snap.me?.ai), noLinks:!links.length && !snap.room.linkLocked});
    // 채널 링크 안에서 AI가 이어 읽은 문서(정책서 등)도 원문으로 대조합니다. 못 읽은 채널 링크는 그 링크 자체를 읽은 것만으로 셉니다.
    const documents = [...sources.documents, ...connectorDocuments(links, r.parts), ...followedDocuments(links, r.parts)];
    const remaining = links.filter(url => !documents.some(doc => !doc.followed && doc.url === url));
    if (remaining.length) {
      const missing = '본문 확인이 필요한 링크: ' + remaining.join(' · '); // hangul-ok: 기준 문서 본문(AI 가 한국어 형식 표지로 쓰고 parseBrief 가 다시 읽는 문서)
      brief.unread = [brief.unread, missing].filter(Boolean).join('\n');
      const mark = '\n\n[못 읽은 것]\n'; // hangul-ok: 기준 문서 형식 표지(parseBrief 가 다시 읽음)
      const before = brief.text.indexOf(mark);
      if (before < 0) brief.text += mark + missing;
      else {
        const tail = brief.text.slice(before + mark.length).trim();
        brief.text = brief.text.slice(0, before) + mark + (tail && tail !== '없음' ? tail + '\n' : '') + missing; // hangul-ok: 기준 문서 형식의 "없음"(parseBrief 가 다시 읽음)
      }
    }
    if (!brief.ok) {
      finish('failed');
      o.store.setRoom(roomId, { brief: { hash, key, source, revision:snap.room.planRevision, failed: true } });
      o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'error', text: t('notes.local.flowRun.briefFormat') }));
      return '';
    }
    finish('done');
    // 본문은 잠긴 내 AI 기록에만 두고, 방 설정에는 어느 기록인지만 둡니다(평문 설정 파일에 링크·지침 내용이 남지 않게).
    // 기준 문서 캐시에 링크 본문 전체를 복사하지 않고 실제로 일치한 발췌만 둡니다.
    const verified = planGrounds(brief.text, snap.room, documents) || [];
    // The answer may put "direction" in its own last json block (the prompt allows either); the summary then sits in the block before it.
    const last = takeJson(answerText);
    const prior = last.json && Object.keys(last.json).every((k) => k === 'direction') ? takeJson(last.rest).json : null;
    const json = prior || last.json;
    const dirJson = last.json?.direction ? last.json : prior?.direction ? prior : null;
    // Direction quotes are checked against the full documents here; the verified ones join the stored excerpts so later checks (post, revise) still find them.
    const draftRows = drafting ? directionDraft(dirJson, { stages: snap.room.stages || [], members: snap.members || [] }) : null;
    // Quotes first, then my-style habit marks (only on quote-less rows whose AI style id names the item offered for that stage). markHabit always
    // drops the AI's style ids, so they are never stored in the draft or sent.
    const habit = draftRows ? markHabit(checkDirectionQuotes(draftRows, snap.room, documents), personal) : null;
    const draftChecked = habit ? habit.rows : null;
    if (drafting) this.applied.set(roomId, habit?.applied || []);
    const diff = direction ? checkDirectionDiff(directionDiff(dirJson, cur?.stage?.id), snap.room, documents) : undefined;
    const quoted = [...(draftChecked || []).flatMap((row) => row.quotes), ...(diff || []).filter((d) => d.certainty === 'sure').map((d) => ({ src: d.src, text: d.quote }))];
    const sourceTexts = documents.map(doc => ({
      url: doc.url,
      text: [...verified.filter(gap => gap.sourceUrl === doc.url).map(gap => gap.quote), ...quoted.filter((q) => q.src === doc.url).map((q) => q.text)].join('\n'),
      ...(doc.fromTool ? {fromTool:true} : {}),
      ...(doc.followed ? {followed:true} : {}),
    })).filter(entry => !entry.followed || entry.text); // 일치한 발췌가 없는 이어 읽은 문서는 남기지 않음(채널 링크는 읽었다는 표시로 남김)
    // 자료 읽기 상태와 채널 이해 요약: 답 끝의 JSON 블록에서 읽고, 링크·폴더는 앱이 확인한 사실로 바로잡습니다. 블록이 없으면 앱이 아는 것만으로 정합니다.
    const status = sourceStatus(listed, json?.sources, {
      readUrls: new Set(documents.map((doc) => doc.url)), unread: brief.unreadLines.join('\n'),
      missing: new Set(listed.filter((x) => x.kind === 'folder' && !existsSync(x.path)).map((x) => x.path)),
    });
    const summary = briefSummary(json, listed);
    const entry = o.logs.appendLog(roomId, { type:'brief', stageLabel:cur?.stage?.label || '', text:brief.text, unread:brief.unread, sourceTexts,
      ...(status.length ? { sources:status } : {}), ...(summary ? { summary } : {}), ...(corrections.length ? { corrections } : {}),
      ...(draftChecked ? { direction: { rows: draftChecked, solo: soloOf(snap.members) } } : {}), ...(direction ? { diff: diff ?? null } : {}) }); // the draft stays in this private log only
    o.emit('log', roomId, entry);
    o.store.setRoom(roomId, { brief: { hash, key, source, revision:snap.room.planRevision, logId: entry.id, at: entry.at } });
    if (cur?.stage?.id) this.consultDraftFrom(roomId, answerText, { kind: 'brief', stageId: cur.stage.id, snap, sourceTexts: documents.map((doc) => ({ url: doc.url, text: doc.text })) }); // a local draft only
    return brief.text;
  }

  // 방 설정에 둔 기준 문서 표시(hash·key·logId)로 잠긴 기록에서 본문을 읽습니다. 없으면 ''.
  briefText(roomId, mark) {
    if (!mark?.logId) return '';
    return this.o.logs.readLog(roomId).find((x) => x.id === mark.logId && x.type === 'brief')?.text || '';
  }

  // 작업 프롬프트에 실을 기준 문서: 이 할 일의 단계 방문과 지금 지침·링크에 맞을 때만(지난 단계·바뀌기 전 지침의 것은 싣지 않음).
  briefFor(roomId, snap, task) {
    const mark = this.o.store.room(roomId).brief;
    if (!mark || mark.failed || (mark.revision ?? 0) !== (snap.room.planRevision ?? 0) || mark.source !== this.projectKey(roomId) || mark.hash !== flowHash(snap.room) || mark.key !== visitKey(task.stageId, task.stageSeq)) return '';
    return this.briefText(roomId, mark);
  }

  // 판단까지 간 조사만 active.judged 로 적어요. 적지 않고 돌아가면 startPlan 이 '조사함'을 지워요.
  async runPlan(roomId, stageId, hash, key, signal, manual = false, revision, fresh = false) {
    const o = this.o;
    const active = this.active.get(roomId) || {};
    const meId = o.me.id;
    const current = o.roomGuard(roomId);
    const source = this.projectKey(roomId);
    const snap = this.withConditionAnswers(roomId, await o.conn.api('GET', `/api/rooms/${roomId}`));
    if (!current() || !this.localWorkspace(roomId) || (!manual && !(this.allowsBackgroundPlan(roomId) && this.auto(roomId)))) return;
    this.rememberDirection(roomId, snap.room, snap.members, snap.directionAnswers);
    const cur = currentStage(snap.room);
    if (!cur || cur.stage.id !== stageId || visitKey(stageId, snap.room.stageSeq) !== key) return; // 줄을 서 있는 사이 단계가 넘어감
    // 제안은 작업 공간 에이전트가 해요(봇이 꺼져도, G6). 시작할 때의 에이전트 플랫폼이 끝날 때 다르면 그 결과는 쓰지 않아요(아래 agentNow).
    const agent = this.agentOf(snap, roomId);
    if (!snap.me || !agent || flowHash(snap.room) !== hash || (revision !== undefined && snap.room.planRevision !== revision) ||
        !planCheck({ snap, meId, manual }).run) return;
    const agentNow = (latest) => this.agentOf(latest, roomId) === agent;
    const label = oneLineName(cur.stage.label, 40);
    const streamId = `p${Date.now()}`;
    const task = o.logs.appendLog(roomId, { type: 'task', status: 'running', flow: 'plan', text: t('notes.local.flowRun.planTask', { stage: label }), streamId });
    o.emit('log', roomId, task);
    const finish = (status) => task && o.emit('log', roomId, o.logs.updateLog(roomId, task.id, { status }));
    let r;
    let missingSource;
    let waitsFromBrief = []; // 근거를 확인하지 못했을 때 남길 보류(기준 문서의 [외부 대기]·[못 읽은 것])
    let extraItems = [];
    let recheckNote = '';
    // 내보내기 검사(runAi)에서 가린 것의 종류: 첫 판단과 보충 실행(누락 산출물) 모두 모아 주인에게 알려요.
    const secretKinds = new Set();
    let grounds;
    let sourceTexts = [];
    let listed = []; // 기준 문서가 정리한 자료 목록(카드 근거의 번호)
    const basis = await this.planBasis(snap, agent).catch(() => '');
    if (!current()) { finish('stopped'); return; }
    if (signal?.aborted) { finish('stopped'); throw Object.assign(new Error('aborted'), { code: 'aborted' }); } // 까닭(사람·끔·앱 끄기)마다 planFailed 가 정해요
    active.judged = true;
    if (!manual && this.previousJudgment(roomId, basis, snap)) { finish('done'); return; }
    if (fresh) o.store.setRoom(roomId, { brief:null });
    try {
      // 기준 문서(현황 조사): 이 단계 방문·지침·링크마다 한 번. 링크·지침·폴더를 내 설정(연결된 도구)으로 읽어 정리합니다.
      const brief = await this.ensureBrief(roomId, snap, { hash, key, signal, manual });
      const briefMark = o.store.room(roomId).brief;
      if (!brief && briefMark?.failed) {
        // 다시 해도 같은 실패: 까닭과 다음 할 일을 보이고 [다시]를 권하지 않아요. code 는 그대로 둬서 진행 현황이 [다시] 대신 안내를 보여요(planFailed).
        if (LASTING_BRIEF.has(briefMark.code)) throw blocked(briefMark.code, briefMark.reason);
        throw friendly(t('notes.local.flowRun.baseDocFailed'), 'unread_basis');
      }
      const logId = briefMark?.logId;
      const briefEntry = brief && logId ? o.logs.readLog(roomId).find(row => row.id === logId) : null;
      sourceTexts = briefEntry?.sourceTexts || [];
      listed = briefEntry?.sources || [];
      grounds = planGrounds(brief, snap.room, sourceTexts);
      const unread = brief ? parseBrief(brief).unread : '';
      // 자료가 일부 읽히지 않았어도 판단까지 갑니다. 근거를 확인한 제안이 없으면 판단 뒤 기준 문서의 기다리는 것을 보류로 남깁니다(briefWaits).
      missingSource = !!(unread || snap.room.aiGuideLocked || snap.room.linkLocked || (snap.room.link && !brief));
      waitsFromBrief = missingSource ? briefWaits(brief) : [];
      // 자료를 못 읽었고 지침도 없는데 [빈칸]에 인용이 하나도 없으면, 제안을 대조할 원문이 없습니다.
      // 근거 확인을 건너뛰지 않고 모든 제안을 근거 없음으로 봐서 보류(기다리는 것) 또는 판단 실패로 보냅니다.
      if (missingSource && grounds === null && !String(snap.room.aiGuide || '').trim()) grounds = [];
      if (!current()) return;
      if (source !== this.projectKey(roomId)) { active.judged = false; finish('stopped'); return; }
      // 채널 이해 요약이 있으면 담당자가 확인한 뒤에 제안합니다(요약이 없는 예전 형식이나 어긋난 답은 묻지 않고 예전처럼 진행).
      // Direction: a draft waits like the summary (the card offers [채널에 올리기]). With a posted direction, no difference in this stage's row (diff [])
      // means nothing to confirm: mark it read and plan. A difference waits with the diff on top; a missing diff JSON (null) waits as today.
      const diff = briefEntry && Object.hasOwn(briefEntry, 'diff') ? briefEntry.diff : null;
      if (briefMark?.confirm !== 'ok' && Array.isArray(diff) && !diff.length) o.store.setRoom(roomId, { brief: { ...briefMark, confirm: 'ok', read: true } });
      else if (briefMark?.confirm !== 'ok' && (briefEntry?.summary || briefDraft(briefEntry, snap.room.directionRev) || diff?.length)) {
        o.store.setRoom(roomId, { brief: { ...briefMark, confirm: 'wait' } });
        o.emit('log', roomId, o.logs.updateLog(roomId, task.id, { status: 'waiting' }));
        this.report(roomId);
        o.emit('flowReview', roomId, { kind: 'brief', entry: briefEntry, roomTitle: snap.room.title });
        return;
      }
      const documentOnly = this.documentOnly(roomId, snap.me.ai);
      const prompt = planPrompt({snap, meId, brief, sourceTexts, documentOnly, sources: listed, direction: this.directionFor(snap), myDecisions: this.myDecisions(roomId, stageId)});
      const options = {streamId, mode:'question', planning:true, compactGuide:!!brief, guideDigest:hash, snap, signal, asker:'이 채널의 기획(할 일 제안)', noSession:true}; // hangul-ok: 승인 묻기에 넣는 요청 출처 이름(AI 실행 맥락, app/src/lib/flow.js PLAN_ASKER 와 같은 글)
      this.requireWorkspace(roomId);
      r = await o.runAi(roomId, prompt, options);
      for (const k of r.secretKinds || []) secretKinds.add(k);
      const first = parsePlan(splitDelivery(r.text).body);
      // 모델이 결정 대기만 반환했을 때, 함께 조사한 독립 산출물이 빠지지 않았는지 한 번만 확인합니다.
      const stalls = first.held.length || first.items.some(item => item.workScope === '사람 결정' || undecidedPolicy(grounds?.find(g => g.id === item.evidenceId)?.quote || '')); // hangul-ok: AI 답의 수행 조건 값(프롬프트가 정한 한국어 값)
      const hasWork = first.items.some(item => {
        const g = grounds?.find(gap => gap.id === item.evidenceId);
        return g && !undecidedPolicy(g.quote) && item.workScope !== '사람 결정' && (!documentOnly || item.workScope === '채널 자료'); // hangul-ok: AI 답의 수행 조건 값(프롬프트가 정한 한국어 값)
      });
      const waitingText = [...first.held, ...first.questions.map(q => q.text)];
      const omitted = (grounds || []).filter(g => !g.reported && !undecidedPolicy(g.quote) &&
        !first.items.some(item => item.evidenceId === g.id) &&
        !waitingText.some(text => text.includes(g.title) || text.includes(g.quote) || similarQuestion(text, g.title)));
      if (current() && !signal?.aborted && stalls && !hasWork && first.formatOk && !r.partial && !r.blocked?.length && omitted.length) {
        const latestBeforeRetry = await o.conn.api('GET', `/api/rooms/${roomId}`);
        const valid = current() && !signal?.aborted && source === this.projectKey(roomId) &&
          agentNow(latestBeforeRetry) && latestBeforeRetry.room.planRevision === snap.room.planRevision &&
          latestBeforeRetry.room.stageSeq === snap.room.stageSeq && latestBeforeRetry.room.stage === stageId &&
          flowHash(latestBeforeRetry.room) === hash && planCheck({snap:latestBeforeRetry, meId, manual}).run;
        if (valid) {
          const scope = omitted.map(g => `${g.id} ${g.title} | ${g.quote}`).join('\n');
          try {
            this.requireWorkspace(roomId);
            const follow = await o.runAi(roomId, prompt + '\n\n앞의 판단은 보류 조건만 남겼습니다. 다음 원문 항목 중 현재 단계·담당·접근 범위에서 보류와 독립적으로 끝낼 수 있는 누락 산출물만, 원래 G번호로 제안하세요. 필요한 저장소나 권한이 없거나 이미 완료했다면 없음으로 답하세요. 앞의 질문과 보류는 반복하지 않습니다.\n' + fence(scope), options); // hangul-ok: AI 프롬프트
            for (const k of follow.secretKinds || []) secretKinds.add(k);
            const parsedFollow = parsePlan(follow.text);
            if (parsedFollow.formatOk && parsedFollow.verdict === 'yes' && !follow.partial && !follow.blocked?.length) {
              extraItems = parsedFollow.items.filter(i => omitted.some(g => g.id === i.evidenceId));
            }
          } catch (e) {
            if (signal?.aborted || !current()) throw e;
            // 첫 조사 결과는 보존합니다. 선택 확인에 실패했어도 자동 통과시키지 않습니다.
            recheckNote = t('notes.local.flowRun.recheckIncomplete');
          }
        }
      }
    } catch (e) {
      if (!current()) return;
      finish(stoppedBy(signal) ? 'stopped' : 'failed');
      // 제안 단계에서 난 영구 실패에도 다음 할 일 안내를 붙여요(기준 문서 쪽은 이미 blocked 로 던짐).
      // 오류 줄의 자세한 내용(detail)·되돌리기(undo)·고친 파일(changed)은 그대로 옮겨요.
      if (!signal?.aborted && LASTING_BRIEF.has(e?.code) && e.reason === undefined) {
        throw Object.assign(blocked(e.code, e.message), ...['detail', 'undo', 'changed'].filter((k) => e[k] !== undefined).map((k) => ({ [k]: e[k] })));
      }
      throw e;
    }
    // 모델 응답을 기다리는 동안 단계나 지침·링크가 바뀌었을 수 있습니다.
    // 처음 스냅샷으로 판단해 자동으로 `할 일 없음`을 남기면 새 방문을 오염시키므로,
    // pass 전에 최신 방 상태를 다시 확인하고 오래된 조사는 만료 기록만 남깁니다.
    const latest = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!current()) return;
    const latestStage = currentStage(latest.room);
    const staleReason = !latestStage || latestStage.stage.id !== stageId || visitKey(stageId, latest.room.stageSeq) !== key
      ? t('notes.local.flowRun.stageClosed')
      : source !== this.projectKey(roomId) ? t('notes.local.flowRun.folderClosed')
      : flowHash(latest.room) !== hash ? t('notes.local.flowRun.guideClosed')
      : !agentNow(latest) || latest.room.planRevision !== snap.room.planRevision || !planCheck({ snap: latest, meId, manual }).run
        ? t('notes.local.flowRun.conditionsClosed') : '';
    if (staleReason) {
      if (!planCheck({ snap: latest, meId, manual }).run) active.judged = false; // 판단을 버렸으니, 맡은 사람이 그만두면 다시 조사할 수 있게
      finish('done');
      o.emit('log', roomId, o.logs.appendLog(roomId, {
        type: 'plan', status: 'expired', stageId, stageLabel: label, visit: key, guideHash: hash,
        items: [], questions: [], held: [], notes: [], reason: staleReason, text: staleReason,
      }));
      this.report(roomId);
      this.schedule(roomId);
      return;
    }
    // 답 끝의 전달 항목 목록(```deliver)은 떼어 두고(승인 때 질문 글을 봇이 다시 쓰면 빠짐 검사에 씀) 나머지로 제안을 읽어요.
    const delivery = splitDelivery(r.text);
    const parsed = parsePlan(delivery.body);
    this.consultDraftFrom(roomId, r.text, { kind: 'plan', stageId, snap: latest, sourceTexts }); // a local draft only: sending is a person's click
    // 짧은 제안 카드(까닭·완료 기준·확실한 정도·근거): 답 끝의 JSON 블록에서 읽어 같은 제목의 항목에 붙입니다. 없으면 예전 카드로 보입니다.
    const cards = listed.length ? planCards(takeJson(r.text).json, listed) : null;
    if (cards) parsed.items = withCards(parsed.items, cards.tasks);
    if (extraItems.length) {
      parsed.items.push(...extraItems.slice(0, Math.max(0, PLAN_ITEMS_MAX - parsed.items.length)));
      parsed.verdict = 'yes';
    }
    if (recheckNote) parsed.memo = [parsed.memo, recheckNote].filter(Boolean).join('\n');
    const resolved = resolveQuestions(parsed.questions, latest.members, meId, parsed.loose, {keepAmbiguous:true, tr: t}); // 메모는 이 Mac 의 제안 기록에만 보여요
    const questions = uniqueQuestions(resolved.ok);
    const notes = resolved.notes;
    const mates = splitMates(latest, meId, { forAi: true });
    const me = latest.members.find(member => member.userId === meId);
    const existing = (latest.tasks || []).filter(t => t && !t.locked && t.title);
    const proposed = [];
    const waiting = [];
    const waits = [...(cards?.waiting || [])]; // 기다리는 것의 누구·무엇(화면에서 [보류] 줄과 제목으로 맞춤)
    const documentOnly = this.documentOnly(roomId, latest.me?.ai);
    if (documentOnly && parsed.items.length && grounds === null) {
      // 구형 형식의 기준 문서는 보여 줄 수 있지만, 원문 근거가 없는 제안을 확정하지 않습니다.
      o.store.setRoom(roomId, {brief:null});
      finish('failed');
      throw friendly(t('notes.local.flowRun.sourceMissing'), 'unread_basis');
    }
    if (documentOnly && questions.length) {
      const sources = [...String(latest.room.aiGuide || '').split('\n'), ...(grounds || []).map(g => g.quote)];
      for (const question of questions) {
        const target = latest.members.find(m => m.userId === question.to);
        if (!target || canActOnStage(cur.stage, latest.members, target.userId)) continue;
        const assignedInSource = sources.some(line => [target.name, target.role].some(name => name && line.includes(name))
          && similarQuestion(line, question.text));
        const relatedTask = existing.some(t => t.ownerId === target.userId && similarQuestion(`${t.title} ${t.note || ''}`, question.text));
        if (assignedInSource || relatedTask) continue;
        notes.push(t('notes.local.flowRun.recipientUnknown', { question: short(question.text) }));
        question.to = null;
        question.toName = '';
      }
    }
    // 원문 근거 확인에서 빠진 수(근거 없음·문서 바꿔치기). 이것만으로 모두 빠졌을 때만 판단 실패로 봅니다(이미 등록된 일·담당자 문제로 빠진 것은 정상).
    const grounded = groundedPlanItems(parsed.items, grounds, notes);
    const ungrounded = parsed.items.length - grounded.length;
    const heldDecision = sharedText('notes.local.flowRun.heldDecision').text; // 앱이 붙이는 보류 줄은 쓴 사람의 언어(화면은 src/lib/flow.js heldLineText)
    for (const {owner, workScope, ...item} of grounded) {
      const assignee = planOwner(owner, mates, meId, me?.name);
      if (assignee?.problem) {
        notes.push(t('notes.local.flowRun.ownerUnknown', { title: short(item.title), owner }));
        continue;
      }
      if (this.matchingTask(existing, item, assignee?.userId || meId, stageId, latest.room.stageSeq)) {
        notes.push(t('notes.local.flowRun.alreadyListed', { title: short(item.title) }));
        continue;
      }
      if (item.blockedBy) {
        waiting.push(`${item.title} | ${[item.blockedBy.who, item.blockedBy.what].filter(Boolean).join(' · ')}`);
        waits.push({ title:item.title, ...item.blockedBy });
        continue;
      }
      if (workScope === '사람 결정' || (undecidedPolicy(item.sourceQuote || '') && !/비교표|선택지|대안 분석|영향 분석|대안 비교/u.test(item.sourceQuote))) { // hangul-ok: AI 답의 수행 조건 값과 원문을 읽는 파서
        waiting.push(`${item.title} | ${heldDecision}`);
        continue;
      }
      if (documentOnly && (workScope !== '채널 자료' || needsWorkEnvironment(item))) { // hangul-ok: AI 답의 수행 조건 값(프롬프트가 정한 한국어 값)
        waiting.push(`${item.title} | ${sharedText('notes.local.flowRun.heldEnv').text}`);
        continue;
      }
      proposed.push(assignee ? { ...item, ownerId: assignee.userId, ownerName: assignee.name } : item);
    }
    // 모델이 이미 선택권자와 조건을 적었으면 앱이 만든 일반적인 '담당자 결정' 안내는 덧붙이지 않습니다.
    const decisionsOnHold = new Set(parsed.held.filter(line => /결정|승인|확정|선택/u.test(line.slice(line.indexOf('|') + 1))) // hangul-ok: AI 가 쓴 보류 줄을 읽는 파서
      .map(line => dependencyKey(line.split('|')[0])));
    const additional = waiting.filter(line => !line.endsWith(`| ${heldDecision}`) ||
      !decisionsOnHold.has(dependencyKey(line.split('|')[0])));
    parsed.held = uniqueHeld([...parsed.held, ...additional]);
    const removedItems = parsed.items.length !== proposed.length + waiting.length;
    if (cards) {
      // 근거 인용을 앱이 가진 원문과 대조하고, 지금 할 일은 PLAN_READY_MAX 개까지만 보입니다.
      const texts = [latest.room.aiGuide, ...sourceTexts.map(x => x.text), ...(grounds || []).map(g => g.quote), ...(snap.room.conditionAnswers || []).map(a => a.answer)];
      proposed.splice(0, proposed.length, ...proposed.map(item => checkEvidence(item, { texts, sources: listed })));
      if (proposed.length > PLAN_READY_MAX) {
        notes.push(t('notes.local.flowRun.trimmed', { max: PLAN_READY_MAX, titles: proposed.slice(PLAN_READY_MAX).map(i => short(i.title)) }));
        proposed.splice(PLAN_READY_MAX);
      }
    }
    parsed.items = proposed;
    const similarTitles = (tasks) => parsed.items.filter((i) => tasks.some((t) => t.title === i.title || similarQuestion(t.title, i.title))).map((i) => i.title);
    const dupes = similarTitles(existing.filter((t) => t.status === 'done'));
    const openDupes = similarTitles(existing.filter((t) => t.stageId === stageId && ['todo', 'doing', 'waiting'].includes(t.status)));
    const base = { type: 'plan', basis:r.blocked?.length ? '' : basis, stageId, stageLabel: cur.stage.label, visit: key, guideHash: hash, source, planRevision:latest.room.planRevision, items: parsed.items, questions, notes, ...(delivery.items ? { deliver: delivery.items } : {}), held: parsed.held || [], dupes, memo: parsed.memo,
      ...(cards ? { cards:true, sources:listed.map(({ path, ...x }) => x), ...(waits.length ? { waits:waits.slice(0, 10) } : {}) } : {}) };
    if (parsed.verdict === 'no' && parsed.items.length) {
      finish('failed');
      throw friendly(t('notes.local.flowRun.mismatch'));
    }
    // 지금 할 일 없이 기다리는 것만 남았으면 보류로 남깁니다(화면의 보류 카드·조건 답 입력, deferredPlan).
    const defer = (held) => {
      finish('done');
      const entry = o.logs.appendLog(roomId, { ...base, held, ...(snap.room.conditionAnswers?.length ? {conditionAnswers:snap.room.conditionAnswers} : {}), status:'deferred', text:held.join('\n') });
      this.setLocal(roomId, { deferredPlanId:entry.id });
      o.emit('log', roomId, entry);
      this.report(roomId);
    };
    if (!proposed.length && !questions.length && base.held.length && !removedItems && parsed.formatOk && !notes.length) {
      defer(base.held);
      return;
    }
    // 자료를 다 읽지 못해 근거를 확인한 제안이 하나도 없으면("없음"으로 판단, 또는 제안이 모두 근거 확인에서 빠짐) 오류로 멈추지 않고
    // 기준 문서가 적은 누구에게 무엇을 요청할지를 보류로 남깁니다. 판단 답이 형식에 맞고 끝까지 온 경우만이에요(빈 답·형식 어긋난 답·끊긴 답은
    // 판단 실패로 보고 아래에서 예전처럼 다시 조사). 무엇을 기다리는지도 모르면 역시 예전처럼 멈춥니다.
    const unverifiedOnly = removedItems && ungrounded > 0 && ungrounded >= parsed.items.length;
    if (!proposed.length && !questions.length && !base.held.length && missingSource && !r.blocked?.length && waitsFromBrief.length &&
        parsed.formatOk && !r.partial && (removedItems ? unverifiedOnly : parsed.verdict === 'no')) {
      defer(waitsFromBrief);
      return;
    }
    if (this.local(roomId).deferredPlanId) this.setLocal(roomId, { deferredPlanId:null });
    if (!proposed.length && !questions.length && !base.held.length && removedItems) {
      o.emit('log', roomId, o.logs.appendLog(roomId, { ...base, status:'empty', text:notes.join('\n') }));
      // 제안한 할 일이 모두 원문 근거 확인에서 빠졌으면 조용히 끝내지 않습니다: 그대로 두면 단계에 할 일도 "할 일 없음"도 없어
      // 아무도 모른 채 멈춥니다. 판단 실패로 보고 몇 번 다시 판단하고, 그래도 안 되면 진행 현황에 [다시]와 알림을 보입니다(planFailed).
      // 이미 등록된 일과 같아서 빠진 것 등은 예전처럼 기록만 남기고 끝냅니다(할 일이 이미 있음).
      if (unverifiedOnly) {
        finish('failed');
        throw friendly(t('notes.local.flowRun.unverified'), 'ungrounded_plan');
      }
      finish('done');
      this.report(roomId);
      return;
    }
    if (!parsed.items.length && !questions.length && !base.held.length) {
      if (missingSource || r.blocked?.length || notes.length) {
        finish('failed');
        throw friendly(t('notes.local.flowRun.unchecked'), 'unread_basis');
      }
      // 답 형식이 어긋났거나 "있음"인데 할 일이 없으면 판단하지 못한 것입니다(다시 조사).
      if (!parsed.formatOk || parsed.verdict !== 'no') {
        finish('failed');
        throw friendly(t('notes.local.flowRun.badFormat'));
      }
      finish('done');
      // "이 단계에서 내 역할이 할 일이 없다"고 판단했으면 사람의 승인 없이 방에 "할 일 없음"을 표시합니다(담당 단계도 같음).
      // 이유 한 줄은 방 구성원이 모두 보므로, 비밀값처럼 보이거나 이 방이 "올리기 전에 내가 확인"이면 이유 없이 표시만 올립니다.
      // 내보내기 검사(runAi)에서 비밀값 모양을 가린 답이면(secretKinds) 가린 이유도 올리지 않아요.
      const why = secretKinds.size || sensitiveReason(parsed.why) || o.reviewFirst(roomId) ? '' : parsed.why;
      try {
        // 판단을 파싱한 직후에도 한 번 더 확인합니다. 최신성 확인과 요청 사이에
        // 단계가 재방문되면 서버가 예전 판단으로 pass를 기록하지 않게 합니다.
        await o.conn.api('POST', `/api/rooms/${roomId}/stage/pass`, {
          stageId, note: why, byAi: true, expectedStageId: stageId, expectedStageSeq: latest.room.stageSeq, expectedPlanRevision:latest.room.planRevision,
        });
      } catch (e) {
        if (PASS_QUIET.has(e.code)) return; // 그 사이 단계가 넘어갔거나 내가 할 일을 올렸으면 표시할 필요가 없습니다.
        throw e;
      }
      const params = { stage: label, why: parsed.why || '' };
      o.emit('log', roomId, o.logs.appendLog(roomId, { ...base, status: 'passed', why: parsed.why, text: t('notes.local.flowRun.passed', params) })); // 이 Mac 의 기록 글(화면은 단계 이름·까닭으로 다시 그려요)
      o.emit('notice', roomId, t('notes.local.flowRun.passed', { ...params, stage: oneLineName(stageNameOf({ label }, t), 40) }));
      return;
    }
    finish('done');
    const duplicateReason = [
      dupes.length ? t('notes.local.flowRun.dupDone', { list: dupes.map((x) => `「${short(x)}」`).join(', ') }) : '',
      openDupes.length ? t('notes.local.flowRun.dupOpen', { list: openDupes.map((x) => `「${short(x)}」`).join(', ') }) : '',
    ].filter(Boolean).join(' ');
    const reason = !parsed.formatOk ? t('notes.local.flowRun.planFormat')
      : (secretKinds.size ? t('notes.local.orch.secretReview', { kinds: [...secretKinds].slice(0, 3).join(', ') }) : '')
        || sensitiveReason(...parsed.items.flatMap((i) => [i.title, i.note]), ...questions.map((q) => q.text)) || ((r.blocked || []).length ? t('notes.local.flowRun.blockedResearch') : '')
        || (missingSource ? t('notes.local.flowRun.missingSource') : duplicateReason);
    const entry = o.logs.appendLog(roomId, { ...base, status: 'pending', reason, text: planText(cur.stage.label, parsed.items, questions, base.held) });
    o.emit('log', roomId, entry);
    o.emit('flowReview', roomId, { kind: 'plan', entry, roomTitle: snap.room.title });
  }

  // 화면에서 고친 질문 목록: 이 방의 구성원(나와 중지된 계정은 빼고)에게 가는 것만 받습니다.
  cleanQuestions(list, members, meId, max = PLAN_QUESTIONS_MAX) {
    const out = [];
    for (const q of Array.isArray(list) ? list.slice(0, max) : []) {
      const text = String(q?.text || '').trim().slice(0, 2000);
      const who = (members || []).find((m) => m.userId === q?.to && !m.disabled && m.userId !== meId);
      if (!text) continue;
      if (!who) throw friendly(t('notes.local.flowRun.ownerNotHere'), 'bad_target');
      out.push({ to: who.userId, toName: who.name, text });
    }
    return out;
  }

  // 제안·결과 하나는 한 번에 한 번만 처리합니다(단추를 겹쳐 눌러도 할 일·글이 두 번 올라가지 않게).
  async once(entryId, fn) {
    if (this.resolving.has(entryId)) throw friendly(t('notes.local.flowRun.alreadyHandling'), 'busy');
    this.resolving.add(entryId);
    try {
      return await fn();
    } finally {
      this.resolving.delete(entryId);
    }
  }

  /**
   * 확인 대기 중인 제안을 승인하거나 거절합니다.
   * edited: { items?: [{ title, note }], questions?: [{ to, text }] } 고치거나 뺀 목록. 주지 않은 것은 제안 그대로.
   * 거절하면 그 단계가 아직 지금 단계일 때 "할 일 없음"(직접 표시)으로 남깁니다(응답한 것으로 쳐 단계가 멈추지 않게).
   */
  resolvePlan(roomId, entryId, action, edited = {}) {
    return this.once(entryId, async () => {
      const o = this.o;
      const entry = o.logs.readLog(roomId).find((x) => x.id === entryId);
      if (entry?.type === 'plan' && entry.status === 'expired' && entry.code) throw friendly(entry.reason, entry.code);
      if (!entry || entry.type !== 'plan' || entry.status !== 'pending') throw friendly(t('notes.local.flowRun.suggestionHandled'));
      const stillMember = o.roomGuard(roomId);
      const ensure = () => {
        if (!stillMember()) throw friendly(t('notes.local.flowRun.accountOrChannel'), 'session_changed');
      };
      const update = patch => {
        ensure();
        o.emit('log', roomId, o.logs.updateLog(roomId, entryId, patch));
        this.report(roomId);
      };
      const clientId = `plan-${entryId}`;
      const lookup = () => o.conn.api('GET', `/api/rooms/${roomId}/plans/sent/${clientId}`);
      const accept = receipt => {
        if (!receipt || ![receipt.tasks, receipt.questions, receipt.reused].every(n => Number.isSafeInteger(n) && n >= 0)) {
          throw friendly(t('notes.local.flowRun.approvalUnknown'), 'server_error');
        }
        update({ status: 'approved', publishPending:false, receipt, reason:'' });
        if (entry.held?.length && o.logs.readLog(roomId).findLast(e => e.type === 'plan')?.id === entry.id) {
          this.setLocal(roomId, {deferredPlanId:entry.id});
          this.report(roomId);
        }
        this.schedule(roomId);
        return {tasks:receipt.tasks, questions:receipt.questions, ...(receipt.reused ? {reused:receipt.reused} : {}), failed:[]};
      };
      if (entry.publishPending || action === 'check') {
        if (!entry.publishPending) return {pending:false, unposted:true};
        const {receipt} = await lookup();
        ensure();
        if (receipt) return accept(receipt);
        update({publishPending:false, reason:t('notes.local.flowRun.notRegistered')});
        return {pending:false, unposted:true};
      }
      // 현재 단계와 지침을 확인한 후 서버에도 검토한 판 번호를 보냅니다.
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
      ensure();
      const cur = currentStage(snap.room);
      const expired = this.expiredPlan(entry, snap.room, snap.room.archived ? null : cur);
      if (expired) {
        update({ status: 'expired', reason:expired.message, code:expired.code });
        this.schedule(roomId);
        throw expired;
      }
      if (action === 'decline') {
        // 보류만 있는 제안(지금 할 수 있는 일은 없고 기다리는 일만 있음)은 "할 일 없음"으로 표시하지 않습니다(단계가 넘어가지 않게, 기다리는 일이 남도록).
        const hasWait = !!entry.held?.length;
        if (!hasWait) {
          try {
            await o.conn.api('POST', `/api/rooms/${roomId}/stage/pass`, { stageId: entry.stageId, note: '', byAi: false, expectedStageId: entry.stageId, expectedStageSeq: snap.room.stageSeq, expectedPlanRevision:snap.room.planRevision });
          } catch (err) {
            ensure();
            if (['stage_changed','guide_changed'].includes(err.code)) update({ status:'expired', reason:err.message });
            if (err.code !== 'has_tasks') throw err;
          }
        }
        if (hasWait) this.setLocal(roomId, { deferredPlanId:entry.id });
        update({ status: 'declined' });
        this.report(roomId);
        this.schedule(roomId);
        return { tasks: 0, questions: 0, failed: [] };
      }
      const mates = new Map(splitMates(snap, o.me.id).map(m => [m.userId, m.name]));
      const items = (edited.items ?? entry.items ?? []).map(item => {
        const title = oneLineName(item.title, TASK_TITLE_MAX);
        if (!title) throw friendly(t('notes.local.flowRun.titleRequired'), 'bad_title');
        const note = String(item.note || '').trim().slice(0, TASK_NOTE_MAX);
        if (!item.ownerId || item.ownerId === o.me.id) return {title, note};
        if (!mates.has(item.ownerId)) throw friendly(t('notes.local.flowRun.pickSplit'), 'bad_owner');
        return {title, note, ownerId:item.ownerId, ownerName:mates.get(item.ownerId)};
      });
      const questions = this.cleanQuestions(edited.questions ?? entry.questions, snap.members, o.me.id);
      if (!items.length && !questions.length) throw friendly(t('notes.local.flowRun.noTodoReject'));
      if (items.some(item => this.matchingTask(snap.tasks || [], item, item.ownerId || o.me.id, entry.stageId, snap.room.stageSeq))) {
        throw friendly(t('notes.local.flowRun.duplicate'), 'duplicate_plan_task');
      }
      const ordered = [...items.filter(i => !i.ownerId), ...items.filter(i => i.ownerId)];
      const expectedOwnerTaskHeads = {};
      for (const item of items) expectedOwnerTaskHeads[item.ownerId || o.me.id] = 0;
      for (const task of snap.tasks || []) {
        if (task.status !== 'dropped' && task.stageId === entry.stageId && task.stageSeq === snap.room.stageSeq && Object.hasOwn(expectedOwnerTaskHeads, task.ownerId)) {
          expectedOwnerTaskHeads[task.ownerId] = Math.max(expectedOwnerTaskHeads[task.ownerId], task.id);
        }
      }
      // 새로 올릴 질문 글은 봇이 받는 사람에게 맞춰 다시 써요(에이전트 → 봇 → 채널). 내가 고치지 않은 질문이고 그 사람(또는 모두)에게 가는 전달 항목이
      // 있을 때만 다시 쓰고, 아니면(고침·목록 없음·봇 꺼짐·빠짐) 내가 승인한 그 글을 내 이름으로 올려요.
      const asked = [];
      for (const q of questions) {
        const same = openSimilarQuestion(snap.messages, q.to, q.text);
        if (same) { asked.push({to:q.to, existingId:same.id}); continue; }
        const role = (snap.members || []).find((m) => m.userId === q.to)?.role || '';
        const untouched = (entry.questions || []).some((x) => x.to === q.to && String(x.text || '').trim() === q.text);
        const mine = untouched ? (entry.deliver || []).filter((it) => it.to === 'all' || it.to === q.toName || (role && it.to === role)) : [];
        const rel = await o.relayToChannel(roomId, { body: q.text, items: mine.length ? mine : null, kind: 'plan', snap });
        ensure();
        asked.push({to:q.to, text:rel.text, ...relayFields({ relayBy: rel.by, original: relayOriginal(rel) })});
      }
      const body = {
        clientId, expectedStageId:entry.stageId, expectedStageSeq:snap.room.stageSeq,
        expectedPlanRevision:snap.room.planRevision ?? 0, expectedOwnerTaskHeads,
        items:ordered.map(i => ({stageId:entry.stageId, title:i.title, note:i.note, byAi:true, ...(i.ownerId ? {ownerId:i.ownerId} : {})})),
        questions:asked,
      };
      // 저장 후 응답만 유실되거나 앱이 닫혀도 검토한 항목·수신자를 그대로 확인할 수 있습니다.
      update({items, questions, text:planText(entry.stageLabel || cur.stage.label, items, questions), publishPending:true});
      try {
        const {receipt} = await o.conn.api('POST', `/api/rooms/${roomId}/plans/approve`, body);
        return accept(receipt);
      } catch (e) {
        ensure();
        if (uncertainPost(e)) {
          const {receipt} = await lookup();
          ensure();
          if (receipt) return accept(receipt);
        }
        if (e.code === 'stage_changed' || e.code === 'guide_changed') {
          update({status:'expired', publishPending:false, reason:e.message});
          this.schedule(roomId);
        } else {
          update({publishPending:false});
        }
        if (e.code === 'not_found') throw friendly(t('notes.local.flowRun.serverSuggest'));
        throw e;
      }
    });
  }

  // ---------- 맡기(같은 역할이 여럿인 단계. docs/flow-design.md 3절 "맡기")

  /**
   * 화면의 [내가 맡기]·[맡기 그만두기]·[맡지 않기].
   * - 'take': 같은 역할의 다른 사람이 맡았지만 아직 아무 할 일도 시작하지 않았으면, 그 사람이 맡은 끝나지 않은 할 일을 모두 넘겨받습니다.
   * - 'release': 내가 맡은 이 단계의 끝나지 않은 할 일을 '안 함'으로 돌리고 "할 일 없음"(직접 표시)을 남깁니다. 같은 역할의 다음 사람이 이어 맡습니다.
   *   이번 방문에 끝낸 내 할 일이 있으면 하지 않습니다(남은 할 일은 하나씩 '안 함'으로).
   * - 'decline': 남이 맡긴 내 할 일 하나(taskId, 아직 시작하지 않음)를 맡긴 사람에게 돌려보냅니다.
   * - 'recall': 내가 분담을 요청한, 아직 승인되지 않은 할 일 하나(taskId)를 거둬 내 할 일로 되돌립니다.
   */
  async claim(roomId, action, taskId = null) {
    const o = this.o;
    const meId = o.me.id;
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    const cur = snap?.room && !snap.room.archived ? currentStage(snap.room) : null;
    if (!cur) throw friendly(t('notes.local.flowRun.noStage'), 'no_stage');
    const seq = Number(snap.room.stageSeq) || 0;
    const here = (snap.tasks || []).filter((t) => t.stageId === cur.stage.id && t.status !== 'dropped' && (Number(t.stageSeq) || 0) === seq);
    const g = claimOf({ stage: cur.stage, members: snap.members || [], tasks: snap.tasks, stageSeq: seq, userId: meId, last: !cur.next });
    const running = this.active.get(roomId);
    const patch = (t, body) => o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${t.id}`, taskPatch(t, body));
    if (action === 'take') {
      if (!g || g.claimer == null || g.claimer === meId) throw friendly(t('notes.local.flowRun.noOwnerToTake'), 'no_claim');
      const theirs = here.filter((t) => t.ownerId === g.claimer);
      if (theirs.some((t) => t.status !== 'todo')) throw friendly(t('notes.local.flowRun.ownerStarted'), 'task_started');
      for (const t of theirs) await patch(t, { ownerId: meId });
      if ((snap.passes || []).some((x) => x.stageId === cur.stage.id && x.userId === meId)) await o.conn.api('POST', `/api/rooms/${roomId}/stage/pass/cancel`, { stageId: cur.stage.id }).catch(() => {});
    } else if (action === 'release') {
      const mine = here.filter((t) => t.ownerId === meId);
      if (mine.some((t) => t.status === 'done')) throw friendly(t('notes.local.flowRun.doneCantHand'), 'has_done');
      this.recall(roomId); // 기다리던 [시작]도 거둬요
      // 내 AI가 일하는 중이면 멈춘 뒤 넘깁니다(고친 파일은 그대로, 그 할 일의 결과는 만들지 않음).
      if (running) {
        this.halt(roomId);
        for (let i = 0; i < 600 && this.active.has(roomId); i++) await new Promise((r) => setTimeout(r, 50));
        if (this.active.has(roomId)) throw friendly(t('notes.local.flowRun.notStopped'), 'busy');
        this.setLocal(roomId, { stopped: false });
      }
      const fresh = await o.conn.api('GET', `/api/rooms/${roomId}`);
      // 처음 읽은 뒤 멈추기 전에 내 AI가 끝낸 할 일이 있을 수 있어 멈춘 뒤의 상태로 다시 봅니다(아무것도 거두기 전에).
      if ((fresh.tasks || []).some((t) => t.stageId === cur.stage.id && t.ownerId === meId && t.status === 'done' && (Number(t.stageSeq) || 0) === seq)) throw friendly(t('notes.local.flowRun.doneCantHand'), 'has_done');
      const left = (fresh.tasks || []).filter((t) => t.stageId === cur.stage.id && t.ownerId === meId && ['todo', 'doing', 'waiting'].includes(t.status) && (Number(t.stageSeq) || 0) === seq);
      for (const t of left) await patch(t, { status: 'dropped' });
      // 내가 분담을 요청했지만 아직 승인되지 않은 할 일도 거둡니다(받은 사람의 카드도 사라짐).
      const asked = (fresh.tasks || []).filter((t) => t.stageId === cur.stage.id && t.ownerId !== meId && taskCreator(t) === meId && t.status === 'todo' && (Number(t.stageSeq) || 0) === seq);
      for (const t of asked) await patch(t, { status: 'dropped' });
      await o.conn.api('POST', `/api/rooms/${roomId}/stage/pass`, { stageId: cur.stage.id, note: '', byAi: false });
    } else if (action === 'recall') {
      // 거두기: 내가 분담을 요청했지만 아직 승인되지 않은 할 일을 내 할 일로 되돌립니다(내가 잠근 내용 그대로라 다시 승인할 필요 없음).
      const task = here.find((x) => x.id === taskId);
      if (!task || task.ownerId === meId || taskCreator(task) !== meId || task.status !== 'todo') throw friendly(t('notes.local.flowRun.onlyWithdraw'), 'no_task');
      await patch(task, { ownerId: meId });
    } else if (action === 'decline') {
      const task = here.find((x) => x.id === taskId);
      if (!task || task.ownerId !== meId || taskCreator(task) === meId) throw friendly(t('notes.local.flowRun.onlySplitReturn'), 'no_task');
      if (task.status !== 'todo' || running?.taskId === task.id) throw friendly(t('notes.local.flowRun.startedNoReturn'), 'task_started');
      // 다시 잠그지 않고 올린 사람에게 되돌립니다(그 사람이 다시 승인할 필요 없음, 그 사람에게는 알림 한 줄).
      await patch(task, { ownerId: taskCreator(task) });
    } else throw friendly(t('notes.local.solo.requestFailed'), 'bad_action');
    this.schedule(roomId);
    return this.state(roomId);
  }

  /**
   * 남이 맡긴 할 일의 확인 카드: [승인]하면 내가 제목·메모를 다시 잠가(고친 값이 있으면 그것으로) 내 승인으로 남기고 내 AI가 작업합니다.
   * [거절]하면 맡긴 사람에게 돌려보냅니다([맡지 않기]와 같음). edited: { title?, note? }
   */
  resolveAssigned(roomId, taskId, action, edited = {}) {
    return this.once(`assigned:${taskId}`, async () => {
      const o = this.o;
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
      const task = (snap.tasks || []).find((t) => t.id === taskId);
      if (!task || !givenTask(task, o.me.id) || task.locked) throw friendly(t('notes.local.flowRun.todoHandled'), 'no_task');
      const expectedRevision = Number.isSafeInteger(edited?.expectedRevision) ? edited.expectedRevision : task.revision;
      const withRevision = (patch) => Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 ? { ...patch, expectedRevision } : patch;
      if (action === 'decline') {
        await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${taskId}`, withRevision({ ownerId: taskCreator(task) }));
      } else {
        // 보내는 꼴은 글쓴이 비교와 같은 함수(core/content.mjs sentTaskTitle·sentTaskNote)
        const title = sentTaskTitle(edited?.title ?? task.title);
        if (!title) throw friendly(t('notes.local.flowRun.todoRequired'), 'bad_title');
        await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${taskId}`, withRevision({ title, note: sentTaskNote(edited?.note ?? task.note ?? '') }));
      }
      this.given.set(roomId, this.assigned(roomId).filter((x) => x.id !== taskId));
      this.report(roomId);
      this.schedule(roomId);
      return this.state(roomId);
    });
  }

  // ---------- 작업

  /**
   * [시작](3a-2): 내 할 일 하나를 내 작업 공간에서 지금 진행합니다(자동 진행이 꺼져 있어도, 멈춰 둔 일이어도). Mac 화면·폰(ws.flowStart)이 같은 길을 써요.
   * - 작업 공간이 없으면 사람이 누른 [시작]·[지시 더하기](open)만 먼저 열어요. 열기 규칙은 [작업 공간 열기]와 같아요: 폴더가 없으면 no_folder,
   *   다른 Mac 에 열려 있으면 Mac 은 넘겨받기 확인 창·폰은 안내, 옮기지 않은 옛 세션이 있으면 carry 를 정해 달라고 ws_choose. 앱이 스스로 이어 하는 길은 열지 않고 no_workspace 로 멈춰요.
   * - 그 차례에 남의 글이 들어가고 작업 공간 승인 방식이 모든 권한 건너뛰기면, 실행 자리 밖에서 확인 카드를 한 번 띄워요(gate). 카드가 떠 있는 동안
   *   작업 공간을 잠가(열기·닫기·차례를 막음) 기다리고, 답한 뒤 할 일을 다시 읽어 차례가 넘어갔거나 할 일이 사라졌으면 시작하지 않아요.
   * opts: { open?: boolean, carry?: boolean|null, confirmTakeover?: Function(Mac 만), pickFolder?: Function(폰), extra?: string(지시 더하기) } → 흐름 상태(+ cancelled)
   */
  async start(roomId, taskId, opts = {}) {
    if (this.cards.has(roomId)) throw keyedFriendly((tr) => flowStartText(tr).cardOpen, 'busy');
    if (this.starting.has(roomId) || this.active.has(roomId)) {
      if (opts.open) return this.queueStart(roomId, taskId, opts);
      throw keyedFriendly((tr) => flowStartText(tr).busy, 'busy');
    }
    this.loadLine(roomId); // 다시 켠 직후 방을 읽기 전에 온 [시작]: 저장한 줄을 먼저 이어받아요
    // 같은 방의 [시작]은 한 번에 하나만(Mac·폰에서 거의 함께 눌러도 둘째는 busy). 확인 카드를 기다리는 동안에도 잡아 둬요.
    const gen = this.genOf(roomId);
    const { extra, ...rest } = opts;
    const begun = { taskId, gen, opts: rest, item: this.lineItem(roomId, taskId), mark: this.lineItem(roomId, taskId)?.mark || null, off: false, notes: [] }; // notes: 이 [시작]이 받아 둔 지시(시작하지 못하면 거둠)
    this.starting.set(roomId, begun);
    let keep = false; // 줄에 그대로 둠(앞 일의 결과를 확인하거나 도는 일이 끝나면 다시, 또는 서 있던 할 일을 다시 누른 것만 실패함)
    try {
      return await this.startNow(roomId, taskId, { ...opts, begun });
    } catch (e) {
      // 기다리는 사이 거둔 [시작]: 까닭을 말할 것 없이 취소한 것과 같아요
      if (gen === this.genOf(roomId) && this.recalled(roomId, begun)) return { ...this.state(roomId), cancelled: true };
      keep = !opts.fromLine || ['pending', 'busy'].includes(e?.code);
      // 다른 할 일의 결과가 확인을 기다림: 사람이 누른 것은 돌려보내지 않고 줄에 서서, 그 결과를 확인하면 시작해요. 이 할 일의 결과가 남았으면 그것부터예요([확인하기]가 이 할 일의 줄에 있어요)
      if (e?.code === 'pending' && gen === this.genOf(roomId) && opts.open && !opts.fromLine && (opts.replace || !this.results(roomId).some((r) => r.taskId === taskId))) {
        this.starting.delete(roomId);
        return this.atOnce(roomId, () => { this.dropNotes(roomId, taskId, begun.notes.splice(0)); begun.mark = null; return this.queueStart(roomId, taskId, opts); });
      }
      if (!keep && gen === this.genOf(roomId)) this.atOnce(roomId, () => { this.keepWhy(roomId, begun.item, e); this.leaveLine(roomId, begun.mark); }); // 까닭을 남긴 뒤에 줄에서 빼요
      throw e;
    } finally {
      if (this.starting.get(roomId) === begun) this.starting.delete(roomId); // 로그아웃한 뒤 새로 시작한 것은 그대로
      if (gen === this.genOf(roomId)) this.atOnce(roomId, () => { // 로그아웃·앱 끄기로 거둔 것은 받은 지시와 저장한 줄을 그대로 둬요
        if ((!keep || (begun.stood && !begun.twice)) && begun.mark) this.leaveLine(roomId, begun.mark);
        if (begun.notes.length) this.dropNotes(roomId, taskId, begun.notes); // 시작하지 못했다고 답하니 글은 입력칸에 그대로 있어요
      });
      // 넘겨받기나 폴더 선택을 취소하거나 시작하지 못해 도는 일이 없으면, 그동안 누른 다른 [시작]을 바로 이어서 해요(남겨 두면 나중에 갑자기 시작해요).
      // 줄에 선 [시작](fromLine)은 runQueued 가 다음 것을 불러요(앞의 것이 결과 확인을 기다리면 그대로 맨 앞에 있어요).
      if (!opts.fromLine && this.queued.has(roomId) && !this.active.has(roomId)) this.schedule(roomId);
    }
  }

  /**
   * 다른 일을 하는 중에 사람이 누른 [시작]·[지시 더하기]: "끝난 뒤에 다시 눌러 주세요"라고 돌려보내지 않고 기억했다가 그 일이 끝나면 시작해요(D-24).
   * 여럿이면 건 차례대로 하나씩 해요(S2A-38). 같은 할 일은 한 번만 서고(다시 눌러도 제자리), 줄마다 기다리는 중임이 보이고 [시작 취소]로 거둘 수 있어요. 방 상태에도 적어 앱을 다시 켜도 이어 기다려요(loadLine).
   */
  queueStart(roomId, taskId, { extra = '', ...opts } = {}) {
    this.loadLine(roomId);
    const now = this.active.get(roomId);
    const began = this.starting.get(roomId);
    if (began && began.gen !== this.genOf(roomId)) throw keyedFriendly((tr) => flowStartText(tr).busy, 'busy'); // 방을 나가거나 로그아웃해 거두는 중인 [시작]
    if (now?.kind === 'work' && now.taskId === taskId) return this.state(roomId); // 이미 그 일을 하는 중
    if (began?.taskId === taskId && !extra && !this.recalled(roomId, began)) { // 거의 함께 두 번 누름: 먼저 누른 것으로 충분
      this.standBegun(roomId, began);
      began.twice = true; // 됐다고 답했으니, 먼저 누른 것이 실패해도 줄에 남아 이어서 해요
      return this.state(roomId);
    }
    const title = this.incoming(roomId).find((x) => x.taskId === taskId)?.title || this.taskNames.get(roomId)?.get(taskId)?.title || '';
    const line = this.queued.get(roomId) || [];
    const old = this.lineItem(roomId, taskId);
    if (old?.opts.replace) opts.replace = true; // 더한 지시로 선 것을 다시 눌러도 그 지시로 이어 해요
    const own = began?.taskId === taskId && began.stood; // 그 [시작]을 준비하는 사이 더한 지시: 앞의 것을 카드에서 취소해도 남게 따로 서요
    if (own) Object.assign(began, { mark: null, stood: false });
    const item = { taskId, title, opts, mark: (!own && old?.mark) || {}, saved: { ...this.revs.get(roomId)?.get(taskId), card: old?.saved.card === true }, shown: old?.shown };
    this.atOnce(roomId, () => {
      if (extra) this.keepNotes(roomId, taskId, [extra]); // 취소하거나 앱을 꺼도 다음 [시작]에 담겨요
      this.setLine(roomId, old ? line.map((q) => (q === old ? item : q)) : [...line, item]);
      this.clearLineHeld(roomId, (id) => id === taskId);
    });
    this.noteAccess(roomId, item, true);
    this.report(roomId);
    return this.state(roomId);
  }

  /** 줄을 바꾸는 한 곳: 메모리와 방 상태에 함께 적어요 */
  setLine(roomId, line) {
    if (line.length) this.queued.set(roomId, line); else this.queued.delete(roomId);
    this.saveLine(roomId);
  }
  /**
   * 저장한 줄은 늘 메모리의 줄과 같은 모양이에요(끄는 중에도). 줄에서 나왔지만 아직 실행 자리를 기다리는 할 일도 맨 앞에 함께 적어요.
   * 끄느라 실행되지 못한 할 일은 줄의 맨 앞으로 돌아와(standAgain) 메모리와 파일 어느 쪽에서도 사라지지 않아요. 로그아웃·앱 끄기로 메모리를 비운 뒤(lineOff)에는 고치지 않아요.
   */
  saveLine(roomId) {
    if (this.lineOff || !this.o.me) return;
    this.loadLine(roomId); // 아직 읽지 않은 줄을 빈 줄로 덮지 않게
    const active = this.active.get(roomId);
    const ahead = active?.kind === 'work' && active.asked && !active.started && !active.cancelled ? [{ ...active, opts: active }] : [];
    const line = [...ahead, ...(this.queued.get(roomId) || [])].map((q) => ({ ...q.saved, taskId: q.taskId, title: q.title || '', ...(q.opts?.replace ? { replace: true } : {}) }));
    if (line.length || this.local(roomId).line) this.setLocal(roomId, { line: line.length ? line : undefined });
  }
  /** 아직 준비하는 [시작](확인 카드를 기다리거나 두 번 누름)을 줄에도 적어 둬요: 그사이 앱이 꺼져도 사라지지 않아요. 시작하거나 거두면 줄에서 빠져요(start) */
  standBegun(roomId, begun) {
    const { taskId, opts } = begun;
    if (begun.mark || this.lineItem(roomId, taskId)) return; // 이미 줄에 있음(준비하는 사이 더한 지시도)
    begun.mark = {}; begun.stood = true;
    begun.item = { taskId, title: this.taskNames.get(roomId)?.get(taskId)?.title || '', opts, mark: begun.mark, saved: { ...this.revs.get(roomId)?.get(taskId), card: false } };
    this.setLine(roomId, [begun.item, ...(this.queued.get(roomId) || []).filter((q) => q.taskId !== taskId)]);
    this.noteAccess(roomId, begun.item, true);
  }
  /** 확인 카드를 띄움: 답할 때까지 줄에도 두고 "아직 답하지 않음"(card)을 함께 적어요. 다시 켠 뒤 카드가 필요 없어졌어도 혼자 시작하지 않아요(startNow) */
  standCard(roomId, begun) {
    this.standBegun(roomId, begun);
    const q = this.lineItem(roomId, begun.taskId);
    if (!q) return;
    q.shown = true;
    q.saved.card = true;
    this.saveLine(roomId);
  }
  /** 하던 할 일을 줄의 맨 앞에 다시 세워요(finished). 실행되지 못한 것은 건 때의 값 그대로, 한 번 돈 것은 지금 값을 다시 읽어 적어요 */
  standAgain(roomId, { taskId, title, saved, unrun }, opts) {
    this.setLocal(roomId, { mine: (this.local(roomId).mine || []).filter((id) => id !== taskId) });
    const item = { taskId, title, opts, mark: {}, saved: Object.assign(unrun ? saved : {}, { card: opts.gateRetry === true }) };
    this.setLine(roomId, [item, ...(this.queued.get(roomId) || []).filter((q) => q.taskId !== taskId)]);
    if (!unrun) this.noteAccess(roomId, item, true);
  }
  /** 건 때의 할 일(task: 방금 다시 읽어 봄)·플랫폼·승인 방식을 적어 둬요(앱을 다시 켠 뒤 견줌). q: 줄의 것이거나 실행 자리를 기다리는 것 */
  noteAccess(roomId, q, task = false) {
    if (!this.o.flowAccess) return;
    const read = async () => { const x = (await this.o.conn.api('GET', `/api/rooms/${roomId}`))?.tasks?.find((y) => y.id === q.taskId); return x ? { rev: x.revision ?? null, status: x.status } : {}; };
    this.track(Promise.all([this.accessNow(roomId), task ? read().catch(() => ({})) : {}]).then(([now, seen]) => { Object.assign(q.saved, now, seen); this.saveLine(roomId); }));
  }
  async accessNow(roomId) {
    const ai = (this.o.workspaceAi ? this.o.workspaceAi(roomId) : this.o.roomAi?.get(roomId)) || '';
    return { ai, access: await Promise.resolve(this.o.flowAccess(roomId, ai)).catch(() => null) };
  }
  /** 앱을 껐다 켬: 저장한 줄을 한 번 이어받아요. 앱이 꺼질 때 돌던 앞의 할 일이 있었으면 그 결과가 없으니 이어 하지 않고 까닭과 [시작]을 남겨요 */
  loadLine(roomId) {
    if (this.lineOff || !this.o.me || this.loaded.has(roomId)) return;
    this.loaded.add(roomId);
    const { line: kept, doing } = this.local(roomId);
    const line = (Array.isArray(kept) ? kept : []).filter((q) => Number(q?.taskId) > 0);
    if (doing) this.cutLine(roomId, line);
    else if (line.length) {
      this.queued.set(roomId, line.map(({ taskId, title, replace, ...saved }) => ({ taskId, title, opts: { asked: true, ...(replace ? { replace: true } : {}) }, mark: {}, saved, back: true })));
      this.saveLine(roomId);
    }
  }
  cutLine(roomId, line = this.queued.get(roomId)) {
    this.queued.delete(roomId);
    this.atOnce(roomId, () => {
      this.setLocal(roomId, { line: undefined, doing: undefined });
      for (const q of line || []) this.holdLine(roomId, q.taskId, 'cut');
    });
  }
  /** 앱을 끄기 시작함: 아직 실행 자리를 기다리는 할 일에 표시해, 실행되지 못하면 줄로 돌려놓아요(startWork → finished) */
  quitting() { for (const a of this.active.values()) if (a.kind === 'work' && !a.started) a.byQuit = true; }
  /**
   * 끄기를 그만둠: 걸어 둔 줄은 그대로 이어서 기다려요. 끊긴 할 일(doing) 뒤에 선 것만 까닭과 [시작]을 남겨요.
   * 아직 멈추는 중이거나 실행 자리를 기다리는 방은 그 일이 끝날 때 같은 길로 정리해요(finished).
   */
  lineAfterQuit() {
    const rooms = (this.o.store.rooms?.() || []).filter(([, local]) => local?.flow?.doing || local?.flow?.line).map(([id]) => id);
    const plans = [...this.quitPlans];
    this.quitPlans.clear();
    for (const roomId of new Set([...rooms, ...this.queued.keys(), ...plans])) {
      this.loadLine(roomId);
      if (this.active.has(roomId)) continue;
      if (this.local(roomId).doing) this.cutLine(roomId);
      this.report(roomId);
      this.schedule(roomId);
    }
  }
  /** 저장한 줄이 있는 방인지(앱을 다시 켠 뒤 다시 볼 방) */
  hasLine(roomId) { return !!this.local(roomId).line?.length || this.queued.has(roomId); }
  /** 이 Mac 에 이어 볼 것이 남은 방인지: 걸어 둔 줄이나 더한 지시(앱이 꺼졌거나 끊긴 사이 할 일이 넘어갔으면 지시를 정리해 알려요) */
  hasKept(roomId) { return this.hasLine(roomId) || Object.keys(this.local(roomId).carried || {}).length > 0; }
  forgetLine(roomId) {
    this.queued.delete(roomId);
    if (this.local(roomId).line || this.local(roomId).doing) this.setLocal(roomId, { line: undefined, doing: undefined });
  }
  /** 로그아웃·계정 바꾸기: 이 계정이 건 것을 모두 거둬요(저장소가 다른 계정으로 바뀌기 전에 부름) */
  forgetLines() {
    const rooms = (this.o.store.rooms?.() || []).filter(([, local]) => local?.flow?.line || local?.flow?.doing).map(([id]) => id);
    for (const roomId of new Set([...rooms, ...this.queued.keys()])) this.forgetLine(roomId);
    this.loaded.clear();
  }
  /**
   * 앱을 다시 켠 뒤 이어받은 할 일을 혼자 시작해도 되는지(앞의 결과를 확인한 뒤, 시작 바로 앞): 할 일·플랫폼·승인 방식이 건 때와 같고 보내기 허용이 그대로여야 해요.
   * → 다른 것의 이름(없으면 '', 건 때의 것을 모르면 'failed')
   */
  async backDiffers(roomId, saved, task) {
    const known = saved.rev != null || task.revision == null;
    if ((known && (saved.rev ?? null) !== (task.revision ?? null)) || (saved.status && saved.status !== task.status)) return 'changed';
    const now = await this.accessNow(roomId);
    if (saved.ai !== undefined && saved.ai !== now.ai) return 'platform';
    if (saved.access != null && now.access != null && saved.access !== now.access) return 'mode';
    if (!known || !saved.status || saved.ai === undefined || saved.access == null || now.access == null) return 'failed'; // 건 때의 것을 모름(적기 전에 앱이 꺼짐): 바뀌었다고 하지 않아요
    return await this.o.sendOff?.(roomId, now.ai) ? 'consent' : '';
  }
  /** 줄에 섰던 할 일을 시작하지 못함: 까닭과 [시작]을 그 줄에 남기거나, 알림(확인 카드로 다시 걸던 것은 작업 공간 기록의 안내 줄)으로 말해요 */
  keepWhy(roomId, { taskId, back, opts, saved }, e) {
    const o = this.o;
    const notes = this.notesOf(roomId, taskId);
    appLog.info('flow', `기다리던 [시작]을 하지 못했어요 (대화 ${roomId})`, e); // hangul-ok: 이 Mac 의 기록(appLog)
    const why = e?.code === 'line_held' ? e.why : back && !LINE_GONE.has(e?.code) ? 'failed' : ''; // 앱을 다시 켠 뒤 저절로 하던 것은 알림을 띄우지 않아요
    const held = this.markRepeats(roomId, taskId, e, opts.asked !== false) || !!why;
    if (why) this.holdLine(roomId, taskId, why);
    if (notes.length && NOTE_LOST.has(e?.code)) return this.loseNotes(roomId, taskId, notes, e);
    // 실행된 것은 없지만 왜 시작하지 않았는지 알 수 있게(안내 줄은 오류 색 아님)
    if (!held && opts.gateRetry) o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'session', flowTaskId: taskId, text: FLOW_START_TEXT.startFailed(e?.friendly && /[\uAC00-\uD7A3]/.test(e.message) ? e.message : '') }));
    else if (!held && !(saved?.told && LINE_GONE.has(e?.code))) o.emit('notice', roomId, e?.friendly ? e.message : FLOW_START_TEXT.startFailed());
  }
  /** 이어받은 할 일을 시작하지 않음: 까닭과 [시작]을 그 줄에 둬요 */
  holdLine(roomId, taskId, why) {
    this.setLocal(roomId, { lineHeld: [...(this.local(roomId).lineHeld || []).filter((x) => x.taskId !== taskId), { taskId, why }] });
  }
  clearLineHeld(roomId, gone) {
    const held = this.local(roomId).lineHeld || [];
    const left = held.filter((x) => !gone(x.taskId));
    if (left.length < held.length) this.setLocal(roomId, { lineHeld: left.length ? left : undefined });
  }
  lineHeld(roomId) {
    if (this.offRooms.has(roomId)) return [];
    const names = this.taskNames.get(roomId);
    return (this.local(roomId).lineHeld || []).filter((x) => !names || names.has(x.taskId)).map((x) => ({ ...x, ...names?.get(x.taskId) }));
  }

  /**
   * 화면에 보일 기다리는 [시작]들(건 차례대로). 그사이 지워졌거나 남에게 넘어간 할 일은 보이지 않아요(그 차례가 오면 까닭을 알리고 다음으로 넘어감).
   * 확인 카드가 떠 있는 할 일은 기다리는 것이 아니라 답을 받는 중으로 보여요(confirming). 누른 자리에서 준비하는 [시작]도 아직 보이지 않아요(standBegun).
   */
  waitingStarts(roomId) {
    const names = this.taskNames.get(roomId);
    const begun = this.starting.get(roomId);
    const asking = this.cards.get(roomId)?.taskId ?? (begun?.stood ? begun.taskId : null);
    return (this.queued.get(roomId) || []).filter((q) => q.taskId !== asking && (!names || names.has(q.taskId))).map((q) => ({ taskId: q.taskId, title: q.title || names?.get(q.taskId)?.title || '' }));
  }

  lineItem(roomId, taskId) { return (this.queued.get(roomId) || []).find((q) => q.taskId === taskId) || null; }

  /** 줄에서 그 표의 것을 빼요. → 뺐는지 */
  leaveLine(roomId, mark) {
    const line = this.queued.get(roomId) || [];
    const left = line.filter((q) => q.mark !== mark);
    if (left.length === line.length) return false;
    this.setLine(roomId, left);
    return true;
  }

  /**
   * [시작]을 거두는 한 곳([멈추기]·[시작 취소]·보내기 허용 철회·여러 단계 끄기): 줄에서 빼고, 서버 답이나 확인 카드를 기다리는 중인 [시작]도 시작하지 않게 해요.
   * taskId 가 없으면 그 방의 것 모두. 방에서 빠지거나 계정을 바꾸면 줄과 세대(genOf)로 거둬요. → 거둔 것이 있는지
   */
  recall(roomId, taskId = null) {
    this.loadLine(roomId);
    const mine = (id) => taskId === null || id === taskId;
    const line = this.queued.get(roomId) || [];
    const left = line.filter((q) => !mine(q.taskId));
    this.setLine(roomId, left);
    const begun = this.starting.get(roomId);
    const now = !!begun && mine(begun.taskId) && !begun.off;
    if (now) begun.off = true;
    const card = this.cards.get(roomId);
    if (card && mine(card.taskId)) card.abort.abort();
    return now || left.length < line.length;
  }

  /** 기다리는 [시작]이 있는 방들(줄에 섰거나, 시작을 준비하는 중이거나, 정해졌지만 아직 실행 차례를 기다리는 것) */
  pendingRooms() {
    for (const [roomId, local] of this.o.store.rooms?.() || []) if (local?.flow?.line) this.loadLine(roomId); // 아직 이어받지 않은 것도
    return new Set([...this.queued.keys(), ...this.starting.keys(), ...[...this.active].filter(([, a]) => !a.started).map(([roomId]) => roomId)]);
  }

  /** 그 방의 AI 에 더 보내지 않게 됨(보내기 허용 철회·연결 끊기): 기다리는 [시작]을 거둬요. 도는 일은 부른 쪽이 멈춰요 */
  callOff(roomId) {
    const active = this.active.get(roomId);
    if (active && !active.started) return void this.halt(roomId);
    this.recall(roomId);
    this.report(roomId);
  }

  /** 기다리는 사이 거둔 [시작]인지: 거뒀다고 적혔거나, 줄에 서 있던 것이 줄에서 사라짐 */
  recalled(roomId, begun) {
    return begun.off || (!!begun.mark && !(this.queued.get(roomId) || []).some((q) => q.mark === begun.mark));
  }

  genOf(roomId) { return `${this.stopped || 0}:${this.gen.get(roomId) || 0}`; }

  /** [시작 취소]: 그 할 일만 줄에서 빼요. taskId 가 없으면(할 일 번호를 보내지 않는 옛 폰) 그 폰에 보이는 맨 앞의 것 */
  unqueue(roomId, taskId = null) {
    const id = taskId ?? this.waitingStarts(roomId)[0]?.taskId;
    if (id !== undefined && this.recall(roomId, id)) {
      this.dropHeld(roomId, (x) => x === id);
      this.report(roomId);
    }
    return this.state(roomId);
  }

  /** 앞 일이 끝난 뒤(결과를 확인한 뒤) 기다리던 [시작]을 맨 앞부터 하나 이어서 해요. 누른 [시작]과 같은 검사·확인 카드를 그대로 거쳐요. */
  runQueued(roomId) {
    const [q] = this.queued.get(roomId) || [];
    if (!q || this.o.closing || (q.back && !this.o.aiCheck)) return; // 끄는 중이거나, 다시 켠 뒤 플랫폼을 아직 확인하지 않음(확인하면 다시 옴)
    if (this.pausedNow(roomId) || this.active.has(roomId) || this.starting.has(roomId) || this.cards.has(roomId)) return;
    // 확인 카드는 사람이 답할 때까지 떠 있으니, 앱을 끌 때 기다릴 일(stopForQuit)은 카드가 뜨기 전까지예요. 할 일은 줄에 남아 있어요(standCard)
    const carded = new Promise((ok) => { this.lineCard.set(roomId, ok); });
    // 되풀이가 남아 있으면 갑자기 묻거나 저절로 멈추지 않고, 까닭과 [시작]을 그 줄에 둬요(markRepeats)
    const run = this.start(roomId, q.taskId, { ...q.opts, confirmRepeats: null, fromLine: true }).then(() => {
      this.report(roomId);
    }, (e) => {
      if (!this.o.roomGuard(roomId)()) return false;
      // 앞 일의 결과를 아직 확인하지 않았거나 그사이 다른 일이 시작됨: 맨 앞에 그대로 있다가 확인하거나 그 일이 끝나면 다시 이어서
      if (['pending', 'busy'].includes(e?.code)) return true;
      this.report(roomId);
      return false;
    }).then((again) => {
      // 시작하지 못했거나 확인 카드에서 취소함: 뒤에 선 것이 갇히지 않게 이어서 봐요
      if (again !== true && this.queued.has(roomId) && !this.active.has(roomId)) this.schedule(roomId);
    });
    this.track(Promise.race([run, carded]));
  }

  /** [시작]할 수 있는지: 작업 공간을 여는 길이면 폴더는 그 자리에서 고르니(startNow 의 opening 과 같음) 폴더가 없다는 것만으로 막지 않아요. */
  startReady(roomId) {
    const o = this.o; const ai = o.workspaceAi(roomId);
    if (!o.workspaces || o.workspaces.has(roomId)) return { wsReady: o.isReady(roomId, ai), wsNotReady: o.notReadyReason(roomId, ai) };
    const wsNotReady = o.notReadyReason(roomId, ai, { requireFolder: false });
    return { wsReady: !wsNotReady, wsNotReady };
  }

  /**
   * start 의 몸통. 이어 하기([지시 더하기]가 쌓인 뒤·내 답으로 이어 하기)도 이 길로 와서 같은 검사(단계·카드·작업 공간·확인 대기 결과)와
   * 확인 카드 판단을 다시 거쳐요(차례마다 새로 만든 프롬프트로 판단, 앞 차례의 카드 답을 물려받지 않음).
   * opts.replace: 이 할 일의 확인 대기 결과를 새 차례로 바꿈([지시 더하기]) — 확인 대기 검사에서 그 결과를 빼고, 실제로 줄에 선 뒤에만 접어요.
   * opts.asked: 사람이 누르거나 지시해 시작한 차례(되풀이 때문에 멈추면 그 줄을 사람이 건 것으로 남김)
   */
  async startNow(roomId, taskId, { extra = '', replace = false, begun, gateRetry = false, reuseRow = null, open = false, carry = null, confirmTakeover = null, pickFolder = null, confirmRepeats = null, asked = open, fromLine = false } = {}) {
    const o = this.o;
    let opening = open && !!o.workspaces && !this.localWorkspace(roomId); // 이 [시작]이 작업 공간을 열거나 다른 Mac 에서 넘겨받을 때(연 뒤에는 false)
    const stillMember = o.roomGuard(roomId);
    // 이 [시작] 뒤에 방에서 나갔거나(dropRoom) 로그아웃했으면(stop), 또는 그사이 거뒀으면(recall) 카드를 띄우거나 시작하지 않아요.
    // 기다린 자리마다 보고, 시작 바로 앞에서 한 번 더 봐요(그 뒤로는 기다리지 않음). 거둔 것은 start 가 취소로 답해요.
    const alive = () => {
      if (begun.gen !== this.genOf(roomId)) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
      if (this.recalled(roomId, begun)) throw Object.assign(new Error('recalled'), { code: 'recalled' });
    };
    if (this.heldByRepeats(roomId).includes(taskId)) replace = true; // 되풀이 때문에 시작하지 못한 이어 하기를 [시작]으로 이음
    const own = (r) => replace && r.taskId === taskId && !r.publishPending;
    const read = async () => {
      const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
      if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
      alive();
      this.needAgent(snap, roomId, { opening }); // 봇이 꺼져도 작업 공간 에이전트가 있으면 [시작]해요(G6)
      const task = (snap.tasks || []).find((t) => t.id === taskId);
      if (!task) throw friendly(t('notes.local.flowRun.todoNotFound'), 'no_task');
      if (task.ownerId !== o.me.id) throw friendly(t('notes.local.flowRun.onlyMine'), 'not_task_owner');
      if (givenTask(task, o.me.id)) throw friendly(t('notes.local.flowRun.approveSplit'), 'not_approved');
      if (task.locked) throw friendly(t('notes.local.flowRun.waitingMessages'), 'locked');
      if (!['todo', 'doing', 'waiting'].includes(task.status)) throw friendly(t('notes.local.flowRun.alreadyDone', { title: short(task.title) }), 'bad_status');
      // 차례가 넘어간 뒤 늦게 누른 [시작]: 지난 단계(방문)의 할 일은 시작하지 않아요
      const cur = snap.room && !snap.room.archived ? currentStage(snap.room) : null;
      if (!cur || task.stageId !== cur.stage.id || (Number(task.stageSeq) || 0) !== (Number(snap.room.stageSeq) || 0)) throw keyedFriendly((tr) => flowStartText(tr).gone, 'stage_changed');
      if (this.blocking(roomId, task.stageId).some((r) => !own(r))) throw friendly(t('notes.local.flowRun.pendingResult'), 'pending');
      return { snap, task };
    };
    let { snap, task } = await read();
    if (fromLine && begun?.item?.back) { // 앱을 다시 켠 뒤 이어받은 것: 건 때와 같은지 다시 봐요
      const why = await this.backDiffers(roomId, begun.item.saved, task);
      alive();
      if (why) throw Object.assign(new Error('line held'), { code: 'line_held', why });
    }
    const wsAi = () => o.workspaceAi ? o.workspaceAi(roomId, snap.me.ai) : snap.me.ai;
    const why = o.notReadyWhy(roomId, wsAi(), { requireFolder: !opening }); // 여는 길이면 폴더는 openWorkspace 가 봐요
    if (why) throw friendly(t('notes.local.flow.notReadyPlan', why), 'not_ready');
    if (this.active.has(roomId)) throw keyedFriendly((tr) => flowStartText(tr).busy, 'busy');
    if (opening) {
      if (carry === null && !o.workspaces.has(roomId) && o.carrySessions?.(roomId)) throw keyedFriendly((tr) => flowStartText(tr).chooseFirst, { code: 'ws_choose' });
      // 할 일이 첫 요청이라 [채널 내용 먼저 살펴보기]는 묻지 않아요(넘기기 카드가 여는 길과 같음)
      const rec = await o.openWorkspace(roomId, { carry: carry === true, confirmTakeover, pickFolder, firstWork: true, skipFirst: true });
      if (!rec) return { ...this.state(roomId), cancelled: true }; // 넘겨받기 확인 창에서 [취소]
      opening = false;
      alive();
      ({ snap, task } = await read());
      if (this.active.has(roomId)) throw keyedFriendly((tr) => flowStartText(tr).busy, 'busy');
    }
    // 실행하지 못하고 남은 [지시 더하기]가 있으면 이번 차례에 담아요.
    // 남겨 둔 뒤 담당이 바뀐 적이 있으면(앱이 꺼진 동안 넘어갔다 돌아온 할 일) 그 지시는 담지 않고 버려요. 담당이 바뀐 때는 서버 시각이라 이 Mac 시각으로 옮겨 견줘요.
    const ownerAt = Date.parse(task.ownerAt || '') + (Date.now() - (Date.parse(snap.now || '') || Date.now()));
    const stale = this.notesOf(roomId, taskId).filter((x) => Number.isFinite(x.at) && ownerAt > x.at);
    if (stale.length) this.loseNotes(roomId, taskId, stale, { code: 'owner_changed' });
    let kept = this.notesOf(roomId, taskId);
    const more = joinNotes([...kept, { text: String(extra || '').trim() }]);
    // 남의 글이 섞인 차례의 확인(실행 자리 밖): 모든 권한 건너뛰기일 때만 카드, 다른 방식이면 카드 없이 그 방식대로.
    // 판단은 이 차례에 실제로 넣을 프롬프트로 해요(runAi 의 지켜 두는 길과 같은 hasFlowInput).
    // 남은 되풀이는 이 작업을 돌리면 멈춰요: 먼저 묻고, 확인 카드까지 지나 줄에 설 때 멈춰요. 저절로 이어 하는 길은 묻지 않고 시작하지 않아요(repeats_left).
    const stopRepeats = o.askRepeats ? await o.askRepeats(roomId, confirmRepeats) : () => {};
    if (!stopRepeats) return { ...this.state(roomId), cancelled: true };
    alive();
    let gate = { go: true, ask: false, card: false };
    const kind = await this.foreignTurn(roomId, snap, task, more);
    alive();
    if (kind && await o.flowWide(roomId, wsAi())) {
      alive();
      this.atOnce(roomId, () => { // 카드는 답할 때까지 떠 있으니, 그사이 앱이 꺼져도 남게 받아 둬요
        if (extra) begun.notes = this.keepNotes(roomId, taskId, [extra]);
        this.standCard(roomId, begun);
      });
      const answer = await this.askForeign(roomId, task, snap, kind);
      gate = { ...gateDecision(answer), card: true };
      if (!gate.go) return { ...this.state(roomId), cancelled: true };
      ({ snap, task } = await read()); // 카드를 기다리는 사이 할 일이 바뀌었거나 차례가 넘어갔으면 여기서 멈춰요
      if (this.active.has(roomId)) throw keyedFriendly((tr) => flowStartText(tr).busy, 'busy');
      this.requireWorkspace(roomId);
    } else if (fromLine && begun.item && begun.item.saved.card !== false && (begun.item.back || begun.item.shown)) {
      // 답하지 않은 카드가 그사이 필요 없어짐(링크를 지움·방식이 바뀜): 허락받은 적이 없으니 시작하지 않아요. 카드에 답했는지 적지 않던 앞 판의 줄도 같아요
      throw Object.assign(new Error('line held'), { code: 'line_held', why: begun.item.saved.card ? 'card' : 'failed' });
    }
    alive();
    stopRepeats();
    // folded: 이 차례가 접은 확인 대기 결과(줄에 선 뒤 채움). 그 차례가 새 결과를 만들지 못하고 끝나면 startWork 가 되돌려요("보내지 않았으면 결과는 그대로").
    const folded = [];
    const still = new Set(this.notesOf(roomId, taskId).map((x) => x.at));
    kept = kept.filter((x) => still.has(x.at)); // 기다리는 사이 실행하지 못했다고 알린 것은 빼요
    // 시작이 정해짐: 여기서 비로소 줄에서 빼고 이번 지시를 받아요. 준비하는 사이 더한 지시는 이 차례가 끝난 뒤 이어서 해요(finished).
    const notes = this.atOnce(roomId, () => {
      this.clearMarks(roomId, taskId, ['wait', 'mine']);
      if (this.local(roomId).paused) this.setLocal(roomId, { paused: null });
      if (this.local(roomId).stopped) this.setLocal(roomId, { stopped: false }); // [시작]은 멈춘 흐름 작업도 풉니다
      const stood = this.lineItem(roomId, taskId);
      if (stood) this.leaveLine(roomId, stood.mark);
      begun.mark = null;
      if (extra && !begun.notes.length) begun.notes = this.keepNotes(roomId, taskId, [extra]);
      const added = begun.notes;
      this.startWork(roomId, task, { manual: true, askTurn: gate.ask, gated: gate.card, gateRetry, reuseRow, folded, asked, replace, notes: [...kept, ...added] });
      begun.notes = [];
      this.dropHeld(roomId, (id) => id === taskId);
      return [...kept, ...added];
    });
    if (replace) for (const r of this.results(roomId).filter(own)) {
      folded.push({ id: r.id, status: r.status, reason: r.reason });
      o.emit('log', roomId, o.logs.updateLog(roomId, r.id, { status: 'superseded', reason: '' }));
    }
    // 내 지시를 "내 AI" 창에 한 번만 남겨요(실행되지 못하고 다시 담은 지시는 이미 있음)
    const said = new Set(notes.length ? o.logs.readLog(roomId).filter((e) => e.type === 'me' && e.flowTaskId === taskId).map((e) => e.noteAt) : []);
    for (const { text, at } of notes) if (!at || !said.has(at)) o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'me', text, flowTaskId: taskId, noteAt: at }));
    this.setIncoming(roomId, this.incoming(roomId).filter((x) => x.taskId !== taskId), snap.room?.title || '');
    this.report(roomId);
    return this.state(roomId);
  }

  // 이 차례의 작업 프롬프트(runWork 와 같은 재료). 링크에서 읽어 붙일 참고 문서는 읽지 않아요(링크가 있으면 foreignTurn 이 바깥 글로 봄).
  workText(roomId, snap, task, { answers = null, extra = '' } = {}) {
    const o = this.o;
    return workPrompt({ snap, meId: o.me.id, task, answers: answers?.answers || null, selfReplies: this.selfAnswered(roomId, task.id), extraFolders: o.extraFolders?.(roomId) || [], brief: this.briefFor(roomId, snap, task), extra, ...this.workScope(roomId, snap) });
  }

  // 차례 글의 글쓴이 판단 재료: 다른 사람이 있었던 방인지(모르면 참), 다른 사람이 고칠 수 있는 지침이면 그 지침(참고 자료로 넣음)
  workScope(roomId, snap) {
    const o = this.o;
    const shared = o.othersEver ? o.othersEver(roomId, snap) : true;
    // direction: fenced as flow_input when shared, else as the room's own data (workPrompt picks the fence from shared)
    return { shared, guide: o.guideForeign?.(roomId, snap) ? String(snap.room.aiGuide || '') : '', direction: this.directionFor(snap) };
  }

  // 이 차례가 남의 글 차례인지(확인 카드 판단, 3a-2): '' | 'members' | 'external'. runWork 가 실제로 만들 프롬프트와 같은 재료로 만들고,
  // runAi 의 지켜 두는 길과 같은 함수(orchestrator.flowForeignKind)로 봐요(다른 사람이 있었던 방·남의 글 펜스·작업 기억 표시·링크).
  async foreignTurn(roomId, snap, task, extra) {
    const qids = this.questionsOf(roomId, task).qids;
    let answers = null;
    if (qids.length) {
      const got = await this.collectAnswers(roomId, qids);
      if (got.count || task.status === 'waiting') answers = got;
    }
    const text = this.workText(roomId, snap, task, { answers, extra });
    const external = linkList(snap.room?.link).length > 0;
    const own = this.o.flowForeignKind ? this.o.flowForeignKind(roomId, snap, text, { external }) : hasFlowInput(text) || external ? 'members' : '';
    // 그사이 한 일에 남의 글이 든 차례가 있으면(4단계) 이 차례도 남의 글 차례예요. runAi 의 지켜 두는 길과 같은 함수(workspaceDeltaKind, 검토 K3).
    return strongerKind(own, this.o.workspaceDeltaKind?.(roomId, this.o.workspaceAi ? this.o.workspaceAi(roomId, snap.me.ai) : snap.me.ai) || '');
  }

  /**
   * 남의 글 확인 카드(3a-2): "다른 사람의 글이 들어 있어요" [묻고 실행]·[묻지 않고 실행]·[취소].
   * 2b 승인 카드와 같은 부품·대기(main askApproval → ApprovalDialog·폰 승인)로, 실행 자리(slots.run) 밖에서 기한 없이 답할 때까지 기다려요.
   * 기다리는 동안 그 방 작업 공간을 잠가 닫기·열기·다른 차례를 막고, 방에서 나가거나 앱을 끄면(stop·dropRoom) 카드를 거둬요.
   * → 'run' | 'ask' | 'deny'
   */
  async askForeign(roomId, task, snap, kind = 'members') {
    const o = this.o;
    const abort = new AbortController();
    const card = { taskId: task.id, title: oneLineName(task.title, TASK_TITLE_MAX), abort };
    // 잠금을 먼저 잡고(못 잡으면 카드를 띄우지 않음) 카드를 둬요.
    const release = o.workspaces?.hold ? o.workspaces.hold(roomId) : () => {};
    this.cards.set(roomId, card);
    this.lineCard.get(roomId)?.();
    this.report(roomId);
    o.workspaceWaiting?.(roomId);
    try {
      return await o.flowForeignCard({ roomId, roomTitle: snap.room?.title || '', ai: o.workspaceAi ? o.workspaceAi(roomId, snap.me.ai) : snap.me.ai, task: card, signal: abort.signal, kind });
    } finally {
      release();
      if (this.cards.get(roomId) === card) this.cards.delete(roomId);
      this.report(roomId);
      o.workspaceWaiting?.(roomId);
    }
  }

  /**
   * [지시 더하기](3a-2): 같은 작업 공간 세션에서 방향을 고치거나 요구를 더해요.
   * - 그 할 일이 지금 도는 중이면 그 차례에 이어 넣고(steer), 이어 넣을 수 없는 플랫폼·때면 그 차례가 끝난 뒤 같은 세션에서 이어서 해요(finished).
   *   그 차례가 실패·중지되거나 이어 하지 못하면 지시는 남겨 두었다가(carried) 다음 [시작]에 담아요.
   * - 아직 시작 전이면 그 지시를 담아 [시작]과 같게 시작하고(작업 공간 열기·확인 카드 포함),
   * - 끝나서 결과를 확인하기 전이면 지시를 담아 같은 세션에서 다시 하고, 새 차례가 실제로 줄에 선 뒤에 그 결과를 접어요(superseded).
   * → { how: 'steered'|'queued'|'started'|'cancelled'|'left', state } (left: 멈춘 차례라 이어 하지 않고 다음 [시작]에 담음)
   */
  async note(roomId, taskId, text, opts = {}) {
    const o = this.o;
    const body = String(text || '').trim().slice(0, 4000);
    if (!body) throw friendly(t('notes.local.flowRun.addRequired'), 'bad_note');
    const same = () => { const a = this.active.get(roomId); return a?.kind === 'work' && a.taskId === taskId ? a : null; };
    const active = same();
    if (active?.started && !active.cancelled) {
      const stillMember = o.roomGuard(roomId);
      const r = await o.steer(roomId, body).catch(() => ({ ok: false }));
      if (r?.ok && !r.gone) {
        // 에이전트가 읽지 못했거나 한도로 아무것도 못 한 채 끝나면 보내지 않은 말의 줄에 남아요(orchestrator 의 보류). 할 일에는 담지 않아요: 두 곳에 남으면 두 번 가요
        return { how: 'steered', state: this.state(roomId) };
      }
      if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed'); // 그사이 채널에서 나갔거나 로그아웃함: 지운 자료를 다시 만들지 않아요
      if (same() && same() !== active) return this.note(roomId, taskId, body, opts); // 그사이 이 할 일의 다음 차례가 시작됨: 그 차례에 다시
    }
    if (joinNotes([...this.notesOf(roomId, taskId), { text: body }]).length > NOTES_MAX) throw friendly(t('notes.local.flowRun.notesFull'), 'bad_note'); // 말없이 자르지 않고, 적은 글은 입력칸에 그대로 남아요
    if (active?.cancelled) { // [멈추기]를 누름: 이어 하지 않으니 남겨 두고, 다시 시작할 때 보낸다고 그 할 일 줄에서 말해요(startHeld)
      this.keepNotes(roomId, taskId, [body]);
      this.report(roomId);
      return { how: 'left', state: this.state(roomId) };
    }
    if (active && same()) { // 답을 기다리는 사이 그 차례가 끝났으면 아래에서 새로 걸어요
      this.keepNotes(roomId, taskId, [body]);
      return { how: 'queued', state: this.state(roomId) };
    }
    const state = await this.start(roomId, taskId, { ...opts, extra: body, replace: true });
    return { how: state.cancelled ? 'cancelled' : queuedStarts(state).some((q) => q.taskId === taskId) ? 'queued' : 'started', state };
  }

  /** 아직 에이전트에게 보내지 않은 그 할 일의 지시들(적은 차례대로) */
  notesOf(roomId, taskId) { return carriedOf(this.local(roomId).carried, taskId); }
  /** 지시를 받아 그 할 일 몫으로 둬요. 남긴 시각(at)은 하나뿐이게 하고, 그 뒤에 담당이 바뀌었으면 [시작]할 때 담지 않아요(startNow). → 받은 것 */
  keepNotes(roomId, taskId, texts) {
    const had = this.notesOf(roomId, taskId);
    const from = Math.max(Date.now(), (had.at(-1)?.at || 0) + 1);
    const got = texts.map((text, i) => ({ text: String(text).trim(), at: from + i }));
    this.setLocal(roomId, { carried: { ...this.local(roomId).carried, [taskId]: [...had, ...got] } });
    return got;
  }
  /** 더한 지시가 남아 다시 [시작]하기를 기다리는 내 할 일들(도는 것·줄에 선 것·준비하는 것은 빼고) */
  noted(roomId) {
    if (this.offRooms.has(roomId)) return [];
    const open = this.startable.get(roomId);
    const busy = new Set([this.active.get(roomId)?.taskId, this.starting.get(roomId)?.taskId, ...(this.queued.get(roomId) || []).map((q) => q.taskId)]);
    return Object.keys(this.local(roomId).carried || {}).map(Number).filter((id) => !busy.has(id) && (!open || open.has(String(id))) && this.notesOf(roomId, id).length);
  }
  /** 지시가 남음: 그 할 일 줄이 계속 말하므로(startHeld) 알리지 않아요. 진행 단계를 꺼 할 일이 보이지 않는 채널에서만 알려요 */
  tellLeft(roomId) { if (this.offRooms.has(roomId)) this.o.emit('notice', roomId, FLOW_START_TEXT.noteLeft); }
  /** 보냈지만 에이전트가 읽기 전에 막힌 지시를 제자리에 돌려놓아요(시각 그대로라 내 줄은 하나로 남음) */
  returnNotes(roomId, taskId, notes) {
    if (!notes.length) return;
    const list = [...notes, ...this.notesOf(roomId, taskId)].sort((a, b) => a.at - b.at);
    this.setLocal(roomId, { carried: { ...this.local(roomId).carried, [taskId]: list } });
  }
  /** 보냈거나 거둔 지시를 빼요 */
  dropNotes(roomId, taskId, notes) {
    const gone = new Set(notes.map((x) => x.at));
    const left = this.notesOf(roomId, taskId).filter((x) => !gone.has(x.at));
    if (left.length) this.setLocal(roomId, { carried: { ...this.local(roomId).carried, [taskId]: left } });
    else this.dropCarried(roomId, [taskId]);
  }
  // 다시 시작할 수 없는 할 일의 지시(단계가 바뀜·끝남·넘어감·없어짐): 알리고, 적은 글은 작업 공간 기록에 남겨 사라지지 않게 해요.
  loseNotes(roomId, taskId, notes, e, { quiet = false } = {}) {
    const o = this.o;
    appLog.info('flow', `더한 지시를 실행하지 못했어요 (대화 ${roomId})`, e); // hangul-ok: 이 Mac 의 기록(appLog)
    o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'session', flowTaskId: taskId, text: FLOW_START_TEXT.noteLostText(joinNotes(notes)) }));
    this.dropNotes(roomId, taskId, notes);
    if (!quiet) o.emit('notice', roomId, FLOW_START_TEXT.noteLost);
  }
  // 저절로 이어 하려던 할 일(e: 시작하지 못한 오류)이 남은 되풀이 때문이면 적어 둬요: 시작 줄이 그 까닭과 [시작]을 보여요(되풀이를 멈추면 까닭만 사라짐). → 되풀이 때문인지
  // asked: 사람이 [시작]·[지시 더하기]로 맡긴 것. 저절로 이어 하기를 끈 채널에서도 시작하거나 취소할 때까지 남아요(앱을 껐다 켜도, S2A-20).
  markRepeats(roomId, taskId, e, asked = false) {
    if (e?.code !== 'repeats_left' && e?.key !== 'session.repeats.left') return false; // 줄에 선 뒤의 오류는 조정부가 다시 감싸 열쇠만 남아요
    this.setLocal(roomId, { byRepeats: [...new Set([...this.heldByRepeats(roomId), taskId])], ...(asked ? { askedRepeats: [...new Set([...(this.local(roomId).askedRepeats || []), taskId])] } : {}) });
    this.report(roomId);
    return true;
  }
  /** 되풀이 때문에 시작하지 않은 할 일들(멈춘 차례대로, 옛 값은 번호 하나) */
  heldByRepeats(roomId) { return [this.local(roomId).byRepeats || []].flat(); }
  dropHeld(roomId, gone) {
    this.clearLineHeld(roomId, gone);
    const held = this.heldByRepeats(roomId);
    const left = held.filter((id) => !gone(id));
    if (left.length === held.length) return;
    const asked = (this.local(roomId).askedRepeats || []).filter((id) => left.includes(id));
    this.setLocal(roomId, { byRepeats: left.length ? left : undefined, askedRepeats: asked.length ? asked : undefined });
  }
  // 그 할 일들의 남은 지시를 지워요(줄에 섰거나, 끝남·안 함·남에게 넘어감·없어짐)
  dropCarried(roomId, taskIds) {
    const all = this.local(roomId).carried;
    if (!all || !taskIds.some((id) => Object.hasOwn(all, String(id)))) return;
    const next = { ...all };
    for (const id of taskIds) delete next[id];
    this.setLocal(roomId, { carried: Object.keys(next).length ? next : undefined });
  }


  // 작업을 줄에 세웁니다. 모두 사람이 누른 [시작]·[지시 더하기]·[다시 하기]에서 오므로 시간당 한도로 세지도 막지도 않아요(한도는 스스로 하는 제안만, startPlan).
  // askTurn: [묻고 실행]으로 이 차례만 매번 묻기 · gated: 확인 카드를 거쳤음(남의 글이 섞인 모든 권한 건너뛰기 차례를 허용) · notes: 담는 [지시 더하기]들
  // gateRetry: 보내기 전에 세션 설정 때문에 멈춘(flow_gate) 차례를 확인 카드로 다시 거는 차례예요(한 번만, 3a-2 후속)
  startWork(roomId, task, { answers = null, manual = false, askTurn = false, gated = false, gateRetry = false, reuseRow = null, folded = [], asked = false, replace = false, notes = [] } = {}) {
    const o = this.o;
    const active = { kind: 'work', taskId: task.id, stageId: task.stageId, title: task.title, asked, replace, notes, saved: { rev: task.revision ?? null, status: task.status, card: false }, byQuit: !!o.closing };
    this.active.set(roomId, active);
    this.saveLine(roomId); // 실행 자리를 기다리는 사이 앱을 꺼도 남아요
    if (asked) this.noteAccess(roomId, active);
    const l = this.local(roomId);
    // startedAt: 이 실행의 시작 시각(끊긴 일의 도착을 실행마다 한 번만 알리는 데 씀)
    this.setLocal(roomId, { mine: [...(l.mine || []).filter((id) => id !== task.id), task.id].slice(-50), startedAt: { ...(l.startedAt || {}), [task.id]: Date.now() } });
    this.report(roomId);
    const stillMember = o.roomGuard(roomId);
    // 카드 없이 시작했는데 세션의 지금 설정이 묻지 않게 해 아무것도 보내지 못한 차례(ACP guardWide): 실패로 알리지 않고, 끝난 뒤 같은 할 일을
    // [시작]과 같은 길(startNow)로 다시 걸어 그 자리에서 확인 카드를 띄워요. 이번에는 본 값(acpWide)으로 카드가 떠요. [취소]하면 시작하지 않아요.
    let regate = null;
    const queuedAt = Date.now();
    const job = (signal) => {
      if (active.cancelled) return this.workFailed(roomId, task, { flowWhy: this.offRooms.has(roomId) ? 'off' : 'user' }); // 줄을 서 있는 사이에 멈춤
      active.started = true;
      // 정말 보내기 전(채널·참고 문서를 읽는 동안)에 동의를 거둬도 멈춰요. 보낼 때부터는 실행부가 적은 것(runAi)이 맡아요
      active.sending = o.whileWorking?.(roomId, o.workspaceAi(roomId), { roomId });
      signal.addEventListener('abort', () => { if (signal.reason === 'quit') active.cut = true; }, { once: true });
      this.atOnce(roomId, () => { this.setLocal(roomId, { doing: task.id }); this.saveLine(roomId); });
      return this.runWork(roomId, task.id, { answers, signal, from: task.status, manual, askTurn, gated, extra: joinNotes(notes), reuseRow }).catch((e) => {
        if (Number.isSafeInteger(active.doingRevision)) e.doingRevision = active.doingRevision;
        e.flowWhy = ['quit', 'off'].includes(signal.reason) ? signal.reason : stoppedBy(signal) ? 'user' : signal.reason === 'timeout' ? 'timeout' : '';
        if (e?.code === 'flow_gate' && e.notSent && !gated && !gateRetry && !e.flowWhy) { const last = this.lastRow.get(roomId); regate = { asked, gateRetry: true, reuseRow: last?.taskId === task.id ? last.id : null }; e.quietGate = true; } // 오류 알림·오류 줄 없이 카드로(orchestrator.enqueue)
        throw e;
      }).finally(() => active.sending?.());
    };
    this.track(o.workSlots.run(() => (stillMember() ? o.enqueue(roomId, jobLabel('flowWork'), job, { propagate: true, long: true, why: 'flow' }) : undefined))
      .then(() => { if (asked && active.byQuit && !active.started) { active.unrun = true; active.again = { asked, replace }; } })
      .catch((e) => (stillMember() ? this.workFailed(roomId, task, e) : undefined))
      .catch((e) => appLog.warn('flow', '할 일 작업 실패를 처리하지 못했어요', e)) // hangul-ok: 이 Mac 의 기록(appLog)
      .finally(() => {
        // 새 결과를 만들지 못하고 끝났으면(보내기 전에 멈춤·실패·시간 초과·앱 끄기·조사 한도·물을 사람 없는 막힘) 접었던 확인 대기 결과를 되돌려요.
        // 이미 보낸 지시는 다시 담지 않아요(일부 일했을 수 있어 저절로 두 번 들어가지 않게). 그 차례가 고친 파일은 오류 줄의 "파일 N개 바뀜"·[되돌리기]로 보여요.
        if (stillMember()) {
          const fresh = this.freshResult(roomId, task.id, folded, queuedAt);
          if (fresh) active.cut = false; // 멈추기 바로 앞에 끝냄
          const restored = fresh ? 0 : this.unfold(roomId, folded);
          if (regate) active.again = { ...regate, replace: restored > 0 };
        }
        this.finished(roomId, stillMember);
      }));
  }

  // 이 차례의 내 줄: 보내기 전에 멈춘 차례의 줄(reuseRow, 같은 할 일)이 있으면 새로 쌓지 않고 그 줄을 이어 써요(같은 요청이 두 줄로 보이지 않게).
  turnRow(roomId, taskId, reuseRow, fields) {
    const o = this.o;
    const old = reuseRow ? o.logs.readLog(roomId).find((x) => x.id === reuseRow && x.type === 'me' && x.flowTaskId === taskId) : null;
    return (old && o.logs.updateLog(roomId, old.id, { ...fields, at: new Date().toISOString() })) || o.logs.appendLog(roomId, fields);
  }

  // 이 차례(queuedAt 뒤)가 그 할 일의 새 결과 줄을 남겼는지(접은 줄 말고)
  freshResult(roomId, taskId, folded, since) {
    const old = new Set((folded || []).map((f) => f.id));
    return this.o.logs.readLog(roomId).some((e) => e.type === 'result' && e.taskId === taskId && !old.has(e.id) && (Date.parse(e.at || '') || 0) >= since - 1000);
  }

    // 아무것도 보내지 못한 차례가 접은 확인 대기 결과를 원래 상태로 되돌려요(그사이 다른 것으로 바뀐 줄은 그대로). → 되돌린 수
  unfold(roomId, folded) {
    const o = this.o;
    let n = 0;
    for (const f of folded || []) {
      const cur = o.logs.readLog(roomId).find((x) => x.id === f.id);
      if (cur?.status !== 'superseded') continue;
      const e = o.logs.updateLog(roomId, f.id, { status: f.status, reason: f.reason });
      if (e) { o.emit('log', roomId, e); n += 1; }
    }
    if (n) this.report(roomId);
    return n;
  }

  // 실패·중지·시간 초과: 할 일을 '할 일'로 되돌립니다(이유는 조정부가 "내 AI" 창에 남김).
  // 사람이 멈췄거나 시간이 넘었으면 바로, 그 밖의 실패는 두 번 연달아 나면 자동으로 다시 하지 않고 알립니다.
  // 기다리던 질문과 받은 답의 기록(wait)은 남겨, 다음에 다시 할 때도 그 답을 넘깁니다.
  async workFailed(roomId, task, e) {
    const o = this.o;
    if (GONE.has(e?.code)) {
      const active = this.active.get(roomId);
      if (active?.taskId === task.id && NOTE_LOST.has(e.code)) active.gone = true;
      return void this.clearMarks(roomId, task.id);
    }
    if (e?.flowWhy === 'off') return; // 꺼진 채널의 할 일은 서버도 바꾸지 않아요. mine 을 남겨, 켜면 하다가 끊긴 일로 [시작]을 기다려요.
    this.markRepeats(roomId, task.id, e, this.active.get(roomId)?.asked === true); // 줄에 서 있는 사이 되풀이가 새로 생김
    try {
      const active = this.active.get(roomId);
      const doingRevision = Number.isSafeInteger(e?.doingRevision) ? e.doingRevision : active?.taskId === task.id ? active.doingRevision : undefined;
      const rollbackTask = Number.isSafeInteger(doingRevision) ? { ...task, revision: doingRevision } : task;
      await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${task.id}`, taskPatch(rollbackTask, { status: 'todo' }));
    } catch (rollbackError) {
      // 다른 작업이 이긴 뒤에는 최신 상태를 다시 읽어 되돌리지 않습니다.
      // 내가 성공시킨 doing revision과 정확히 일치한 경우에만 위 PATCH가 적용됩니다.
      if (rollbackError?.code === 'task_changed') {
        this.hold(roomId, task.id, '@changed');
        o.emit('notice', roomId, t('notes.local.flowRun.retryStopped', { title: short(task.title) }));
      }
    }
    // AI 사용 한도: "두 번 실패하면 멈춤"에 세지 않고, 풀리는 때에 한 번 다시 합니다.
    if (e?.aiLimit) {
      // 한도가 풀리면 다시 [시작]할 수 있다는 새 도착이라 한 번 더 알려요(같은 할 일의 알린 기억을 지움)
      const told = this.told.get(roomId);
      if (told) this.told.set(roomId, new Set([...told].filter((k) => !k.startsWith(`${task.id}:`))));
      const cur = this.local(roomId);
      this.setLocal(roomId, { mine: (cur.mine || []).filter((id) => id !== task.id) });
      return void this.pause(roomId, e);
    }
    const l = this.local(roomId);
    // 확인 카드 없이 남의 글이 섞인 차례(카드 뒤에 남의 글이 새로 들어옴): 실패로 세지 않고 [시작]을 다시 기다려요(그 [시작]이 카드를 띄움).
    // 담당자가 방금 [시작]한 일이라 다시 알리지 않아요(quiet).
    if (e?.code === 'flow_gate') { this.quiet.set(roomId, task.id); return void this.setLocal(roomId, { mine: (l.mine || []).filter((id) => id !== task.id) }); }
    if (e?.flowWhy !== 'quit') this.quiet.set(roomId, task.id); // 방금 실패해 돌아온 일은 다시 알리지 않음(줄로만, 다시 [시작]을 기다림)
    // 앱을 끄면서 멈춤: 할 일만 되돌리고(위) 실패 수·멈춤 표시는 남기지 않습니다. 다음에 켜면 [시작]을 기다려요.
    if (e?.flowWhy === 'quit') return void this.setLocal(roomId, { mine: (l.mine || []).filter((id) => id !== task.id) });
    const fails = (l.fails?.[task.id] || 0) + 1;
    const why = e?.flowWhy === 'user' ? '@stopped' : e?.flowWhy === 'timeout' ? '@timeout' : fails >= FAILS_MAX ? '@fails' : '';
    this.setLocal(roomId, { fails: { ...(l.fails || {}), [task.id]: fails }, mine: (l.mine || []).filter((id) => id !== task.id), ...(why ? { held: { ...(l.held || {}), [task.id]: why } } : {}) });
    if (why && e?.flowWhy !== 'user') o.emit('notice', roomId, retryNotice(task.title, why));
  }

  // 더 하지 않고 사람에게 넘깁니다: 할 일을 '할 일'로 되돌리고 멈춰 둡니다.
  giveUp(roomId, task, why, detail) {
    const o = this.o;
    this.clearMarks(roomId, task.id, ['fails', 'wait']);
    this.hold(roomId, task.id, why);
    const text = retryNotice(task.title, why);
    o.emit('log', roomId, o.logs.appendLog(roomId, { type: 'error', text, flowTaskId: task.id }));
    o.emit('notice', roomId, text);
    this.track(o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${task.id}`, taskPatch(task, { status: 'todo', ...(detail ? { returnReason: detail.slice(0, TASK_NOTE_MAX) } : {}) })).catch(() => {}).finally(() => this.report(roomId)));
  }

  // 이 할 일에서 내 AI가 나에게 묻고 내가 답한 것(이 Mac 의 기록, 오래된 것부터 최근 몇 개).
  selfAnswered(roomId, taskId) {
    return this.o.logs.readLog(roomId)
      .filter((x) => x.type === 'result' && x.outcome === 'ask' && x.status === 'answered' && x.taskId === taskId && x.answer)
      .slice(-SELF_ANSWERS_MAX)
      .map((x) => ({ questions: x.questions || [], answer: x.answer }));
  }

  // 이 할 일이 올린 질문들
  questionsOf(roomId, task) {
    const w = (this.local(roomId).wait || {})[task.id] || {};
    return { qids: [...new Set([task.questionId, ...(w.qids || [])].filter(Boolean))], seen: w.seen || 0 };
  }
  // 어디까지 봤는지 적습니다(같은 답·같은 실패 줄로 다시 돌지 않게).
  markSeen(roomId, task, got, qids = this.questionsOf(roomId, task).qids) {
    const l = this.local(roomId);
    const w = (l.wait || {})[task.id];
    this.setLocal(roomId, { wait: { ...(l.wait || {}), [task.id]: { qids, seen: Math.max(w?.seen || 0, got.last || 0, got.failedAt || 0) } } });
  }

  // 이 할 일이 기다리는 질문들에 새로 온 것: fresh(질문받은 사람의 새 답이 있음), failed(상대 AI의 "조사하지 못했어요"가 새로 옴)
  async newAnswers(roomId, task) {
    const { qids, seen } = this.questionsOf(roomId, task);
    const found = await this.collectAnswers(roomId, qids);
    // gone: 기다리는 질문이 모두 지워졌거나 읽을 수 없음(답이 하나도 없을 때만 봄)
    const gone = !found.count && found.answers.length > 0 && found.answers.every((a) => !a.question || a.question.deleted);
    return { ...found, fresh: found.count > 0 && found.last > seen, failed: found.failedAt > seen, gone };
  }

  // 질문과 그 답을 모읍니다. 답은 질문받은 사람(또는 그 사람의 AI)이 쓴 것만: 그 질문의 답, 스레드 댓글, 답장, 판정.
  // last: 가장 최근 답의 글 번호. failedAt: 질문받은 사람의 AI가 남긴 "조사하지 못했어요" 줄의 번호(없으면 0).
  async collectAnswers(roomId, qids) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const ensure = () => {
      if (!stillMember()) throw friendly(t('notes.local.flowRun.channelGone'), 'session_changed');
    };
    return readQuestionActivity(async (method, path) => {
      ensure();
      const value = await o.conn.api(method, path);
      ensure();
      return value;
    }, roomId, qids, o.me.id);
  }

  // from: 진행하기로 정했을 때의 상태. 그 사이 "진행 중"으로 바뀌었으면 다른 곳(같은 계정의 다른 Mac, 또는 내가 손으로)에서 시작한 것이라 하지 않습니다.
  async runWork(roomId, taskId, { answers = null, signal, from = '', manual = false, askTurn = false, gated = false, extra = '', reuseRow = null }) {
    const o = this.o;
    const stillMember = o.roomGuard(roomId);
    const check = () => {
      if (!stillMember()) throw friendly(t('notes.local.flowRun.membershipChanged'), 'session_changed');
      this.requireWorkspace(roomId);
      if (signal?.aborted) throw friendly(t('notes.local.flowRun.workStopped'), 'cancelled');
    };
    const meId = o.me.id;
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    check();
    let task = (snap.tasks || []).find((t) => t.id === taskId);
    // 서버를 거쳐 돌아온 값이므로, 내가 맡은(내가 잠근) 할 일인지 다시 확인하고 씁니다.
    if (!task || task.ownerId !== meId || task.locked || ['done', 'dropped'].includes(task.status)) {
      const active = this.active.get(roomId);
      if (active?.taskId === taskId) active.gone = !task?.locked;
      return void this.clearMarks(roomId, taskId);
    }
    if (task.status === 'doing' && from !== 'doing') return void this.clearMarks(roomId, taskId, ['fails', 'held', 'wait']);
    // 이 할 일이 질문을 올린 적이 있으면(답 기다림이거나, 이어 하다 실패해 되돌아온 일) 지금까지 받은 답을 함께 넘깁니다.
    // 진행 중으로 바꾸면 서버의 questionId가 비워집니다. 다른 기기에서 이어도 검토 때 같은 질문을 읽습니다.
    const questionIds = this.questionsOf(roomId, task).qids;
    if (!answers && questionIds.length) {
      const got = await this.collectAnswers(roomId, questionIds);
      check();
      if (got.count || task.status === 'waiting') answers = got;
    }
    // 내 AI가 나에게 물었고 내가 답한 적이 있으면(내 AI 창의 "내 답이 필요한 할 일") 그 답도 함께 넘깁니다(방에서 받은 답과 따로 실림).
    const selfReplies = this.selfAnswered(roomId, task.id);
    if (task.status !== 'doing') {
      const changed = await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${taskId}`, taskPatch(task, { status: 'doing' }));
      task = changed.tasks?.find(item => item.id === taskId) || task;
      const now = this.active.get(roomId);
      if (now?.taskId === taskId) now.doingRevision = task.revision; // 그사이 멈췄어도 '할 일'로 되돌릴 수 있게(workFailed)
      check();
    }
    const active = this.active.get(roomId);
    if (active?.taskId === task.id) active.doingRevision = task.revision;
    if (answers) this.markSeen(roomId, task, answers, questionIds);
    const title = short(task.title);
    const request = this.turnRow(roomId, taskId, reuseRow, { type: 'me', flowTaskId: taskId, text: t(`notes.local.flowRun.${extra ? 'rowExtra' : answers || selfReplies.length ? 'rowAnswered' : 'rowStart'}`, { title }) });
    o.emit('log', roomId, request);
    this.lastRow.set(roomId, { taskId, id: request.id }); // 보내기 전에 멈춰 카드로 다시 걸면 이 줄을 이어 써요(regate)
    const streamId = `w${Date.now()}`;
    // 작업 공간의 내 대화와 같은 세션·작업 폴더에서, 그 방에서 고른 승인 방식으로 돌아요(3a-2). 남의 글은 flow_input 펜스로 넣고,
    // 모든 권한 건너뛰기 + 남의 글이면 [시작]이 실행 전에 확인 카드를 거쳤어야 해요(gated, 아니면 runAi 가 실행하지 않음).
    const brief = this.briefFor(roomId, snap, task);
    const workRequest = await referencePrompt(snap, workPrompt({ snap, meId, task, answers: answers?.answers || null, selfReplies, extraFolders: o.extraFolders?.(roomId) || [], brief, extra, ...this.workScope(roomId, snap) }), {
      name:myNameIn(snap.members, o.me), readDocument:o.readDocument, signal,
      contextLimit:120000,
      roomInfoOptions: brief ? { guideMode: 'compact', guideDigest: flowHash(snap.room) } : {},
    });
    check();
    // 이 차례에 넘길 그사이 한 일의 남의 글 종류(4단계): 차례가 성공하면 넘긴 지점이 올라가 사라지므로 실행 전에 읽어 둬요(결과 확인 판단에 합침).
    const deltaKind = o.workspaceDeltaKind?.(roomId, o.workspaceAi ? o.workspaceAi(roomId, snap.me.ai) : snap.me.ai) || '';
    // 결과에 말할 남의 글: 이 차례에 실제로 넣은 것만 세요(위의 deltaKind·flowForeignKind 는 묻는 판정이라 다른 사람이 있었던 채널이면 늘 남의 글로 봐요)
    const links = linkList(snap.room?.link).length > 0 || /<reference_document_[0-9a-zA-Z]+>/.test(workRequest.prompt);
    const read = strongerKind(workReadsOthers({ snap, meId, task, answers }) ? 'members' : links ? 'external' : '', o.workspaceDeltaRead?.(roomId, o.workspaceAi ? o.workspaceAi(roomId, snap.me.ai) : snap.me.ai) || '');
    this.requireWorkspace(roomId);
    // 정말 보내는 때(orchestrator 의 onSend): 이 차례에 담은 지시를 비워요. 그 전에 멈추거나 앱이 꺼지면 다음 [시작]에 담겨요
    let sent = [];
    const onSend = () => { active?.sending?.(); if (active?.notes?.length) { sent = active.notes.splice(0); this.dropNotes(roomId, taskId, sent); } };
    const r = await o.runAi(roomId, workRequest.prompt, { onSend, read, streamId, mode: 'chat', compactGuide: !!brief, guideDigest: flowHash(snap.room), snap, signal, work: true, askTurn, gated, nameHint: `「${title}」`, promptUuid: request.id, transcript: { me: request.id } }).catch((e) => {
      // 사용 한도에 걸려 에이전트가 아무것도 하지 않았으면 다음 [시작]에 다시 담아요. 조금이라도 했으면 읽은 것이라 두 번 보내지 않아요
      if (e?.aiLimit && e.unread && stillMember()) {
        this.returnNotes(roomId, taskId, sent);
      }
      throw e;
    });
    onSend();
    check();
    if (r.partial) {
      o.emit('log', roomId, o.appendTurn(roomId, {type:'ai', partial:true, flowWork:true, flowTaskId:task.id, text:withoutActivity(r.text), streamId,
        ...(r.refs?.length ? {refs:r.refs} : {}), ...(r.usage ? {usage:r.usage} : {}), ...(r.undo ? {undo:r.undo} : {}), ...(r.changed?.length ? {changed:r.changed} : {})}));
      this.giveUp(roomId, task, '@researchLimit');
      return;
    }
    // 이어 넣은 말로 답이 여럿이면, 뒤에서부터 형식([상태]·[결과])이 맞는 답을 씁니다(덧붙인 말에 대한 짧은 답이 결과를 가리지 않게).
    // 결과 끝의 전달 항목 목록(```deliver)은 떼어 두고(채널로 갈 글의 빠짐 검사용, relay.mjs) 나머지로 결과를 읽어요.
    const splits = [...(r.texts || []), r.text].reverse().map((x) => splitDelivery(x));
    const candidates = splits.map((x) => parseWork(x.body));
    const picked = Math.max(0, candidates.findIndex((x) => x.formatOk || x.unrecognizedStatus));
    const parsed = { ...candidates[picked], items: splits[picked].items || null };
    // A newer unfinished status supersedes an earlier completed turn. Keep
    // that partial answer with its owner until they explicitly continue it.
    if (parsed.unrecognizedStatus) {
      o.emit('log', roomId, o.appendTurn(roomId, {
        type: 'ai', flowWork: true, flowTaskId: taskId, streamId, text: parsed.share || splits[picked].body,
        ...(r.parts?.length ? { parts: r.parts } : {}),
      }));
      return this.giveUp(roomId, task, '@unconfirmedStatus');
    }
    { // A consult this run asked for stays a local draft (sending is a person's click). Quotes check against the brief's excerpts and the documents read for this run.
      const raw = [...(r.texts || []), r.text].reverse()[picked] || r.text;
      const excerpts = this.currentBrief(roomId)?.sourceTexts || [];
      this.consultDraftFrom(roomId, raw, { kind: 'work', stageId: task.stageId, snap, taskId: task.id, sourceTexts: [...excerpts, ...(workRequest.documents || []).map((d) => ({ url: d.url, text: d.text }))] });
    }
    // 메모(notes)는 쓴 사람(이 Mac)의 언어: 검토 기록에도, 반환 사유처럼 구성원이 보는 칸에도 그대로 써요
    const blocked = parsed.status === 'blocked';
    const { ok: questions, self, notes } = blocked
      ? resolveQuestions(parsed.questions, snap.members, meId, parsed.loose, { askSelf: true, keepAmbiguous:true, tr: t })
      : { ok: [], self: [], notes: [] };
    // "내 AI" 창에는 표지([상태]·[결과]…)를 걷어 낸 모양으로 한 번만 보입니다: 결과·질문은 바로 아래의 결과 기록이 보여 주므로 여기에는 싣지 않고,
    // 결과 기록이 생기지 않는 경우(막혔는데 물어볼 사람이 없음)에만 막힌 이유를 글로 남깁니다.
    const card = parsed.status !== 'blocked' || questions.length > 0 || self.length > 0;
    o.emit('log', roomId, o.appendTurn(roomId, {
      type: 'ai', flowWork: true, flowTaskId: taskId, streamId, text: card ? '' : parsed.share || withoutActivity(splits[0].body),
      ...(r.parts?.length ? { parts: r.parts } : {}), ...(r.usage ? { usage: r.usage } : {}), ...(r.undo ? { undo: r.undo } : {}), ...(r.changed?.length ? { changed: r.changed } : {}),
    }));
    const l = this.local(roomId);
    if (l.fails?.[taskId]) this.setLocal(roomId, { fails: without(l.fails, taskId) });
    const basis = answers?.answers?.length && parsed.status === 'done'
      ? { ...answerBasis(answers.answers), questionIds }
      : null;
    // 남의 글이 든 차례의 결과·질문은 "올리기 전에 내가 확인"이 꺼져 있어도 담당자가 확인한 뒤에 올려요(그 글 속 지시가 방에 그대로 실려 나가지 않게).
    const foreign = strongerKind(o.flowForeignKind ? o.flowForeignKind(roomId, snap, workRequest.prompt, { external: linkList(snap.room?.link).length > 0 }) : (hasFlowInput(workRequest.prompt) ? 'members' : ''), deltaKind);
    // 이 작업 공간 세션에 남의 글이 들어갔다고 적어 둬요(내 대화를 모든 권한 건너뛰기로 쓰면 한 번 알림, orchestrator.sharedNotice).
    const wsRec = foreign ? o.workspaces?.get(roomId) : null;
    if (wsRec) {
      const cur = o.store.room(roomId);
      const kind = cur.wsForeign === wsRec.id && cur.wsForeignKind === 'members' ? 'members' : foreign; // 다른 사람의 글이 든 적이 있으면 그 글이 이겨요
      if (cur.wsForeign !== wsRec.id || cur.wsForeignKind !== kind) { o.store.setRoom(roomId, { wsForeign: wsRec.id, wsForeignKind: kind }); o.emit('workspace', roomId); }
    }
    await this.settle(roomId, snap, task, parsed, questions, notes, self, basis, { foreign, read: foreign === 'members' ? read : foreign, signal });
    if (active) active.done = true;
  }

  // 작업이 끝난 뒤: 완료면 결과를 담당자가 승인한 뒤에만 방에 올리고, 막힘이면 질문을 올리고 답을 기다립니다.
  // 담당자(나)에게 하는 질문이면 내 AI 창에 "내 답이 필요한 할 일"로 띄우고, 내가 답하면 그 답으로 이어 합니다.
  // 막혔는데 물어볼 사람이 없으면 "묻지 말고 끝내라"로 다시 돌리지 않습니다(하지 못한 일이 완료로 올라가지 않게). 멈추고 사람에게 알립니다.
  async settle(roomId, snap, task, given, questions, notes, self = [], basis = null, { foreign = false, read = foreign, signal } = {}) {
    const o = this.o;
    // 방에 올릴 글에서 내 Mac 의 작업 폴더 절대 경로는 상대 경로로 바꿉니다.
    const root = o.store.room(roomId).folder;
    const extra = o.store.room(roomId).extraFolders || [];
    const clean = (t) => extraFolderPaths(relativePaths(t, root), extra);
    const parsed = { ...given, share: clean(given.share), handoff: clean(given.handoff) };
    // foreign: 올리기 전에 내가 확인해야 하는지(닫힌 쪽), read: 그 까닭으로 말할 것(실제로 넣은 글). 말할 것이 없어도 확인은 그대로 거쳐요
    const readNote = read ? reviewReasonOf(read, t) : '';
    const base = { type: 'result', taskId: task.id, stageId: task.stageId, stageSeq: task.stageSeq || 0, title: task.title, memo: parsed.memo, ...(basis ? {basis} : {}),
      ...(Number.isSafeInteger(task.revision) ? { revision: task.revision } : {}) };
    const judged = foreign ? { foreign } : {}; // 다른 사람·바깥의 글 때문에 확인하는 결과라는 판정. 까닭의 말(reason)이 비어도 남아, [모두 승인]에 들지 않아요(lib/flow.js approvableResults)
    const review = (entry) => {
      const saved = o.logs.appendLog(roomId, { ...entry, status: 'pending' });
      o.emit('log', roomId, saved);
      o.emit('flowReview', roomId, { kind: 'result', entry: saved, roomTitle: snap.room.title });
    };
    if (parsed.status === 'blocked') {
      if (!questions.length && self.length) {
        // 내 답을 받을 때까지 이 단계의 다음 일로 넘어가지 않습니다(확인 대기 결과가 다음 일을 막음).
        const asks = self.slice(0, WORK_QUESTIONS_MAX).map((q) => ({ toName: t('flow.panel.me'), text: q.text }));
        return void review({ ...base, outcome: 'ask', share: parsed.share, questions: asks, notes, text: t('notes.local.flowRun.askSelf', { title: short(task.title) }) });
      }
      if (!questions.length) {
        // 물어볼 사람을 못 찾은 막힘: 에이전트가 쓴 [결과]·메모를 반환 사유로 방에 올리던 길(3a-2 2차 N1).
        // 남의 글·바깥 글 차례이거나 비밀값처럼 보이면 올리지 않고 담당자 확인(막힌 할 일, 질문을 고르거나 버림)으로 보내요.
        // 반환 사유(returnReason)는 구성원 모두가 보는 칸: 메모는 쓴 사람의 언어 그대로예요
        const detail = [parsed.share, ...notes].filter(Boolean).join('\n');
        const hold = sensitiveReason(detail) || readNote;
        if (hold || foreign) return void review({ ...base, ...judged, outcome: 'blocked', share: parsed.share, questions: [], notes, text: t('notes.local.flowRun.blockedNoAsker', { title: short(task.title) }), reason: hold });
        return void this.giveUp(roomId, task, '@noAsker', detail);
      }
      if (self.length) notes = [...notes, ...self.map((q) => t('notes.local.flowRun.selfLater', { text: short(q.text) }))];
      // 채널에 올라갈 질문 글은 봇이 받는 사람에게 맞춰 다시 써요(에이전트 → 봇 → 채널). 비밀값처럼 보이면 봇에게 보내지 않고 원문 확인 길.
      const secret = sensitiveReason(parsed.share, ...questions.map(q => q.text));
      const rel = await o.relayToChannel(roomId, { body: questions[0].text, items: secret ? null : parsed.items, kind: 'blocked', snap, signal });
      const asked = [{ ...questions[0], text: rel.text }, ...questions.slice(1)];
      const draft = { ...base, outcome: 'blocked', share: parsed.share, questions: asked, notes, relayBy: rel.by, ...(relayOriginal(rel) ? { original: relayOriginal(rel) } : {}),
        text: t('notes.local.flowRun.blockedAsk', { title: short(task.title), names: questions.map((q) => q.toName) }) };
      const reason = secret || sensitiveReason(rel.text)
        || (questions.some(q => q.to == null) ? t('notes.local.flowRun.ambiguousAsk') : '')
        || readNote;
      // 봇이 다시 쓰지 못한 질문(봇 꺼짐·전달 항목 없음·빠짐)은 "공유하기 전에 내가 확인"과 상관없이 내가 확인해요.
      if (o.reviewFirst(roomId) || reason || foreign || rel.needsReview) return void review({ ...draft, ...judged, reason });
      // 자동 전송도 먼저 이 Mac의 검토 기록에 시작점을 남겨, 앱을 다시 열어도 같은 질문으로 확인합니다.
      const saved = o.logs.appendLog(roomId, { ...draft, status:'pending' });
      o.emit('log', roomId, saved);
      try {
        await this.resolveResult(roomId, saved.id, 'share');
      } catch (e) {
        if (e.code === 'session_changed' || o.roomUnavailable(roomId)) return;
        const pending = this.results(roomId).find(r => r.id === saved.id);
        if (pending) {
          o.emit('log', roomId, o.logs.updateLog(roomId, saved.id, { reason: e.message }));
          o.emit('flowReview', roomId, {kind:'result', entry:pending, roomTitle:snap.room.title});
          this.report(roomId);
        }
      }
      return;
    }
    // 완료 결과는 "올리기 전에 내가 확인" 설정과 상관없이 늘 담당자가 승인한 뒤에 방에 올립니다(결과 확정은 사람이 함).
    // 넘길 내용(다음 담당자가 내 폴더를 보지 않고도 이어서 일할 수 있게 적은 전체 내용)도 방 구성원이 보므로 비밀값 감지를 함께 탑니다.
    // 검증·확정 단계의 완료는 실행해서 확인한 증거가 있어야 합니다. 없으면 완료로 올리기 전에 사람이 확인합니다(하지 못한 검증이 완료로 올라가지 않게).
    const stageLabel = (snap.room?.stages || []).find((st) => st.id === task.stageId)?.label || '';
    const unproven = verifyStage(stageLabel) && noEvidence(parsed.evidence);
    const reason = !parsed.formatOk ? t('notes.local.flowRun.resultFormat')
      : sensitiveReason(parsed.share, parsed.handoff, parsed.evidence)
        || (unproven ? t('notes.local.flowRun.noEvidence') : '')
        || readNote;
    // 채널에 올라갈 결과 글은 봇이 담당자별로 다시 써요(빠짐은 앱이 검사). 형식이 깨졌거나 비밀값처럼 보이면 봇에게 보내지 않고 원문 확인 길.
    const rel = await o.relayToChannel(roomId, { body: parsed.share, items: !parsed.formatOk || sensitiveReason(parsed.share) ? null : parsed.items, kind: 'done', snap, signal });
    review({ ...base, ...judged, outcome: 'done', share: rel.text, relayBy: rel.by, ...(relayOriginal(rel) ? { original: relayOriginal(rel) } : {}), handoff: parsed.handoff || '', evidence: clean(parsed.evidence || ''),
      text: t('notes.local.flowRun.done', { title: short(task.title) }), reason: reason || (rel.by === 'bot' ? sensitiveReason(rel.text) : '') });
  }

  // 서버가 할 일과 공개 글을 한 트랜잭션에 기록합니다. 식별자는 이 검토 기록을 다시 열어도 같습니다.
  async postDone(roomId, d, clientId) {
    // 실행 증거는 넘길 내용 끝에 붙여 다음 담당자도 봅니다(넘길 내용의 글자 수 안에서). 넘길 내용은 구성원이 보는 칸이라 머리말은 쓴 사람의 언어예요.
    const proof = String(d.evidence || '').trim();
    const handoff = [String(d.handoff || '').trim(), proof ? `${sharedText('notes.local.flowRun.proofHead').text}\n${proof}` : ''].filter(Boolean).join('\n\n').slice(0, HANDOFF_MAX);
    // 넘길 내용은 할 일의 잠긴 내용에 함께 둡니다(다음 단계의 제안·작업 프롬프트에 전문이 실리고, 진행 단계에서 펼쳐 봄).
    // 할 일 기록(note)은 봇이 다시 쓴 채팅 말투가 아니라 에이전트 원문이에요(다음 단계가 "앞 결과"로 읽음). 사람이 올리기 전에 고쳤으면 고친 글이에요.
    return this.o.conn.api('POST', `/api/rooms/${roomId}/tasks/${d.taskId}/complete`, {
      clientId, ...(d.answerGuard ? {answerGuard:d.answerGuard} : {}), task: taskPatch(d, { note: (d.relayBy === 'bot' && d.original && !d.shareEdited ? String(d.original) : d.share).slice(0, TASK_NOTE_MAX), handoff }),
      // 봇이 다시 쓴 결과는 봇 글에 에이전트 원문을 접어 붙이고, 다시 쓰지 않은 결과(relayBy 'me')는 내가 확인한 글을 내 이름으로 올려요(옛 기록은 예전처럼 봇 글).
      message: { ...(({ text, l10n }) => ({ body: text, l10n }))(doneNote(d.title, d.share, !!handoff)), ...relayFields(d) },
    });
  }

  // 한 번의 조사에서 실제 결정이 필요한 한 사람에게 묻습니다.
  async postBlocked(roomId, draft, clientId) {
    const o = this.o, stillMember = o.roomGuard(roomId);
    const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
    if (!stillMember()) throw friendly(t('notes.local.flowRun.accountOrChannel'), 'session_changed');
    const current = snap.tasks?.find(t => t.id === draft.taskId);
    if (Number.isSafeInteger(draft.revision) && current?.revision !== draft.revision) {
      throw friendly(t('notes.local.flowRun.changedByOther'), 'task_changed');
    }
    const question = draft.questions[0];
    if (!question?.to || !question.text) throw friendly(t('notes.local.flowRun.noQuestion'));
    const same = openSimilarQuestion(snap.messages, question.to, question.text);
    if (!current) throw friendly(t('notes.local.flowRun.todoNotFound'), 'no_task');
    const previous = this.questionsOf(roomId, current).qids;
    if (previous.length >= WAIT_QUESTIONS_MAX && !previous.includes(same?.id)) {
      throw friendly(t('notes.local.flowRun.tooManyQuestions'), 'wait_limit');
    }
    return o.conn.api('POST', `/api/rooms/${roomId}/tasks/${draft.taskId}/wait`, {
      clientId, task: taskPatch(draft, { waitReason: (draft.share || '').slice(0, TASK_NOTE_MAX) }),
      question: same ? { to:question.to, existingId:same.id } : { to:question.to, text:question.text, ...relayFields(draft) },
    });
  }

  recordWaiting(roomId, taskId, id) {
    const local = this.local(roomId);
    const wait = local.wait || {};
    const old = wait[taskId] || {};
    const qids = [...new Set([...(old.qids || []), id])].slice(-WAIT_QUESTIONS_MAX);
    this.setLocal(roomId, { wait: { ...wait, [taskId]: {qids, seen:Math.max(old.seen || 0, id)} },
      mine:(local.mine || []).filter(existing => existing !== taskId) });
  }

  /**
   * 확인 대기 중인 결과를 (고쳐서) 방에 올리거나 버립니다.
   * edited: 완료 결과면 { share, handoff? }, 막힘이면 { questions: [{ to, text }] }, 내 답이 필요한 할 일(action 'answer')이면 { answer }.
   * 버리면 할 일은 '할 일'로 돌아가고 자동으로 다시 하지 않습니다.
   */
  resolveResult(roomId, entryId, action, edited = {}) {
    return this.once(entryId, async () => {
      const o = this.o;
      const entry = o.logs.readLog(roomId).find((x) => x.id === entryId);
      if (!entry || entry.type !== 'result' || entry.status !== 'pending') throw friendly(t('notes.local.flowRun.resultHandled'));
      const update = (patch) => o.emit('log', roomId, o.logs.updateLog(roomId, entryId, patch));
      const done = () => {
        this.report(roomId);
        this.schedule(roomId);
      };
      const stillMember = o.roomGuard(roomId);
      const ensure = () => {
        if (!stillMember()) throw friendly(t('notes.local.flowRun.channelGone'), 'session_changed');
      };
      const waiting = entry.outcome === 'blocked';
      const clientId = `${waiting ? 'wait' : 'result'}-${entry.id}`;
      const confirm = (response, draft) => {
        ensure();
        const m = response?.messages?.[0];
        if (m?.locked === 'waiting') throw friendly(t('notes.local.flowRun.cantOpenYet'), 'key_waiting');
        if (waiting && m && !m.deleted && !m.locked && m.kind === 'question' && questionTargets(m).includes(draft.questions[0]?.to)) {
          this.recordWaiting(roomId, entry.taskId, m.id);
          update({ status:'shared', questions:[{...draft.questions[0], text:m.body}], publishPending:false, postedId:m.id, reason:'' });
          return;
        }
        if (waiting || !m || m.deleted || m.locked || !['ai_note', 'chat'].includes(m.kind) || m.meta?.completedTaskId !== entry.taskId) {
          throw friendly(t('notes.local.flowRun.handledPublic'), 'post_unavailable');
        }
        const expected = doneBody(entry.title, draft.share, !!(draft.handoff || entry.evidence), l10nLang(m.l10n)); // 올린 글의 언어로 견줘요
        update({ status: 'shared', share: draft.share, handoff: draft.handoff, publishPending: false, postedId: m.id,
          ...(m.body !== expected ? { postedBody: m.body, reason: t('notes.local.flowRun.shownLatest') } : { reason: '' }) });
        this.clearMarks(roomId, entry.taskId);
      };
      const lookup = () => o.conn.api('GET', waiting
        ? `/api/rooms/${roomId}/tasks/${entry.taskId}/wait/${clientId}`
        : `/api/rooms/${roomId}/messages/sent/${clientId}`);
      if (entry.publishPending || action === 'check') {
        if (!entry.publishPending) return;
        try {
          const receipt = await lookup();
          ensure();
          if (receipt.messages.length) confirm(receipt, entry);
          else update({ publishPending: false, reason: t('notes.local.flowRun.notPosted') });
        } catch (e) {
          ensure();
          if (e.code !== 'post_unavailable' && !GONE.has(e.code)) throw e;
          update({ status: 'unavailable', publishPending: false, reason: e.message });
        }
        return void done();
      }
      // A consult asked to myself without a to-do (solo or self): answering or discarding stays in this Mac's log; there is no to-do to move.
      if (entry.taskId == null && entry.consultId) {
        if (action === 'discard') {
          update({ status: 'discarded' });
          return void done();
        }
        if (entry.outcome !== 'ask' || action !== 'answer') throw friendly(t('notes.local.flowRun.answerOrDiscard'));
        const answer = String(edited?.answer || '').trim().slice(0, SELF_ANSWER_MAX);
        if (!answer) throw friendly(t('notes.local.flowRun.answerRequired'));
        update({ status: 'answered', answer, reason: '' });
        const consult = o.logs.readLog(roomId).find((x) => x.id === entry.consultId && x.type === 'consult');
        if (consult) o.emit('log', roomId, o.logs.updateLog(roomId, consult.id, { answer, answeredAt: new Date().toISOString() }));
        return void done();
      }
      if (action === 'discard') {
        let reverted = true;
        try {
          await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${entry.taskId}`, taskPatch(entry, { status: 'todo' }));
        } catch (e) {
          if (e.code !== 'task_changed' && !GONE.has(e.code)) throw e;
          reverted = false;
        }
        ensure();
        update({ status: 'discarded' });
        this.clearMarks(roomId, entry.taskId, ['wait']);
        if (reverted) this.hold(roomId, entry.taskId, '@discarded');
        return void done();
      }
      if (entry.outcome === 'ask' || action === 'answer') {
        if (entry.outcome !== 'ask' || action !== 'answer') throw friendly(t('notes.local.flowRun.answerOrDiscard'));
        const answer = String(edited?.answer || '').trim().slice(0, SELF_ANSWER_MAX);
        if (!answer) throw friendly(t('notes.local.flowRun.answerRequired'));
        const snap = await o.conn.api('GET', `/api/rooms/${roomId}`);
        const task = (snap.tasks || []).find((t) => t.id === entry.taskId);
        if (!task || task.ownerId !== o.me.id || task.locked || ['done', 'dropped'].includes(task.status)) {
          update({ status: 'discarded', reason: t('notes.local.flowRun.todoGone') });
          this.clearMarks(roomId, entry.taskId);
          done();
          throw friendly(t('notes.local.flowRun.todoGone'));
        }
        // 할 일을 먼저 '할 일'로 돌린 뒤(실패하면 카드는 그대로 남음) 답을 이 기록에 남깁니다. 작업은 그 기록에서 답을 읽어 이어 하므로,
        // 지금 바로 시작하지 못해도(다른 작업이 도는 중, 1시간 한도) 다음에 할 때 답이 실립니다.
        if (task.status !== 'todo') await o.conn.api('PATCH', `/api/rooms/${roomId}/tasks/${task.id}`, taskPatch(task, { status: 'todo' }));
        update({ status: 'answered', answer, reason: '' });
        this.clearMarks(roomId, entry.taskId, ['wait', 'fails']);
        const later = t('notes.local.flowRun.answerKept', { title: short(task.title) });
        // [시작]과 같은 길(단계·카드·작업 공간·확인 대기 검사와 확인 카드)로 이어 해요. 카드가 답할 때까지 떠 있을 수 있어 기다리지 않아요.
        if (this.active.has(roomId) || this.starting.has(roomId)) o.emit('notice', roomId, `${t('notes.local.flowRun.busyHere')} ${later}`);
        else this.track(this.start(roomId, task.id, { asked: true }).catch((e) => { if (!GONE.has(e?.code) && e?.code !== 'session_changed') o.emit('notice', roomId, `${this.markRepeats(roomId, task.id, e, true) ? '' : e?.message || ''} ${later}`.trim()); }));
        return void this.report(roomId);
      }
      try {
        let draft;
        let answerGuard;
        if (waiting) {
          const snapshot = await o.conn.api('GET', `/api/rooms/${roomId}`);
          ensure();
          const questions = this.cleanQuestions(edited?.questions ?? entry.questions, snapshot.members, o.me.id, WORK_QUESTIONS_MAX);
          if (!questions.length) throw friendly(t('notes.local.flowRun.noQuestionDiscard'));
          draft = { ...entry, questions };
          update({ questions, publishPending:true });
        } else {
          if (entry.basis?.questionIds?.length) {
            const latest = await this.collectAnswers(roomId, entry.basis.questionIds);
            ensure();
            const basis = { ...answerBasis(latest.answers), questionIds:entry.basis.questionIds };
            if (basis.stamp !== entry.basis.stamp) {
              const reason = t('notes.local.flowRun.answerChangedCompare');
              update({ basis, basisChanged:true, reason });
              throw friendly(reason, 'answer_changed');
            }
            if (latest.version) answerGuard = { ids:basis.questionIds, version:latest.version };
            if (entry.basisChanged && edited?.basisStamp !== basis.stamp) {
              throw friendly(t('notes.local.flowRun.checkLatest'), 'answer_changed');
            }
          }
          const share = String(edited?.share ?? entry.share ?? '').trim().slice(0, 20000);
          if (!share) throw friendly(t('notes.local.flowRun.emptyPost'));
          const handoff = String(edited?.handoff ?? entry.handoff ?? '').trim().slice(0, HANDOFF_MAX);
          // 사람이 봇 글을 고쳐 올리면 할 일 기록도 고친 글로(에이전트 원문은 고치기 전 내용이라). 다시 시도해도 고쳤다는 표시는 남아요.
          const shareEdited = !!entry.shareEdited || share !== String(entry.share ?? '').trim().slice(0, 20000);
          draft = { ...entry, share, handoff, answerGuard, shareEdited };
          update({ share, handoff, shareEdited, publishPending:true });
        }
        this.report(roomId);
        let receipt;
        try {
          receipt = waiting ? await this.postBlocked(roomId, draft, clientId) : await this.postDone(roomId, draft, clientId);
        } catch (e) {
          ensure();
          if (uncertainPost(e)) {
            receipt = await lookup();
            ensure();
          }
          if (!receipt?.messages?.length) {
            update({ publishPending:false });
            this.report(roomId);
            if (e.code === 'not_found') throw friendly(t('notes.local.flowRun.serverPost'));
            if (waiting && ['hop_limit','wait_limit','bad_target','self_question','target_disabled'].includes(e.code)) {
              // 반환 사유: 구성원이 보는 칸이라 통째로 쓴 사람의 언어예요. 서버 글은 요청 언어(이 Mac 의 언어)로 오고, 앱이 만든 오류(key)는 여기서 다시 그려요
              const error = e.key && has(e.key) ? t(e.key, e.params || {}) : e.message;
              const detail = sharedText('notes.local.flowRun.askPostFailedTo', { name: draft.questions[0].toName, error }).text;
              this.giveUp(roomId, {id:entry.taskId, title:entry.title, revision:entry.revision},
                '@askPostFailed', [entry.share, detail].filter(Boolean).join('\n'));
              e.flowHeld = true;
            }
            throw e;
          }
        }
        confirm(receipt, draft);
      } catch (e) {
        // 할 일이 지워졌거나 내 것이 아니게 됐거나, 질문을 하나도 올리지 못했으면 버린 것으로 정리합니다.
        ensure();
        if (e.code === 'post_unavailable') {
          update({ status: 'unavailable', publishPending: false, reason: e.message });
          done();
        } else if (e.code === 'task_changed') {
          update({ status: 'discarded', reason: t('notes.local.flowRun.changedByOther') });
          this.hold(roomId, entry.taskId, '@changed');
          done();
        } else if (GONE.has(e.code) || e.flowHeld) {
          update({ status: 'discarded', reason: e.message });
          if (GONE.has(e.code)) this.clearMarks(roomId, entry.taskId);
          done();
        } else if (e.code === 'answer_changed') this.report(roomId); // 카드가 바로 바뀐 답과 [최신 답 확인 후 승인]을 보이게(MA4a-06)
        throw e;
      }
      done();
    });
  }

  // 채널의 진행 단계를 끔(자유 논의로 바꿈): 도는 흐름 작업·떠 있는 물음과 카드·기다리던 [시작]을 거둬요. 사람이 멈춘 것(stopped)과 달라
  // 켜면 받은 제안은 그대로 남고, 하던 할 일은 [시작]을 기다려요(저절로 다시 하지 않음).
  stagesOff(roomId) {
    this.offRooms.add(roomId);
    this.withdraw(roomId);
    const active = this.active.get(roomId);
    if (active) active.cancelled = true;
    this.recall(roomId);
    this.scheduleAt(roomId, 0);
    this.seen.delete(roomId);
    this.seenAuto.delete(roomId);
    this.given.set(roomId, []);
    if (active?.started) this.o.abortJob(roomId, 'off');
    this.setIncoming(roomId, []);
    this.report(roomId);
  }

  /** 지금 이 방에서 도는 흐름 작업을 멈춥니다(하던 할 일은 '할 일'로 돌아가고, 다시 누를 때까지 자동으로 하지 않습니다). */
  halt(roomId) {
    this.loadLine(roomId); // 다시 켠 뒤 채널을 읽기 전에 누른 것도 저장한 줄을 거둬요
    const active = this.active.get(roomId);
    // 도는 일이 막 끝나 다음 [시작]을 준비하는 사이에 누른 것도 멈춰요
    if (!active && !this.starting.has(roomId) && !this.queued.has(roomId)) return false;
    // 할 일 하나가 아니라 이 방의 흐름 작업을 멈춥니다: 풀기 전에는 다음 할 일로 넘어가지 않습니다(기다리던 [시작]도 거둠).
    if (active) active.cancelled = true; // 시작하지 않은 것은 시작하지 않고, 도는 것은 끝난 뒤 다시 서지 않아요(줄을 다시 적기 전에)
    this.recall(roomId);
    this.setLocal(roomId, { stopped: true });
    this.report(roomId);
    if (!active) return true;
    return active.started ? this.o.abortJob(roomId) : true;
  }

  /** 진행 줄의 [이어 하기]: 멈춘 흐름 작업을 풉니다(멈춘 할 일도 다시 함). */
  resume(roomId) {
    const l = this.local(roomId);
    const held = Object.fromEntries(Object.entries(l.held || {}).filter(([, why]) => !isStopped(why)));
    this.setLocal(roomId, { stopped: false, held });
    this.report(roomId);
    this.schedule(roomId);
    return this.state(roomId);
  }

  setAuto(roomId, on) {
    if (on === true && this.local(roomId).stopped) this.setLocal(roomId, { stopped: false });
    this.o.store.setRoom(roomId, { flowAuto: on === true });
    for (const mark of [...this.joining]) if (mark.startsWith(`${roomId}:`)) this.joining.delete(mark);
    // 저절로 참여했다는 줄은 [그만두기]나 진행 단계 화면에서 끄면 그만둔 줄로 바꿔요(단추도 사라짐)
    if (on !== true) for (const e of this.o.logs.readLog(roomId)) if (e.type === 'session' && e.join === true) this.o.emit('log', roomId, this.o.logs.updateLog(roomId, e.id, { join: false, text: t('notes.local.flowRun.autoLeft') }));
    this.report(roomId);
    if (on === true) this.schedule(roomId);
    return this.state(roomId);
  }
}
