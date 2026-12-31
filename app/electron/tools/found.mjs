// 이 Mac 의 다른 에이전트 앱에 이미 연결해 둔 MCP·스킬·플러그인을 찾아, 모든 에이전트에서 쓰도록 앱에 가져와요(소유자 결정 2026-12-31).
//   · 찾기(scan)는 이름과 설명만 화면에 줘요. 값(환경 변수·헤더·열쇠)은 가져오기를 눌렀을 때만 옮기고, 앱의 잠근 자리(secrets.mjs)에 둬요.
//   · 원래 앱의 설정과 파일은 읽기만 해요. 파일은 앱 폴더로 복사하므로 그 앱에서 지워도 여기 것은 남아요.
//   · 로그인으로 쓰는 서비스는 그 앱의 로그인을 꺼내 쓰지 않아요. 가져온 뒤 여기서 한 번 로그인해요.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { json as looseJson } from '../ai/ompMcp.mjs';
import { writeWhole } from '../aside.mjs';
import { readKept } from '../readKept.mjs';
import { parseCodexToml } from '../serviceBots/ownerMcp.mjs';
import { frontMatter, gitUrl, keyOf, looksSecret, mcpDef, needsOf, parseJson, readPack, repoId, safeName, reservedVar, secretDef, secretName, serverName, titleOf } from './format.mjs';
import { hostOf } from './market.mjs';
import { readFolder } from './packs.mjs';
import { PLACES, placeOf, readConf, serversIn, skillPlaces, skillsAt } from './places.mjs';
import { kindOf } from './store.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const line = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const readJson = (file) => { const v = looseJson(read(file)); return isObj(v) ? v : {}; };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const names = (dir) => { try { return readdirSync(dir).filter((n) => !n.startsWith('.')).sort(); } catch { return []; } };
const breathe = () => new Promise((r) => { setImmediate(r); });

const OPENAI = 'https://github.com/openai/plugins';
// 그 앱 안에서만 도는 것: Codex 앱에 든 꾸러미, 다른 앱의 속에 든 실행 파일
const APP_ONLY_MARKET = /^openai-(bundled|primary-runtime)$/;
const APP_ONLY_COMMAND = /\/(Codex|ChatGPT|Claude|Cursor|Antigravity|Kiro)[^/]*\.app\//;
const SELF = /^oh-?about\b/i;

// ---------- MCP 정의

/** 환경 변수를 가리키는 앱마다의 모양을 ${이름} 하나로. 편집기들만 아는 이름(홈 폴더, 경로를 가르는 글자)도 앱이 채울 수 있는 것으로 */
function sameVars(v, dollar) {
  if (typeof v === 'string') {
    const s = v.replace(/\$\{env:(\w+)\}/g, '${$1}').replace(/(?<!\$)\{env:(\w+)\}/g, '${$1}').replaceAll('${userHome}', '${HOME}').replace(/\$\{(?:\/|pathSeparator)\}/g, '/');
    return dollar ? s.replace(/\$([A-Za-z_]\w*)/g, '${$1}') : s;
  }
  if (Array.isArray(v)) return v.map((x) => sameVars(x, dollar));
  return isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sameVars(x, dollar)])) : v;
}
/** 앱의 설정에 적힌 서버 하나 → 앱의 MCP 정의(모르는 모양·꺼 둔 것은 null) */
export function defOf(raw, { dollar = false } = {}) {
  if (!isObj(raw)) return null;
  const env = { ...(isObj(raw.environment) ? raw.environment : {}), ...(isObj(raw.env) ? raw.env : {}) };
  for (const v of Array.isArray(raw.env_vars) ? raw.env_vars : []) { const n = typeof v === 'string' ? v : v?.name; if (/^\w+$/.test(n || '') && !(n in env)) env[n] = `\${${n}}`; }
  const def = mcpDef(sameVars({ ...raw, env }, dollar));
  return def && !(def.type === 'stdio' && APP_ONLY_COMMAND.test(def.command)) ? def : null;
}

const VAR = /\$\{[^}]+\}/;
/** 설정 속 어딘가에 비밀값이 있는지 */
const hides = (v, k = '') => (isObj(v) || Array.isArray(v) ? Object.entries(v).some(([n, x]) => hides(x, Array.isArray(v) ? k : n)) : v !== '' && v != null && typeof v !== 'boolean' && !(typeof v === 'string' && VAR.test(v)) && (secretName(k) || looksSecret(String(v)) || (typeof v === 'string' && /\s/.test(v) && v.split(/\s+/).some(looksSecret))));
/**
 * 정의에 적힌 비밀값을 모두 잠근 칸으로 빼요: 환경 변수·헤더에 더해 명령의 인자(--api-key 값, 이름: 값)와 주소(?key=값, 비밀번호, 긴 열쇠 토막) 속의 것까지.
 * → { def, fields, needs }
 */
export function lockDef(raw, env = {}) {
  const { def, fields } = secretDef(raw);
  const locked = new Set(); // 여기서 뺀 값은 이름과 모양이 평범해도 늘 가려요
  const put = (name, value) => {
    const base = String(name).replace(/^-+/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'KEY';
    let id = reservedVar(base) ? `${base}_VALUE` : base;
    for (let i = 2; id in fields && fields[id] !== value; i++) id = `${base}_${i}`;
    fields[id] = value;
    locked.add(id);
    return `\${${id}}`;
  };
  const url = (u) => u
    .replace(/(:\/\/[^/\s:@]*:)([^@\s/]+)@/, (m, a, pass) => (VAR.test(pass) ? m : `${a}${put('PASSWORD', pass)}@`))
    .replace(/([?&])([^=&#]+)=([^&#]+)/g, (m, a, k, v) => (!VAR.test(v) && (secretName(k) || /^(code|sig|s|t|k|access)$/i.test(k) || looksSecret(v)) ? `${a}${k}=${put(/^\w{3,}$/.test(k) ? k : 'URL_KEY', v)}` : m))
    .replace(/(?<=\/)([\w-]{24,})(?=[/?#]|$)/g, (m) => (looksSecret(m) ? put('URL_KEY', m) : m));
  /** 인자 하나: 주소, 이름=값, 이름: 값, 열쇠만, 셸 글 속의 것까지. 앞 인자가 비밀값을 받는 이름이면 통째로 */
  const arg = (a, before = '') => {
    if (/^[a-z][\w+.-]*:\/\//i.test(a)) return url(a);
    if (!a) return a;
    if (/^\s*[{[]/.test(a)) { const o = parseJson(a); if (o && hides(o)) return put(before || 'CONFIG', a); } // 설정을 통째로 넘긴 인자
    const login = /^(-u|--?(?:proxy-)?user(?:name)?|--?(?:basic-?)?auth|--?cred(?:ential)?s?)$/i.test(before) && /^([^:\s]*:)([^\s]+)$/.exec(a);
    if (login && !VAR.test(a) && !/^\d+:\d+$/.test(a)) return `${login[1]}${put('PASSWORD', login[2])}`;
    if (/^--?[\w-]+$/.test(before) && secretName(before) && !a.startsWith('-') && !VAR.test(a)) return put(before, a);
    const flag = /^(--?[\w-]+=)(.+)$/s.exec(a);
    if (flag) return flag[1] + arg(flag[2], flag[1].slice(0, -1));
    const pair = /^([A-Za-z_][\w-]*)(=|:\s*)(\S.*)$/s.exec(a);
    if (pair && !/\s\w+=/.test(pair[3])) return VAR.test(pair[3]) ? a : /^[a-z][\w+.-]*:\/\//i.test(pair[3]) ? `${pair[1]}${pair[2]}${url(pair[3])}` : secretName(pair[1]) || looksSecret(pair[3]) ? `${pair[1]}${pair[2]}${put(pair[1], pair[3])}` : a;
    if (/\s/.test(a)) {
      return a
        .replace(/\b([A-Za-z_]\w*)=("[^"$]+"|'[^'$]+'|[^\s"'$;&|]+)/g, (m, k, v) => { const q = /^["']/.test(v) ? v[0] : ''; const val = q ? v.slice(1, -1) : v; return secretName(k) || looksSecret(val) ? `${k}=${q}${put(k, val)}${q}` : m; })
        .replace(/(\bBearer\s+)([^\s"'$]+)/gi, (m, b, v) => `${b}${put('TOKEN', v)}`)
        .replace(/((?:^|\s)(?:-u|--user)\s+["']?[^\s:"'$]*:)([^\s"'$]+)/g, (m, b, v) => (/^\d+$/.test(v) ? m : `${b}${put('PASSWORD', v)}`))
        .replace(/(--?[\w-]+)(\s+)([^\s"'$-][^\s"'$]*)/g, (m, k, sp, v) => (secretName(k) ? `${k}${sp}${put(k, v)}` : m))
        .replace(/[a-z][\w+.-]*:\/\/[^\s"']+/gi, url)
        .replace(/(?<![\w${-])[\w.+/=~-]{16,}/g, (m) => (looksSecret(m) ? put('KEY', m) : m));
    }
    return !VAR.test(a) && looksSecret(a) ? put('KEY', a) : a;
  };
  const out = { ...def };
  if (out.url) out.url = url(out.url);
  if (out.args) out.args = out.args.map((a, i, all) => arg(a, i ? all[i - 1] : ''));
  const needs = needsOf(out);
  for (const n of needs) if (!(n.key in fields) && typeof env[n.key] === 'string' && env[n.key]) fields[n.key] = env[n.key]; // 그 앱이 환경 변수에서 읽던 값
  return { def: out, fields, needs: needs.map((n) => ({ ...n, secret: n.secret || locked.has(n.key) || looksSecret(fields[n.key] || '') })) };
}

const cleanUrl = (u) => { try { const x = new URL(u); x.searchParams.sort(); return `${x.host.toLowerCase()}${x.pathname.replace(/\/+$/, '')}${x.search}`; } catch { return String(u).toLowerCase(); } };
/** 같은 서버인지 견주는 글자: 주소, 또는 도는 꾸러미의 이름(판은 빼고)이나 명령 */
export function sameAs(def) {
  if (def.type !== 'stdio') return `url ${cleanUrl(def.url)}`;
  const cmd = def.command.split('/').pop();
  const what = /^(npx|uvx|bunx|pnpm|pnpx|yarn|npm|uv|docker|podman)$/.test(cmd) ? def.args.filter((a) => !a.startsWith('-') && !/^(dlx|exec|x|run|tool)$/.test(a)) : def.args.filter((a) => !a.startsWith('-'));
  const url = what.find((a) => /^https?:/.test(a)); // mcp-remote 처럼 주소로 잇는 명령은 주소가 같으면 같은 서버
  if (url && /mcp-remote/.test(def.args.join(' '))) return `url ${cleanUrl(url)}`;
  return `cmd ${cmd} ${(what[0] || '').replace(/(?!^)@[\w.^~-]+$/, '')}`.trim().toLowerCase();
}

// ---------- 찾기

/** 플러그인 하나를 화면에 보일 만큼 읽어요. 쓸 것이 없으면 null */
function openRoot(root, fallbackName) { try { const { pack } = openFolder(root, fallbackName); return pack.usable ? pack : null; } catch { return null; } }
/** 폴더 하나를 꾸러미로 → { pack, files } */
export function openFolder(root, fallbackName) {
  const f = readFolder(root);
  const ext = f.text('gemini-extension.json') || f.text('qwen-extension.json'); // 두 앱의 표시 파일. ${/} 는 경로를 가르는 글자예요
  const inline = ext ? sameVars(parseJson(ext.replaceAll('${/}', '/')), true) : null;
  return { pack: readPack({ files: f.files, text: f.text, fallbackName, ...(isObj(inline) ? { entry: { name: inline.name || fallbackName, inline } } : {}) }), files: () => f.list() };
}

/**
 * 찾은 것 모두 → [{ id, kind, name, names: 앱마다의 이름(MCP·플러그인), title, desc, from, root | raw, market, mcps: [견줄 글자], skills: [이름], config }]
 * 값이 든 정의(raw)는 이 모듈 밖으로 나가지 않아요(view 가 고른 칸만 나감).
 */
export async function scan({ home = homedir(), env = {}, skip = '' } = {}) {
  const at = { home, env };
  const rows = [];
  const plugin = (from, name, root, extra = {}) => {
    if (SELF.test(name) || (skip && root.startsWith(skip))) return;
    const same = rows.find((r) => r.plugin && keyOf(r.name) === keyOf(name));
    if (same) { if (!same.from.includes(from)) same.from.push(from); same.market ||= extra.market; return; }
    const pack = openRoot(root, name);
    if (pack) rows.push({ id: hash(`plugin\0${keyOf(name)}`), plugin: true, kind: kindOf(pack), name, names: [name], title: pack.title, desc: pack.desc, logo: pack.logo, from: [from], root, mcps: pack.mcps.map((m) => sameAs(m.def)), skills: pack.skills.map((s) => keyOf(s.name)), ...extra });
  };

  // Claude 플러그인: 켜 둔 것
  const settings = readJson(join(home, '.claude', 'settings.json'));
  const installed = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json')).plugins;
  const markets = readJson(join(home, '.claude', 'plugins', 'known_marketplaces.json'));
  for (const [id, on] of Object.entries(isObj(settings.enabledPlugins) ? settings.enabledPlugins : {})) {
    const [name, market = ''] = id.split('@');
    const list = Array.isArray(installed?.[id]) ? installed[id] : [];
    const root = (list.find((r) => r?.scope === 'user') || {}).installPath;
    if (on !== true || !name || SELF.test(market) || typeof root !== 'string' || !isAbsolute(root) || !isDir(root)) continue;
    const s = markets[market]?.source;
    const config = settings.pluginConfigs?.[id]?.options;
    plugin('claude', name, root, { market: gitUrl(s?.repo ? `https://github.com/${s.repo}` : s?.url), config: isObj(config) ? config : null });
    await breathe();
  }
  // Codex 플러그인: 켜 둔 것. 판 폴더가 여럿이면 가장 최근 것
  const codexHome = placeOf('.codex/', at);
  const codex = parseCodexToml(read(join(codexHome, 'config.toml')), ['mcp_servers', 'plugins', 'marketplaces']);
  for (const [id, p] of Object.entries(isObj(codex.plugins) ? codex.plugins : {})) {
    const [name, market = ''] = id.split('@');
    if (p?.enabled !== true || !name || !market || SELF.test(market) || APP_ONLY_MARKET.test(market) || /[/\\]|^\.\.?$/.test(name) || /[/\\]|^\.\.?$/.test(market)) continue;
    const dir = join(codexHome, 'plugins', 'cache', market, name);
    const root = names(dir).map((n) => join(dir, n)).filter(isDir).map((d) => ({ d, t: statSync(d).mtimeMs })).sort((a, b) => b.t - a.t)[0]?.d;
    const source = codex.marketplaces?.[market]?.source;
    if (root) plugin('codex', name, root, { market: /^openai-(api-)?curated/.test(market) ? OPENAI : gitUrl(/^[\w-]+\/[\w.-]+$/.test(source || '') ? `https://github.com/${source}` : source) });
    await breathe();
  }
  // Gemini·Qwen 확장
  for (const [from, x] of Object.entries(PLACES)) for (const rel of x.extensions || []) for (const n of names(placeOf(rel, at))) { const root = join(placeOf(rel, at), n); if (isDir(root)) plugin(from, n, root); await breathe(); }

  // 스킬. 같은 폴더를 여러 앱에 이어 둔 것(링크)과 이름이 같은 것은 하나로
  for (const { dir, from } of skillPlaces(at)) {
    for (const n of skillsAt(dir)) {
      let root;
      try { root = realpathSync(join(dir, n)); } catch { continue; }
      if (skip && root.startsWith(skip)) continue;
      const { data } = frontMatter(read(join(root, 'SKILL.md')));
      const name = safeName(data.name || n);
      if (!name || SELF.test(name)) continue;
      const same = rows.find((r) => (r.plugin ? root.startsWith(`${r.root}/`) : r.skills.includes(keyOf(name)))); // 이름만 같은 플러그인 속 스킬은 다른 것이에요
      if (same) { for (const p of from) if (!same.from.includes(p)) same.from.push(p); continue; }
      rows.push({ id: hash(`skill\0${keyOf(name)}`), kind: 'skill', name, title: line(data.metadata?.title, 80) || titleOf(name), desc: line(data.description, 300), logo: '', from: [...from], root, mcps: [], skills: [keyOf(name)] });
    }
    await breathe();
  }

  // MCP. 같은 서버는 하나로, 플러그인에 든 것은 그 플러그인으로
  for (const [from, x] of Object.entries(PLACES)) {
    for (const rel of x.mcp) {
      for (const [name, raw] of Object.entries(serversIn(readConf(read(placeOf(rel, at)), rel)))) {
        if (!/^[^\0\n\r]{1,120}$/.test(name) || SELF.test(name)) continue;
        const def = defOf(raw, x);
        if (!def || (skip && JSON.stringify(def).includes(skip))) continue;
        const sig = sameAs(def);
        const same = rows.find((r) => r.mcps.includes(sig) && (r.plugin || keyOf(r.name) === keyOf(name) || (def.type !== 'stdio' && JSON.stringify(def.headers) === JSON.stringify(r.raw.headers)))); // 이름과 값이 다르면 계정이나 자료가 다른 것이에요
        if (same) { if (!same.from.includes(from)) same.from.push(from); if (!same.names.includes(name)) same.names.push(name); continue; }
        rows.push({ id: hash(`mcp\0${keyOf(name)}\0${sig}`), kind: 'mcp', name, names: [name], title: titleOf(name), desc: def.type === 'stdio' ? '' : hostOf(def.url), logo: '', from: [from], raw: def, mcps: [sig], skills: [] });
      }
    }
  }
  return rows;
}

// ---------- 창구(ipc.mjs 의 Tools 가 씀)

export class FoundTools {
  /** @param {{ dir: string, home?: string, env?: () => object, store: import('./store.mjs').ToolStore, items: () => object[], warn?: Function }} o items: 마켓 목록(로고와 제목을 맞춰 봄) */
  constructor({ dir, home = homedir(), env = () => ({}), store, items, warn = () => {} }) {
    Object.assign(this, { dir, home, env, store, items, warn });
    this.file = join(dir, 'found.json');
    const v = parseJson((() => { try { return readKept(this.file, 'utf8'); } catch { return null; } })());
    this.hidden = new Set(Array.isArray(v?.hidden) ? v.hidden.filter((x) => typeof x === 'string') : []);
    this.rows = [];
    this.seen = []; // 이미 추가한 것까지 모두
    this.scanning = null;
  }

  /** 아직 추가하지 않은 것만. 함께 부르면 한 번만 읽어요 */
  scan() {
    this.scanning ??= scan({ home: this.home, env: this.env() || {}, skip: this.dir }).then((rows) => { this.seen = rows; return (this.rows = rows.filter((r) => !this.added(r))); }).finally(() => { this.scanning = null; });
    return this.scanning;
  }
  /** 이미 추가했는지. mates: 견주지 않을 도구의 id(함께 고른 것끼리는 이름이나 주소가 같아도 다른 것이에요) */
  added(r, mates = []) {
    const named = (v) => keyOf(v) === keyOf(r.name);
    return this.store.tools.some((x) => !mates.includes(x.id) && (x.source?.found === r.id || (r.plugin ? named(x.name) || named(x.key)
      : r.root ? x.kind === 'skill' && (named(x.name) || named(x.pack.skills[0]?.name))
        : x.mcps.some((m) => sameAs(m.def) === r.mcps[0] && (keyOf(m.name) === keyOf(serverName(r.name)) || (r.raw.type !== 'stdio' && !Object.keys(r.raw.headers).length))))));
  }
  /** 마켓의 같은 서비스: 이름이 같거나, 주소의 이름이 같은 것(mcp.linear.app → linear) */
  brand(r) {
    const host = r.raw && r.raw.type !== 'stdio' ? hostOf(r.raw.url).replace(/:\d+$/, '').split('.').slice(0, -1).filter((p) => !/^(mcp|www|api|app)$/.test(p)).pop() : '';
    const list = this.items();
    return list.find((i) => i.key === keyOf(r.name)) || (host && list.find((i) => i.key === host)) || null;
  }
  async view() {
    return (await this.scan()).map((r) => {
      const b = r.kind === 'skill' ? null : this.brand(r);
      return {
        id: r.id, key: r.logo || !b ? `found:${r.id}` : b.key, kind: r.kind, title: b && b.key === keyOf(r.name) ? b.title : r.title, desc: r.desc || b?.desc || '', hasLogo: !!r.logo || !!b?.hasLogo, from: r.from,
        login: false, blocked: '', ...(this.hidden.has(r.id) ? { hidden: true } : {}),
      };
    });
  }
  /** 플러그인 폴더에 든 로고 → { data, path } | null */
  logoFile(key) {
    const r = this.rows.find((x) => `found:${x.id}` === key);
    try { return r?.logo ? { data: readFileSync(join(r.root, r.logo)), path: r.logo } : null; } catch { return null; }
  }
  hide(ids) {
    for (const id of ids) this.hidden.add(id);
    try { writeWhole(this.file, JSON.stringify({ hidden: [...this.hidden].slice(-2000) })); } catch (e) { this.warn('found', e); }
  }
  /** 고른 것들과, 고른 것 가운데 그사이 이미 추가된 것이 있는지. 그사이 바뀌었을 수 있어 다시 읽어요 */
  async pick(ids) {
    const want = new Set(ids);
    const rows = (await this.scan()).filter((r) => want.has(r.id));
    return { rows, had: this.seen.some((r) => want.has(r.id) && !rows.includes(r)) };
  }
}
/** 같은 저장소의 마켓 */
export const marketOf = (sources, url) => (url ? sources.find((m) => repoId(m.url) === repoId(url)) || null : null);
