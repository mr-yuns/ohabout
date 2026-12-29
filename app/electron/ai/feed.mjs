// AI 가 일하는 동안 "내 AI" 창에 보여 줄 진행을 조각(part) 목록으로 모읍니다(이 Mac 에서만 보이고, 방으로는 보내지 않습니다).
// Claude·Codex 앱처럼 생각·도구 사용·고친 파일·할 일·답 글을 따로 그리고 접고 펼 수 있게, 글 하나가 아니라 구조로 넘깁니다.
//
// 조각 모양(모두 id 가 있고, 바뀔 때마다 새 객체로 바꿔 넘깁니다. 화면은 객체가 같으면 다시 그리지 않습니다):
//   { kind: 'thinking', text, startedAt, done, ms }                    생각(기본 접힘, 끝나면 "생각함 · N초")
//   { kind: 'tool', tool, label, target, group, input, output, status, sub }  도구 사용 한 건(status: running·done·error·denied·stopped)
//       path·line: 도구가 다룬 이 Mac 파일의 전체 경로와 줄(읽은 파일·본 이미지·만든 이미지, 눌러서 열기용) · url: 읽은 웹 주소
//       toolKind·toolName·located: ACP 에이전트가 알린 도구 종류(read·fetch·search·other 등)·도구 이름(name)·위치(locations)가 있었는지(ACP 도구에만 있음)
//       images: [{ ref, mime }] 도구 결과의 이미지(aiStore.mjs 에 보관한 참조, 화면이 ai:image 로 받음) · full: 잘린 출력 전체의 참조(전체 보기)
//       exit: 명령의 종료 코드 · ms: 걸린 시간
//   { kind: 'diff', file, added, removed, diff, status, sub, path?, created? }  고친 파일 하나(+/− 줄 수, 펼치면 diff). path: 파일의 전체 경로(열어 보기용, 이 Mac 의 기록에만), from: 지웠거나 이름을 바꾼 파일의 원래 전체 경로(이 Mac 의 기록에만), fids: path·from 을 견줄 값(pathCase.mjs fileKey, 적힌 글자와 다를 때만), same: 차례가 끝났을 때 처음과 같은 파일(undo.mjs mark), created: 새로 만든 파일
//   { kind: 'todo', items: [{ text, status }] }                         할 일 목록(하나만 두고 고쳐 씀)
//   { kind: 'text', text, keep? }                                       답 글(Markdown). keep: 끝난 차례에서도 접지 않음
//   { kind: 'approval', approvalId, tool, summary, state, expiresAt }   승인 대기(조정부가 넣음: pending·once·room·deny·stopped, 기한이 없어 expiresAt 은 null. timeout 은 옛 기록에만)
//       call: 그 요청을 낸 도구 호출의 번호(이 Mac 의 기록에만. 승인하면 그 도구 줄과 한 줄로 보임, src/lib/askRows.js) · site: 브라우저 도구가 물은 사이트 · app: 컴퓨터 사용이 물은 앱
//   { kind: 'notice', tone, text }                                      오류·중지·한도
//   { kind: 'question', title, questions, answers, state }              AI 가 사람에게 묻는 질문(Claude AskUserQuestion·Codex 사용자 입력 요청·ACP 입력 요청).
//       questions: [{ id, header, question, multi, options: [{ label, description, preview? }] }], answers: { 질문 id: 글 | 글[] } | null,
//       state: asking(답 기다림) · answered · skipped(답하지 않음·거절) · stopped. 실시간 답하기는 승인 줄의 선택 카드가 맡고, 이 조각은 읽기 전용 기록입니다.
//   parent: 보조 AI(Task/Agent, Codex 의 협업 에이전트) 안에서 한 일이면 그 보조 AI 칸의 id. 화면은 그 칸을 펼치면 아래에 묶어 보입니다.
//   보조 AI 칸에는 note(진행 요약)·stats({ tokens, tools, ms })가 붙을 수 있습니다.
//   모든 도구 칸에는 시작 시각 startedAt 이 붙습니다(도는 동안 경과 표시). 보조 AI 칸과 백그라운드 명령(bg: Claude 의 run_in_background)에는 실행부가 알려 준 작업 상태
//   task({ id, state: running·completed·failed·stopped, endedAt? })가 붙습니다(세션 정보 칸의 백그라운드 작업).
import { isAbsolute } from 'node:path';
import { keepText } from './aiStore.mjs';
import { hideTyped } from './elicit.mjs';
import { blockerIn, isBlocker } from './denyText.mjs';
import { fileKey } from '../pathCase.mjs';
import { t as tr } from '../../core/i18n/index.mjs';

export const OUTPUT_HEAD = 2000; // 도구 결과(명령 출력 등)는 앞뒤 일부만 둡니다.
export const OUTPUT_TAIL = 2000;
export const DIFF_LINES = 400; // 고친 내용은 이만큼까지 둡니다(전체는 승인 창과 파일에서 봅니다).
const INPUT_MAX = 4000;
const one = (text, max = 120) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const STATUS = { completed: 'done', inProgress: 'running', in_progress: 'running', failed: 'error', declined: 'denied' };
const REFS_MAX = 30; // 답 하나에 다는 참고 자료의 수
const IMAGES_MAX = 8; // 도구 칸 하나에 다는 이미지 수
const IMAGE_REF = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/;
/** 이미지 참조 목록을 한 모양으로(순수 함수): aiStore 참조 모양만, 8개까지 */
export const cleanImages = (list) => (Array.isArray(list) ? list : []).filter((x) => x && IMAGE_REF.test(String(x.ref || ''))).slice(0, IMAGES_MAX).map((x) => ({ ref: x.ref, ...(typeof x.mime === 'string' ? { mime: x.mime.slice(0, 40) } : {}) }));
// 도구가 다룬 파일: 이 Mac 의 전체 경로만(상대 경로·제어 글자는 버림)
// 도구 입력에 늦게 온 입력을 합칩니다. 같은 입력이 자라난 것(앞 입력의 칸을 모두 같은 값으로 가진 JSON)이면 바꾸고,
// 다르면 덧붙이되 길이가 넘치면 앞 입력을 줄여 새 입력은 늘 남깁니다(출력이 늦은 입력을 되풀이한 문장을 근거로 쓰지 않게).
const jsonObject = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
function mergeInput(old, add) {
  if (!add || old.includes(add)) return old;
  if (!old || add.includes(old)) return add.slice(0, INPUT_MAX);
  const before = jsonObject(old);
  const after = jsonObject(add);
  if (before && after && Object.entries(before).every(([k, v]) => k in after && JSON.stringify(after[k]) === JSON.stringify(v))) return add.slice(0, INPUT_MAX);
  if (add.length >= INPUT_MAX) return add.slice(0, INPUT_MAX);
  return `${old.slice(0, INPUT_MAX - add.length - 1)}\n${add}`;
}
const fileOf = (path, line) => {
  const p = String(path || '');
  if (!p.startsWith('/') || p.length > 2000 || /[\u0000-\u001f]/.test(p)) return {};
  const n = Number(line);
  return { path: p, ...(Number.isInteger(n) && n > 0 ? { line: n } : {}) };
};
const QUESTION_STATE = { done: 'answered', completed: 'answered', denied: 'skipped', declined: 'skipped', error: 'skipped', failed: 'skipped', stopped: 'stopped' };

/** 질문 목록을 한 모양으로(순수 함수): 20개·보기 50개까지(입력 요청의 칸과 같음), 글은 자름. 질문 글이 없는 것은 뺍니다. */
export function cleanQuestions(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((q) => ({
    id: String(q?.id ?? q?.question ?? '').slice(0, 2000), header: one(q?.header, 60), question: String(q?.question ?? '').slice(0, 2000), multi: !!(q?.multi ?? q?.multiSelect),
    options: (Array.isArray(q?.options) ? q.options : []).slice(0, 50).map((o) => ({ label: one(o?.label, 200), ...(one(o?.description, 500) ? { description: one(o?.description, 500) } : {}), ...(typeof o?.preview === 'string' && o.preview.trim() ? { preview: o.preview.slice(0, 4000) } : {}) })).filter((o) => o.label),
  })).filter((q) => q.id && q.question.trim());
}
/** 답 모양을 맞춥니다(순수 함수): { 질문 id: 글 | 글[] } 만. */
export function cleanAnswers(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [k, v] of Object.entries(raw).slice(0, 20)) {
    if (Array.isArray(v)) out[String(k).slice(0, 2000)] = v.slice(0, 20).map((x) => String(x ?? '').slice(0, 2000));
    else if (v !== undefined && v !== null) out[String(k).slice(0, 2000)] = String(v).slice(0, 4000);
  }
  return out;
}

// 끝의 줄바꿈이 만든 빈 줄 하나는 빼고, 중간의 빈 줄은 둡니다("// 주석\n" 한 줄을 바꿨는데 +2 −2 로 세던 것을 바로잡음, 실제 Claude 로 확인).
// 글이 없으면 0줄, 줄바꿈뿐인 글은 빈 줄 하나예요(git 과 같음).
const textLines = (t) => { const a = String(t ?? '').replace(/\r\n/g, '\n').split('\n'); if (a.at(-1) === '') a.pop(); return a; };
export const DIFF_CONTEXT = 3; // 바뀐 줄 앞뒤로 보일 같은 줄 수(git·Claude Code·Codex 앱과 같음)
const LCS_MAX = 4e6; // 견줄 줄 수의 곱이 이보다 크면(아주 긴 파일) 가운데를 통째로 지우고 넣은 것으로 봅니다.

/**
 * 두 글의 줄 단위 차이(순수 함수): 같은 앞뒤를 떼고 가운데를 최장 공통 부분열로 맞춰, 바뀐 곳마다 앞뒤 context 줄을 붙인 묶음(hunk)으로 냅니다.
 * numbers: 줄 번호가 실제 파일의 번호일 때(파일 전체를 견줌) 묶음 머리를 "@@ -3,7 +3,8 @@" 로, 아니면(고친 조각만 견줌) 건너뛴 곳에만 "@@" 한 줄.
 * startOld·startNew: 견준 글의 첫 줄 번호(실제 파일 안의 자리를 알 때)
 */
export function lineDiff(oldText, newText, { context = DIFF_CONTEXT, numbers = false, startOld = 1, startNew = 1 } = {}) {
  const a = textLines(oldText);
  const b = textLines(newText);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const A = a.slice(s, a.length - e);
  const B = b.slice(s, b.length - e);
  const ops = a.slice(0, s).map((l) => [' ', l]);
  if (A.length && B.length && A.length * B.length <= LCS_MAX) {
    const m = B.length;
    const L = new Uint32Array((A.length + 1) * (m + 1));
    for (let i = A.length - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * (m + 1) + j] = A[i] === B[j] ? L[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(L[(i + 1) * (m + 1) + j], L[i * (m + 1) + j + 1]);
    let i = 0;
    let j = 0;
    while (i < A.length || j < m) {
      if (i < A.length && j < m && A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; } else if (j >= m || (i < A.length && L[(i + 1) * (m + 1) + j] >= L[i * (m + 1) + j + 1])) ops.push(['-', A[i++]]);
      else ops.push(['+', B[j++]]);
    }
  } else {
    for (const l of A) ops.push(['-', l]);
    for (const l of B) ops.push(['+', l]);
  }
  for (const l of a.slice(a.length - e)) ops.push([' ', l]);
  // 줄마다 그 줄의 옛·새 번호
  const at = [];
  let o = startOld;
  let n = startNew;
  for (const [k] of ops) { at.push([o, n]); if (k !== '+') o++; if (k !== '-') n++; }
  const changed = ops.map((x, i) => (x[0] === ' ' ? -1 : i)).filter((i) => i >= 0);
  if (!changed.length) return '';
  const out = [];
  let i = 0;
  while (i < changed.length) {
    let j = i;
    while (j + 1 < changed.length && changed[j + 1] - changed[j] <= context * 2 + 1) j++;
    const from = Math.max(0, changed[i] - context);
    const to = Math.min(ops.length - 1, changed[j] + context);
    const body = ops.slice(from, to + 1);
    if (numbers) {
      const ol = body.filter((x) => x[0] !== '+').length;
      const nl = body.filter((x) => x[0] !== '-').length;
      out.push(`@@ -${ol ? at[from][0] : at[from][0] - 1},${ol} +${nl ? at[from][1] : at[from][1] - 1},${nl} @@`);
    } else if (from > 0) out.push('@@');
    for (const [k, l] of body) out.push(`${k}${l}`);
    i = j + 1;
  }
  return out.join('\n');
}

// 지우는 줄(-)·넣는 줄(+)·같은 줄(공백)로 된 diff 글을 만듭니다(고친 조각을 견줌. 줄 번호는 모름).
export function diffBlock(oldText, newText) {
  return lineDiff(oldText, newText);
}

/** Claude 의 structuredPatch([{ oldStart, oldLines, newStart, newLines, lines }]) → 줄 번호 머리가 달린 diff 글. 모양이 맞지 않으면 ''. */
export function patchText(hunks) {
  if (!Array.isArray(hunks) || !hunks.length) return '';
  const out = [];
  for (const h of hunks.slice(0, 200)) {
    if (!h || !Array.isArray(h.lines) || ![h.oldStart, h.oldLines, h.newStart, h.newLines].every(Number.isFinite)) return '';
    out.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
    for (const l of h.lines) if (typeof l === 'string' && !l.startsWith('\\')) out.push(/^[ +-]/.test(l) ? l : ` ${l}`);
  }
  return out.join('\n');
}

// 터미널 색·커서 제어 글자(ANSI)를 뺍니다(명령 출력에 섞여 [31m 같은 글자로 보이던 것).
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]|\u009b[0-9;?]*[ -/]*[@-~]/g;
export const stripAnsi = (text) => String(text ?? '').replace(ANSI, '');

// diff 글에서 머리줄(diff --git, index, 묶음 앞의 ---·+++)을 빼고, 넣은 줄·지운 줄 수를 셉니다. 너무 길면 앞부분만 둡니다.
// 머리줄은 줄 번호가 달린 묶음(@@ -1,2 +1,3 @@)이 있는 diff 의 묶음 밖에서만 뺍니다. 묶음 안·우리가 만든 diff 의 "---…" 줄은
// 지운 줄이라 그대로 둡니다(마크다운 구분선 "---" 이나 SQL 주석 "-- …" 을 지운 줄이 사라지던 것).
export function diffStats(text) {
  const t = String(text ?? '');
  const unified = /^@@ -\d/m.test(t);
  let hunk = false;
  const lines = t.split('\n').filter((l) => {
    if (/^\\ No newline/.test(l)) return false;
    if (!unified) return true;
    if (l.startsWith('@@')) { hunk = true; return true; }
    if (/^diff --git /.test(l)) { hunk = false; return false; }
    return hunk || !/^(---|\+\+\+|index |diff |new file mode|deleted file mode|similarity |rename |old mode|new mode)/.test(l);
  });
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.startsWith('+')) added++;
    else if (l.startsWith('-')) removed++;
  }
  const more = lines.length - DIFF_LINES;
  return { added, removed, diff: (more > 0 ? [...lines.slice(0, DIFF_LINES), tr('agents.feed.moreLines', { n: more })] : lines).join('\n') };
}

// 출력 앞뒤만 남깁니다. 가운데를 덜어 냈으면 몇 글자를 뺐는지 적습니다.
export function clipOutput(text, head = OUTPUT_HEAD, tail = OUTPUT_TAIL) {
  const s = String(text ?? '');
  if (s.length <= head + tail) return s;
  return `${s.slice(0, head)}\n${tr('agents.feed.charsOmitted', { n: s.length - head - tail })}\n${s.slice(-tail)}`;
}

/**
 * 진행 조각을 모읍니다. onPart(part) 는 조각이 생기거나 바뀔 때마다 그 조각(새 객체)을 받습니다.
 * now: 시험에서 시각을 바꿔 끼울 자리
 * persist: 도구 결과 이미지·긴 출력 전체를 디스크에 보관할지(aiStore.mjs). 남의 글이 실리는 실행(기록 없는 대화·질문 조사·흐름 작업 등)은 false 로
 * 넘겨 이번 실행 동안 메모리에만 둡니다. 실행부가 이미지를 보관할 때도 이 값(feed.persist)을 씁니다.
 */
// 보조 에이전트 줄이 가리키는 그 에이전트의 대화(Codex 자식 스레드 번호): 상세 창이 그 대화를 읽어요(설계 agent-activity P4).
const threadOf = (thread) => (typeof thread === 'string' && /^[\w.:-]{1,120}$/.test(thread) ? { thread } : {});

export function liveFeed(onPart, { now = Date.now, persist = true } = {}) {
  const parts = [];
  const at = new Map(); // id → 자리
  const outs = new Map(); // 도구 id → { head, tail, cut } (출력이 길 때 앞뒤만 들고 있음)
  let open = -1; // 이어 쓰는 중인 글·생각 조각의 자리
  let seq = 0;
  const nid = (p) => `${p}${++seq}`;
  const set = (i, patch) => {
    parts[i] = { ...parts[i], ...patch };
    onPart?.(parts[i]);
    return parts[i];
  };
  const push = (part) => {
    parts.push(part);
    at.set(part.id, parts.length - 1);
    onPart?.(part);
    return parts.length - 1;
  };
  const close = () => {
    if (open < 0) return;
    const p = parts[open];
    if (p.kind === 'thinking' && !p.done) set(open, { done: true, ms: Math.max(0, now() - p.startedAt) });
    open = -1;
  };
  const write = (kind, delta) => {
    if (!delta) return;
    if (open < 0 || parts[open].kind !== kind) {
      close();
      open = push(kind === 'thinking' ? { id: nid('k'), kind, text: '', startedAt: now(), done: false } : { id: nid('t'), kind, text: '' });
    }
    set(open, { text: parts[open].text + delta });
  };
  const byId = (id) => (at.has(id) ? at.get(id) : -1);
  const refs = []; // 참고 자료: AI 가 실제로 읽은 파일·웹 페이지와 찾아본 말
  const subOpen = new Map(); // 보조 AI 칸 id → 이어 쓰는 중인 그 보조 AI 의 글 조각 자리
  const textKeys = new Map(); // textAs 의 key → 그 글 조각 자리
  return {
    // 답·중간 설명 글의 조각을 이어 붙입니다.
    text(delta) { write('text', delta); },
    // 메시지 하나의 글을 통째로 바꿉니다(받은 글에서 앱 전용 표시를 걷어 낸 글, Codex). key 가 같으면 같은 조각을 고치고, 빈 글이면 새 조각을 만들지 않습니다.
    // keep: 끝난 차례에서도 접지 않을 글(aiParts.js staysOut)
    textAs(key, full, { keep = false } = {}) {
      const s = String(full ?? '');
      const i = textKeys.get(key);
      if (i !== undefined && parts[i]) { if (parts[i].text !== s) set(i, { text: s }); return; }
      if (!s) return;
      close();
      open = push({ id: nid('t'), kind: 'text', text: s, ...(keep ? { keep: true } : {}) });
      textKeys.set(key, open);
    },
    // 생각(추론) 글의 조각을 이어 붙입니다.
    thinking(delta) { write('thinking', delta); },
    // 생각 요약의 다음 부분: 같은 생각 칸 안에서 문단만 나눕니다.
    thinkingBreak() { if (open >= 0 && parts[open].kind === 'thinking' && parts[open].text) set(open, { text: `${parts[open].text}\n\n` }); },
    // 지금 쓰던 글·생각 덩어리를 닫습니다(다음 메시지, 다음 블록).
    part() { close(); },
    // 도구 사용 한 건을 시작합니다. id 는 AI 가 준 호출 번호입니다(결과가 오면 같은 번호로 끝냄).
    tool(id, { tool = '', label = '', target = '', group = 'other', input = '', sub = false, parent = '', bg = false, path = '', line = 0, url = '', toolKind = '', toolName = '', located = false, thread = '' } = {}) {
      if (!parent) close();
      const key = id || nid('u');
      if (byId(key) >= 0) return key;
      if (parent) subOpen.delete(parent);
      push({ id: key, kind: 'tool', tool, label: one(label, 60), target: one(target), group, input: String(input ?? '').slice(0, INPUT_MAX), output: '', status: 'running', sub: !!sub, ...(parent ? { parent: String(parent) } : {}), ...(bg ? { bg: true } : {}), startedAt: now(), ...fileOf(path, line), ...(/^https?:\/\//i.test(String(url || '')) ? { url: String(url).slice(0, 2000) } : {}), ...(toolKind ? { toolKind: String(toolKind) } : {}), ...(toolName ? { toolName: String(toolName) } : {}), ...(located ? { located: true } : {}), ...threadOf(thread) });
      return key;
    },
    // 도구 칸에 나중에 안 사실을 붙입니다(Codex 가 끝날 때 알려 준 이미지 경로, ACP 뒤 알림에서 온 종류·제목·입력·위치 등). 빈 값은 그대로 둡니다.
    // blocked: 무엇이 막았는지(denyText.mjs). null 이면 적어 둔 표시를 지워요(자동 검토가 다시 허용함)
    // input 은 바꾸지 않고 합칩니다: 처음 입력과 뒤 입력을 모두 남겨, 출력이 입력을 되풀이한 문장을 근거로 쓰지 않게 합니다(referenceDocuments.mjs).
    toolInfo(id, { path = '', line = 0, url = '', tool = '', label = '', target = '', group = '', input = '', toolKind = '', toolName = '', located = false, thread = '', blocked = '' } = {}) {
      const i = byId(id);
      if (i < 0) return;
      const old = String(parts[i].input || '');
      const merged = mergeInput(old, String(input || ''));
      const patch = { ...fileOf(path, line), ...(/^https?:\/\//i.test(String(url || '')) ? { url: String(url).slice(0, 2000) } : {}),
        ...(tool ? { tool } : {}), ...(label ? { label: one(label, 60) } : {}), ...(target ? { target: one(target) } : {}), ...(group ? { group } : {}),
        ...(merged !== old ? { input: merged } : {}), ...(toolKind ? { toolKind: String(toolKind) } : {}),
        ...(toolName ? { toolName: String(toolName) } : {}), ...(located ? { located: true } : {}), ...threadOf(thread), ...(isBlocker(blocked) ? { blocked } : blocked === null && parts[i].blocked ? { blocked: '' } : {}) };
      if (Object.keys(patch).length) set(i, patch);
    },
    // 실행부가 알려 준 작업(보조 AI·백그라운드 명령)의 상태를 그 도구 칸에 붙입니다. state: running·completed·failed·stopped
    // bg: 앞 차례가 끝난 뒤에도 돎(작업판이 상태를 알려 줌)
    // stop: 이 작업 하나만 멈출 수 있음(플랫폼이 멈추는 길을 알린 것만)
    task(toolId, { id = '', state = 'running', stop = false, bg = false } = {}) {
      const i = byId(toolId);
      if (i < 0) return;
      const cur = parts[i].task || {};
      const ended = state !== 'running';
      // 멈추거나 실패한 일을 다시 시켜 또 돌면 닫힌 칸도 다시 열어요: 도는 내내 "멈춤"·"실패"로 보이지 않고, 지난 실패의 까닭이 새 결과 자리에 남지 않게
      const again = !ended && !!cur.state && cur.state !== 'running' && ['stopped', 'error'].includes(parts[i].status);
      set(i, { ...(again ? { status: 'done', output: '', full: undefined, note: undefined } : {}), task: { id: String(id || cur.id || ''), state, ...(ended ? { endedAt: cur.endedAt || now() } : { ...(stop ? { stop: true } : {}), ...(bg ? { bg: true } : {}) }) }, ...(parts[i].startedAt ? {} : { startedAt: now() }) });
    },
    // 도구 결과(명령 출력)를 조금씩 받습니다. 앞뒤만 남깁니다.
    output(id, delta) {
      const i = byId(id);
      if (i < 0 || !delta) return;
      delta = stripAnsi(delta);
      const o = outs.get(id) || { head: '', tail: '', cut: 0 };
      if (o.head.length < OUTPUT_HEAD) {
        const room = OUTPUT_HEAD - o.head.length;
        o.head += delta.slice(0, room);
        delta = delta.slice(room);
      }
      if (delta) {
        const tail = o.tail + delta;
        o.cut += Math.max(0, tail.length - OUTPUT_TAIL);
        o.tail = tail.slice(-OUTPUT_TAIL);
      }
      outs.set(id, o);
      set(i, { output: o.cut ? `${o.head}\n${tr('agents.feed.charsOmitted', { n: o.cut })}\n${o.tail}` : o.head + o.tail });
    },
    // 사람에게 묻는 질문 칸(읽기 전용 기록). 끝낼 때는 toolDone 에 answers 를 함께 줍니다.
    // later: 차례가 끝난 뒤에도 답을 기다리는 질문(Codex 의 비동기 질문, codexAsk.mjs)
    question(id, { title = '', questions = [], parent = '', later = false } = {}) {
      const list = cleanQuestions(questions);
      if (!list.length) return '';
      if (!parent) close();
      const key = id || nid('q');
      if (byId(key) >= 0) return key;
      push({ id: key, kind: 'question', title: String(title || '').slice(0, 2000), questions: list, answers: null, state: 'asking', ...(later ? { later: true } : {}), ...(parent ? { parent: String(parent) } : {}) });
      return key;
    },
    // 지난 기록의 계획(승인 카드가 남지 않은 자리): 답한 뒤의 승인 조각과 같은 모양으로. 같은 번호면 고쳐 써요. 상태를 모르면 끝날 때 멈춘 것으로 닫혀요(finalParts)
    keptPlan(id, { tool = '', text = '', state = '' } = {}) {
      const i = byId(id), more = { ...planKeep(text), ...(state ? { state } : {}) };
      if (i >= 0) return void set(i, more);
      close();
      push({ id, kind: 'approval', tool, plan: true, summary: '', state: 'pending', ...more });
    },
    /** 답한 질문 칸을 다시 답을 기다리는 것으로(보내기 전에 그 답을 취소함) */
    askAgain(id) {
      const i = byId(id);
      if (i >= 0 && parts[i].kind === 'question') set(i, { state: 'asking', answers: null });
    },
    // 도구 사용을 끝냅니다. status: done·error·denied(또는 Codex 의 completed·failed·declined). output 을 주면 그것으로 바꿉니다.
    // 질문 칸이면 상태(answered·skipped·stopped)와 답(answers)을 붙입니다(출력은 싣지 않음).
    // images: [{ ref, mime }](aiStore.keepImage 의 결과) · exit: 종료 코드 · ms: 걸린 시간. 잘린 출력은 전체를 보관해 full 에 참조를 둡니다.
    // blocked: 사람이 아니라 앱·설정·훅이 막음(denyText.mjs blockedBy). 결과 글로도 알아보지만, 큰 기록은 결과를 줄여서 여기서 적어 둬요
    toolDone(id, { status = 'done', output, answers, masked = false, images, exit, ms, blocked = '' } = {}) {
      const i = byId(id);
      if (i < 0) return;
      if (parts[i].kind === 'question') {
        const got = masked ? cleanAnswers(answers) : hideTyped(parts[i].questions, cleanAnswers(answers)); // 직접 쓴 비밀 값은 기록에 남기지 않아요(masked: 부른 쪽이 이미 가림)
        const state = got && Object.keys(got).length ? 'answered' : QUESTION_STATE[status] || 'answered';
        return void set(i, { state: state === 'answered' && !got ? 'skipped' : state, answers: got });
      }
      const patch = { status: STATUS[status] || status };
      if (output !== undefined && output !== null) {
        const clean = stripAnsi(output);
        patch.output = clipOutput(clean);
        const full = patch.output !== clean ? keepText(clean, { persist }) : null;
        if (full) patch.full = full;
      }
      const pics = cleanImages(images);
      if (pics.length) patch.images = [...(parts[i].images || []), ...pics].filter((x, k, all) => all.findIndex((y) => y.ref === x.ref) === k).slice(0, IMAGES_MAX);
      if (Number.isInteger(exit)) patch.exit = exit;
      const by = isBlocker(blocked) ? blocked : patch.status === 'denied' ? blockerIn(output) : '';
      if (by) patch.blocked = by;
      if (Number.isFinite(ms) && ms > 0) patch.ms = Math.round(ms);
      set(i, patch);
    },
    // 할 일 목록: [{ text, status, doing?, owner? }] (status: pending · in_progress/inProgress · completed)
    // doing: 하는 중일 때의 말(Claude activeForm "…하는 중") · owner: 맡은 보조 에이전트의 이름. 플랫폼이 주는 것만 붙어요.
    plan(items) {
      const list = (items || []).filter((x) => one(x?.text)).slice(0, 30).map((x) => ({ text: one(x.text, 200), status: STATUS[x.status] === 'running' ? 'running' : x.status === 'completed' ? 'done' : 'pending', ...(one(x.doing) ? { doing: one(x.doing, 200) } : {}), ...(one(x.owner) ? { owner: one(x.owner, 80) } : {}) }));
      const i = byId('todo');
      if (i >= 0) return void set(i, { items: list });
      if (!list.length) return;
      close();
      push({ id: 'todo', kind: 'todo', items: list });
    },
    // 파일을 고친 내용. text 는 diffBlock() 의 결과나 unified diff 글입니다. sub: 보조 AI 가 고친 것(바뀐 글 없이 이름과 줄 수만)
    diff(id, file, text, { sub = false, status = 'running', path = '', from = '', created = false, parent = '' } = {}) {
      if (!parent) close();
      else subOpen.delete(parent);
      const key = id || nid('d');
      const stats = sub ? { ...diffStats(text), diff: '' } : diffStats(text);
      const i = byId(key);
      if (i >= 0) return void set(i, { file, ...stats });
      const raw = [path || from, path && from].filter(Boolean).map(String), fids = raw.map((p) => (isAbsolute(p) ? fileKey(p) : p));
      push({ id: key, kind: 'diff', file: one(file), ...stats, status: STATUS[status] || status, sub: !!sub, ...(path ? { path: String(path) } : {}), ...(from ? { from: String(from) } : {}), ...(fids.some((x, k) => x !== raw[k]) ? { fids } : {}), ...(created ? { created: true } : {}), ...(parent ? { parent: String(parent) } : {}) });
    },
    // 보조 AI 가 쓴 글: 그 보조 AI 칸 아래에 묶습니다. fresh 면 새 조각(메시지 하나가 통째로 올 때), 아니면 이어 붙임(조각으로 올 때).
    subPart(parent) { subOpen.delete(parent); },
    // 보조 AI 의 메시지 하나의 글을 통째로 바꿉니다(textAs 와 같음, Codex 보조 에이전트). 빈 글이면 새 조각을 만들지 않습니다.
    subTextAs(parent, key, full) {
      if (!parent) return;
      const s = String(full ?? '');
      const k = `${parent}/${key}`;
      const i = textKeys.get(k);
      if (i !== undefined && parts[i]) { if (parts[i].text !== s) set(i, { text: s }); return; }
      if (!s) return;
      const at = push({ id: nid('s'), kind: 'text', text: s, parent: String(parent) });
      textKeys.set(k, at);
      subOpen.delete(parent);
    },
    subText(parent, delta, { fresh = false } = {}) {
      if (!parent || !delta) return;
      const at = subOpen.get(parent);
      if (!fresh && at !== undefined && parts[at]) return void set(at, { text: parts[at].text + delta });
      subOpen.set(parent, push({ id: nid('s'), kind: 'text', text: String(delta), parent: String(parent) }));
    },
    // 보조 AI 칸에 진행 요약 한 줄과 쓴 양을 붙입니다(task_progress 등).
    note(id, text, stats = null) {
      const i = byId(id);
      if (i < 0) return;
      set(i, { ...(text ? { note: one(text, 200) } : {}), ...(stats ? { stats } : {}) });
    },
    // 오류·중지·한도 같은 알림 한 줄
    notice(text, tone = 'info') {
      close();
      push({ id: nid('n'), kind: 'notice', tone, text: String(text || '') });
    },
    // 참고 자료 하나를 적어 둡니다. kind: file(읽은 파일) · url(읽은 웹 페이지) · search(웹에서 찾아본 말). 같은 것은 한 번만.
    ref(kind, text) {
      const t = one(text, 300);
      if (!t || refs.length >= REFS_MAX || refs.some((r) => r.kind === kind && r.text === t)) return;
      refs.push({ kind, text: t });
    },
    refs() { return refs.map((r) => ({ ...r })); },
    parts() { return parts.slice(); },
    persist,
  };
}

/** 보조 AI 안의 일(Codex 의 협업 에이전트 스레드 알림)을 그 보조 AI 칸 아래로 보내는 피드. 생각·할 일·참고 자료는 내 말풍선에 섞지 않습니다. */
export function subFeed(feed, parent) {
  const k = (id) => `${parent}/${id}`;
  return {
    text: (d) => feed.subText(parent, d),
    // Codex 보조 에이전트의 답 글도 본 대화처럼 표시를 걷어 낸 글로 고쳐 씁니다(store: 받는 중인 글을 모아 둘 곳, 이 피드는 이벤트마다 새로 만들어짐).
    ...(feed.subTextAs ? { textAs: (key, full) => feed.subTextAs(parent, key, full), store: feed, storeKey: (id) => `${parent}/${id}` } : {}),
    thinking() {}, thinkingBreak() {}, part: () => feed.subPart(parent), plan() {}, notice() {}, ref() {},
    tool: (id, o = {}) => feed.tool(k(id), { ...o, sub: true, parent }),
    output: (id, d) => feed.output(k(id), d),
    toolDone: (id, o) => feed.toolDone(k(id), o),
    toolInfo: (id, o) => feed.toolInfo(k(id), o),
    note: (id, text, stats) => feed.note(k(id), text, stats),
    question: (id, o = {}) => feed.question(k(id), { ...o, parent }),
    diff: (id, file, text, o = {}) => feed.diff(k(id), file, text, { ...o, sub: true, parent }),
    persist: feed.persist,
  };
}

/** 조각 목록에서 마지막 본 글(보조 AI 글이 아닌 text)의 자리. 없으면 -1. */
export function lastTextIndex(parts) {
  // 글이 빈 조각(받는 중에 표시만 있다가 걷어 낸 Codex 메시지 등)은 건너뜁니다. 빈 조각을 답으로 잡으면 진짜 답이 조각과 답에 두 번 실렸어요.
  for (let i = (parts || []).length - 1; i >= 0; i--) if (parts[i]?.kind === 'text' && !parts[i].parent && String(parts[i].text ?? '').trim()) return i;
  return -1;
}

/** 답 글 뒤에 와도 되는 조각인지: 훅(실패·경고)·알림처럼 차례가 끝난 뒤 붙는 것. 도구·고친 파일·생각이 뒤에 오면 그 글은 답이 아닙니다. */
export const afterAnswer = (p) => !['tool', 'diff', 'thinking'].includes(p?.kind) || p.group === 'hook';

/** 마지막 본 글이 답과 같고 그 뒤에 훅·알림 같은 조각만 있으면 그 자리(뺄 조각), 아니면 -1. */
export function answerIndex(parts, answer = '') {
  const want = String(answer || '').trim();
  const i = lastTextIndex(parts);
  return want && i >= 0 && String(parts[i].text || '').trim() === want && parts.slice(i + 1).every(afterAnswer) ? i : -1;
}

/**
 * 기록에 남길 조각: 끝에 붙은 답 글(기록 줄의 text 로 따로 둠)은 빼고, 아직 "하는 중"인 것은 멈춘 것으로 닫습니다.
 * 너무 크면 도구 출력과 diff 부터 줄입니다(기록 파일이 끝없이 커지지 않게).
 */
// ended: 차례가 끝난 까닭. 'stopped'(사람이 멈춤·정상 끝, 기본)면 끝나지 않은 도구는 멈춤, 'timeout'(시간 초과)이면 실패로 두고
// "시간이 지나 끝났어요"를 붙입니다. 모든 플랫폼(Claude·Codex·ACP)이 같은 규칙이에요(test/agentFailures.test.mjs).
/** 남길 것이 없는 차례인지: 글도 한 일도 바뀐 파일도 없음(끊긴 작업의 알림만 처리한 차례 등) */
export const saidNothing = (answer, text = answer?.text) => !String(text || '').trim() && !(answer?.parts || []).some((p) => p?.kind !== 'text' || String(p.text || '').trim()) && !answer?.undo && !answer?.changed?.length;
export const timedOutNote = () => tr('agents.feed.timedOut');
/** 승인 조각에 남길 계획 글(답한 뒤에도 대화에서 다시 읽게). 너무 길면 앞부분만 */
export const planKeep = (text, max = 40000) => (String(text || '').trim() ? { planText: String(text).slice(0, max), ...(String(text).length > max ? { planCut: true } : {}) } : {});
export function finalParts(parts, answer = '', { budget = 120000, ended = 'stopped', shown = [] } = {}) {
  let list = (parts || []).filter(Boolean).map((p) => {
    if (p.kind === 'thinking' && !p.done) return { ...p, done: true, ms: p.ms || 0 };
    if ((p.kind === 'tool' || p.kind === 'diff') && p.status === 'running') {
      // 보조 에이전트 줄은 작업 상태(task.state)도 같이 닫아요: 다시 켠 뒤 "끝남"으로 읽히지 않게
      const task = p.task?.state === 'running' ? { task: { id: p.task.id, state: ended === 'timeout' ? 'failed' : 'stopped', endedAt: p.task.endedAt || Date.now() } } : {};
      return ended === 'timeout' ? { ...p, status: 'error', note: timedOutNote(), ...task } : { ...p, status: 'stopped', ...task };
    }
    if (p.kind === 'approval' && p.state === 'pending') return { ...p, state: 'stopped' }; // 답 없이 멈춘 승인(거절한 것이 아님)
    if (p.kind === 'question' && p.state === 'asking' && !p.later) return { ...p, state: 'stopped' }; // 답을 받기 전에 끝난 질문
    if (p.planText && String(answer || '').includes(p.planText.trim())) { const { planText, planCut, ...rest } = p; return rest; } // Codex 는 답에 계획을 넣어 줘서 같은 글이 두 번 보이지 않게
    return p;
  });
  // 답 글은 맨 끝 조각이 아니어도 뺍니다: 답 뒤에 훅(실패·경고)·알림 같은 조각이 붙으면 맨 끝이 그 조각이라,
  // 예전에는 답이 조각 안에 한 번, 기록 줄의 text 로 한 번 들어가 같은 답이 두 번 보였습니다(Codex·Claude 앱은 한 번).
  const at = answerIndex(list, answer);
  if (at >= 0) list = list.filter((_, i) => i !== at);
  // shown: 답 줄에 따로 보일 앞의 답들(뒤에 목표가 이어 가 맨 끝 글이 아님). 접힌 줄에 같은 글이 또 나오지 않게
  for (const x of shown) { const i = list.findLastIndex((p) => p.kind === 'text' && p.text.trim() === String(x || '').trim()); if (i >= 0) list = list.filter((_, n) => n !== i); }
  list = list.filter((p) => !(p.kind === 'text' && !p.text.trim()));
  const size = () => JSON.stringify(list).length;
  if (size() > budget) list = list.map((p) => (p.kind === 'tool' ? { ...p, output: clipOutput(p.output, 400, 400), input: p.input.slice(0, 600) } : p.kind === 'diff' ? { ...p, diff: p.diff.split('\n').slice(0, 80).join('\n') } : p));
  if (size() > budget) list = list.map((p) => (p.kind === 'tool' ? { ...p, output: '', input: '' } : p.kind === 'diff' ? { ...p, diff: '' } : p.kind === 'thinking' ? { ...p, text: p.text.slice(0, 2000) } : p.planText ? { ...p, ...planKeep(p.planText, 4000) } : p));
  return list;
}
