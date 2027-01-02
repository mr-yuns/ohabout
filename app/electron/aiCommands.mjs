import { LOCALES, i18nFor, t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
import { CODEX_INIT_PROMPT, GUARD_LINE, initPrompt, keepWords } from './askWords.mjs';
import { skillsIn } from '../src/lib/agentSlash.js';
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
const GROUP_ORDER = ['ohabout', 'tool', 'command', 'skill', 'mcp']; // tool: 앱의 도구 화면에서 추가한 도구(tools/runs.mjs)

// 이름: 글자(한글 포함)·숫자로 시작하고 글자·숫자·_ . : - 만(플러그인 접두어 "plugin:skill", 한글 스킬 이름 "mybook:개인-위키",
// MCP 프롬프트 "mcp__서버__프롬프트" 포함). 빈칸·경로 기호·제어 문자는 받지 않습니다.
const COMMAND_NAME = /^[\p{L}\p{N}][\p{L}\p{N}_.:-]{0,199}$/u;
export const validCommandName = (name) => typeof name === 'string' && COMMAND_NAME.test(name);

// Claude Code 가 쓸 수 있다고 알려 준 명령은 내장 명령까지 모두 보여 줍니다(이 연결에서 되는 것만 알려 줌). 목록에서 빼면 쳐도 말없이 보통 글로 가기 때문이에요.
// 앱이 같은 일을 하는 이름(APP_COMMANDS)은 앱 것이 처리하고, 아래 것만 뺍니다.
export const CLAUDE_WITHHELD = new Set([
  'exit', 'quit', // 앱이 열어 둔 세션을 끝냄
  'ultrareview', 'schedule', // 클라우드에서 돌아 값이 따로 들거나 claude.ai 에 작업이 남음: 화면을 만들 때 함께(소유자 결정 전)
]);

// 앱이 직접 처리하는 명령(Claude Code·Codex 의 화면 명령에 맞춘 것). 보내지 않고 ohabout 화면에서 바로 합니다.
// act: 화면이 할 일 · op: Codex app-server 의 기능으로 보내는 명령(thread/compact/start, review/start, /init 의 요청 글)
// home: 홈의 세션에서만(갈래 만들기). 플랫폼에 없는 명령은 그 플랫폼의 목록에 넣지 않습니다.
// /effort·/fast·/plan 은 Claude Code 도 내장 명령으로 갖지만, 그대로 보내면 그 한 번의 실행에만 적용되므로 ohabout 의 모델 줄·승인 방식을 바꿉니다.
// menu: 인자 없이 고르면 고르는 칸을 엽니다(Codex /review 의 검토 대상).
// Claude 의 /compact·/context·/cost·/init·/review 는 Claude Code 가 직접 처리하므로 여기에 두지 않습니다.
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
export { CODEX_INIT_PROMPT };

/** 앱 명령으로 부른 Codex 기능의 요청 글(순수 함수). body: 입력칸의 "/이름 인자". compact 는 글이 없고, review 는 인자(살펴볼 점), init 은 정해진 요청 글. */
export function opPrompt(op, body = '') {
  const args = (parseSlashInput(body)?.args ?? String(body || '')).trim();
  if (op === 'compact') return '';
  if (op === 'review') return args;
  if (op === 'init') return initPrompt(args);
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
  const own = appSlashItems('claude', { home: true });
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(commands) ? commands : []) {
    if (!c || !validCommandName(c.name) || c.name.startsWith('_') || seen.has(c.name)) continue;
    if (c.builtin && (CLAUDE_WITHHELD.has(c.name) || findAppCommand(own, c.name))) continue;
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

// 폰에서도 부를 수 있는 앱 명령(op). 목표(/goal)는 정하는 글이 있을 때만(Mac 입력칸처럼 빈 글은 지금 목표 알리기, clear 는 지우기라 폰이 turn.goal 로 해요)
const TYPED_OPS = new Set(['compact', 'review', 'init']);
const GOAL_CLEAR = /^(clear|지우기)$/i; // hangul-ok: Korean alias of the /goal clear argument (Mac AiChat runApp 과 같음)
const typedOp = (op, args) => TYPED_OPS.has(op) || (op === 'goal' && !!args && !GOAL_CLEAR.test(args));
// 목록을 읽지 못해도 있는 줄 아는 Claude Code 의 명령(같은 셋). 그 밖의 이름은 이 폴더에 있는지 알 수 없어 보통 글로 보내요
const KNOWN = new Set(['compact', 'review', 'init']);
/**
 * 글로만 온 "/이름 인자"가 명령인지 메인이 가려요: 폰(목록이 없음)과 ACP 에이전트(Mac 화면이 글 그대로 보냄).
 * 그 작업의 실제 목록에 있는 이름일 때만 명령이고, 없는 이름이면 보통 글이에요. 목록을 읽지 못했으면 아는 이름(KNOWN)만 명령이에요.
 * read: 그 작업의 목록을 읽는 함수 · files: 붙인 파일이 있는지(앱 명령은 파일을 받지 않음) · ms: 목록을 기다리는 시간(폰은 답을 30초까지 기다리고, 끼워 넣기 때는 두 번 물음)
 * @returns {Promise<{ command: { ai: string, item: object }|null, op: string }>}
 */
export async function typedCommand(ai, body, read, { files = false, ms = 8000 } = {}) {
  const none = { command: null, op: '' };
  const typed = parseSlashInput(body);
  if (!typed || !validCommandName(typed.name)) return none;
  const own = findAppCommand(appSlashItems(ai, { home: true }), typed.name);
  if (own) return !files && typedOp(own.op, typed.args) ? { command: null, op: own.op } : none;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, ms, null); });
  const items = await Promise.race([Promise.resolve().then(read).catch(() => null), late]);
  clearTimeout(timer);
  const item = findRunnable(items || (ai === 'claude' && KNOWN.has(typed.name) ? [{ kind: 'command', name: typed.name }] : null), typed.name);
  return item ? { command: { ai, item }, op: '' } : none;
}

/**
 * MCP 서버를 고르면 입력칸에 채울 글(보는 사람 언어로). lead: 글 맨 앞인지(영어는 첫 글자가 달라요) · items: 그 자리의 목록.
 * 같은 이름의 명령·스킬이 있으면("/memory") "/" 없이 적어요: 보낼 때 그 명령이나 스킬로 실행되지 않게.
 */
export function mcpFillText(server, { lead = true, items = [] } = {}) {
  const taken = findRunnable(items, server) || Object.keys(APP_COMMANDS).some((ai) => findAppCommand(appSlashItems(ai, { home: true }), server));
  return `${t('main.aiCommands.withServer', { server: taken ? server : `/${server}`, lead })} `;
}

// [작업으로 맡기기]가 넣은 글(ai.ask.handoffText)의 첫 줄부터는 채널 글을 옮긴 참고 자료라, 그 뒤의 "/이름"은 내가 부른 것이 아니에요. 그 앞에 쓴 글만 돌려줘요
const ownWords = (text) => LOCALES.reduce((own, l) => own.split(i18nFor(l).t('ai.ask.handoffText', { q: '', text: '' }).split('\n')[0])[0], String(text || ''));
const SKILL_MARK = /(?:^|\s)\/[\p{L}\p{N}]/u;
/**
 * 내가 쓴 글 속의 스킬들을 Codex 입력 항목({ type: 'skill', name, path })이나 ACP 실행(skills)에 넘길 모양으로 찾습니다.
 * 글의 "/이름"은 그대로 두어요(Codex 는 이 항목으로 스킬을 실어요). 이름과 경로는 화면·폰이 준 것이 아니라 그 작업의 실제 목록(read)에서만 와요. Claude 는 글자 그대로 알아보므로 찾지 않고, ACP 에이전트는 앱에 추가한 도구의 스킬(path 가 있는 줄)만 찾아 본문을 함께 보내요(ai/acp.mjs).
 * 목록을 읽지 못하거나 늦으면(ms) 글만 보내요.
 * @returns {Promise<Array<{ name: string, path: string }>>|null} null: 찾을 것이 없는 글(기다리지 않아도 됨)
 */
export function typedSkills(ai, text, read, { ms = 8000 } = {}) {
  const own = ownWords(text);
  if (ai === 'claude' || !SKILL_MARK.test(own)) return null;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, ms, null); });
  return Promise.race([Promise.resolve().then(read).catch(() => null), late]).then((items) => {
    clearTimeout(timer);
    return skillsIn(own, items || []).filter((i) => typeof i.path === 'string').map(({ name, path }) => ({ name, path }));
  });
}
/** 명령으로 고른 스킬 뒤에 글 속의 스킬을 붙여요(같은 이름은 한 번만) */
export const joinSkills = (picked = [], typed = []) => [...picked, ...typed.filter((s) => !picked.some((p) => p.name === s.name))];

/** 화면으로 보낼 목록: 스킬 파일의 경로는 메인 프로세스에만 둬요 */
export const shownSlashItems = (items) => (Array.isArray(items) ? items.map(({ path, ...i }) => i) : items);

/**
 * 명령이 아닌 프롬프트가 "/" 로 시작하지 않게 합니다. Claude Code 는 프롬프트 맨 앞의 "/이름" 을 명령으로 실행하므로,
 * 방에서 온 글이나 앱이 만든 글이 명령으로 실행되지 않도록 앞에 한 줄을 붙입니다.
 */
export function guardPrompt(text) {
  const s = String(text ?? '');
  return /^\s*\//.test(s) ? `${GUARD_LINE}\n${s}` : s;
}
/** guardPrompt 가 붙인 줄을 뗀, 사람이 쓴 글. 에이전트의 기록·세션 이름에서 읽어 화면에 보일 때 씁니다(이름은 줄바꿈이 띄어쓰기로 바뀌어 옵니다). */
export function unguardPrompt(text) {
  const s = String(text ?? '');
  return s.trimStart().startsWith(GUARD_LINE) ? s.trimStart().slice(GUARD_LINE.length).trimStart() : s;
}

/**
 * 사용자가 고른 명령을 AI 에게 넘길 모양으로 만듭니다.
 * Claude: 프롬프트를 "/이름 인자" 로 시작해 SDK 가 명령·스킬로 처리하게 합니다(붙인 파일 안내는 인자 뒤에).
 * Codex: 글은 똑같이 "/이름 인자"이고, 스킬은 입력 항목 { type: 'skill', name, path } 로 함께 넘깁니다.
 */
export function commandRequest(ai, item, args = '', extra = '') {
  if (!item || !validCommandName(item.name)) throw localError(t('main.ipcGuard.commandNameIsntValid'));
  const tail = [keepWords(args), String(extra || '').trim()].filter(Boolean).join('\n\n');
  if (ai === 'codex') {
    if (item.kind !== 'skill' || typeof item.path !== 'string') throw localError(t('main.aiCommands.onlySkillsSelectedCodex'));
    return { prompt: `/${item.name}${tail ? ` ${tail}` : ''}`, skills: [{ name: item.name, path: item.path }] };
  }
  // ACP 에이전트는 앱에 추가한 도구의 스킬을 스스로 모르므로 파일의 자리를 함께 넘겨요(ai/acp.mjs 가 본문을 붙임)
  return { prompt: `/${item.name}${tail ? ` ${tail}` : ''}`, skills: ai !== 'claude' && item.tool && typeof item.path === 'string' ? [{ name: item.name, path: item.path }] : [] };
}
