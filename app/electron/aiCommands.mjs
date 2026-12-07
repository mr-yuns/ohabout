import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
// 내 AI 입력칸의 "/" 목록: 지금 고른 AI 에서 실제로 쓸 수 있는 명령·스킬·MCP 를 모으고 거르는 순수 함수.
// 화면(AiPanel)과 메인 프로세스가 함께 씁니다.
// - Claude: Query.supportedCommands() 의 SlashCommand(name, description, argumentHint, aliases, builtin)와
//   Query.mcpServerStatus() 의 McpServerStatus(name, status)
// - Codex: skills/list 의 SkillMetadata(name, description, interface.shortDescription, path, enabled)와
//   mcpServerStatus/list 의 McpServerStatus(name, tools, toolsError, authStatus)
// - 명령으로 실행되는 것은 사용자가 "내 AI" 입력칸에서 직접 고른 것뿐입니다. 방에서 온 글은 명령으로 실행되지 않게
//   프롬프트 맨 앞이 "/" 가 되지 않도록 막습니다(guardPrompt).

// 이름표는 읽을 때 말(t)로 찾아요(모듈이 열릴 때 t 를 부르지 않음).
export const GROUP_LABEL = Object.defineProperties({ ohabout: 'ohabout', mcp: 'MCP' }, { command: { enumerable: true, get: () => t('main.aiCommands.group.command') }, skill: { enumerable: true, get: () => t('main.aiCommands.group.skill') } });
const GROUP_ORDER = ['ohabout', 'command', 'skill', 'mcp'];

// 이름: 글자(한글 포함)·숫자로 시작하고 글자·숫자·_ . : - 만(플러그인 접두어 "plugin:skill", 한글 스킬 이름 "jarvis:개인-위키",
// MCP 프롬프트 "mcp__서버__프롬프트" 포함). 빈칸·경로 기호·제어 문자는 받지 않습니다.
const COMMAND_NAME = /^[\p{L}\p{N}][\p{L}\p{N}_.:-]{0,199}$/u;
export const validCommandName = (name) => typeof name === 'string' && COMMAND_NAME.test(name);

// Claude Code 내장 명령(builtin)은 넣는 목록에 있는 것만 보여 줍니다: SDK 로 한 번씩 보내는 내 AI 대화에서 뜻이 있고,
// 설정·계정·권한을 바꾸지 않는 것만 둡니다(새 버전에 내장 명령이 늘어도 저절로 보이지 않게). 스킬·플러그인 명령(builtin 아님)은 그대로 보여 줍니다.
// (모델·강도·속도는 ohabout 의 설정 팝오버로 고릅니다.)
export const CLAUDE_BUILTIN_ALLOWED = new Set([
  'compact', 'context', 'cost', 'usage', 'recap', 'init', 'review', 'security-review', 'code-review', 'simplify', 'pr-comments', 'release-notes', 'insights', 'todos',
  // /goal(#11): Claude Code 가 그 세션에 목표를 두고 이어 일함. 내 대화는 세션을 열어 두므로(#4) 다음 요청에도 그 목표가 남음
  'goal',
]);

// 앱이 직접 처리하는 명령(Claude Code·Codex 의 화면 명령에 맞춘 것). 보내지 않고 ohabout 화면에서 바로 합니다.
// act: 화면이 할 일 · op: Codex app-server 의 기능으로 보내는 명령(thread/compact/start, review/start, /init 의 요청 글)
// home: 홈의 세션에서만(갈래 만들기). 플랫폼에 없는 명령은 그 플랫폼의 목록에 넣지 않습니다.
// /effort·/fast·/plan 은 Claude Code 도 내장 명령으로 갖지만, 그대로 보내면 그 한 번의 실행에만 적용되므로 ohabout 의 모델 줄·승인 방식을 바꿉니다.
// menu: 인자 없이 고르면 고르는 칸을 엽니다(Codex /review 의 검토 대상).
// Claude 의 /compact·/context·/cost·/init·/review 는 Claude Code 가 직접 처리하므로(CLAUDE_BUILTIN_ALLOWED) 여기에 두지 않습니다.
export const APP_COMMANDS = {
  claude: [
    { name: 'clear', aliases: ['new'], act: 'new', get desc() { return t('main.aiCommands.desc.newTask'); } },
    { name: 'model', act: 'model', get desc() { return t('main.aiCommands.desc.model'); } },
    { name: 'permissions', aliases: ['approvals'], act: 'mode', get desc() { return t('main.aiCommands.desc.approval'); } },
    { name: 'resume', act: 'resume', get desc() { return t('main.aiCommands.desc.resume'); } },
    { name: 'status', act: 'status', get desc() { return t('main.aiCommands.desc.status'); } },
    { name: 'effort', act: 'effort', hint: '[low|medium|high|xhigh|max]', get desc() { return t('main.aiCommands.desc.effort'); } },
    { name: 'fast', act: 'fast', hint: '[on|off]', get desc() { return t('main.aiCommands.desc.fast'); } },
    { name: 'plan', act: 'plan', get desc() { return t('main.aiCommands.desc.plan'); } },
    { name: 'memory', act: 'memory', get desc() { return t('main.aiCommands.desc.claudeMd'); } },
    { name: 'mcp', act: 'mcp', get desc() { return t('main.aiCommands.desc.mcp'); } },
    { name: 'export', act: 'export', get desc() { return t('main.aiCommands.desc.export'); } },
    { name: 'btw', act: 'side', get hint() { return t('main.aiCommands.hint.question'); }, get desc() { return t('main.aiCommands.desc.side'); } },
    { name: 'tasks', aliases: ['bashes'], act: 'tasks', get desc() { return t('main.aiCommands.desc.tasks'); } },
    { name: 'fork', act: 'fork', home: true, get desc() { return t('main.aiCommands.desc.fork'); } },
  ],
  codex: [
    { name: 'new', aliases: ['clear'], act: 'new', get desc() { return t('main.aiCommands.desc.newTask'); } },
    { name: 'model', act: 'model', get desc() { return t('main.aiCommands.desc.model'); } },
    { name: 'approvals', aliases: ['permissions'], act: 'mode', get desc() { return t('main.aiCommands.desc.approval'); } },
    { name: 'resume', act: 'resume', get desc() { return t('main.aiCommands.desc.resume'); } },
    { name: 'status', act: 'status', get desc() { return t('main.aiCommands.desc.status'); } },
    { name: 'compact', op: 'compact', get desc() { return t('main.aiCommands.desc.compact'); } },
    { name: 'review', op: 'review', menu: 'review', get hint() { return t('main.aiCommands.hint.focus'); }, get desc() { return t('main.aiCommands.desc.review'); } },
    { name: 'init', op: 'init', get desc() { return t('main.aiCommands.desc.init'); } },
    { name: 'fast', act: 'fast', hint: '[on|off]', get desc() { return t('main.aiCommands.desc.fast'); } },
    { name: 'plan', act: 'plan', get desc() { return t('main.aiCommands.desc.plan'); } },
    { name: 'goal', op: 'goal', act: 'goal', get hint() { return t('main.aiCommands.hint.goal'); }, get desc() { return t('main.aiCommands.desc.goal'); } },
    { name: 'memory', act: 'memory', get desc() { return t('main.aiCommands.desc.agentsMd'); } },
    { name: 'mcp', act: 'mcp', get desc() { return t('main.aiCommands.desc.mcp'); } },
    { name: 'export', act: 'export', get desc() { return t('main.aiCommands.desc.export'); } },
    { name: 'side', aliases: ['btw'], act: 'side', get hint() { return t('main.aiCommands.hint.question'); }, get desc() { return t('main.aiCommands.desc.side'); } },
    { name: 'ps', act: 'tasks', get desc() { return t('main.aiCommands.desc.terminals'); } },
    { name: 'stop', act: 'stopTasks', get desc() { return t('main.aiCommands.desc.stopTerminals'); } },
    { name: 'fork', act: 'fork', home: true, get desc() { return t('main.aiCommands.desc.fork'); } },
  ],
};
// Codex 로 보내는 앱 명령(op)과 그 이름
export const CODEX_OPS = new Set(['compact', 'review', 'init', 'goal']);

/** 그 플랫폼에서 앱이 처리하는 명령 줄(순수 함수). home: 홈의 세션인지(갈래 만들기는 홈에서만). */
export function appSlashItems(ai, { home = false } = {}) {
  return ((Object.hasOwn(APP_COMMANDS, ai) && APP_COMMANDS[ai]) || []).filter((c) => home || !c.home).map((c) => ({ group: 'command', kind: 'app', name: c.name, desc: c.desc, hint: c.hint || '', aliases: c.aliases || [], ...(c.act ? { act: c.act } : {}), ...(c.op ? { op: c.op } : {}), ...(c.menu ? { menu: c.menu } : {}) }));
}

/** 친 글이 앱 명령이면 그 줄(이름·다른 이름이 정확히 맞을 때). */
export function findAppCommand(items, name) {
  const n = String(name || '');
  return (items || []).find((i) => i.kind === 'app' && (i.name === n || (i.aliases || []).includes(n))) || null;
}

/**
 * Codex /init 의 요청 글: Codex 화면의 /init 처럼 이 폴더를 살펴 AGENTS.md 를 만들게 합니다(이미 있으면 덮지 않고 알림).
 */
export const CODEX_INIT_PROMPT = '이 폴더(저장소)를 살펴보고, 앞으로 이 저장소에서 일할 AI 에이전트를 위한 안내 파일 AGENTS.md 를 폴더 맨 위에 만들어 주세요. 구조·빌드·시험·코드 규칙·커밋 규칙처럼 일할 때 꼭 필요한 것을 짧게 적어 주세요. 이미 AGENTS.md 가 있으면 덮어쓰지 말고 무엇을 더하면 좋을지 알려 주세요.'; // hangul-ok: AI-facing text (the model reads it)

/** 앱 명령으로 부른 Codex 기능의 요청 글(순수 함수). body: 입력칸의 "/이름 인자". compact 는 글이 없고, review 는 인자(살펴볼 점), init 은 정해진 요청 글. */
export function opPrompt(op, body = '') {
  const args = (parseSlashInput(body)?.args ?? String(body || '')).trim();
  if (op === 'compact') return '';
  if (op === 'review') return args;
  if (op === 'init') return args ? `${CODEX_INIT_PROMPT}\n\n덧붙인 말: ${args}` : CODEX_INIT_PROMPT; // hangul-ok: AI-facing text (the model reads it)
  if (op === 'goal') return args; // 목표 글 그대로(thread/goal/set 의 objective)
  return String(body || '');
}

const oneLine = (s, max = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Claude 목록을 만듭니다. 내장 명령(builtin)은 "명령", 사용자·프로젝트·플러그인이 더한 것은 "스킬" 묶음입니다.
 * MCP 서버가 준 프롬프트(/mcp__서버__프롬프트)는 "MCP" 묶음의 명령으로 둡니다.
 * @param {Array<{name:string,description?:string,argumentHint?:string,aliases?:string[],builtin?:boolean}>} commands
 * @param {Array<{name:string,status:string}>} servers
 */
export function claudeSlashItems(commands = [], servers = []) {
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(commands) ? commands : []) {
    if (!c || !validCommandName(c.name) || c.name.startsWith('_') || seen.has(c.name)) continue;
    if (c.builtin && !CLAUDE_BUILTIN_ALLOWED.has(c.name)) continue;
    seen.add(c.name);
    const group = c.name.startsWith('mcp__') ? 'mcp' : c.builtin ? 'command' : 'skill';
    out.push({ group, kind: 'command', name: c.name, desc: oneLine(c.description), hint: oneLine(c.argumentHint, 80), aliases: (c.aliases || []).filter(validCommandName).slice(0, 5) });
  }
  for (const s of Array.isArray(servers) ? servers : []) {
    if (!s || typeof s.name !== 'string' || !s.name || s.status === 'disabled') continue;
    out.push({ group: 'mcp', kind: 'server', name: oneLine(s.name, 120), desc: mcpStatusLabel(s.status), status: s.status });
  }
  return out;
}

/**
 * ACP 에이전트 목록: 에이전트가 알린 명령(session/update 의 available_commands_update, ACP 표준 Slash Commands).
 * 고르면 "/이름 인자" 글로 보내고, 에이전트가 그 명령을 실행해요(ACP 문서: 명령은 프롬프트 글로 보냄).
 */
export function acpSlashItems(commands = []) {
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(commands) ? commands : []) {
    const name = String(c?.name || '').replace(/^\//, '');
    if (!validCommandName(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({ group: 'command', kind: 'command', name, desc: oneLine(c.description), hint: oneLine(c.hint ?? c.input?.hint, 80), aliases: [] });
    if (out.length >= 200) break;
  }
  return out;
}

/** Codex 목록: 켜 둔 스킬과 MCP 서버. 스킬은 경로(path)도 함께 둡니다(입력 항목 { type: 'skill', name, path } 로 넘김). */
export function codexSlashItems(entries = [], servers = []) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(entries) ? entries : []) {
    for (const s of e?.skills || []) {
      if (!s || s.enabled === false || !validCommandName(s.name) || seen.has(s.name) || typeof s.path !== 'string' || !s.path.startsWith('/')) continue;
      seen.add(s.name);
      out.push({ group: 'skill', kind: 'skill', name: s.name, desc: oneLine(s.interface?.shortDescription || s.shortDescription || s.description), path: s.path });
    }
  }
  for (const m of Array.isArray(servers) ? servers : []) {
    if (!m || typeof m.name !== 'string' || !m.name) continue;
    const status = m.runtimeStatus || (m.toolsError ? 'failed' : m.authStatus === 'notLoggedIn' ? 'needs-auth' : Object.keys(m.tools || {}).length ? 'connected' : 'unknown');
    if (status === 'disabled') continue;
    out.push({ group: 'mcp', kind: 'server', name: oneLine(m.name, 120), desc: mcpStatusLabel(status), status });
  }
  return out;
}

export function mcpStatusLabel(status) {
  if (['connected', 'ready'].includes(status)) return t('main.aiCommands.connected');
  if (['needs-auth', 'authenticationRequired', 'notLoggedIn'].includes(status)) return t('main.aiCommands.signNeeded');
  if (['pending', 'starting', 'notStarted'].includes(status)) return t('main.aiCommands.connecting');
  if (['failed', 'cancelled'].includes(status)) return t('main.aiCommands.notConnected');
  return t('main.aiCommands.available');
}

/**
 * ohabout 단축어를 맨 위에 두고, AI 목록을 묶음 차례(명령 → 스킬 → MCP)로 붙입니다.
 * 이름(다른 이름 포함)이 ohabout 단축어와 겹치면 ohabout 것만 남깁니다.
 * @param {Array<{id:string,names:string[],desc:string}>} ohabout
 */
export function mergeSlashItems(ohabout = [], items = []) {
  const taken = new Set(ohabout.flatMap((c) => c.names.map((n) => n.toLowerCase())));
  const own = ohabout.map((c) => ({ group: 'ohabout', kind: 'ohabout', id: c.id, name: c.names[0], desc: c.desc, aliases: c.names.slice(1) }));
  // 앱 명령과 이름이 겹치는 플랫폼 명령은 앱 것만 남깁니다(같은 이름이 두 줄로 보이지 않게).
  const app = new Set(items.filter((i) => i.kind === 'app').flatMap((i) => [i.name, ...(i.aliases || [])].map((n) => n.toLowerCase())));
  const rest = items
    .filter((i) => i.kind === 'server' || !taken.has(i.name.toLowerCase()))
    .filter((i) => i.kind === 'app' || i.kind === 'server' || !app.has(i.name.toLowerCase()))
    .map((i) => (i.aliases?.length ? { ...i, aliases: i.aliases.filter((a) => !taken.has(a.toLowerCase())) } : i));
  rest.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
  return [...own, ...rest];
}

const key = (s) => String(s || '').toLowerCase().normalize('NFKD');

/**
 * 친 글자로 거릅니다. Claude Code·Codex 의 "/" 목록처럼 **이름으로만** 찾습니다(설명 글은 보지 않습니다).
 * 이름(또는 "플러그인:" 뒤 이름·다른 이름)이 그 글자로 시작하는 것을 먼저, 이름 가운데에 들어 있는 것을 뒤에 둡니다.
 * 묶음 차례는 지킵니다. 너무 길지 않게 limit 개까지만.
 */
export function filterSlashItems(items, query, limit = 60) {
  const q = key(query);
  if (!q) return items.slice(0, limit);
  const score = (i) => {
    const names = [i.name, ...(i.aliases || [])].map(key);
    if (names.some((n) => n.startsWith(q) || n.split(/[:_]+/).some((part) => part && part.startsWith(q)))) return 0;
    if (names.some((n) => n.includes(q))) return 1;
    return -1;
  };
  const ranked = items.map((i, n) => ({ i, n, s: score(i) })).filter((x) => x.s >= 0);
  ranked.sort((a, b) => GROUP_ORDER.indexOf(a.i.group) - GROUP_ORDER.indexOf(b.i.group) || a.s - b.s || a.n - b.n);
  return ranked.slice(0, limit).map((x) => x.i);
}

/** 글 맨 앞의 "/이름 나머지" 를 나눕니다. 맨 앞이 "/" 가 아니면 null. */
export function parseSlashInput(text) {
  const m = /^\/([^\s/]+)(?:[ \t]+([\s\S]*))?$/.exec(String(text || '').trim());
  return m ? { name: m[1], args: (m[2] || '').trim() } : null;
}

/** 목록에서 이름(다른 이름 포함)이 정확히 맞는 명령·스킬을 찾습니다. MCP 서버 줄과 ohabout 단축어는 명령으로 보내지 않습니다. */
export function findRunnable(items, name) {
  const n = String(name || '');
  return (items || []).find((i) => (i.kind === 'command' || i.kind === 'skill') && (i.name === n || (i.aliases || []).includes(n))) || null;
}

/** MCP 서버를 고르면 입력칸에 채울 글(두 AI 모두 알아듣는 말) */
export const mcpFillText = (server) => `${server} 도구를 써서 `; // hangul-ok: AI-facing text (the model reads it)

/**
 * 명령이 아닌 프롬프트가 "/" 로 시작하지 않게 합니다. Claude Code 는 프롬프트 맨 앞의 "/이름" 을 명령으로 실행하므로,
 * 방에서 온 글이나 앱이 만든 글이 명령으로 실행되지 않도록 앞에 한 줄을 붙입니다.
 */
export function guardPrompt(text) {
  const s = String(text ?? '');
  return /^\s*\//.test(s) ? `(아래 글은 명령이 아니라 그대로 읽을 글입니다.)\n${s}` : s; // hangul-ok: AI-facing text (the model reads it)
}

/**
 * 사용자가 고른 명령을 AI 에게 넘길 모양으로 만듭니다.
 * Claude: 프롬프트를 "/이름 인자" 로 시작해 SDK 가 명령·스킬로 처리하게 합니다(붙인 파일 안내는 인자 뒤에).
 * Codex: 글은 "$이름 인자", 스킬은 입력 항목 { type: 'skill', name, path } 로 함께 넘깁니다.
 */
export function commandRequest(ai, item, args = '', extra = '') {
  if (!item || !validCommandName(item.name)) throw localError(t('main.ipcGuard.commandNameIsntValid'));
  const tail = [String(args || '').trim(), String(extra || '').trim()].filter(Boolean).join('\n\n');
  if (ai === 'codex') {
    if (item.kind !== 'skill' || typeof item.path !== 'string') throw localError(t('main.aiCommands.onlySkillsSelectedCodex'));
    return { prompt: `$${item.name}${tail ? ` ${tail}` : ''}`, skills: [{ name: item.name, path: item.path }] };
  }
  return { prompt: `/${item.name}${tail ? ` ${tail}` : ''}`, skills: [] };
}
