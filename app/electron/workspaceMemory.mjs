// 작업 기억(docs/ACP.md "작업 공간의 git과 작업 기억 파일"): 원본 WORK.md 는 저장소 밖(작업 공간 폴더 room-N/WORK.md)에 두고,
// 플랫폼이 원래 읽는 이름으로 진입 파일을 만들어 어느 플랫폼이든 저절로 읽게 해요(agentPlatforms.mjs 의 memoryEntry).
// - parent : room-N/<이름>(worktree 의 부모). 저장소에 아무것도 쓰지 않아요.
// - exclude: worktree 안 <이름> + 공통 info/exclude 의 ohabout 묶음(# ohabout workspace room-N <작업 공간 id>). 세 조건을 모두 만족할 때만:
//            저장소가 그 이름을 추적하지 않음 · 원래 체크아웃에 같은 이름이 없음 · worktree 모드. exclude 를 먼저 걸고(실패하면 진입 파일을 쓰지 않음),
//            닫을 때 묶음을 지워요(작업 폴더가 없어졌어도 레코드의 공통 git 폴더 기준으로).
// - prompt : 세션 첫 차례·작업 기억이 바뀐 뒤 차례에 프롬프트로 넣어요. direct 모드는 늘 이것(사용자 폴더에 아무것도 쓰지 않음).
// 진입 파일은 링크가 아니라 만든 파일이에요(memoryFiles.mjs 가 링크를 열지 않고, 링크를 따르지 않는 에이전트도 있어서).
// 링크 막기(3a-1 보안 검토 S1): 에이전트는 차례 사이에 진입 파일 경로의 중간 폴더(sub, .kiro, .kiro/steering)를 밖을 가리키는 링크로 바꿀 수 있어요.
//   그래서 읽기·쓰기·지우기 직전마다 기준 폴더부터 토막마다 lstat 으로 진짜 폴더인지 보고, 파일은 O_NOFOLLOW 로 열고 연 뒤에 다시 확인해요.
//   어긋나면 그 진입 파일은 건드리지 않고(지우지도 않고) prompt 방법으로 내려가요. 원자적 쓰기의 임시 파일·이름 바꾸기도 같은 확인을 거쳐요.
// 에이전트가 진입 파일을 고치면 차례 끝(settle)에 원본으로 합친 뒤 다시 만들어요: WORK.md 가 그대로면 진입 파일 내용으로 바꾸고(진입 파일에 앞부분만
// 넣었으면 뒤쪽은 그대로 이어 붙임), 둘 다 바뀌었으면 진입 파일에서 새로 생긴 줄만 원본 끝에 "합칠 것" 절로 붙여요. 어떤 경우에도 원본 내용을 지우지 않아요.
// Electron 을 쓰지 않아요(시험: test/workspaceMemory.test.mjs).
import { chmodSync, closeSync, constants as FS, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { platformOf } from './agentPlatforms.mjs';
import { git as gitDefault } from './taskWorktree.mjs';
import { commonDir, worktreeGit } from './workspaceGit.mjs';
import { fence } from './prompts.mjs';
import { LINES } from './askWords.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const WORK_FILE = 'WORK.md';
export const MEMORY_MAX = 32 * 1024; // 진입 파일·프롬프트에 넣는 작업 기억의 상한(글자)
const GIT_MS = 20e3;
const HEAD = '<!-- ohabout 작업 기억: 이 파일은 ohabout이 작업 공간의 WORK.md에서 만들어요. 여기에 고친 내용은 차례가 끝나면 WORK.md로 합쳐져요. -->'; // hangul-ok: AI-facing file content / context for the agent
const CUT = '<!-- ohabout: 작업 기억이 길어 앞부분만 넣었어요. 나머지는 WORK.md에 그대로 있어요. -->'; // hangul-ok: AI-facing file content / context for the agent
/** 앱이 만든 진입 파일의 글인지 */
export const isEntryText = (text) => String(text).startsWith(HEAD);
const TEMPLATE = '# 작업 기억\n\n이 작업 공간에서 오래 남길 결정·진행 상황·다음 할 일을 적어요.\n'; // hangul-ok: AI-facing file content / context for the agent
export const hash = (t) => createHash('sha256').update(String(t)).digest('hex').slice(0, 16);
const NAME_RE = /^(?:[A-Za-z0-9_.][A-Za-z0-9_.-]{0,60}\/){0,3}[A-Za-z0-9_.][A-Za-z0-9_.-]{0,60}\.md$/; // .kiro/steering/… 처럼 점으로 시작하는 토막도 받아요(. ·.. 는 따로 거절)

/** 진입 파일 이름이 안전한지: 상대 경로, 최대 4토막, .. 없음, .md. */
export const safeEntryName = (name) => typeof name === 'string' && NAME_RE.test(name) && !name.split('/').some((s) => s === '..' || s === '.');

/** 그 플랫폼의 진입 방법(표). 모르는 플랫폼은 prompt. */
export function entryOf(ai) {
  const e = platformOf(ai)?.memoryEntry;
  return e && ['parent', 'config', 'exclude', 'prompt'].includes(e.method) && (e.method === 'prompt' || safeEntryName(e.name)) ? e : { method: 'prompt', name: '', proof: '' };
}

// ---------- exclude 묶음
/** 묶음 표지. 작업 공간 id(레코드의 임의 값)를 넣어 서버·계정이 다른 같은 방 번호의 묶음을 서로 지우지 않게 해요. */
const blockTag = (ws) => `room-${Number(ws?.roomId)}${/^[0-9a-f]{8,32}$/.test(String(ws?.id || '')) ? ` ${ws.id}` : ''}`;
export const blockStart = (ws) => `# ohabout workspace ${blockTag(ws)}`;
export const blockEnd = (ws) => `# /ohabout workspace ${blockTag(ws)}`;

/**
 * exclude 글에서 그 작업 공간 묶음을 빼고(names 가 있으면 새 묶음을 끝에 더해) 돌려줘요(순수). 묶음 밖의 줄·빈 줄·끝 줄바꿈은 그대로예요.
 * 끝 표지가 없으면(사용자가 지움) 시작 표지와 그 바로 뒤의 ohabout 이 넣은 줄(known 의 이름과 정확히 같은 줄)만 지우고 나머지는 남겨요.
 */
export function rewriteExclude(text, ws, names = [], known = names) {
  const start = blockStart(ws), end = blockEnd(ws);
  const ours = new Set([...names, ...known].map((n) => `/${n}`));
  const lines = String(text || '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] !== start) { out.push(lines[i]); continue; }
    const j = lines.indexOf(end, i + 1);
    if (j >= 0) { i = j; continue; }
    while (i + 1 < lines.length && ours.has(lines[i + 1])) i += 1;
  }
  let body = out.join('\n');
  if (names.length) {
    if (body && !body.endsWith('\n')) body += '\n';
    body += `${[start, ...names.map((n) => `/${n}`), end].join('\n')}\n`;
  }
  return body;
}

// ---------- 링크를 따르지 않는 파일 다루기(S1)
const plainDir = (p) => { try { const s = lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };
const realOf = (p) => { try { return realpathSync.native(p); } catch { return ''; } };
const gone = (e) => ['ENOENT', 'ENOTDIR'].includes(e?.code);

/**
 * base 아래 rel 로 가는 길이 링크 없이 진짜 폴더만 거치는지 봐요(base 도 진짜 폴더). create 면 없는 중간 폴더를 만들어요(만든 것을 made 로).
 * 마지막 토막은 없거나 링크가 아닌 일반 파일이어야 해요. 실제 경로(realpath)로도 base 아래인지 다시 봐요.
 * → { ok, exists, made, path, dev, ino }. 있는지조차 볼 수 없었으면(디스크 오류 등) 없는 것으로 보지 않고 { ok: false, error }
 */
export function pathCheck(base, rel, { create = false, link = false } = {}) {
  const parts = String(rel || '').split(/[\\/]+/).filter(Boolean);
  const bad = { ok: false, exists: false, made: [], path: '' };
  if (!base || !isAbsolute(base) || !parts.length || parts.some((p) => p === '..' || p === '.') || !plainDir(base)) return bad;
  const made = [];
  let cur = base;
  for (const part of parts.slice(0, -1)) {
    cur = join(cur, part);
    let st = null;
    try { st = lstatSync(cur); } catch (e) { if (!gone(e)) return { ...bad, made, error: e }; }
    if (!st) {
      if (!create) return { ...bad, ok: true, made, path: join(base, ...parts) }; // 중간 폴더가 없으면 파일도 없음
      try { mkdirSync(cur, { mode: 0o700 }); } catch { return { ...bad, made }; }
      made.push(cur);
      continue;
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return { ...bad, made };
  }
  const path = join(base, ...parts);
  const rb = realOf(base), rd = realOf(dirname(path));
  if (!rb || !rd || rd !== join(rb, ...parts.slice(0, -1))) return { ...bad, made };
  let st = null;
  try { st = lstatSync(path); } catch (e) { if (!gone(e)) return { ...bad, made, error: e }; }
  if (st && !(link && st.isSymbolicLink()) && (st.isSymbolicLink() || !st.isFile())) return { ...bad, made };
  return { ok: true, exists: !!st, made, path, ...(st ? { dev: st.dev, ino: st.ino } : {}) };
}

/**
 * 읽기: 길을 확인하고 O_NOFOLLOW 로 연 뒤 다시 확인(같은 파일인지, 그사이 바뀌었으면 한 번 더). → 글 | null(없음) | undefined(링크 등 맞지 않음)
 * strict: 권한이 막혔으면 나만 읽게 바꿔 다시 읽고, 있는 일반 파일을 그래도 이번에 읽지 못했으면(열린 파일이 너무 많음, 디스크 오류) undefined 가 아니라 던져요. 그 뒤에 덮거나 지우면 적어 둔 것을 잃어요.
 */
export function safeRead(base, rel, { strict = false } = {}) {
  let why;
  for (let i = 0; i < 2; i += 1) {
    const c = pathCheck(base, rel);
    if (!c.ok) { why = c.error; if (why) continue; return undefined; }
    if (!c.exists) return null;
    let fd;
    try {
      fd = openSync(c.path, FS.O_RDONLY | FS.O_NOFOLLOW);
      const st = fstatSync(fd);
      const again = pathCheck(base, rel);
      if (st.isFile() && again.ok && again.exists && again.ino === st.ino && again.dev === st.dev) return readFileSync(fd, 'utf8');
    } catch (e) {
      why = e;
      if (strict && ['EACCES', 'EPERM'].includes(e?.code)) try { chmodSync(c.path, 0o600); } catch {} // 권한이 막힘: 나만 읽게 바꿔 한 번 더(readKept.mjs 와 같게). 바로 앞의 pathCheck 가 링크가 아닌 일반 파일인 것을 봤어요
    } finally { if (fd !== undefined) closeSync(fd); }
  }
  if (strict) throw localError(t('main.workspaceMemory.couldntReadWorkMemory'), { cause: why });
  return undefined;
}

/** 원자적 쓰기: 같은 폴더의 임시 파일(O_EXCL|O_NOFOLLOW)에 다 쓴 뒤, 길을 다시 확인하고 이름을 바꿔요. → { ok, made } */
export function safeWrite(base, rel, data, { create = false } = {}) {
  const c = pathCheck(base, rel, { create });
  if (!c.ok) return { ok: false, made: c.made };
  const tmpRel = join(dirname(rel), `.${basename(rel)}.${randomBytes(4).toString('hex')}.tmp`);
  const tmp = join(dirname(c.path), basename(tmpRel));
  let fd;
  try { fd = openSync(tmp, FS.O_WRONLY | FS.O_CREAT | FS.O_EXCL | FS.O_NOFOLLOW, 0o600); } catch { return { ok: false, made: c.made }; }
  try { writeSync(fd, String(data)); fsyncSync(fd); } finally { closeSync(fd); }
  const again = pathCheck(base, rel);
  const tmpOk = pathCheck(base, tmpRel);
  if (!again.ok || !tmpOk.ok || !tmpOk.exists) {
    if (tmpOk.ok && tmpOk.exists) try { unlinkSync(tmpOk.path); } catch {}
    return { ok: false, made: c.made };
  }
  renameSync(tmp, c.path);
  return { ok: true, made: c.made };
}

/** 지우기: 길을 확인하고 일반 파일일 때만(link: 마지막 토막이 링크면 링크 자체를 지움, 앱 자신의 파일에만). → true(지웠거나 없음) | false(맞지 않아 건드리지 않음) */
export function safeUnlink(base, rel, { link = false } = {}) {
  const c = pathCheck(base, rel, { link });
  if (!c.ok) return false;
  if (!c.exists) return true;
  try { unlinkSync(c.path); return true; } catch { return false; }
}

/** 빈 폴더 지우기: 그 폴더까지의 길이 모두 진짜 폴더일 때만(비어 있지 않으면 그대로). */
function safeRmdir(base, relDir) {
  const parts = String(relDir || '').split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '..' || p === '.') || !plainDir(base)) return;
  let cur = base;
  for (const p of parts) { cur = join(cur, p); if (!plainDir(cur)) return; }
  if (realOf(cur) !== join(realOf(base), ...parts)) return;
  try { rmdirSync(cur); } catch {}
}

const relIn = (base, p) => { const r = relative(base, p); return r && !r.startsWith('..') && !isAbsolute(r) ? r.split(sep).join('/') : ''; };

// ---------- 진입 파일 글
/** WORK.md 를 진입 파일·프롬프트에 넣을 앞부분(shown)과 나머지(rest)로 나눠요. 넘치면 줄 경계에서 끊어요. */
export function splitWork(work) {
  const text = String(work);
  const cps = [...text];
  if (cps.length <= MEMORY_MAX) return { shown: text, rest: '' };
  let shown = cps.slice(0, MEMORY_MAX).join('');
  const nl = shown.lastIndexOf('\n');
  if (nl > 0) shown = shown.slice(0, nl + 1);
  return { shown, rest: text.slice(shown.length) };
}

/** 진입 파일 글: 표지 + 작업 기억(상한까지, 잘랐으면 잘랐다는 줄). */
export const entryText = (work) => {
  const { shown, rest } = splitWork(work);
  return `${HEAD}\n\n${shown}${rest ? `${shown.endsWith('\n') ? '' : '\n'}${CUT}\n` : ''}`;
};
/** 진입 파일 글에서 작업 기억 부분만(표지·잘랐다는 줄 뺌). */
export const entryBody = (text) => {
  const t = String(text);
  const body = t.startsWith(HEAD) ? t.slice(HEAD.length).replace(/^\n\n?/, '') : t;
  return body.split('\n').filter((l) => l !== CUT).join('\n');
};

/**
 * 합치기(순수). work: 지금 WORK.md, workHash: ohabout 이 마지막으로 진입 파일을 만들 때의 WORK.md 해시, body: 에이전트가 고친 진입 파일 내용(entryBody).
 * → 새 WORK.md. 원본의 내용은 잃지 않아요:
 *   · 진입 파일을 비웠으면 원본 그대로
 *   · WORK.md 가 그대로면 진입 파일 내용 + (앞부분만 넣었던 경우) 넣지 않은 뒤쪽
 *   · 둘 다 바뀌었으면 원본 + "합칠 것" 절(진입 파일에서 새로 생긴 줄만)
 * whole: 진입 파일에 앞부분만이 아니라 전체가 들어 있었음(settle 이 고친 그대로 둔 긴 글). 그 차례를 되돌리면 뒤쪽도 함께 돌아가요
 */
export function mergeWork(work, workHash, body, { label = '', at = '', whole = false } = {}) {
  const cur = String(work);
  const mine = String(body);
  if (!mine.trim() || mine.trim() === cur.trim()) return cur;
  if (hash(cur) === workHash) {
    const { shown, rest } = whole ? { shown: cur, rest: '' } : splitWork(cur);
    if (mine.trim() === shown.trim()) return cur;
    return `${mine.endsWith('\n') ? mine : `${mine}\n`}${rest}`;
  }
  const have = new Set(cur.split('\n').map((l) => l.trimEnd()));
  const added = mine.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() && !have.has(l));
  if (!added.length) return cur;
  return `${cur.replace(/(?<!\n)\n*$/, '\n')}\n## 합칠 것${label ? ` (${label}${at ? ` · ${at}` : ''})` : ''}\n\n${added.join('\n')}\n`; // hangul-ok: AI-facing file content / context for the agent
}

export class WorkspaceMemory {
  constructor({ gitRun = gitDefault, now = () => Date.now(), env } = {}) {
    this.git = gitRun;
    this.now = now;
    this.env = env;
  }

  opts() { const env = typeof this.env === 'function' ? this.env() : this.env; return { timeout: GIT_MS, ...(env ? { env } : {}) }; }

  workPath(ws) { return join(ws.home, WORK_FILE); }
  /** 지금 원본이 진입 파일 하나에 다 들어가는지(길면 앞부분만 들어가요) */
  fits(ws) { return !splitWork(this.readWork(ws)).rest; }

  /** 원본 WORK.md. 없거나 링크 등으로 맞지 않으면 처음 글로 새로 만들어요(링크는 따라가지 않고 그 자리를 바꿈). 있는데 읽지 못했으면 건드리지 않고 던져요. */
  readWork(ws) {
    const text = safeRead(ws.home, WORK_FILE, { strict: true });
    if (typeof text === 'string') return text;
    if (text === undefined) safeUnlink(ws.home, WORK_FILE, { link: true }); // 링크 자체만 지움(가리키는 곳은 그대로)
    if (!safeWrite(ws.home, WORK_FILE, TEMPLATE).ok) throw localError(t('main.workspaceMemory.couldntCreateWorkMemory'));
    return TEMPLATE;
  }

  /** 진입 파일의 기준 폴더와 상대 경로: 늘 작업 공간 폴더(room-N)에서 시작해요(worktree 폴더가 링크로 바뀐 것도 걸러요). */
  where(ws, path) {
    const rel = relIn(ws.home, path);
    return rel ? { base: ws.home, rel } : null;
  }

  /**
   * 이번 차례에 쓸 진입 방법을 정해요(git 확인 포함). → { method, name, path, why }
   * exclude 조건이 맞지 않으면 prompt 로, parent·exclude 는 direct 모드면 prompt 로 내려가요. 진입 파일 길에 링크가 있어도 prompt(why: 'link').
   */
  async decide(ws, ai) {
    const e = entryOf(ai);
    if (ws.mode !== 'worktree' || e.method === 'prompt' || e.method === 'config') return { method: 'prompt', name: '', path: '', why: ws.mode !== 'worktree' ? 'direct' : e.method };
    if (e.method === 'parent') {
      const path = join(ws.home, e.name);
      return pathCheck(ws.home, e.name).ok ? { method: 'parent', name: e.name, path } : { method: 'prompt', name: e.name, path: '', why: 'link' };
    }
    // exclude: 작업 폴더(cwd, 저장소 안쪽 폴더를 골랐으면 그 자리)에 둬요. 지침을 cwd 에서만 찾는 플랫폼(Kiro 등)도 읽게.
    const sub = relative(ws.dir, ws.cwd || ws.dir).split(sep).join('/');
    if (sub.startsWith('..') || isAbsolute(sub)) return { method: 'prompt', name: e.name, path: '', why: 'cwd' };
    const name = sub ? `${sub}/${e.name}` : e.name;
    const path = join(ws.dir, name);
    const at = this.where(ws, path);
    const chk = at ? pathCheck(at.base, at.rel) : { ok: false };
    if (!chk.ok) return { method: 'prompt', name, path: '', why: 'link' };
    // 세 조건: 저장소가 추적하지 않음 · 원래 체크아웃에 없음 · worktree 모드(위에서 확인). git 을 부르지 못하면(연결이 바뀜 등) 추적하는 것으로 봐요.
    const tracked = await worktreeGit(this.git, ws, ['ls-files', '--', name], this.opts()).then((t) => !!t.trim(), () => true);
    if (tracked) return { method: 'prompt', name, path: '', why: 'tracked' };
    try { lstatSync(join(ws.top, name)); return { method: 'prompt', name, path: '', why: 'original' }; } catch {}
    const ours = ws.memory?.entries && Object.values(ws.memory.entries).some((x) => x?.path === path);
    if (chk.exists && !ours) return { method: 'prompt', name, path: '', why: 'exists' };
    return { method: 'exclude', name, path };
  }

  /**
   * 차례 앞: 진입 파일을 만들고(다른 플랫폼의 진입 파일은 먼저 원본으로 합친 뒤 지움) 레코드에 남길 memory 를 돌려줘요.
   * → { memory(레코드에 저장할 값), entry: { method, path, why? }, prompt: 프롬프트에 넣을 글(prompt 방법이고 이 세션이 아직 이 판을 못 봤을 때), work: 지금 작업 기억 }
   * beforeMerge(): git 을 다 기다린 뒤, 진입 파일을 원본에 합치기 바로 앞에 불러요(사람이 본 지문과 견줄 때).
   * 원본이나 앞 진입 파일이 있는데 읽지 못했으면 아무것도 지우거나 덮지 않고 던져요(그 차례를 멈춤).
   */
  async prepare(ws, ai, { sessionMemoryAt = '', newSession = false, beforeMerge = () => {} } = {}) {
    let memory = { ...(ws.memory || {}), file: this.workPath(ws), entries: { ...(ws.memory?.entries || {}) } };
    const plan = await this.decide(ws, ai);
    this.readWork(ws); // 읽지 못하면 진입 파일을 지우기 전에 멈춰요
    beforeMerge();
    for (const p of Object.keys(memory.entries)) memory = await this.settleOne({ ...ws, memory }, p, memory); // 차례 밖에서 고친 것도 덮기 전에 합쳐요
    // 다른 플랫폼이 쓰던 진입 파일: 합친 뒤 지워요(이 플랫폼과 같은 파일이면 둠).
    for (const [p, x] of Object.entries(memory.entries)) {
      if (p === ai && x?.path === plan.path && x?.method === plan.method) continue;
      await this.dropEntry({ ...ws, memory }, x);
      delete memory.entries[p];
    }
    const work = this.readWork(ws);
    memory.workHash = hash(work);
    const out = { memory, entry: { method: plan.method, path: plan.path, ...(plan.why ? { why: plan.why } : {}) }, prompt: '', work };
    const asPrompt = (why) => {
      if (why) out.entry = { method: 'prompt', path: '', why };
      if (newSession || sessionMemoryAt !== memory.workHash) out.prompt = work;
      memory.entries[ai] = { method: 'prompt', path: '', hash: '' };
      memory.hidden = [];
      return out;
    };
    if (plan.method === 'prompt') return asPrompt('');
    const at = this.where(ws, plan.path);
    if (!at) return asPrompt('link');
    // exclude 를 먼저 걸어요. 걸지 못하면 진입 파일을 쓰지 않아요(git status 에 남지 않게).
    if (plan.method === 'exclude' && !(await this.setExclude({ ...ws, memory }, [plan.name]).then(() => true, () => false))) return asPrompt('exclude');
    const text = entryText(work);
    const w = safeWrite(at.base, at.rel, text, { create: true });
    const prevMade = memory.entries[ai]?.made || [];
    if (!w.ok) {
      for (const d of [...w.made].reverse()) safeRmdir(ws.home, relIn(ws.home, d));
      if (plan.method === 'exclude') await this.setExclude({ ...ws, memory }, []).catch(() => {});
      return asPrompt('link');
    }
    // 진입 파일은 플랫폼이 세션을 열 때 읽어요(Kiro 로 확인: 이어 가는 세션은 바뀐 steering 을 다시 읽지 않음).
    // 그래서 이어 가는 세션이 아직 이 판을 못 봤으면(다른 플랫폼·사람이 고침) 이번 차례에 내용을 함께 넣어요.
    if (!newSession && sessionMemoryAt !== memory.workHash) out.prompt = work;
    memory.entries[ai] = { method: plan.method, path: plan.path, hash: hash(text), made: [...new Set([...prevMade, ...w.made])] };
    memory.hidden = plan.method === 'exclude' ? [plan.name] : [];
    return out;
  }

  // 공통 info/exclude: 레코드의 공통 git 폴더(열 때 원래 저장소에서 정함)에서 구해요. 작업 폴더 안의 git 에 묻지 않아요(S2).
  excludeAt(ws) {
    const common = commonDir(ws);
    if (!common) throw localError(t('main.workspace.couldntFindGitFolder'));
    let st = null;
    try { st = lstatSync(join(common, 'info')); } catch { st = null; }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) throw localError(t('main.workspaceMemory.repositorysInfoFolderIsnt'));
    if (!st) mkdirSync(join(common, 'info'), { mode: 0o755 });
    return { base: common, rel: 'info/exclude' };
  }

  async setExclude(ws, names) {
    const at = this.excludeAt(ws);
    const before = safeRead(at.base, at.rel);
    if (before === undefined) throw localError(t('main.workspaceMemory.repositorysExcludeFileIsnt'));
    const known = [...(Array.isArray(ws.memory?.hidden) ? ws.memory.hidden : []), ...Object.values(ws.memory?.entries || {}).map((x) => (x?.path && ws.dir ? relIn(ws.dir, x.path) : '')).filter(Boolean)];
    const after = rewriteExclude(before || '', ws, names, known);
    if (after !== (before || '') && !safeWrite(at.base, at.rel, after).ok) throw localError(t('main.workspaceMemory.couldntWriteRepositorysExclude'));
  }

  // 한 플랫폼의 진입 파일이 ohabout 이 쓴 뒤 바뀌었으면 원본으로 합쳐요. 길이 맞지 않으면(링크) 읽지 않아요. → 새 memory
  async settleOne(ws, ai, memory = ws.memory || {}) {
    const x = memory.entries?.[ai];
    if (!x || x.method === 'prompt' || !x.path) return memory;
    const at = this.where(ws, x.path);
    const text = at ? safeRead(at.base, at.rel, { strict: true }) : undefined;
    if (typeof text !== 'string') return text === undefined ? { ...memory, entries: { ...memory.entries, [ai]: { ...x, broken: true } } } : memory;
    if (hash(text) === x.hash) return memory;
    const work = this.readWork(ws);
    const merged = mergeWork(work, memory.workHash, entryBody(text), { whole: !!x.whole && !text.includes(CUT), label: platformOf(ai)?.label || ai, at: new Date(this.now()).toISOString().slice(0, 16).replace('T', ' ') });
    if (merged !== work && !safeWrite(ws.home, WORK_FILE, merged).ok) throw localError(t('main.workspaceMemory.couldntWriteWorkMemory'));
    return { ...memory, workHash: hash(merged), entries: { ...memory.entries, [ai]: { ...x, hash: '' } } };
  }

  /** 차례 끝: 에이전트가 진입 파일을 고쳤으면 원본으로 합친 뒤 다시 만들어요. 길이 링크로 바뀌었으면 건드리지 않고 prompt 로 내려가요. → 새 memory */
  async settle(ws, ai) {
    let memory = await this.settleOne(ws, ai);
    const x = memory.entries?.[ai];
    if (x?.broken) {
      // 진입 파일 길이 링크로 바뀜: 그 자리는 건드리지 않고(지우지도 않고) 묶음만 치운 뒤 prompt 로 내려가요.
      if (x.method === 'exclude') await this.setExclude({ ...ws, memory }, []).catch(() => {});
      return { ...memory, entries: { ...memory.entries, [ai]: { method: 'prompt', path: '', hash: '' } }, hidden: [] };
    }
    if (x && x.method !== 'prompt' && x.path && x.hash === '') {
      const at = this.where(ws, x.path);
      const work = this.readWork(ws);
      // 이미 원본과 같은 글이면 다시 쓰지 않아요: 다시 쓰면 그 차례의 [되돌리기]가 '그 뒤에 바뀐 파일'로 보고 모두 막혀요. 표지는 다음 차례 앞(prepare)에 다시 붙어요
      const now = at ? safeRead(at.base, at.rel) : null;
      const same = typeof now === 'string' && entryBody(now).trim() === work.trim();
      const text = same ? now : entryText(work);
      if (!at || (!same && !safeWrite(at.base, at.rel, text).ok)) return { ...memory, entries: { ...memory.entries, [ai]: { method: 'prompt', path: '', hash: '' } } };
      memory = { ...memory, entries: { ...memory.entries, [ai]: { ...x, hash: hash(text), whole: same } } };
    }
    return memory;
  }

  async dropEntry(ws, x) {
    if (!x?.path || x.method === 'prompt') return;
    const at = this.where(ws, x.path);
    if (at && safeUnlink(at.base, at.rel)) {
      for (const d of [...(x.made || [])].reverse()) safeRmdir(ws.home, relIn(ws.home, d)); // 비어 있을 때만 지워짐
    }
    if (x.method === 'exclude') await this.setExclude(ws, []).catch(() => {});
  }

  /** 닫을 때(방 정리 포함): 모든 진입 파일을 합친 뒤 지우고 exclude 묶음을 치워요. 작업 폴더가 없어졌어도 묶음은 공통 git 폴더 기준으로 치워요.
   * 이번에 읽지 못해 합치지 못한 진입 파일은 지우지 않고 left 로 돌려줘요: 작업 공간이 남으면 기록에도 남겨 다음 차례가 합쳐요(잊으면 그 위에 덮어써요). */
  async remove(ws) {
    let memory = ws.memory || {};
    const left = {};
    for (const [p, x] of Object.entries(memory.entries || {})) {
      const next = await this.settleOne({ ...ws, memory }, p, memory).catch(() => null);
      memory = next || memory;
      if (!next) left[p] = x;
      else if (!memory.entries?.[p]?.broken) await this.dropEntry({ ...ws, memory }, x).catch(() => {});
    }
    const hidden = Object.values(left).filter((x) => x.method === 'exclude').map((x) => relIn(ws.dir, x.path));
    if (ws.mode === 'worktree') await this.setExclude({ ...ws, memory }, hidden).catch(() => {});
    return Object.keys(left).length ? { ...memory, left, hidden } : memory;
  }
}

// 작업 기억 표시(memoryTaint)가 있는 동안 넣는 한 줄(3a-2 3차): 남의 글·바깥 글이 든 차례에서 바뀐 뒤 담당자가 아직 확인하지 않았어요
export const MEMORY_TAINT_LINE = { members: LINES.memoryMembers.say(), external: LINES.memoryExternal.say() };

/**
 * 프롬프트에 넣는 작업 기억 블록(prompt 방법) 또는 진입 파일 안내 줄. 내용은 펜스(prompts.mjs fence)로 감싼 참고 자료예요(닫는 표지를 흉내 낼 수 없음).
 * taint: 작업 기억 표시('members'|'external', 없으면 '')면 내용 앞에 한 줄을 더해요(내 대화 차례도 같음). 진입 파일을 플랫폼이 스스로 읽는 길은 막지 못해요(docs/ACP.md).
 */
export function memoryPromptBlock({ method, path }, work, workPath, taint = '') {
  if (method === 'prompt' || work) {
    if (!work) return LINES.memoryEmpty.say({ path: workPath });
    const where = method === 'prompt' ? workPath : path;
    const { shown, rest } = splitWork(work);
    const marked = taint ? MEMORY_TAINT_LINE[taint === 'external' ? 'external' : 'members'] : '';
    return [
      LINES.memory.say({ where, changed: method !== 'prompt', rest, path: workPath }),
      LINES.notOrders.say(),
      ...(marked ? [marked] : []),
      fence(shown, 'ohabout_work_memory'),
    ].join('\n');
  }
  return LINES.memoryLinked.say({ path });
}
