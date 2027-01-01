// Claude 실행부: Claude Agent SDK 로 담당자 PC에 설치된 Claude Code 를 실행합니다.
// - 로그인: 담당자가 이 Mac에서 해 둔 claude.ai 로그인을 그대로 씁니다. 앱은 자격 증명을 다루지 않습니다.
// - 내 비공개 대화: 담당자의 Claude Code 설정(사용자·프로젝트)을 그대로 불러와 MCP 서버와 플러그인을 똑같이 씁니다.
// - 남이 보낸 질문 조사·놓친 내용 요약: 내 설정을 싣지 않고(허용 규칙·MCP·플러그인·훅·CLAUDE.md·메모리 없음),
//   작업 폴더와 질문의 첨부 폴더를 읽기만 하는 도구로 돕니다. 비밀값이 들기 쉬운 파일은 읽지 못합니다.
import { elicitWith } from './elicit.mjs';
import { replaceSpans } from '../../core/blockTags.mjs';
import { query, getSessionInfo, renameSession, listSessions, getSessionMessages, forkSession } from '@anthropic-ai/claude-agent-sdk';
import { moveClaudeSession, claudeSessionFile, removeSessionFile, removeSessionLeftovers, sideIndex, projectDirName } from '../sessionFiles.mjs';
import { readFileSync, existsSync, realpathSync, lstatSync, readlinkSync, mkdtempSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve, sep, dirname, basename } from 'node:path';
import { locate, childEnv } from './locate.mjs';
import { isSensitivePath, isSensitivePattern, claudeReadDeny, sensitiveInOutput } from './sensitive.mjs';
import { claudeSkips } from './modeSwitch.mjs';
import { guardedPath, guardedPattern, hasGlob } from './workGuard.mjs';
import { claudeMemoryWrite, memoryFileWrite } from './memoryFile.mjs';
import { sayProgress, sayText } from './progressInfo.mjs';
import { track } from '../procs.mjs';
import { CLAUDE_MODES, claudeRunOptions, claudeMode, workMode, briefMode } from '../aiOptions.mjs';
import { claudeSlashItems } from '../aiCommands.mjs';
import { askedText } from '../askWords.mjs';
import { claudeMcpRows, contextBreakdown } from '../sessionControl.mjs';
import { liveFeed, diffBlock, lineDiff, patchText } from './feed.mjs';
import { keepImage } from './aiStore.mjs';
import { claudeStatus } from './statusLine.mjs';
import { claudeRuleChoice, claudeRuleUpdates } from './permissionRules.mjs';
import { askAgainOf, claudeRuleUndo, dropSites, regrant } from './ruleUndo.mjs';
import * as appLog from '../appLog.mjs';
import { maskSecrets } from '../secrets.mjs';
import { echoedIds, machineResult, readMarks, switchMode, switchPlan, turnTracker, widerMode } from './claudeLive.mjs';
export { STEER_GRACE_MS } from './claudeLive.mjs';
import { addTokens, claudeMeter, claudeTokens, claudeWindow } from './usageMeter.mjs';
export { claudeTokens };
import { loginRefresh, prepareIsolation } from './isolation.mjs';
import { askSite, browserFail, browserTool, siteOfRules, siteRuleOf, staysOnSite, whyText } from '../../core/browserUse.mjs';
import { t } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';
import { serverName, toolStep } from './toolSteps.mjs';
import { insideUrl } from '../linkPreview.mjs';
import { DENY_MESSAGE, PLAN_EDIT_MESSAGE, PLAN_KEEP_MESSAGE, RULE_MESSAGES, TIMEOUT_MESSAGE, isDenial, loopLimitMessage } from './denyText.mjs'; // 막힌 도구에 돌려주는 글은 화면에서 가리는 곳과 한 파일에
export { PLAN_EDIT_MESSAGE, PLAN_KEEP_MESSAGE, TIMEOUT_MESSAGE };
import { isPlanFile } from '../planFiles.mjs';
import { attachedName } from '../attachments.mjs';
import { ASK_TOOL_NAMES, ASK_TOOL_LIMITS } from '../askTools.mjs';
import { isolatedAiOptions, testIsolation } from '../simHooks.mjs';
import { SHARED_MARKET, appTools, hasTools, withClaudeTools } from '../tools/runs.mjs';
import { ownOf } from '../tools/own.mjs';
import { fullModelName } from './modelCatalog.mjs';
import { readCloneArgs, readConfigArgs } from '../serviceBots/gitConfigKeys.mjs';

// Claude Code 자식 프로세스를 띄웁니다(SDK 가 부름). 따로 묶어 띄우고 적어 둡니다(앱이 꺼질 때 함께 끝내고, 강제로 꺼졌으면 다음에 켤 때 정리).
// stderr 는 버리지 않고 끝의 몇 KB 를 tail 에 남깁니다(실패했을 때 까닭을 기록과 오류 상세에 보임).
// 멈춘 뒤(signal) KILL_AFTER_ABORT_MS 가 지나도 끝나지 않으면 프로세스 묶음을 강제로 끝냅니다(멈춘 작업이 자식 프로세스를 남기지 않게).
const STDERR_KEEP = 4096;
export const KILL_AFTER_ABORT_MS = 10e3;
function spawnClaude({ command, args, cwd, env, signal: procSignal }, { signal = null, tail = null } = {}) {
  const child = track(spawn(command, args, { cwd, env, signal: procSignal, stdio: ['pipe', 'pipe', 'pipe'], detached: true, windowsHide: true }), 'claude');
  child.stderr?.on('data', (chunk) => { if (tail) tail.text = (tail.text + String(chunk)).slice(-STDERR_KEEP * 2); });
  child.stdin?.on('error', (e) => appLog.warn('claude', 'Claude 에 쓰지 못했어요', e)); // hangul-ok: log line, not shown
  const kill = () => {
    const t = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      appLog.warn('claude', '멈춘 뒤에도 끝나지 않아 Claude 프로세스를 강제로 끝내요'); // hangul-ok: log line, not shown
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    }, KILL_AFTER_ABORT_MS);
    t.unref?.();
    child.once('exit', () => clearTimeout(t));
  };
  for (const s of [signal, procSignal]) if (s) { if (s.aborted) kill(); else s.addEventListener('abort', kill, { once: true }); }
  return child;
}
const tailText = (tail) => maskSecrets(String(tail?.text || '').trim()).slice(-STDERR_KEEP);

// 계획 모드의 계획 글(ExitPlanMode 의 입력): plan 글, 없으면 Claude Code 가 계획을 적어 둔 파일(설정 폴더의 plans/ 안, 200KB 까지)을 읽습니다.
export const PLAN_MAX = 200 * 1024;
export function planText(input = {}, { read = (p) => readFileSync(p, 'utf8'), size = (p) => statSync(p).size, home = homedir(), env = process.env } = {}) {
  if (typeof input?.plan === 'string' && input.plan.trim()) return input.plan;
  const file = typeof input?.planFilePath === 'string' ? input.planFilePath : '';
  const dir = join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'plans');
  if (!file || !resolve(file).startsWith(`${dir}${sep}`) || !/\.md$/i.test(file)) return '';
  try { return size(file) <= PLAN_MAX ? String(read(file)) : ''; } catch { return ''; }
}
const PLAN_BASE = ['default', 'acceptEdits'];
/** 계획 승인 카드의 "승인한 뒤" 선택지 [['plan-<승인 방식>', 이름, 설명]]. picked: 지금 고른 승인 방식(계획만 세우기가 아니면 맨 앞에) · refused: Claude Code 가 바꿔 주지 않은 방식들(내놓지 않음) */
export const claudePlanChoices = (picked = '', refused = new Set()) => {
  const base = PLAN_BASE.filter((v) => v !== picked && !refused.has(v)), first = picked !== 'plan' && CLAUDE_MODES.some((m) => m.value === picked) ? [picked] : [];
  return [...first, ...base, ...(first.length || base.length ? [] : ['default'])].map((v) => CLAUDE_MODES.find((m) => m.value === v)).map((m) => [`plan-${m.value}`, m.label, m.desc]);
};
/** 계획 승인 카드의 답을 도구 허용·거절로(순수 함수). → { mode: 다음 승인 방식(승인일 때), result: canUseTool 의 답 } */
// 계획 승인 카드에는 기한이 없어(main.mjs askApproval) 답하지 않은 채 끝나는 일은 멈춤(중지·로그아웃·앱 종료)뿐이에요.
// allowedPrompts(옛 Claude Code 가 계획과 함께 받던 "묻지 않고 할 일"의 목록)는 계획 글에 보이지 않으니 빼고 돌려줘요: 보지 않은 허락이 계획에 딸려 가지 않게
export function planReply(answer, input = {}, choices = claudePlanChoices()) {
  const mode = choices.some((c) => c[0] === answer) ? answer.slice('plan-'.length) : '';
  const { allowedPrompts: _unseen, ...plan } = input || {};
  return mode ? { mode, result: { behavior: 'allow', updatedInput: plan } } : { mode: '', result: { behavior: 'deny', message: PLAN_KEEP_MESSAGE } };
}

/**
 * AskUserQuestion 결과의 답(순수 함수): 구조로 온 답(toolUseResult.answers, { 질문 글: 답 })이 있으면 그것, 없으면 결과 글
 * ("Your questions have been answered: "질문"="답", …", "The user answered: …")에서 읽습니다. 질문 도구의 결과가 아니면 undefined.
 * 답하지 않은 질문("[User did not answer this question …]")은 뺍니다.
 */
const NO_ANSWER = /^\[User did not answer/;
export function claudeAnswers(result, body) {
  const given = result && typeof result === 'object' && result.answers && typeof result.answers === 'object' ? result.answers : null;
  const text = String(body ?? '');
  if (!given && !/^(Your questions have been answered|The user answered|User has answered your questions?)\b/.test(text.trim())) return undefined;
  const out = {};
  if (given) {
    for (const [q, a] of Object.entries(given)) if (typeof a === 'string' && !NO_ANSWER.test(a)) out[q] = a;
    return out;
  }
  for (const m of text.matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)) if (!NO_ANSWER.test(m[2])) out[m[1]] = m[2];
  return out;
}
/**
 * Claude 도구 결과의 상태(순수 함수): 실제 실패만 'error' 로 셉니다(접힌 줄의 "N개 실패").
 * - 하지 않음(denied): ohabout 승인 카드에서 거절·시간 초과, Claude Code 의 승인 거절(CLI·앱에서 "No"), 앱의 보호 규칙·권한 규칙·자동 모드 분류기·훅이 막은 호출.
 *   하지 않은 일이라 실패로 세지 않아요(Claude Code 도 빨간 오류가 아니라 거절로 보여요). 사람이 거절하지 않은 것은 화면에서 "막힘"이에요(denyText.mjs blockedBy).
 * - 멈춤(stopped): 사람이 중지해 끊긴 호출.
 */
const CLAUDE_STOPPED = [/^\[Request interrupted by user/, /^The user doesn't want to take this action right now/];
export function claudeResultStatus(isError, body) {
  if (!isError) return 'done';
  if (isDenial(body)) return 'denied';
  const t = String(body ?? '').replace(/^<tool_use_error>/, '').trim();
  if (CLAUDE_STOPPED.some((r) => r.test(t))) return 'stopped';
  return 'error';
}
/** 거절했을 때 AI 에게 돌려줄 글(how: 승인 카드가 끝난 방식, 'timeout' 이면 보호 훅의 기다림이 끝남) */
export const denyMessage = (how) => (how === 'timeout' ? TIMEOUT_MESSAGE : DENY_MESSAGE);

// 내 비공개 대화에서 묻지 않고 쓰는 읽기·조사 도구. 나머지(명령 실행, 파일 수정, MCP 도구 등)는 담당자 설정의 허용 규칙을 따르고,
// 규칙에 없으면 앱 화면에서 담당자에게 묻습니다. (질문 조사는 아래 judgeTool 의 더 좁은 규칙을 따릅니다.)
const READ_ONLY_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'TodoWrite', 'TaskList', 'TaskGet', 'TaskCreate', 'TaskUpdate', 'ToolSearch']);

export async function claudeAvailable() {
  const bin = await locate('claude');
  if (!bin) return { available: false, path: bin, login: 'missing' };
  // 모델 호출 없이 CLI 자체의 로그인 판정을 사용합니다. 계정 정보는 저장하거나 화면에 보내지 않습니다.
  const login = await new Promise(resolve => {
    execFile(bin, ['auth', 'status', '--json'], { cwd: tmpdir(), env: childEnv(), timeout: 5000, maxBuffer: 64 * 1024 }, (_error, stdout) => {
      try {
        const { loggedIn } = JSON.parse(stdout);
        resolve(loggedIn === true ? 'local' : loggedIn === false ? 'needed' : 'unknown');
      } catch { resolve('unknown'); }
    });
  });
  return { available: true, path: bin, login };
}

// Claude Code 설정에서 켜 둔 플러그인과 MCP 서버를 읽습니다(값·비밀은 읽지 않고 이름만).
// failed: 파일이 있는데 읽지 못했거나 깨짐. 파일이 없는 것(도구 없음)과 달라 화면이 "없음"으로 보이지 않게 따로 알려요.
export function claudeTools(cwd, home = homedir()) {
  const out = { plugins: [], mcpServers: [], failed: false };
  const from = (file, take) => {
    try { take(JSON.parse(readFileSync(file, 'utf8')) || {}); } catch (e) { if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') out.failed = true; }
  };
  const add = (servers, scope) => out.mcpServers.push(...Object.keys(servers || {}).map((n) => ({ name: n, scope })));
  from(join(home, '.claude', 'settings.json'), (s) => { out.plugins = Object.entries(s.enabledPlugins || {}).filter(([k, v]) => v && !k.endsWith(`@${SHARED_MARKET}`)).map(([k]) => k.split('@')[0]); });
  from(join(home, '.claude.json'), (c) => {
    add(c.mcpServers, t('agents.scope.user'));
    if (cwd) add(c.projects?.[cwd]?.mcpServers, t('agents.scope.project'));
  });
  if (cwd) from(join(cwd, '.mcp.json'), (m) => add(m.mcpServers, t('agents.scope.repo')));
  return out;
}

// 실제 경로를 구합니다. 없는 경로는 존재하는 가장 가까운 부모의 실제 경로에 나머지를 붙이고,
// 끊긴 심볼릭 링크는 링크가 가리키는 곳으로 봅니다(글자만 보고 "폴더 안"이라고 판정하지 않게).
function real(p) {
  let cur = resolve(p);
  const rest = [];
  for (let hop = 0; hop < 64; hop++) {
    try {
      return join(realpathSync(cur), ...rest);
    } catch {}
    try {
      if (lstatSync(cur).isSymbolicLink()) {
        cur = resolve(dirname(cur), readlinkSync(cur));
        continue;
      }
    } catch {}
    const parent = dirname(cur);
    if (parent === cur) break;
    rest.unshift(basename(cur));
    cur = parent;
  }
  return resolve(p);
}

// 찾기 패턴에서 별표가 나오기 전까지의 고정된 앞부분(폴더)을 돌려줍니다. "link/**/*.js" → "link"
function patternBase(pattern) {
  const fixed = [];
  for (const part of String(pattern).split('/')) {
    if (/[*?[\]{}]/.test(part)) break;
    fixed.push(part);
  }
  return fixed.join('/');
}

// 읽기 도구가 작업 폴더 안만 보는지 확인합니다. 밖을 보려 하면 담당자에게 묻습니다(질문 조사에서는 막습니다).
// readDirs: 이번 작업에서만 읽기를 더 허용하는 폴더(질문의 첨부를 내려받아 둔 앱 전용 임시 폴더 하나). 그 밖의 경로는 그대로 묻습니다.
export function insideFolder(cwd, toolName, input, readDirs = []) {
  const roots = [real(cwd), ...readDirs.filter(Boolean).map(real)];
  const within = (p) => {
    const text = String(p);
    if (text.startsWith('~')) return false; // 홈 폴더 표기는 작업 폴더 밖으로 봅니다.
    const full = real(resolve(cwd, text));
    return roots.some((root) => full === root || full.startsWith(root + sep));
  };
  // 경로 자리에 글자가 아닌 값(배열·객체 등)이 오면 검사할 수 없으므로 폴더 밖으로 봅니다.
  const given = [input?.file_path, input?.path, input?.notebook_path].filter((v) => v !== undefined && v !== null && v !== '');
  if (given.some((v) => typeof v !== 'string')) return false;
  // 찾기 패턴이 폴더 밖을 가리킬 수 있는 표기(절대 경로, ~, .., 중괄호 안의 경로)면 묻습니다.
  for (const pat of [input?.pattern, input?.glob].filter((v) => v !== undefined && v !== null)) {
    if (toolName !== 'Grep' || pat === input.glob) {
      if (typeof pat !== 'string') return false;
      if (pat.startsWith('/') || pat.startsWith('~') || pat.includes('..') || /\{[^{}]*\//.test(pat)) return false;
      // 패턴의 고정된 앞부분이 폴더 밖을 가리키는 심볼릭 링크면(link/**) 밖으로 봅니다.
      const base = patternBase(pat);
      if (base && !within(resolve(typeof input.path === 'string' && input.path ? resolve(cwd, input.path) : cwd, base))) return false;
    }
  }
  return given.every(within);
}

// 읽으려는 경로·패턴이 민감한 파일(.env, 키 파일 등)을 가리키는지 봅니다. 첨부 폴더(readDirs)는 방에 이미 올라온 자료라 보지 않습니다.
// 경로는 작업 폴더 기준으로 봅니다(작업 폴더 자체가 "secrets" 같은 이름의 폴더 아래에 있어도 그 안의 파일이 모두 막히지 않게).
export function touchesSensitive(cwd, toolName, input, readDirs = []) {
  const root = real(cwd);
  const extra = readDirs.filter(Boolean).map(real);
  const inExtra = (full) => extra.some((dir) => full === dir || full.startsWith(dir + sep));
  const fromRoot = (full) => (full === root ? '' : full.startsWith(root + sep) ? full.slice(root.length + 1) : full);
  for (const v of [input?.file_path, input?.path, input?.notebook_path]) {
    if (typeof v !== 'string' || !v) continue;
    const full = real(resolve(cwd, v));
    if (inExtra(full)) continue;
    // 적힌 경로와 실제 경로(심볼릭 링크를 따라간 곳)를 모두 봅니다.
    const written = fromRoot(resolve(cwd, v));
    if ((written && isSensitivePath(written)) || isSensitivePath(fromRoot(full))) return true;
  }
  // 찾기 패턴: Glob 의 pattern, Grep 의 glob. (Grep 의 pattern 은 찾을 글자라 보지 않습니다.)
  for (const pat of [toolName === 'Grep' ? null : input?.pattern, input?.glob]) {
    if (typeof pat === 'string' && isSensitivePattern(pat)) return true;
  }
  return false;
}

// 질문 조사(남이 보낸 질문)에서 쓸 수 있는 도구: 읽기·찾기뿐입니다.
export const INVESTIGATE_TOOLS = ['Read', 'Grep', 'Glob'];
// 질문 조사에서 아예 빼는 도구(명령 실행, 파일 수정, 웹, 하위 작업, 스킬 등)
export const BLOCKED_TOOLS = ['Bash', 'BashOutput', 'KillShell', 'KillBash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill', 'SlashCommand', 'ExitPlanMode'];
const INVESTIGATE_MAX_TURNS = 80;
// 웹 찾기·읽기(web: true)로 여는 도구: 안전 실행(summary·ask)에서 이 둘만 더해요. 셸·파일·MCP·스킬은 그대로 닫혀 있어요.
export const WEB_TOOLS = ['WebSearch', 'WebFetch'];
const WEB_MAX_TURNS = 40; // 찾고 읽기를 여러 번 할 만큼(한 번에 한 차례씩 세요)

const ASK_ALLOWED = ASK_TOOL_NAMES.map((n) => `mcp__ohabout__${n}`);

/**
 * 도구 호출을 어떻게 할지 정합니다(순수 함수).
 * mode:
 * - chat      내 비공개 대화: 폴더 안 읽기는 허용, 나머지는 담당자에게 묻기(예전 그대로)
 * - question  남이 보낸 질문 조사(기본): 폴더·첨부 폴더 안의 읽기만 허용, 민감한 파일과 그 밖의 도구는 묻지 않고 막기
 * - question-own  질문 조사에 내 Claude 설정도 쓰기로 한 경우: 읽기는 같고, 그 밖의 도구는 내 허용 규칙과 상관없이 매번 묻기
 *                 (도구 정의를 불러오기만 하는 ToolSearch 는 묻지 않음)
 *   mine: 그중 내 채널의 기준 문서 조사. 파일 수정은 막고, 그 밖의 도구는 'ask' 로 두되 실행부가 고른 승인 방식에 맡깁니다
 *         (자동이면 Claude Code 처럼 Claude 가 위험하다고 본 것만 canUseTool 로 와서 묻습니다).
 * - summary   놓친 내용 요약: 도구를 쓰지 않음
 * - ask       상단 AI 묻기: 앱 안 서버의 ohabout 도구(ASK_TOOL_NAMES)만 허용, 나머지는 모두 거절
 * web: summary·ask 에서 웹 찾기·읽기(WEB_TOOLS)도 묻지 않고 허용(채널에서 부른 봇의 답, 에이전트에게 묻기, 서비스 봇 안전 방식). 'public' 이면 이 Mac·사내에서만 열리는 주소는 빼요(다른 사람이 부른 실행)
 * @returns {{ decision: 'allow'|'deny'|'ask', reason?: string, outside?: boolean, sensitive?: boolean }}
 */
export function judgeTool(mode, { cwd, toolName, input, readDirs = [], mine = false, web = false }) {
  if (web && (mode === 'ask' || mode === 'summary')) return WEB_TOOLS.includes(toolName) || (mode === 'ask' && ASK_ALLOWED.includes(toolName)) ? { decision: 'allow' } : { decision: 'deny', reason: RULE_MESSAGES.web };
  if (mode === 'ask') return ASK_ALLOWED.includes(toolName) ? { decision: 'allow' } : { decision: 'deny', reason: RULE_MESSAGES.ask };
  if (mode === 'summary') return { decision: 'deny', reason: RULE_MESSAGES.summary };
  // 도구 정의를 불러오기만 함(MCP 도구를 쓰기 전에 Claude Code 가 부름). 아무것도 읽거나 바꾸지 않습니다.
  if (mode === 'question-own' && toolName === 'ToolSearch') return { decision: 'allow' };
  const reading = (mode === 'chat' ? READ_ONLY_TOOLS : new Set(INVESTIGATE_TOOLS)).has(toolName);
  if (mode === 'chat') {
    if (reading && insideFolder(cwd, toolName, input, readDirs)) return { decision: 'allow' };
    return { decision: 'ask', outside: reading };
  }
  if (reading) {
    if (touchesSensitive(cwd, toolName, input, readDirs)) return { decision: 'deny', sensitive: true, reason: RULE_MESSAGES.secret };
    if (insideFolder(cwd, toolName, input, readDirs)) return { decision: 'allow' };
    return { decision: 'deny', outside: true, reason: RULE_MESSAGES.outside };
  }
  if (mode === 'question-own' && mine && Object.hasOwn(WORK_EDIT_FIELD, toolName)) return { decision: 'deny', reason: RULE_MESSAGES.document };
  if (mode === 'question-own') return { decision: 'ask' };
  return { decision: 'deny', reason: RULE_MESSAGES.readOnly };
}

// 흐름 작업에서 묻지 않고 고칠 수 있는 파일 수정 도구와, 그 도구가 대상 경로를 받는 칸
const WORK_EDIT_FIELD = { Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };


// 대화를 열 때마다 보는 내 Claude 설정의 값 하나를 읽어요. Claude Code 가 그 파일을 쓰는 중이면 글이 잘려 해석이 실패하는데,
// 그때 꺼짐·없음으로 보면 실행 옵션의 모양(liveSig)이 바뀌어 열어 둔 세션이 다시 시작돼요. 그래서 TORN_MS 동안만 앞에 읽은 값을 써요.
// 그보다 오래 깨져 있으면 쓰는 중이 아니라 깨진 파일이라 없는 것으로 보고 앞 값을 잊어요(지운 승인 방식이 느슨한 쪽으로 남지 않게).
// 파일 전체가 아니라 고른 값만 기억해요(로그인 정보가 든 파일).
const TORN_MS = 10e3; // 처음 실패한 때(파일이 그 전에 쓰였으면 쓰인 때)부터
const lastRead = new Map(); // 값 이름과 파일 → { value: 마지막으로 읽은 값, tornAt: 처음 실패한 때(0 이면 성한 파일) }
function readSetting(name, file, pick, missing, now) {
  const key = `${name}\0${file}`;
  try {
    const value = pick(JSON.parse(readFileSync(file, 'utf8')) || {});
    lastRead.set(key, { value, tornAt: 0 });
    return value;
  } catch {
    const last = lastRead.get(key);
    if (!last) return missing;
    try {
      const written = statSync(file).mtimeMs;
      last.tornAt ||= Math.min(now, written);
      if (now - last.tornAt <= TORN_MS) return last.value;
    } catch {} // 파일이 없음
    lastRead.delete(key);
    return missing;
  }
}

/**
 * 내 Claude 설정(~/.claude/settings.json)의 권한 모드(permissions.defaultMode)를 읽습니다. 읽기만 하고, 없거나 읽은 적이 없으면 ''.
 * 내 비공개 대화·흐름 작업에서 "승인 여부는 내 설정을 따른다"에 쓰입니다.
 */
export function claudeUserMode(file = join(homedir(), '.claude', 'settings.json'), now = Date.now()) {
  return readSetting('mode', file, (c) => (typeof c.permissions?.defaultMode === 'string' ? c.permissions.defaultMode : ''), '', now);
}

// 회사가 관리하는 설정의 자리(함께 든 Claude Code 2.1.336 에서 확인): 파일과 조각 폴더, macOS 기기 프로필. 서버가 준 설정은 ~/.claude/remote-settings.json 에 받아 둬요
const MANAGED_DIRS = [process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : process.platform === 'win32' ? 'C:\\Program Files\\ClaudeCode' : '/etc/claude-code'];
const managedProfiles = () => (process.platform === 'darwin' ? [join('/Library/Managed Preferences', userInfo().username), '/Library/Managed Preferences'].map((dir) => join(dir, 'com.anthropic.claudecode.plist')) : []);
const readPlist = (file) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', file], { encoding: 'utf8', timeout: 2000 }));
/** 내 설정·이 폴더의 설정·회사가 관리하는 설정에 명령을 늘 묻는 규칙(permissions.ask 의 Bash)이 있는지. 읽기만 해요 */
export function asksShell(cwd, home = homedir(), { managed = MANAGED_DIRS, profiles = managedProfiles(), plist = readPlist } = {}) {
  const asks = (c) => [c?.permissions?.ask].flat().some((x) => /^Bash\b/.test(String(x)));
  const mine = [join(home, '.claude', 'settings.json'), ...['settings.json', 'settings.local.json'].map((f) => join(cwd, '.claude', f))];
  if (mine.some((file) => readSetting('ask', file, asks, false, Date.now()))) return true;
  // 회사 설정: 있는데 읽지 못하면 규칙이 있다고 봐요(물음)
  const has = (file, parse) => { try { return !!statSync(file, { throwIfNoEntry: false }) && asks(parse(file)); } catch { return true; } };
  const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const parts = (dir) => { try { return statSync(dir, { throwIfNoEntry: false }) ? readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('.')).map((f) => join(dir, f)) : []; } catch { return [dir]; } };
  return [join(home, '.claude', 'remote-settings.json'), ...managed.flatMap((dir) => [join(dir, 'managed-settings.json'), ...parts(join(dir, 'managed-settings.d'))])].some((file) => has(file, json))
    || profiles.some((file) => has(file, plist));
}

const CLAUDE_EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
/**
 * 내 Claude 설정(~/.claude/settings.json)에서 그 모델의 추론 강도: modelSettings[모델].effortLevel, 없으면 effortLevel(/effort 가 저장하는 자리).
 * folder 를 주면 그 폴더의 .claude/settings.local.json·settings.json 을 먼저 봐요(Claude 가 겹치는 차례).
 * 읽기만 하고, 없거나 읽지 못하면 ''. 앱에서 추론 강도를 고르지 않으면 이 값(없으면 보통)을 보여 주고 그 값으로 실행해요(aiOptions.mjs withUsualEffort).
 */
export function claudeUserEffort(model = '', file = join(homedir(), '.claude', 'settings.json'), folder = '') {
  const files = [...(folder ? ['settings.local.json', 'settings.json'].map((f) => join(folder, '.claude', f)) : []), file];
  for (const f of files) {
    let c;
    try { c = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; } // 없거나 깨진 파일은 건너뛰어요
    if (!c || typeof c !== 'object') continue;
    const of = c.modelSettings && typeof c.modelSettings === 'object' ? c.modelSettings : {};
    // 앱의 모델 값이 별칭(opus)이면 그 모델의 긴 이름(claude-opus-5-6)으로 적은 것도 봐요. 여럿이면 어느 것인지 모르니 쓰지 않아요.
    const named = /^[a-z]+$/.test(model) ? Object.keys(of).filter((k) => k.split('-').includes(model)) : [];
    const level = (model && of[model]?.effortLevel) || (named.length === 1 && of[named[0]]?.effortLevel) || c.effortLevel;
    if (CLAUDE_EFFORT_LEVELS.has(level)) return level;
  }
  return '';
}

/**
 * 내 Claude 설정에 생각 요약(showThinkingSummaries)을 직접 정했는지. 정하지 않았을 때만 앱이 요약을 켭니다(내 AI 창의 "생각함" 칸에 보일 글).
 * 요약을 켜지 않으면 Claude 는 생각 글 없이 서명만 보내 생각 칸이 비어 있습니다. 직접 정한 값(켬·끔)은 그대로 따릅니다.
 */
export function claudeSummariesUnset(file = join(homedir(), '.claude', 'settings.json'), now = Date.now()) {
  return readSetting('summaries', file, (c) => typeof c.showThinkingSummaries !== 'boolean', true, now);
}

// Claude in Chrome(브라우저 확장): Claude Code 는 비대화형(SDK) 세션에서 --chrome 이나 CLAUDE_CODE_ENABLE_CFC=1 없이는 켜지 않고,
// 켤지는 세션을 시작할 때 한 번만 정해요(번들 CLI 2.1.336 확인, 2026-12-22). 그래서 앱이 띄운 대화에서는 확장을 연결해도 도구가 생기지 않았어요.
// 내 대화에서는 확장을 설치·연결한 사람에게 늘 켜 줘요. 터미널의 /chrome 에서 "기본으로 켜기"를 끈 사람(false)은 그 선택을 따라요.
// 기준은 CLI 와 같은 ~/.claude.json 칸: claudeInChromeDefaultEnabled, cachedChromeExtensionInstalled, chromeExtension.pairedDeviceId.
export function claudeChromeOn(file = join(homedir(), '.claude.json'), now = Date.now()) {
  return readSetting('chrome', file, (c) => c.claudeInChromeDefaultEnabled !== false
    && (c.claudeInChromeDefaultEnabled === true || c.cachedChromeExtensionInstalled === true || Boolean(c.chromeExtension?.pairedDeviceId)), false, now);
}

// 서비스 봇 실행(botRun)에 옮겨 주는 내 Claude 설정: 로그인·접속에 쓰는 칸만(다른 API 주소·키 도우미·클라우드 로그인).
// 지침(CLAUDE.md)·훅·플러그인·허용 규칙·MCP 같은 내 개인 설정은 옮기지 않아요.
export const CLAUDE_LOGIN_KEYS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'forceLoginMethod', 'forceLoginOrgUUID'];
/** 내 Claude 설정(~/.claude/settings.json)에서 로그인·접속 칸만 읽어요 → { env, settings }. 없거나 읽지 못하면 빈 값. */
export function claudeUserLogin(file = join(homedir(), '.claude', 'settings.json')) {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) || {};
    const env = s.env && typeof s.env === 'object' ? Object.fromEntries(Object.entries(s.env).filter(([k, v]) => typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,80}$/.test(k))) : {};
    const settings = Object.fromEntries(CLAUDE_LOGIN_KEYS.filter((k) => typeof s[k] === 'string' && s[k]).map((k) => [k, s[k]]));
    return { env, settings };
  } catch {
    return { env: {}, settings: {} };
  }
}

// 셸 명령의 낱말 경계(빈칸·따옴표·리다이렉트·파이프·대입 등). 이 사이의 낱말 하나하나를 경로로 봅니다.
const SHELL_SPLIT = /[\s;&|<>()`'"=]+/;

// 파일 수정 도구의 대상이 보호하는 곳(workGuard.mjs)인지. 작업 폴더 안은 폴더 기준 경로로, 밖은 절대 경로로 봅니다
// (작업 폴더 자체가 .claude 아래에 있어도 안의 파일이 모두 걸리지 않게). 적힌 경로와 심볼릭 링크를 따라간 실제 경로를 모두 봅니다.
function guardedTarget(cwd, target) {
  const text = String(target);
  const written = resolve(cwd, text.startsWith('~/') || text === '~' ? join(homedir(), text.slice(1)) : text);
  const root = real(cwd);
  const check = (full, base) => (full === base || full.startsWith(base + sep) ? guardedPath(full.slice(base.length + 1)) : guardedPath(full));
  return check(written, resolve(cwd)) || check(real(written), root);
}

// git 의 설정·훅·원격·하위 모듈을 바꾸는 명령: .git 경로를 글에 쓰지 않고도 다음 git 실행의 동작(훅 경로, ! 별칭 등)을 바꿉니다.
// 앞에 붙는 -C <폴더>·--git-dir·--work-tree·-P 같은 옵션을 건너뛰고 봅니다. -c / --config-env 는 그 자리에서 설정을 바꿉니다.
// 실행 파일 경로(/usr/bin/git)와 $(which git) 꼴도 봅니다. clone·init 은 -c·--config·--template 로 새 저장소의 설정·훅을 정합니다.
const GIT_OPTS = '(?:\\s+(?:-C\\s+\\S+|--git-dir(?:=\\S+|\\s+\\S+)|--work-tree(?:=\\S+|\\s+\\S+)|--namespace(?:=\\S+|\\s+\\S+)|--no-pager|-P|--bare|--no-replace-objects|--literal-pathspecs))*';
// git 을 부른 곳마다 하위 명령과 그 뒤의 인자(같은 단순 명령 안)를 꺼냅니다. 앞 옵션(GIT_OPTS)은 건너뜁니다.
const GIT_CALL = new RegExp(`(?:^|[\\s;&|()\`/])git\\)?${GIT_OPTS}\\s+(\\S+)([^;&|\\n)]*)`, 'g');
const REMOTE_READ = new Set(['-v', '--verbose', 'show', 'get-url']);
const SUBMODULE_READ = new Set(['status', 'summary']);

/** git config 인자가 설정을 바꾸는지: 바꾸는 옵션·하위 명령이나 모르는(줄여 쓴) 옵션이 있거나, 읽기 옵션 없이 키와 값을 함께 주면 바꾸기. 키 하나만이면 읽기. */
function configWrites(args) {
  const c = readConfigArgs(args);
  return c.write || c.unknown || (!c.read && c.pos.length >= 2);
}
const cloneSets = (args) => { const c = readCloneArgs(args); return c.set.length > 0 || c.other; };

/**
 * git 명령 글이 다음 git 실행의 동작을 바꾸는지(순수 함수): 설정·원격·작업 트리·하위 모듈을 바꾸는 꼴과 그 자리의 설정(-c·--config-env),
 * update-index·hook, clone·init 의 -c·--config·--template 은 묻습니다. 읽기 꼴(git remote -v, git config --get …, git config user.name,
 * git worktree list, git submodule status)은 묻지 않습니다. 실행 파일 경로(/usr/bin/git)와 $(which git) 꼴도 봅니다.
 */
export function gitChanges(text) {
  for (const m of String(text).matchAll(GIT_CALL)) {
    const sub = m[1];
    const args = m[2].trim().split(/\s+/).filter(Boolean);
    // 위 GIT_OPTS 가 모르는 앞 옵션(-c·--config-env·--exec-path=… 등): 뒤의 하위 명령을 볼 수 없어 바꾸는 것으로. 판·도움말 보기만 빼요
    if (sub.startsWith('-')) { if (/^(?:-[vh]|--(?:version|help|exec-path|html-path|man-path|info-path))$/.test(sub)) continue; return true; }
    if (sub === 'update-index' || sub === 'hook') return true;
    if (sub === 'config' && configWrites(args)) return true;
    if (sub === 'remote' && args.some((a) => !['-v', '--verbose'].includes(a)) && !REMOTE_READ.has(args.find((a) => !['-v', '--verbose'].includes(a)))) return true; // git remote -v add 도 더하기예요
    if (sub === 'worktree' && args[0] !== 'list') return true;
    if (sub === 'submodule' && args.length && !SUBMODULE_READ.has(args[0])) return true;
    if (sub === 'clone' && cloneSets(args)) return true;
    if (sub === 'init' && args.some((a) => /^--te/.test(a))) return true;
  }
  return false;
}

// 명령 글의 낱말 하나가 보호하는 곳을 가리키는지. 글롭이 든 낱말은 펼친 뒤의 이름으로, 그 밖은 경로로 봅니다
// (작업 폴더 안 절대 경로는 폴더 기준으로: 작업 폴더가 .claude/worktrees 아래여도 cd 마다 묻지 않게).
// broad: 넓은 글롭(*, *.md 처럼 보호 이름이 아닌 것과도 맞는 것)도 셀지. 고치는 명령일 때만 셉니다(ls *.md·grep foo * 는 묻지 않음).
function guardedWord(cwd, word, broad = false) {
  if (!word || word === '.' || word === '-') return false;
  const w = word.replace(/^~(?=\/|$)/, homedir());
  if (hasGlob(w)) {
    const root = resolve(cwd);
    const inside = w.startsWith('/') && (w === root || w.startsWith(root + sep));
    return guardedPattern(inside ? w.slice(root.length + 1) : w, { broad });
  }
  return guardedTarget(cwd, w);
}

// 파일을 고치거나 옮기는 명령(이 이름이 낱말로 나오면). 같은 단순 명령 안에 넓은 글롭이 함께 있으면 묻습니다(cp x *.md, rm -rf *).
const WRITE_CMDS = new Set(['tee', 'mv', 'cp', 'rm', 'ln', 'touch', 'install', 'rsync', 'truncate', 'dd', 'chmod', 'chown', 'patch', 'unzip', 'tar']);
// 제자리 고치기 옵션은 그 명령에서만 고치기입니다(grep -i 는 대소문자 무시).
const INPLACE_CMDS = new Set(['sed', 'perl', 'ruby']);
// 읽기만 하는 명령: 이 명령으로 시작하는 단순 명령은 인자에 보호 이름이 있어도 묻지 않아요(2026-12-16 소유자: 자동인데
// `grep --exclude-dir=.git …` 같은 찾기마다 물어 쓸 수 없음). 보호 목록은 다음 실행을 바꾸는 쓰기를 막는 것이고, 읽기 도구(Read·Grep)도 묻지 않아요.
// cd 는 넣지 않아요(cd .git && sed -i … config 처럼 상대 경로로 쓰는 우회). 리다이렉트 대상(> .git/x, < .git/config)은 위에서 따로 보고, 쓰는 옵션이 있는 명령(sort -o·uniq 출력·tree -o·find -delete·rg --pre)은 넣지 않아요.
const READ_ONLY_CMDS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ls', 'cat', 'head', 'tail', 'wc', 'cut', 'pwd', 'echo', 'printf', 'stat', 'du', 'diff', 'cmp', 'basename', 'dirname', 'realpath', 'readlink', 'which', 'jq', 'nl', 'tr', 'column']);

/**
 * heredoc 본문을 떼어 냅니다(순수 함수). 본문은 셸 낱말이 아니라 명령에 넘기는 데이터라, 글롭·리다이렉트 표시로 보지 않습니다.
 * @returns {{ shell: string, bodies: string[] }} shell: 본문을 뺀 명령 글, bodies: 본문들(끝 표지 줄이 없으면 끝까지)
 */
export function splitHeredocs(command) {
  const shell = [];
  const bodies = [];
  const waiting = []; // 이 줄에서 연 heredoc 들의 끝 표지(차례대로)
  let body = null;
  for (const line of String(command).split('\n')) {
    if (body) {
      if ((body.strip ? line.replace(/^\t+/, '') : line) === body.tag) {
        bodies.push(body.lines.join('\n'));
        body = waiting.shift() || null;
      } else body.lines.push(line);
      continue;
    }
    shell.push(line);
    for (const m of line.matchAll(/(?<!<)<<(-?)\s*(['"]?)([A-Za-z_][\w.-]*)\2/g)) waiting.push({ tag: m[3], strip: m[1] === '-', lines: [] });
    body = waiting.shift() || null;
  }
  if (body) bodies.push(body.lines.join('\n'));
  for (const w of waiting) bodies.push(w.lines.join('\n'));
  return { shell: shell.join('\n'), bodies };
}

// 셸 변수·특수 매개변수와 산술은 글롭이 아닙니다($? $* $@ $# ${a#*/} $((a*2))). 판정 전에 이름 하나로 바꿉니다.
function dropShellVars(text) {
  return replaceSpans(replaceSpans(text, /\$\(\(/g, /\)\)/g, () => ' VAR '), /\$\{/g, /\}/g, () => 'VAR').replace(/\$[?*@#$!\-0-9]/g, 'VAR');
}

// 한 단순 명령(파이프·;·&&·||·& 로 나뉜 덩어리)을 봅니다. 리다이렉트는 대상 경로만 판정하고(2>&1·/dev/null·/tmp 는 보호 대상 아님),
// 남은 낱말은 경로로 봅니다. 넓은 글롭은 이 덩어리가 파일을 고치는 명령일 때만 셉니다.
function guardedSimple(cwd, part) {
  const targets = [];
  const rest = part
    .replace(/<<-?\s*(['"]?)[A-Za-z_][\w.-]*\1/g, ' ') // heredoc 여는 표지(본문은 따로 봄) // hangul-ok: comment (the quote in the regex confuses the comment stripper)
    .replace(/(?:(?<!\d)\d+)?(?:>>?\|?|<(?![<(]))\s*([^\s;&|<>()`]+)/g, (_, t) => { targets.push(t); return ' '; });
  if (targets.some((t) => (hasGlob(t) ? guardedPattern(t, { broad: true }) : guardedWord(cwd, t)))) return true;
  const words = rest.split(SHELL_SPLIT).flatMap((w) => (hasGlob(w) ? [w] : w.split(','))).filter(Boolean);
  const names = words.map((w) => w.split('/').pop());
  if (READ_ONLY_CMDS.has(names[0]) && !words.includes('--pre')) return false; // 읽기만 하는 명령(리다이렉트 대상은 위에서 봄)
  const writes = names.some((n) => WRITE_CMDS.has(n))
    || (names.some((n) => INPLACE_CMDS.has(n)) && words.some((w) => /^-i/.test(w) || w === '--in-place'))
    || words.some((w) => w === '-delete' || w === '--write');
  return words.some((word) => guardedWord(cwd, word, writes));
}

// heredoc 본문(데이터)에서 보호 이름이 글자로 드러나는지: 공백·따옴표·괄호 등으로 나눈 토막마다 경로로 봅니다.
// 글롭 글자가 든 토막(파이썬 *args, 마크다운 **)은 보지 않고, 작업 폴더 안 절대 경로는 폴더 기준으로 봅니다(파일을 읽지 않는 빠른 판정).
function guardedBody(cwd, body) {
  const root = resolve(cwd);
  return body.split(/[\s'"`=,;:()[\]{}<>|&]+/).some((t) => {
    if (!t || t === '.' || hasGlob(t)) return false;
    const w = t.replace(/^~(?=\/|$)/, homedir());
    return guardedPath(w.startsWith(`${root}/`) ? w.slice(root.length + 1) : w);
  });
}

/**
 * 셸 명령 글이 보호하는 곳을 다루거나 git 설정·훅을 바꾸는지(순수 함수). 따옴표·\ 를 지운 꼴로도 봅니다(.gi''t·.g\it 우회 막기).
 * heredoc 본문은 데이터로 따로 봅니다(보호 이름이 글자로 드러나거나 git 설정을 바꾸는 글이면 물음).
 */
export function guardedCommand(cwd, command) {
  if (typeof command !== 'string') return true;
  const { shell, bodies } = splitHeredocs(command);
  // 본문도 따옴표·\ 를 지운 꼴로 git 설정 바꾸기를 봅니다(os.system('git config …') 처럼 글자 안에 든 명령).
  if (bodies.some((b) => gitChanges(b) || gitChanges(b.replace(/['"\\]/g, ' ')) || guardedBody(cwd, b))) return true;
  const forms = [shell, shell.replace(/['"\\]/g, '')];
  return forms.some((text) => {
    if (gitChanges(text)) return true;
    // 리다이렉트의 & 를 명령 나눔과 헷갈리지 않게 먼저 지웁니다(2>&1, >&2, &>).
    const clean = dropShellVars(text).replace(/(?:(?<!\d)\d+)?>&(?:\d+|-)/g, ' ').replace(/&>>?/g, ' > ');
    return clean.split(/\n|;|&&|\|\||\||&/).some((part) => guardedSimple(cwd, part));
  });
}

// 맨 이름(CLAUDE.md·AGENTS.md)도 경로일 수 있어 줄바꿈 없는 짧은 글은 모두 봅니다. 배열·객체는 여덟째 층까지, 값은 500개까지 봅니다.
// 그보다 크거나 깊으면 다 볼 수 없으므로 보수적으로 묻습니다(too).
function pathLikeValues(input, depth = 0, out = []) {
  for (const v of Object.values(input || {})) {
    if (out.length > 500) { out.too = true; return out; }
    if (typeof v === 'string') { if (v.length <= 4096 && !/[\r\n]/.test(v)) out.push(v); }
    else if (v && typeof v === 'object') {
      if (depth >= 8) { out.too = true; return out; }
      pathLikeValues(v, depth + 1, out);
    }
  }
  return out;
}

/**
 * 다음 실행의 권한·동작을 바꾸는 곳(workGuard.mjs: .git·.claude·.codex·.mcp.json·CLAUDE.md·AGENTS.md·.husky·.vscode·.github/workflows·.cursor·.omx·.omp·mcp.json·.opencode·opencode.json 등)을
 * 다루는 도구 호출인지(순수 함수). 승인 방식(편집 자동 수락·자동 포함)과 상관없이 이것은 늘 앱의 승인 카드로 묻습니다.
 * - 파일 수정 도구(Edit·Write·MultiEdit·NotebookEdit): 대상 경로로 봅니다.
 * - 명령(Bash, 그리고 입력에 command 글이 있는 다른 셸 도구): 명령 글에 보호하는 경로가 낱말로 나오거나(글롭·따옴표로 쪼갠 꼴 포함)
 *   git 설정·훅·원격을 바꾸는 명령이면 묻습니다. 읽기인지 쓰기인지는 글만으로 가릴 수 없어, 그 경로를 다루는 명령은 모두 묻습니다.
 * - MCP 도구: 입력 값 가운데 경로처럼 보이는 글이 보호하는 곳을 가리키면 묻습니다.
 * 설계 한계: 셸이 실행할 때 비로소 만들어지는 이름(변수 펼침 ${d}t, $'\x2egit', printf 로 만든 경로, python -c 안에서 이어 붙인 글자)은
 * 명령 글만 보고 알 수 없어 잡지 못합니다(docs/features.md). 이런 명령이 묻지 않고 도는 것은 고른 승인 방식과 허용 규칙이 허용할 때뿐입니다.
 */
export function guardedWrite(cwd, toolName, input) {
  if (!input || typeof input !== 'object') return false;
  if (EDIT_TOOLS.has(toolName)) {
    // 경로 칸에 글자가 아닌 값이 오면 확인할 수 없으므로 묻습니다.
    const given = [input.file_path, input.notebook_path].filter((v) => v !== undefined && v !== null && v !== '');
    if (given.some((v) => typeof v !== 'string')) return true;
    return given.some((t) => guardedTarget(cwd, t));
  }
  if (toolName === 'Bash') return guardedCommand(cwd, input.command);
  if (typeof input.command === 'string' && !READ_ONLY_TOOLS.has(toolName)) return guardedCommand(cwd, input.command);
  if (String(toolName).startsWith('mcp__')) {
    const values = pathLikeValues(input);
    return !!values.too || values.some((v) => guardedWord(cwd, v));
  }
  return false;
}

/**
 * 내 비공개 대화·흐름 작업의 PreToolUse 훅(승인 방식과 상관없이 늘 붙임).
 * - 파일을 고치기 직전에 원래 내용을 알려(onEdit) 되돌릴 수 있게 합니다(허용 여부는 바꾸지 않음).
 * - guard(작업 흐름에서만 켬): 보호하는 곳에 쓰려는 호출(guardedWrite)은 여기서 앱의 승인 카드로 묻고(approve), 답에 따라 허용·거절을 정합니다.
 *   내 비공개 대화(guard 끔)에서는 Claude Code 의 승인 방식·권한 규칙을 그대로 따르고 이 훅은 되돌리기용 보관만 합니다.
 *   편집 자동 수락·자동 모드에서는 Claude Code 가 canUseTool 을 부르지 않고 넘어갈 수 있어, 도구가 돌기 전에 오는 훅에서 막습니다.
 *   훅의 허용은 내 설정의 거절 규칙을 넘지 못합니다(Claude Code 규칙).
 */
// 보호 목록 훅의 매처 옵션: 시간 제한(초). 승인 카드에는 기한이 없어, 훅도 Claude Code 가 받는 가장 긴 시간으로 둡니다.
// Claude Code 는 콜백 훅의 시간 제한을 2^31-1ms(약 24.8일)로 자릅니다(2.1.322 실측: rs() 의 Math.min(timeoutMs, Hc), Hc=2147483647). 그보다 길게 주면 잘리므로 그 아래 값.
// 훅 안의 기다림(GUARD_WAIT_MS)이 이보다 먼저 끝나 거절하므로, 훅이 시간 초과로 '그냥 진행'되지 않습니다.
// onFailure: 'block' 은 넣지 않습니다: Claude Code 2.1.308 은 이 옵션을 받지 않아 초기화를 거절합니다(실측). 대신 훅이 실패하지 않게 만듭니다.
export const GUARD_HOOK = { timeout: 2147483 };
// 보호 훅이 물을 때 승인 카드에 보일 까닭(Claude Code 가 canUseTool 로 물을 때는 따로 적지 않음)
export const guardReason = () => t('agents.claude.guardReason');
// 서비스 봇 실행의 보호 목록 까닭: '나 대신 판단'·'모든 권한'이면 묻지 않으므로 '늘'이 아니에요
export const botGuardReason = () => t('agents.claude.guardReasonBot');
// 훅 안에서 승인 카드의 답을 기다리는 최대 시간: 훅 시간 제한보다 1분 짧게(약 24.8일, setTimeout 상한 2^31-1ms 안). 넘으면 거절.
export const GUARD_WAIT_MS = (GUARD_HOOK.timeout - 60) * 1000;

// force: 서비스 봇 실행의 바깥 쓰기 강제 승인(serviceBots/extGuard.mjs forcedApproval). 돌려준 값이 있으면 보호 목록과 같이 어느 승인 방식에서든 물어요(기억하지 않음).
// again: [항상 승인]을 되돌린 규칙에 맞는 호출인지(ruleUndo.mjs askAgainOf). 열린 세션이 그 규칙을 아직 들고 있어 훅이 다시 물어요. 'cli' 면 훅이 묻지 않고 Claude Code 가 묻게 해요.
// memory: 앱이 적으라고 시킨 기억 파일만 고치는지 보는 함수(memoryFile.mjs). 그 고침은 어느 승인 방식에서도, 보호 목록이어도 묻지 않아요.
export function chatPreToolUse({ cwd, onEdit, onEditDone, approve, waitMs = GUARD_WAIT_MS, guard = true, force = null, guardWhy = '', again = null, memory = null }) {
  const decide = (ok, how = '') => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: ok ? 'allow' : 'deny', permissionDecisionReason: ok ? '담당자가 승인했어요.' : denyMessage(how) } }); // hangul-ok: AI-facing text the model reads
  // 훅이 던지거나 시간을 넘기면 Claude Code 는 그 도구를 그냥 진행합니다(onFailure: block 은 지금 판이 받지 않음). 그래서 훅은 실패하지 않게 만듭니다:
  // 판정 전이나 묻는 중에 예외가 나면 보호 대상(또는 아직 모름)은 거절, 아니면 통과. 기다림은 훅 시간 제한보다 먼저 끝내고 답이 없으면 거절.
  return async (input, toolUseId, opts = {}) => {
    let guarded = true; // 판정하기 전의 예외는 보호 대상으로 봄
    let edit = ''; // 도구 호출 번호
    const deny = (how) => { try { tellEdit({ cwd, onEdit }, input?.tool_name, input?.tool_input, { edit, dropped: 'denied' }); } catch {} return decide(false, how); };
    try {
      edit = String(input?.tool_use_id || toolUseId || '');
      const name = input?.tool_name;
      const args = input?.tool_input || {};
      const target = args.file_path || args.notebook_path;
      // agent: 하위 에이전트 안에서 부른 도구면 그 에이전트 번호(BaseHookInput.agent_id, sdk.d.ts 0.3.336) — 차례 사이 편집 줄이 "누가 고쳤는지" 말하는 근거
      const by = typeof input?.agent_id === 'string' && input.agent_id ? { agent: input.agent_id.slice(0, 80) } : {};
      if (onEdit && EDIT_TOOLS.has(name) && typeof target === 'string') { try { onEdit(resolve(cwd, target), onEditDone || by.agent ? { ...(onEditDone ? { completionExpected: true, edit } : {}), ...by } : undefined); } catch {} }
      const forced = force ? force(name, args) : null;
      if (!forced && claudeMemoryWrite(memory, name, args, String(input?.permission_mode || ''))) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Oh! About이 적으라고 한 기억 파일이에요.' } }; // hangul-ok: AI-facing text the model reads
      const guardHit = guard && guardedWrite(cwd, name, args);
      const back = !forced && !guardHit && again?.(name, args, String(input?.permission_mode || ''));
      guarded = !!forced || guardHit || !!back;
      if (!guarded) return { continue: true };
      if (back === 'cli') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' } }; // 사이트는 Claude Code 만 알아요: canUseTool 로 사이트와 함께 물어 와요
      // 바로 던져도 거절로 끝나게 묻는 일을 감싸고, 기다림 타이머는 답이 나면(성공·실패 모두) 지웁니다.
      const settled = { edit }; // 승인 카드가 끝난 방식(기다림이 끝났으면 AI 에게 그렇게 알림)
      const asked = (async () => (forced
        ? approve(name, args, opts.signal, input?.mcp_server?.name, false, 'forced', null, settled, { reason: `${forced.what} · ${forced.reason}`, why: `${forced.what} · ${forced.reason}`, agentReason: '', noRemember: true, forced: true })
        : !guardHit ? approve(name, args, opts.signal, input?.mcp_server?.name, false, 'claude', null, settled)
        : approve(name, args, opts.signal, input?.mcp_server?.name, false, 'guard', null, settled, guardWhy ? { reason: guardWhy, why: guardWhy, agentReason: '' } : null)))();
      let timer = null;
      const timedOut = new Promise((done) => { timer = setTimeout(() => { settled.how = 'timeout'; done(false); }, waitMs); });
      const ok = await Promise.race([asked, timedOut]).finally(() => clearTimeout(timer));
      return ok === true ? decide(true) : deny(settled.how);
    } catch {
      return guarded ? deny() : { continue: true };
    }
  };
}

/** 고침 하나(options.edit: 도구 호출 번호)에 생긴 일을 되돌리기 보관에 알려요: 묻기 시작함·승인함·쓰지 않고 끝남(undo.mjs keep) */
function tellEdit({ cwd, onEdit }, name, input, options) {
  const target = EDIT_TOOLS.has(name) && (input?.file_path || input?.notebook_path);
  if (onEdit && options.edit && typeof target === 'string' && target) { try { onEdit(resolve(cwd, target), options); } catch {} }
}

/**
 * 승인 카드를 거치지 않고 끝난 고침(권한 규칙·승인 방식·다른 훅이 막음, 도구가 실패함)을 메시지에서 찾아 알려요.
 * 권한 규칙이 막은 고침에는 PostToolUse·PostToolUseFailure 훅이 불리지 않아서 도구 결과(tool_result 의 is_error)로 봐요. drop(도구 이름, 입력, 호출 번호, 'denied'·'failed')
 */
function droppedEdits(drop) {
  const open = new Map(); // 도구 호출 번호 → 도구 이름과 입력
  return (msg) => {
    for (const c of Array.isArray(msg?.message?.content) ? msg.message.content : []) {
      if (msg.type === 'assistant' && c.type === 'tool_use' && EDIT_TOOLS.has(c.name)) open.set(c.id, c);
      if (msg.type !== 'user' || c.type !== 'tool_result' || !open.has(c.tool_use_id)) continue;
      const { name, input } = open.get(c.tool_use_id);
      open.delete(c.tool_use_id);
      if (c.is_error) drop(name, input, c.tool_use_id, claudeResultStatus(true, resultText(c.content)) === 'denied' ? 'denied' : 'failed');
    }
  };
}

// 성공한 편집 도구 뒤에만 호출되는 경계입니다. PreToolUse에서 이미 보관을 시작했지만,
// 이 콜백은 실제 편집이 끝났다는 사실을 keeper에 알려 같은 경로의 다음 변경과 구분할 수 있게 합니다.
// PostToolUseFailure에는 이 훅이 호출되지 않으므로 실패·거절된 편집은 완료로 표시하지 않습니다.
export function chatPostToolUse({ cwd, onEditDone }) {
  return async (input = {}, toolUseId = '') => {
    if (input.hook_event_name && input.hook_event_name !== 'PostToolUse') return {};
    const name = input.tool_name;
    const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
    if (onEditDone && EDIT_TOOLS.has(name) && typeof target === 'string') {
      try { onEditDone(resolve(cwd, target), String(input.tool_use_id || toolUseId || '')); } catch {}
    }
    return {};
  };
}

/** 실패한 고침(PostToolUseFailure)을 되돌리기 보관에 알려요. 일부를 썼을 수 있어 거절과 다르게 봐요 */
function chatPostToolFailure({ cwd, onEdit }) {
  return async (input, toolUseId = '') => {
    try { tellEdit({ cwd, onEdit }, input.tool_name, input.tool_input, { edit: String(input.tool_use_id || toolUseId || ''), dropped: 'failed' }); } catch {}
    return {};
  };
}

// 3b 검토 G4: 옛 "내 AI에게 맡기기"(mode 'task')의 실행 갈래(정책·훅·승인 글)는 맡기기와 함께 없앴어요. 실행 방식은 chat·question(-own)·summary 뿐이에요.

/**
 * Claude Code 에 넘길 실행 옵션을 만듭니다(순수 함수: 권한 확인 함수는 runClaudeOnce 가 붙입니다).
 * 질문 조사·요약에서는 내 Claude 설정(허용 규칙·MCP·플러그인·훅·CLAUDE.md·메모리)을 싣지 않습니다. 로그인은 그대로 씁니다.
 */
// noRecord: ~/.claude 에 세션 기록을 남기지 않습니다(앞 세션도 잇지 않음). 질문 조사·할 일 제안·요약은 이미 늘 그렇게 돌고(아래 claudeOptionsBase),
// 이 표시는 그 밖의 실행에도 다른 사람의 글이 실리면 기록을 남기지 않도록 겹쳐 겁니다(최근 대화 참고를 켠 방의 질문 조사에서 왔던 표시).
// botRun(서비스 봇 주인 방식 실행): 봇 폴더·저장소의 프로젝트 설정(CLAUDE.md·.claude/settings.json)만 읽고, 내 사용자 설정(~/.claude 의 CLAUDE.md·훅·
// 플러그인·허용 규칙)과 자동 메모리는 싣지 않아요. 봇은 자기 SOUL.md·MEMORY.md(지침에 넣음)로 일해요. 로그인·접속 칸(userLogin)만 옮겨요.
// readOnlyDirs(botRun 만): 읽기만 여는 폴더(서비스 봇 설정의 "읽을 폴더", 보안 리뷰 H4). additionalDirectories(쓰기까지 자동 수락)로 열지 않고
//   Read 허용 규칙으로만 열고, Edit·Write 거절 규칙을 둬요(거절 규칙은 어느 권한 방식에서도 이겨요).
// testIsolate (dev-only flow simulator hook, simHooks.mjs ROOM_TEST_AI_ISOLATE): every run loads no user/project settings, instructions,
// memory, plugins or MCP, only the file's MCP servers. null (default when the hook is off) leaves the options unchanged.
// ownerMcpFile(botRun 만): 주인 방식 봇 실행에 실을 내 MCP 서버 정의를 담은 파일(serviceBots/ownerMcp.mjs·mcpConfigFile.mjs: ~/.claude.json 의 mcpServers + 켠 플러그인이 주는 MCP 서버).
//   플러그인은 켜지 않고(plugins: []) 서버 정의만 옮겨요. 지침·훅·스킬·허용 규칙은 여전히 싣지 않아요.
// tools: 앱에 추가한 도구(tools/runs.mjs). 내가 시킨 대화·흐름 작업에만 부른 쪽이 넘겨요(남의 질문·요약·서비스 봇에는 넘기지 않음). 시험 격리에서도 실려요(시험 앱의 것).
// chrome: 내 대화(chat)에서 Claude in Chrome 을 켜요(claudeChromeOn). 서비스 봇 실행·시험 격리에서는 내 브라우저·로그인에 닿지 않게 켜지 않아요.
export function claudeOptions({ noRecord = false, botRun = false, userLogin = null, readOnlyDirs = [], ownerMcpFile = '', mcp = null, chrome = false, testIsolate = testIsolation(), tools = null, ...args }) {
  // Sim isolation: never follow the person's own permission mode (defaultMode in ~/.claude/settings.json); the app's own default applies.
  const options = claudeOptionsBase(testIsolate ? { ...args, userMode: '' } : args);
  if (args.mode === 'ask') {
    options.mcpServers = { ohabout: mcp?.ohabout };
    options.allowedTools = [...ASK_ALLOWED, ...options.allowedTools];
    options.maxTurns = ASK_TOOL_LIMITS.calls + 2 + (args.web ? WEB_MAX_TURNS : 0);
  }
  if (noRecord) {
    options.persistSession = false;
    delete options.resume;
  }
  if (botRun && (args.mode || 'chat') === 'chat') {
    options.settingSources = ['project', 'local'];
    options.plugins = [];
    options.settings = { ...(options.settings || {}), ...(userLogin?.settings || {}), autoMemoryEnabled: false };
    // 내 MCP 서버: 정의를 담은 파일 경로만 인자로 넘겨요(비밀값이 프로세스 인자에 남지 않게, serviceBots/mcpConfigFile.mjs)
    if (typeof ownerMcpFile === 'string' && ownerMcpFile.startsWith('/')) options.extraArgs = { ...(options.extraArgs || {}), 'mcp-config': ownerMcpFile };
    if (userLogin?.env && Object.keys(userLogin.env).length) options.env = { ...userLogin.env, ...(options.env || {}) };
    const ro = readOnlyDirs.filter((d) => typeof d === 'string' && d.startsWith('/') && !/[\0\n\r()*?[\]{}]/.test(d)).map((d) => d.replace(/\/+$/, '') || '/');
    if (ro.length) {
      const at = (tool, d) => `${tool}(/${d === '/' ? '' : d}/**)`;
      const perm = options.settings.permissions || {};
      options.settings.permissions = {
        ...perm,
        allow: [...(perm.allow || []), ...ro.flatMap((d) => [at('Read', d)])],
        deny: [...(perm.deny || []), ...ro.flatMap((d) => [at('Edit', d), at('Write', d), at('MultiEdit', d), at('NotebookEdit', d)])],
      };
    }
  }
  if (chrome === true && (args.mode || 'chat') === 'chat' && !botRun && !testIsolate) options.extraArgs = { ...(options.extraArgs || {}), chrome: null };
  return withClaudeTools(isolatedAiOptions('claude', options, testIsolate), tools);
}

/** 앱에 추가한 도구 가운데 이 폴더의 내 대화에 실을 것(tools/runs.mjs). 내 Claude 에 이미 있는 이름은 빼요 */
async function claudeAppTools(cwd, signal) {
  if (!hasTools()) return null;
  const mine = testIsolation() ? null : claudeTools(cwd);
  return appTools({ cwd, signal, own: mine ? { ...ownOf('claude', { cwd }), plugins: mine.plugins, mcps: mine.mcpServers.map((m) => m.name) } : {} });
}

function claudeOptionsBase({ mode = 'chat', cwd, system, readDirs = [], model, sessionId, bin, env, aiOptions = {}, userMode = '', work = false, workspaceOpening = false, mine = false, askSummaries = false, web = false }) {
  // 내 AI 세부 설정(추론 강도·생각하기·빠른 모드·승인 방식). 승인 방식은 내 비공개 대화·흐름 작업에서만 바뀝니다.
  const tuned = claudeRunOptions(aiOptions, mode);
  // 권한 모드는 늘 명시합니다(주지 않으면 Claude Code 가 스스로 고르는데, 설정에 없으면 자동 승인(auto)으로 시작할 수 있음).
  // 내 비공개 대화: 앱에서 고른 승인 방식(Claude Code 의 모드 그대로, 모든 권한 건너뛰기 포함), 고르지 않았으면 내 Claude 설정의 권한 모드(userMode), 없으면 매번 묻기.
  // 흐름 작업(내가 승인한 할 일): 같은 승인 방식을 따르되, 일을 하는 것이 목적이라 계획 모드(plan)·묻지 않고 거절(dontAsk)은 매번 묻기로 돌립니다.
  // 기준 문서 조사(mine): 내 채널의 일이라 그 채널에서 고른 승인 방식(없으면 내 Claude 설정)을 따릅니다(briefMode). 파일 수정은 앱이 막습니다.
  // 질문 조사·요약: 늘 기본(모든 권한 건너뛰기는 내가 시킨 내 비공개 대화·작업 흐름에서만).
  const brief = mode === 'question-own' && mine === true;
  const chosen = mode === 'chat' ? claudeMode({ permission: tuned.permissionMode }, userMode) : brief ? briefMode(claudeMode({ permission: aiOptions?.permission }, userMode)) : 'default';
  const options = { cwd, env, permissionMode: mode === 'chat' && work && !workspaceOpening ? workMode(chosen) : chosen };
  // 모든 권한 건너뛰기는 SDK 가 이 표시를 함께 요구합니다(고를 때 메인 프로세스의 확인 창을 거쳤거나 내 Claude 설정의 기본 모드).
  if (options.permissionMode === 'bypassPermissions') options.allowDangerouslySkipPermissions = true;
  if (bin) options.pathToClaudeCodeExecutable = bin;
  if (model && model !== 'default') options.model = model; // 고르지 않으면 Claude Code의 기본 모델
  if (tuned.effort) options.effort = tuned.effort;
  if (tuned.thinking) options.thinking = tuned.thinking;
  // 빠른 모드는 flag 설정으로만 켤 수 있습니다. 아래에서 settings 를 새로 정하는 경우에도 합쳐 둡니다.
  const fast = tuned.fastMode ? { fastMode: true } : {};
  if (tuned.fastMode) options.settings = { ...fast };
  if (mode === 'chat' || mode === 'question-own') {
    // 내 설정 그대로: 사용자·프로젝트 설정, MCP 서버, 플러그인을 평소처럼 씁니다.
    options.systemPrompt = { type: 'preset', preset: 'claude_code', append: system };
    options.settingSources = ['user', 'project', 'local'];
    if (readDirs.length) options.additionalDirectories = readDirs;
    if (sessionId) options.resume = sessionId;
    // 생각 요약: 내 설정에 정한 값이 없을 때만 켭니다(내 비공개 대화). 빠른 모드 등 위에서 정한 flag 설정과 합칩니다.
    if (mode === 'chat' && askSummaries) options.settings = { ...(options.settings || {}), showThinkingSummaries: true };
    // 사용 한도에 걸리면 Claude Code 가 스스로 기다렸다 이어 가지 않게 합니다(앱이 limitWait.mjs 로 이어 가므로 두 번 돌지 않게, 설계 4.4).
    // SDK 설정 autoContinueAtUsageLimit(sdk.d.ts 0.3.336 Settings, 기본 true) — 터미널의 기다림과 같은 것이라 앱 세션에서는 끕니다.
    if (mode === 'chat') options.settings = { ...(options.settings || {}), autoContinueAtUsageLimit: false };
    if (mode === 'question-own') {
      options.settings = { ...fast, permissions: { deny: claudeReadDeny() } };
      options.maxTurns = INVESTIGATE_MAX_TURNS;
      // 질문 조사·할 일 제안은 일회용 세션: 이 Mac 의 세션 목록에 남기지 않고 이어 가지도 않습니다(방마다 내 AI 세션은 하나).
      options.persistSession = false;
      delete options.resume;
    }
    return options;
  }
  // 안전 실행: 파일 설정을 하나도 읽지 않고, MCP·플러그인·스킬·하위 에이전트 없이 돕니다.
  options.settingSources = [];
  options.strictMcpConfig = true;
  options.mcpServers = {};
  options.plugins = [];
  options.skills = [];
  options.agents = {};
  options.allowedTools = [];
  options.settings = { ...fast, autoMemoryEnabled: false, permissions: { deny: claudeReadDeny() } };
  if (mode === 'summary' || mode === 'ask') {
    // 요약·묻기: 도구 없이, 이어 가지 않는 일회용 세션에서 한 번만 답합니다. 기록 파일도 남기지 않습니다.
    options.systemPrompt = system;
    // web: 웹 찾기·읽기 둘만 싣고 묻지 않고 써요. 여러 번 찾아보고 답하게 차례도 늘려요.
    options.tools = web ? [...WEB_TOOLS] : [];
    if (web) options.allowedTools = [...WEB_TOOLS];
    options.disallowedTools = [...INVESTIGATE_TOOLS, ...BLOCKED_TOOLS].filter((n) => !web || !WEB_TOOLS.includes(n));
    options.maxTurns = web ? WEB_MAX_TURNS : 1; // 묻기는 claudeOptions 에서 도구 호출 수에 맞춰 늘려요.
    options.persistSession = false;
    return options;
  }
  options.systemPrompt = { type: 'preset', preset: 'claude_code', append: system };
  options.tools = [...INVESTIGATE_TOOLS];
  options.disallowedTools = [...BLOCKED_TOOLS];
  options.maxTurns = INVESTIGATE_MAX_TURNS;
  if (readDirs.length) options.additionalDirectories = readDirs;
  // 질문 조사·할 일 제안은 일회용 세션: 기록 파일을 남기지 않고 이어 가지도 않습니다(다시 조사할 때는 이전 결과를 프롬프트에 넣어 새로 돌림).
  options.persistSession = false;
  return options;
}

// 모델 목록과 사용 한도: 대화를 시작하지 않고(입력을 주지 않고) Claude Code 에 물어봅니다. 토큰은 쓰지 않습니다.
const LIMIT_LABEL = { five_hour: 'fiveHour', seven_day: 'weekly', seven_day_opus: 'weeklyOpus', seven_day_sonnet: 'weeklySonnet' }; // 구간 코드(agents.limit.<코드> 사전 글, 폰은 코드로 자기 언어 이름표를 만듦)
let infoCache = null;
let infoLoad = null; // 도는 조회가 있으면 같이 기다립니다(방을 빨리 오갈 때 Claude 를 여러 번 띄우지 않게).
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
export function claudeInfo(force = false) {
  if (!force && infoCache && Date.now() - infoCache.at < 60e3) return Promise.resolve(infoCache.data);
  if (infoLoad) return infoLoad;
  infoLoad = loadClaudeInfo().finally(() => { infoLoad = null; });
  return infoLoad;
}
// 안전 실행 전에 접근 토큰이 끝나 있으면 이 조회로 Claude Code 가 스스로 갱신하게 해요(사용 한도를 물을 때 로그인을 씀).
loginRefresh.claude = () => claudeInfo(true);
async function loadClaudeInfo() {
  const data = { models: [], limits: [], plan: null };
  const bin = await locate('claude');
  if (!bin) return data;
  const ac = new AbortController();
  async function* idle() { await new Promise((r) => ac.signal.addEventListener('abort', r)); }
  // 조회만 하는 세션이라 내 Claude 설정(플러그인·훅·MCP)을 싣지 않고, 빈 임시 폴더에서 돌립니다.
  // 내 설정을 실으면 세션을 열 때마다 내 플러그인의 훅이 돌아 앱이 있는 폴더에 상태 파일을 남깁니다. 로그인은 그대로 씁니다.
  const cwd = mkdtempSync(join(tmpdir(), 'ohabout-info-'));
  const q = query({ prompt: idle(), options: { cwd, abortController: ac, env: childEnv(), pathToClaudeCodeExecutable: bin, settingSources: [], strictMcpConfig: true, mcpServers: {}, plugins: [], tools: [], persistSession: false, settings: { autoMemoryEnabled: false } } });
  (async () => { try { for await (const _ of q) { /* 아무 응답도 기다리지 않습니다 */ } } catch {} })();
  try {
    const models = await within(q.supportedModels(), 20000);
    // 모델마다 고를 수 있는 세부 설정: 추론 강도 단계, 빠른 모드, 생각 끄기(CLI 가 돌려주는 supportsThinkingOff)
    // 이 Claude Code 가 쓸 수 있다고 알려 준 모델 전부(별칭 opus·fable 과 claude-fable-5-2 같은 전체 이름 포함). 앱이 목록을 따로 적어 두지 않습니다.
    data.models = models.map((m) => ({
      id: m.value, name: fullModelName(m.displayName, m.description), isDefault: m.value === 'default', description: typeof m.description === 'string' ? m.description : '',
      efforts: m.supportsEffort === false ? [] : m.supportedEffortLevels || [],
      fast: !!m.supportsFastMode, thinkingOff: m.supportsThinkingOff === true,
    }));
    // 모델 목록을 기억할 때 함께 적는 Claude Code 판(모델 목록 보관, modelCatalog.mjs)
    data.version = await within(q.initializationResult(), 5000).then((r) => (typeof r?.claude_code_version === 'string' ? r.claude_code_version : '')).catch(() => '');
    // 한도 조회는 SDK 의 시험 기능이라 없을 수 있습니다. 없으면 한도 없이 모델만 보여 줍니다.
    const usage = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof usage === 'function') {
      const u = await within(usage.call(q, { skipBehaviors: true }), 20000).catch(() => null);
      data.plan = u?.subscription_type || null;
      for (const [key, label] of Object.entries(LIMIT_LABEL)) {
        const w = u?.rate_limits?.[key];
        if (w && typeof w.utilization === 'number') data.limits.push({ label: t(`agents.limit.${label}`), win: { key: label }, used: Math.round(w.utilization), resetsAt: w.resets_at || null });
      }
    }
    infoCache = { at: Date.now(), data };
  } catch {} finally {
    ac.abort();
    setTimeout(() => { try { rmSync(cwd, { recursive: true, force: true }); } catch {} }, 3000).unref?.();
  }
  return data;
}

// "/" 목록: 내 비공개 대화와 같은 조건(내 사용자·프로젝트 설정, 플러그인, 스킬, MCP, 같은 작업 폴더)으로 세션을 열고,
// 입력을 주지 않은 채 명령 목록(supportedCommands)과 MCP 서버 상태(mcpServerStatus)만 읽습니다. 토큰은 쓰지 않습니다.
// 기록 파일은 남기지 않습니다(persistSession: false). 같은 폴더는 5분 동안 다시 묻지 않습니다.
const commandCache = new Map();
const COMMANDS_TTL = 5 * 60e3;
// 같은 폴더의 목록 읽기가 도는 중이면 그 요청을 함께 기다립니다(읽을 때마다 새로 띄우지 않게).
// 화면이 보내는 force(다시 읽기)는 받아 둔 목록이 최소 수명(30초)을 넘겼을 때만 받아들입니다.
const commandLoads = new Map();
const COMMANDS_MIN_AGE = 30e3;
// bot: 서비스 봇 실행(botRun)이 읽는 것만(봇 폴더의 프로젝트 설정, 내 사용자 설정·플러그인·훅 없음). 목록을 읽을 때는 폴더의 훅도 돌리지 않아요.
export function claudeCommands(cwd, { force = false, bot = false } = {}) {
  const key = bot && cwd ? `bot\0${cwd}` : cwd;
  const hit = commandCache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (age < (force ? COMMANDS_MIN_AGE : COMMANDS_TTL)) return Promise.resolve(hit.items);
  const busy = commandLoads.get(key);
  if (busy) return busy;
  const load = loadClaudeCommands(cwd, hit, { key, bot }).finally(() => { if (commandLoads.get(key) === load) commandLoads.delete(key); });
  commandLoads.set(key, load);
  return load;
}
// 읽지 못했고 지난 목록도 없으면 던져요(빈 목록과 달라, 부르는 쪽이 다음에 다시 읽음)
async function loadClaudeCommands(cwd, hit, { key = cwd, bot = false } = {}) {
  if (!cwd) return [];
  const bin = await claudeDeps.locate('claude');
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  const ac = new AbortController();
  async function* idle() { await new Promise((r) => ac.signal.addEventListener('abort', r)); }
  const options = { ...claudeOptions({ mode: 'chat', cwd, system: '', bin, env: childEnv(), botRun: bot }), abortController: ac, persistSession: false };
  if (bot) Object.assign(options, { strictMcpConfig: true, settings: { ...options.settings, disableAllHooks: true } });
  options.spawnClaudeCodeProcess = (o) => spawnClaude(o);
  const q = claudeDeps.query({ prompt: idle(), options });
  (async () => { try { for await (const _ of q) { /* 응답을 기다리지 않습니다 */ } } catch {} })();
  try {
    const commands = await within(q.supportedCommands(), 20000);
    const servers = bot ? [] : await within(q.mcpServerStatus(), 5000).catch(() => []);
    const items = claudeSlashItems(commands, servers);
    commandCache.set(key, { at: Date.now(), items });
    return items;
  } catch (e) {
    if (!hit) throw e;
    return hit.items;
  } finally {
    ac.abort();
  }
}

// 세션 정보 칸의 커넥터·컨텍스트: 지금 도는 실행이 있으면 그 query 에, 없으면 내 비공개 대화와 같은 조건(내 설정·같은 폴더, 세션이 있으면 그 세션)으로
// 잠깐 세션을 열어 입력 없이 제어 요청만 보냅니다(토큰을 쓰지 않음, 기록 파일을 남기지 않음). live: 도는 실행의 control(fn)
async function withControl(cwd, { sessionId = '', live = null, wait = 20000 } = {}, fn) {
  if (live) {
    const r = await live((q) => within(fn(q), wait));
    if (r !== null && r !== undefined) return r;
  }
  const bin = await locate('claude');
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  // 작업 폴더가 없음(지워졌거나 아직 고르지 않음): 설치 문제가 아니라 다시 연결하거나 고르면 풀려요(영구 실패로 세지 않음).
  if (!cwd) throw ownError(t('agents.claude.noFolder'), { code: 'folder_missing' });
  const ac = new AbortController();
  async function* idle() { await new Promise((r) => ac.signal.addEventListener('abort', r)); }
  const options = { ...claudeOptions({ mode: 'chat', cwd, system: '', bin, env: childEnv(), sessionId: sessionId || undefined }), abortController: ac, persistSession: false };
  options.spawnClaudeCodeProcess = (o) => spawnClaude(o);
  const q = query({ prompt: idle(), options });
  (async () => { try { for await (const _ of q) { /* 응답을 기다리지 않습니다 */ } } catch {} })();
  try {
    return await within(fn(q), wait);
  } finally {
    ac.abort();
  }
}

/**
 * MCP 서버 보기·다시 연결·켜고 끄기(Claude Code 의 /mcp 와 같음). SDK Query.reconnectMcpServer·toggleMcpServer·mcpServerStatus.
 * 켜고 끄기는 Claude Code 가 그 폴더의 설정에 기억합니다(다음 실행에도 그대로). 바꾼 뒤에는 "/" 목록을 다시 읽게 캐시를 비웁니다.
 */
const mcpCache = new Map(); // 폴더 → { at, rows } 목록 보기는 1분 동안 다시 띄우지 않습니다(칸을 열 때마다 Claude Code 를 띄우지 않게).
export async function claudeMcp(cwd, { action = 'list', name = '', enabled = true, live = null } = {}) {
  const hit = mcpCache.get(cwd);
  if (action === 'list' && !live && hit && Date.now() - hit.at < 60e3) return hit.rows;
  const rows = await withControl(cwd, { live }, async (q) => {
    if (action === 'reconnect') await q.reconnectMcpServer(name);
    if (action === 'toggle') await q.toggleMcpServer(name, enabled === true);
    return claudeMcpRows(await q.mcpServerStatus());
  });
  if (action !== 'list') commandCache.delete(cwd);
  mcpCache.set(cwd, { at: Date.now(), rows });
  return rows;
}

/** 컨텍스트 분류(시스템·도구·메시지·메모리 등): SDK Query.getContextUsage({ detail: 'summary' }) — 마지막 답의 사용량과 로컬 추정이라 토큰을 세는 호출을 하지 않습니다. */
export async function claudeContext(cwd, { sessionId = '', live = null } = {}) {
  if (!sessionId && !live) return null;
  return withControl(cwd, { sessionId, live }, async (q) => contextBreakdown(await q.getContextUsage({ detail: 'summary' })));
}

// "이 방에서 계속 허용"의 범위: 같은 도구에 같은 입력일 때만 다시 묻지 않습니다.
// MCP 도구(mcp__서버__도구)는 Claude Code·Codex 처럼 입력이 달라도 그 도구를 계속 허용합니다(코드·질의처럼 입력이 매번 달라 같은 입력으로는 기억이 먹지 않음).
// wide: 입력과 상관없이 도구 단위로 기억할지(내 비공개 대화의 MCP 도구만. 작업 흐름·보호 목록 확인에는 쓰지 않음)
export function allowKey(toolName, input, { wide = true } = {}) {
  if (wide && isMcpTool(toolName)) return `${toolName}:*`;
  return `${toolName}:${JSON.stringify(input ?? {})}`;
}
export const isMcpTool = (toolName) => /^mcp__[^_].*__.+/.test(String(toolName || ''));
// 읽을 때(펼칠 때) 지금 언어로 찾아요.
export const MCP_REMEMBER = { get rememberLabel() { return t('agents.remember.label'); }, get rememberTip() { return t('agents.remember.tip'); } };

/**
 * Claude 에게 한 번 일을 시킵니다.
 * @returns {Promise<{ text: string, sessionId: string, mcp: Array<{name:string,status:string}> }>}
 */
export function runClaude(args) {
  // 내 대화(채널의 내 AI·홈 세션, 흐름 작업 아님)는 열어 둔 세션으로(#4), 그 밖(질문 조사·요약·흐름 작업·기록 없는 실행)은 요청마다 한 번 돕니다.
  const live = !!args?.live && args.scope !== undefined && (args.mode || 'chat') === 'chat' && !args.work && !args.noRecord;
  return withSessionRetry(live ? runClaudeLive : runClaudeOnce, args);
}

/**
 * 한 번 돌리고, 이어 갈 세션이 없을 때만(Claude Code 는 30일 지난 세션을 정리함) 새 세션으로 한 번 다시 하며 새로 시작했다고 알립니다(restarted).
 * 그 밖의 실패(답 없이 끝남, 옵션 거절 등)는 조용히 새 세션으로 갈라지지 않게 그대로 오류로 냅니다. runOnce 를 받아 시험할 수 있게 둡니다.
 */
export async function withSessionRetry(runOnce, args) {
  try {
    return await runOnce(args);
  } catch (e) {
    if (args.sessionId && sessionMissing(e)) {
      const fallback = typeof args.sessionFallbackPrompt === 'function' ? await args.sessionFallbackPrompt() : String(args.sessionFallbackPrompt || '');
      // 재시작용 값은 새 세션에 보낼 완성 프롬프트입니다. 기존 세션용 델타를
      // 앞에 붙이면 채널 정보가 중복되거나 서로 다른 버전이 한 요청에 섞입니다.
      const retryPrompt = fallback || args.prompt;
      return { ...(await runOnce({ ...args, prompt: retryPrompt, sessionId: undefined })), restarted: 'missing' };
    }
    throw e;
  }
}

/** 이어 가려던 Claude 세션이 없어서 실패했는지(순수 함수). 오류 글과 stderr 끝(detail)을 봅니다. */
export function sessionMissing(e) {
  return /No conversation found|session[^\n]{0,40}not found/i.test(`${e?.message || ''}\n${e?.detail || ''}`);
}

// 세션 이름: 사용자가 정한 이름(customTitle), 없으면 Claude Code 가 지은 제목. 첫 요청 글을 그대로 쓴 제목(summary 가 firstPrompt 와 같음)은
// ohabout 이 감싼 긴 프롬프트라 이름으로 쓰지 않습니다(순수 함수).
export function claudeTitleOf(info) {
  if (!info) return '';
  const custom = String(info.customTitle || '').trim();
  if (custom) return custom;
  const summary = askedText(info.summary);
  return summary && summary !== askedText(info.firstPrompt) ? summary : '';
}

/** 이 Mac 의 Claude 세션 제목을 읽습니다(읽기만). 못 읽으면 ''. dir 은 그 세션의 작업 폴더. */
export async function claudeSessionTitle(sessionId, dir) {
  try {
    return claudeTitleOf((dir && await getSessionInfo(sessionId, { dir }).catch(() => null)) || await getSessionInfo(sessionId, {}));
  } catch {
    return '';
  }
}

/**
 * 세션의 갈래를 만듭니다(Claude Code 의 fork 와 같음, 토큰을 쓰지 않는 파일 복사). upTo: 그 메시지(포함)까지만 담음, title: 갈래의 이름.
 * 원래 세션은 그대로 남습니다. → 새 세션 번호
 * to: 원래와 다른 폴더에서 이어 갈 갈래면 그 폴더(삭제·되감기·claude --resume 이 그 폴더로 찾게 파일을 옮겨 둠).
 */
export async function forkClaudeSession(sessionId, { dir = '', upTo = '', title = '', to = '', configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') } = {}) {
  const r = await forkSession(sessionId, { ...(dir ? { dir } : {}), ...(upTo ? { upToMessageId: upTo } : {}), ...(title ? { title } : {}) });
  if (!r?.sessionId) throw ownError(t('agents.claude.forkFailed'));
  // 옮기지 못해도 복사는 끝났어요: 던지면 부른 쪽이 새 세션을 모르고, 다시 누를 때마다 하나씩 더 생겨요
  if (dir && to) try { await moveClaudeSession({ configDir, from: dir, to, id: r.sessionId }); } catch (e) { appLog.warn('claude', '복사한 세션을 이어 갈 폴더로 옮기지 못했어요', e); } // hangul-ok: log line, not shown
  return r.sessionId;
}

/** Claude 세션 이름을 바꿉니다(Claude Code 의 /rename 과 같은 곳에 저장). */
export async function renameClaudeSession(sessionId, title, dir) {
  // 작업 공간의 사본 폴더에서 만든 세션은 그 폴더가 없어지면 원래 폴더로는 찾지 못해요. 세션 번호는 하나뿐이라 폴더 없이 다시 찾아요
  try { await renameSession(sessionId, title, dir ? { dir } : {}); } catch (e) { if (!dir) throw e; await renameSession(sessionId, title, {}); }
}

// ---------- 홈의 세션 목록·지난 대화(읽기만, 토큰을 쓰지 않음)
/** 이 Mac 의 Claude 세션 목록(모든 폴더, 최근에 쓴 것부터). limit 을 주면 그만큼만 읽습니다. */
export function listClaudeSessions({ limit = 0 } = {}) {
  return listSessions(limit > 0 ? { limit } : {});
}
/**
 * Claude 세션을 이 Mac 에서 삭제합니다(Claude Code 에서도 사라지고 되돌릴 수 없음). cwd 는 Claude 가 알려 준 그 세션의 폴더입니다.
 * 그 세션의 파일이 정해진 자리(설정 폴더의 projects/<폴더 이름>/<세션 번호>.jsonl)에 있는 보통 파일인지 확인한 뒤(sessionFiles.mjs) 그 파일과
 * 보조 기록 폴더(<세션 번호>/), 세션 번호로만 정해지는 곁자리를 직접 지웁니다. SDK 의 deleteSession 은 부르지 않습니다:
 * SDK 0.3.322 의 deleteSession(dir 을 줄 때)은 그 폴더의 실제 경로로 정한 projects 폴더와 `git worktree list` 로 찾은 작업 트리들의 폴더에서
 * <번호>.jsonl 을 찾아 처음 나온 것 하나와 <번호>/ 폴더만 지우고 끝납니다(색인·캐시·다른 파일은 고치지 않음). 확인한 자리가 곧 그 첫 자리이므로
 * 지우는 것은 같고, 세션마다 git 하위 프로세스를 띄우는 비용(약 18ms)만 빠집니다. 시험: test/sessionManage.test.mjs 에서 같은 자료로 SDK 와 결과를 견줌.
 * 여러 세션이 함께 쓰는 파일(history.jsonl 의 입력 기록 등)의 줄은 지우지 않아 남을 수 있습니다.
 * batch: 일괄 삭제 한 번 동안 함께 쓰는 빈 객체(곁자리 폴더를 한 번만 읽어 둠, sideIndex).
 */
export async function deleteClaudeSession(sessionId, cwd, { configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), batch = null } = {}) {
  const spot = claudeSessionFile({ configDir, cwd, id: sessionId });
  await removeSessionFile(spot);
  if (batch && !batch.leftovers) batch.leftovers = sideIndex(configDir);
  await removeSessionLeftovers({ configDir, id: spot.id, index: batch?.leftovers || null });
}
/**
 * 맡긴 일의 Claude 세션을 지웁니다(일을 보내거나 버렸을 때). 세션 기록과 곁자리, 그리고 작업용 폴더 이름의 프로젝트 폴더를 지웁니다.
 * 프로젝트 폴더는 이름이 앱의 작업용 폴더(task-worktrees)에서 온 것일 때만 지웁니다(담당자의 다른 프로젝트 기록을 지우지 않게).
 */
export async function removeTaskSession(sessionId, cwd, { configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') } = {}) {
  if (sessionId) await deleteClaudeSession(sessionId, cwd, { configDir }).catch(() => {});
  for (const dir of new Set([cwd, (() => { try { return realpathSync(cwd); } catch { return cwd; } })()])) {
    const name = projectDirName(dir);
    if (!/-task-worktrees-r[A-Za-z0-9_-]+/.test(name)) continue;
    const full = join(configDir, 'projects', name);
    try { if (lstatSync(full).isDirectory()) rmSync(full, { recursive: true, force: true }); } catch {}
  }
}
/** 세션 하나의 정보(폴더·제목). 없으면 null. */
export async function claudeSessionInfo(sessionId, dir) {
  return (await getSessionInfo(sessionId, dir ? { dir } : {})) || null;
}
/**
 * 세션에 적힌 메시지(내 말·답·도구 호출과 결과, 오래된 것부터).
 * includeFiredPrompts: 되풀이(/loop·예약)가 울린 줄도 받습니다(내용 없는 user 메시지에 wakeup_source). 없으면 되풀이마다 온 답이 앞 답과 한 덩어리로 보입니다.
 * 타입에는 없는 값이라(SDK 0.3.336 sdk.mjs 에서 확인) 모르는 판이면 예전처럼 그 줄 없이 옵니다. 시험: test/soloSessions.test.mjs
 */
export async function claudeSessionMessages(sessionId, dir) {
  const list = await getSessionMessages(sessionId, { ...(dir ? { dir } : {}), includeFiredPrompts: true });
  return dir && !list.length ? getSessionMessages(sessionId, { includeFiredPrompts: true }) : list; // 폴더가 없어진 사본에서 만든 세션(renameClaudeSession 과 같음)
}
/**
 * 지금 다른 Claude Code(터미널·Claude 앱)가 열어 둔 세션 번호들. Claude Code 가 도는 동안 설정 폴더의 sessions/<pid>.json 에
 * 프로세스 번호와 세션 번호를 적어 두는 것을 읽습니다(문서에 없는 파일이라, 읽지 못하면 "모름"으로 빈 목록).
 * 빼는 것(ohabout 자신의 실행이거나 이미 끝난 실행):
 * - skip(pid): ohabout 이 띄워 적어 둔 프로세스(procs.mjs 의 isTracked)
 * - mine(pid): 부모를 따라 올라가면 이 앱의 메인 프로세스가 나오는 프로세스(적어 두지 않은 SDK 조회·감싼 실행 파일이 띄운 claude 까지)
 * - alive(pid) 가 아님: 그 프로세스가 더는 없는데 파일만 남은 것(강제로 꺼진 Claude Code)
 */
export function claudeOpenElsewhere({ dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions'), skip = () => false, alive = pidAlive, mine = spawnedByApp } = {}) {
  const out = new Set();
  let names = [];
  try { names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)).slice(0, 200); } catch { return []; }
  for (const n of names) {
    try {
      // 일반 파일이고 작은 것만 읽습니다(바로 가기·장치 파일·큰 파일을 따라가지 않게).
      const st = lstatSync(join(dir, n));
      if (!st.isFile() || st.size > 64 * 1024) continue;
      const d = JSON.parse(readFileSync(join(dir, n), 'utf8'));
      const pid = Number(d?.pid);
      if (typeof d?.sessionId === 'string' && Number.isSafeInteger(pid) && pid > 0 && !skip(pid) && alive(pid) && !mine(pid, d.startedAt)) out.add(d.sessionId);
    } catch { /* 쓰는 중이거나 모양이 다른 파일 */ }
  }
  return [...out];
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}
const psParent = (pid) => {
  try { return Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim()) || 0; } catch { return 0; }
};
const lineage = new Map(); // `${pid}:${시작 시각}` → 이 앱이 띄운 것인지(살아 있는 동안 바뀌지 않아 기억해 둠. 일괄 정리에서 세션마다 다시 읽어도 ps 를 다시 부르지 않게)
/**
 * 그 프로세스가 이 앱(self)이 띄운 것인지: 부모 번호를 몇 단계 따라 올라가 self 가 나오면 참. 부모를 모르거나 1(launchd)에 닿으면 거짓.
 * parentOf 는 시험에서 바꿔 끼웁니다(기본은 ps -o ppid=). stamp: 같은 번호가 다른 프로세스에 다시 쓰였을 때 기억을 섞지 않게 붙이는 표지.
 */
export function spawnedByApp(pid, stamp = '', { self = process.pid, parentOf = psParent, depth = 6, memo = lineage } = {}) {
  const key = `${pid}:${stamp ?? ''}`;
  if (memo?.has(key)) return memo.get(key);
  let p = Number(pid);
  let hit = false;
  for (let i = 0; i < depth && p > 1; i += 1) {
    const up = Number(parentOf(p)) || 0;
    if (up === self) { hit = true; break; }
    p = up;
  }
  if (memo) {
    if (memo.size >= 200) memo.delete(memo.keys().next().value);
    memo.set(key, hit);
  }
  return hit;
}

/**
 * 일하는 중에 보내기(내 비공개 대화·흐름 작업): 프롬프트를 글 하나가 아니라 흘려 넣는 입력(SDK 의 streaming input)으로 줍니다.
 * 첫 요청을 먼저 내보내고, push 로 받은 말은 priority 'next'(도구 사이에 지금 하는 일에 끼워 넣음)로 이어 내보냅니다.
 * 보낸 말마다 uuid 를 달고, result 가 그 uuid 를 돌려주면(user_message_uuids) 처리된 것으로 봅니다.
 * 처리 안 된 말이 없는 result 가 오면 입력을 닫아, 글 하나로 줄 때처럼 그 result 뒤에 실행이 끝납니다.
 * uuid 를 돌려주지 않는 판이면 queued_turn_count(남은 보낸 말 수)로, 그것도 없으면 result 하나에 말 하나씩 처리된 것으로 봅니다.
 * 닫힌 뒤(끝났거나 멈춤)의 push 는 false 를 돌려줍니다(부른 쪽이 끝난 뒤 보내기로 돌림). 시험: test/steer.test.mjs
 */
// 첨부한 그림을 Claude 에 이미지 블록으로 넘깁니다(SDK 의 사용자 메시지 content 배열: Messages API 의 image 블록, base64).
// Claude Code 에서 그림을 붙여 넣을 때처럼 모델이 바로 봅니다. 형식·크기가 맞지 않는 것은 넘기지 않고(skipped), 그때는 첨부 폴더 안내로 Read 해서 봅니다.
export const CLAUDE_IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
export const CLAUDE_IMAGE_MAX = 3.75 * 1024 * 1024; // 한 장의 크기 상한(base64 로 5MB 안쪽)
export const CLAUDE_IMAGES_MAX = 10;
/**
 * 일하는 중에 보낸 말에 붙인 파일의 폴더를 이 차례의 읽기 허용(readDirs)에 더해요. 승인 판단(judgeTool)이 같은 목록을 보므로 그 파일은 묻지 않고 읽어요.
 * 앱이 만든 절대 경로만 받아요(첨부 폴더 하나).
 */
export function openDirs(readDirs, dirs = []) {
  for (const d of Array.isArray(dirs) ? dirs : []) if (typeof d === 'string' && d.startsWith('/') && !d.includes('..') && !readDirs.includes(d)) readDirs.push(d);
}
// 일하는 중에 보낸 말의 그림도 첫 말처럼 이미지 블록으로 실어요(soloRunner.steer). 읽지 못한 그림은 빼고 글과 파일 안내는 그대로 가요.
/** 그림 경로들 → { blocks: image 블록 목록, skipped: 넘기지 못한 파일 이름 } (fs 함수는 시험에서 바꿔 끼움) */
export function claudeImageBlocks(paths = [], { read = readFileSync, size = (p) => statSync(p).size } = {}) {
  const blocks = [];
  const skipped = [];
  for (const p of (Array.isArray(paths) ? paths : []).filter((x) => typeof x === 'string' && x.startsWith('/'))) {
    const ext = (/\.[^./]+$/.exec(p.toLowerCase()) || [''])[0];
    const media = CLAUDE_IMAGE_TYPES[ext];
    let n = -1;
    try { n = size(p); } catch {}
    if (!media || n <= 0 || n > CLAUDE_IMAGE_MAX || blocks.length >= CLAUDE_IMAGES_MAX) { skipped.push(p.split('/').pop()); continue; }
    try { blocks.push({ type: 'image', source: { type: 'base64', media_type: media, data: Buffer.from(read(p)).toString('base64') } }); } catch { skipped.push(p.split('/').pop()); }
  }
  return { blocks, skipped };
}

/**
 * 사용자가 멈출 때: interrupt({ cancelQueued }) 로 지금 차례와 이어 넣어 기다리던 말을 함께 멈춥니다(Claude Code 의 Esc 와 같음).
 * interrupt 가 실패하거나 graceMs 안에 실행이 끝나지 않으면 abort 로 끊습니다(예전 방식). done(): 실행이 끝나면 불러 타이머를 거둠.
 * onReceipt(답): interrupt 가 받아들여짐. 취소한 말의 번호(cancelled)를 알려 주는 판도 있습니다. onReply 는 그사이 실행이 이미 끝났어도 부릅니다.
 * 시험: test/claudeStop.test.mjs
 */
export const INTERRUPT_GRACE_MS = 5e3;
export function gentleStop({ query: q, abort, onReceipt = null, onReply = null, graceMs = INTERRUPT_GRACE_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let over = false;
  const hard = () => { if (over) return; over = true; clearTimer(timer); abort(); };
  if (typeof q?.interrupt !== 'function') { hard(); return { done() {} }; }
  timer = setTimer(hard, graceMs);
  timer?.unref?.();
  Promise.resolve().then(() => q.interrupt({ cancelQueued: true })).then((r) => { onReply?.(r); if (!over) onReceipt?.(r); }).catch((e) => { appLog.warn('claude', 'interrupt 로 멈추지 못해 끊어요', e); hard(); }); // hangul-ok: log line, not shown
  return { done() { over = true; clearTimer(timer); } };
}

export function steerInput(first, { signal = null, uuid = randomUUID, images = [], firstUuid = '' } = {}) {
  const queue = [];
  let closed = false;
  let wake = null;
  const close = () => { closed = true; tracker.stop(); wake?.(); };
  // 처리됐다는 말을 끝내 듣지 못하면 입력을 닫습니다(입력이 영영 닫히지 않아 실행이 끝나지 않는 일이 없게. 도는 차례는 끝까지 갑니다).
  const tracker = turnTracker({ onLost: () => close() });
  const make = (text, extra = {}, blocks = [], given = '') => {
    const id = given || uuid();
    tracker.add(id);
    // 글 하나로 줄 때 SDK 가 쓰는 모양과 같게 둡니다(명령 처리 등 Claude Code 쪽 동작이 달라지지 않게). 첫 말에는 첨부한 그림 블록을 함께 싣습니다.
    return { type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: String(text) }, ...blocks] }, parent_tool_use_id: null, uuid: id, ...extra };
  };
  if (signal?.aborted) closed = true;
  else signal?.addEventListener('abort', close, { once: true });
  queue.push(make(first, {}, images, firstUuid));
  async function* messages() {
    for (;;) {
      if (queue.length) { yield queue.shift(); continue; }
      if (closed) return;
      await new Promise((r) => { wake = r; });
      wake = null;
    }
  }
  return {
    messages: messages(),
    get closed() { return closed; },
    /** 내 말의 result 를 하나라도 받았는지 */
    get answered() { return tracker.answered; },
    /** 아직 처리됐다는 말을 듣지 못한 말인지(번호로) */
    waits: (id) => tracker.has(id),
    push(text, uuid, blocks = []) {
      if (closed) return false;
      queue.push(make(text, { priority: 'next' }, blocks, uuid));
      wake?.();
      return true;
    },
    see: tracker.see,
    alive: tracker.alive,
    /** → 이 result 가 내 말의 것인지(turnTracker). 내 말을 모두 처리했으면 입력을 닫습니다. */
    onResult(msg = {}) {
      const { mine, done } = tracker.onResult(msg);
      if (done) close();
      return mine;
    },
    close,
  };
}

/** 승인을 묻는 함수와 canUseTool(한 번 도는 실행과 열어 둔 세션이 함께 씀). */
function claudeApprovals({ mode, work, mine = false, web = false, cwd, readDirs = [], askApproval, askUser, roomAllowed, note, startPlan = async (m) => m, planChoices = () => claudePlanChoices(), onEdit = null, onEditDone = null }) {
  // 앱의 승인 카드로 묻습니다. "같은 요청 계속 승인"은 내 비공개 대화에서, 작업 폴더 밖 읽기가 아닐 때만 받습니다.
  // source: 누가 묻게 했는지(guard: 우리 보호 목록 훅, claude: Claude Code 가 canUseTool 로 물음). 카드에 까닭을 구분해 보이고,
  // 다음에 원인을 알 수 있게 내용 없이(출처·도구 이름만) 기록에 한 줄 남깁니다.
  // rule: 승인 카드의 "다시 묻지 않기"(Claude Code 가 준 제안, permissionRules.mjs). 고르면 onRule(저장 위치)이 불리고 'rule' 로 답합니다.
  // 보호 목록 확인(guard)은 늘 묻습니다(GUARD_REASON): 계속 승인을 보지도 받지도 않습니다. MCP 도구를 도구 단위로 기억하는 것은 내 비공개 대화(작업 흐름 아님)에서만.
  // settled: 넘기면 승인 카드가 끝난 방식(how: user·abort)을 담아 돌려받습니다(거절 글을 고르는 데 씀). edit 에 도구 호출 번호를 실어 주면 되돌리기 보관이 어느 고침인지 알아요.
  // 그 번호(call)로 대화에서 도구의 줄과 한 줄로 보여요(lib/askRows.js). 되돌리기 보관이 없는 조사에서는 call 에만 실어요.
  const remembers = mode === 'chat';
  // extra.noRemember: Claude Code 가 "늘 허락"을 주지 않은 요청(suppressAlwaysAllowRule). 앱도 기억하지 않고 전의 기억도 보지 않아요.
  // 브라우저 도구(Claude in Chrome)는 도구나 똑같은 요청으로 기억하지 않아요: 같은 클릭도 탭이 옮겨 간 다른 사이트에서는 다른 일이에요. 터미널처럼 사이트마다만(아래 siteGrant).
  const approve = async (toolName, input, toolSignal, server, outside = false, source = 'claude', rule = null, settled = null, extra = null) => {
    const guard = source === 'guard' || source === 'forced'; // 강제 승인도 보호 목록처럼 기억하지 않아요
    const once = guard || !!browserTool(toolName) || extra?.noRemember === true;
    const wide = !work && !once && isMcpTool(toolName);
    const key = allowKey(toolName, input, { wide });
    if (!once && remembers && roomAllowed.has(key)) return true;
    appLog.info('approval', `승인을 물어요: 출처 ${source}, 도구 ${String(toolName).slice(0, 80)}, 모드 ${mode}`); // hangul-ok: log line, not shown
    tellEdit({ cwd, onEdit }, toolName, input, { edit: settled?.edit, asking: true });
    const answer = await askApproval({ ai: 'claude', tool: toolName, server, input, outside, signal: toolSignal, call: settled?.edit || settled?.call || '', onSettled: (how) => { if (settled) settled.how = how; }, ...(guard ? { reason: guardReason(), noRemember: true } : {}), ...(once && !guard ? (rule ? { ruleOnly: true } : { noRemember: true }) : {}), ...(rule ? { rule: rule.choice, onRule: rule.onRule } : {}), ...(wide && mode === 'chat' ? MCP_REMEMBER : {}),
      undoFor: (a) => (a === 'room' && !once && !outside && remembers ? () => { roomAllowed.delete(key); } : a === 'rule' ? rule?.undo?.() || null : null), ...(extra || {}) });
    if (answer === 'room' && !once && !outside && remembers) roomAllowed.add(key);
    const ok = answer === 'once' || answer === 'room' || answer === 'rule';
    // 파일 고침을 승인했으면 쓰기 전에 되돌리기 보관을 다시 봐요(기다리는 사이 사람이 고쳤을 수 있음, undo.mjs keep)
    const target = ok && onEdit && EDIT_TOOLS.has(toolName) && (input?.file_path || input?.notebook_path);
    if (typeof target === 'string' && target) { try { onEdit(resolve(cwd, target), { completionExpected: !!onEditDone, edit: settled?.edit, approved: true }); } catch {} }
    if (!ok) tellEdit({ cwd, onEdit }, toolName, input, { edit: settled?.edit, dropped: 'denied' });
    return ok;
  };
  // 브라우저의 사이트 허락("이 작업에서 localhost:7970의 모든 동작"): Claude Code 는 열어 둔 세션에만 기억해서, 쉬다가 세션을 닫거나 다시 띄우면 잊어요.
  // 작업이 끝날 때까지 묻지 않겠다고 한 말을 지키게 앱도 같은 규칙을 기억했다가, 그 사이트 안의 동작이 다시 오면(staysOnSite) 같은 답을 돌려줘요.
  const siteGrant = (site) => (site ? `site:${site}` : '');
  const canUseTool = async (toolName, input, { signal: toolSignal, toolUseID = '', mcpServer, decisionReason, suggestions, suppressAlwaysAllowRule } = {}) => {
    // 계획 모드의 계획 승인(ExitPlanMode): Claude Code 처럼 계획을 보여 주고 [승인하고 진행](다음 승인 방식 고르기)·[계속 계획] 을 받습니다. 내 비공개 대화에서만.
    if (toolName === 'ExitPlanMode' && mode === 'chat' && !work) {
      appLog.info('approval', '계획 승인을 물어요'); // hangul-ok: log line, not shown
      let shown = null, result = null, edit = false; // shown: 카드에 보인 선택지 · edit: 고칠 점을 말로 보냄
      // 고른 방식으로 바꾼 뒤에 답해요 → 기록에 남길 답: 실제로 도는 방식(모르면 이름 없는 승인)
      const start = async (answer) => {
        const r = planReply(answer, input, shown || planChoices());
        result = r.mode || !edit ? r.result : { ...r.result, message: PLAN_EDIT_MESSAGE };
        if (!r.mode) return answer;
        const real = await startPlan(r.mode);
        return real ? `plan-${real}` : 'once';
      };
      const answer = await askApproval({ ai: 'claude', tool: 'ExitPlanMode', kind: 'plan', detail: planText(input) || t('agents.claude.noPlanText'), input, noRemember: true, planChoices: () => (shown = planChoices()), startPlan: start, onFeedback: () => { edit = true; }, signal: toolSignal });
      if (!result) await start(answer);
      return result;
    }
    // 내 AI 가 되묻는 선택지: 내 비공개 대화에서만 담당자에게 보여 주고, 고른 답을 도구 입력에 실어 돌려줍니다.
    if (toolName === 'AskUserQuestion' && mode === 'chat' && askUser) {
      const answers = await askUser((input.questions || []).map((q) => ({ id: q.question, ...q })), toolSignal);
      if (!answers) return { behavior: 'deny', message: '담당자가 고르지 않았습니다. 가장 무난한 쪽으로 이어 가거나, 필요한 것을 글로 물어봐 주세요.' }; // hangul-ok: AI-facing text the model reads
      return { behavior: 'allow', updatedInput: { ...input, answers } };
    }
    // 내 비공개 대화·흐름 작업: Claude Code 가 묻는 것을 그대로 앱의 승인 카드로 보입니다(앱이 따로 허용·거절하지 않음).
    // "다시 묻지 않기"를 고르면 Claude Code 가 준 제안을 고른 저장 위치로 updatedPermissions 에 실어 돌려줍니다(Claude Code 가 자기 설정에 저장).
    // 흐름 작업(work, 3a-2)은 남의 글이 섞인 차례라 "다시 묻지 않기"(영구 규칙)를 내놓지 않아요(그 글이 이끈 요청을 규칙으로 남기지 않게).
    if (mode === 'chat') {
      const suppress = suppressAlwaysAllowRule === true;
      const browser = !!browserTool(toolName);
      const choice = work ? null : claudeRuleChoice(suggestions, { suppress: suppress || (browser && !siteOfRules(suggestions)) }); // 브라우저는 사이트 규칙만
      const spot = choice && browser ? siteRuleOf(suggestions) : '';
      const grant = siteGrant(spot);
      if (grant && roomAllowed.has(grant) && staysOnSite(toolName, input, spot, decisionReason)) return { behavior: 'allow', updatedInput: input, updatedPermissions: claudeRuleUpdates(suggestions, 'session') };
      let saved = null;
      let undo = null; // [되돌리기](ruleUndo.mjs): Claude Code 가 규칙을 저장하기 전에 준비해요
      const rule = choice ? { choice, undo: () => undo, onRule: (dest) => {
        saved = claudeRuleUpdates(suggestions, dest);
        regrant(roomAllowed, saved);
        const forget = claudeRuleUndo({ memory: roomAllowed, updates: saved, cwd });
        if (grant) roomAllowed.add(grant);
        undo = grant && forget ? () => { roomAllowed.delete(grant); return forget(); } : forget;
      } } : null;
      const settled = { edit: toolUseID };
      const site = browser ? askSite({ suggestions, reason: decisionReason }) : '';
      if (await approve(toolName, input, toolSignal, mcpServer?.name, false, 'claude', rule, settled, { ...(suppress ? { noRemember: true } : {}), ...(site ? { site } : {}) })) {
        const updates = [...(browser ? dropSites(roomAllowed) : []), ...(saved || [])]; // 되돌린 사이트 규칙은 Claude Code 의 세션에서도 지워요
        return { behavior: 'allow', updatedInput: input, ...(updates.length ? { updatedPermissions: updates } : {}) };
      }
      return { behavior: 'deny', message: denyMessage(settled.how) };
    }
    const verdict = judgeTool(mode, { cwd, toolName, input, readDirs, mine, web });
    if (verdict.decision === 'allow') return { behavior: 'allow', updatedInput: input };
    if (verdict.decision === 'deny') {
      note(toolName, verdict);
      return { behavior: 'deny', message: verdict.reason };
    }
    // 작업 폴더 밖 읽기는 매번 묻습니다. 질문 조사에서는 "계속 허용"을 받지 않습니다.
    const settled = { call: toolUseID };
    if (await approve(toolName, input, toolSignal, mcpServer?.name, !!verdict.outside, 'claude', null, settled)) return { behavior: 'allow', updatedInput: input };
    return { behavior: 'deny', message: denyMessage(settled.how) };
  };
  return { approve, canUseTool };
}

/**
 * 한 차례(요청 하나)의 메시지를 진행 조각·답 글·사용량으로 모읍니다(한 번 도는 실행과 열어 둔 세션이 함께 씀).
 * handle(msg, { foreign, skipResult }): foreign 은 이 요청이 아닌 차례(Claude Code 가 스스로 시작한 차례를 함께 받아 감)라
 * 실패해도 이 요청을 실패로 보지 않고 답 글만 이어 둡니다. skipResult: 멈춘 차례의 끝(결과로 세지 않음).
 * meter: 이 프로세스의 사용량 미터(열어 둔 세션은 차례를 넘어 이어 씀, usageMeter.mjs)
 */
export function claudeTurn({ mode = 'chat', mine = false, web = false, cwd = '', readDirs = [], onPart, onProgress, onInit, onSession, sessionId = null, note = () => {}, onContextCompacted = null, persist = true, todos = null, meter = claudeMeter(sessionId || '') } = {}) {
  const feed = liveFeed(onPart, { persist });
  // limit: 이 차례에 받은 한도 알림(rate_limit_event rejected, 풀리는 시각의 가장 믿을 근거) · apiError: 본 차례 답의 오류 종류(assistant.error)
  const st = { finalText: '', texts: [], newSessionId: sessionId || null, lastAssistant: '', turnText: '', ctxTokens: 0, model: '', initModel: '', tokens: null, usage: null, mcp: [], init: null, localOutput: '', limit: null, apiError: '' };
  const tasks = todos || []; // 새 할 일 도구(TaskCreate/TaskUpdate)로 만든 목록(todos: 열어 둔 세션은 차례를 넘어 이어 씀)
  const pendingRefs = new Map(); // 도구 호출 번호 -> 성공하면 달 참고 자료
  const statusSeen = new Set(); // 한 번만 알릴 상태(한도 경고)
  const toolNames = new Map(); // 도구 호출 번호 -> 도구 이름(결과가 어느 도구의 것인지 알기 위해)
  const toolStarts = new Map(); // 명령(Bash) 호출 번호 -> 시작 시각(끝날 때 걸린 시간을 붙임)
  function handle(msg, { foreign = false, skipResult = false } = {}) {
    const spent = meter.see(msg);
    const sub = !!msg.parent_tool_use_id;
    const compact = msg.type === 'system' && msg.subtype === 'compact_boundary';
    // 다른 세션이나 하위 AI에서 압축한 기록은 현재 대화의 지침 전송 상태를 바꾸지 않습니다.
    if (compact && (sub || (st.newSessionId && msg.session_id !== st.newSessionId))) return;
    if (!sub && msg.session_id && msg.session_id !== st.newSessionId) {
      st.newSessionId = msg.session_id;
      try { onSession?.(st.newSessionId); } catch {}
    }
    if (compact) onContextCompacted?.({ sessionId: st.newSessionId, trigger: msg.compact_metadata?.trigger, preTokens: msg.compact_metadata?.pre_tokens, postTokens: msg.compact_metadata?.post_tokens });
    if (msg.type === 'system' && msg.subtype === 'init') {
      st.mcp = (msg.mcp_servers || []).map((s) => ({ name: s.name, status: s.status }));
      // 이 세션에 실제로 실린 도구·MCP·플러그인(격리가 됐는지 확인하는 데 씁니다)
      st.init = { tools: msg.tools || [], mcp: st.mcp.map((s) => s.name), plugins: (msg.plugins || []).map((p) => p.name), skills: msg.skills || [], agents: msg.agents || [] };
      // 이번 메시지에 쓰이는 추론 강도(SDK init 의 effort, get_settings 의 applied.effort 와 같은 값. null 이면 보내지 않음). 알려 주는 판에서만 와요.
      st.initModel = String(msg.model || '');
      if (msg.effort !== undefined) st.init.effort = CLAUDE_EFFORT_LEVELS.has(msg.effort) ? msg.effort : '';
      onInit?.(st.init);
    }
    if (mode === 'chat') showHookEvent(feed, msg, onProgress);
    if (msg.type === 'system' && msg.subtype === 'local_command_output' && typeof msg.content === 'string') st.localOutput += (st.localOutput ? '\n\n' : '') + msg.content;
    // 재시도·대화 줄이기·한도 같은 상태: 진행 줄에 잠깐 보이거나 대화 안에 한 줄로 남깁니다(statusLine.mjs).
    if (msg.type === 'rate_limit_event' && msg.rate_limit_info?.status === 'rejected') st.limit = claudeLimitInfo(msg.rate_limit_info);
    if (msg.type === 'assistant' && !sub && typeof msg.error === 'string' && msg.error) st.apiError = msg.error;
    const said = claudeStatus(msg, statusSeen);
    if (said && typeof said.progress === 'string' && (said.progress || mode === 'chat')) { if (said.progressKey) sayProgress(onProgress, said.progressKey, said.progressParams); else sayText(onProgress, said.progress); }
    if (said?.notice && mode === 'chat') feed.notice(said.notice.text, said.notice.tone);
    // 중간 설명은 답 글로, 생각(thinking_delta)은 생각 칸(기본 접힘, 끝나면 "생각함 · N초")으로 보이고 진행 줄에도 알립니다.
    // 서명(signature_delta)·가린 생각(redacted_thinking)은 글이 없어 보이지 않습니다. 보조 AI 의 생각은 내 말풍선에 섞지 않습니다(!sub).
    const parent = sub ? String(msg.parent_tool_use_id) : '';
    // 보조 AI 의 진행 요약(task_progress·task_notification): 그 보조 AI 칸에 한 줄로 붙입니다.
    if (msg.type === 'system' && (msg.subtype === 'task_progress' || msg.subtype === 'task_notification') && msg.tool_use_id) {
      // description 은 Claude Code 가 영어로 지은 도구 이름("Running …")이라 쓰지 않아요. 하는 일은 그 칸 아래의 단계가 우리 말로 보여요.
      const line = String(msg.summary || '').trim();
      if (line || msg.usage) feed.note(msg.tool_use_id, line, msg.usage ? { tokens: msg.usage.total_tokens || 0, tools: msg.usage.tool_uses || 0, ms: msg.usage.duration_ms || 0 } : null);
    }
    // 작업의 시작·끝(task_started·task_notification): 세션 정보 칸의 백그라운드 작업 목록이 이 상태를 봅니다.
    if (msg.type === 'system' && msg.subtype === 'task_started' && msg.tool_use_id) feed.task(msg.tool_use_id, { id: msg.task_id, state: 'running' });
    if (msg.type === 'system' && msg.subtype === 'task_notification' && msg.tool_use_id) feed.task(msg.tool_use_id, { id: msg.task_id, state: ['completed', 'failed', 'stopped'].includes(msg.status) ? msg.status : 'completed' });
    if (msg.type === 'stream_event' && !sub && msg.event?.type === 'content_block_start') feed.part();
    if (msg.type === 'stream_event' && !sub && msg.event?.type === 'content_block_delta') {
      const d = msg.event.delta || {};
      if (d.type === 'text_delta') { feed.text(d.text); if (web) sayProgress(onProgress, 'agents.progress.writing'); } // web: 답을 쓰기 시작하면 웹을 찾는 중 표시를 거두게
      if (d.type === 'thinking_delta') { feed.thinking(d.thinking); sayProgress(onProgress, 'agents.progress.thinking'); }
    }
    if (msg.type === 'assistant') {
      const content = msg.message?.content || [];
      const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('');
      if (text && !sub && !msg.error) st.lastAssistant = st.turnText = text; // 오류로 만든 답(assistant.error: 한도·과금 등)의 글은 답으로 쓰지 않음
      if (text && sub) feed.subText(parent, text, { fresh: true });
      if (!sub && msg.message?.model && !msg.error) st.model = String(msg.message.model);
      const u = msg.message?.usage;
      if (u && !sub) st.ctxTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      // 거절 규칙이 앱보다 먼저 막은 호출도 "막은 시도"로 적어 둡니다(민감한 파일을 읽으려 했는지 알 수 있게).
      for (const c of content.filter((x) => x.type === 'tool_use')) toolNames.set(c.id, c.name);
      if (mode !== 'chat') {
        for (const c of content.filter((x) => x.type === 'tool_use')) {
          const verdict = judgeTool(mode, { cwd, toolName: c.name, input: c.input || {}, readDirs, mine, web });
          if (verdict.decision === 'deny') note(c.name, verdict);
        }
      }
      const tool = content.find((c) => c.type === 'tool_use');
      if (tool) sayProgress(onProgress, ...toolKey(tool.name), 'tool');
      for (const c of content.filter((x) => x.type === 'tool_use')) {
        showTool(feed, c.id, c.name, c.input || {}, sub, tasks, parent, { live: true, cwd });
        if (c.name === 'Bash') toolStarts.set(c.id, Date.now());
        const ref = refOf(c.name, c.input || {}, cwd);
        if (ref) pendingRefs.set(c.id, ref); // 결과가 오류 없이 돌아왔을 때만 참고 자료로 답니다.
      }
    }
    // 도구 결과: 그 도구 칸을 끝냄으로 바꾸고 결과(앞뒤 일부)를 붙입니다. 거절당한 호출은 "거절함"으로 보입니다.
    // 오류 없이 돌아온 읽기만 참고 자료로 답니다(막힌 읽기는 달지 않음).
    if (msg.type === 'user' && Array.isArray(msg.message?.content)) {
      for (const c of msg.message.content.filter((x) => x.type === 'tool_result')) {
        const body = resultText(c.content);
        const started = toolStarts.get(c.tool_use_id);
        toolStarts.delete(c.tool_use_id);
        finishTool(feed, c, msg.tool_use_result, { status: claudeResultStatus(c.is_error, body), answers: claudeAnswers(msg.tool_use_result, body), ms: started ? Date.now() - started : 0 });
        if (!sub) takeTodos(feed, tasks, toolNames.get(c.tool_use_id), c.tool_use_id, c.is_error ? null : msg.tool_use_result, body, !!c.is_error);
        const ref = pendingRefs.get(c.tool_use_id);
        pendingRefs.delete(c.tool_use_id);
        if (ref && !c.is_error) feed.ref(...ref);
      }
    }
    // 내용 찾기·파일 찾기의 결과에 민감한 파일이 섞여 나왔으면 "막은 시도"와 같이 적어, 답이 확인 대기로 가게 합니다.
    // (거절 규칙이 결과에서 빼 주지만, 빠지지 않은 경우를 놓치지 않으려는 안전망입니다.)
    if (mode !== 'chat' && msg.type === 'user') {
      const parts = Array.isArray(msg.message?.content) ? msg.message.content : [];
      for (const c of parts.filter((x) => x.type === 'tool_result')) {
        const body = typeof c.content === 'string' ? c.content : (Array.isArray(c.content) ? c.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '');
        const tool = toolNames.get(c.tool_use_id) || '';
        if (['Grep', 'Glob'].includes(tool) && sensitiveInOutput(body)) note(tool, { sensitive: true });
      }
    }
    if (msg.type !== 'result' || skipResult) return;
    const wrote = st.turnText; // 이 차례가 쓴 글. 한 요청이 여러 차례를 받을 때 앞 차례의 글을 다시 세지 않습니다.
    st.turnText = '';
    const window = claudeWindow(msg.modelUsage, st.model, st.initModel);
    // 토큰·비용: 이 요청이 받은 차례들의 합(모든 모델·하위 에이전트 포함)과 추정 비용(청구서가 아닌 추정)
    st.tokens = addTokens(st.tokens, spent);
    const { costUnknown, ...tokens } = st.tokens || {};
    if (st.ctxTokens && window) st.usage = { used: st.ctxTokens, window, ...tokens };
    else if (tokens.input || tokens.output) st.usage = { ...(st.usage || {}), ...tokens };
    // 오류로 끝난 차례(is_error): 열어 둔 세션에서는 SDK 가 예외를 던지지 않고 subtype 'success' 에 오류 글(예: 사용 한도 "You've hit your limit · resets 3:40am")을
    // 담아 보냅니다(sdk.mjs readMessages). 답으로 받지 않고 오류로 던져 한도면 ai_limit·풀리는 시각이 붙게 합니다. 함께 받아 간 남의 차례면 글만 버립니다.
    if (msg.subtype === 'success' && msg.is_error) {
      if (foreign) return;
      throw claudeErrorResult(String(msg.result || wrote || ''), { limit: st.limit, apiError: st.apiError, noOutput: !wrote });
    }
    if (msg.subtype === 'success') { const text = msg.result || wrote; if (text) { st.finalText = text; st.texts.push(text); } }
    else if (msg.subtype === 'error_max_turns' && wrote) st.finalText = wrote; // 조사 횟수 상한에 닿으면 거기까지 쓴 답을 씁니다.
    else if (!foreign) {
      const detail = Array.isArray(msg.errors) && msg.errors.length ? ` ${String(msg.errors[0]).slice(0, 200)}` : '';
      appLog.warn('claude', `차례가 끝나지 못했어요 (${msg.subtype})`); // hangul-ok: log line, not shown
      const err = ownError(t('agents.claude.unfinished', { detail }));
      if (detail) err.providerMessage = detail.trim(); // 공급자가 준 원문: friendlyAiError 가 이것으로 한도·로그인·연결 안내를 고릅니다.
      if (st.limit || st.apiError === 'rate_limit') err.limit = st.limit || { resetAt: null, kind: '' };
      err.noOutput = !wrote; // 아무 답도 못 쓰고 끝났는지(기록용). 새 세션으로 다시 하는 것은 세션이 없을 때만입니다(sessionMissing).
      throw err;
    }
  }
  return {
    feed,
    handle,
    get sessionId() { return st.newSessionId; },
    result({ planMode = '', blocked = [], noRecord = false } = {}) {
      return { text: (st.finalText || st.lastAssistant || st.localOutput).trim(), ...(planMode ? { permissionMode: planMode } : {}), texts: st.texts, sessionId: mode === 'chat' && !noRecord ? st.newSessionId : null, mcp: st.mcp, init: st.init, blocked, parts: feed.parts(), refs: feed.refs(), usage: st.usage };
    },
  };
}

/** rate_limit_event 의 rate_limit_info → { resetAt(ms|null), kind } (한도 기다림의 근거, limitWait.mjs) */
export function claudeLimitInfo(info = {}) {
  const at = Number(info.resetsAt) > 0 ? Math.round(Number(info.resetsAt) * 1000) : null;
  return { resetAt: at, kind: String(info.rateLimitType || '').slice(0, 40), ...(info.overageDisabledReason ? { overage: String(info.overageDisabledReason).slice(0, 60) } : {}), ...(info.limitScope ? { scope: String(info.limitScope).slice(0, 20) } : {}) };
}

/**
 * 오류로 끝난 결과(is_error)를 던질 오류로. 글이 한도면 limit 을 붙여(rate_limit_event 의 시각이 있으면 그것) friendlyAiError 가 ai_limit·resetAt 을 정합니다.
 * 글은 공급자 원문(providerMessage)으로 두고, 화면 글은 friendlyAiError 가 이 Mac 의 언어로 만듭니다.
 */
export function claudeErrorResult(text, { limit = null, apiError = '', noOutput = true } = {}) {
  const detail = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  appLog.warn('claude', `차례가 끝나지 못했어요 (${apiError || 'error'})`); // hangul-ok: log line, not shown
  const err = ownError(t('agents.claude.unfinished', { detail: detail ? ` ${detail}` : '' }));
  if (detail) err.providerMessage = detail;
  if (limit || apiError === 'rate_limit' || LIMIT_RESULT.test(detail)) err.limit = limit || { resetAt: null, kind: '' };
  err.noOutput = noOutput;
  return err;
}
const LIMIT_RESULT = /usage limit|rate.?limit|session limit|hit your [a-z0-9' -]{0,200}limit|limit reached|spend limit/i;

// 시험에서 바꿔 끼우는 자리(가짜 SDK query·실행 파일 찾기·내 Claude 설정의 권한 모드). 앱에서는 늘 실제 것을 씁니다.
// userMode: under the dev-only sim isolation hook the person's ~/.claude/settings.json defaultMode is never read (the app's own default).
export const followedClaudeUserMode = () => (testIsolation() ? '' : claudeUserMode());
/** 내 Claude 설정에 적어 둔 그 모델의 추론 강도(없으면 ''). 시험 격리에서는 내 설정을 읽지 않아요. */
export const claudeEffortOf = (model = '', folder = '') => (testIsolation() ? '' : claudeUserEffort(model, undefined, folder));
const claudeDeps = { query, locate, userMode: () => followedClaudeUserMode(), summariesUnset: () => claudeSummariesUnset(), userLogin: () => claudeUserLogin(), chrome: () => claudeChromeOn(), isolate: (platform, opts) => prepareIsolation(platform, opts) };
// 안전 실행: SDK 가 띄우려는 Claude Code 를 sandbox-exec 로 감싸요. 환경은 격리의 것(임시 홈 등)에 SDK 가 붙인 표지 변수만 더해요.
const SDK_ENV = /^(CLAUDE_CODE_ENTRYPOINT|CLAUDE_AGENT_SDK_\w+|CLAUDE_CODE_SDK_\w+|CLAUDE_CODE_DISABLE_\w+|DISABLE_\w+)$/;
export function isolatedSpawn(iso, o) {
  const w = iso.wrap(o.args || []);
  const extra = Object.fromEntries(Object.entries(o.env || {}).filter(([k, v]) => SDK_ENV.test(k) && typeof v === 'string'));
  return { ...o, command: w.command, args: w.args, cwd: iso.work, env: { ...extra, ...iso.env } };
}
export function setClaudeDepsForTest(patch = {}) {
  const prev = { ...claudeDeps };
  Object.assign(claudeDeps, patch);
  return () => Object.assign(claudeDeps, prev);
}

// 터미널이나 Claude Code 의 백그라운드 세션에서는 되지만 SDK 로 띄우면 꺼져 있는 기능을 켜는 환경 값. 내가 정한 값이 있으면 그것을 따릅니다.
// 근거: https://code.claude.com/docs/en/env-vars, Claude Code 2.1.336·2.1.352
// - TODO_TOOLS: 새 모델에도 할 일 도구를 줌(진행 단계가 화면에 보임)
// - AUTO_BACKGROUND: 약 2분을 넘긴 보조 AI·MCP 호출을 뒤로 넘겨 대화를 이어 감. 결과를 나중에 받으므로 입력을 닫는 실행(runClaudeOnce)에는 켜지 않습니다.
// - WEB_SEARCH_REFILLS: 웹 찾기 한도(200번)를 터미널처럼 시간당 100번씩 다시 채움
const TODO_ENV = { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' };
const LIVE_ENV = { ...TODO_ENV, CLAUDE_AUTO_BACKGROUND_TASKS: '1', CLAUDE_CODE_WEB_SEARCH_REFILLS_PER_HOUR: '100' };

async function runClaudeOnce({ mode = 'chat', cwd, prompt, system, sessionId, model, aiOptions, askApproval, askUser, onEdit, onEditDone, roomAllowed = new Set(), readDirs = [], readOnlyDirs = [], images = [], promptUuid = '', onProgress, onPart, onInit, onSteer, onSession, onContextCompacted = null, signal, work = false, workspaceOpening = false, noRecord = false, mine = false, isolation = null, forceAsk = null, botRun = false, procs = null, botLenient = false, ownerMcpFile = '', mcp = null, memoryFile = '', web = false }) {
  const bin = await claudeDeps.locate('claude');
  // 못 찾았는데 SDK 에 든 실행 파일로 몰래 돌지 않게, 화면 안내(설치가 필요해요)와 동작을 맞춥니다.
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  // 안전 실행(ai/isolation.mjs): 도구 없는 일회용 실행(요약·봇)만 받아요. sandbox-exec·임시 홈 안에서 Claude Code 를 띄우고, 끝나면 임시 홈을 지워요.
  // 준비하지 못하면 격리 없이 돌지 않고 실패해요.
  if (isolation && mode !== 'summary' && mode !== 'ask') throw ownError(t('agents.iso.noToolsOnce'));
  const iso = isolation ? await claudeDeps.isolate('claude', { bin, baseEnv: childEnv(), readDirs: [] }) : null;
  try {
    const tools = mode === 'chat' && !botRun && !iso ? await claudeAppTools(cwd, signal) : null;
    return await runClaudeOnceIn({ tools, mode, cwd: iso ? iso.work : cwd, prompt, system, sessionId, model, aiOptions, askApproval, askUser, onEdit, onEditDone, roomAllowed, readDirs, readOnlyDirs, images, promptUuid, onProgress, onPart, onInit, onSteer, onSession, onContextCompacted, signal, work, workspaceOpening, noRecord, mine, bin, iso, forceAsk, botRun: botRun && !iso, procs: iso ? null : procs, botLenient, ownerMcpFile, mcp, memoryFile: iso ? '' : memoryFile, web });
  } finally {
    await iso?.cleanup({ warn: (m, e) => appLog.warn('claude', m, e) });
  }
}
async function runClaudeOnceIn({ tools = null, mode, cwd, prompt, system, sessionId, model, aiOptions, askApproval, askUser, onEdit, onEditDone, roomAllowed, readDirs, readOnlyDirs = [], images, promptUuid, onProgress, onPart, onInit, onSteer, onSession, onContextCompacted, signal, work, workspaceOpening, noRecord, mine, bin, iso, forceAsk = null, botRun = false, procs = null, botLenient = false, ownerMcpFile = '', mcp = null, memoryFile = '', web = false }) {
  const abortController = new AbortController();
  // 사용자가 멈추면(중지 단추·Esc) Claude Code 의 Esc 처럼 지금 차례만 interrupt 로 멈춥니다(세션 기록에 멈춘 자리가 남음).
  // 시간 제한·앱 끄기, 아직 query 가 없을 때, 글 하나로 준 실행(interrupt 를 받지 않음)은 예전처럼 바로 끊습니다.
  let stopping = null;
  const reads = readMarks(); // 끼워 넣은 말을 읽었는지
  signal?.addEventListener('abort', () => {
    if (signal.reason === 'user' && q && input && !input.closed) stopping = gentleStop({ query: q, abort: () => abortController.abort(), onReply: (r) => reads.tell(r?.cancelled, 'unread') });
    else abortController.abort();
  });

  const blocked = []; // 막은 도구 호출(질문 조사). 하나라도 있으면 답을 올리기 전에 담당자가 확인합니다.
  const note = (toolName, verdict) => {
    const item = { tool: toolName, sensitive: !!verdict.sensitive, outside: !!verdict.outside };
    if (!blocked.some((b) => b.tool === item.tool && b.sensitive === item.sensitive && b.outside === item.outside)) blocked.push(item);
  };
  // mine: 내 채널의 기준 문서 조사(question-own). 그 채널에서 고른 승인 방식(없으면 내 Claude 설정)을 따릅니다.
  const brief = mode === 'question-own' && mine === true;
  const optionsOf = (picked) => claudeOptions({ tools, mode, cwd, system, readDirs, model, sessionId, bin, env: { ...(mode === 'chat' && !botRun && !iso ? TODO_ENV : {}), ...childEnv(), ...procs?.env }, aiOptions: picked, userMode: mode === 'chat' || brief ? claudeDeps.userMode() : '', work, workspaceOpening, noRecord, mine: brief, askSummaries: mode === 'chat' && claudeDeps.summariesUnset(), botRun, userLogin: botRun ? claudeDeps.userLogin() : null, readOnlyDirs: botRun ? readOnlyDirs : [], ownerMcpFile: botRun ? ownerMcpFile : '', mcp, web, chrome: mode === 'chat' && !botRun && !iso && claudeDeps.chrome() });
  const options = optionsOf(aiOptions);
  options.abortController = abortController;
  options.includePartialMessages = !!onPart || web; // web: 답을 쓰기 시작한 것을 알아 웹을 찾는 중 표시를 거두려고
  // 훅 실행 표시(#22): 내 비공개 대화에서 내 Claude 설정의 훅이 실패하면 접힌 한 줄로 보입니다(SDK includeHookEvents → hook_started·hook_response, showHookEvent).
  if (mode === 'chat' && onPart) options.includeHookEvents = true;
  // 자식 프로세스를 따로 묶어 띄우고 적어 둡니다(앱이 꺼질 때 함께 끝내고, 강제로 꺼졌으면 다음에 켤 때 정리). stderr 끝은 tail 에 남깁니다.
  const tail = { text: '' };
  // 안전 실행과 서비스 봇의 코드 일(procs, serviceBots/runProcs.mjs)이면 띄운 프로세스 그룹을 적어 끝날 때 함께 끝내요(ai/isolation.mjs endRunProcesses).
  options.spawnClaudeCodeProcess = (o) => { const c = spawnClaude(iso ? isolatedSpawn(iso, o) : o, { signal, tail }); (iso || procs)?.addGroup?.(c.pid); return c; };
  let planMode = ''; // 계획을 승인하며 고른 다음 승인 방식(부른 쪽이 그 세션에 기억)
  let q = null; // 도는 query(계획을 승인하면 승인 방식을 바로 바꿈)
  let permission = options.permissionMode; // 지금 승인 방식(답을 듣지 못했으면 그럴 수 있는 것 가운데 가장 넓은 것)
  let tooWide = false; // 도는 중에 승인 방식을 좁히지 못해 끊음
  const { approve, canUseTool } = claudeApprovals({ mode, work, mine: brief, web, cwd, readDirs, askApproval, askUser, roomAllowed, onEdit, onEditDone, note, startPlan: async (m) => {
    planMode = m;
    const real = await switchPlan(q, m, async (x) => {
      const was = permission;
      if (widerMode(x, permission)) permission = x; // 답을 기다리는 사이 좁히면 꼭 보내게
      try { await switchMode(q, x, claudeDeps.modeMs, (now) => { if (now && widerMode(now, permission)) void tighten(permission); }); permission = x; } catch (e) { // 좁힌 뒤에 늦게 적용됐으면 다시 좁혀요
        if (!e.late && permission === x) permission = e.stayed || was;
        throw e;
      }
    });
    if (!real && widerMode(permission, m)) cutWide(new Error('plan mode refused')); // 앞의 카드에서 넓어졌을 수 있는데 고른 것으로 좁히지 못함
    return real;
  } });
  const cutWide = (e) => { appLog.warn('claude', '도는 실행의 승인 방식을 좁히지 못해 끊어요', e); tooWide = true; abortController.abort(); }; // hangul-ok: log line, not shown
  const tighten = async (want) => {
    try { await switchMode(q, want, claudeDeps.modeMs); permission = want; } catch (e) { cutWide(e); }
  };
  options.canUseTool = canUseTool;
  if (mode === 'chat') {
    // 내 비공개 대화·흐름 작업: 고르거나 따른 승인 방식(내 허용 규칙 포함)대로 돌고, 거기서 허용되지 않은 것만 앱의 승인 카드(canUseTool)로 옵니다.
    // 작업 흐름에서는 다음 실행의 권한·동작을 바꾸는 곳에 쓰는 것을 어느 승인 방식에서든 훅이 먼저 묻습니다(chatPreToolUse).
    // 훅은 승인 카드의 답(기한 없음)을 기다리므로 Claude Code 가 받는 가장 긴 시간으로 두고(GUARD_HOOK), 훅이 실패하면 도구를 막습니다(onFailure: block).
    // 내 비공개 대화에서는 보호 목록을 따로 묻지 않고(guard: false) 되돌리기용 파일 보관만 합니다. 작업 흐름은 그대로 묻습니다.
    // 흐름 작업(work, 3a-2)은 작업 공간의 내 대화와 같은 세션·고른 승인 방식으로 돌지만, 남의 글이 섞이므로 보호 목록은 늘 물어요.
    // 서비스 봇 주인 방식 실행(botRun)도 보호 목록을 물어요(보안 리뷰 H4): 남의 글이 섞일 수 있고, .claude·.git 을 고치면 다음 실행·실행기의 git 이 그 설정으로 돌아요.
    // 다만 봇의 승인 방식이 '나 대신 판단'·'모든 권한'(botLenient)이면 보호 목록으로 강제로 묻지 않고 그 방식을 따라요(2026-12-21 소유자 결정, 봇이 스스로 권한을 넓힐 수 있음을 알고 정함).
    // 남이 시작한 실행은 권한이 편집 자동 수락까지라 botLenient 가 오지 않아요(serviceBots/policy.mjs capPermission).
    const botGuard = botRun === true && botLenient !== true;
    options.hooks = { PreToolUse: [{ ...GUARD_HOOK, hooks: [chatPreToolUse({ cwd, onEdit, onEditDone, approve, guard: work === true || botGuard, force: forceAsk, guardWhy: botRun === true && work !== true ? botGuardReason() : '', again: askAgainOf(roomAllowed, cwd), memory: memoryFileWrite(memoryFile) })] }], ...(onEditDone ? { PostToolUse: [{ matcher: EDIT_MATCHER, hooks: [chatPostToolUse({ cwd, onEditDone })] }] } : {}) };
    if (onEditDone) options.hooks.PostToolUseFailure = [{ matcher: EDIT_MATCHER, hooks: [chatPostToolFailure({ cwd, onEdit })] }];
    // 한 번 실행은 부른 요청만 해요: 이어 연 세션에 남아 있던 예약이 그 안에서 울려 차례를 만들지 않게 막아요(열어 둔 세션은 liveQueryOptions 의 훅이 가림).
    options.hooks.UserPromptSubmit = [{ hooks: [async (asked) => {
      if (['loop_wakeup', 'schedule_wakeup'].includes(asked?.source)) return { decision: 'block', reason: '이 실행에서는 예약을 돌리지 않습니다.', suppressOutput: true }; // hangul-ok: AI-facing text the model reads
      input?.alive();
      return {};
    }] }];
  }
  if (mode !== 'chat') {
    // 질문 조사·요약: 도구를 부르기 전에 앱이 먼저 판단합니다. Claude Code 가 스스로 허용하는 읽기(작업 폴더 안)나
    // 내 설정의 허용 규칙보다 먼저 적용되므로, 민감한 파일 읽기와 읽기 아닌 도구가 묻지 않고 실행되지 않습니다.
    // 기준 문서 조사(mine): 민감한 파일·폴더 밖 읽기·파일 수정은 그대로 막고, 그 밖의 도구(MCP 등)는 고른 승인 방식에 맡깁니다
    // (Claude Code 가 물을 때만 canUseTool 로 와서 승인 카드가 뜸).
    options.hooks = {
      PreToolUse: [{
        hooks: [async (input) => {
          const verdict = judgeTool(mode, { cwd, toolName: input.tool_name, input: input.tool_input || {}, readDirs, mine: brief, web });
          // web: 'public' 은 다른 사람이 부른 실행이에요. 이 Mac·사내에서만 열리는 페이지는 읽지 않아요(다른 곳으로 옮겨 가는 주소는 Claude 가 다시 물어 와요)
          if (web === 'public' && verdict.decision === 'allow' && input.tool_name === 'WebFetch' && await insideUrl(input.tool_input?.url)) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: RULE_MESSAGES.webInside } };
          if (verdict.decision === 'allow') return { continue: true };
          if (verdict.decision === 'ask' && brief) return { continue: true };
          if (verdict.decision === 'deny') note(input.tool_name, verdict);
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: verdict.decision, permissionDecisionReason: verdict.reason || '담당자 확인이 필요합니다.' } }; // hangul-ok: AI-facing text the model reads
        }],
      }],
    };
  }

  // 남의 글이 실리는 실행(내 대화가 아니거나 기록 없는 대화·흐름 작업)의 도구 결과는 디스크에 보관하지 않아요(aiStore.mjs).
  const turn = claudeTurn({ mode, mine: brief, web, cwd, readDirs, onPart, onProgress, onInit, onSession, sessionId, note, onContextCompacted, persist: mode === 'chat' && !noRecord && !work });
  // 내 비공개 대화·흐름 작업: 일하는 중에 보낸 말을 도는 작업에 이어 넣을 수 있게 입력을 흘려 넣는 방식으로 줍니다(steerInput).
  // 그 밖의 모드(질문 조사·요약)는 예전처럼 글 하나로 줍니다. 끼워 넣는 통로는 이 실행이 도는 동안만 조정부에 알립니다.
  // 첨부한 그림은 내 비공개 대화에서 이미지 블록으로 넘깁니다(남의 질문 조사·요약은 글 하나 그대로, 그림은 첨부 폴더에서 읽음).
  const pictures = mode === 'chat' ? claudeImageBlocks(images) : { blocks: [], skipped: [] };
  const input = mode === 'chat' && (onSteer || pictures.blocks.length) ? steerInput(prompt, { signal: abortController.signal, images: pictures.blocks, firstUuid: promptUuid }) : null;
  // stopTask: 이 실행이 도는 동안 백그라운드 작업(명령·보조 AI)을 멈춥니다(SDK Query.stopTask, 멈추면 task_notification 이 stopped 로 옴).
  // background: 지금 앞에서 도는 명령·보조 AI 를 뒤로 보냅니다(Claude Code 의 Ctrl+B, SDK Query.backgroundTasks).
  // control: 세션 정보 칸이 도는 실행에 제어 요청(MCP 다시 연결·켜고 끄기, 컨텍스트 분류)을 보낼 때(query 가 없으면 null)
  if (input && onSteer) onSteer({ tells: true, send: async (text, id = randomUUID(), { onFate = null, images: pics = [], dirs = [] } = {}) => { openDirs(readDirs, dirs); if (!input.push(text, id, claudeImageBlocks(pics).blocks)) return false; reads.add(id, onFate); return true; }, stopTask: async (taskId) => { if (!q?.stopTask) return false; await q.stopTask(String(taskId)); return true; }, background: async (toolUseId) => (q?.backgroundTasks ? q.backgroundTasks(toolUseId || undefined) : false), control: async (fn) => (q && !input.closed ? fn(q) : null),
    // 도는 중에 고른 승인 방식이 좁아지면 이 실행에도 바로 닿게 합니다. 좁히지 못하면 끊습니다(넓히는 것은 다음 실행부터).
    narrow: async (picked) => {
      const want = optionsOf(picked).permissionMode;
      if (q && widerMode(permission, want)) await tighten(want);
    } });
  const drops = droppedEdits((name, input, edit, dropped) => tellEdit({ cwd, onEdit }, name, input, { edit, dropped }));
  try {
    q = claudeDeps.query({ prompt: input ? input.messages : prompt, options });
    for await (const msg of q) {
      drops(msg);
      reads.see(msg);
      // 멈춘 차례의 끝: 이어 넣은 말이 남아 있어도 입력을 닫아 실행을 끝냅니다(interrupt 가 대기 중인 말도 취소함).
      let mine = true;
      if (msg.type !== 'result') input?.see(msg);
      else if (!input) mine = !machineResult(msg) || echoedIds(msg).length > 0; // 글 하나로 준 실행: 돌려줄 번호는 그 말 하나뿐
      else if (!stopping) {
        mine = input.onResult(msg); // 끼워 넣은 말이 남아 있지 않으면 입력을 닫아 이 result 뒤에 끝나게 합니다.
        if (mine && !msg.is_error) reads.tell(reads.ids.filter((id) => !input.waits(id)), 'read'); // 번호를 돌려주지 않는 판: 처리된 것으로 세어 뺀 말
      }
      turn.handle(msg, { skipResult: !!stopping, foreign: !mine });
      if (msg.type === 'result' && stopping) input?.close();
    }
    if (tooWide) throw ownError(t('agents.live.closing'));
    if (stopping) throw ownError(t('agents.stoppedDot'), { code: 'stopped' });
    if (input && !input.answered && !turn.result().text && !signal?.aborted) throw ownError(t('ai.chat.unanswered')); // 빈 알림만 오고 내 말의 답은 오지 않음
  } catch (e) {
    // 실패한 까닭(CLI 와 SDK 판이 맞지 않음, 옵션 거절 등)은 stderr 에만 나오는 일이 많습니다. 끝의 몇 KB 를 오류 상세와 기록에 남깁니다(비밀값은 가림).
    const detail = tailText(tail);
    if (detail && e && typeof e === 'object' && !e.detail) e.detail = detail;
    if (tooWide) throw ownError(t('agents.live.closing'));
    if (!signal?.aborted) appLog.warn('claude', `Claude 실행이 실패했어요${detail ? ` stderr: ${detail.slice(-1500)}` : ''}`, e); // hangul-ok: log line, not shown
    throw e;
  } finally {
    stopping?.done();
    if (input) { input.close(); reads.tell(reads.ids, 'unknown'); onSteer?.(null); }
  }
  return turn.result({ planMode, blocked, noRecord });
}

// ---------- 열어 둔 세션(#4): 내 대화를 요청마다 닫지 않고 이어 씁니다(claudeLive.mjs).
// 열어 둔 세션을 다시 쓸지 정하는 실행 옵션의 모양: 모델·승인 방식(열린 채로 바꿈)과 세션 번호·중단 장치·환경은 빼고 견줍니다.
const LIVE_SIG_SKIP = new Set(['model', 'permissionMode', 'resume', 'abortController', 'env', 'pathToClaudeCodeExecutable']);
export function liveSig(options = {}) {
  const keys = Object.keys(options).filter((k) => !LIVE_SIG_SKIP.has(k) && typeof options[k] !== 'function').sort();
  return JSON.stringify(keys.map((k) => [k, options[k]]));
}

/** 사용자 메시지 한 건(글 하나로 줄 때 SDK 가 쓰는 모양과 같게). blocks: 첨부한 그림 블록 */
export function userMessage(text, { uuid, priority = '', blocks = [] } = {}) {
  return { type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: String(text) }, ...blocks] }, parent_tool_use_id: null, uuid, ...(priority ? { priority } : {}) };
}

/**
 * 받을 곳이 없을 때(차례 사이의 백그라운드 보조 AI 등) 승인·훅·입력 요청을 처리할 것을 범위 단위 함수(pool.idle)로 만듭니다.
 * 승인은 평소처럼 승인 카드로 묻고(그 범위의 대기 승인 줄), 파일 수정은 범위 단위로 보관해 되돌릴 수 있게 하며, 입력 요청은 폼으로 묻습니다.
 * 범위 함수가 없으면 묻지 않고 거절합니다(훅은 통과).
 */
export function liveIdleCtx(host, cwd) {
  const spec = host.pool?.idle?.(host.scope) || null;
  if (!spec) return { canUseTool: async () => ({ behavior: 'deny', message: DENY_MESSAGE }), preToolUse: async () => ({ continue: true }), postToolUse: async () => ({}), elicit: null };
  // 묻는 동안은 세션을 붙듭니다(host.hold: 그동안 닫거나 조용함으로 끊지 않음). 되묻는 선택지(AskUserQuestion)도 평소처럼 선택 창으로 묻습니다.
  const askApproval = (req) => host.hold(spec.askApproval(req));
  const askUser = spec.askUser ? (questions, signal) => host.hold(spec.askUser(questions, signal)) : null;
  const roomAllowed = spec.roomAllowed || new Set();
  const { approve, canUseTool } = claudeApprovals({ mode: 'chat', work: false, cwd, askApproval, askUser, roomAllowed, onEdit: editOwner(host, spec.onEdit), onEditDone: spec.onEditDone, note: () => {}, startPlan: (m) => host.planned(m), planChoices: () => claudePlanChoices(host.planPick, host.refused) });
  // 선택 창을 띄울 수 없으면 되묻는 선택지는 답 없이 허용하지 않고 거절합니다.
  const guarded = async (name, input, opts) => (name === 'AskUserQuestion' && !askUser ? { behavior: 'deny', message: '지금은 담당자에게 물을 수 없습니다. 가장 무난한 쪽으로 이어 가거나, 나중에 글로 물어봐 주세요.' } : canUseTool(name, input, opts)); // hangul-ok: AI-facing text the model reads
  return { canUseTool: guarded, preToolUse: chatPreToolUse({ cwd, onEdit: spec.onEdit, onEditDone: spec.onEditDone, approve, guard: false, again: askAgainOf(roomAllowed, cwd) }), postToolUse: chatPostToolUse({ cwd, onEditDone: spec.onEditDone }), cwd, onEdit: spec.onEdit, elicit: spec.onElicit ? (req, opts) => host.hold(spec.onElicit(req, opts)) : null };
}

// 열어 둔 세션에서 아직 끝나지 않은 고침(host.edits: 도구 호출 번호 → { ctx 알린 곳, name, input, asking }).
// 고침을 알릴 때와 끝날 때 받는 곳(host.consumer())이 다를 수 있어, 처음 알린 곳에 끝까지 알려요.
/** 승인 카드의 물음과 답을 그 고침을 알린 곳에 전하는 onEdit. 쓰지 않고 끝난 고침은 목록에서도 빼요(도구 결과가 안 와도 다시 기다리지 않게) */
function editOwner(host, onEdit) {
  return onEdit && ((path, options) => {
    const e = host.edits?.get(options?.edit);
    if (e) e.asking = !!options.asking;
    if (options?.dropped) host.edits?.delete(options.edit);
    return (e?.ctx.onEdit || onEdit)(path, options);
  });
}
/** 차례가 끝남: 그 차례에 알린 끝나지 않은 고침(백그라운드 보조 AI)을 차례 사이의 보관으로 넘겨요. 그 차례의 보관은 곧 저장되어 뒤의 일을 담지 못해요 */
function passEdits(host, ctx) {
  for (const [edit, e] of host.edits || []) {
    if (e.ctx !== ctx) continue;
    tellEdit(ctx, e.name, e.input, { edit, dropped: e.asking ? 'denied' : 'failed' }); // 묻는 중이면 아직 쓰지 않은 것이 분명해요
    e.ctx = host.idleCtx;
    tellEdit(e.ctx, e.name, e.input, { edit, completionExpected: true, ...(e.agent ? { agent: e.agent } : {}) });
    if (e.asking) tellEdit(e.ctx, e.name, e.input, { edit, asking: true });
  }
}

/** 차례를 시작하는 글에 돌려줄 훅의 답(Host.promptBlock 의 결과로). 이어 온 글 가운데 멈춘 예약의 것은 따르지 말라고 알려요(훅은 글을 고치지 못함) */
const promptAnswer = (stopped) => (stopped === true ? { decision: 'block', reason: '사용자가 멈춘 예약입니다.', suppressOutput: true } // hangul-ok: AI-facing text the model reads
  : stopped ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: `아래 글은 사용자가 멈춘 예약이 보낸 것입니다. 하지 말고 답에서도 말하지 마세요. 나머지 글만 하세요.\n\n${stopped.join('\n\n')}` } } // hangul-ok: AI-facing text the model reads
    : {});

/**
 * 열어 둔 세션의 query 를 만듭니다. 승인·훅·입력 요청은 그때 메시지를 받는 곳(host.consumer())의 것을 쓰고, 받을 곳이 없으면
 * 범위 단위의 것(liveIdleCtx)을 씁니다(기다리지 않음: 기다리면 그 도구 호출이 멈추고 훅은 되돌리기 보관 없이 통과해 버림).
 * perTaskStopAffordance: 작업마다 [멈추기]를 보여 주므로, Esc 가 백그라운드 보조 AI 까지 멈추지 않습니다(SDK 설명).
 * promptSuggestions: 다음 요청 제안(#18, result 뒤 prompt_suggestion).
 */
// 보조 AI 진행 요약을 켤지(설정 › 에이전트 aiTaskSummaries, 기본 켬). main.mjs 가 설정이 바뀔 때 알려 줘요. 바뀌면 실행 옵션의 모양(liveSig)이 달라져 쉴 때 다시 엽니다.
let summariesOn = true;
export function setLiveSummaries(on) { summariesOn = on !== false; }
export const liveSummaries = () => summariesOn;

export function liveQueryOptions(host, base, { spawn = spawnClaude } = {}) {
  const tail = { text: '' };
  host.tail = tail;
  host.idleCtx = liveIdleCtx(host, base.cwd);
  host.edits = new Map();
  // 세션이 닫히면 끝남이 더 오지 않으니 기다림을 모두 풀어요
  host.ac.signal.addEventListener('abort', () => { for (const [edit, e] of host.edits) tellEdit(e.ctx, e.name, e.input, { edit, dropped: e.asking ? 'denied' : 'failed' }); host.edits.clear(); }, { once: true });
  const editEnd = (id) => { const e = host.edits.get(id); host.edits.delete(id); return e; };
  host.dropped = droppedEdits((name, input, edit, dropped) => { const e = editEnd(edit); if (e) tellEdit(e.ctx, name, input, { edit, dropped }); });
  // agentProgressSummaries: 도는 보조 AI 마다 약 30초에 한 줄 진행 요약(task_progress.summary, 소유자 결정 1: 켬, 설정에서 끌 수 있음)
  const options = { ...base, abortController: host.ac, includePartialMessages: true, includeHookEvents: true, perTaskStopAffordance: true, promptSuggestions: true, agentProgressSummaries: liveSummaries() };
  options.spawnClaudeCodeProcess = (o) => spawn(o, { signal: host.ac.signal, tail });
  options.canUseTool = async (name, input, opts) => {
    if (host.skips && claudeSkips(name, input, { ...opts, asksShell: () => asksShell(base.cwd) }) && !guardedWrite(base.cwd, name, input)) return { behavior: 'allow', updatedInput: input };
    // 하위 에이전트가 묻는 승인이면 그 동안 작업판 줄을 "승인 기다리는 중"으로(설계 agent-visibility 3.3)
    const who = opts?.agentID ? { agentId: String(opts.agentID), toolUseId: String(opts.toolUseID || '') } : null;
    if (who) host.waiting?.(who, true);
    try { return await host.consumer().canUseTool(name, input, opts); } catch (e) { appLog.warn('claude', '열어 둔 세션의 승인을 받지 못해 거절해요', e); return { behavior: 'deny', message: DENY_MESSAGE }; } // hangul-ok: log line, not shown
    finally { if (who) host.waiting?.(who, false); }
  };
  options.hooks = {
    PreToolUse: [{ ...GUARD_HOOK, hooks: [async (input, id, opts) => {
      if (/^(CronCreate|ScheduleWakeup)$/.test(input?.tool_name) && host.pool?.canHold(host) === false) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: loopLimitMessage(host.pool.maxOpen) } };
      if (/^(CronCreate|ScheduleWakeup)$/.test(input?.tool_name)) host.noteMade?.(input.tool_input?.prompt);
      try {
        const ctx = host.consumer();
        if (EDIT_TOOLS.has(input.tool_name)) host.edits.set(String(input.tool_use_id || id || ''), { ctx, name: input.tool_name, input: input.tool_input, agent: input.agent_id || '', asking: false });
        return await ctx.preToolUse(input, id, opts);
      } catch { return { continue: true }; }
    }] }],
    PostToolUse: [{ matcher: EDIT_MATCHER, hooks: [async (input, id, opts) => { try { return await (editEnd(String(input.tool_use_id || id || ''))?.ctx || host.consumer()).postToolUse(input, id, opts); } catch { return {}; } }] }],
    PostToolUseFailure: [{ matcher: EDIT_MATCHER, hooks: [async (input, id) => { const e = editEnd(String(input?.tool_use_id || id || '')); return e ? chatPostToolFailure(e.ctx)(input, id) : {}; }] }],
    // 멈춘 예약이 울렸거나 연결이 끊긴 뒤 울린 차례는 시작하지 않습니다(Host.promptBlock).
    UserPromptSubmit: [{ hooks: [async (input) => promptAnswer(host.promptBlock?.(input))] }],
    // 차례가 끝날 때 남은 반복·예약(/loop)을 받아, 남아 있는 동안 세션을 닫지 않습니다.
    Stop: [{ hooks: [async (input) => { host.setCrons?.(input?.session_crons); return {}; }] }],
  };
  options.onElicitation = async (req, opts) => {
    try { const c = host.consumer(); return c.elicit ? await c.elicit(req, opts) : { action: 'decline' }; } catch { return { action: 'decline' }; }
  };
  return options;
}

// 스스로 시작한 차례를 받는 일이 마지막 메시지 뒤 이만큼 조용하면 그때까지로 끝냅니다(result 가 오지 않아 그 범위의 줄을 막지 않게).
// 도구 하나가 오래 걸리는 차례도 있어 넉넉히 둡니다. 쉬는 상태 알림(session_state_changed)은 CLI 설정 없이는 오지 않아 기대지 않습니다.
export const ATTACH_QUIET_MS = 5 * 60e3;

/**
 * 열어 둔 세션으로 내 대화 한 차례를 돌립니다(채널의 내 AI·홈 세션의 Claude). 결과 모양은 runClaudeOnce 와 같습니다.
 * live: ClaudeLive, scope: 범위, keepDirs: 세션을 여는 동안 계속 읽을 폴더(채널의 추가 폴더).
 * readDirs 의 나머지(이번 요청에 붙인 파일 폴더)는 그 상위 폴더를 세션을 열 때 함께 엽니다(additionalDirectories, 한 번 붙이면 그 범위 동안 유지).
 *   예전처럼 Claude Code 가 그 폴더를 작업 폴더로 알아 승인 방식(dontAsk·auto 포함)과 상관없이 읽습니다. 처음 붙일 때 한 번 세션을 다시 엽니다.
 * attach: 요청 없이 Claude Code 가 스스로 시작한 차례(백그라운드 작업이 끝났다는 알림)를 받아 감. 받을 것이 없으면 null.
 * onElicit: MCP 서버의 입력 요청(#19)을 화면의 폼으로 묻는 함수.
 * foreign: 남의 지침·링크가 든 대화(열려 있는 동안 승인 방식을 저절로 넓히지 않음, claudeLive.mjs Host.foreign).
 */
async function runClaudeLive({ live: pool, scope, attach = false, cwd, prompt = '', system, sessionId, model, aiOptions, askApproval: askApprovalRaw, askUser: askUserRaw, onEdit, onEditDone, roomAllowed = new Set(), readDirs = [], keepDirs = null, attachRoot = '', images = [], promptUuid = '', onProgress, onPart, onBackgroundParts, onInit, onSteer, onSession, onElicit: onElicitRaw = null, signal, quietMs = ATTACH_QUIET_MS, onContextCompacted = null, foreign = false, memoryFile = '' }) {
  const bin = await claudeDeps.locate('claude');
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  // 붙인 파일: 그 범위의 첨부 폴더(attachRoot)를 처음부터 늘 함께 엽니다(없으면 만듦). 붙일 때마다 실행 옵션이 바뀌어 세션을 다시 열지 않게.
  const keep = [...(Array.isArray(keepDirs) ? keepDirs : readDirs)];
  if (attachRoot && typeof attachRoot === 'string' && attachRoot.startsWith('/')) {
    try { mkdirSync(attachRoot, { recursive: true, mode: 0o700 }); } catch {}
    if (!keep.includes(attachRoot)) keep.push(attachRoot);
  }
  const tools = attach ? null : await claudeAppTools(cwd, signal); // 도구가 바뀌면 옵션의 모양(liveSig)이 달라져 다음 말에서 같은 대화로 다시 열려요
  const optionsOf = (picked, pickedModel) => claudeOptions({ tools, mode: 'chat', cwd, system, readDirs: keep, model: pickedModel, sessionId, bin, env: { ...LIVE_ENV, ...childEnv() }, aiOptions: picked, userMode: claudeDeps.userMode(), askSummaries: claudeDeps.summariesUnset(), chrome: claudeDeps.chrome() });
  const shapeOf = (o) => ({ sig: liveSig({ ...o, agentProgressSummaries: liveSummaries() }), rest: liveSig({ ...o, effort: '', agentProgressSummaries: liveSummaries() }), model: o.model || '', effort: o.effort || '', permissionMode: o.permissionMode || '' });
  const base = optionsOf(aiOptions, model);
  let host = null;
  let restarted = 0;
  let deferred = false;
  if (attach) {
    host = pool.get(scope);
    // 받을 것이 없거나, 그사이 다른 요청이 붙어 함께 받아 가는 중이면 할 일이 없습니다(오류로 보이지 않게).
    if (!host || !host.pendingTurn) return null;
  } else {
    ({ host, restarted, deferred } = await pool.ensure(scope, { ...shapeOf(base), sessionId: sessionId || '', tune: (picked) => shapeOf(optionsOf(picked, picked?.model)), foreign, start: (h) => claudeDeps.query({ prompt: h.chan.messages, options: liveQueryOptions(h, h.permissionMode ? { ...base, permissionMode: h.permissionMode } : base) }) }));
  }
  if (signal?.aborted) throw ownError(t('agents.stoppedDot'), { code: 'stopped' });
  const blocked = [];
  const note = (toolName, verdict) => { blocked.push({ tool: toolName, sensitive: !!verdict.sensitive, outside: !!verdict.outside }); };
  // 묻는 동안(승인 카드·선택·폼)은 조용함 감시를 멈추고 세션을 붙듭니다(host.hold).
  let quiet = null; // 스스로 시작한 차례를 받는 중 조용함 감시
  let armQuiet = () => {};
  const asking = async (p) => { clearTimeout(quiet); try { return await host.hold(p); } finally { if (!host.asking) armQuiet(); } };
  const askApproval = (req) => asking(askApprovalRaw(req));
  const askUser = askUserRaw ? (questions, sig) => asking(askUserRaw(questions, sig)) : askUserRaw;
  const onElicit = onElicitRaw ? (req, opts) => elicitWith((r, o) => asking(onElicitRaw(r, o)), req, opts, turn.feed) : null;
  const { approve, canUseTool } = claudeApprovals({ mode: 'chat', work: false, cwd, readDirs, askApproval, askUser, roomAllowed, onEdit: editOwner(host, onEdit), onEditDone, note, startPlan: (m) => host.planned(m), planChoices: () => claudePlanChoices(host.planPick, host.refused) });
  const ctx = { canUseTool, preToolUse: chatPreToolUse({ cwd, onEdit, onEditDone, approve, guard: false, again: askAgainOf(roomAllowed, cwd), memory: memoryFileWrite(memoryFile) }), postToolUse: chatPostToolUse({ cwd, onEditDone }), cwd, onEdit, elicit: onElicit };
  const turn = claudeTurn({ mode: 'chat', cwd, readDirs, onPart, onProgress, onInit, onSession, sessionId: host.sessionId || sessionId, note, onContextCompacted, todos: startTodos(host.todos ||= [], { goOn: attach }), meter: host.meter });
  if (restarted) turn.feed.notice(t('agents.claude.restarted', { n: restarted }), 'warn');
  if (deferred) turn.feed.notice(t('agents.claude.deferred'), 'info');
  const pictures = claudeImageBlocks(images);
  let stopping = null;
  let repeat = false; // 받아 간 차례를 예약(/loop 등)이 시작함
  let began = 0; // 받아 간 차례가 시작된 때
  return new Promise((resolve, reject) => {
    let over = false;
    let onAbort = null;
    const steered = []; // 이 차례에 끼워 넣은 말의 번호들
    const finish = (err) => {
      if (over) return;
      over = true;
      tracker.stop();
      clearTimeout(quiet);
      stopping?.done();
      host.detach(sink, { began, repeat });
      passEdits(host, ctx);
      if (onAbort) signal?.removeEventListener?.('abort', onAbort);
      onSteer?.(null);
      // 끼워 넣었지만 아직 읽지 않은 말은 거두고 끝냅니다(거둔 말은 줄로 돌아가므로, 세션에 남으면 두 번 감)
      const left = host.closed ? [] : steered.filter((id) => host.reads.has(id));
      if (left.length) return void host.recall(left).catch(() => {}).then(() => settle(err));
      settle(err);
    };
    const settle = (err) => {
      if (!err) return resolve({ ...turn.result({ blocked }), ...(repeat ? { repeat } : {}) });
      // 한도 오류인데 이 차례가 한도 알림을 받지 못했으면(차례 사이에 와 세션이 받아 둠) 세션이 기억한 풀리는 시각을 씁니다.
      if (err && typeof err === 'object' && err.limit && !err.limit.resetAt && host.limit?.resetAt) err.limit = { ...err.limit, resetAt: host.limit.resetAt, kind: err.limit.kind || host.limit.kind };
      const detail = tailText(host.tail);
      if (detail && typeof err === 'object' && !err.detail) err.detail = detail;
      if (!signal?.aborted) appLog.warn('claude', `열어 둔 Claude 세션의 차례가 실패했어요${detail ? ` stderr: ${detail.slice(-1500)}` : ''}`, err); // hangul-ok: log line, not shown
      reject(err);
    };
    const stopped = () => finish(ownError(t('agents.stoppedDot'), { code: 'stopped' }));
    // 처리됐다는 말을 끝내 듣지 못하면 이 요청만 끝냅니다(세션은 열어 둠). 내 답을 하나도 받지 못했으면 빈 답이 아니라 받지 못했다고 알립니다.
    const tracker = turnTracker({ onLost: (ok) => (stopping ? stopped() : finish(ok ? null : ownError(t('ai.chat.unanswered')))) });
    armQuiet = () => {
      if (!attach || !(quietMs > 0) || over || host.asking) return;
      clearTimeout(quiet);
      quiet = setTimeout(() => { host.abandonTurn(); finish(); }, quietMs);
      quiet.unref?.();
    };
    const sink = {
      ctx,
      background: onBackgroundParts && ((msg, toolUseId, completed) => {
        if (signal?.aborted || msg.type === 'result') return;
        turn.handle(msg);
        if (completed) onBackgroundParts(turn.feed.parts().filter((part) => part.id === toolUseId || part.parent === toolUseId));
      }),
      handle(msg, { foreign = false, timed = false, machine = false, at = 0 } = {}) {
        if (over) return;
        if (attach && timed) repeat = true;
        if (attach) began ||= at;
        armQuiet();
        // 스스로 시작한 차례를 받는 중에 Claude Code 가 쉬는 상태로 돌아가면(result 없이 끝남) 기다리지 않고 끝냅니다(그 알림을 켠 CLI 일 때만 옴).
        if (attach && msg.type === 'system' && msg.subtype === 'session_state_changed' && msg.state === 'idle') { host.abandonTurn(); return void finish(); }
        try {
          if (msg.type === 'result' && stopping && !foreign) { turn.handle(msg, { skipResult: true }); return void stopped(); }
          if (msg.type !== 'result') { tracker.see(msg); turn.handle(msg); return; }
          if (attach) { turn.handle(msg, { foreign: foreign || machine }); return void finish(); } // 스스로 시작한 차례: result 하나로 끝남
          // foreign: 함께 받아 간 스스로 시작한 차례, machine: 알림·예약이 내 말보다 먼저 시작한 차례. 그래도 내 말을 접어 처리했으면 내 것입니다(turnTracker).
          const { mine, done } = tracker.onResult(msg, foreign || machine);
          if (mine && !msg.is_error) host.reads.tell(steered.filter((id) => !tracker.has(id)), 'read'); // 번호를 돌려주지 않는 판: 처리된 것으로 세어 뺀 말
          turn.handle(msg, { foreign: !mine });
          if (done) finish();
        } catch (e) { finish(e); }
      },
      started: tracker.alive,
      fail(e) { finish(stopping ? ownError(t('agents.stoppedDot'), { code: 'stopped' }) : e); },
    };
    onAbort = () => {
      // 내 답은 이미 받았고 이어 넣은 말이 처리됐다는 말만 기다리는 중이면(Claude Code 는 쉬는 중) 기다림만 끝냅니다(세션은 그대로). 줄 선 이어 넣은 말이 곧 돌지 않게
      // 그 말은 취소합니다(interrupt 의 cancelQueued, 쉬는 중이라 백그라운드 작업은 남음).
      if (signal.reason === 'user' && tracker.answered && tracker.idle) { Promise.resolve().then(() => host.q.interrupt?.({ cancelQueued: true })).then((r) => host.reads.tell(r?.cancelled, 'unread')).catch(() => {}); return void finish(); }
      // 사용자가 멈춤(Esc·[중지]): 지금 차례만 interrupt(백그라운드 작업은 남음). 5초 안에 끝나지 않으면 세션을 닫습니다.
      // 앱 끄기·시간 제한·로그아웃: 세션을 닫습니다(그 세션의 백그라운드 작업도 함께 멈춤).
      // 남은 내 말을 모두 취소했다는 답을 들으면 바로 끝냅니다: 그 말은 이제 돌지 않아 내 것이라는 result 가 오지 않아요(스스로 시작한 차례에 붙어 있던 때 등).
      if (signal.reason === 'user') stopping = gentleStop({ query: host.q, abort: () => pool.close(scope, 'abort', host), onReply: (r) => host.reads.tell(r?.cancelled, 'unread'), onReceipt: (r) => {
        if (!tracker.size || !Array.isArray(r?.cancelled) || !tracker.drop(r.cancelled)) return;
        if (host.turning) host.cutTurn(); // 도는 차례가 없으면 버릴 것도 없음(바로 뒤에 온 다른 차례의 답을 버리지 않게)
        stopped();
      } });
      else pool.close(scope, signal.reason === 'quit' ? 'quit' : 'abort', host);
    };
    try { host.attach(sink, { own: attach }); } catch (e) {
      if (attach) return void resolve(null); // 그사이 다른 요청이 붙음: 그 요청이 함께 받아 감
      reject(e);
      return;
    }
    if (over) return; // 모아 둔 메시지로 이미 끝남
    armQuiet();
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    if (!attach) {
      const id = promptUuid || randomUUID();
      tracker.add(id);
      if (!host.push(userMessage(prompt, { uuid: id, blocks: pictures.blocks }), { text: prompt })) return void finish(ownError(t('agents.live.closed')));
    }
    // stopTask·background·control 은 세션이 열려 있는 동안 늘 쓸 수 있지만, 일하는 중의 통로로도 알립니다(일하는 중에 보내기와 같은 자리).
    onSteer?.({
      tells: true,
      send: async (text, id = randomUUID(), { onFate = null, images: pics = [], dirs = [] } = {}) => {
        if (over || host.closed) return false;
        openDirs(readDirs, dirs);
        tracker.add(id);
        if (!host.push(userMessage(text, { uuid: id, priority: 'next', blocks: claudeImageBlocks(pics).blocks }), { steer: true, text, onFate })) return false;
        steered.push(id);
        return true;
      },
      stopTask: async (taskId) => { await host.q.stopTask(String(taskId)); return true; },
      background: async (toolUseId) => (host.q.backgroundTasks ? host.q.backgroundTasks(toolUseId || undefined) : false),
      control: async (fn) => (host.closed ? null : fn(host.q)),
    });
  });
}

// 곁 질문(#10, Claude Code 의 /btw): 지금 대화의 맥락을 보지만 본 세션 기록은 바꾸지 않는 일회용 질문.
// 근거: https://code.claude.com/docs/en/interactive-mode "Side questions with /btw"(2026-11-17 확인) — 대화에 이미 있는 것으로만 답하고(도구 없음),
// 질문과 답은 대화 기록에 들어가지 않으며, 일하는 중에도 쓸 수 있습니다.
// SDK: resume 로 그 세션을 읽되 forkSession(새 세션 번호로 갈라짐)·persistSession: false(기록 파일을 남기지 않음), 도구 없이 한 번만 답합니다(sdk.d.ts 0.3.322 Options).
export const SIDE_SYSTEM = '이것은 담당자의 곁 질문입니다. 지금까지의 대화에 이미 있는 내용으로만 짧게 답하세요. 도구를 쓰지 말고, 하던 일을 이어 가지 마세요. 이 질문과 답은 대화 기록에 남지 않습니다.'; // hangul-ok: AI-facing text the model reads
/** 곁 질문 실행 옵션(순수 함수). sessionId 가 없으면(아직 보내지 않은 대화) 맥락 없이 한 번 답합니다. */
export function claudeSideOptions({ cwd, sessionId = '', model = '', aiOptions = {}, bin, env } = {}) {
  const base = claudeOptions({ mode: 'chat', cwd, system: SIDE_SYSTEM, sessionId: sessionId || undefined, model, aiOptions, bin, env, userMode: '' });
  return {
    ...base,
    ...(sessionId ? { resume: sessionId, forkSession: true } : {}),
    persistSession: false,
    permissionMode: 'default',
    tools: [],
    allowedTools: [],
    strictMcpConfig: true,
    mcpServers: {},
    maxTurns: 1,
  };
}
export async function claudeSide({ cwd, sessionId = '', question, model = '', aiOptions = {}, signal = null } = {}) {
  const bin = await locate('claude');
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  const ac = new AbortController();
  if (signal?.aborted) ac.abort(); else signal?.addEventListener?.('abort', () => ac.abort(), { once: true });
  const tail = { text: '' };
  const options = { ...claudeSideOptions({ cwd, sessionId, model, aiOptions, bin, env: childEnv() }), abortController: ac };
  options.spawnClaudeCodeProcess = (o) => spawnClaude(o, { signal: ac.signal, tail });
  options.canUseTool = async () => ({ behavior: 'deny', message: '곁 질문에서는 도구를 쓰지 않습니다. 대화에 있는 내용으로만 답하세요.' }); // hangul-ok: AI-facing text the model reads
  let text = '';
  let last = '';
  try {
    for await (const msg of query({ prompt: String(question), options })) {
      if (msg.type === 'assistant' && !msg.parent_tool_use_id) { const t = (msg.message?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(''); if (t) last = t; }
      if (msg.type === 'result') text = msg.subtype === 'success' ? (msg.result || last) : last;
    }
  } catch (e) {
    if (ac.signal.aborted) throw ownError(t('agents.stoppedDot'), { code: 'stopped' });
    const detail = tailText(tail);
    if (detail && e && typeof e === 'object' && !e.detail) e.detail = detail;
    throw e;
  }
  return { text: String(text || last).trim() };
}

/**
 * 훅 실행(#22) 하나를 진행 조각으로(순수 함수). Claude Code 처럼 잘 끝난 훅은 대화에 남기지 않고, 실패한 훅만 끝난 자리에 접힌 한 줄로 보입니다
 * (출력은 stdout·stderr). 도는 동안은 진행 줄에만 알립니다(onProgress). 멈춘(cancelled) 훅과 이름이 없는 훅(앱이 SDK 로 건 콜백 등)은 보이지 않습니다.
 */
export function showHookEvent(feed, msg, onProgress) {
  if (msg?.type !== 'system' || !['hook_started', 'hook_response'].includes(msg.subtype) || !msg.hook_id || !String(msg.hook_name || '').trim()) return false;
  if (msg.subtype === 'hook_started') { sayProgress(onProgress, 'agents.progress.hook'); return true; }
  if (msg.outcome === 'success' || msg.outcome === 'cancelled') return true;
  const id = `hook:${msg.hook_id}`;
  feed.tool(id, { tool: 'hook', label: t('agents.look.hook'), target: [msg.hook_event, msg.hook_name].filter(Boolean).join(' · '), group: 'hook' });
  const out = [msg.stdout, msg.stderr].map((x) => String(x || '').trim()).filter(Boolean).join('\n') || String(msg.output || '').trim();
  feed.toolDone(id, { status: 'error', output: out });
  return true;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const EDIT_MATCHER = [...EDIT_TOOLS].join('|');

// 이 도구 호출이 성공하면 참고 자료로 달 것: [종류, 글]. 읽은 파일(작업 폴더 기준 경로, 폴더 밖이면 이름만), 읽은 웹 페이지, 웹에서 찾아본 말.
export function refOf(name, input = {}, root = '') {
  if (['Read', 'NotebookRead'].includes(name)) {
    const path = String(input.file_path || input.notebook_path || '');
    const base = String(root || '').replace(/\/+$/, '');
    return path && !isPlanFile(path, root) ? ['file', base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : attachedName(path) || path.split('/').pop()] : null;
  }
  if (name === 'WebFetch' && /^https?:\/\//i.test(String(input.url || ''))) return ['url', input.url];
  if (name === 'WebSearch' && input.query) return ['search', input.query];
  return null;
}

// 도구 결과 내용(글이거나 [{ type: 'text', text }] 목록)을 글로 바꿉니다.
function resultText(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : '';
}

const shownTodos = (tasks) => tasks.filter((x) => x.status !== 'deleted' && !x.past);
/**
 * 열어 둔 세션의 할 일 목록으로 새 차례를 시작해요: 앞 차례에 이미 끝난 것은 이번 카드에 다시 보이지 않게(번호는 그대로 이어짐).
 * goOn: Claude 가 스스로 이어 답하는 차례(attach). 같은 일이 이어지는 것이라 앞에서 끝낸 것도 그대로 둬요(2/5 → 3/5).
 */
export function startTodos(todos, { goOn = false } = {}) {
  if (goOn) return todos;
  for (const x of todos) if (x.status === 'completed') x.past = true;
  return todos;
}
/**
 * 할 일 도구의 결과로 목록을 맞춰요. 만든 결과(TaskCreate)는 번호를, 전체 목록(TaskList)은 우리가 모르던 것(앱을 다시 켜기 전에 만든 할 일)과 상태를 줘요.
 * 만들지 못했으면(오류) 뺍니다. result: 구조화된 결과(없으면 글 "Task #3 created…"에서 번호만 읽음)
 */
function takeTodos(feed, tasks, name, callId, result, body, failed) {
  if (name === 'TaskCreate') {
    const i = tasks.findIndex((x) => x.call === callId);
    if (i < 0) return;
    if (failed) { tasks.splice(i, 1); feed.plan(shownTodos(tasks)); return; }
    const id = result?.task?.id ?? /#(\d+)/.exec(String(body || ''))?.[1];
    if (id !== undefined && id !== null) tasks[i].id = String(id);
    return;
  }
  if (name !== 'TaskList' || !Array.isArray(result?.tasks)) return;
  let news = false;
  for (const x of result.tasks) {
    if (!x || x.id === undefined || !x.subject) continue;
    const cur = tasks.find((y) => y.id === String(x.id));
    const next = { text: String(x.subject), status: String(x.status || 'pending'), ...(x.owner ? { owner: String(x.owner) } : {}) };
    if (cur) { news ||= Object.keys(next).some((k) => cur[k] !== next[k]); Object.assign(cur, next); }
    else { tasks.push({ id: String(x.id), ...next, ...(next.status === 'completed' ? { past: true } : {}) }); news ||= next.status !== 'completed'; }
  }
  if (news) feed.plan(shownTodos(tasks));
}

// 도구 호출 하나를 진행 조각으로 남깁니다: 할 일 목록은 목록으로, 파일 수정은 바뀐 줄과 함께, 그 밖은 도구 칸 하나로.
// opts.live: 지금 도는 차례(지난 기록이 아님). 새 파일 쓰기에만 줄 번호를 붙입니다(고친 파일의 줄 번호는 결과의 structuredPatch 로: finishTool).
export function showTool(feed, id, name, input, sub, tasks, parent = '', { live = false, cwd = '' } = {}) {
  if (name === 'ExitPlanMode') return undefined; // 계획은 승인 카드가 보여 줌
  // 되묻는 선택지: 도구 줄(입력 JSON) 대신 질문 카드로. 실시간 답하기는 승인 줄의 선택 카드가, 이 칸은 질문과 고른 답을 남깁니다.
  if (name === 'AskUserQuestion' && Array.isArray(input?.questions) && feed.question) {
    const made = feed.question(id, { questions: input.questions.map((q) => ({ ...q, id: q?.question })), parent });
    if (made) return made;
  }
  if (sub && (name === 'TodoWrite' || name === 'TaskCreate' || name === 'TaskUpdate')) return undefined; // 보조 AI 의 할 일은 내 할 일 목록에 섞지 않음
  if (name === 'TodoWrite' && Array.isArray(input.todos)) return feed.plan(input.todos.map((t) => ({ text: t.content, status: t.status, doing: t.activeForm })));
  // 새 할 일 도구의 번호는 세션 전체에서 이어져요. 만든 결과가 번호를 알려 주고(takeTodos), 번호를 모르는 기록(지난 대화)만 만든 차례로 맞춰요.
  if (name === 'TaskCreate' && input.subject) { tasks.push({ call: id, text: input.subject, status: 'pending', doing: input.activeForm }); return feed.plan(shownTodos(tasks)); }
  if (name === 'TaskUpdate') {
    const t = tasks.find((x) => x.id === String(input.taskId)) || (tasks.some((x) => x.id) ? null : tasks[Number(input.taskId) - 1]);
    if (t) {
      if (input.status) t.status = input.status;
      if (input.subject) t.text = input.subject;
      if (input.activeForm) t.doing = input.activeForm;
      if (typeof input.owner === 'string') t.owner = input.owner;
      delete t.past; // 앞 차례에 끝난 것을 다시 건드리면 다시 보여요
      feed.plan(shownTodos(tasks));
    }
    return undefined;
  }
  if (['TaskList', 'TaskGet'].includes(name)) return undefined;
  const file = String(input.file_path || input.notebook_path || '').split('/').pop();
  const path = String(input.file_path || input.notebook_path || '');
  // Claude Code 가 자기 폴더에 적는 계획 파일은 고친 파일로 세지 않고 도구 한 줄로만 남겨요(planFiles.mjs).
  if (!isPlanFile(path, cwd)) {
    // 승인 전(도구를 부를 때)에는 고치기 전 파일을 읽지 않아요: 거절한 고침에도 원래 파일 내용이 진행·기록에 남지 않게.
    // 실제 줄 번호가 달린 diff 는 승인되어 고친 뒤 Claude 가 돌려준 structuredPatch 로 바꿉니다(finishTool).
    if (name === 'Edit') return feed.diff(id, file, editDiff(input.old_string, input.new_string), { sub, path, parent });
    // 여러 곳 고치기: 고친 곳마다 따로 견줘 묶음으로 잇습니다(예전에는 지운 글·넣은 글을 통째로 이어 붙여 어디가 바뀌었는지 보이지 않았음).
    if (name === 'MultiEdit' && Array.isArray(input.edits)) return feed.diff(id, file, input.edits.map((e) => diffBlock(e?.old_string, e?.new_string)).filter(Boolean).map((d, i) => (i && !d.startsWith('@@') ? `@@\n${d}` : d)).join('\n'), { sub, path, parent });
    // 쓰기 전(도구를 부를 때)에 없던 파일이면 새로 만든 파일입니다(답 아래에 파일 카드로 보임).
    // 있던 파일을 통째로 다시 쓰면, 도구를 부를 때는 새 내용만 보이고 승인되어 쓴 뒤 structuredPatch 로 바뀐 줄만 보입니다(finishTool).
    const created = !!path && !existsSync(path);
    if (name === 'Write') return feed.diff(id, file, lineDiff('', input.content, { numbers: live && created }), { sub, path, parent, created });
    if (name === 'NotebookEdit') return feed.diff(id, file, diffBlock(input.old_source, input.new_source), { sub, path, parent });
  }
  const [label, target, kind] = toolStep(name, input);
  const group = kind === 'edit' && isPlanFile(path, cwd) ? 'other' : kind; // 끝난 일의 셈에서도 고친 파일이 아니에요
  const read = ['Read', 'NotebookRead'].includes(name) ? String(input.file_path || input.notebook_path || '') : '';
  return feed.tool(id, { tool: name, label, target, group, input: toolInput(name, input), sub, parent, bg: name === 'Bash' && input.run_in_background === true,
    ...(read ? { path: read, line: Number(input.offset) || 0 } : {}), ...(name === 'WebFetch' ? { url: input.url } : {}) });
}

/** 고친 조각의 diff(순수 함수): 고치기 전 파일(before)에서 그 조각이 한 곳에만 있으면 실제 줄 번호를 붙입니다. */
export function editDiff(oldString, newString, before = null) {
  const o = String(oldString ?? '');
  const at = before && o ? before.indexOf(o) : -1;
  if (at < 0 || before.indexOf(o, at + 1) >= 0) return diffBlock(oldString, newString);
  const line = before.slice(0, at).split('\n').length;
  return lineDiff(o, newString, { numbers: true, startOld: line, startNew: line });
}

/**
 * 도구 결과 하나로 그 칸을 끝냅니다(실시간·지난 기록이 함께 씀). result: 그 메시지의 toolUseResult(구조로 온 결과)
 * - 결과 안의 이미지(읽은 이미지 파일·MCP 화면 캡처)는 aiStore 에 보관해 참조로 답니다.
 * - 파일 고침은 Claude 가 실제 파일에 적용한 structuredPatch(줄 번호·앞뒤 줄)로 diff 를 바꿉니다.
 * - 명령은 실패 글의 "Exit code N" 을 종료 코드로, 중단(interrupted)은 멈춤으로 둡니다.
 */
export function finishTool(feed, block, result, { status, answers, ms = 0 } = {}) {
  const id = block?.tool_use_id;
  const part = feed.parts().find((p) => p.id === id);
  const body = resultText(block?.content);
  const images = (Array.isArray(block?.content) ? block.content : []).filter((x) => x?.type === 'image' && x.source?.type === 'base64' && typeof x.source.data === 'string').slice(0, 8).map((x) => keepImage(x.source.data, { persist: feed.persist !== false })).filter(Boolean);
  const r = result && typeof result === 'object' && !Array.isArray(result) ? result : null;
  if (part?.kind === 'diff' && r && (!part.path || !r.filePath || r.filePath === part.path)) {
    const patch = patchText(r.structuredPatch) || (r.type === 'create' && typeof r.content === 'string' ? lineDiff('', r.content, { numbers: true }) : '');
    if (patch) feed.diff(id, part.file, patch);
  }
  let exit;
  let st = status;
  if (part?.kind === 'tool' && part.group === 'command') {
    const m = /^Exit code (-?\d+)/.exec(body);
    if (m) exit = Number(m[1]);
    if (r?.interrupted === true && st === 'done') st = 'stopped';
  }
  // 실패 글을 감싼 <tool_use_error> 표지는 떼고 보입니다(Claude Code 앱처럼 까닭 글만).
  const output = body.replace(/^\s*<tool_use_error>([\s\S]*?)<\/tool_use_error>\s*$/, '$1');
  // 브라우저 확장에 닿지 못한 호출: 영어 안내 글만 남기지 않고 그 줄에 까닭을 한 줄로(오류 표시 없이 와도 실패예요. 페이지 글을 돌려주는 도구는 오류 표시가 있을 때만)
  const why = part?.kind === 'tool' && browserTool(part.tool) && ['done', 'error'].includes(st) ? browserFail(output, browserTool(part.tool), st === 'error') : '';
  feed.toolDone(id, { status: why ? 'error' : st, output, answers, images, exit, ms });
  if (why) feed.note(id, whyText(why));
}

// 도구 칸을 펼쳤을 때 보일 입력: 명령은 명령 그대로, 그 밖은 읽기 쉬운 JSON
function toolInput(name, input) {
  if (name === 'Bash') return String(input.command || '');
  if (['Agent', 'Task'].includes(name) && input.prompt) return String(input.prompt); // 보조 에이전트의 상세가 "맡긴 글"로 보여요
  if (['Read', 'NotebookRead'].includes(name)) return String(input.file_path || input.notebook_path || '') + (input.offset ? ` ${t('agents.look.fromLine', { n: input.offset })}` : '');
  try { return JSON.stringify(input, null, 2); } catch { return ''; }
}

export { toolStep };

// 도구 이름 → [사전 키, 값]. 진행 줄 info 와 toolLabel 이 같이 씁니다.
export function toolKey(name) {
  if (['Read', 'NotebookRead'].includes(name)) return ['agents.progress.readFiles', {}];
  if (['Grep', 'Glob', 'LS'].includes(name)) return ['agents.progress.searchCode', {}];
  if (['ToolSearch', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'].includes(name)) return ['agents.progress.thinking', {}]; // 금방 끝나는 안쪽 도구: 이름을 그대로 보이지 않아요
  if (name === 'Bash') return ['agents.progress.runCommand', {}];
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return ['agents.progress.editFiles', {}];
  if (browserTool(name)) return ['agents.progress.browser', {}];
  if (name.startsWith('mcp__')) return ['agents.progress.mcpTool', { server: serverName(name.split('__')[1]) }];
  if (['WebSearch', 'WebFetch'].includes(name)) return ['agents.progress.webSearch', {}];
  return ['agents.progress.usingTool', { name }];
}
export function toolLabel(name) {
  const [key, params] = toolKey(name);
  return t(key, params);
}
