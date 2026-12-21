// 보조 에이전트 상세(설계 agent-activity P4): 보조 에이전트 하나가 받은 지시·그 에이전트의 대화·결과·고친 파일을 플랫폼과 상관없는 한 모양으로 읽어요.
// - Claude: <설정 폴더>/projects/<폴더 이름>/<세션 번호>/subagents/agent-<에이전트 번호>.jsonl (+ .meta.json). 읽기만 합니다.
//   세션 번호는 UUID 모양, 에이전트 번호는 짧은 영문·숫자만 받고, 링크·일반 파일이 아닌 것·projects 밖을 가리키는 것은 읽지 않아요.
//   큰 파일은 끝에서 AGENT_TAIL_BYTES 만(지시는 앞쪽 AGENT_HEAD_BYTES 에서 따로) 읽습니다.
// - Codex: 보조 에이전트 줄이 가진 자식 대화 번호(part.thread)로 그 대화의 차례를 읽어요(thread/turns/list).
// 기록 줄 만들기는 홈 세션의 지난 대화 읽기(soloSessions 의 claudeHistory·codexHistory)를 그대로 써서, 조각 모양이 메인 대화와 같아요.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { projectDirName } from '../sessionFiles.mjs';
import { claudeHistory, codexHistory } from '../soloSessions.mjs';
import { t } from '../../core/i18n/index.mjs';

export const AGENT_TAIL_BYTES = 3 * 1024 * 1024; // 한 번에 읽는 끝쪽 크기
export const AGENT_HEAD_BYTES = 256 * 1024; // 끝만 읽을 때 지시를 찾는 앞쪽 크기
export const AGENT_ITEMS_MAX = 240; // 돌려주는 조각 수(새것부터)
const META_MAX = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AGENT_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const TOOL_ID = /^[\w.:-]{1,120}$/;

const lstat = (p) => { try { return lstatSync(p); } catch { return null; } };
const plainDir = (p) => { const s = lstat(p); return !!s && s.isDirectory() && !s.isSymbolicLink(); };

const dirCache = new Map(); // 세션 번호 → subagents 폴더(찾은 것만, 최근 50개)
const metaCache = new Map(); // subagents 폴더 → { mtime, byTool: Map(toolUseId → agentId), meta: Map(agentId → meta) }
const fileCache = new Map(); // 파일 경로 → { rev, value } (최근 8개)
const lineCache = new Map(); // 파일 → 읽은 자리·읽은 줄(도는 에이전트는 늘어난 바이트만 읽어요, 최근 8개)
const dirMiss = new Map(); // 세션 번호 → 못 찾은 때(DIR_MISS_MS 동안 projects 를 다시 훑지 않음)
const DIR_MISS_MS = 5000;
const remember = (map, key, value, max) => { map.delete(key); map.set(key, value); while (map.size > max) map.delete(map.keys().next().value); return value; };

/**
 * 그 세션의 보조 에이전트 기록 폴더를 찾아요. cwd(그 대화의 폴더)로 정해지는 자리를 먼저 보고, 없으면 projects 아래 다른 폴더에서 같은 세션 번호를 찾아요
 * (작업 사본에서 돈 차례 등). 못 찾거나 모양이 맞지 않으면 ''.
 */
export function claudeAgentDir({ configDir, cwd = '', sessionId }) {
  if (typeof sessionId !== 'string' || !UUID.test(sessionId) || typeof configDir !== 'string' || !configDir.startsWith('/')) return '';
  const sid = sessionId.toLowerCase();
  let root;
  try { root = realpathSync.native(join(configDir, 'projects')); } catch { return ''; }
  const hit = dirCache.get(sid);
  if (hit && dirname(dirname(dirname(hit))) === root && plainDir(hit)) return hit;
  const missKey = `${root}|${sid}`;
  if (Date.now() - (dirMiss.get(missKey) || 0) < DIR_MISS_MS) return ''; // 방금 못 찾음: projects 전체를 매번 다시 훑지 않아요
  const want = typeof cwd === 'string' && cwd.startsWith('/') && !/[\u0000-\u001f]/.test(cwd) ? projectDirName(cwd) : '';
  let names = [];
  try { names = readdirSync(root); } catch { return ''; }
  const order = want && names.includes(want) ? [want, ...names.filter((n) => n !== want)] : names;
  for (const name of order) {
    if (!name || name.includes('/') || name === '.' || name === '..') continue;
    const dir = join(root, name);
    if (!plainDir(dir) || !plainDir(join(dir, sid))) continue;
    const sub = join(dir, sid, 'subagents');
    if (!plainDir(sub)) { remember(dirMiss, missKey, Date.now(), 50); return ''; } // 보조 에이전트를 아직 띄우지 않은 세션
    let real;
    try { real = realpathSync.native(sub); } catch { return ''; }
    if (real !== sub || !real.startsWith(root + sep)) return '';
    return remember(dirCache, sid, sub, 50);
  }
  remember(dirMiss, missKey, Date.now(), 50);
  return '';
}

// 폴더 안 .meta.json 을 읽어 도구 호출 번호 → 에이전트 번호 짝을 만들어요(폴더가 바뀌었을 때만 다시).
function metaIndex(dir) {
  const st = lstat(dir);
  if (!st) return { byTool: new Map(), meta: new Map() };
  const old = metaCache.get(dir);
  if (old && old.mtime === st.mtimeMs) return old;
  const byTool = new Map(), meta = new Map();
  let names = [];
  try { names = readdirSync(dir); } catch {}
  for (const name of names) {
    const m = /^agent-(.+)\.meta\.json$/.exec(name);
    if (!m || !AGENT_ID.test(m[1])) continue;
    const text = readCapped(join(dir, name), META_MAX);
    if (text == null) continue;
    try {
      const j = JSON.parse(text);
      if (!j || typeof j !== 'object') continue;
      meta.set(m[1], j);
      if (typeof j.toolUseId === 'string' && TOOL_ID.test(j.toolUseId)) byTool.set(j.toolUseId, m[1]);
    } catch {}
  }
  return remember(metaCache, dir, { mtime: st.mtimeMs, byTool, meta }, 20);
}

// 일반 파일만(링크 아님, 실제 경로가 그 자리), max 바이트까지. 못 읽으면 null.
function readCapped(file, max) {
  const s = lstat(file);
  if (!s || s.isSymbolicLink() || !s.isFile() || s.size > max) return null;
  try { if (realpathSync.native(file) !== file) return null; } catch { return null; }
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max || st.ino !== s.ino || st.dev !== s.dev) return null; // 확인과 열기 사이에 바뀐 파일
    const buf = Buffer.alloc(st.size);
    const n = readSync(fd, buf, 0, st.size, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch { return null; } finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
}

/**
 * 보조 에이전트 파일의 자리 → { file, agentId, meta } 또는 null. agentId(작업판 번호와 같음)나 toolUseId(대화의 도구 호출 번호) 중 하나로 찾아요.
 */
export function claudeAgentSpot({ configDir, cwd = '', sessionId, agentId = '', toolUseId = '' }) {
  const dir = claudeAgentDir({ configDir, cwd, sessionId });
  if (!dir) return null;
  const index = metaIndex(dir);
  let id = typeof agentId === 'string' && AGENT_ID.test(agentId) ? agentId : '';
  if ((!id || !lstat(join(dir, `agent-${id}.jsonl`))) && typeof toolUseId === 'string' && TOOL_ID.test(toolUseId)) id = index.byTool.get(toolUseId) || '';
  if (!id) return null;
  const file = join(dir, `agent-${id}.jsonl`);
  const s = lstat(file);
  if (!s || s.isSymbolicLink() || !s.isFile()) return null;
  try { if (realpathSync.native(file) !== file) return null; } catch { return null; }
  return { file, agentId: id, meta: index.meta.get(id) || null };
}

/**
 * 파일 줄 → 메시지(user·assistant 만). 크면 끝에서 tail 바이트만(첫 줄 조각은 버림)과, 지시를 찾을 앞쪽 head 바이트의 첫 user 줄.
 * → { messages, cut, rev }
 * 같은 파일을 다시 읽으면(도는 에이전트를 2초마다) 지난번에 읽은 자리부터 늘어난 바이트만 읽어 붙여요. 파일이 줄었거나 다른 파일로 바뀌었으면
 * (장치·inode) 처음부터 읽어요. 링크는 열지 않고(O_NOFOLLOW) 연 뒤 fstat 으로 일반 파일인지 다시 봐요(확인과 열기 사이의 틈).
 */
export function readAgentLines(file, { tail = AGENT_TAIL_BYTES, head = AGENT_HEAD_BYTES } = {}) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const rev = `${st.size}:${Math.floor(st.mtimeMs)}`;
    const readBuf = (from, len) => { const buf = Buffer.alloc(len); const n = readSync(fd, buf, 0, len, from); return buf.subarray(0, n); };
    const key = `${file}|${tail}|${head}`;
    let c = lineCache.get(key);
    const same = c && c.dev === st.dev && c.ino === st.ino && st.size >= c.pos && st.size - c.pos <= tail;
    if (!same) {
      // 처음부터: 끝쪽 tail 바이트(첫 줄 조각은 버림)
      const start = st.size > tail ? st.size - tail : 0;
      const buf = readBuf(start, st.size - start);
      const skip = start > 0 ? buf.indexOf(10) + 1 : 0;
      c = { dev: st.dev, ino: st.ino, pos: start + skip, list: [], first: null };
      if (start > 0) {
        c.first = parseLines(readBuf(0, Math.min(head, st.size)).toString('utf8')).find((m) => m.type === 'user' && typeof m.message?.content === 'string') || null;
        c.cutAt = start;
      }
      addLines(c, buf.subarray(skip), start + skip);
    } else if (st.size > c.pos) {
      addLines(c, readBuf(c.pos, st.size - c.pos), c.pos);
    }
    // 끝에 \n 없이 다 쓴 줄이 있으면 이번 답에만 넣어요(읽은 자리는 그대로, 다음에 다시 봐요).
    const rest = st.size > c.pos ? parseLines(readBuf(c.pos, st.size - c.pos).toString('utf8')) : [];
    // 끝쪽 tail 바이트만 남겨요(앞에서 뺀 것이 있으면 cut, 지시는 앞쪽에서 찾아 둔 첫 줄).
    const from = c.pos - tail;
    if (c.list.length && c.list[0].at < from) {
      const keep = c.list.findIndex((x) => x.at >= from);
      c.list = keep < 0 ? [] : c.list.slice(keep);
      if (!c.first && c.cutAt === undefined) c.first = parseLines(readBuf(0, Math.min(head, st.size)).toString('utf8')).find((m) => m.type === 'user' && typeof m.message?.content === 'string') || null;
      c.cutAt = from;
    }
    remember(lineCache, key, c, 8);
    const cut = c.cutAt !== undefined;
    const messages = [...c.list.map((x) => x.m), ...rest];
    if (cut && c.first && !messages.some((m) => m.uuid && m.uuid === c.first.uuid)) messages.unshift(c.first);
    return { messages, cut, rev };
  } catch { return null; } finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
}

// 다 쓴 줄(끝이 \n)만 읽어 붙이고 읽은 자리를 옮겨요. 쓰는 중인 마지막 줄은 다음에 다시 읽어요.
function addLines(c, buf, at) {
  const end = buf.lastIndexOf(10);
  if (end < 0) return;
  let i = 0;
  while (i <= end) {
    const nl = buf.indexOf(10, i);
    const text = buf.subarray(i, nl).toString('utf8').trim();
    if (text && WANTED.test(text)) {
      try {
        const m = JSON.parse(text);
        if (m && (m.type === 'user' || m.type === 'assistant') && m.message && typeof m.message === 'object') c.list.push({ at: at + i, m });
      } catch {} // 깨진 줄
    }
    i = nl + 1;
  }
  c.pos = at + end + 1;
}

const WANTED = /"type": ?"(?:user|assistant)"/; // 이 글이 없는 줄(요청 원문 등 큰 줄)은 풀지 않아요
function parseLines(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line || !WANTED.test(line)) continue;
    try {
      const m = JSON.parse(line);
      if (m && (m.type === 'user' || m.type === 'assistant') && m.message && typeof m.message === 'object') out.push(m);
    } catch {} // 쓰는 중인 마지막 줄 등
  }
  return out;
}

/** 아직 결과가 오지 않은 도구 호출 번호(돌고 있는 에이전트의 마지막 도구를 '도는 중'으로 보이려고) */
export function pendingTools(messages) {
  const used = new Set(), done = new Set();
  for (const m of messages || []) {
    const c = m.message?.content;
    if (!Array.isArray(c)) continue;
    for (const b of c) {
      if (b?.type === 'tool_use' && typeof b.id === 'string') used.add(b.id);
      if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') done.add(b.tool_use_id);
    }
  }
  return new Set([...used].filter((id) => !done.has(id)));
}

const MESSAGE_MAX = 2000; // 뒤에 받은 말
const COMPACT_MAX = 20000; // 대화 요약문(누르면 보이는 원문)
const cap = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * 기록 줄(claudeHistory·codexHistory 가 만든 것) → { prompt, items, result, more?, dropped? } (고친 파일은 화면이 items 의 diff 조각으로 모아요)
 * 첫 내 말은 받은 지시, 뒤에 온 내 말은 알림 조각, 답 줄의 조각을 이어 붙이고 마지막 답 글은 결과로 따로 둬요.
 * live(아직 도는 중)면 결과를 두지 않고 마지막 글도 대화에 남겨요. pending: 결과가 오지 않은 도구(도는 중으로 되돌림).
 * 알림 조각의 표시(화면이 모양을 정함, lib/agentDetail.js agentFlow): message(뒤에 받은 말, body 원문) · compact(대화 요약 뒤 이어 감, body 요약문).
 *   요약은 내 말 줄의 compact(Claude 이어 쓰기 요약문) 이나 type:'compact' 줄(Codex 요약 항목, 글 없음)로 와요. text 는 옛 폰이 그대로 그리는 글이에요.
 * 조각이 max 를 넘으면 뒤쪽만 남기고 뺀 수를 dropped 로.
 */
export function agentFromEntries(entries, { live = false, pending = null, max = AGENT_ITEMS_MAX } = {}) {
  const list = (entries || []).filter((e) => e && typeof e === 'object');
  let prompt = '';
  const items = [];
  let lastAnswer = -1;
  list.forEach((e, i) => {
    if (e.type === 'compact' || (e.type === 'me' && e.compact)) {
      const body = String(e.text || '').trim();
      items.push({ id: `e${i}:compact`, kind: 'notice', compact: true, text: t('ai.agentLog.compacted'), ...(body ? { body: cap(body, COMPACT_MAX) } : {}) });
      return;
    }
    if (e.type === 'me') {
      const text = String(e.text || '').trim();
      if (!items.length && !prompt && i === 0) prompt = text;
      else if (text) items.push({ id: `e${i}:me`, kind: 'notice', message: true, body: cap(text, MESSAGE_MAX), text: t('ai.agentLog.message', { text: cap(text, MESSAGE_MAX) }) });
      return;
    }
    if (e.type === 'error') { items.push({ id: `e${i}:err`, kind: 'notice', tone: e.stopped ? 'info' : 'error', text: String(e.text || '') }); return; }
    if (e.type !== 'ai') return;
    for (const p of e.parts || []) {
      const own = p.kind === 'tool' || p.kind === 'diff' || p.kind === 'question' || p.kind === 'approval';
      const part = own ? p : { ...p, id: `e${i}:${p.id}` };
      items.push(pending?.has(part.id) && ['stopped', 'error'].includes(part.status) ? { ...part, status: 'running' } : part);
    }
    if (String(e.text || '').trim()) { items.push({ id: `e${i}:answer`, kind: 'text', text: String(e.text) }); lastAnswer = items.length - 1; }
  });
  let result = '';
  if (!live && lastAnswer >= 0 && items.slice(lastAnswer + 1).every((p) => p.kind === 'notice')) {
    result = items[lastAnswer].text.trim();
    items.splice(lastAnswer, 1);
  }
  const cut = items.length > max;
  return { prompt, items: cut ? items.slice(-max) : items, result, ...(cut ? { more: true, dropped: items.length - max } : {}) };
}

/**
 * Claude 이어 쓰기 요약문 줄의 번호(기록 줄 번호 h-<uuid>): 대화가 길어 요약하고 이어 갈 때 Claude Code 가 쓰는 내 말 줄에는
 * isCompactSummary: true 가 붙어요(보조 에이전트 기록 파일에서 확인, 글 "This session is being continued…"). 글로는 알아보지 않아요.
 */
export const compactIds = (messages) => new Set((messages || []).filter((m) => m?.type === 'user' && m.isCompactSummary === true && typeof m.uuid === 'string').map((m) => `h-${m.uuid}`));

/**
 * Claude 보조 에이전트 하나를 읽어요. → { agentId, agentType, title, model, finished, prompt, items, result, cut, rev } 또는 null
 * same: 화면이 가진 rev 와 같으면 다시 읽지 않고 { same: true, rev }.
 */
export function readClaudeAgent({ configDir, cwd, sessionId, agentId, toolUseId, live = false, rev: known = '' }) {
  const spot = claudeAgentSpot({ configDir, cwd, sessionId, agentId, toolUseId });
  if (!spot) return null;
  const st = lstat(spot.file);
  const rev = st ? `${st.size}:${Math.floor(st.mtimeMs)}` : '';
  if (known && rev && known === rev) return { same: true, rev };
  const key = `${spot.file}|${live ? 1 : 0}`;
  const old = fileCache.get(key);
  if (old && old.rev === rev) return old.value;
  const read = readAgentLines(spot.file);
  if (!read) return null;
  const pending = live ? pendingTools(read.messages) : null;
  const compact = compactIds(read.messages);
  const entries = claudeHistory(read.messages).map((e) => (compact.has(e.id) ? { ...e, compact: true } : e));
  const body = agentFromEntries(entries, { live, pending });
  const m = spot.meta || {};
  const value = {
    agentId: spot.agentId,
    ...(typeof m.agentType === 'string' && m.agentType ? { agentType: m.agentType.slice(0, 80) } : {}),
    ...(typeof m.description === 'string' && m.description ? { title: m.description.slice(0, 200) } : {}),
    ...(typeof m.model === 'string' && m.model ? { model: m.model.slice(0, 80) } : {}),
    ...(typeof m.finished === 'boolean' ? { finished: m.finished } : {}),
    ...(typeof m.toolUseId === 'string' ? { toolUseId: m.toolUseId } : {}),
    ...body,
    ...(read.cut ? { cut: true } : {}),
    rev: read.rev,
  };
  remember(fileCache, key, { rev: read.rev, value }, 8);
  return value;
}

/**
 * Codex 차례 → 기록 줄. 차례 안의 요약 항목(ContextCompactionThreadItem { id, type:'contextCompaction' }, 글 없음)이 있으면
 * 그 자리에서 차례를 나눠 사이에 { type:'compact' } 줄을 넣어요(codexHistory 는 이 항목을 그리지 않음). 앞 조각은 끝난 차례로 봐요(멈춤·실패 줄은 마지막 조각에만).
 */
export function codexAgentEntries(turns, { cwd = '' } = {}) {
  const out = [];
  for (const turn of turns || []) {
    const items = Array.isArray(turn?.items) ? turn.items : [];
    if (!items.some((it) => it?.type === 'contextCompaction')) { out.push(...codexHistory([turn], { cwd })); continue; }
    let piece = [];
    let k = 0;
    const flush = (last) => {
      if (piece.length || last) out.push(...codexHistory([{ ...turn, id: k ? `${turn.id}~${k}` : turn.id, items: piece, ...(last ? {} : { status: 'completed' }) }], { cwd }));
      piece = [];
      k += 1;
    };
    for (const it of items) {
      if (it?.type !== 'contextCompaction') { piece.push(it); continue; }
      flush(false);
      out.push({ id: `h-${it.id || `${turn.id}-c${k}`}`, type: 'compact' });
    }
    flush(true);
  }
  return out;
}

/** Codex 자식 대화(보조 에이전트) 하나를 읽어요. turns: 그 대화의 차례(오래된 것부터) */
export function codexAgentFromTurns(turns, { live = false, cwd = '' } = {}) {
  const list = Array.isArray(turns) ? turns : [];
  const last = list[list.length - 1];
  const running = live || last?.status === 'inProgress';
  const body = agentFromEntries(codexAgentEntries(list, { cwd }), { live: running });
  const startedAt = Number(list[0]?.startedAt) * 1000 || 0;
  const endedAt = !running ? Number(last?.completedAt) * 1000 || 0 : 0;
  const state = running ? 'running' : last?.status === 'failed' ? 'failed' : last?.status === 'interrupted' ? 'stopped' : list.length ? 'done' : ''; // 작업판 상태 낱말과 같게
  return { ...body, ...(state ? { state } : {}), ...(startedAt ? { startedAt } : {}), ...(endedAt ? { endedAt } : {}), rev: `${list.length}:${last?.id || ''}:${last?.status || ''}:${(last?.items || []).length}` };
}

/** 시험용: 읽은 자리·파일 기억을 비워요. */
export function resetAgentLogCache() { dirCache.clear(); metaCache.clear(); fileCache.clear(); lineCache.clear(); dirMiss.clear(); }
