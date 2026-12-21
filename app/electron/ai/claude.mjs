// Claude 실행부: Claude Agent SDK 로 담당자 PC에 설치된 Claude Code 를 실행합니다.
// - 로그인: 담당자가 이 Mac에서 해 둔 claude.ai 로그인을 그대로 씁니다. 앱은 자격 증명을 다루지 않습니다.
// - 내 비공개 대화: 담당자의 Claude Code 설정(사용자·프로젝트)을 그대로 불러와 MCP 서버와 플러그인을 똑같이 씁니다.
// - 남이 보낸 질문 조사·놓친 내용 요약: 내 설정을 싣지 않고(허용 규칙·MCP·플러그인·훅·CLAUDE.md·메모리 없음),
//   작업 폴더와 질문의 첨부 폴더를 읽기만 하는 도구로 돕니다. 비밀값이 들기 쉬운 파일은 읽지 못합니다.
import { BRAND_NAME } from '../../core/brand.mjs';
import { query, getSessionInfo, renameSession, listSessions, getSessionMessages, forkSession } from '@anthropic-ai/claude-agent-sdk';
import { claudeSessionFile, removeSessionFile, removeSessionLeftovers, sideIndex, projectDirName } from '../sessionFiles.mjs';
import { readFileSync, existsSync, realpathSync, lstatSync, readlinkSync, mkdtempSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep, dirname, basename } from 'node:path';
import { locate, childEnv } from './locate.mjs';
import { isSensitivePath, isSensitivePattern, claudeReadDeny, sensitiveInOutput } from './sensitive.mjs';
import { guardedPath, guardedPattern, hasGlob } from './workGuard.mjs';
import { sayProgress, sayText } from './progressInfo.mjs';
import { track } from '../procs.mjs';
import { claudeRunOptions, claudeMode, workMode, briefMode } from '../aiOptions.mjs';
import { claudeSlashItems } from '../aiCommands.mjs';
import { claudeMcpRows, contextBreakdown } from '../sessionControl.mjs';
import { liveFeed, diffBlock, lineDiff, patchText } from './feed.mjs';
import { keepImage } from './aiStore.mjs';
import { claudeStatus } from './statusLine.mjs';
import { claudeRuleChoice, claudeRuleUpdates } from './permissionRules.mjs';
import * as appLog from '../appLog.mjs';
import { maskSecrets } from '../secrets.mjs';
import { turnTracker } from './claudeLive.mjs';
import { prepareIsolation } from './isolation.mjs';
import { t } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';
import { toolStep } from './toolSteps.mjs';
import { ASK_TOOL_NAMES, ASK_TOOL_LIMITS } from '../askTools.mjs';
import { isolatedAiOptions, testIsolation } from '../simHooks.mjs';
import { fullModelName } from './modelCatalog.mjs';

// Claude Code 자식 프로세스를 띄웁니다(SDK 가 부름). 따로 묶어 띄우고 적어 둡니다(앱이 꺼질 때 함께 끝내고, 강제로 꺼졌으면 다음에 켤 때 정리).
// stderr 는 버리지 않고 끝의 몇 KB 를 tail 에 남깁니다(실패했을 때 까닭을 기록과 오류 상세에 보임).
// 멈춘 뒤(signal) KILL_AFTER_ABORT_MS 가 지나도 끝나지 않으면 프로세스 묶음을 강제로 끝냅니다(멈춘 작업이 자식 프로세스를 남기지 않게).
const STDERR_KEEP = 4096;
const KILL_AFTER_ABORT_MS = 10e3;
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
// 계획 승인 카드의 답: plan-default(승인하고 매번 묻기) · plan-acceptEdits(승인하고 편집 자동 수락) · 그 밖은 계속 계획
export const PLAN_NEXT = { 'plan-default': 'default', 'plan-acceptEdits': 'acceptEdits' };
/** 계획 승인 카드의 답을 도구 허용·거절로(순수 함수). → { mode: 다음 승인 방식(승인일 때), result: canUseTool 의 답 } */
// 계획 승인 카드에는 기한이 없어(main.mjs askApproval) 답하지 않은 채 끝나는 일은 멈춤(중지·로그아웃·앱 종료)뿐이에요.
export function planReply(answer, input = {}) {
  const mode = Object.hasOwn(PLAN_NEXT, answer) ? PLAN_NEXT[answer] : '';
  return mode ? { mode, result: { behavior: 'allow', updatedInput: input } } : { mode: '', result: { behavior: 'deny', message: PLAN_KEEP_MESSAGE } };
}
export const PLAN_KEEP_MESSAGE = '담당자가 계획을 더 다듬기를 원합니다. 계획 모드를 그대로 두고 파일을 고치지 마세요. 담당자의 다음 말을 기다리세요.'; // hangul-ok: AI-facing text the model reads
// 예전 판(승인 카드가 10분 뒤 끝나던 때)이 AI 에게 돌려준 글. 지난 기록의 도구 결과에서 이 글을 보면 "거절함"으로 읽어요(claudeResultStatus).
const OLD_TIMEOUT_MESSAGES = ['담당자가 10분 안에 계획에 답하지 않았습니다.', '담당자가 10분 안에 답하지 않았습니다.']; // hangul-ok: AI-facing text the model reads

// 내 AI 가 도구 사용을 거절당했을 때 돌려주는 글(결과에서 이 글을 보면 "거절함"으로 표시합니다).
const DENY_MESSAGE = '담당자가 허용하지 않았습니다. 다른 방법으로 이어 가거나, 필요한 것을 담당자에게 알려 주세요.'; // hangul-ok: AI-facing text the model reads
/**
 * Claude 도구 결과의 상태(순수 함수): 실제 실패만 'error' 로 셉니다(접힌 줄의 "N개 실패").
 * - 거절함(denied): ohabout 승인 카드에서 거절·시간 초과, Claude Code 의 승인 거절(CLI·앱에서 "No"), 권한 규칙·자동 모드 분류기·훅이 막은 호출.
 *   하지 않은 일이라 실패로 세지 않아요(Claude Code 도 빨간 오류가 아니라 거절로 보여요).
 * - 멈춤(stopped): 사람이 중지해 끊긴 호출.
 */
const CLAUDE_DENIED = [
  /^The user doesn't want to proceed with this tool use/,
  /^Permission (for this (action|command)|to use \S+) (was|has been) denied/,
  /^Claude requested permissions? to /,
  /^(PreToolUse|PermissionRequest)(:\S+)? hook (error|blocked|denied)/,
  /^Hook (PreToolUse|PermissionRequest)\S* (denied|blocked)/,
];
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
const CLAUDE_STOPPED = [/^\[Request interrupted by user/, /^The user doesn't want to take this action right now/];
export function claudeResultStatus(isError, body) {
  if (!isError) return 'done';
  const t = String(body ?? '').replace(/^<tool_use_error>/, '').trim();
  if ([DENY_MESSAGE, TIMEOUT_MESSAGE, PLAN_KEEP_MESSAGE, ...OLD_TIMEOUT_MESSAGES].some((m) => t.includes(m)) || CLAUDE_DENIED.some((r) => r.test(t))) return 'denied';
  if (CLAUDE_STOPPED.some((r) => r.test(t))) return 'stopped';
  return 'error';
}
// 보호 훅이 Claude Code 의 훅 시간 상한(약 24일, GUARD_HOOK) 안에 답을 받지 못해 끝냈을 때 돌려주는 글(담당자가 거절한 것이 아님).
// 결과에서 이 글을 보면 역시 "거절함"으로 표시합니다. 승인 카드 자체에는 기한이 없어 canUseTool 로 묻는 것은 이 글로 끝나지 않아요.
export const TIMEOUT_MESSAGE = '담당자가 오랫동안 답하지 않았습니다. 필요하면 다시 요청하세요.'; // hangul-ok: AI-facing text the model reads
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
export function claudeTools(cwd) {
  const out = { plugins: [], mcpServers: [] };
  try {
    const s = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'));
    out.plugins = Object.entries(s.enabledPlugins || {}).filter(([, v]) => v).map(([k]) => k.split('@')[0]);
  } catch {}
  try {
    const c = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8'));
    out.mcpServers.push(...Object.keys(c.mcpServers || {}).map((n) => ({ name: n, scope: t('agents.scope.user') })));
    if (cwd && c.projects?.[cwd]?.mcpServers) out.mcpServers.push(...Object.keys(c.projects[cwd].mcpServers).map((n) => ({ name: n, scope: t('agents.scope.project') })));
  } catch {}
  try {
    if (cwd) {
      const m = JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8'));
      out.mcpServers.push(...Object.keys(m.mcpServers || {}).map((n) => ({ name: n, scope: t('agents.scope.repo') })));
    }
  } catch {}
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
      if (pat.startsWith('/') || pat.startsWith('~') || pat.includes('..') || /\{[^}]*\//.test(pat)) return false;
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
 * @returns {{ decision: 'allow'|'deny'|'ask', reason?: string, outside?: boolean, sensitive?: boolean }}
 */
export function judgeTool(mode, { cwd, toolName, input, readDirs = [], mine = false }) {
  if (mode === 'ask') return ASK_ALLOWED.includes(toolName) ? { decision: 'allow' } : { decision: 'deny', reason: `이 묻기에서는 ${BRAND_NAME} 도구만 써요.` }; // hangul-ok: AI-facing text the model reads
  if (mode === 'summary') return { decision: 'deny', reason: '요약에서는 도구를 쓰지 않습니다. 받은 글만 보고 답하세요.' }; // hangul-ok: AI-facing text the model reads
  // 도구 정의를 불러오기만 함(MCP 도구를 쓰기 전에 Claude Code 가 부름). 아무것도 읽거나 바꾸지 않습니다.
  if (mode === 'question-own' && toolName === 'ToolSearch') return { decision: 'allow' };
  const reading = (mode === 'chat' ? READ_ONLY_TOOLS : new Set(INVESTIGATE_TOOLS)).has(toolName);
  if (mode === 'chat') {
    if (reading && insideFolder(cwd, toolName, input, readDirs)) return { decision: 'allow' };
    return { decision: 'ask', outside: reading };
  }
  if (reading) {
    if (touchesSensitive(cwd, toolName, input, readDirs)) return { decision: 'deny', sensitive: true, reason: '비밀값이 들어 있을 수 있는 파일(.env, 키·인증서, 자격 증명 등)은 질문 조사에서 읽을 수 없습니다. 이 파일 없이 답하고, 필요하면 담당자가 직접 확인해야 한다고 메모에 적으세요.' }; // hangul-ok: AI-facing text the model reads
    if (insideFolder(cwd, toolName, input, readDirs)) return { decision: 'allow' };
    return { decision: 'deny', outside: true, reason: '질문 조사에서는 작업 폴더와 질문의 첨부 폴더 밖을 읽을 수 없습니다. 폴더 안에서 찾은 것으로 답하세요.' }; // hangul-ok: AI-facing text the model reads
  }
  if (mode === 'question-own' && mine && Object.hasOwn(WORK_EDIT_FIELD, toolName)) return { decision: 'deny', reason: '기준 문서 조사에서는 파일을 고치지 않습니다. 읽어서 알 수 있는 것으로 정리하세요.' }; // hangul-ok: AI-facing text the model reads
  if (mode === 'question-own') return { decision: 'ask' };
  return { decision: 'deny', reason: '질문 조사에서는 파일 읽기·찾기만 할 수 있습니다. 명령 실행, 파일 수정, 웹·외부 도구는 쓸 수 없습니다. 읽어서 알 수 있는 것으로 답하세요.' }; // hangul-ok: AI-facing text the model reads
}

// 흐름 작업에서 묻지 않고 고칠 수 있는 파일 수정 도구와, 그 도구가 대상 경로를 받는 칸
const WORK_EDIT_FIELD = { Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };


/**
 * 내 Claude 설정(~/.claude/settings.json)의 권한 모드(permissions.defaultMode)를 읽습니다. 읽기만 하고, 없거나 읽지 못하면 ''.
 * 내 비공개 대화·흐름 작업에서 "승인 여부는 내 설정을 따른다"에 쓰입니다.
 */
export function claudeUserMode(file = join(homedir(), '.claude', 'settings.json')) {
  try {
    const mode = JSON.parse(readFileSync(file, 'utf8'))?.permissions?.defaultMode;
    return typeof mode === 'string' ? mode : '';
  } catch {
    return '';
  }
}

const CLAUDE_EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
/**
 * 내 Claude 설정(~/.claude/settings.json)에서 그 모델의 추론 강도: modelSettings[모델].effortLevel, 없으면 effortLevel(/effort 가 저장하는 자리).
 * 읽기만 하고, 없거나 읽지 못하면 ''. 추론 강도를 고르지 않으면 앱은 보내지 않고 Claude Code 가 이 값(없으면 모델 기본값)을 써요. 화면 표시용이에요.
 */
export function claudeUserEffort(model = '', file = join(homedir(), '.claude', 'settings.json')) {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) || {};
    const own = model && c.modelSettings && typeof c.modelSettings === 'object' ? c.modelSettings[model]?.effortLevel : undefined;
    const level = own || c.effortLevel;
    return CLAUDE_EFFORT_LEVELS.has(level) ? level : '';
  } catch {
    return '';
  }
}

/**
 * 내 Claude 설정에 생각 요약(showThinkingSummaries)을 직접 정했는지. 정하지 않았을 때만 앱이 요약을 켭니다(내 AI 창의 "생각함" 칸에 보일 글).
 * 요약을 켜지 않으면 Claude 는 생각 글 없이 서명만 보내 생각 칸이 비어 있습니다. 직접 정한 값(켬·끔)은 그대로 따릅니다.
 */
export function claudeSummariesUnset(file = join(homedir(), '.claude', 'settings.json')) {
  try {
    return typeof JSON.parse(readFileSync(file, 'utf8'))?.showThinkingSummaries !== 'boolean';
  } catch {
    return true;
  }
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
// git config 의 읽기 옵션과 값을 받는 옵션(값은 위치 인자로 세지 않음), 바꾸는 옵션·하위 명령
const CONFIG_READ = /^(--get(-all|-regexp|-urlmatch|-color|-colorbool)?|--list|-l|--show-origin|--show-scope|--name-only)$/;
const CONFIG_TAKES_VALUE = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment']);
const CONFIG_WRITE = /^(--add|--unset(-all)?|--replace-all|--edit|-e|--rename-section|--remove-section|--fixed-value)$/;

/** git config 인자가 설정을 바꾸는지: 바꾸는 옵션·하위 명령이 있거나, 읽기 옵션 없이 키와 값을 함께 주면 바꾸기. 키 하나만이면 읽기. */
function configWrites(args) {
  if (args[0] && /^(set|unset|rename-section|remove-section|edit)$/.test(args[0])) return true;
  if (args[0] && /^(get|list)$/.test(args[0])) return false;
  if (args.some((a) => CONFIG_WRITE.test(a))) return true;
  if (args.some((a) => CONFIG_READ.test(a.replace(/=.*$/, '')))) return false;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (CONFIG_TAKES_VALUE.has(a)) { i += 1; continue; }
    if (a.startsWith('-')) continue;
    positional.push(a);
  }
  return positional.length >= 2;
}

/**
 * git 명령 글이 다음 git 실행의 동작을 바꾸는지(순수 함수): 설정·원격·작업 트리·하위 모듈을 바꾸는 꼴과 그 자리의 설정(-c·--config-env),
 * update-index·hook, clone·init 의 -c·--config·--template 은 묻습니다. 읽기 꼴(git remote -v, git config --get …, git config user.name,
 * git worktree list, git submodule status)은 묻지 않습니다. 실행 파일 경로(/usr/bin/git)와 $(which git) 꼴도 봅니다.
 */
export function gitChanges(text) {
  for (const m of String(text).matchAll(GIT_CALL)) {
    const sub = m[1];
    const args = m[2].trim().split(/\s+/).filter(Boolean);
    if (sub === '-c' || sub.startsWith('--config-env')) return true;
    if (sub === 'update-index' || sub === 'hook') return true;
    if (sub === 'config' && configWrites(args)) return true;
    if (sub === 'remote' && args.length && !REMOTE_READ.has(args[0])) return true;
    if (sub === 'worktree' && args[0] !== 'list') return true;
    if (sub === 'submodule' && args.length && !SUBMODULE_READ.has(args[0])) return true;
    if ((sub === 'clone' || sub === 'init') && args.some((a) => /^(-c|--config|--template)(=|$)/.test(a) || /^-c\S/.test(a))) return true;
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
  return text.replace(/\$\(\([\s\S]*?\)\)/g, ' VAR ').replace(/\$\{[^}]*\}/g, 'VAR').replace(/\$[?*@#$!\-0-9]/g, 'VAR');
}

// 한 단순 명령(파이프·;·&&·||·& 로 나뉜 덩어리)을 봅니다. 리다이렉트는 대상 경로만 판정하고(2>&1·/dev/null·/tmp 는 보호 대상 아님),
// 남은 낱말은 경로로 봅니다. 넓은 글롭은 이 덩어리가 파일을 고치는 명령일 때만 셉니다.
function guardedSimple(cwd, part) {
  const targets = [];
  const rest = part
    .replace(/<<-?\s*(['"]?)[A-Za-z_][\w.-]*\1/g, ' ') // heredoc 여는 표지(본문은 따로 봄) // hangul-ok: comment (the quote in the regex confuses the comment stripper)
    .replace(/\d*(?:>>?\|?|<(?![<(]))\s*([^\s;&|<>()`]+)/g, (_, t) => { targets.push(t); return ' '; });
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
    const clean = dropShellVars(text).replace(/\d*>&(?:\d+|-)/g, ' ').replace(/&>>?/g, ' > ');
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
 * 다음 실행의 권한·동작을 바꾸는 곳(workGuard.mjs: .git·.claude·.codex·.mcp.json·CLAUDE.md·AGENTS.md·.husky·.vscode·.github/workflows·.cursor·.omx)을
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
export function chatPreToolUse({ cwd, onEdit, onEditDone, approve, waitMs = GUARD_WAIT_MS, guard = true, force = null, guardWhy = '' }) {
  const decide = (ok, how = '') => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: ok ? 'allow' : 'deny', permissionDecisionReason: ok ? '담당자가 승인했어요.' : denyMessage(how) } }); // hangul-ok: AI-facing text the model reads
  // 훅이 던지거나 시간을 넘기면 Claude Code 는 그 도구를 그냥 진행합니다(onFailure: block 은 지금 판이 받지 않음). 그래서 훅은 실패하지 않게 만듭니다:
  // 판정 전이나 묻는 중에 예외가 나면 보호 대상(또는 아직 모름)은 거절, 아니면 통과. 기다림은 훅 시간 제한보다 먼저 끝내고 답이 없으면 거절.
  return async (input, _toolUseId, opts = {}) => {
    let guarded = true; // 판정하기 전의 예외는 보호 대상으로 봄
    try {
      const name = input?.tool_name;
      const args = input?.tool_input || {};
      const target = args.file_path || args.notebook_path;
      // agent: 하위 에이전트 안에서 부른 도구면 그 에이전트 번호(BaseHookInput.agent_id, sdk.d.ts 0.3.336) — 차례 사이 편집 줄이 "누가 고쳤는지" 말하는 근거
      const by = typeof input?.agent_id === 'string' && input.agent_id ? { agent: input.agent_id.slice(0, 80) } : {};
      if (onEdit && EDIT_TOOLS.has(name) && typeof target === 'string') { try { onEdit(resolve(cwd, target), onEditDone || by.agent ? { ...(onEditDone ? { completionExpected: true } : {}), ...by } : undefined); } catch {} }
      const forced = force ? force(name, args) : null;
      guarded = !!forced || (guard && guardedWrite(cwd, name, args));
      if (!guarded) return { continue: true };
      // 바로 던져도 거절로 끝나게 묻는 일을 감싸고, 기다림 타이머는 답이 나면(성공·실패 모두) 지웁니다.
      const settled = {}; // 승인 카드가 끝난 방식(기다림이 끝났으면 AI 에게 그렇게 알림)
      const asked = (async () => (forced
        ? approve(name, args, opts.signal, input?.mcp_server?.name, false, 'forced', null, settled, { reason: `${forced.what} · ${forced.reason}`, why: `${forced.what} · ${forced.reason}`, agentReason: '', noRemember: true, forced: true })
        : approve(name, args, opts.signal, input?.mcp_server?.name, false, 'guard', null, settled, guardWhy ? { reason: guardWhy, why: guardWhy, agentReason: '' } : null)))();
      let timer = null;
      const timedOut = new Promise((done) => { timer = setTimeout(() => { settled.how = 'timeout'; done(false); }, waitMs); });
      const ok = await Promise.race([asked, timedOut]).finally(() => clearTimeout(timer));
      return decide(ok === true, settled.how);
    } catch {
      return guarded ? decide(false) : { continue: true };
    }
  };
}

// 성공한 편집 도구 뒤에만 호출되는 경계입니다. PreToolUse에서 이미 보관을 시작했지만,
// 이 콜백은 실제 편집이 끝났다는 사실을 keeper에 알려 같은 경로의 다음 변경과 구분할 수 있게 합니다.
// PostToolUseFailure에는 이 훅이 호출되지 않으므로 실패·거절된 편집은 완료로 표시하지 않습니다.
export function chatPostToolUse({ cwd, onEditDone }) {
  return async (input = {}) => {
    if (input.hook_event_name && input.hook_event_name !== 'PostToolUse') return {};
    const name = input.tool_name;
    const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
    if (onEditDone && EDIT_TOOLS.has(name) && typeof target === 'string') {
      try { onEditDone(resolve(cwd, target)); } catch {}
    }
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
export function claudeOptions({ noRecord = false, botRun = false, userLogin = null, readOnlyDirs = [], ownerMcpFile = '', mcp = null, testIsolate = testIsolation(), ...args }) {
  // Sim isolation: never follow the person's own permission mode (defaultMode in ~/.claude/settings.json); the app's own default applies.
  const options = claudeOptionsBase(testIsolate ? { ...args, userMode: '' } : args);
  if (args.mode === 'ask') {
    options.mcpServers = { ohabout: mcp?.ohabout };
    options.allowedTools = [...ASK_ALLOWED];
    options.maxTurns = ASK_TOOL_LIMITS.calls + 2;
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
  return isolatedAiOptions('claude', options, testIsolate);
}

function claudeOptionsBase({ mode = 'chat', cwd, system, readDirs = [], model, sessionId, bin, env, aiOptions = {}, userMode = '', work = false, workspaceOpening = false, mine = false, askSummaries = false }) {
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
    options.tools = [];
    options.disallowedTools = [...INVESTIGATE_TOOLS, ...BLOCKED_TOOLS];
    options.maxTurns = 1; // 묻기는 claudeOptions 에서 도구 호출 수에 맞춰 늘려요.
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
export function claudeCommands(cwd, { force = false } = {}) {
  const hit = commandCache.get(cwd);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (age < (force ? COMMANDS_MIN_AGE : COMMANDS_TTL)) return Promise.resolve(hit.items);
  const busy = commandLoads.get(cwd);
  if (busy) return busy;
  const load = loadClaudeCommands(cwd, hit).finally(() => { if (commandLoads.get(cwd) === load) commandLoads.delete(cwd); });
  commandLoads.set(cwd, load);
  return load;
}
async function loadClaudeCommands(cwd, hit) {
  const bin = await locate('claude');
  if (!bin || !cwd) return [];
  const ac = new AbortController();
  async function* idle() { await new Promise((r) => ac.signal.addEventListener('abort', r)); }
  const options = { ...claudeOptions({ mode: 'chat', cwd, system: '', bin, env: childEnv() }), abortController: ac, persistSession: false };
  options.spawnClaudeCodeProcess = (o) => spawnClaude(o);
  const q = query({ prompt: idle(), options });
  (async () => { try { for await (const _ of q) { /* 응답을 기다리지 않습니다 */ } } catch {} })();
  try {
    const commands = await within(q.supportedCommands(), 20000);
    const servers = await within(q.mcpServerStatus(), 5000).catch(() => []);
    const items = claudeSlashItems(commands, servers);
    commandCache.set(cwd, { at: Date.now(), items });
    return items;
  } catch {
    return hit?.items || [];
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
  const summary = String(info.summary || '').trim();
  return summary && summary !== String(info.firstPrompt || '').trim() ? summary : '';
}

/** 이 Mac 의 Claude 세션 제목을 읽습니다(읽기만). 못 읽으면 ''. dir 은 그 세션의 작업 폴더. */
export async function claudeSessionTitle(sessionId, dir) {
  try {
    return claudeTitleOf(await getSessionInfo(sessionId, dir ? { dir } : {}));
  } catch {
    return '';
  }
}

/**
 * 세션의 갈래를 만듭니다(Claude Code 의 fork 와 같음, 토큰을 쓰지 않는 파일 복사). upTo: 그 메시지(포함)까지만 담음, title: 갈래의 이름.
 * 원래 세션은 그대로 남습니다. → 새 세션 번호
 */
export async function forkClaudeSession(sessionId, { dir = '', upTo = '', title = '' } = {}) {
  const r = await forkSession(sessionId, { ...(dir ? { dir } : {}), ...(upTo ? { upToMessageId: upTo } : {}), ...(title ? { title } : {}) });
  if (!r?.sessionId) throw ownError(t('agents.claude.forkFailed'));
  return r.sessionId;
}

/** Claude 세션 이름을 바꿉니다(Claude Code 의 /rename 과 같은 곳에 저장). */
export async function renameClaudeSession(sessionId, title, dir) {
  await renameSession(sessionId, title, dir ? { dir } : {});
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
/** 세션에 적힌 메시지(내 말·답·도구 호출과 결과, 오래된 것부터). */
export function claudeSessionMessages(sessionId, dir) {
  return getSessionMessages(sessionId, dir ? { dir } : {});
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
 * 시험: test/claudeStop.test.mjs
 */
export const INTERRUPT_GRACE_MS = 5e3;
export function gentleStop({ query: q, abort, graceMs = INTERRUPT_GRACE_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let over = false;
  const hard = () => { if (over) return; over = true; clearTimer(timer); abort(); };
  if (typeof q?.interrupt !== 'function') { hard(); return { done() {} }; }
  timer = setTimer(hard, graceMs);
  timer?.unref?.();
  Promise.resolve().then(() => q.interrupt({ cancelQueued: true })).catch((e) => { appLog.warn('claude', 'interrupt 로 멈추지 못해 끊어요', e); hard(); }); // hangul-ok: log line, not shown
  return { done() { over = true; clearTimer(timer); } };
}

export const STEER_GRACE_MS = 60e3;
export function steerInput(first, { signal = null, uuid = randomUUID, images = [], firstUuid = '' } = {}) {
  const queue = [];
  const pending = new Set(); // 보냈지만 아직 result 로 처리됐다고 듣지 못한 말의 uuid(보낸 순서)
  let echoes = false; // 이 Claude Code 가 result 에 보낸 말의 uuid 를 돌려주는지(첫 result 로 알게 됨)
  let closed = false;
  let wake = null;
  const make = (text, extra = {}, blocks = [], given = '') => {
    const id = given || uuid();
    pending.add(id);
    // 글 하나로 줄 때 SDK 가 쓰는 모양과 같게 둡니다(명령 처리 등 Claude Code 쪽 동작이 달라지지 않게). 첫 말에는 첨부한 그림 블록을 함께 싣습니다.
    return { type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: String(text) }, ...blocks] }, parent_tool_use_id: null, uuid: id, ...extra };
  };
  let grace = null; // result 뒤에도 처리됐다는 말을 듣지 못한 것이 남았을 때 입력을 닫기까지 기다리는 타이머
  const close = () => { closed = true; clearTimeout(grace); wake?.(); };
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
    push(text, uuid) {
      if (closed) return false;
      queue.push(make(text, { priority: 'next' }, [], uuid));
      wake?.();
      return true;
    },
    onResult(msg = {}) {
      const echoed = Array.isArray(msg.user_message_uuids) ? msg.user_message_uuids : msg.user_message_uuid ? [msg.user_message_uuid] : [];
      const hit = echoed.filter((id) => pending.has(id));
      if (hit.length) echoes = true;
      if (echoes) for (const id of hit) pending.delete(id);
      else if (msg.queued_turn_count === 0) pending.clear();
      else if (msg.queued_turn_count === undefined) pending.delete(pending.values().next().value);
      clearTimeout(grace);
      if (!pending.size && !(msg.queued_turn_count > 0)) return void close();
      // 처리됐다는 말을 듣지 못한 것이 남았는데(예전 Claude Code 가 끼워 넣은 말을 같은 turn 에 접어 처리했거나 버림) 더 할 일이 없다고 하면,
      // 입력이 영영 닫히지 않아 실행이 끝나지 않을 수 있습니다. 잠시 기다려도 다음 result 가 없으면 닫습니다(도는 turn 은 끝까지 갑니다).
      if (!(msg.queued_turn_count > 0)) { grace = setTimeout(close, STEER_GRACE_MS); grace.unref?.(); }
    },
    close,
  };
}

/** 승인을 묻는 함수와 canUseTool(한 번 도는 실행과 열어 둔 세션이 함께 씀). */
function claudeApprovals({ mode, work, mine = false, cwd, readDirs = [], askApproval, askUser, roomAllowed, note, getQuery, onPlanMode }) {
  // 앱의 승인 카드로 묻습니다. "같은 요청 계속 승인"은 내 비공개 대화에서, 작업 폴더 밖 읽기가 아닐 때만 받습니다.
  // source: 누가 묻게 했는지(guard: 우리 보호 목록 훅, claude: Claude Code 가 canUseTool 로 물음). 카드에 까닭을 구분해 보이고,
  // 다음에 원인을 알 수 있게 내용 없이(출처·도구 이름만) 기록에 한 줄 남깁니다.
  // rule: 승인 카드의 "다시 묻지 않기"(Claude Code 가 준 제안, permissionRules.mjs). 고르면 onRule(저장 위치)이 불리고 'rule' 로 답합니다.
  // 보호 목록 확인(guard)은 늘 묻습니다(GUARD_REASON): 계속 승인을 보지도 받지도 않습니다. MCP 도구를 도구 단위로 기억하는 것은 내 비공개 대화(작업 흐름 아님)에서만.
  // settled: 넘기면 승인 카드가 끝난 방식(how: user·abort)을 담아 돌려받습니다(거절 글을 고르는 데 씀).
  const remembers = mode === 'chat';
  const approve = async (toolName, input, toolSignal, server, outside = false, source = 'claude', rule = null, settled = null, extra = null) => {
    const guard = source === 'guard' || source === 'forced'; // 강제 승인도 보호 목록처럼 기억하지 않아요
    const wide = !work && !guard && isMcpTool(toolName);
    const key = allowKey(toolName, input, { wide });
    if (!guard && remembers && roomAllowed.has(key)) return true;
    appLog.info('approval', `승인을 물어요: 출처 ${source}, 도구 ${String(toolName).slice(0, 80)}, 모드 ${mode}`); // hangul-ok: log line, not shown
    const answer = await askApproval({ ai: 'claude', tool: toolName, server, input, outside, signal: toolSignal, onSettled: (how) => { if (settled) settled.how = how; }, ...(guard ? { reason: guardReason(), noRemember: true } : {}), ...(rule ? { rule: rule.choice, onRule: rule.onRule } : {}), ...(wide && mode === 'chat' ? MCP_REMEMBER : {}), ...(extra || {}) });
    if (answer === 'room' && !guard && !outside && remembers) roomAllowed.add(key);
    return answer === 'once' || answer === 'room' || answer === 'rule';
  };
  const canUseTool = async (toolName, input, { signal: toolSignal, mcpServer, suggestions, suppressAlwaysAllowRule } = {}) => {
    // 계획 모드의 계획 승인(ExitPlanMode): Claude Code 처럼 계획을 보여 주고 [승인하고 진행](다음 승인 방식 고르기)·[계속 계획] 을 받습니다. 내 비공개 대화에서만.
    if (toolName === 'ExitPlanMode' && mode === 'chat' && !work) {
      appLog.info('approval', '계획 승인을 물어요'); // hangul-ok: log line, not shown
      const answer = await askApproval({ ai: 'claude', tool: 'ExitPlanMode', kind: 'plan', detail: planText(input) || t('agents.claude.noPlanText'), input, noRemember: true, signal: toolSignal });
      const r = planReply(answer, input);
      if (!r.mode) return r.result;
      onPlanMode?.(r.mode);
      try { await getQuery()?.setPermissionMode(r.mode); } catch (e) { appLog.warn('claude', '계획을 승인한 뒤 승인 방식을 바꾸지 못했어요', e); } // hangul-ok: log line, not shown
      return r.result;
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
      const choice = work ? null : claudeRuleChoice(suggestions, { suppress: suppressAlwaysAllowRule === true });
      let saved = null;
      const rule = choice ? { choice, onRule: (dest) => { saved = claudeRuleUpdates(suggestions, dest); } } : null;
      const settled = {};
      if (await approve(toolName, input, toolSignal, mcpServer?.name, false, 'claude', rule, settled)) return { behavior: 'allow', updatedInput: input, ...(saved?.length ? { updatedPermissions: saved } : {}) };
      return { behavior: 'deny', message: denyMessage(settled.how) };
    }
    const verdict = judgeTool(mode, { cwd, toolName, input, readDirs, mine });
    if (verdict.decision === 'allow') return { behavior: 'allow', updatedInput: input };
    if (verdict.decision === 'deny') {
      note(toolName, verdict);
      return { behavior: 'deny', message: verdict.reason };
    }
    // 작업 폴더 밖 읽기는 매번 묻습니다. 질문 조사에서는 "계속 허용"을 받지 않습니다.
    const settled = {};
    if (await approve(toolName, input, toolSignal, mcpServer?.name, !!verdict.outside, 'claude', null, settled)) return { behavior: 'allow', updatedInput: input };
    return { behavior: 'deny', message: denyMessage(settled.how) };
  };
  return { approve, canUseTool };
}

/**
 * 한 차례(요청 하나)의 메시지를 진행 조각·답 글·사용량으로 모읍니다(한 번 도는 실행과 열어 둔 세션이 함께 씀).
 * handle(msg, { foreign, skipResult }): foreign 은 이 요청이 아닌 차례(Claude Code 가 스스로 시작한 차례를 함께 받아 감)라
 * 실패해도 이 요청을 실패로 보지 않고 답 글만 이어 둡니다. skipResult: 멈춘 차례의 끝(결과로 세지 않음).
 */
export function claudeTurn({ mode = 'chat', mine = false, cwd = '', readDirs = [], onPart, onProgress, onInit, onSession, sessionId = null, note = () => {}, onContextCompacted = null, persist = true } = {}) {
  const feed = liveFeed(onPart, { persist });
  // limit: 이 차례에 받은 한도 알림(rate_limit_event rejected, 풀리는 시각의 가장 믿을 근거) · apiError: 본 차례 답의 오류 종류(assistant.error)
  const st = { finalText: '', texts: [], newSessionId: sessionId || null, lastAssistant: '', ctxTokens: 0, usage: null, mcp: [], init: null, localOutput: '', limit: null, apiError: '' };
  const tasks = []; // 새 할 일 도구(TaskCreate/TaskUpdate)로 만든 목록
  const pendingRefs = new Map(); // 도구 호출 번호 -> 성공하면 달 참고 자료
  const statusSeen = new Set(); // 한 번만 알릴 상태(한도 경고)
  const toolNames = new Map(); // 도구 호출 번호 -> 도구 이름(결과가 어느 도구의 것인지 알기 위해)
  const toolStarts = new Map(); // 명령(Bash) 호출 번호 -> 시작 시각(끝날 때 걸린 시간을 붙임)
  function handle(msg, { foreign = false, skipResult = false } = {}) {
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
      const line = String(msg.summary || msg.description || '').trim();
      if (line) feed.note(msg.tool_use_id, line, msg.usage ? { tokens: msg.usage.total_tokens || 0, tools: msg.usage.tool_uses || 0, ms: msg.usage.duration_ms || 0 } : null);
    }
    // 작업의 시작·끝(task_started·task_notification): 세션 정보 칸의 백그라운드 작업 목록이 이 상태를 봅니다.
    if (msg.type === 'system' && msg.subtype === 'task_started' && msg.tool_use_id) feed.task(msg.tool_use_id, { id: msg.task_id, state: 'running' });
    if (msg.type === 'system' && msg.subtype === 'task_notification' && msg.tool_use_id) feed.task(msg.tool_use_id, { id: msg.task_id, state: ['completed', 'failed', 'stopped'].includes(msg.status) ? msg.status : 'completed' });
    if (msg.type === 'stream_event' && !sub && msg.event?.type === 'content_block_start') feed.part();
    if (msg.type === 'stream_event' && !sub && msg.event?.type === 'content_block_delta') {
      const d = msg.event.delta || {};
      if (d.type === 'text_delta') feed.text(d.text);
      if (d.type === 'thinking_delta') { feed.thinking(d.thinking); sayProgress(onProgress, 'agents.progress.thinking'); }
    }
    if (msg.type === 'assistant') {
      const content = msg.message?.content || [];
      const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('');
      if (text && !sub && !msg.error) st.lastAssistant = text; // 오류로 만든 답(assistant.error: 한도·과금 등)의 글은 답으로 쓰지 않음
      if (text && sub) feed.subText(parent, text, { fresh: true });
      const u = msg.message?.usage;
      if (u && !sub) st.ctxTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      // 거절 규칙이 앱보다 먼저 막은 호출도 "막은 시도"로 적어 둡니다(민감한 파일을 읽으려 했는지 알 수 있게).
      for (const c of content.filter((x) => x.type === 'tool_use')) toolNames.set(c.id, c.name);
      if (mode !== 'chat') {
        for (const c of content.filter((x) => x.type === 'tool_use')) {
          const verdict = judgeTool(mode, { cwd, toolName: c.name, input: c.input || {}, readDirs, mine });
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
    const window = Math.max(0, ...Object.values(msg.modelUsage || {}).map((m) => Number(m?.contextWindow) || 0));
    // 토큰·비용: 이번 실행(모든 모델·하위 에이전트 포함, modelUsage)의 합과 추정 비용(total_cost_usd, 청구서가 아닌 추정)
    const tokens = claudeTokens(msg);
    if (st.ctxTokens && window) st.usage = { used: st.ctxTokens, window, ...tokens };
    else if (tokens.input || tokens.output) st.usage = { ...(st.usage || {}), ...tokens };
    // 오류로 끝난 차례(is_error): 열어 둔 세션에서는 SDK 가 예외를 던지지 않고 subtype 'success' 에 오류 글(예: 사용 한도 "You've hit your limit · resets 3:40am")을
    // 담아 보냅니다(sdk.mjs readMessages). 답으로 받지 않고 오류로 던져 한도면 ai_limit·풀리는 시각이 붙게 합니다. 함께 받아 간 남의 차례면 글만 버립니다.
    if (msg.subtype === 'success' && msg.is_error) {
      if (foreign) return;
      throw claudeErrorResult(String(msg.result || st.lastAssistant || ''), { limit: st.limit, apiError: st.apiError, noOutput: !st.lastAssistant });
    }
    if (msg.subtype === 'success') { st.finalText = msg.result || st.lastAssistant; if (st.finalText) st.texts.push(st.finalText); }
    else if (msg.subtype === 'error_max_turns' && st.lastAssistant) st.finalText = st.lastAssistant; // 조사 횟수 상한에 닿으면 거기까지 쓴 답을 씁니다.
    else if (!foreign) {
      const detail = Array.isArray(msg.errors) && msg.errors.length ? ` ${String(msg.errors[0]).slice(0, 200)}` : '';
      const err = ownError(t('agents.claude.unfinished', { subtype: msg.subtype, detail }));
      if (detail) err.providerMessage = detail.trim(); // 공급자가 준 원문: friendlyAiError 가 이것으로 한도·로그인·연결 안내를 고릅니다.
      if (st.limit || st.apiError === 'rate_limit') err.limit = st.limit || { resetAt: null, kind: '' };
      err.noOutput = !st.lastAssistant; // 아무 답도 못 쓰고 끝났는지(기록용). 새 세션으로 다시 하는 것은 세션이 없을 때만입니다(sessionMissing).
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
  const err = ownError(t('agents.claude.unfinished', { subtype: apiError || 'error', detail: detail ? ` ${detail}` : '' }));
  if (detail) err.providerMessage = detail;
  if (limit || apiError === 'rate_limit' || LIMIT_RESULT.test(detail)) err.limit = limit || { resetAt: null, kind: '' };
  err.noOutput = noOutput;
  return err;
}
const LIMIT_RESULT = /usage limit|rate.?limit|session limit|hit your [a-z0-9' -]*limit|limit reached|spend limit/i;

// 시험에서 바꿔 끼우는 자리(가짜 SDK query·실행 파일 찾기·내 Claude 설정의 권한 모드). 앱에서는 늘 실제 것을 씁니다.
// userMode: under the dev-only sim isolation hook the person's ~/.claude/settings.json defaultMode is never read (the app's own default).
export const followedClaudeUserMode = () => (testIsolation() ? '' : claudeUserMode());
// 추론 강도를 보내지 않은 내 대화에서 Claude Code 가 실제로 쓴 강도(init 의 effort), 고른 모델마다. 화면이 "고르지 않은 강도"를 보여 줄 때 먼저 봐요.
const appliedEffort = new Map();
function noteAppliedEffort(options, init) {
  if (options.effort || !init || init.effort === undefined || testIsolation()) return;
  appliedEffort.set(options.model || '', init.effort);
}
/** 고르지 않은 추론 강도가 그 모델에서 실제로 쓰이는 단계: 실행 때 받은 값, 없으면 내 Claude 설정(claudeUserEffort), 모르면 ''. */
export function claudeEffortOf(model = '') {
  if (testIsolation()) return '';
  if (appliedEffort.has(model)) return appliedEffort.get(model);
  return claudeUserEffort(model);
}
const claudeDeps = { query, locate, userMode: () => followedClaudeUserMode(), summariesUnset: () => claudeSummariesUnset(), userLogin: () => claudeUserLogin(), isolate: (platform, opts) => prepareIsolation(platform, opts) };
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

async function runClaudeOnce({ mode = 'chat', cwd, prompt, system, sessionId, model, aiOptions, askApproval, askUser, onEdit, onEditDone, roomAllowed = new Set(), readDirs = [], readOnlyDirs = [], images = [], promptUuid = '', onProgress, onPart, onInit, onSteer, onSession, onContextCompacted = null, signal, work = false, workspaceOpening = false, noRecord = false, mine = false, isolation = null, forceAsk = null, botRun = false, botLenient = false, ownerMcpFile = '', mcp = null }) {
  const bin = await claudeDeps.locate('claude');
  // 못 찾았는데 SDK 에 든 실행 파일로 몰래 돌지 않게, 화면 안내(설치가 필요해요)와 동작을 맞춥니다.
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  // 안전 실행(ai/isolation.mjs): 도구 없는 일회용 실행(요약·봇)만 받아요. sandbox-exec·임시 홈 안에서 Claude Code 를 띄우고, 끝나면 임시 홈을 지워요.
  // 준비하지 못하면 격리 없이 돌지 않고 실패해요.
  if (isolation && mode !== 'summary' && mode !== 'ask') throw ownError(t('agents.iso.noToolsOnce'));
  const iso = isolation ? await claudeDeps.isolate('claude', { bin, baseEnv: childEnv(), readDirs: [] }) : null;
  try {
    return await runClaudeOnceIn({ mode, cwd: iso ? iso.work : cwd, prompt, system, sessionId, model, aiOptions, askApproval, askUser, onEdit, onEditDone, roomAllowed, readDirs, readOnlyDirs, images, promptUuid, onProgress, onPart, onInit, onSteer, onSession, onContextCompacted, signal, work, workspaceOpening, noRecord, mine, bin, iso, forceAsk, botRun: botRun && !iso, botLenient, ownerMcpFile, mcp });
  } finally {
    await iso?.cleanup({ warn: (m, e) => appLog.warn('claude', m, e) });
  }
}
async function runClaudeOnceIn({ mode, cwd, prompt, system, sessionId, model, aiOptions, askApproval, askUser, onEdit, onEditDone, roomAllowed, readDirs, readOnlyDirs = [], images, promptUuid, onProgress, onPart, onInit, onSteer, onSession, onContextCompacted, signal, work, workspaceOpening, noRecord, mine, bin, iso, forceAsk = null, botRun = false, botLenient = false, ownerMcpFile = '', mcp = null }) {
  const abortController = new AbortController();
  // 사용자가 멈추면(중지 단추·Esc) Claude Code 의 Esc 처럼 지금 차례만 interrupt 로 멈춥니다(세션 기록에 멈춘 자리가 남음).
  // 시간 제한·앱 끄기, 아직 query 가 없을 때, 글 하나로 준 실행(interrupt 를 받지 않음)은 예전처럼 바로 끊습니다.
  let stopping = null;
  signal?.addEventListener('abort', () => {
    if (signal.reason === 'user' && q && input && !input.closed) stopping = gentleStop({ query: q, abort: () => abortController.abort() });
    else abortController.abort();
  });

  const blocked = []; // 막은 도구 호출(질문 조사). 하나라도 있으면 답을 올리기 전에 담당자가 확인합니다.
  const note = (toolName, verdict) => {
    const item = { tool: toolName, sensitive: !!verdict.sensitive, outside: !!verdict.outside };
    if (!blocked.some((b) => b.tool === item.tool && b.sensitive === item.sensitive && b.outside === item.outside)) blocked.push(item);
  };
  // mine: 내 채널의 기준 문서 조사(question-own). 그 채널에서 고른 승인 방식(없으면 내 Claude 설정)을 따릅니다.
  const brief = mode === 'question-own' && mine === true;
  const options = claudeOptions({ mode, cwd, system, readDirs, model, sessionId, bin, env: childEnv(), aiOptions, userMode: mode === 'chat' || brief ? claudeDeps.userMode() : '', work, workspaceOpening, noRecord, mine: brief, askSummaries: mode === 'chat' && claudeDeps.summariesUnset(), botRun, userLogin: botRun ? claudeDeps.userLogin() : null, readOnlyDirs: botRun ? readOnlyDirs : [], ownerMcpFile: botRun ? ownerMcpFile : '', mcp });
  options.abortController = abortController;
  options.includePartialMessages = !!onPart;
  // 훅 실행 표시(#22): 내 비공개 대화에서 내 Claude 설정의 훅이 실패하면 접힌 한 줄로 보입니다(SDK includeHookEvents → hook_started·hook_response, showHookEvent).
  if (mode === 'chat' && onPart) options.includeHookEvents = true;
  // 자식 프로세스를 따로 묶어 띄우고 적어 둡니다(앱이 꺼질 때 함께 끝내고, 강제로 꺼졌으면 다음에 켤 때 정리). stderr 끝은 tail 에 남깁니다.
  const tail = { text: '' };
  // 안전 실행이면 띄운 프로세스 그룹을 적어 정리 때 함께 끝내요(ai/isolation.mjs endRunProcesses).
  options.spawnClaudeCodeProcess = (o) => { const c = spawnClaude(iso ? isolatedSpawn(iso, o) : o, { signal, tail }); if (iso) iso.addGroup?.(c.pid); return c; };
  let planMode = ''; // 계획을 승인하며 고른 다음 승인 방식(부른 쪽이 그 세션에 기억)
  let q = null; // 도는 query(계획을 승인하면 승인 방식을 바로 바꿈)
  const { approve, canUseTool } = claudeApprovals({ mode, work, mine: brief, cwd, readDirs, askApproval, askUser, roomAllowed, note, getQuery: () => q, onPlanMode: (m) => { planMode = m; } });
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
    options.hooks = { PreToolUse: [{ ...GUARD_HOOK, hooks: [chatPreToolUse({ cwd, onEdit, onEditDone, approve, guard: work === true || botGuard, force: forceAsk, guardWhy: botRun === true && work !== true ? botGuardReason() : '' })] }], ...(onEditDone ? { PostToolUse: [{ matcher: EDIT_MATCHER, hooks: [chatPostToolUse({ cwd, onEditDone })] }] } : {}) };
  }
  if (mode !== 'chat') {
    // 질문 조사·요약: 도구를 부르기 전에 앱이 먼저 판단합니다. Claude Code 가 스스로 허용하는 읽기(작업 폴더 안)나
    // 내 설정의 허용 규칙보다 먼저 적용되므로, 민감한 파일 읽기와 읽기 아닌 도구가 묻지 않고 실행되지 않습니다.
    // 기준 문서 조사(mine): 민감한 파일·폴더 밖 읽기·파일 수정은 그대로 막고, 그 밖의 도구(MCP 등)는 고른 승인 방식에 맡깁니다
    // (Claude Code 가 물을 때만 canUseTool 로 와서 승인 카드가 뜸).
    options.hooks = {
      PreToolUse: [{
        hooks: [async (input) => {
          const verdict = judgeTool(mode, { cwd, toolName: input.tool_name, input: input.tool_input || {}, readDirs, mine: brief });
          if (verdict.decision === 'allow') return { continue: true };
          if (verdict.decision === 'ask' && brief) return { continue: true };
          if (verdict.decision === 'deny') note(input.tool_name, verdict);
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: verdict.decision, permissionDecisionReason: verdict.reason || '담당자 확인이 필요합니다.' } }; // hangul-ok: AI-facing text the model reads
        }],
      }],
    };
  }

  // 남의 글이 실리는 실행(내 대화가 아니거나 기록 없는 대화·흐름 작업)의 도구 결과는 디스크에 보관하지 않아요(aiStore.mjs).
  // 내 사용자 설정을 읽는 내 대화만 기억해요(안전 실행·서비스 봇 실행은 설정 출처가 달라 그 강도가 내 대화의 것이 아님)
  const seenInit = mode === 'chat' && !iso && !botRun ? (init) => { noteAppliedEffort(options, init); onInit?.(init); } : onInit;
  const turn = claudeTurn({ mode, mine: brief, cwd, readDirs, onPart, onProgress, onInit: seenInit, onSession, sessionId, note, onContextCompacted, persist: mode === 'chat' && !noRecord && !work });
  // 내 비공개 대화·흐름 작업: 일하는 중에 보낸 말을 도는 작업에 이어 넣을 수 있게 입력을 흘려 넣는 방식으로 줍니다(steerInput).
  // 그 밖의 모드(질문 조사·요약)는 예전처럼 글 하나로 줍니다. 끼워 넣는 통로는 이 실행이 도는 동안만 조정부에 알립니다.
  // 첨부한 그림은 내 비공개 대화에서 이미지 블록으로 넘깁니다(남의 질문 조사·요약은 글 하나 그대로, 그림은 첨부 폴더에서 읽음).
  const pictures = mode === 'chat' ? claudeImageBlocks(images) : { blocks: [], skipped: [] };
  const input = mode === 'chat' && (onSteer || pictures.blocks.length) ? steerInput(prompt, { signal: abortController.signal, images: pictures.blocks, firstUuid: promptUuid }) : null;
  // stopTask: 이 실행이 도는 동안 백그라운드 작업(명령·보조 AI)을 멈춥니다(SDK Query.stopTask, 멈추면 task_notification 이 stopped 로 옴).
  // background: 지금 앞에서 도는 명령·보조 AI 를 뒤로 보냅니다(Claude Code 의 Ctrl+B, SDK Query.backgroundTasks).
  // control: 세션 정보 칸이 도는 실행에 제어 요청(MCP 다시 연결·켜고 끄기, 컨텍스트 분류)을 보낼 때(query 가 없으면 null)
  if (input && onSteer) onSteer({ send: async (text, uuid) => input.push(text, uuid), stopTask: async (taskId) => { if (!q?.stopTask) return false; await q.stopTask(String(taskId)); return true; }, background: async (toolUseId) => (q?.backgroundTasks ? q.backgroundTasks(toolUseId || undefined) : false), control: async (fn) => (q && !input.closed ? fn(q) : null) });
  try {
    q = claudeDeps.query({ prompt: input ? input.messages : prompt, options });
    for await (const msg of q) {
      // 멈춘 차례의 끝: 이어 넣은 말이 남아 있어도 입력을 닫아 실행을 끝냅니다(interrupt 가 대기 중인 말도 취소함).
      if (msg.type === 'result' && !stopping) input?.onResult(msg); // 끼워 넣은 말이 남아 있지 않으면 입력을 닫아 이 result 뒤에 끝나게 합니다.
      turn.handle(msg, { skipResult: !!stopping });
      if (msg.type === 'result' && stopping) input?.close();
    }
    if (stopping) throw ownError(t('agents.stoppedDot'), { code: 'stopped' });
  } catch (e) {
    // 실패한 까닭(CLI 와 SDK 판이 맞지 않음, 옵션 거절 등)은 stderr 에만 나오는 일이 많습니다. 끝의 몇 KB 를 오류 상세와 기록에 남깁니다(비밀값은 가림).
    const detail = tailText(tail);
    if (detail && e && typeof e === 'object' && !e.detail) e.detail = detail;
    if (!signal?.aborted) appLog.warn('claude', `Claude 실행이 실패했어요${detail ? ` stderr: ${detail.slice(-1500)}` : ''}`, e); // hangul-ok: log line, not shown
    throw e;
  } finally {
    stopping?.done();
    if (input) { input.close(); onSteer?.(null); }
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
  const { approve, canUseTool } = claudeApprovals({ mode: 'chat', work: false, cwd, askApproval, askUser, roomAllowed: spec.roomAllowed || new Set(), note: () => {}, getQuery: () => host.q, onPlanMode: () => {} });
  // 선택 창을 띄울 수 없으면 되묻는 선택지는 답 없이 허용하지 않고 거절합니다.
  const guarded = async (name, input, opts) => (name === 'AskUserQuestion' && !askUser ? { behavior: 'deny', message: '지금은 담당자에게 물을 수 없습니다. 가장 무난한 쪽으로 이어 가거나, 나중에 글로 물어봐 주세요.' } : canUseTool(name, input, opts)); // hangul-ok: AI-facing text the model reads
  return { canUseTool: guarded, preToolUse: chatPreToolUse({ cwd, onEdit: spec.onEdit, onEditDone: spec.onEditDone, approve, guard: false }), postToolUse: chatPostToolUse({ cwd, onEditDone: spec.onEditDone }), elicit: spec.onElicit ? (req, opts) => host.hold(spec.onElicit(req, opts)) : null };
}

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
  // agentProgressSummaries: 도는 보조 AI 마다 약 30초에 한 줄 진행 요약(task_progress.summary, 소유자 결정 1: 켬, 설정에서 끌 수 있음)
  const options = { ...base, abortController: host.ac, includePartialMessages: true, includeHookEvents: true, perTaskStopAffordance: true, promptSuggestions: true, agentProgressSummaries: liveSummaries() };
  options.spawnClaudeCodeProcess = (o) => spawn(o, { signal: host.ac.signal, tail });
  options.canUseTool = async (name, input, opts) => {
    // 하위 에이전트가 묻는 승인이면 그 동안 작업판 줄을 "승인 기다리는 중"으로(설계 agent-visibility 3.3)
    const who = opts?.agentID ? { agentId: String(opts.agentID), toolUseId: String(opts.toolUseID || '') } : null;
    if (who) host.waiting?.(who, true);
    try { return await host.consumer().canUseTool(name, input, opts); } catch (e) { appLog.warn('claude', '열어 둔 세션의 승인을 받지 못해 거절해요', e); return { behavior: 'deny', message: DENY_MESSAGE }; } // hangul-ok: log line, not shown
    finally { if (who) host.waiting?.(who, false); }
  };
  options.hooks = {
    PreToolUse: [{ ...GUARD_HOOK, hooks: [async (input, id, opts) => { try { return await host.consumer().preToolUse(input, id, opts); } catch { return { continue: true }; } }] }],
    PostToolUse: [{ matcher: EDIT_MATCHER, hooks: [async (input, id, opts) => { try { return await host.consumer().postToolUse(input, id, opts); } catch { return {}; } }] }],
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
 */
async function runClaudeLive({ live: pool, scope, attach = false, cwd, prompt = '', system, sessionId, model, aiOptions, askApproval: askApprovalRaw, askUser: askUserRaw, onEdit, onEditDone, roomAllowed = new Set(), readDirs = [], keepDirs = null, attachRoot = '', images = [], promptUuid = '', onProgress, onPart, onBackgroundParts, onInit, onSteer, onSession, onElicit: onElicitRaw = null, signal, quietMs = ATTACH_QUIET_MS, onContextCompacted = null }) {
  const bin = await claudeDeps.locate('claude');
  if (!bin) throw ownError(t('agents.claude.notInstalled'), { code: 'missing' });
  // 붙인 파일: 그 범위의 첨부 폴더(attachRoot)를 처음부터 늘 함께 엽니다(없으면 만듦). 붙일 때마다 실행 옵션이 바뀌어 세션을 다시 열지 않게.
  const keep = [...(Array.isArray(keepDirs) ? keepDirs : readDirs)];
  if (attachRoot && typeof attachRoot === 'string' && attachRoot.startsWith('/')) {
    try { mkdirSync(attachRoot, { recursive: true, mode: 0o700 }); } catch {}
    if (!keep.includes(attachRoot)) keep.push(attachRoot);
  }
  const base = claudeOptions({ mode: 'chat', cwd, system, readDirs: keep, model, sessionId, bin, env: childEnv(), aiOptions, userMode: claudeDeps.userMode(), askSummaries: claudeDeps.summariesUnset() });
  let host = null;
  let restarted = 0;
  let deferred = false;
  if (attach) {
    host = pool.get(scope);
    // 받을 것이 없거나, 그사이 다른 요청이 붙어 함께 받아 가는 중이면 할 일이 없습니다(오류로 보이지 않게).
    if (!host || !host.pendingTurn) return null;
  } else {
    ({ host, restarted, deferred } = await pool.ensure(scope, { sig: liveSig({ ...base, agentProgressSummaries: liveSummaries() }), sessionId: sessionId || '', model: base.model || '', permissionMode: base.permissionMode || '', start: (h) => claudeDeps.query({ prompt: h.chan.messages, options: liveQueryOptions(h, base) }) }));
  }
  if (signal?.aborted) throw ownError(t('agents.stoppedDot'), { code: 'stopped' });
  const blocked = [];
  const note = (toolName, verdict) => { blocked.push({ tool: toolName, sensitive: !!verdict.sensitive, outside: !!verdict.outside }); };
  let planMode = '';
  // 묻는 동안(승인 카드·선택·폼)은 조용함 감시를 멈추고 세션을 붙듭니다(host.hold).
  let quiet = null; // 스스로 시작한 차례를 받는 중 조용함 감시
  let armQuiet = () => {};
  const asking = async (p) => { clearTimeout(quiet); try { return await host.hold(p); } finally { if (!host.asking) armQuiet(); } };
  const askApproval = (req) => asking(askApprovalRaw(req));
  const askUser = askUserRaw ? (questions, sig) => asking(askUserRaw(questions, sig)) : askUserRaw;
  const onElicit = onElicitRaw ? (req, opts) => asking(onElicitRaw(req, opts)) : null;
  const { approve, canUseTool } = claudeApprovals({ mode: 'chat', work: false, cwd, readDirs, askApproval, askUser, roomAllowed, note, getQuery: () => host.q, onPlanMode: (m) => { planMode = m; } });
  const ctx = { canUseTool, preToolUse: chatPreToolUse({ cwd, onEdit, onEditDone, approve, guard: false }), postToolUse: chatPostToolUse({ cwd, onEditDone }), elicit: onElicit };
  const turn = claudeTurn({ mode: 'chat', cwd, readDirs, onPart, onProgress, onInit: (init) => { noteAppliedEffort(base, init); onInit?.(init); }, onSession, sessionId: host.sessionId || sessionId, note, onContextCompacted });
  if (restarted) turn.feed.notice(t('agents.claude.restarted', { n: restarted }), 'warn');
  if (deferred) turn.feed.notice(t('agents.claude.deferred'), 'info');
  const tracker = turnTracker();
  const pictures = claudeImageBlocks(images);
  let stopping = null;
  let grace = null; // result 뒤 처리됐다는 말을 기다리는 중(이때 Claude Code 는 쉬고 있음)
  return new Promise((resolve, reject) => {
    let over = false;
    let onAbort = null;
    const finish = (err) => {
      if (over) return;
      over = true;
      clearTimeout(grace);
      clearTimeout(quiet);
      stopping?.done();
      host.detach(sink);
      if (onAbort) signal?.removeEventListener?.('abort', onAbort);
      onSteer?.(null);
      if (!err) return resolve(turn.result({ planMode, blocked }));
      // 한도 오류인데 이 차례가 한도 알림을 받지 못했으면(차례 사이에 와 세션이 받아 둠) 세션이 기억한 풀리는 시각을 씁니다.
      if (err && typeof err === 'object' && err.limit && !err.limit.resetAt && host.limit?.resetAt) err.limit = { ...err.limit, resetAt: host.limit.resetAt, kind: err.limit.kind || host.limit.kind };
      const detail = tailText(host.tail);
      if (detail && typeof err === 'object' && !err.detail) err.detail = detail;
      if (!signal?.aborted) appLog.warn('claude', `열어 둔 Claude 세션의 차례가 실패했어요${detail ? ` stderr: ${detail.slice(-1500)}` : ''}`, err); // hangul-ok: log line, not shown
      reject(err);
    };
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
      handle(msg, { foreign = false } = {}) {
        if (over) return;
        armQuiet();
        // 스스로 시작한 차례를 받는 중에 Claude Code 가 쉬는 상태로 돌아가면(result 없이 끝남) 기다리지 않고 끝냅니다(그 알림을 켠 CLI 일 때만 옴).
        if (attach && msg.type === 'system' && msg.subtype === 'session_state_changed' && msg.state === 'idle') { host.abandonTurn(); return void finish(); }
        try {
          if (msg.type === 'result' && stopping && !foreign) { turn.handle(msg, { skipResult: true }); finish(ownError(t('agents.stoppedDot'), { code: 'stopped' })); return; }
          turn.handle(msg, { foreign });
          if (msg.type !== 'result') return;
          // 이 요청이 아닌 차례(함께 받아 간 스스로 시작한 차례)의 result: 그 차례가 줄 선 내 말을 접어 처리했다고 돌려줬으면 이 요청도 끝남
          if (foreign) { if (tracker.consume(msg)) finish(); return; }
          if (attach) { finish(); return; } // 스스로 시작한 차례: result 하나로 끝남
          clearTimeout(grace);
          grace = null;
          if (tracker.onResult(msg)) return void finish();
          // 처리됐다는 말을 듣지 못한 것이 남았는데 더 할 일이 없다고 하면, 잠시 기다려도 다음 result 가 없을 때 이 요청을 끝냅니다(세션은 열어 둠).
          if (!(msg.queued_turn_count > 0)) { grace = setTimeout(() => finish(), STEER_GRACE_MS); grace.unref?.(); }
        } catch (e) { finish(e); }
      },
      fail(e) { finish(stopping ? ownError(t('agents.stoppedDot'), { code: 'stopped' }) : e); },
    };
    onAbort = () => {
      // result 뒤 처리됐다는 말만 기다리는 중이면(Claude Code 는 쉬는 중) 기다림만 끝냅니다(세션은 그대로). 줄 선 이어 넣은 말이 곧 돌지 않게
      // 그 말은 취소합니다(interrupt 의 cancelQueued, 쉬는 중이라 백그라운드 작업은 남음).
      if (signal.reason === 'user' && grace) { Promise.resolve().then(() => host.q.interrupt?.({ cancelQueued: true })).catch(() => {}); return void finish(); }
      // 사용자가 멈춤(Esc·[중지]): 지금 차례만 interrupt(백그라운드 작업은 남음). 5초 안에 끝나지 않으면 세션을 닫습니다.
      // 앱 끄기·시간 제한·로그아웃: 세션을 닫습니다(그 세션의 백그라운드 작업도 함께 멈춤).
      if (signal.reason === 'user') stopping = gentleStop({ query: host.q, abort: () => pool.close(scope, 'abort', host) });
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
      if (!host.push(userMessage(prompt, { uuid: id, blocks: pictures.blocks }))) return void finish(ownError(t('agents.live.closed')));
    }
    // stopTask·background·control 은 세션이 열려 있는 동안 늘 쓸 수 있지만, 일하는 중의 통로로도 알립니다(일하는 중에 보내기와 같은 자리).
    onSteer?.({
      send: async (text, id = randomUUID()) => { if (over || host.closed) return false; tracker.add(id); return host.push(userMessage(text, { uuid: id, priority: 'next' })); },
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

/** result 메시지의 토큰·비용(순수 함수): modelUsage 를 모두 더하고 total_cost_usd 를 씁니다. */
export function claudeTokens(msg = {}) {
  const sum = (k) => Object.values(msg.modelUsage || {}).reduce((a, m) => a + (Number(m?.[k]) || 0), 0);
  const out = { input: sum('inputTokens'), output: sum('outputTokens'), cacheRead: sum('cacheReadInputTokens'), cacheWrite: sum('cacheCreationInputTokens') };
  const cost = Number(msg.total_cost_usd);
  if (Number.isFinite(cost) && cost > 0) out.cost = Math.round(cost * 1e6) / 1e6;
  return out;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const EDIT_MATCHER = [...EDIT_TOOLS].join('|');

// 이 도구 호출이 성공하면 참고 자료로 달 것: [종류, 글]. 읽은 파일(작업 폴더 기준 경로, 폴더 밖이면 이름만), 읽은 웹 페이지, 웹에서 찾아본 말.
export function refOf(name, input = {}, root = '') {
  if (['Read', 'NotebookRead'].includes(name)) {
    const path = String(input.file_path || input.notebook_path || '');
    const base = String(root || '').replace(/\/+$/, '');
    return path ? ['file', base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path.split('/').pop()] : null;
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
  if (name === 'TodoWrite' && Array.isArray(input.todos)) return feed.plan(input.todos.map((t) => ({ text: t.content, status: t.status })));
  // ponytail: 새 할 일 도구는 번호가 만든 순서대로 1부터 붙는다고 보고 맞춥니다. 어긋나는 일이 보이면 도구 결과에서 번호를 읽도록 바꿉니다.
  if (name === 'TaskCreate' && input.subject) { tasks.push({ text: input.subject, status: 'pending' }); return feed.plan(tasks); }
  if (name === 'TaskUpdate') {
    const t = tasks[Number(input.taskId) - 1];
    if (t) { if (input.status) t.status = input.status; if (input.subject) t.text = input.subject; feed.plan(tasks.filter((x) => x.status !== 'deleted')); }
    return undefined;
  }
  if (['TaskList', 'TaskGet'].includes(name)) return undefined;
  const file = String(input.file_path || input.notebook_path || '').split('/').pop();
  const path = String(input.file_path || input.notebook_path || '');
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
  const [label, target, group] = toolStep(name, input);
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
  feed.toolDone(id, { status: st, output: body.replace(/^\s*<tool_use_error>([\s\S]*?)<\/tool_use_error>\s*$/, '$1'), answers, images, exit, ms });
}

// 도구 칸을 펼쳤을 때 보일 입력: 명령은 명령 그대로, 그 밖은 읽기 쉬운 JSON
function toolInput(name, input) {
  if (name === 'Bash') return String(input.command || '');
  if (['Read', 'NotebookRead'].includes(name)) return String(input.file_path || input.notebook_path || '') + (input.offset ? ` ${t('agents.look.fromLine', { n: input.offset })}` : '');
  try { return JSON.stringify(input, null, 2); } catch { return ''; }
}

export { toolStep };

// 도구 이름 → [사전 키, 값]. 진행 줄 info 와 toolLabel 이 같이 씁니다.
export function toolKey(name) {
  if (['Read', 'NotebookRead'].includes(name)) return ['agents.progress.readFiles', {}];
  if (['Grep', 'Glob', 'LS', 'ToolSearch'].includes(name)) return ['agents.progress.searchCode', {}];
  if (name === 'Bash') return ['agents.progress.runCommand', {}];
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return ['agents.progress.editFiles', {}];
  if (name.startsWith('mcp__')) return ['agents.progress.mcpTool', { server: name.split('__')[1] }];
  if (['WebSearch', 'WebFetch'].includes(name)) return ['agents.progress.webSearch', {}];
  return ['agents.progress.usingTool', { name }];
}
export function toolLabel(name) {
  const [key, params] = toolKey(name);
  return t(key, params);
}
