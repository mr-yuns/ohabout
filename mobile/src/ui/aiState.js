// 홈 대화(내 AI)·채널 AI 화면이 함께 쓰는 계산(React 없이, 시험에서 바로 부름). 계약은 docs/remote-ai.md.
//   · 범위(scope)마다 같은 모양의 요청 묶음(scopeApi): 보기 시작·그만 보기·지난 기록·보내기·멈추기
//   · 기록 줄 합치기(id 로), 진행 조각에서 글·도구 한 줄 만들기, 승인 요청의 제목·까닭 글
//   · 폰에서 보내는 작은 그림(128KB) 확인
import { approvalBannerText, approvalsHere, approvalQuestion as sharedQuestion, approvalRoomName as sharedRoomName, approvalSubject as sharedSubject, nestParts, runSummary } from '@app/lib/aiParts.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { agentLabel } from '@app/lib/format.js';
import { roomPlace } from '@core/roomTerms.mjs';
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
      history: (cursor) => remote.solo.history(key, cursor),
      send: (text, o) => remote.solo.send(key, text, o),
      stop: () => remote.solo.stop(key),
      stopTask: (taskId) => remote.tasks.stop(scope, taskId),
      limitAction: (action) => remote.wait.action(scope, action),
      steerQueued: (id) => remote.queue.steer(scope, id),
    };
  }
  const roomId = Number(scope.roomId);
  return {
    watch: () => remote.room.watch(roomId),
    unwatch: () => remote.room.unwatch(roomId),
    history: (cursor) => remote.room.log(roomId, cursor),
    send: (text, o) => remote.room.ask(roomId, text, o),
    stop: () => remote.room.stop(roomId),
    stopTask: (taskId) => remote.tasks.stop(scope, taskId),
    limitAction: (action) => remote.wait.action(scope, action),
    steerQueued: (id) => remote.queue.steer(scope, id),
  };
}

const SHOWN = new Set(['me', 'ai', 'error', 'session', 'shell']);
const okEntry = (e) => e && typeof e === 'object' && typeof e.id === 'string' && e.id && SHOWN.has(e.type);

/**
 * 기록 줄 합치기: 같은 id 는 한 줄로(뒤에 온 것이 이김), 처음 보는 줄은 before 면 앞에, 아니면 뒤에 붙입니다.
 * 홈 대화를 열 때 solo.history 의 쪽(위)과 watch 의 recent(아래)가 겹치면 Mac 화면처럼 id 로 합칩니다.
 */
export function mergeEntries(list, add, { before = false } = {}) {
  const fresh = (Array.isArray(add) ? add : []).filter(okEntry);
  if (!fresh.length) return list;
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

/**
 * Mac이 기록에 남긴 내 말(me)이 오면, 폰이 먼저 그려 둔 같은 글의 '보내는 중' 줄을 그 줄로 바꿉니다(없으면 뒤에 붙임).
 */
export function settleMine(list, entry) {
  if (entry?.type === 'me') {
    const i = list.findIndex((e) => e.local && e.text === entry.text);
    if (i >= 0) return list.map((e, j) => (j === i ? entry : e));
  }
  return mergeEntries(list, [entry]);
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
 * Mac 이 알려 준 고를 수 있는 작업 폴더(remote.info 의 defaultFolder·folders, Mac 에서 이미 확인한 것만) → [{ value, label }].
 * 기본 작업 폴더는 ''(Mac 이 그때의 기본 폴더로 풀어요). 새 대화 시트와 작업 공간의 폴더 고르기가 같이 써요.
 */
export function folderOptions(info) {
  const opts = [];
  // level: Mac 이 알려 준 위험 수준(folderLevels, ok 가 아닌 것만 옴, 3b 검토 G1). 작업 공간 폴더 고르기는 warn 폴더를 고를 수 없게 보여요.
  const level = (f) => (info?.folderLevels && typeof info.folderLevels[f] === 'string' ? info.folderLevels[f] : 'ok');
  if (info?.defaultFolder) opts.push({ value: '', label: tNow('mobile.aiState.defaultSuffix', { name: folderName(info.defaultFolder) }), level: level(info.defaultFolder) });
  for (const f of info?.folders || []) if (f !== info.defaultFolder) opts.push({ value: f, label: folderName(f), level: level(f) });
  return opts;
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
 * → { add: File[], problem: '' | 까닭 }
 */
export function fileProblems(picked, have, limits, haveBytes = 0) {
  const add = [];
  let problem = '';
  const mb = Math.floor(limits.size / 1024 / 1024);
  let bytes = haveBytes;
  for (const f of picked) {
    if (!f) continue;
    if (f.size > limits.size) { problem ||= tNow('mobile.aiParts.fileTooBig', { mb, name: f.name || '' }); continue; }
    if (!f.size) continue; // 빈 파일은 Mac 이 받지 않아요
    if (have + add.length >= limits.count) { problem ||= tNow('main.app.filesAtOnce', { max: limits.count }); break; }
    // 모두 합친 크기(Mac 이 받아 두는 상한 info.attach.total, 감사 P2-5): 넘는 파일은 빼고 Mac 과 같은 글로 알려요
    if (limits.total && bytes + f.size > limits.total) { problem ||= tNow('main.remoteAi.filesTotalTooBig', { mb: Math.floor(limits.total / 1024 / 1024) }); continue; }
    bytes += f.size;
    add.push(f);
  }
  return { add, problem };
}

/** Mac 이 알려 준 첨부 한도(info.attach): 파일 하나 size, 한 번에 count 개, 받아 두는 전체 total. 옛 Mac(없음)이면 null(그림 한 장) */
export function attachLimits(info) {
  const a = info?.attach;
  if (!(a && Number.isSafeInteger(a.size) && a.size > 0 && Number.isSafeInteger(a.count) && a.count > 0)) return null;
  // total: 한 번에 보낼 파일 전체 크기(Mac 의 받아 두는 상한, 감사 P2-5). 알려 주지 않은 Mac 은 확인하지 않아요
  return { size: a.size, count: a.count, ...(Number.isSafeInteger(a.total) && a.total > 0 ? { total: a.total } : {}) };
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

/**
 * 다른 Mac 을 골라 첨부를 비울 때 실패 줄의 이어 둔 내용(links: 표 → { list, … })도 정리해요: 파일이 있던 줄은 지워
 * [다시 보내기]가 파일을 말없이 빼고 글만 보내지 않게 해요(누르면 입력칸에서 다시 보내라고 알림). 글·그림만 있던 줄은 그대로 둬요.
 */
export function forgetMacFiles(links) {
  for (const [tag, c] of links) if (c?.list?.length) links.delete(tag);
  return links;
}

/** 입력칸의 파일을 비울 때: 이 첨부가 가리키는 Mac 이 실제로 바뀌었거나(owner → sid), 그 Mac 이 여러 파일을 받지 않을 때. Mac 이 잠깐 없으면('') 그대로 */
export function attachReset(owner, sid, limits) {
  if (!sid) return false;
  return (!!owner && owner !== sid) || !limits;
}

/** 붙여 둔 그림이 있으면 파일 하나 자리를 그림 몫으로 빼요(Mac 이 files 와 그림을 함께 세어, 다 올린 뒤 거절되지 않게) */
export const fileRoom = (limits, hasImage) => (limits && hasImage ? { ...limits, count: Math.max(0, limits.count - 1) } : limits);

/** 다시 시도 메모(Mac 이 받은 첨부 번호·묶음 번호): 같은 Mac 이면 그대로, 다른 Mac 이면 새로(옛 Mac 의 번호로 헛되이 보내지 않게) */
export const uploadMemo = (memo, sid) => (memo && memo.sid === sid ? memo : { sid, batch: newBatch(), ids: new Map() });

/**
 * 보낼 첨부 인자(입력칸으로 보내기·실패 줄의 [다시 보내기]가 같이 씀). list: 입력칸 파일 타일 [{ key, name, blob, image }], img: 그림 한 장 { name, bytes }.
 * 파일이 없으면 옛 모양의 그림 한 장(또는 null). 파일은 Mac 이 이미 받은 번호를 id 로 실어 다시 올리지 않고, 같은 묶음 번호를 써요. 새로 받은 번호는 memo 에 적어요.
 */
export function attachArg({ list = [], img = null, memo = null, onProgress } = {}) {
  const picture = img ? { name: img.name, bytes: img.bytes } : null;
  if (!list.length) return picture;
  const onUploaded = (i, id) => { if (list[i]) memo.ids.set(list[i].key, id); };
  return {
    files: list.map((x) => ({ name: x.name, blob: x.blob, image: x.image, ...(memo.ids.has(x.key) ? { id: memo.ids.get(x.key) } : {}) })),
    ...(onProgress ? { onProgress } : {}), onUploaded, batch: memo.batch, ...(picture ? { image: picture } : {}),
  };
}

/**
 * 보내기가 성공한 뒤 입력칸에 남길 것: 보낸 그대로 남은 글·그림은 비우고(실패 뒤 되채운 것을 실패 줄로 다시 보냈을 때 같은 말이 또 가지 않게),
 * 그사이 새로 쓴 글·바꾼 그림은 둬요. 보낸 파일 타일(key)은 뺄 목록. now: { text, image }, sent: { typed, img, list }
 */
export function afterSent(now, sent) {
  return {
    text: now.text === sent.typed ? '' : now.text,
    image: now.image && sent.img && now.image.bytes === sent.img.bytes ? null : now.image,
    remove: sent.list.map((f) => f.key),
  };
}

/** 실패 줄의 [다시 보내기]를 입력칸이 받을 수 있는지: 이어 둔 내용이 없으면 'none', 보내는 중이면 'busy'(줄을 지우지도 보내지도 않음), 아니면 'send' */
export const resendStatus = (link, sending) => (!link ? 'none' : sending ? 'busy' : 'send');

/**
 * 실패 줄의 [다시 보내기]를 누른 뒤 할 일. tag: 그 줄의 표(입력칸이 보낸 줄), status: 입력칸 resend 의 답(입력칸이 없으면 undefined).
 * 'plain' 글만 다시(표 없는 옛 줄) · 'done' 입력칸이 글·그림·파일을 함께 보냄 · 'busy' 보내는 중이라 기다림 · 'later' 입력칸이 없음(작업 공간 열기 등) · 'missing' 이어 둔 내용 없음.
 * 표 있는 줄은 글만 보내지 않아요(파일이 말없이 빠지지 않게).
 */
export function retryAction(tag, status) {
  if (!tag) return 'plain';
  if (status === 'send') return 'done';
  if (status === 'busy') return 'busy';
  return status === 'none' ? 'missing' : 'later';
}

/** 칸으로 보내는 내용(c)이 실패 줄에 이어 둔 내용(link)을 대신하는지: 같은 글이거나 같은 파일·같은 그림을 함께 보내면(그 줄을 지워 두 번 가지 않게) */
export function replacesLink(link, c) {
  return c.typed === link.typed || c.list.some((f) => link.list.some((x) => x.key === f.key)) || (!!c.img && !!link.img && c.img.bytes === link.img.bytes);
}

// ---------- 승인

const MAC_ONLY = { off: 'mobile.aiState.macOnlyOff', form: 'mobile.aiState.macOnlyForm', long: 'mobile.aiState.macOnlyLong' };
export const macOnlyText = (why) => tNow(MAC_ONLY[why] || 'mobile.aiState.macOnlyDefault');

const TOOL_KEY = { Bash: 'bash', Edit: 'edit', MultiEdit: 'edit', Write: 'write', NotebookEdit: 'notebook', Read: 'read', Grep: 'grep', Glob: 'glob', WebFetch: 'webFetch', WebSearch: 'webSearch', ExitPlanMode: 'exitPlan' };
export const toolName = (tool) => (TOOL_KEY[tool] ? `${tNow(`chat.approval.tools.${TOOL_KEY[tool]}`)} (${tool})` : tool || tNow('ai.parts.tool'));
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

// ---------- 승인 제목·주어·알림 줄: Mac 과 같은 공용 함수(@app/lib/aiParts.js)를 씁니다(두 앱 공통 승인 표, 최종 검토 B4).
// 폰이 받는 요청은 범위(scope)로 어디서 왔는지 알려 주므로, 공용 함수가 읽는 Mac 모양(roomId: 'solo:<에이전트>:<키>' 또는 방 번호, choice·form)으로 옮겨 넘깁니다.
// 서비스 봇 확인은 폰에 오지 않아요(aiFeed.js ApprovalQueue 가 거름, 결정 D2).
const asMac = (a) => ({
  ...a,
  roomId: a?.scope?.kind === 'room' ? Number(a.scope.roomId) || 0 : `solo:${isAgentId(a?.ai) ? a.ai : ''}:${a?.scope?.key || ''}`,
  choice: a?.kind === 'choice', form: a?.kind === 'form',
});

/** 승인 요청의 주어: 에이전트 대화는 "Claude Code가", 대화방의 내 AI 는 "내 AI가" */
export const approvalSubject = (a) => sharedSubject(asMac(a));

/** 승인 시트·대화 안 카드·목록 줄의 제목(질문형, Mac 과 같은 글) */
export const approvalQuestion = (a) => sharedQuestion(asMac(a));

/** 승인 요청의 제목과 내용 칸 이름 */
export function approvalTitle(a) {
  const title = approvalQuestion(a);
  if (a?.kind === 'flowForeign') return { title, label: tNow(a.flow?.handoff ? 'mobile.aiState.handoffReq' : 'chat.markdown.todo') }; // 넘기기 차례(3b)는 같은 카드에 이름 줄만 다름
  if (a?.kind === 'plan') return { title, label: tNow('mobile.aiState.plan') };
  if (a?.kind === 'choice' || a?.kind === 'form') return { title, label: '' };
  // Claude 는 도구 이름(Bash·Edit…)으로, Codex·ACP 에이전트는 Mac 이 알려 준 종류(act: command·file)로 알아봅니다.
  if (a?.tool === 'Bash' || a?.act === 'command') return { title, label: tNow('chat.approval.runCmd') };
  if (a?.tool === 'Write') return { title, label: a.diff ? tNow('mobile.aiState.diffLabel') : tNow('chat.approval.writeContent') };
  if (a?.act === 'file' || FILE_TOOLS.has(a?.tool)) return { title, label: a.diff ? tNow('mobile.aiState.diffLabel') : tNow('chat.approval.changes') };
  return { title, label: tNow('chat.approval.sendContent') };
}

/** 요청이 온 대화의 이름("에이전트 · " 머리와 이름에 섞인 경로는 뗌, Mac 과 같은 규칙) */
export const approvalRoomName = (a) => sharedRoomName(a);

/** 요청이 온 곳의 종류: 'channel' · 'dm' · 'task'(에이전트 작업) · 'room'(방 종류를 모름). Mac 이 보낸 dm 을 먼저, 그다음 이 폰의 방 목록(rooms)에서 찾고, 그래도 모르면 종류 없는 말을 써요. */
export function approvalPlace(a, rooms = []) {
  if (a?.scope?.kind !== 'room') return 'task';
  if (typeof a.dm === 'boolean') return a.dm ? 'dm' : 'channel';
  const r = (rooms || []).find((x) => x.id === Number(a.scope.roomId));
  return r ? (r.dm ? 'dm' : 'channel') : 'room';
}

/** 어디서 온 요청인지: 에이전트 작업은 "‘…’", 채널은 "‘…’ 채널", 다이렉트 메시지는 "○○ 님과의 다이렉트 메시지"(앞에 에이전트 이름을 붙여 한 줄로 씀) */
export function approvalWhere(a, rooms = []) {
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

// Mac 이 요약 끝에 붙이는 줄 수("… 바꿔요 (2줄).")는 빼요. 줄 수는 내용 칸 머리("쓸 내용 · 2줄")에 한 번만 보여요(G16).
export const approvalSummary = (a) => String(a?.summary || '').replace(/\s*\(\d+줄\)(?=\.?\s*$)/, '').trim(); // hangul-ok: strips the ko line count the Mac appends (Mac text is translated in Phase 4)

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

// 카드에서 바로 허용해도 되는 요청: 한 번에 답할 수 있는 도구 요청 가운데 질문 조사·폴더 밖·긴 내용이 아닌 것. 그 밖은 [허용]이 내용 시트를 열어 거기서 확정해요.
export const directAllow = (a) => !!a && a.canRespond && a.kind === 'tool' && a.tool !== 'ExitPlanMode' && a.context?.kind !== 'question' && !a.outside && !isLong(a.detail);
// 카드 한 줄 미리보기: 명령은 "$ 첫 줄", 그 밖은 요약(없으면 내용 첫 줄)
export function approvalPreview(a) {
  const first = String(a?.detail || '').split('\n').find((l) => l.trim()) || '';
  if (a?.tool === 'Bash' || a?.act === 'command') return first ? `$ ${first.trim()}` : '';
  if (a?.kind === 'plan') return first.replace(/^#+\s*/, '').trim();
  return approvalSummary(a) || first.trim();
}


/**
 * 위쪽 승인 띠가 알릴 요청(r3 D4, Mac approvalsHere 와 같은 규칙): 지금 보는 방·작업(here)의 요청만.
 * 다른 방·작업의 요청은 종·탭 배지·홈이 알려요. 지금 보는 작업 화면은 그 작업의 승인 카드가 입력칸 위에 있어 띠에서 빼요(topKey).
 * 비면 띠를 숨기고, 누르면 첫 요청을 열어요.
 */
export function stripApprovals(list, here = null, topKey = '') {
  const all = list || [];
  const shown = new Set(approvalsHere(all.map(asMac), here).map((a) => a.id));
  return all.filter((a) => shown.has(a.id) && !(topKey && a.scope?.kind === 'solo' && a.scope.key === topKey));
}

/** 카드 요약: 줄이 12줄을 넘는 요청은 Mac 이 준 요약 대신 고정 글(카드에 보이지 않는 부분이 있어 내용 시트에서 확인) */
export const CARD_LINES = 12;
export const approvalCardSummary = (a) => (approvalLines(a) > CARD_LINES ? tNow('mobile.aiState.longCard', { n: approvalLines(a) }) : approvalSummary(a));
