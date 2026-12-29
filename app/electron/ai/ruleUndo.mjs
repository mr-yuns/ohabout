// [항상 승인] 뒤의 [되돌리기]: 앱이 확실히 지울 수 있는 것만 다뤄요(지울 수 없는 것에는 단추를 보이지 않음).
// - 앱이 기억한 것("이 작업에서 똑같은 요청", Claude 의 MCP 도구 단위 기억, ACP 의 같은 요청): 그 기억을 지우면 바로 다시 물어요.
// - Claude 규칙(updatedPermissions 로 Claude Code 가 저장): 설정 파일의 permissions.allow 에서 그때 더한 규칙만 빼요.
//   열려 있는 Claude 세션은 그 규칙을 메모리에도 들고 있어, 되돌린 규칙에 맞는 호출은 도구가 돌기 전의 훅(chatPreToolUse)이 다시 물어요.
// - 브라우저의 사이트 규칙: 어느 사이트인지는 Claude Code 만 알아서, 훅은 Claude Code 에게 물으라고만 하고 다음 승인 때 그 규칙을 세션에서 지워요(dropSites).
// - Codex(execpolicy·세션 승인·MCP 도구)와 ACP 의 [계속 허락]은 그 플랫폼이 기억하고 지우는 길을 주지 않아 되돌리기가 없어요.
// 시험: test/ruleUndo.test.mjs
import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { SITE_RULE, browserAct, browserTool, freeBrowserTool, sameSite, siteHost, urlHost } from '../../core/browserUse.mjs';
import { t } from '../../core/i18n/index.mjs';
import { localError } from '../localError.mjs';

const FILES = { userSettings: 'settings.json', localSettings: 'settings.local.json', projectSettings: 'settings.json' };
const FILE_TOOLS = [new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']), new Set(['Read', 'Glob', 'Grep'])];
const familyOf = (tool) => FILE_TOOLS.find((s) => s.has(tool)) || null;

/** Claude Code 설정 파일에 적히는 규칙 글: Bash(npm test:*). 괄호·역슬래시는 Claude Code 처럼 역슬래시로 감싼 꼴도 같은 규칙으로 봐요. */
export function ruleNames(rule = {}) {
  const tool = String(rule.toolName || '');
  const content = typeof rule.ruleContent === 'string' ? rule.ruleContent : '';
  if (!content) return [tool, `${tool}()`, `${tool}(*)`];
  const same = [content, content.replace(/:\*$/, ' *'), content.replace(/ \*$/, ':*')]; // "npm test:*" 와 "npm test *" 는 같은 규칙
  return [...new Set(same.flatMap((c) => [`${tool}(${c})`, `${tool}(${c.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`]))];
}

/** 되돌릴 수 있는 저장인지: 허용 규칙 더하기만 있을 때(승인 방식 바꾸기·폴더 더하기가 섞이면 앱이 다 되돌리지 못함) */
export const undoableUpdates = (updates) => Array.isArray(updates) && updates.length > 0 && updates.every((u) => u?.type === 'addRules' && u.behavior === 'allow' && Array.isArray(u.rules) && u.rules.length > 0 && (u.destination === 'session' || Object.hasOwn(FILES, u.destination)));

/** 이 폴더에서 위로 올라가며 만난 git 저장소 자리. worktree 면 본 저장소 자리도(Claude Code 가 프로젝트 설정을 본 저장소에 둘 수 있음) */
export function projectRoots(cwd) {
  const out = [resolve(cwd)];
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const git = join(dir, '.git');
    if (existsSync(git)) {
      out.push(dir);
      try {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, 'utf8'));
        const at = m && resolve(dir, m[1].trim());
        const i = at ? at.lastIndexOf('/.git/worktrees/') : -1;
        if (i > 0) out.push(at.slice(0, i));
      } catch { /* .git 이 폴더인 보통 저장소 */ }
      break;
    }
    if (dirname(dir) === dir) break;
  }
  return [...new Set(out)];
}
const configDirOf = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
function filesFor(dest, { cwd, configDir }) {
  if (dest === 'session' || !Object.hasOwn(FILES, dest)) return [];
  return dest === 'userSettings' ? [join(configDir, FILES[dest])] : projectRoots(cwd).map((root) => join(root, '.claude', FILES[dest]));
}
const allowOf = (file) => { try { const list = JSON.parse(readFileSync(file, 'utf8'))?.permissions?.allow; return Array.isArray(list) ? list : []; } catch { return []; } };

/** 설정 파일의 permissions.allow 에서 drop 이 참인 줄만 빼요. 다른 내용은 그대로 두고, 읽을 수 없는 파일은 건드리지 않아요. → 뺀 수 */
export function dropAllow(file, drop) {
  let real; let data; let mode;
  try {
    real = realpathSync(file); // 설정 파일이 다른 곳을 가리키는 링크여도 링크는 그대로
    data = JSON.parse(readFileSync(real, 'utf8'));
    mode = statSync(real).mode & 0o777;
  } catch { return 0; }
  const list = data?.permissions?.allow;
  if (!Array.isArray(list)) return 0;
  const kept = list.filter((x) => !drop(x));
  if (kept.length === list.length) return 0;
  data.permissions.allow = kept;
  const tmp = join(dirname(real), `.${basename(real)}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, real);
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
  return list.length - kept.length;
}

// 되돌린 규칙(대화마다): 그 대화의 "계속 승인" 기억(Set)에 매달아 둬요. 앱을 다시 켜면 열린 세션도 없어 함께 사라져요.
const taken = new WeakMap();
const keyOf = (r) => ruleNames(r)[0];

/** 같은 규칙을 다시 [항상 승인]했으면 되돌린 표시를 지워요 */
export function regrant(memory, updates) {
  const list = taken.get(memory);
  if (list) for (const u of updates || []) for (const r of u?.rules || []) list.delete(keyOf(r));
}

/**
 * 막 저장하려는 규칙의 되돌리기를 준비해요(Claude Code 가 파일에 쓰기 전에 불러, 전부터 있던 같은 규칙은 남김).
 * @returns {null | () => void} 되돌리기(지우지 못하면 던짐). 되돌릴 수 없는 저장이면 null
 */
export function claudeRuleUndo({ memory, updates, cwd, configDir = configDirOf() }) {
  if (!memory || !undoableUpdates(updates)) return null;
  const plans = updates.flatMap((u) => filesFor(u.destination, { cwd, configDir }).map((file) => {
    const had = new Set(allowOf(file));
    const names = new Set(u.rules.flatMap(ruleNames));
    return { file, drop: (x) => names.has(x) && !had.has(x) };
  }));
  const stored = updates.some((u) => u.destination !== 'session');
  return () => {
    // 열린 세션이 먼저 다시 묻게 한 뒤 파일을 고쳐요(파일을 못 고쳐도 이 대화에서는 다시 물음)
    const list = taken.get(memory) || new Map();
    for (const u of updates) for (const r of u.rules) list.set(keyOf(r), r);
    taken.set(memory, list);
    let gone = 0;
    let failed = false;
    for (const p of plans) { try { gone += dropAllow(p.file, p.drop); } catch { failed = true; } }
    if (stored && (failed || gone === 0)) throw localError(t('main.app.ruleUndoFailed'), { code: 'rule_undo' });
  };
}

const isSite = (r) => r?.toolName === SITE_RULE;
/** 되돌린 사이트 규칙들(그 대화의 기억에 남은 것)을 꺼내고 표시를 지워요. 다음 승인의 답에 실어 Claude Code 의 세션에서 지우게 해요 → updatedPermissions 에 더할 것 */
export function dropSites(memory) {
  const list = taken.get(memory);
  const rules = list ? [...list.values()].filter(isSite) : [];
  for (const r of rules) list.delete(keyOf(r));
  return rules.length ? [{ type: 'removeRules', rules, behavior: 'allow', destination: 'session' }] : [];
}

const literal = (s) => String(s).split('*')[0];
/** 규칙의 경로 → 별표 앞까지의 절대 경로들. '//' 는 디스크 처음부터, '~/' 는 홈, '/' 는 설정 파일이 있는 프로젝트(어느 자리인지 몰라 모두), 그 밖은 작업 폴더 기준 */
function pathHeads(content, cwd) {
  const head = literal(content);
  if (head.startsWith('//')) return [head.slice(1)];
  if (head.startsWith('~/')) return [join(homedir(), head.slice(2))];
  const tail = head.replace(/^\.?\/+/, '');
  return (head.startsWith('/') ? [...projectRoots(cwd), configDirOf()] : [resolve(cwd)]).map((root) => (tail ? join(root, tail) : root));
}
/** 이 호출이 그 규칙에 맞을 수 있는지. 헷갈리면 맞는 쪽으로 봐요(더 물을 뿐, 묻지 않고 지나가지 않음). */
export function ruleHits(rule, tool, input = {}, cwd = '/') {
  const want = String(rule?.toolName || '');
  const content = typeof rule?.ruleContent === 'string' ? rule.ruleContent : '';
  if (want === SITE_RULE) {
    const name = browserTool(tool);
    if (!name || freeBrowserTool(name, input)) return false; // 사이트와 상관없이 묻지 않는 도구
    const host = browserAct(name, input) === 'open' ? urlHost(input.url) : ''; // 뒤로·앞으로 가기와 다른 도구는 탭 번호만 와서 어느 사이트인지 몰라요
    return !host || !siteHost(content) || sameSite(host, content);
  }
  const family = familyOf(want);
  if (tool !== want && !(family && family.has(tool)) && !(want.startsWith('mcp__') && String(tool).startsWith(`${want}__`))) return false;
  if (!content || content === '*') return true;
  if (want === 'Bash') return String(input.command || '').includes(literal(content.replace(/:\*$/, '')).trim());
  if (family) {
    const at = input.file_path || input.notebook_path || input.path;
    if (typeof at !== 'string' || !at) return !family.has('Read'); // 경로 없는 찾기는 작업 폴더 안
    const full = at.startsWith('~/') ? join(homedir(), at.slice(2)) : isAbsolute(at) ? resolve(at) : resolve(cwd, at);
    return pathHeads(content, cwd).some((head) => full.startsWith(head) || `${full}/`.startsWith(head));
  }
  if (want === 'WebFetch' && content.startsWith('domain:')) {
    const domain = literal(content.slice(7).replace(/^\*\./, '')).toLowerCase();
    try { const host = new URL(String(input.url)).hostname.toLowerCase(); return host === domain || host.endsWith(`.${domain}`); } catch { return true; }
  }
  return true;
}

/** 되돌린 규칙에 맞는 호출이라 다시 물어야 하는지. 모든 것을 묻지 않는 방식(bypassPermissions)에서는 그 방식대로 */
export function asksAgain(memory, tool, input, { cwd = '/', mode = '' } = {}) {
  const list = taken.get(memory);
  return !!list?.size && mode !== 'bypassPermissions' && [...list.values()].some((r) => ruleHits(r, tool, input, cwd));
}
/** 훅에 넘길 판정(그 대화의 기억·폴더로): true 는 훅이 묻기, 'cli' 는 Claude Code 가 묻게 하기(브라우저의 사이트 규칙) */
export const askAgainOf = (memory, cwd) => (tool, input, mode) => asksAgain(memory, tool, input, { cwd, mode }) && (browserTool(tool) ? 'cli' : true);
