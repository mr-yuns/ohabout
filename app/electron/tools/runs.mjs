// 앱에 추가한 도구를 에이전트마다 알아듣는 모양으로 바꿔 실행에 실어요. 재료는 store.ready()(켜 두었고 쓸 수 있는 것)와 이음(link.bridge)이에요.
// - Claude: plugins(스킬·명령·에이전트만 담은 앱의 사본) + mcpServers(이음)
// - Codex: skills/extraRoots(스킬 폴더) + thread config 의 mcp_servers(이음)
// - ACP(그 밖의 모든 에이전트): session/new·load 의 mcpServers(이음) + 지침 글의 available_skills, "/이름"을 쓰면 그 스킬의 본문
// 싣는 실행은 부르는 쪽이 정해요: 내가 시킨 대화·흐름 작업만이고, 남의 질문에 답하는 실행·안전 실행·요약에는 싣지 않아요.
// 그 에이전트에 이미 있는 플러그인·MCP 와 이름이 같으면 그 에이전트의 것을 그대로 두고 앱의 것을 빼요.
// 에이전트에 가는 글은 영어예요(화면에 보이지 않음).
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isOwnServer, ownOf, ownServers } from './own.mjs';
import { cmdSkill } from './packs.mjs';
import { serverName } from './format.mjs';

const NONE = Object.freeze({ sig: '', packs: [], mcps: [] });
let source = null;
/** '다른 앱에서도 사용'(share.mjs)으로 내 Claude·Codex 에 등록하는 마켓플레이스의 이름. 앱 안의 실행에서는 이 마켓의 플러그인을 끄고 앱이 바로 실어요 */
export const SHARED_MARKET = 'ohabout';
const sharedIds = (app) => { try { return (source?.shared?.(app)?.plugins || []).map((n) => `${n}@${SHARED_MARKET}`); } catch { return []; } };
/** 메인이 켤 때 한 번 넣어요. { ready: () => 도구[], bridge: (tool, mcp, { cwd }) => { command, args }, shared: (app) => { plugins: 이름[], mcps: 이름[] } | null, own: (app) => own.mjs ownOf(내 Claude·Codex 의 "/" 목록에서 견줄 것), warn } */
export function setToolSource(s) { source = s || null; }
export const hasTools = () => { try { return !!source && (source.ready().length > 0 || !!source.pending?.()); } catch { return false; } };

const low = (s) => String(s || '').toLowerCase();
const oneLine = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

/** 겹치지 않는 MCP 이름: 그대로 → <도구>-<이름> → 뒤에 번호 */
function freeName(tool, name, used) {
  const tries = [name, `${tool}-${name}`];
  for (let i = 2; ; i++) {
    const n = serverName(tries.shift() || `${tool}-${name}-${i}`);
    if (!used.has(low(n))) { used.add(low(n)); return n; }
  }
}

/**
 * 이 실행에 실을 도구(순수 함수). own: 그 에이전트에 이미 있는 것 { plugins, mcps, skills: 이름, servers: own.mjs ownServers }(그 도구는 뺌) · avoid: 비켜 갈 MCP 이름
 * → [{ tool, name, mcps: [{ name, mcp }] }]
 */
export function pickTools(list, { own = {}, avoid = [] } = {}) {
  const plugins = new Set((own.plugins || []).map(low));
  const servers = new Set((own.mcps || []).flatMap((n) => [low(n), low(serverName(n))]));
  const skills = new Set((own.skills || []).map(low));
  const used = new Set([...servers, ...avoid.map(low)]);
  const names = new Set();
  const out = [];
  for (const tool of list) {
    if ([tool.name, ...(tool.dir ? tool.source?.names || [] : [])].some((n) => plugins.has(low(n))) || names.has(low(tool.name))) continue;
    if (tool.kind === 'skill' && tool.pack.skills.length && tool.pack.skills.every((s) => skills.has(low(s.name)))) continue; // 그 에이전트가 스스로 읽는 스킬
    const mcps = tool.mcps.filter((m) => !servers.has(low(m.name)) && !isOwnServer(tool, m, own.servers || [])).map((m) => ({ name: freeName(tool.name, m.name, used), mcp: m }));
    if (!tool.dir && !mcps.length) continue;
    names.add(low(tool.name));
    out.push({ tool, name: tool.name, mcps });
  }
  return out;
}

const skillsOf = (tool) => (tool.dir ? tool.pack.skills.map((s) => ({ name: `${tool.name}:${s.name}`, title: s.title || '', desc: s.desc || '', path: join(tool.dir, 'skills', s.name, 'SKILL.md') })) : []);
const commandsOf = (tool) => (tool.dir ? tool.pack.commands.map((c) => {
  const same = tool.pack.skills.some((s) => s.name === cmdSkill(c.name)); // 같은 이름의 스킬이 있으면 스킬이 그 일을 해요(packs.mjs 는 사본을 만들지 않음)
  return { name: `${tool.name}:${c.name}`, desc: c.desc || '', hint: c.hint || '', path: tool.cmds && !same ? join(tool.cmds, 'skills', cmdSkill(c.name), 'SKILL.md') : '', same };
}).filter((c) => !c.same) : []);

/** 기다리다 [멈추기]를 누르면 바로 넘어가요(멈춘 것은 부른 쪽이 봐요) */
const stoppable = (work, signal) => (!work || !signal ? work : signal.aborted ? null : new Promise((ok) => { const go = () => { signal.removeEventListener('abort', go); ok(); }; signal.addEventListener('abort', go); work.then(go, go); }));

/**
 * 실행에 실을 것. sig: 실은 것의 지문(열린 세션이 지금 도구와 같은지 견줌, 도구가 없으면 '')
 * → { sig, packs: [{ key, title, name, dir, cmds, skills, commands }], mcps: [{ name, command, args }] }
 */
export async function appTools({ cwd = '', own, avoid, only = '', signal = null } = {}) {
  if (!source) return NONE;
  await stoppable(source.settled?.(), signal);
  let picked;
  try { picked = pickTools(source.ready(), { own, avoid }); } catch (e) { source.warn?.('runs', e); return NONE; }
  const packs = only === 'mcp' ? [] : picked.filter(({ tool }) => tool.dir).map(({ tool }) => ({ key: tool.key, title: tool.title, name: tool.name, dir: tool.dir, cmds: tool.cmds, skills: skillsOf(tool), commands: commandsOf(tool) }));
  const mcps = (await Promise.all(picked.flatMap(({ tool, mcps: list }) => list.map(async ({ name, mcp }) => {
    try { return { name, ...await source.bridge(tool, mcp, { cwd }) }; } catch (e) { source.warn?.(`bridge ${tool.key}`, e); return null; }
  })))).filter(Boolean);
  if (!packs.length && !mcps.length) return NONE;
  return { sig: createHash('sha256').update(JSON.stringify([packs.map((p) => p.dir), mcps])).digest('hex').slice(0, 16), packs, mcps };
}

const dirsOf = (tools) => tools.packs.flatMap((p) => [p.dir, p.cmds]).filter(Boolean);

// ---------- Claude

/** Claude Agent SDK 옵션에 얹어요(순수). 시험 격리를 적용한 뒤에 불러요: 격리가 비운 plugins·skills 에도 앱의 것은 실려요 */
export function withClaudeTools(options, tools) {
  const off = sharedIds('claude');
  if (off.length) options = { ...options, settings: { ...(options.settings || {}), enabledPlugins: { ...(options.settings?.enabledPlugins || {}), ...Object.fromEntries(off.map((id) => [id, false])) } } };
  if (!tools?.sig) return options;
  const out = { ...options };
  if (tools.packs.length) {
    out.plugins = [...(options.plugins || []), ...tools.packs.map((p) => ({ type: 'local', path: p.dir }))];
    if (Array.isArray(options.skills)) out.skills = [...options.skills, ...tools.packs.flatMap((p) => [...p.skills, ...p.commands].map((s) => s.name))];
    // 스킬이 가리키는 제 폴더의 파일은 묻지 않고 읽게(고치기·실행은 평소대로 물음)
    const perm = options.settings?.permissions || {};
    out.settings = { ...(options.settings || {}), permissions: { ...perm, allow: [...(perm.allow || []), ...tools.packs.map((p) => `Read(/${p.dir}/**)`)] } };
  }
  // 비밀값이 없는 이음뿐이면 어느 판의 Claude Code 나 받는 방식(argv)으로 넘겨요. 기본 방식은 옛 판이 받지 못해요
  if (tools.mcps.length && !Object.keys(options.mcpServers || {}).length) out.mcpServersDelivery = 'argv';
  if (tools.mcps.length) out.mcpServers = { ...(options.mcpServers || {}), ...Object.fromEntries(tools.mcps.map((m) => [m.name, { type: 'stdio', command: m.command, args: m.args }])) };
  return out;
}

// ---------- Codex

/** thread config 의 mcp_servers 모양. 처음 띄우는 데 오래 걸리는 서버(npx 등)가 있어 넉넉히 기다려요 */
export const codexServers = (tools) => Object.fromEntries((tools?.mcps || []).map((m) => [m.name, { command: m.command, args: m.args, startup_timeout_sec: 60, tool_timeout_sec: 600 }]));
/** skills/extraRoots/set 에 넣을 스킬 폴더들 */
export const codexRoots = (tools) => (tools?.packs || []).flatMap((p) => [...(p.skills.length ? [join(p.dir, 'skills')] : []), ...(p.cmds ? [join(p.cmds, 'skills')] : [])]);
/**
 * 도구마다 묻는 방식(default_tools_approval_mode, 0.180 실측). 정하지 않으면 도구가 스스로 '해롭지 않다'고 적은 것은 쓰는 도구라도 묻지 않고 돌아요.
 * writes: 읽기 전용이라고 적은 도구만 묻지 않아요(읽기 전용 = "읽기만 하고, 고칠 때 물어요"). 묻지 않기를 고른 대화는 어느 값이든 묻지 않아요.
 * 이 값을 받는 것을 확인한 판(0.177)부터만 넣어요: 모르는 값이 있으면 Codex 가 대화를 열지 않아요.
 */
const asksWrites = (version) => { const [major, minor] = String(version || '').split('.').map(Number); return major > 0 || minor >= 177; };
const asking = (servers, mode) => (mode ? Object.fromEntries(Object.entries(servers).map(([k, v]) => [k, { ...v, default_tools_approval_mode: mode }])) : servers);
/** thread/start·resume 옵션에 얹어요(순수). version: 도는 Codex 의 판 */
export function withCodexTools(options, tools, { version = '' } = {}) {
  const off = sharedIds('codex');
  if (off.length) options = { ...options, config: { ...(options.config || {}), plugins: { ...(options.config?.plugins || {}), ...Object.fromEntries(off.map((id) => [id, { enabled: false }])) } } };
  if (!tools?.mcps.length) return options;
  return { ...options, config: { ...(options.config || {}), mcp_servers: { ...(options.config?.mcp_servers || {}), ...asking(codexServers(tools), asksWrites(version) ? 'writes' : '') } } };
}
/** Codex 설정(config/read)에 이미 있는 것. 꺼 둔 MCP 는 쓰지 않는 것이라 도구는 싣되, 설정이 섞이지 않게 이름을 비켜 가요 */
export function codexOwn(config = {}, skills = []) {
  const servers = Object.entries(config?.mcp_servers || {});
  return {
    own: { plugins: Object.entries(config?.plugins || {}).filter(([k, v]) => v?.enabled !== false && !k.endsWith(`@${SHARED_MARKET}`)).map(([k]) => k.split('@')[0]), mcps: servers.filter(([, v]) => v?.enabled !== false).map(([k]) => k), skills, servers: ownServers(config?.mcp_servers) },
    avoid: servers.filter(([, v]) => v?.enabled === false).map(([k]) => k),
  };
}

// ---------- ACP

export const acpServers = (tools) => (tools?.mcps || []).map((m) => ({ name: m.name, command: m.command, args: m.args, env: [] }));

/** 세션을 열기 앞의 자리와, 에이전트가 앱의 도구 목록을 받아 갈 때까지 기다리기(link.mjs heard) */
export const toolMarks = (servers) => source?.marks?.(servers.map((s) => s.args.at(-1))) || [];
export const toolsHeard = async (marks, signal) => { if (marks.length) await source?.heard?.(marks, { signal }); };

/** 그 에이전트가 스스로 싣는 것(own.mjs) */
export const acpOwn = ownOf;

const xml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
/** 대화 도중 앱의 MCP 가 바뀐 것을 에이전트에 알리는 글(바뀌지 않았으면 ''). 앞에서 "그 도구는 없다"고 답한 대화는 다시 이어도 목록을 보지 않고 없다고 해서요(Kiro 실측) */
export function acpToolNews(had, now) {
  const more = now.filter((n) => !had.includes(n)), less = had.filter((n) => !now.includes(n));
  if (!more.length && !less.length) return '';
  return ['The person changed the MCP servers of this session. Earlier statements about which tools exist are out of date; check your current tool list.',
    more.length ? `Now connected: ${more.join(', ')}.` : '', less.length ? `Disconnected: ${less.join(', ')}.` : ''].filter(Boolean).join(' ');
}
/** 쓸 수 있는 스킬을 알리는 글(Agent Skills 의 available_skills 모양). 스킬이 없으면 '' */
export function acpSkillText(tools) {
  const rows = (tools?.packs || []).flatMap((p) => [...p.skills, ...p.commands]).filter((s) => s.path).slice(0, 300);
  if (!rows.length) return '';
  return [
    'The skills below are available. When a task matches a skill\'s description, or the person names it as /name, read the file at its location first and follow it. Relative paths inside a skill are relative to that file\'s folder.',
    '<available_skills>',
    ...rows.map((s) => `<skill><name>${xml(s.name)}</name><description>${xml(oneLine(s.desc || s.title, 400))}</description><location>${xml(s.path)}</location></skill>`),
    '</available_skills>',
  ].join('\n');
}
export const NO_SKILLS = 'The skills listed earlier are no longer available. Do not use them.';
const BODY_MAX = 200e3;
/** 내가 "/이름"으로 부른 스킬의 본문. skills: [{ name, path }]. 지금 실은 도구의 것만 읽어요 */
export function acpSkillBodies(tools, skills = [], read = (p) => readFileSync(p, 'utf8')) {
  const known = new Set((tools?.packs || []).flatMap((p) => [...p.skills, ...p.commands].map((s) => s.path)).filter(Boolean));
  return skills.filter((s) => known.has(s?.path)).flatMap((s) => {
    try { return [`The person called the skill ${s.name}. Follow it for this request.\n<skill name="${s.name}" location="${s.path}">\n${read(s.path).slice(0, BODY_MAX)}\n</skill>`]; } catch { return []; }
  }).join('\n\n');
}
/** 스킬 폴더 안을 읽기만 하는 요청인지 보는 함수(묻지 않고 허락). paths: 그 요청이 다루는 실제 경로들 */
export function toolReads(tools) {
  const dirs = dirsOf(tools || NONE).map((d) => { try { return `${realpathSync(d)}/`; } catch { return `${d}/`; } });
  return (paths) => dirs.length > 0 && paths.length > 0 && paths.every((p) => typeof p === 'string' && !p.split('/').includes('..') && dirs.some((d) => p.startsWith(d)));
}
export const toolDirs = (tools) => dirsOf(tools || NONE);

/** 주인 방식 서비스 봇에 실을 MCP 정의(serviceBots/ownerMcp.mjs 의 것에 더함). 스킬은 싣지 않아요. mine: 내 Claude·Codex 의 정의.
 * Codex 는 도구 스스로의 표시와 상관없이 모두 승인 요청으로 오게 해요(prompt): 묻거나 허락하는 것은 실행부가 고른 승인 방식대로 정해요. */
export async function withBotTools(platform, mine, { cwd = '', signal = null } = {}) {
  if (!hasTools()) return mine;
  const kit = await appTools({ cwd, signal, own: { mcps: Object.keys(mine || {}), servers: ownServers(mine) }, only: 'mcp' });
  if (!kit.mcps.length) return mine;
  return { ...(mine || {}), ...(platform === 'codex' ? asking(codexServers(kit), 'prompt') : Object.fromEntries(kit.mcps.map((m) => [m.name, { type: 'stdio', command: m.command, args: m.args }]))) };
}
/** 봇 대화의 "/" 목록에 보일 앱의 MCP 줄. mine: 내 MCP 의 정의(withBotTools 와 같은 견줌) */
export function botToolItems(mine = {}) {
  if (!source) return [];
  try {
    return pickTools(source.ready(), { own: { mcps: Object.keys(mine || {}), servers: ownServers(mine) } }).flatMap(({ tool, mcps }) => mcps.map(({ name }) => ({ group: 'mcp', kind: 'server', name, title: mcps.length === 1 ? tool.title : `${tool.title} · ${name}`, desc: oneLine(tool.desc, 160), tool: { key: tool.key, title: tool.title } })));
  } catch (e) { source.warn?.('slash', e); return []; }
}

// ---------- "/" 목록

/** 앱의 도구 줄(순수 함수). 모든 플랫폼에서 이름이 같아요. ai: 고른 것을 넘기는 방식만 달라요(Claude 는 글 그대로, 나머지는 파일과 함께) */
export function toolSlashItems(ai, picked) {
  const out = [];
  for (const { tool, name, mcps } of picked) {
    const mark = { key: tool.key, title: tool.title };
    const skills = skillsOf(tool), commands = commandsOf(tool);
    // 도구 줄: 글에 "/이름"으로 적어 그 도구를 쓰게 해요. 스킬 하나뿐인 것은 스킬 줄이 곧 그 도구예요
    if (mcps.length || skills.length + commands.length > 1) out.push({ group: 'tool', kind: 'server', name: mcps.length === 1 ? mcps[0].name : name, desc: oneLine(tool.desc, 160), title: tool.title, tool: mark });
    const row = (s, group) => ({ group, kind: ai === 'claude' ? 'command' : 'skill', name: s.name, ...(s.title ? { title: s.title } : {}), desc: oneLine(s.desc, 160), hint: oneLine(s.hint, 80), aliases: [], ...(ai !== 'claude' && s.path ? { path: s.path } : {}), tool: mark });
    out.push(...skills.map((s) => row(s, 'skill')), ...commands.map((c) => row(c, 'command')));
  }
  return out;
}
/** 플랫폼이 준 목록에서 이미 있는 플러그인·MCP 의 이름 */
export function listOwn(items) {
  const out = { plugins: [], mcps: [] };
  for (const i of items) {
    const plug = i.kind === 'server' ? /^plugin:([^:]+):/.exec(i.name)?.[1] : /^([^:]+):/.exec(i.name)?.[1];
    if (plug) out.plugins.push(plug); else if (i.kind === 'server') out.mcps.push(i.name);
  }
  return out;
}
/** 플랫폼의 목록에 앱의 도구를 더해요. 이름이 같은 줄은 플랫폼의 것만 남겨요. items 가 null(읽지 못함)이면 null 그대로 */
export function withToolItems(ai, items, { own, avoid } = {}) {
  if (!source || !Array.isArray(items)) return items;
  const off = new Set((ai === 'claude' || ai === 'codex' ? sharedIds(ai) : []).map((id) => low(id.split('@')[0])));
  const offMcps = new Set(off.size && ai === 'codex' ? source.shared(ai).mcps.map(low) : []); // Codex 는 플러그인의 MCP 를 앞말 없이 알려요
  if (off.size) items = items.filter((i) => { const plug = /^(?:plugin:)?([^:]+):/.exec(i.name)?.[1]; return plug ? !off.has(low(plug)) : !(i.kind === 'server' && offMcps.has(low(i.name))); }); // 등록해 둔 것 대신 앱의 줄을 보여요
  let mine;
  try {
    const { skills, servers } = own ? {} : source.own?.(ai) || {}; // 목록에는 이름만 와서, 이름이 다른 같은 서버는 설정에서 견줘요
    mine = toolSlashItems(ai, pickTools(source.ready(), { own: own || { ...listOwn(items), skills, servers }, avoid }));
  } catch (e) { source.warn?.('slash', e); return items; }
  const had = new Set(items.map((i) => i.name));
  return [...mine.filter((i) => !had.has(i.name)), ...items];
}
