// 홈 대화(내 AI)·채널 AI 화면이 함께 쓰는 계산(React 없이, 시험에서 바로 부름). 계약은 docs/remote-ai.md.
//   · 범위(scope)마다 같은 모양의 요청 묶음(scopeApi): 보기 시작·그만 보기·지난 기록·보내기·멈추기
//   · 기록 줄 합치기(id 로), 진행 조각에서 글·도구 한 줄 만들기, 승인 요청의 제목·까닭 글
//   · 폰에서 보내는 작은 그림(128KB) 확인
import { approvalBannerText, approvalsHere, approveLabel as sharedApproveLabel, approvalQuestion as sharedQuestion, approvalRoomName as sharedRoomName, approvalSubject as sharedSubject, nestParts, runSummary } from '@app/lib/aiParts.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { agentLabel } from '@app/lib/format.js';
import { nothingToShow } from '@app/lib/approvalView.js';
import { waitAgentTabCount, waitCounts } from '@app/lib/waitCounts.js';
import { plainPreview } from '@core/notificationPreview.mjs';
import { roomPlace } from '@core/roomTerms.mjs';
import { browserToolName } from '@core/browserUse.mjs';
import { foreignRoomLabel } from '@core/flowStart.mjs';
import { AGENT_PLATFORMS } from '../../../app/electron/agentPlatforms.mjs';

// 에이전트 이름은 Mac 의 에이전트 이름표(@app/lib/format.js 의 agentLabel: claude → 'Claude Code', 설정 › 에이전트 연결과 같은 이름)를 그대로 씁니다.
// 목록·머리·승인·칩·입력칸("Claude Code에게 물어보기")이 모두 같은 이름이 되게(최종 검토 G10). agentLabel 이 모르는 에이전트만 Mac 이 준 name.
const DROPPED = new Set(['llm', 'internal']);
export const isAgentId = (id) => typeof id === 'string' && /^[a-z0-9-]+$/.test(id) && !DROPPED.has(id);
// Mac 정보(info.ais)에서 받은 이름 표. 채팅 화면은 info 없이 ai id 만 받으므로 홈 화면이 받아 둔 표를 씁니다.
// 한 번 받은 이름은 지우지 않고 더해 갑니다: Mac 이 막 켜져 연결 확인이 끝나기 전에 보낸 정보에는 ACP 에이전트가 빠질 수 있어,
// 덮어쓰면 열어 둔 대화의 이름이 '내 AI'로 바뀌었습니다(폰 확인).
let known = {};
export function rememberAgents(ais) {
  for (const a of ais || []) if (isAgentId(a?.id) && typeof a.name === 'string' && a.name.trim()) known[a.id] = a.name.trim();
}
// Mac 이 준 이름 → 앱의 플랫폼 목록(agentPlatforms.mjs, Mac 과 같은 이름) → '내 AI'
export const aiName = (id, names = known) => (isAgentId(id) && agentLabel(id)) || names?.[id] || tNow('workspace.name');
/** info.ais 에서 고르기·묶음 목록 만들기: [{ id, label }] */
export const agentKinds = (ais) => (ais || []).filter((a) => isAgentId(a?.id))
  .map((a) => ({ id: a.id, label: agentLabel(a.id) || (typeof a.name === 'string' && a.name.trim()) || tNow('workspace.name') }));
// 아바타 색(tone-0…5): 모든 플랫폼이 같은 규칙. Claude 는 0, Codex 는 1(예전과 같음)이고, 나머지 플랫폼은 그 두 색과 겹치지 않게
// 2…5 를 플랫폼 목록(agentPlatforms.mjs)의 차례로 돌려 써요. 목록에 없는 id 도 글자로 셈해 2…5 가운데 고정 색이에요.
const TONE_AT = new Map([['claude', 0], ['codex', 1], ...AGENT_PLATFORMS.filter((p) => p.id !== 'claude' && p.id !== 'codex').map((p, i) => [p.id, 2 + (i % 4)])]);
export const aiTone = (id) => TONE_AT.get(id) ?? 2 + ([...String(id)].reduce((n, c) => n + c.charCodeAt(0), 0) % 4);
export const IMAGE_MAX = 128 * 1024;
// 지켜보기는 Mac이 30분 동안 기억합니다. 화면을 오래 열어 두면 그 전에 다시 지켜봅니다.
export const REWATCH_MS = 20 * 60e3;

export const soloScope = (key) => ({ kind: 'solo', key });
export const roomScope = (roomId) => ({ kind: 'room', roomId: Number(roomId) });
export const sameScope = (a, b) => !!a && !!b && a.kind === b.kind && (a.kind === 'solo' ? a.key === b.key : Number(a.roomId) === Number(b.roomId));

/** 범위 하나에 대한 요청 묶음. 홈 대화와 채널의 내 AI는 요청 이름만 다르고 화면은 같습니다. */
export function scopeApi(remote, scope) {
  if (scope.kind === 'solo') {
    const key = scope.key;
    return {
      watch: () => remote.solo.watch(key),
      unwatch: () => remote.solo.unwatch(key),
      history: (cursor, to) => remote.solo.history(key, cursor, to), // to: 지금 보지 않는 Mac 의 기록(aiFeed.js logOf)
      send: (text, o) => remote.solo.send(key, text, o),
      stop: () => remote.solo.stop(key),
      stopTask: (taskId) => remote.tasks.stop(scope, taskId),
      limitAction: (action) => remote.wait.action(scope, action),
      steerQueued: (id) => remote.queue.steer(scope, id),
      sendQueued: (id) => remote.queue.send(scope, id),
      cancelQueued: (id) => remote.queue.cancel(scope, id),
      part: (at, id, o) => remote.turn.part(scope, at, id, o),
      entry: (id, cursor) => remote.turn.entry(scope, id, cursor),
    };
  }
  const roomId = Number(scope.roomId);
  return {
    watch: () => remote.room.watch(roomId),
    unwatch: () => remote.room.unwatch(roomId),
    history: (cursor, to) => remote.room.log(roomId, cursor, to),
    send: (text, o) => remote.room.ask(roomId, text, o),
    stop: () => remote.room.stop(roomId),
    stopTask: (taskId) => remote.tasks.stop(scope, taskId),
    limitAction: (action) => remote.wait.action(scope, action),
    steerQueued: (id) => remote.queue.steer(scope, id),
    sendQueued: (id) => remote.queue.send(scope, id),
    cancelQueued: (id) => remote.queue.cancel(scope, id),
    part: (at, id, o) => remote.turn.part(scope, at, id, o), // 기록 줄·진행 조각 하나의 전체(Mac turn.part). at: { entry, cursor } | { stream }
    entry: (id) => remote.turn.entry(scope, id), // 기록 줄 하나 전체(Mac turn.entry)
  };
}

/**
 * [다시 하기]가 다시 보낼 글(순수, 없으면 ''): 마지막 줄이 마지막 내 요청의 답·실패일 때만(Mac lib/aiParts.js entryFlags 와 같은 뜻).
 * aside: 흐름 작업·요약·질문 조사처럼 내 대화가 아닌 일의 줄(Mac 이 표시해 보냄, 옛 Mac 은 표시 없음). 작업(room: false)의 실패 줄은
 * 플랫폼 기록에서 와 요청 번호가 없을 뿐일 수 있어 그대로 둬요. 파일·고른 글이 붙었거나 잘려 온 요청은
 * 그대로 보낼 수 없어 두지 않아요(파일과 고른 글의 내용은 Mac 에만 있고 폰은 이름과 수만 받아요. 글만 가면 다른 요청이 돼요).
 */
export function againText(entries, lastRow, room = false) {
  if (!lastRow || !(lastRow.type === 'ai' || (lastRow.type === 'error' && !lastRow.limit))) return '';
  if (lastRow.aside && (room || lastRow.type === 'ai')) return '';
  const me = entries.findLast((e) => e.type === 'me' && !e.compact && !e.steered);
  if (!me || me.cut || me.files?.length || me.quotes || me.failed || me.handoff || me.scheduled || me.aside) return '';
  return me.text || '';
}

/**
 * [수정해서 보내기]를 둘 내 말(Mac entryFlags 의 lastMe 와 같은 자리): 끼워 넣은 말·예약 실행·대화 요약본을 뺀 마지막 내 말.
 * 그 말이 넘겨받은 요청·따로 맡긴 일(aside)·보내는 중·잘린 글이거나 고른 글을 붙였으면(폰 입력칸이 되살리지 못함) 두지 않아요. 없으면 ''
 * files: 그 말의 파일을 Mac 이 다시 붙여 주는지(info.editFiles, turn.editFiles). 아니면(옛 Mac) 파일을 붙인 말에도 두지 않아요
 */
export function editableMine(entries, { files = false } = {}) {
  const me = entries.findLast((e) => e.type === 'me' && !e.compact && !e.steered && !e.scheduled);
  if (!me || me.local || me.failed || me.aside || me.handoff || me.cut || (!files && me.files?.length) || me.quotes || (!me.text && !me.files?.length)) return ''; // 파일만 보낸 말도(Mac 과 같음)
  return me.id;
}

/** "답을 받지 못했어요"를 붙일 내 말 번호들(Mac entryFlags 의 unanswered 와 같은 규칙). 일하는 중이면 없어요 */
export function unansweredMine(entries, working = false) {
  const out = new Set();
  if (working) return out;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === 'ai' || e.type === 'error' || e.type === 'bgEdits') return out;
    if (e.type === 'me' && !e.compact && !e.handoff && !e.aside && !e.local && !e.failed) out.add(e.id);
  }
  return out;
}

// 작업 공간 채널의 작업 카드 줄(WorkCards.jsx WORK_TYPES)도 Mac 기록 그대로 받아요(옛 Mac 은 보내지 않음)
const SHOWN = new Set(['me', 'ai', 'error', 'session', 'shell', 'aitask', 'plan', 'result', 'brief', 'task', 'decision', 'answer']);
const okEntry = (e) => e && typeof e === 'object' && typeof e.id === 'string' && e.id && SHOWN.has(e.type);

/**
 * 기록 줄 합치기: 같은 id 는 한 줄로(뒤에 온 것이 이김), 처음 보는 줄은 before 면 앞에, 아니면 뒤에 붙입니다.
 * 홈 대화를 열 때 solo.history 의 쪽(위)과 watch 의 recent(아래)가 겹치면 Mac 화면처럼 id 로 합칩니다.
 */
export function mergeEntries(list, add, { before = false } = {}) {
  const fresh = (Array.isArray(add) ? add : []).filter(okEntry);
  if (!fresh.length) return list;
  const mine = new Set(fresh.map((e) => e.askId).filter(Boolean)); // 끊긴 사이 Mac 이 적은 내 지시: 폰이 먼저 그려 둔 줄은 빼요
  if (mine.size) list = list.filter((e) => !(e.local && mine.has(e.tag)));
  const at = new Map(list.map((e, i) => [e.id, i]));
  const next = list.slice();
  const extra = [];
  const extraAt = new Map();
  for (const e of fresh) {
    if (at.has(e.id)) next[at.get(e.id)] = { ...next[at.get(e.id)], ...e };
    else if (extraAt.has(e.id)) extra[extraAt.get(e.id)] = { ...extra[extraAt.get(e.id)], ...e };
    else { extraAt.set(e.id, extra.length); extra.push(e); }
  }
  return before ? [...extra, ...next] : [...next, ...extra];
}

// 방금 이 폰에서 보낸 사진은 Mac 에 다시 받지 않고 가진 것을 그대로 보여요(줄이 바뀌며 깜빡이지 않게). 수와 이름이 같을 때만. numbered: 번호로 짝지은 줄이면 이름 대신 사진인지만 봐요(Mac 은 파일 이름을 고쳐 적기도 해요)
const keepBlobs = (mine, theirs, numbered) => (mine?.some((f) => f.blob) && theirs?.length === mine.length && theirs.every((f, k) => (numbered ? !!f.image === !!mine[k].image : f.name === mine[k].name))
  ? { files: theirs.map((f, k) => (mine[k].blob ? { ...f, blob: mine[k].blob } : f)) } : {});

/** 같은 내 말인지. 글 없이 파일만 보낸 줄은 파일 이름까지 같아야 해요(글이 모두 비어 있어 다른 줄과 헷갈리지 않게) */
const fileNames = (e) => JSON.stringify((e.files || []).map((f) => f.name));
export const sameMine = (a, b) => a.text === b.text && (!!a.text || fileNames(a) === fileNames(b));

/**
 * Mac이 기록에 남긴 내 말(me)이 오면, 폰이 먼저 그려 둔 그 지시의 줄을 그 줄로 바꿉니다(없으면 뒤에 붙임).
 * 폰이 보낼 때 붙인 번호(entry.askId = 줄의 tag)로 짝을 맞춰요. Mac 은 파일 이름을 고쳐 적고 같은 이름의 사진도 많아 글·이름으로는 알 수 없어요.
 * byId: 번호를 적는 Mac 인지. 번호를 모르는 옛 Mac(1.0.97)만 글·이름으로 보되, 보내지 못한 줄은 짝짓지 않아요(다른 줄의 것일 수 있음).
 */
export function settleMine(list, entry, byId = false) {
  if (entry?.type === 'me' && !list.some((e) => e.id === entry.id)) {
    const i = list.findIndex((e) => e.local && (entry.askId ? e.tag === entry.askId : !byId && !e.failed && sameMine(e, entry)));
    if (i >= 0) return list.map((e, j) => (j === i ? { ...entry, ...keepBlobs(e.files, entry.files, !!entry.askId), ...(e.tag ? { tag: e.tag } : {}) } : e));
  }
  return mergeEntries(list, [entry]);
}

/** 보냈지만 답만 받지 못한 실패인지(갔는지 모름). 그 밖의 실패는 Mac 이나 폰이 거절한 것이고, 파일을 올리다 끊긴 것(file)도 지시는 아직 보내지 않았어요 */
export const answerLost = (e) => (e?.code === 'offline' || e?.code === 'timeout') && !e.file;

/** 줄들(rows)을 보낸 때의 자리에 끼워요. skew: 폰 시계 − Mac 시계 */
export function placeByTime(entries, rows, skew = 0) {
  const out = entries.slice();
  for (const f of rows) {
    let at = out.length;
    while (at > 0 && Date.parse(out[at - 1].at) + (out[at - 1].local ? 0 : skew) > Date.parse(f.at)) at--;
    out.splice(at, 0, f);
  }
  return out;
}

/**
 * 도구 활동 한 줄: 지금(또는 마지막) 도구의 이름·대상과 모두 몇 번 썼는지, 고친 파일 수.
 * → { count, last: { label, target, status }|null, running, files }
 */
export function toolSummary(parts) {
  const tools = (parts || []).filter((p) => p.kind === 'tool' || p.kind === 'diff');
  const running = tools.filter((p) => p.status === 'running');
  const pick = running.at(-1) || tools.at(-1) || null;
  const last = !pick ? null : pick.kind === 'diff'
    ? { label: pick.created ? tNow('mobile.aiState.fileCreate') : tNow('chat.approval.tools.edit'), target: pick.file, status: pick.status, added: pick.added, removed: pick.removed }
    : { label: pick.label || pick.tool || tNow('ai.parts.tool'), target: pick.target || '', status: pick.status };
  return { count: tools.length, last, running: running.length > 0, files: (parts || []).filter((p) => p.kind === 'diff').length };
}

/**
 * 끝난 진행을 답 줄 하나에 붙여 둘 짧은 글: Mac 의 접은 줄과 같은 요약(@app/lib/aiParts.js 의 runSummary).
 * 예: "파일 1개 읽음 · 명령 1개 실행함 · 파일 2개 고침", 실패·거절·멈춤은 뒤에 "1개 실패"처럼 붙입니다(폰 확인: "도구 2번"으로만 보였음).
 */
export function toolNote(parts) {
  // 답이 온 뒤에 접으므로, 끝 상태를 아직 받지 못한 도구도 끝난 것으로 셉니다("…하는 중"이 끝난 줄에 남지 않게).
  const tools = (parts || []).filter((p) => p.kind === 'tool' || p.kind === 'diff').map((p) => (p.status === 'running' ? { ...p, status: 'done' } : p));
  if (!tools.length) return '';
  const s = runSummary(nestParts(tools).top);
  return [s.label, ...s.tail.map((t) => t.text)].filter(Boolean).join(' · ');
}

/** toolNote 가 실패·거절·멈춤 꼬리를 달았는지(아이콘을 글자로 짐작하지 않게 구조로 알려 줌) */
export function toolNoteBad(parts) {
  const tools = (parts || []).filter((p) => p.kind === 'tool' || p.kind === 'diff').map((p) => (p.status === 'running' ? { ...p, status: 'done' } : p));
  return tools.length > 0 && runSummary(nestParts(tools).top).tail.length > 0;
}

/**
 * Mac 이 알려 준 고를 수 있는 작업 폴더(remote.info 의 defaultFolder·folders 는 이미 확인한 것, askFolders 는 내 작업이 있지만 처음 쓰는 것) → [{ value, label }].
 * 기본 작업 폴더는 ''(Mac 이 그때의 기본 폴더로 풀어요). 새 대화 시트와 작업 공간의 폴더 고르기가 같이 써요.
 */
export function folderOptions(info) {
  const opts = [];
  // level: Mac 이 알려 준 위험 수준(folderLevels, ok 가 아닌 것만 옴, 3b 검토 G1). 작업 공간 폴더 고르기는 warn 폴더를 고를 수 없게 보여요.
  const level = (f) => (info?.folderLevels && typeof info.folderLevels[f] === 'string' ? info.folderLevels[f] : 'ok');
  if (info?.defaultFolder) opts.push({ value: '', label: tNow('mobile.aiState.defaultSuffix', { name: folderName(info.defaultFolder) }), level: level(info.defaultFolder) });
  for (const f of info?.folders || []) if (f !== info.defaultFolder) opts.push({ value: f, label: folderName(f), level: level(f) });
  for (const f of info?.askFolders || []) if (!opts.some((o) => o.value === f)) opts.push({ value: f, label: folderName(f), level: 'ok' });
  return opts;
}

/**
 * 작업 공간 폴더 시트에서 고른 폴더: servers 는 그 폴더의 MCP 서버 이름(Mac 이 알려 준 것, 시트가 문장으로 보임), folder 는 Mac 에 보낼 값.
 * 이름을 보였으면 함께 보내 Mac 이 확인한 것으로 적어요. 옛 Mac 은 이름을 알리지 않아 경로만 보내요.
 */
export function folderPick(info, value) {
  const names = info?.folderServers?.[value || info?.defaultFolder];
  const servers = Array.isArray(names) && names.every((n) => typeof n === 'string') ? names : [];
  return { servers, folder: servers.length ? { path: value, servers } : value };
}

/** 폴더 경로의 마지막 이름 */
export function folderName(cwd) {
  const s = String(cwd || '').replace(/\/+$/, '');
  if (!s) return '';
  return s.split('/').pop() || s;
}

/** 폴더 경로를 짧게: 사용자 폴더는 ~ 로 */
export function shortPath(cwd) {
  return String(cwd || '').replace(/^\/Users\/[^/]+/, '~');
}

/**
 * 승인 시트의 폴더 칸: full 은 사용자 폴더를 ~ 로 줄인 경로, short 는 그래도 길 때 끝의 두 폴더만(짧으면 '').
 * 아이폰 Xs 실기기에서 /private/tmp/… 같은 경로가 한 글자씩 끊겨 여섯 줄을 차지해, 접어 두고 눌러 펼치게 했습니다.
 */
export function folderShown(cwd) {
  const full = shortPath(cwd);
  const parts = full.split('/').filter(Boolean);
  return { full, short: full.length > 36 && parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : '' };
}

/** 폰에서 보낼 그림인지 확인: 그림 종류이고 128KB 이하. 아니면 화면에 보일 까닭 */
export function imageProblem(file) {
  if (!file) return tNow('mobile.aiState.noImage');
  if (!/^image\//.test(file.type || '')) return tNow('mobile.aiState.imageOnly');
  if (file.size > IMAGE_MAX) return tNow('mobile.aiState.imageTooBig');
  return '';
}

/**
 * 새 작업에 첨부할 파일 고르기(순수, PH-018 후속): Mac 이 알려 준 한도(info.attach: 파일 하나 size 바이트, 한 번에 count 개, Mac 새 작업 화면과 같음)로
 * 지금 첨부한 수(have)·크기 합(haveBytes)에 더할 파일과 화면에 보일 까닭을 정해요. 큰 파일·모두 합친 크기(limits.total)를 넘기는 파일은 빼고 까닭을 알리고, 개수를 넘는 뒤쪽 파일은 빼요.
 * fitting(f): 줄여서 보낼 파일(bridge/videoFit.js canFit 이 줄일 수 있다고 한 것). 한도를 넘거나 내용이 아직 기기 보관함에 있어 크기가 0이어도 받고, 합친 크기에는 한도만큼으로 셈해요.
 * → { add: File[], problem: '' | 까닭 }
 */
export function fileProblems(picked, have, limits, haveBytes = 0, fitting = () => false) {
  const add = [];
  let problem = '';
  const mb = Math.floor(limits.size / 1024 / 1024);
  const big = picked.filter((f) => f?.size > limits.size && !fitting(f));
  if (big.length) problem = tNow('mobile.aiParts.fileTooBig', { mb, name: big.map((f) => f.name || '').join(', ') });
  let bytes = haveBytes;
  for (const f of picked) {
    const fit = !!f && fitting(f);
    if (!f || (f.size > limits.size && !fit)) continue;
    if (!f.size && !fit) continue; // 빈 파일은 Mac 이 받지 않아요
    if (have + add.length >= limits.count) { problem ||= tNow('main.app.filesAtOnce', { max: limits.count }); break; }
    // 모두 합친 크기(Mac 이 받아 두는 상한 info.attach.total, 감사 P2-5): 넘는 파일은 빼고 Mac 과 같은 글로 알려요
    const size = fit ? limits.size : f.size; // 줄인 뒤의 크기는 아직 몰라요: 한도만큼으로
    if (limits.total && bytes + size > limits.total) { problem ||= tNow('main.remoteAi.filesTotalTooBig', { mb: Math.floor(limits.total / 1024 / 1024) }); continue; }
    bytes += size;
    add.push(f);
  }
  return { add, problem };
}

/** Mac 이 알려 준 첨부 한도(info.attach): 파일 하나 size, 한 번에 count 개, 받아 두는 전체 total. 옛 Mac(없음)이면 null(그림 한 장) */
/**
 * 파일 보내기 진행({ file, files, sent, total }, remote.js #upload)을 타일마다 보일 값으로: list 는 보내는 파일들({ key, size }, 같은 차례).
 * part 는 지금 파일(n 번째) 안에서 어디까지(0~1), 앞 파일은 다 보냈고(1) 뒤 파일은 아직(0)이에요(tilePart). keys 로 어느 타일의 것인지 맞춰요.
 */
export function filingOf({ file, files, sent, total }, list = []) {
  const sizes = list.map((f) => Number(f?.size) || 0);
  const before = sizes.slice(0, file).reduce((n, s) => n + s, 0);
  const size = sizes[file] || 0;
  return { n: file + 1, total: files, pct: total ? Math.floor((sent * 100) / total) : 100, part: size ? Math.min(1, Math.max(0, (sent - before) / size)) : 1, keys: list.map((f) => f?.key) };
}
/** 그 타일(key)의 보내기 고리 값(filingOf). 지금 보내는 것이 아니면 null(다시 보내기로 다른 파일을 보내는 중), 진행을 아직 받지 못했으면 0 */
export function tilePart(filing, key) {
  if (!filing) return 0;
  const i = filing.keys ? filing.keys.indexOf(key) : -1;
  return i < 0 ? null : i < filing.n - 1 ? 1 : i === filing.n - 1 ? filing.part ?? 0 : 0;
}

export function attachLimits(info) {
  const a = info?.attach;
  if (!(a && Number.isSafeInteger(a.size) && a.size > 0 && Number.isSafeInteger(a.count) && a.count > 0)) return null;
  // total: 한 번에 보낼 파일 전체 크기(Mac 의 받아 두는 상한, 감사 P2-5). 알려 주지 않은 Mac 은 확인하지 않아요
  return { size: a.size, count: a.count, ...(Number.isSafeInteger(a.total) && a.total > 0 ? { total: a.total } : {}), ...(a.noText === true ? { noText: true } : {}) }; // noText: 글 없이 파일만 보내도 됨
}

/**
 * 이 Mac 에서 그 입력창에 붙일 수 있는 것(순수): 여러 파일의 한도, 또는 null(예전처럼 128KB 이하 그림 한 장).
 * kind 'solo'(작업 입력칸): info.attach 가 있는 Mac(1.0.93~). kind 'room'(채널의 내 AI): info.attach.room 도 있는 Mac 만.
 */
export function attachFor(info, kind) {
  const limits = attachLimits(info);
  if (!limits) return null;
  return kind === 'room' && info.attach.room !== true ? null : limits;
}

// 보내기 한 묶음의 번호(무작위 16바이트 base64url, Mac 의 solo.file·room.file batch): 다시 시도해도 같은 값, 새 묶음이면 Mac 이 보내지 않은 옛 묶음을 지움
export const newBatch = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ---------- 입력칸 첨부(작업·채널 내 AI 입력칸, 2026-12-20 검토 반영)

/**
 * 어느 Mac 의 정보로 첨부를 정할지: got 은 마지막으로 받은 { sid, info }, sid 는 지금 보낼 Mac(잠깐 끊기면 '').
 * Mac 이 잠깐 없으면 마지막 것을 그대로(파일 고르기 창·앱 전환으로 끊겨도 첨부가 사라지거나 한도 0 으로 막히지 않게),
 * 다른 Mac 이면 그 Mac 의 정보가 올 때까지 없음. → { info, sid }(sid: 이 첨부가 가리키는 Mac, 모르면 '')
 */
export function attachInfoFor(got, sid) {
  if (!sid) return { info: got?.info ?? null, sid: got?.sid || '' };
  return { info: got?.sid === sid ? got.info : null, sid };
}

/** 붙여 둔 그림이 있으면 파일 하나 자리를 그림 몫으로 빼요(Mac 이 files 와 그림을 함께 세어, 다 올린 뒤 거절되지 않게) */
export const fileRoom = (limits, hasImage) => (limits && hasImage ? { ...limits, count: Math.max(0, limits.count - 1) } : limits);

/** 다시 시도 메모(Mac 이 받은 첨부 번호·묶음 번호): 같은 Mac 이면 그대로, 다른 Mac 이면 새로(옛 Mac 의 번호로 헛되이 보내지 않게) */
export const uploadMemo = (memo, sid) => (memo && memo.sid === sid ? memo : { sid, batch: newBatch(), ids: new Map() });

/**
 * 보낼 첨부 인자(입력칸으로 보내기·실패 줄의 [다시 보내기]가 같이 씀). list: 입력칸 파일 타일 [{ key, name, blob, image }], img: 그림 한 장 { name, bytes }.
 * 파일이 없으면 옛 모양의 그림 한 장(또는 null). 파일은 Mac 이 이미 받은 번호를 id 로 실어 다시 올리지 않고, 같은 묶음 번호를 써요. 새로 받은 번호는 memo 에 적어요.
 */
export function attachArg({ list = [], img = null, memo = null, onProgress, tiles = false } = {}) {
  const picture = img ? { name: img.name, bytes: img.bytes, placeOk: img.placeOk } : null;
  if (!list.length) return picture;
  const onUploaded = (i, id) => { if (list[i]) memo.ids.set(list[i].key, id); };
  return {
    files: list.map((x) => ({ name: x.name, blob: x.blob, image: x.image, placeOk: x.placeOk, ...(memo.ids.has(x.key) || x.onMac ? { id: memo.ids.get(x.key) || x.onMac, ...(x.blob ? {} : { size: x.size }) } : {}) })),
    ...(onProgress ? { onProgress } : {}), onUploaded, batch: memo.batch, ...(picture ? { image: picture } : {}), ...(tiles ? { tiles: true } : {}), // tiles: 입력칸 타일이 진행을 보임(말풍선 옆은 돌지 않음)
  };
}

/** 실패 줄의 [다시 보내기]를 입력칸이 받을 수 있는지: 이어 둔 내용이 없으면 'none', 보내는 중이면 'busy'(줄을 지우지도 보내지도 않음), 아니면 'send' */
export const resendStatus = (link, sending) => (!link ? 'none' : sending ? 'busy' : 'send');

/**
 * 실패 줄의 [다시 보내기]를 누른 뒤 할 일. tag: 그 줄의 표(입력칸이 보낸 줄), status: 입력칸 resend 의 답(입력칸이 없으면 undefined).
 * 'plain' 글만 다시(표 없는 옛 줄) · 'done' 입력칸이 글·그림·파일을 함께 보냄 · 'busy' 보내는 중이라 기다림 · 'later' 입력칸이 없음(작업 공간 열기 등) · 'missing' 이어 둔 내용이 없음(글을 입력칸에 돌려놓음).
 * 표 있는 줄은 글만 보내지 않아요(파일이 말없이 빠지지 않게).
 */
export function retryAction(tag, status) {
  if (!tag) return 'plain';
  if (status === 'send') return 'done';
  if (status === 'busy') return 'busy';
  return status === 'none' ? 'missing' : 'later';
}

/** 새로 쓴 글(c)이 실패 줄에 이어 둔 내용(link)을 대신하는지: 같은 글을 다시 쳐서 보내면 그 줄을 지워 두 번 가지 않게 해요. 파일이 있던 줄은 새 글에도 파일이 있을 때만(파일이 말없이 사라지지 않게) */
export function replacesLink(link, c) {
  if (c.typed !== link.typed) return false;
  if (!c.typed) return c.list.some((f) => link.list.some((x) => x.key === f.key)) || (!!c.img && c.img.key === link.img?.key); // 글 없이 파일만: 같은 파일일 때만(다른 파일을 보낸다고 앞 줄이 사라지지 않게)
  return !(link.list.length || link.img) || c.list.length > 0 || !!c.img;
}

// ---------- 승인

const MAC_ONLY = { off: 'mobile.aiState.macOnlyOff', form: 'mobile.aiState.macOnlyForm', long: 'mobile.aiState.macOnlyLong', always: 'mobile.aiState.macOnlyAlways' };
export const macOnlyText = (why) => (MAC_ONLY[why] ? tNow(MAC_ONLY[why]) : ''); // 까닭을 모르면 ''

const TOOL_KEY = { Bash: 'bash', Edit: 'edit', MultiEdit: 'edit', Write: 'write', NotebookEdit: 'notebook', Read: 'read', Grep: 'grep', Glob: 'glob', WebFetch: 'webFetch', WebSearch: 'webSearch', ExitPlanMode: 'exitPlan' };
export const toolName = (tool) => (TOOL_KEY[tool] ? `${tNow(`chat.approval.tools.${TOOL_KEY[tool]}`)} (${tool})` : browserToolName(tool) || tool || tNow('ai.parts.tool'));
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

// ---------- 승인 제목·주어·알림 줄: Mac 과 같은 공용 함수(@app/lib/aiParts.js)를 씁니다(두 앱 공통 승인 표, 최종 검토 B4).
// 폰이 받는 요청은 범위(scope)로 어디서 왔는지 알려 주므로, 공용 함수가 읽는 Mac 모양(roomId: 'solo:<에이전트>:<키>' 또는 방 번호, choice·form)으로 옮겨 넘깁니다.
// 서비스 봇의 확인(svcBot)은 무엇을 묻는지의 표지(pcWork·permission·settings·push·reply·gitConfig·codexConfig)로 와요. 표지가 없으면 그 실행의 도구 승인이에요.
const svcKind = (s) => (s.pcWork ? 'svcRun' : s.permission ? 'svcPermission' : s.settings ? 'svcSettings' : s.push ? 'svcPush' : s.reply ? 'svcReply' : s.gitConfig ? 'svcGitConfig' : s.codexConfig ? 'svcCodexConfig' : '');
const asMac = (a) => ({
  ...a,
  ...(a?.svcBot && svcKind(a.svcBot) ? { kind: svcKind(a.svcBot), waitId: a.svcBot.reply, settingsCheck: a.svcBot.first === false ? 'changed' : 'new' } : {}),
  roomId: a?.scope?.kind === 'room' ? Number(a.scope.roomId) || 0 : `solo:${isAgentId(a?.ai) ? a.ai : ''}:${a?.scope?.key || ''}`,
  choice: a?.kind === 'choice', form: a?.kind === 'form',
});

/** 승인 요청의 주어: 에이전트 대화는 "Claude Code가", 대화방의 내 AI 는 "내 AI가" */
export const approvalSubject = (a) => sharedSubject(asMac(a));

/** 승인 시트·대화 안 카드·목록 줄의 제목(질문형, Mac 과 같은 글) */
export const approvalQuestion = (a) => sharedQuestion(asMac(a));

/** 허용 단추의 글(Mac 과 같은 규칙) */
export const approveLabel = (a) => sharedApproveLabel(asMac(a));

/** 요청이 온 대화의 이름("에이전트 · " 머리와 이름에 섞인 경로는 뗌, Mac 과 같은 규칙). 목록에서 찾은 작업 이름(namedAsks)은 그대로 써요. */
export const approvalRoomName = (a) => a?.taskName || sharedRoomName(a);

/** 에이전트 작업의 요청에 작업 목록(rows)의 지금 이름을 붙여요. 요청이 뜬 뒤 이름이 바뀌어도 목록과 같은 이름으로 보이게. 목록에 없거나 이름이 비면 받은 그대로. */
export function namedAsks(list, rows) {
  const names = new Map((rows || []).filter((r) => String(r.name || '').trim()).map((r) => [r.key, String(r.name).trim()]));
  if (!list?.some((a) => a.scope?.kind === 'solo' && names.has(a.scope.key))) return list;
  return list.map((a) => (a.scope?.kind === 'solo' && names.has(a.scope.key) ? named(a, names.get(a.scope.key)) : a));
}
// 이름 붙인 사본은 어느 요청의 것인지 함께 지녀요(다시 사본을 만들어도 따라가고, 보내는 값에는 들지 않음). 같은 요청·같은 이름이면 같은 사본이라, 작업 목록이 바뀔 때마다 카드가 새것으로 보이지 않아요
const ASK = Symbol('ask');
const copies = new WeakMap();
function named(a, taskName) {
  if (copies.get(a)?.taskName !== taskName) copies.set(a, { ...a, taskName, [ASK]: a });
  return copies.get(a);
}
/** 화면이 보인 요청(이름 붙인 사본일 수 있음) → Mac 이 보낸 그 요청. 답이 "본 그 카드"의 것인지 견줄 때 */
export const askOf = (a) => a?.[ASK] || a;

/** 승인 목록 나누기: 에이전트 작업의 것과 서비스 봇의 것(수·띠·자리가 서로 섞이지 않게) */
export const taskAsks = (list) => (list || []).filter((a) => !a.svcBot);
export const svcAsks = (list, botId = null) => (list || []).filter((a) => a.svcBot && (botId === null || a.svcBot.botId === botId));
/** 답을 기다리는 작업 수: 승인·질문이 걸린 작업(한 작업의 요청 여러 건은 하나) + 서비스 봇의 확인. 탭 배지·홈 카드·띠·알림·목록 머리가 모두 이 수 하나를 보여요(Mac 홈 카드와 같은 규칙) */
export const waitingTotal = (list) => waitAgentTabCount(waitCounts({ agentRequests: taskAsks(list), svcAsks: svcAsks(list) }));
/** 이 화면(범위)의 입력칸 위 칸에 모을 요청. 봇이 채널에서 하는 일의 요청은 그 채널의 내 AI 칸이 아니라 봇 화면에 */
export const asksOf = (list, scope) => (scope?.kind === 'svc' ? svcAsks(list, scope.botId) : taskAsks(list).filter((a) => sameScope(a.scope, scope)));

/** 그 요청의 대화가 있는 화면 { kind, params }: 에이전트 작업·채널 작업 공간. 다듬을 입력칸이 없는 것(서비스 봇·대화를 모름)은 null */
export function askScreen(a, mac = '') {
  const scope = a?.svcBot ? null : a?.scope;
  if (scope?.kind === 'solo') return { kind: 'homeAi.chat', params: { key: scope.key, ai: a.ai, name: approvalRoomName(a), cwd: a.cwd || '', mac: mac || '' } };
  return scope?.kind === 'room' ? { kind: 'channelAi.room', params: { roomId: Number(scope.roomId) } } : null;
}
/** 쌓인 화면(stack)에서 그 화면으로: 이미 있으면 거기까지 걷고, 없으면 위에 쌓아요(entry: 새 칸 만들기) */
export function stackTo(stack, to, entry) {
  const id = (v) => (v.kind === 'homeAi.chat' ? v.params?.key : Number(v.params?.roomId));
  const at = stack.findLastIndex((v) => v.kind === to.kind && id(v) === id(to));
  return at < 0 ? [...stack, entry(to.kind, to.params)] : stack.slice(0, at + 1);
}

/** 요청이 온 곳의 종류: 'channel' · 'dm' · 'task'(에이전트 작업) · 'room'(방 종류를 모름). Mac 이 보낸 dm 을 먼저, 그다음 이 폰의 방 목록(rooms)에서 찾고, 그래도 모르면 종류 없는 말을 써요. */
export function approvalPlace(a, rooms = []) {
  if (a?.scope?.kind !== 'room') return 'task';
  if (typeof a.dm === 'boolean') return a.dm ? 'dm' : 'channel';
  const r = (rooms || []).find((x) => x.id === Number(a.scope.roomId));
  return r ? (r.dm ? 'dm' : 'channel') : 'room';
}

/** 어디서 온 요청인지: 에이전트 작업은 "‘…’", 채널은 "‘…’ 채널", 다이렉트 메시지는 "○○ 님과의 다이렉트 메시지"(앞에 에이전트 이름을 붙여 한 줄로 씀) */
export function approvalWhere(a, rooms = []) {
  if (a?.svcBot) return [a.svcBot.botName, a.svcBot.where || (a.scope?.kind === 'room' ? approvalRoomName(a) : '')].filter(Boolean).join(' · ') || tNow('bots.serviceBot');
  const name = approvalRoomName(a);
  const place = approvalPlace(a, rooms);
  if (place === 'dm') {
    const r = rooms.find((x) => x.id === Number(a.scope.roomId));
    const who = r?.title || name;
    return who ? tNow('mobile.rooms.dmLabel', { title: who }) : tNow('mobile.aiState.placeDm');
  }
  if (place === 'channel') return name ? tNow('mobile.aiState.channelOf', { name }) : tNow('mobile.aiState.placeChannel');
  if (place === 'room') return roomPlace(null, name, '', tNow);
  return name ? `‘${name}’` : tNow('solo.agentTask');
}

/** 위쪽 알림 줄의 글: "Claude Code가 승인을 기다려요 (2건) · ‘대화 제목’"(Mac 띠와 같은 글. 길면 화면이 한 줄로 줄임) */
// here: 지금 보는 곳(방 번호 또는 'solo:<ai>:<작업 키>'). 주면 '다른 작업 N개가 …'(그곳은 빼고 셈, U-008·U-115), 없으면 '작업 N개가 …'.
export const approvalStripText = (list, here = null) => approvalBannerText((list || []).map(asMac), here);

// Mac 이 요약 끝에 붙이는 줄 수("… 바꿔요 (2줄).", 영어로 쓰는 Mac 은 "(1,234 lines).")는 빼요. 줄 수는 내용 칸 머리("쓸 내용 · 2줄")에 한 번만 보여요(G16).
export const approvalSummary = (a) => String(a?.summary || '').replace(/(?<!\s)\s*\(\d[\d,]*(?:줄| lines?)\)(?=\.?\s*$)/, '').trim(); // hangul-ok: strips the ko line count the Mac appends

/**
 * 내용 칸 머리의 줄 수: 실제로 쓸 본문 기준. Mac 은 Write 의 내용 앞에 "파일: 경로" 줄과 빈 줄을 붙여 보내고 lines 도 그것까지 세어,
 * 같은 시트 안에서 요약 "(2줄)"과 "쓸 내용 · 4줄"이 달랐어요. 머리 두 줄을 빼고 셉니다.
 */
export function approvalLines(a) {
  const text = String(a?.detail || '');
  const head = a?.headLines === 2 || /^파일: [^\n]*\n\n/.test(text) ? 2 : 0; // hangul-ok: legacy fallback (older Mac sends no headLines; the field is checked first)
  const all = Number(a?.lines) > 0 ? Number(a.lines) : text.split('\n').length;
  return Math.max(1, all - head);
}

/** 되묻는 질문의 답: 직접 쓴 글이 먼저, 없으면 고른 보기들(쉼표로) */
export function choiceAnswer(questions, picked = {}, typed = {}) {
  const out = {};
  for (const q of questions || []) {
    const v = String(typed[q.id] || '').trim() || (picked[q.id] || []).join(', ');
    if (!v) return null;
    out[q.id] = v;
  }
  return out;
}

/** 길게 보이는 내용인지(처음에는 접어 둠) */
export const FOLD_LINES = 14;
export const isLong = (text) => String(text || '').split('\n').length > FOLD_LINES || String(text || '').length > 1600;

// 카드에서 바로 허용할 수 있는 종류의 요청인지: 한 번에 답할 수 있는 도구 요청. 카드에 접히거나 잘린 것이 하나라도 있으면(ApprovalCard hides·cut) 단추가 [끝까지 보기]로 바뀌어 시트에서 확정해요.
// 질문 조사·폴더 밖이라는 경고는 카드에 글로 보여요. 다 보이는데도 [끝까지 보기]를 붙이지 않아요.
export const directAllow = (a) => !!a && a.canRespond && a.kind === 'tool' && a.tool !== 'ExitPlanMode' && !nothingToShow(a);
// 카드 한 줄 미리보기: 명령은 "$ 첫 줄", 그 밖은 요약(없으면 내용 첫 줄)
export function approvalPreview(a) {
  const first = String(a?.detail || '').split('\n').find((l) => l.trim()) || '';
  if (a?.tool === 'Bash' || a?.act === 'command') return first ? `$ ${first.trim()}` : '';
  if (a?.kind === 'plan') return first.replace(/^#+\s*/, '').trim();
  if (a?.svcBot?.pcWork) return plainPreview(first).trim(); // 봇이 쓴 할 일: 꾸밈 표시(별표·샵)를 걷어요
  return approvalSummary(a) || first.trim();
}


/** 작업 줄을 누르면 가는 화면 [이름, 값]: 채널 작업 공간으로 옮긴 작업은 그 채널의 작업 공간, 그 밖은 작업 화면 */
export const taskPlace = (r) => (r.channel?.roomId ? ['channelAi.room', { roomId: r.channel.roomId }] : ['homeAi.chat', { key: r.key, ai: r.ai, name: r.name, cwd: r.cwd, mac: r.mac }]);

/** 카드 요약: 줄이 12줄을 넘는 요청은 Mac 이 준 요약 대신 고정 글(카드에 보이지 않는 부분이 있어 내용 시트에서 확인) */
export const CARD_LINES = 12;
export const approvalCardSummary = (a) => (approvalLines(a) > CARD_LINES ? tNow('mobile.aiState.longCard', { n: approvalLines(a) }) : approvalSummary(a));

const seated = new WeakMap(); // 줄마다 한 번만(같은 줄이면 같은 객체라 다시 그리지 않아요)
/** 답 줄의 질문(questions)을 물은 자리의 조각에 넣어요(순수): 카드가 Mac 처럼 답보다 앞, 묻던 자리에 보여요. 자리를 모르는 것만 questions 에 남겨요. */
export function seatQuestions(entries) {
  return (entries || []).map((e) => {
    if (!e?.questions?.length || !e.parts?.length) return e;
    if (!seated.has(e)) {
      const left = new Map(e.questions.map((q) => [String(q.id).slice(0, 80), q]));
      const parts = e.parts.map((p) => {
        const q = p.kind === 'question' && p.ref ? left.get(p.ref) : null;
        if (!q) return p;
        left.delete(p.ref);
        return { ...q, id: p.id };
      });
      seated.set(e, { ...e, parts, questions: [...left.values()] });
    }
    return seated.get(e);
  });
}
