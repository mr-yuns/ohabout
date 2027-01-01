// 도구 꾸러미와 마켓 목록을 한 모양으로 읽어요(순수 함수만: 파일·네트워크를 만지지 않음).
//   꾸러미: 뿌리 plugin.json(Agent Plugins 1.0·1.1) · .claude-plugin/plugin.json · .codex-plugin/plugin.json · 표시 파일이 없는 스킬 폴더
//   마켓:   .claude-plugin/marketplace.json · .agents/plugins/marketplace.json · MCP Registry 의 서버
// 파일은 부르는 쪽이 { files: 보통 파일의 경로들, text(경로): 글|null } 로 줘요. files 에 링크는 넣지 않으므로(git 은 mode, 폴더는 lstat)
// 링크를 지나 밖으로 나가는 길은 여기서 볼 수 없는 경로가 돼요. 경로 글은 cleanRel 이 꾸러미 안으로만 풀어요.
// 훅·.app.json(ChatGPT 전용 연결)·LSP 는 싣지 않아요. 스킬·MCP·명령이 하나도 없으면 usable 이 false 예요.

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 400) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max) : '');
const line = (v, max) => str(v, max * 2).replace(/\s+/g, ' ').slice(0, max);
const strMap = (v) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => ['string', 'number', 'boolean'].includes(typeof x)).map(([k, x]) => [k, String(x)])) : {});

export const MARKET_FILES = ['.claude-plugin/marketplace.json', '.agents/plugins/marketplace.json'];
export const MANIFESTS = ['plugin.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json'];
const MCP_FILES = ['.mcp.json', 'mcp.json'];
export const CATEGORIES = ['dev', 'design', 'productivity', 'chat', 'data', 'security', 'other'];

export function parseJson(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; }
}

/** 이름: 목록에서 같은 것을 알아보는 열쇠. 소문자 */
export const keyOf = (name) => String(name || '').trim().toLowerCase();
/** 꾸러미·서버 이름으로 쓸 수 있는 글자만(에이전트의 도구 이름 mcp__<서버>__<도구> 규칙) */
export const safeName = (name) => String(name || '').normalize('NFC').replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[-_.]+|[-_.]+$/g, '').slice(0, 64);
export const serverName = (name) => String(name || '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'mcp';
/** linear-issues → Linear Issues(표시 이름이 없을 때) */
const BRANDS = { github: 'GitHub', gitlab: 'GitLab', openai: 'OpenAI', youtube: 'YouTube', paypal: 'PayPal', hubspot: 'HubSpot', clickup: 'ClickUp', mongodb: 'MongoDB', postgresql: 'PostgreSQL', graphql: 'GraphQL', wordpress: 'WordPress', linkedin: 'LinkedIn', devtools: 'DevTools' };
export const titleOf = (name) => String(name || '').split('/').pop().split(/[-_\s]+/).filter(Boolean).map((w) => (/^(mcp|ai|api|sdk|cli|ui|sql|aws|gcp|pdf|io|qa|ux)$/i.test(w) ? w.toUpperCase() : (Object.hasOwn(BRANDS, w.toLowerCase()) && BRANDS[w.toLowerCase()]) || w[0].toUpperCase() + w.slice(1))).join(' ').slice(0, 80);

/** 꾸러미 안의 경로로만 풀어요. 밖으로 나가거나 절대 경로·이상한 글자면 null. '' 는 꾸러미의 뿌리 */
export function cleanRel(rel, base = '') {
  if (typeof rel !== 'string' || rel.length > 1000 || /[\0\r\n\\]/.test(rel) || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.startsWith('~')) return null;
  const out = base ? base.split('/').filter(Boolean) : [];
  const floor = out.length;
  for (const part of rel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (out.length <= floor) return null; out.pop(); continue; }
    out.push(part);
  }
  if (out.some((p) => p.toLowerCase() === '.git')) return null;
  return out.join('/');
}
const under = (dir, file) => !dir || file.startsWith(`${dir}/`);

const CATEGORY_WORDS = [
  ['security', /secur|vulnerab|compliance|auth\b/], ['design', /design|creativ|image|media|art\b|video/], ['chat', /chat|communicat|messag|email|mail|social/],
  ['data', /data|analytic|warehouse|sql|bi\b|storage/], ['productivity', /productiv|project|office|document|business|operation|finance|learn|educat|note|calendar|sales|marketing|support|crm|legal|hr\b/],
  ['dev', /develop|code|coding|engineer|deploy|test|monitor|devops|infra|migration|automation|git|debug|cloud|software/],
];
/** 마켓마다 다른 분류 글 → 앱의 분류 */
export function categoryOf(...words) {
  for (const w of words) {
    const s = line(w, 80).toLowerCase();
    if (!s) continue;
    const hit = CATEGORY_WORDS.find(([, re]) => re.test(s));
    if (hit) return hit[0];
  }
  return 'other';
}

// ---------- 머리글(SKILL.md·명령·에이전트의 --- 사이)

const unquote = (s) => {
  const v = s.trim();
  if (v.startsWith('"')) { try { return JSON.parse(v.slice(0, v.lastIndexOf('"') + 1)); } catch { return v.replace(/^"|"$/g, ''); } }
  if (v.startsWith("'")) return v.slice(1, v.lastIndexOf("'") > 0 ? v.lastIndexOf("'") : undefined).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, '');
};

/** 머리글의 맨 위 글 값만 읽어요(여러 줄 | > 와 들여쓴 이어 쓰기 포함). → { data, body, raw: 머리글 줄들|null } */
export function frontMatter(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { data: {}, body: src, raw: null };
  const lines = m[1].split('\n');
  const data = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):(?:[ \t]+(.*)|[ \t]*)$/.exec(lines[i]);
    if (!kv) continue;
    const more = [];
    while (i + 1 < lines.length && (/^[ \t]+/.test(lines[i + 1]) || !lines[i + 1].trim())) more.push(lines[++i]);
    const head = (kv[2] || '').trim();
    if (/^[|>][+-]?\d*$/.test(head)) {
      const pad = Math.min(...more.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)[0].length), 99);
      const rows = more.map((l) => l.slice(pad));
      data[kv[1]] = (head[0] === '|' ? rows.join('\n') : rows.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ')).trim();
    } else if (head) data[kv[1]] = String(unquote([head, ...more.map((l) => l.trim()).filter(Boolean)].join(' ')));
  }
  return { data, body: src.slice(m[0].length), raw: lines };
}

/** 머리글에서 훅 구획을 빼요(꾸러미의 훅은 싣지 않음). 바뀐 것이 없으면 받은 글 그대로 */
export function withoutHooks(text) {
  const { body, raw } = frontMatter(text);
  if (!raw || !raw.some((l) => /^["']?hooks["']?[ \t]*:/.test(l))) return String(text ?? '');
  const kept = [];
  let skip = false;
  for (const l of raw) {
    if (/^\S/.test(l)) skip = /^["']?hooks["']?[ \t]*:/.test(l);
    if (!skip) kept.push(l);
  }
  return `---\n${kept.join('\n')}\n---\n${body}`;
}

// ---------- MCP 정의

const ROOT_VARS = new Set(['CLAUDE_PLUGIN_ROOT', 'PLUGIN_ROOT', 'CODEX_PLUGIN_ROOT', 'CURSOR_PLUGIN_ROOT', 'extensionPath']);
const DATA_VARS = new Set(['PLUGIN_DATA', 'CLAUDE_PLUGIN_DATA', 'CODEX_PLUGIN_DATA']);
const KNOWN_VARS = new Set(['HOME', 'USER', 'LOGNAME', 'PATH', 'PWD', 'TMPDIR', 'SHELL', 'LANG', 'CLAUDE_PROJECT_DIR', 'PROJECT_DIR', 'workspaceFolder']); // 앱이 이음을 띄울 때 채워요
const VAR = /\$\{((?:user_config\.)?[A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g; // user_config.<이름>: Claude 꾸러미가 물어보는 값(plugin.json 의 userConfig)
const SECRET = /key|token|secret|passw|passphrase|(?:^|[_-])(?:pass|pwd|pat|sid|dsn)(?:$|[_-])|credential|auth(?!ors?(?:[_-]|$))|bearer|private|cookie|signature/i;
/** 이름만 보고 비밀값으로 다룰지 */
export const secretName = (k) => SECRET.test(String(k || ''));
// 꾸러미·패키지의 이름과 경로(낱말과 짧은 판 번호를 . _ / - 로 이은 것)는 길어도 비밀값이 아니에요
const WORDS = /^[a-z]{1,16}\d{0,3}(?:[._/-](?:[a-z]{1,16}\d{0,3}|v?\d{1,4}))*$/i;
/** 값만 보고 비밀값으로 다룰지: 주소 속 비밀번호, 알려진 열쇠의 앞말, 길고 뜻 없는 글자 */
export const looksSecret = (v) => typeof v === 'string' && (/:\/\/[^/\s:@]*:[^@\s]+@/.test(v) || /(?:^|[^\w-])(?:sk|pk|rk|gh[pousr]|github_pat|glpat|xox[a-z]|hf|npm|lin_api|AIza|AKIA)[_-]?[\w-]{12,}/.test(v) || (/^[\w.+/=~-]{24,}$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v) && !/^[./~]|\.\w{1,5}$/.test(v) && !WORDS.test(v)));
/** 앱이 스스로 채우는 이름이라 넣은 값의 칸 이름으로 쓸 수 없는 것 */
export const reservedVar = (k) => ROOT_VARS.has(k) || DATA_VARS.has(k) || KNOWN_VARS.has(k);

/** 글 안의 ${이름}·${이름:-기본값} 을 깊이까지 바꿔요. vars 에 없으면 기본값, 그것도 없으면 그대로 */
export function fill(v, vars) {
  if (typeof v === 'string') return v.replace(VAR, (m, k, d) => (Object.hasOwn(vars, k) && vars[k] !== '' ? vars[k] : d !== undefined ? d : m));
  if (Array.isArray(v)) return v.map((x) => fill(x, vars));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)]));
  return v;
}
/** 꾸러미 폴더와 자료 폴더의 이름들을 진짜 경로로 */
export const rootVars = (root, data) => Object.fromEntries([...[...ROOT_VARS].map((k) => [k, root]), ...[...DATA_VARS].map((k) => [k, data])]);

const labelOf = (key) => { const s = String(key).replace(/[_-]+/g, ' ').trim(); return s === s.toUpperCase() ? (s[0] + s.slice(1).toLowerCase()).replace(/\b(api|url|id|ai|sql|aws)\b/gi, (w) => w.toUpperCase()).replace(/\b(github|gitlab|openai)\b/gi, (w) => BRANDS[w.toLowerCase()]) : s; };
const need = (key, o = {}) => ({ key, label: line(o.label, 80) || labelOf(key), secret: o.secret ?? SECRET.test(key), hint: line(o.hint, 300), value: str(o.value, 2000), required: o.required !== false });

/** 정의 안에서 사람이 넣어야 하는 값 */
export function needsOf(def) {
  const out = new Map();
  const walk = (v) => {
    if (typeof v === 'string') for (const [, k, d] of v.matchAll(VAR)) {
      if (ROOT_VARS.has(k) || DATA_VARS.has(k) || KNOWN_VARS.has(k)) continue;
      const cur = out.get(k);
      if (!cur || (cur.required && d !== undefined)) out.set(k, need(k, { required: d === undefined, value: SECRET.test(k) ? '' : d }));
    }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) Object.values(v).forEach(walk);
  };
  walk(isObj(def) ? { ...def, helper: '' } : def); // 머리글을 만드는 명령 속의 ${…} 는 셸의 것이에요
  return [...out.values()];
}

/** 채운 뒤 실제로 이어질 곳(출처). 주소로 풀리지 않으면 적힌 글 그대로 */
export const originOf = (url, vars = {}) => { const s = String(fill(url || '', vars)); try { return new URL(s).origin; } catch { return s; } };

const httpUrl = (u) => { try { const x = new URL(u.replace(VAR, 'x')); return /^https?:$/.test(x.protocol) && !x.username && !x.password; } catch { return false; } };

/** 머리글 명령이 꾸러미의 파일을 쓰는지(플러그인 폴더 변수나 ./ 로 시작하는 경로) */
export const helperNeedsFiles = (cmd) => !!cmd && /\$\{?\w*PLUGIN_ROOT\b|(^|[\s'"])\.{1,2}\//.test(cmd);
/** 머리글을 만드는 명령: Claude 의 headersHelper, Codex 의 http_headers_helper(…_env_vars 가 함께 있으면 셸 글이 아니라 실행 파일의 경로) */
function helperOf(raw) {
  const s = [raw.headersHelper, raw.http_headers_helper].find((v) => typeof v === 'string' && v.trim() && v.length < 20000 && !v.includes('\0'))?.trim() || '';
  return s && s !== raw.headersHelper?.trim?.() && Array.isArray(raw.http_headers_helper_env_vars) ? `'${s.replaceAll("'", "'\\''")}'` : s;
}
/** MCP 서버 정의 하나 → { type:'stdio', command, args, env, cwd } | { type:'http'|'sse', url, headers, helper? } | null(모르는 모양·꺼 둔 것). helper: 머리글을 만드는 명령(helper.mjs) */
export function mcpDef(raw) {
  if (!isObj(raw) || raw.enabled === false || raw.disabled === true) return null;
  const url = [raw.url, raw.httpUrl, raw.serverUrl].find((u) => typeof u === 'string' && u.trim());
  if (url) {
    if (!httpUrl(url.trim())) return null;
    const headers = { ...strMap(raw.headers), ...strMap(raw.http_headers) };
    for (const [h, name] of Object.entries(strMap(raw.env_http_headers))) headers[h] = `\${${name}}`;
    if (typeof raw.bearer_token_env_var === 'string' && /^\w+$/.test(raw.bearer_token_env_var)) headers.Authorization = `Bearer \${${raw.bearer_token_env_var}}`;
    const helper = helperOf(raw);
    return { type: String(raw.type || raw.transport || '').toLowerCase() === 'sse' ? 'sse' : 'http', url: url.trim(), headers, ...(helper ? { helper } : {}) };
  }
  if (Array.isArray(raw.command) && raw.command.length && raw.command.every((x) => typeof x === 'string')) raw = { ...raw, command: raw.command[0], args: [...raw.command.slice(1), ...(Array.isArray(raw.args) ? raw.args : [])] };
  if (typeof raw.command !== 'string' || !raw.command.trim() || /[\0\n]/.test(raw.command)) return null;
  if (raw.args != null && !(Array.isArray(raw.args) && raw.args.every((a) => ['string', 'number'].includes(typeof a)))) return null;
  return { type: 'stdio', command: raw.command.trim(), args: (raw.args || []).map(String), env: strMap(raw.env), cwd: typeof raw.cwd === 'string' ? raw.cwd : '' };
}
/** { 이름: 정의 } · { mcpServers: … } · { mcp_servers: … } → [{ name, def }] */
export function mcpList(raw) {
  const table = isObj(raw?.mcpServers) ? raw.mcpServers : isObj(raw?.mcp_servers) ? raw.mcp_servers : isObj(raw?.servers) ? raw.servers : raw;
  if (!isObj(table)) return [];
  return Object.entries(table).flatMap(([name, d]) => { const def = mcpDef(d); return def && /^[^\0\n\r]{1,120}$/.test(name) ? [{ name, def }] : []; });
}

// ---------- 꾸러미

const inRoot = (root, rel) => (root ? `${root}/${rel}` : rel);
const pathList = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/** root 꾸러미를 목록에 올리는 데 읽어야 하는 파일(표시 파일과 MCP 정의). 표시 파일이 가리키는 다른 MCP 파일은 moreFiles 로 */
export function manifestFiles(files, root = '') {
  const set = files instanceof Set ? files : new Set(files);
  return [...MANIFESTS, ...MCP_FILES].map((f) => inRoot(root, f)).filter((f) => set.has(f));
}
/** 표시 파일을 읽은 뒤에야 알 수 있는 MCP 정의 파일 */
export function moreFiles({ files, text, root = '' }) {
  const set = files instanceof Set ? files : new Set(files);
  return MANIFESTS.flatMap((m) => pathList(parseJson(text(inRoot(root, m)))?.mcpServers)).map((p) => cleanRel(p)).filter((p) => p && set.has(inRoot(root, p))).map((p) => inRoot(root, p));
}

/**
 * 꾸러미 하나를 읽어요. root: 꾸러미의 자리(파일 목록 안의 경로), entry: 마켓 목록에 적힌 것(parseMarket 의 plugins 한 줄).
 * text 가 null 을 주는 SKILL.md 는 폴더 이름만 써요(목록을 만들 때 모두 받지 않게).
 */
export function readPack({ files, text, root = '', entry = null, fallbackName = '' }) {
  const all = files instanceof Set ? files : new Set(files);
  const own = [...all].filter((f) => under(root, f)).map((f) => (root ? f.slice(root.length + 1) : f));
  const has = new Set(own);
  const read = (rel) => (has.has(rel) ? text(inRoot(root, rel)) : null);
  const manifests = MANIFESTS.flatMap((rel) => {
    const json = parseJson(read(rel));
    if (!isObj(json) || (rel === 'plugin.json' && !(typeof json.name === 'string'))) return [];
    return [{ rel, json }];
  });
  const extra = isObj(entry?.inline) ? entry.inline : {};
  // 목록이 strict:false 면 표시 파일 없이 목록이 곧 표시 파일이에요. 아니어도 목록에 적힌 스킬·MCP 는 더해져요
  const jsons = [...manifests.map((m) => m.json), extra];
  const first = (pick, max = 400) => { for (const j of jsons) { const v = line(pick(j), max); if (v) return v; } return ''; };
  const ui = manifests.map((m) => m.json.interface).filter(isObj);
  const uiText = (k, max) => { for (const u of ui) { const v = str(u[k], max); if (v) return v; } return ''; };
  const name = safeName(first((j) => j.name, 80) || entry?.name || fallbackName);

  // 스킬: 기본 폴더(skills/) + 적힌 폴더. 적힌 것이 SKILL.md 가 든 폴더면 그것 하나, 아니면 그 아래 폴더들. 아무것도 없고 뿌리에 SKILL.md 가 있으면 그것
  const skillDirs = new Set();
  const addSkills = (dir) => {
    if (dir === null) return;
    const md = dir ? `${dir}/SKILL.md` : 'SKILL.md';
    if (has.has(md)) { skillDirs.add(dir); return; }
    for (const f of own) if (under(dir, f) && f.endsWith('/SKILL.md')) skillDirs.add(f.slice(0, -'/SKILL.md'.length));
  };
  for (const j of jsons) for (const p of pathList(j.skills)) addSkills(cleanRel(p));
  if (own.some((f) => f.startsWith('skills/'))) addSkills('skills');
  if (!skillDirs.size && !manifests.length && !entry) { for (const d of ['.claude/skills', '.agents/skills', '']) if (!skillDirs.size) addSkills(d); } else if (!skillDirs.size && has.has('SKILL.md')) skillDirs.add('');
  // 스킬 폴더 안의 스킬(견본 등)은 따로 세지 않아요
  const tops = [...skillDirs].filter((d) => ![...skillDirs].some((o) => o !== d && under(o, d) && (o !== '' || d === ''))).sort();
  const skills = [];
  for (const dir of tops) {
    const { data } = frontMatter(read(dir ? `${dir}/SKILL.md` : 'SKILL.md') ?? '');
    const n = safeName(data.name || dir.split('/').pop() || name);
    if (n && !skills.some((s) => s.name === n)) skills.push({ name: n, title: line(data.metadata?.title, 80), desc: line(data.description, 600), dir });
  }

  const docs = (kind, folder) => {
    const found = new Map();
    const add = (f, base) => { const n = f.slice(base ? base.length + 1 : 0).replace(/\.md$/, '').split('/').map(safeName).filter(Boolean).join(':'); if (n && !/^readme$/i.test(n) && !found.has(n)) found.set(n, f); };
    for (const p of [folder, ...jsons.flatMap((j) => pathList(j[kind]))]) {
      const dir = cleanRel(p);
      if (dir === null) continue;
      if (dir.endsWith('.md')) { if (has.has(dir)) add(dir, dir.split('/').slice(0, -1).join('/')); continue; }
      if (dir) for (const f of own) if (under(dir, f) && f.endsWith('.md')) add(f, dir);
    }
    return [...found].map(([n, path]) => { const { data } = frontMatter(read(path) ?? ''); return { name: n, desc: line(data.description, 600), hint: line(data['argument-hint'], 120), path }; });
  };
  const commands = docs('commands', 'commands');
  const agents = docs('agents', 'agents');

  // MCP: 표시 파일에 적힌 것(표·파일·배열), 없으면 기본 파일. 형식마다 같은 서버를 적어 두므로 먼저 나온 이름이 이겨요
  const mcps = [];
  const addMcps = (raw) => { for (const m of mcpList(raw)) if (!mcps.some((x) => keyOf(x.name) === keyOf(m.name))) mcps.push(m); };
  for (const j of jsons) {
    const spec = j.mcpServers;
    for (const s of Array.isArray(spec) ? spec : spec === undefined ? [] : [spec]) {
      if (isObj(s)) addMcps(s);
      else if (typeof s === 'string') { const rel = cleanRel(s); if (rel) addMcps(parseJson(read(rel))); }
    }
  }
  if (!mcps.length) for (const f of MCP_FILES) { if (!mcps.length) addMcps(parseJson(read(f))); }

  const author = ((v) => line(isObj(v) ? v.name : v, 80))(jsons.map((j) => j.author).find(Boolean) ?? entry?.author);
  const logo = [...ui.flatMap((u) => [u.logo, u.composerIcon, u.icon]), ...jsons.flatMap((j) => [j.icon, j.logo])]
    .map((p) => (typeof p === 'string' && !/^[a-z]+:/i.test(p) ? cleanRel(p) : null)).find((p) => p && has.has(p) && IMAGE.test(p))
    || ['assets/icon.png', 'assets/logo.png', 'assets/icon.svg', 'assets/logo.svg', 'icon.png', 'logo.png', 'icon.svg', 'logo.svg'].find((p) => has.has(p)) || '';
  const needs = [];
  for (const m of mcps) for (const n of needsOf(m.def)) if (!needs.some((x) => x.key === n.key)) needs.push(n);
  // Claude 꾸러미가 물어보는 값의 이름·설명·기본값
  for (const n of needs) {
    const c = n.key.startsWith('user_config.') ? jsons.map((j) => j.userConfig?.[n.key.slice(12)]).find(isObj) : null;
    if (c) Object.assign(n, need(n.key, { label: c.title || labelOf(n.key.slice(12)), secret: c.sensitive === true || (c.sensitive === undefined && SECRET.test(n.key)), hint: c.description, value: c.sensitive ? '' : ['string', 'number', 'boolean'].includes(typeof c.default) ? String(c.default) : '', required: c.required !== false && c.default === undefined }));
  }
  return {
    name, title: uiText('displayName', 80) || first((j) => j.displayName, 80) || line(entry?.title, 80) || titleOf(name),
    desc: uiText('shortDescription', 300) || first((j) => j.description, 300) || line(entry?.desc, 300) || skills[0]?.desc || '',
    long: uiText('longDescription', 4000) || str(jsons.map((j) => j.description).find((d) => typeof d === 'string') || entry?.desc, 4000),
    version: first((j) => j.version, 40) || line(entry?.version, 40), license: first((j) => (isObj(j.license) ? j.license.type : j.license), 60),
    author: author || uiText('developerName', 80), website: webUrl(uiText('websiteURL', 500)) || webUrl(first((j) => j.homepage, 500)) || webUrl(entry?.homepage) || webUrl(first((j) => (isObj(j.repository) ? j.repository.url : j.repository), 500)),
    category: categoryOf(uiText('category', 80), entry?.category, ...jsons.map((j) => (Array.isArray(j.keywords) ? j.keywords.join(' ') : ''))),
    prompts: ui.flatMap((u) => pathList(u.defaultPrompt)).map((p) => line(p, 200)).filter(Boolean).slice(0, 6), logo,
    skills, commands, agents, mcps, needs, manifests: manifests.map((m) => m.rel), usable: !!(skills.length || commands.length || mcps.length),
  };
}
export const IMAGE = /\.(png|jpe?g|webp|gif|svg)$/i;
export const webUrl = (u) => { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch { return ''; } };

// ---------- 마켓 목록

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const REF = /^(?!-)(?!.*\.\.)[\w][\w./@+-]{0,200}$/;
/** git 에 넘겨도 되는 가지·태그 이름인지(옵션처럼 - 로 시작하는 글은 안 됨) */
export const goodRef = (ref) => REF.test(String(ref || ''));
/** 받을 수 있는 Git 주소: https·ssh·git@호스트:경로. 로그인 정보가 든 주소와 옵션처럼 읽히는 글은 받지 않아요 → 고친 주소 | '' */
export function gitUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500 || /[\s\0\\'"`$<>|;]/.test(s) || s.startsWith('-')) return '';
  const scp = /^([\w.-]+)@([\w.-]+):(?!\/\/)([\w./~+-]+)$/.exec(s);
  if (scp) return scp[2].startsWith('-') || scp[3].startsWith('-') ? '' : s;
  let u;
  try { u = new URL(s); } catch { return ''; }
  if (!['https:', 'ssh:'].includes(u.protocol) || u.password || (u.protocol === 'https:' && u.username) || !u.hostname || u.hostname.startsWith('-') || u.search || u.pathname.length < 2) return '';
  u.hash = '';
  return u.href.replace(/\/+$/, '');
}
/** 같은 저장소인지 견줄 글(.git·대소문자·ssh 와 https 를 같게) */
export const repoId = (url) => String(url || '').replace(/^ssh:\/\/(?:[^@/]+@)?/, '').replace(/^https:\/\//, '').replace(/^[\w.-]+@([\w.-]+):/, '$1/').replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase();
export const githubOwner = (url) => /^(?:https:\/\/|ssh:\/\/git@|git@)(?:www\.)?github\.com[/:]([A-Za-z0-9][A-Za-z0-9-]{0,38})(?:\/|$)/i.exec(String(url || ''))?.[1] || '';

function sourceOf(raw, base) {
  if (typeof raw === 'string') {
    const path = cleanRel(raw, base);
    return path === null ? null : { type: 'path', path };
  }
  if (!isObj(raw)) return null;
  const kind = raw.source;
  if (kind === 'local' || kind === 'path') { const path = cleanRel(raw.path ?? '', base); return path === null ? null : { type: 'path', path }; }
  if (!['github', 'url', 'git-subdir', 'git'].includes(kind)) return null; // npm·archive·command 는 받지 않아요(명령을 돌려야 하거나 꾸러미 도구가 필요)
  const url = kind === 'github' || (!raw.url && raw.repo) ? (/^[\w.-]+\/[\w.-]+$/.test(raw.repo || '') ? `https://github.com/${raw.repo}` : '') : gitUrl(/^[\w.-]+\/[\w.-]+$/.test(raw.url || '') ? `https://github.com/${raw.url}` : raw.url);
  const path = raw.path === undefined ? '' : cleanRel(raw.path);
  if (!url || path === null) return null;
  return { type: 'git', url, path, ref: REF.test(raw.ref || '') ? raw.ref : '', sha: SHA.test(raw.sha || '') ? raw.sha.toLowerCase() : '' };
}

/** 마켓 목록 하나 → { name, title, plugins: [{ name, key, title, desc, category, version, author, homepage, source, inline }] } | null */
export function parseMarket(json) {
  if (!isObj(json) || !Array.isArray(json.plugins)) return null;
  const base = typeof json.metadata?.pluginRoot === 'string' ? cleanRel(json.metadata.pluginRoot) || '' : '';
  const seen = new Set();
  const plugins = [];
  for (const p of json.plugins.slice(0, 5000)) {
    if (!isObj(p) || p.policy?.installation === 'NOT_AVAILABLE') continue;
    const name = line(p.name, 80);
    const key = keyOf(name);
    if (!safeName(name) || seen.has(key)) continue;
    const source = sourceOf(p.source, base);
    if (!source) continue;
    seen.add(key);
    const inline = Object.fromEntries(['skills', 'commands', 'agents', 'mcpServers'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
    plugins.push({
      name, key, title: line(p.displayName || p.interface?.displayName, 80), desc: line(p.description, 300), category: line(p.category, 60) || line(Array.isArray(p.tags) ? p.tags.join(' ') : '', 60),
      version: line(p.version, 40), author: line(isObj(p.author) ? p.author.name : p.author, 80), homepage: webUrl(p.homepage), source,
      ...(Object.keys(inline).length ? { inline } : {}),
      // 훅·LSP 만 담은 꾸러미는 받기 전에도 알 수 있어요(strict:false = 목록이 곧 표시 파일)
      ...(p.strict === false && !Object.keys(inline).length && (p.lspServers || p.hooks) ? { none: true } : {}),
    });
  }
  return { name: line(json.name, 80), title: line(json.interface?.displayName, 80) || titleOf(json.name), plugins };
}

/** 마켓 목록이 없는 저장소의 꾸러미 자리들: 뿌리가 꾸러미면 그것 하나, 아니면 표시 파일이 있는 폴더들, 그것도 없으면 스킬 저장소 하나('') */
export function packRoots(files, base = '') {
  const own = [...files].filter((f) => under(base, f));
  const at = new Set();
  for (const f of own) for (const m of MANIFESTS) if (f === m || f.endsWith(`/${m}`)) at.add(f === m ? '' : f.slice(0, -m.length - 1));
  // 뿌리의 plugin.json 은 다른 도구의 것일 수도 있지만 이름이 없으면 readPack 이 받지 않아요
  const roots = [...at].filter((r) => under(base, `${r}/`) || r === base);
  if (roots.includes(base)) return [base];
  const tops = roots.filter((r) => !roots.some((o) => o !== r && under(o, r))).sort();
  if (tops.length) return tops;
  return own.some((f) => f === inRoot(base, 'SKILL.md') || f.endsWith('/SKILL.md') || MCP_FILES.includes(base ? f.slice(base.length + 1) : f)) ? [base] : [];
}

// ---------- MCP Registry(/v0.1/servers)

const OCI = /^[a-z0-9][\w./:@-]{0,300}$/i;
const fixed = (list, vars) => (Array.isArray(list) ? list : []).flatMap((a) => {
  if (!isObj(a)) return [];
  const value = typeof a.value === 'string' ? a.value : typeof a.default === 'string' ? a.default : null;
  const used = value !== null ? value : a.isRequired ? `\${${vars.add(a.valueHint || a.name || 'value', a)}}` : null;
  if (value !== null && isObj(a.variables)) for (const [k, v] of Object.entries(a.variables)) vars.add(k, v);
  const filled = used === null ? null : used.replace(/\{([A-Za-z_][\w-]*)\}/g, (m, k) => (isObj(a.variables) && Object.hasOwn(a.variables, k) ? `\${${envName(k)}}` : m));
  if (a.type === 'named') return filled === null ? (a.isRequired ? [a.name] : []) : filled === '' ? [a.name] : [a.name, filled];
  return filled === null ? [] : [filled];
});
const envName = (k) => String(k).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(\d)/, '_$1');

/** Registry 의 서버 하나 → { name, key, title, desc, version, website, icon, repo, mcp: { name, def }|null, needs } | null */
export function registryServer(row) {
  const s = isObj(row?.server) ? row.server : row;
  if (!isObj(s) || typeof s.name !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(s.name)) return null;
  const status = row?._meta?.['io.modelcontextprotocol.registry/official']?.status;
  if (status && status !== 'active') return null;
  const needs = new Map();
  const vars = { add(name, o) { const k = envName(name); if (!needs.has(k)) needs.set(k, need(k, { label: labelOf(name), secret: !!o?.isSecret || SECRET.test(name), hint: o?.description, value: o?.isSecret ? '' : o?.default, required: o?.isRequired === true })); return k; } };
  const env = (list) => Object.fromEntries((Array.isArray(list) ? list : []).filter((e) => isObj(e) && /^[A-Za-z_]\w*$/.test(e.name || '')).map((e) => [e.name, typeof e.value === 'string' && !/\{/.test(e.value) ? e.value : `\${${vars.add(e.name, e)}:-}`]));
  const remote = (r) => {
    if (!isObj(r) || typeof r.url !== 'string') return null;
    const names = isObj(r.variables) ? r.variables : {};
    const url = r.url.replace(/\{([A-Za-z_][\w-]*)\}/g, (_, k) => `\${${vars.add(k, { isRequired: true, ...names[k] })}}`);
    const headers = Object.fromEntries((Array.isArray(r.headers) ? r.headers : []).filter((h) => isObj(h) && /^[\w-]+$/.test(h.name || '')).map((h) => {
      if (typeof h.value === 'string' && h.value) return [h.name, h.value.replace(/\{([A-Za-z_][\w-]*)\}/g, (_, k) => `\${${vars.add(k, { isRequired: h.isRequired !== false, isSecret: h.isSecret, description: h.description, ...h.variables?.[k] })}}`)];
      return [h.name, `\${${vars.add(h.name, h)}:-}`];
    }));
    return mcpDef({ type: r.type === 'sse' ? 'sse' : 'http', url, headers });
  };
  const pkg = (p) => {
    if (!isObj(p) || typeof p.identifier !== 'string' || (p.transport?.type && p.transport.type !== 'stdio')) return null;
    const id = p.identifier.trim();
    const ver = /^[\w.+-]{1,60}$/.test(p.version || '') && p.version !== 'latest' ? p.version : '';
    const e = env(p.environmentVariables);
    if (p.registryType === 'npm' && /^(@[\w.-]+\/)?[\w.-]+$/.test(id)) return { command: 'npx', args: ['-y', ...fixed(p.runtimeArguments, vars).filter((a) => a !== '-y'), ver ? `${id}@${ver}` : id, ...fixed(p.packageArguments, vars)], env: e };
    if (p.registryType === 'pypi' && /^[\w.-]+(\[[\w,-]+\])?$/.test(id)) return { command: 'uvx', args: [...fixed(p.runtimeArguments, vars), ver ? `${id}==${ver}` : id, ...fixed(p.packageArguments, vars)], env: e };
    if (p.registryType === 'nuget' && /^[\w.-]+$/.test(id)) return { command: 'dnx', args: [ver ? `${id}@${ver}` : id, '--yes', '--', ...fixed(p.packageArguments, vars)], env: e };
    if (p.registryType === 'oci' && OCI.test(id)) return { command: 'docker', args: ['run', '-i', '--rm', ...Object.keys(e).flatMap((k) => ['-e', k]), ...fixed(p.runtimeArguments, vars), ver && !/[:@]/.test(id.split('/').pop()) ? `${id}:${ver}` : id, ...fixed(p.packageArguments, vars)], env: e };
    return null;
  };
  const remotes = Array.isArray(s.remotes) ? s.remotes : [];
  const tries = [...remotes.filter((r) => r?.type !== 'sse').map((r) => () => remote(r)), ...remotes.filter((r) => r?.type === 'sse').map((r) => () => remote(r)),
    ...['npm', 'pypi', 'oci', 'nuget'].flatMap((k) => (Array.isArray(s.packages) ? s.packages : []).filter((p) => p?.registryType === k).map((p) => () => mcpDef(pkg(p))))];
  let def = null;
  for (const make of tries) { needs.clear(); def = make(); if (def) break; }
  if (!def) return null;
  const last = s.name.split('/').pop();
  const repo = webUrl(s.repository?.url);
  const icons = (Array.isArray(s.icons) ? s.icons : []).filter((i) => webUrl(i?.src));
  return {
    name: s.name, key: keyOf(s.name), title: line(s.title, 80) || titleOf(last), desc: line(s.description, 300), version: line(s.version, 40), website: webUrl(s.websiteUrl) || repo, author: line(s.name.split('/')[0], 80),
    icon: webUrl((icons.find((i) => i.theme !== 'dark') || icons[0])?.src), repo, category: categoryOf(s.title, s.description),
    mcp: { name: serverName(last === 'mcp' || last === 'mcp-server' || last === 'server' ? s.name.split('/')[0].split('.').pop() : last), def }, needs: [...needs.values()],
  };
}

/** 한 줄 명령을 낱말로(따옴표·역슬래시). 셸을 거치지 않으므로 ; | > $() 는 글자 그대로예요. 따옴표가 닫히지 않으면 null */
export function splitCommand(text) {
  const out = [];
  let cur = null;
  let q = '';
  const s = String(text || '').trim();
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"' && /["\\$`]/.test(s[i + 1] || '')) cur += s[++i]; else cur += c; }
    else if (c === '"' || c === "'") { q = c; cur ??= ''; }
    else if (c === '\\' && i + 1 < s.length) { cur = (cur ?? '') + s[++i]; }
    else if (/\s/.test(c)) { if (cur !== null) out.push(cur); cur = null; }
    else cur = (cur ?? '') + c;
  }
  if (q) return null;
  if (cur !== null) out.push(cur);
  return out;
}

/** 정의의 env·헤더에 적힌 글자를 ${이름} 으로 바꾸고 값은 따로 → { def, fields }(값은 잠근 칸에 둬요) */
export function secretDef(def) {
  const fields = {};
  const hide = (map) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => {
    if (!v || v.search(VAR) >= 0 || KNOWN_VARS.has(k) || ROOT_VARS.has(k) || DATA_VARS.has(k)) return [k, v]; // 앱이 스스로 채우는 이름(PATH 등)은 물을 값이 아니라 적힌 그대로
    const id = k.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
    fields[id] = v;
    return [k, `\${${id}}`];
  }));
  return { def: { ...def, ...(def.env ? { env: hide(def.env) } : {}), ...(def.headers ? { headers: hide(def.headers) } : {}) }, fields };
}
