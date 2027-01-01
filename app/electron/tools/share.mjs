// 앱에 추가한 도구를 이 Mac 의 Claude Code·Codex 에서도 쓰게 해요(터미널에서 여는 것 포함).
//   · <자료>/tools/share/<claude|codex> 에 그 앱이 읽는 마켓플레이스를 만들고, 그 앱의 공식 명령(claude plugin …, codex plugin …)으로만 등록·설치해요.
//     사용자의 설정 파일은 앱이 직접 고치지 않아요. 끄면 같은 명령으로 되돌리고 폴더를 지워요.
//   · 켜 둔 동안 도구를 추가·켜기·업데이트·삭제하면 따라 맞춰요(sync).
//   · 꾸러미는 스킬·명령·에이전트와 MCP 정의예요. 훅은 싣지 않아요(packs.mjs 의 사본을 써요).
//   · 앱이 잠가 둔 토큰·비밀 입력값은 파일에 적지 않아요. 그런 값을 쓰는 MCP 는 빼고, 로그인이 필요한 MCP 는 주소만 넘겨 그 앱에서 로그인해요.
//     무엇이 비밀인지는 화면에 가리는 것과 같은 기준(store.secretNeeds: 이름·정의의 표시·넣은 값)이고, 정의에 바로 적힌 값도 봐요.
//     앱의 이음(link.mjs)으로 넘기지 않는 까닭: 이음은 앱이 켜져 있는 동안만 있고 켤 때마다 자리가 달라요. 그 앱은 꾸러미를 제 폴더에 복사해 두므로,
//     앱이 꺼져 있으면 터미널에서 열 때마다 '연결 실패'가 뜨고 켤 때마다 다시 설치해야 해요. 되다 안 되다 하는 것보다 처음부터 없는 쪽이 나아요.
//   · .env 와 비밀 파일은 복사하지 않아요. 두 앱은 받은 꾸러미를 제 폴더(plugins/cache)에 복사하는데 Claude Code 는 해제해도 남겨서, 끌 때 우리 마켓의 사본을 지워요.
//   · 그 앱에 이미 있는 플러그인·MCP·스킬은 등록하지 않아요. 앱 안의 실행에서는 여기서 등록한 플러그인을 꺼서 두 번 실리지 않아요(runs.mjs SHARED_MARKET).
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { isSensitivePath } from '../ai/sensitive.mjs';
import { fill, looksSecret, needsOf, rootVars, secretName } from './format.mjs';
import { each, packReady } from './packs.mjs';
import { ownOf } from './own.mjs';
import { SHARED_MARKET, pickTools } from './runs.mjs';
import { fail } from './store.mjs';

const APPS = ['claude', 'codex'];
const TITLE = { claude: 'Claude Code', codex: 'Codex' };
const V = 2; // 만드는 모양을 바꾸면 올려요(모두 다시 설치)
const CLI_MS = 120e3;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

/** 두 앱이 모두 받는 플러그인 이름(영문·숫자·-·_) */
const plainName = (name, id) => String(name || '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 60) || id.replace(/[^A-Za-z0-9_-]/g, '');

function runCli(bin, args, { env, cwd }) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env, cwd, timeout: CLI_MS, maxBuffer: 8 * 1024 * 1024 }, (e, out, err) => (e ? reject(Object.assign(e, { said: String(err || out || '').trim().slice(-600) })) : resolve(String(out))));
    child.stdin?.end();
  });
}

// 이름만 비밀 파일 같은 설명서·스크립트·견본은 꾸러미가 일하는 데 쓰는 것이라 옮겨요(credentials.md, get_credentials.py, .env.example)
const PLAIN_FILE = /\.(?:mdx?|html?|[cm]?[jt]sx?|py|rb|sh|bash|zsh|go|rs|php|java|kt|swift|example|sample|template)$/i;
const SECRET_DIR = /^\.(?:ssh|aws|kube|gnupg|azure|gcloud|docker|vault|secrets)$/i;
/** 다른 앱의 폴더에 두지 않을 파일(꾸러미 안의 경로) */
export const secretFile = (rel) => { const parts = rel.split('/'); const name = parts.pop(); return parts.some((d) => SECRET_DIR.test(d)) || (!PLAIN_FILE.test(name) && isSensitivePath(name)); };

/** 폴더를 옮겨 적어요(비밀 파일은 빼고). 글(.md)의 앞 폴더 경로는 새 자리로 바꿔요. 파일이 많아도 앱이 멈추지 않게 기다리며 해요 */
async function copyDir(from, to, { was, now, skip = () => false }) {
  const walk = async (rel) => {
    const list = await readdir(join(from, rel), { withFileTypes: true });
    if (list.length) await mkdir(join(to, rel), { recursive: true, mode: 0o700 });
    const dirs = [];
    await each(list, async (d) => {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (skip(r)) return;
      if (d.isDirectory()) { dirs.push(r); return; }
      if (!d.isFile() || secretFile(r)) return;
      const at = join(to, r);
      if (/\.md$/i.test(d.name)) {
        const st = await lstat(join(from, r));
        const text = st.size < 4 * 1024 * 1024 ? await readFile(join(from, r), 'utf8') : '';
        if (text.includes(was)) { await writeFile(at, text.replaceAll(was, now), { mode: st.mode & 0o777, flag: 'wx' }).catch(had); return; }
      }
      await copyFile(join(from, r), at, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL).catch(had);
    });
    for (const d of dirs) await walk(d);
  };
  await walk('');
}
const had = (e) => { if (e?.code !== 'EEXIST') throw e; }; // 먼저 놓은 것이 이겨요

/** 채운 정의에 비밀값이 적혀 있는지. 잠근 칸을 거치지 않고 꾸러미나 명령에 바로 적힌 것까지 막는 마지막 문이에요 */
function hasSecret(def) {
  const literal = (v) => !!v && !/^\$\{[^}]+\}$/.test(v);
  if ([def.env, def.headers].some((map) => Object.entries(map || {}).some(([k, v]) => literal(v) && (secretName(k) || looksSecret(v) || v.split(/\s+/).some(looksSecret))))) return true;
  const args = [def.command, ...(def.args || [])].map(String);
  if (args.some((a, i) => looksSecret(a) || a.split(/[=\s]+/).some(looksSecret) || secretName(/^-*([\w-]+)=./.exec(a)?.[1]) || (i > 0 && !a.startsWith('-') && literal(a) && secretName(/^--?([\w-]+)$/.exec(args[i - 1])?.[1])))) return true;
  if (!def.url) return false;
  try { const u = new URL(def.url); return !!u.password || [...u.searchParams].some(([k, v]) => v && (secretName(k) || looksSecret(v))) || u.pathname.split('/').some(looksSecret); } catch { return looksSecret(def.url); }
}

/** 이음 없이 그 앱이 직접 여는 MCP 정의. 비밀값을 쓰거나 그 앱이 열 수 없으면 null. needs: 그 도구가 묻는 값들(store.secretNeeds), fields: 넣은 값 모두 */
export function sharedMcp(app, mcp, { root = '', data = '', needs = [], fields = {}, env = {} } = {}) {
  if (mcp.token) return null; // 앱에 넣은 토큰으로만 연결되는 서비스
  if (mcp.def.helper) return null; // 머리글을 만드는 명령은 플러그인 폴더에서 도는 것이라 그 앱이 직접 열 수 없어요
  const base = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR'].map((k) => [k, env[k] || (k === 'HOME' ? homedir() : '')]).filter(([, v]) => v));
  const asks = needsOf(mcp.def).map((n) => { const x = needs.find((y) => y.key === n.key); return { ...n, value: x?.value || n.value, required: x ? x.required : n.required, secret: x ? x.secret : n.secret }; });
  if (asks.some((n) => n.secret && (n.required || fields[n.key]))) return null;
  const open = Object.fromEntries(asks.filter((n) => !n.secret).map((n) => [n.key, fields[n.key] || n.value || '']).filter(([, v]) => v));
  const drop = (map) => Object.fromEntries(Object.entries(map || {}).filter(([, v]) => v !== '' && !/^\$\{[^}]+\}$/.test(v) && !/^(Bearer|Token|Basic)\s*$/i.test(v)));
  const full = fill(mcp.def, { ...base, ...(root ? rootVars(root, data) : {}), ...open });
  const def = { ...full, env: drop(full.env), headers: drop(full.headers) };
  if (hasSecret(def)) return null;
  const left = JSON.stringify([def.command, def.args, def.env, def.url, def.headers, def.cwd]);
  // 실행할 때마다 달라지는 값(작업 폴더)은 Claude Code 만 스스로 채워요
  if ((app === 'claude' ? left.replaceAll('${CLAUDE_PROJECT_DIR}', '') : left).includes('${')) return null;
  if (def.type === 'stdio') {
    const inRoot = (s) => (root && /^\.{1,2}\//.test(s) ? join(root, s) : s);
    if (def.cwd && !root) return null;
    return { command: inRoot(def.command), args: def.args.map(inRoot), ...(Object.keys(def.env).length ? { env: def.env } : {}), ...(app === 'codex' && def.cwd ? { cwd: inRoot(def.cwd) } : {}) };
  }
  if (app === 'codex') return def.type === 'http' ? { url: def.url, ...(Object.keys(def.headers).length ? { http_headers: def.headers } : {}) } : null;
  return { type: def.type, url: def.url, ...(Object.keys(def.headers).length ? { headers: def.headers } : {}) };
}

export class ToolShare {
  /**
   * @param {{ dir: string, store: object, secrets: object, env?: () => object, locate: (name: string) => Promise<string|null>,
   *   home?: string, run?: Function, warn?: Function }} o
   */
  constructor({ dir, store, secrets, env = () => process.env, locate, home = homedir(), run = runCli, warn = () => {} }) {
    Object.assign(this, { dir: join(dir, 'share'), store, secrets, env, locate, home, run, warn });
    this.turn = Promise.resolve();
    this.waiting = null;
  }

  #state(app) { const s = this.store.share[app]; return isObj(s) ? { on: s.on === true, plugins: isObj(s.plugins) ? s.plugins : {}, mcps: Array.isArray(s.mcps) ? s.mcps : [] } : { on: false, plugins: {}, mcps: [] }; }
  #save(app, s) { this.store.setShare({ ...this.store.share, [app]: s }); }
  /** 그 앱에 등록해 둔 플러그인과 그 안의 MCP 이름(앱 안의 실행에서 끌 것) */
  names(app) { const s = this.#state(app); return { plugins: Object.keys(s.plugins), mcps: s.mcps }; }
  async view() { return Promise.all(APPS.map(async (app) => { const { on } = this.#state(app); return { app, on, able: on || !!await this.locate(app).catch(() => null) }; })); }

  /** 한 번에 하나씩(같은 설정 파일을 두 명령이 만지지 않게) */
  #queue(fn) { const p = this.turn.then(fn); this.turn = p.catch(() => {}); return p; }
  set(app, on) { return this.#queue(() => (on ? this.#on(app) : this.#off(app))); }
  /** 도구가 바뀜: 켜 둔 앱을 맞춰요. 이어서 여러 번 불러도 남은 한 번만 */
  sync() {
    this.waiting ??= this.#queue(async () => {
      this.waiting = null;
      for (const app of APPS) if (this.#state(app).on) await this.#match(app).catch((e) => this.warn(`share ${app}`, e?.said || e));
    });
    return this.waiting;
  }

  async #cli(app) {
    const bin = await this.locate(app).catch(() => null);
    if (!bin) throw fail('shareUnable');
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    return (...args) => this.run(bin, ['plugin', ...args], { env: this.env(), cwd: this.dir });
  }

  async #on(app) {
    const cli = await this.#cli(app);
    if (this.#state(app).on) return this.#match(app);
    try {
      this.#save(app, { on: true, plugins: {} }); // 등록하다 꺼져도 다음에 끄면 되돌려요
      const { tried, done } = await this.#match(app, { cli, first: true });
      if (tried && !done) throw new Error('nothing installed');
    } catch (e) {
      this.warn(`share ${app}`, e?.said || e);
      await this.#off(app).catch((x) => this.warn(`share ${app} off`, x?.said || x));
      throw e?.local ? e : fail('shareFailed', { name: TITLE[app] });
    }
    return undefined;
  }

  async #off(app) {
    const { on, plugins } = this.#state(app);
    if (!on && !Object.keys(plugins).length) return;
    const cli = await this.#cli(app);
    for (const name of Object.keys(plugins)) await this.#drop(app, cli, name);
    try { await cli('marketplace', 'remove', SHARED_MARKET); } catch (e) {
      // 사용자가 먼저 지웠으면 된 것이고, 아직 남아 있으면 끄지 못한 것이에요
      const left = await cli('marketplace', 'list', '--json').catch(() => '');
      if (new RegExp(`"${SHARED_MARKET}"`).test(left)) { this.warn(`share ${app}`, e?.said || e); throw fail('shareOffFailed', { name: TITLE[app] }); }
    }
    this.#save(app, { on: false, plugins: {} });
    await rm(join(this.dir, app), { recursive: true, force: true });
    if (app === 'claude') await this.#uncache();
  }
  /** Claude Code 가 제 폴더에 복사해 둔 것 가운데 우리 마켓의 것만 지워요(해제해도 스스로 지우지 않음). name 이 없으면 모두 */
  async #uncache(name = '') {
    const set = this.env()?.CLAUDE_CONFIG_DIR;
    await rm(join(set && isAbsolute(set) ? set : join(this.home, '.claude'), 'plugins', 'cache', SHARED_MARKET, name), { recursive: true, force: true }).catch((e) => this.warn('share claude cache', e));
  }
  async #drop(app, cli, name) {
    const gone = await cli(...(app === 'claude' ? ['uninstall', `${name}@${SHARED_MARKET}`] : ['remove', `${name}@${SHARED_MARKET}`])).then(() => true, (e) => { this.warn(`share ${app} ${name}`, e?.said || e); return false; });
    if (gone && app === 'claude' && /^[\w-]+$/.test(name)) await this.#uncache(name);
  }

  /** 등록할 것: [{ name, version, tool, mcps }] */
  async #plan(app, cli) {
    const env = this.env() || {};
    const own = ownOf(app, { home: this.home, env });
    const listed = JSON.parse(await cli('list', '--json').catch(() => '[]') || '[]');
    const plugins = (Array.isArray(listed) ? listed : listed?.installed || []).map((x) => String(x?.pluginId || x?.id || '')).filter((id) => id && !id.endsWith(`@${SHARED_MARKET}`)).map((id) => id.split('@')[0]);
    const list = this.store.tools.filter((x) => x.on).flatMap((x) => {
      const files = x.ver && packReady(this.store.verDir(x));
      if (x.ver && !files) return [];
      return [{ ...x, dir: files ? this.store.packDir(x) : '', cmds: files && x.pack.commands.length ? join(this.store.verDir(x), 'cmds') : '' }];
    });
    const used = new Set();
    const out = [];
    for (const { tool, mcps } of pickTools(list, { own: { ...own, plugins } })) {
      let name = plainName(tool.name, tool.id);
      if (used.has(name.toLowerCase())) name = plainName(tool.id, tool.id);
      used.add(name.toLowerCase());
      const root = tool.dir ? join(this.dir, app, 'plugins', name) : '';
      const kept = (await this.secrets.get(tool.id).catch(() => ({}))).fields || {};
      const needs = this.store.secretNeeds(tool, kept, true).map((n) => ({ ...n, secret: n.secret || !!tool.confirm?.[n.key] })); // 새 주소로 보내도 되는지 확인하지 않은 값도 적지 않아요
      const servers = Object.fromEntries(mcps.flatMap((m) => { const def = sharedMcp(app, m.mcp, { root, data: tool.dir ? this.store.dataDir(tool) : '', needs, fields: kept, env }); return def ? [[m.name, def]] : []; }));
      if (!tool.pack.skills.length && !tool.pack.commands.length && !tool.pack.agents.length && !Object.keys(servers).length) continue;
      const base = /^\d+\.\d+\.\d+/.exec(tool.version || '')?.[0] || '0.0.0';
      const mark = createHash('sha256').update(JSON.stringify([V, tool.ver, tool.title, tool.desc, servers])).digest('hex').slice(0, 8);
      out.push({ name, version: `${base}-h${mark}`, tool, servers });
    }
    return out;
  }

  /** 그 앱의 마켓플레이스 폴더를 새로 만들어 바꿔치기해요 */
  async #write(app, rows) {
    const last = join(this.dir, app);
    const tmp = join(this.dir, `.${app}-${randomBytes(4).toString('hex')}`);
    const put = async (rel, v) => { const at = join(tmp, rel); await mkdir(dirname(at), { recursive: true, mode: 0o700 }); await writeFile(at, json(v), { mode: 0o600 }); };
    try {
      await mkdir(tmp, { recursive: true, mode: 0o700 });
      for (const { name, version, tool, servers } of rows) {
        const to = join(tmp, 'plugins', name), now = join(last, 'plugins', name);
        const skills = tool.pack.skills.length > 0 || (app === 'codex' && !!tool.cmds);
        // Codex 에는 명령이라는 것이 없어 스킬 모양의 사본을 넣어요
        if (tool.dir) await copyDir(tool.dir, to, { was: tool.dir, now, skip: (r) => /^\.(claude|codex)-plugin(\/|$)/.test(r) || (app === 'codex' && /^(commands|agents)(\/|$)/.test(r)) });
        if (app === 'codex' && tool.cmds) await copyDir(join(tool.cmds, 'skills'), join(to, 'skills'), { was: tool.dir, now });
        const about = { name, version, description: String(tool.desc || tool.title).slice(0, 1000) };
        const mcp = Object.keys(servers).length > 0;
        if (mcp) await put(`plugins/${name}/.mcp.json`, { mcpServers: servers });
        if (app === 'claude') await put(`plugins/${name}/.claude-plugin/plugin.json`, about);
        else await put(`plugins/${name}/.codex-plugin/plugin.json`, { ...about, ...(skills ? { skills: './skills/' } : {}), ...(mcp ? { mcpServers: './.mcp.json' } : {}), interface: { displayName: tool.title } });
      }
      const desc = (r) => String(r.tool.desc || r.tool.title).slice(0, 1000);
      if (app === 'claude') await put('.claude-plugin/marketplace.json', { name: SHARED_MARKET, owner: { name: 'Oh! About' }, metadata: { description: 'Tools added in Oh! About' }, plugins: rows.map((r) => ({ name: r.name, source: `./plugins/${r.name}`, description: desc(r) })) });
      else await put('.agents/plugins/marketplace.json', { name: SHARED_MARKET, interface: { displayName: 'Oh! About' }, plugins: rows.map((r) => ({ name: r.name, source: { source: 'local', path: `./plugins/${r.name}` }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' })) });
      const old = `${tmp}-old`;
      if (existsSync(last)) await rename(last, old);
      await rename(tmp, last);
      await rm(old, { recursive: true, force: true });
    } catch (e) { await rm(tmp, { recursive: true, force: true }); throw e; }
  }

  /** 지금 켜 둔 도구와 같게. 바뀐 것만 다시 설치해요 → { tried, done } */
  async #match(app, { cli = null, first = false } = {}) {
    cli ||= await this.#cli(app);
    for (const n of readdirSync(this.dir)) if (n.startsWith(`.${app}-`)) await rm(join(this.dir, n), { recursive: true, force: true }); // 만들다 꺼진 것
    const rows = await this.#plan(app, cli);
    const had = { ...this.#state(app).plugins };
    const gone = Object.keys(had).filter((n) => !rows.some((r) => r.name === n));
    const fresh = rows.filter((r) => had[r.name] !== r.version);
    const ready = existsSync(join(this.dir, app));
    if (!first && ready && !gone.length && !fresh.length) return { tried: 0, done: 0 };
    for (const name of gone) { await this.#drop(app, cli, name); delete had[name]; this.#save(app, { on: true, plugins: { ...had }, mcps: this.#state(app).mcps }); }
    await this.#write(app, rows);
    if (first || !ready) await cli('marketplace', 'add', join(this.dir, app));
    else if (app === 'claude') await cli('marketplace', 'update', SHARED_MARKET);
    const mcps = rows.flatMap((r) => Object.keys(r.servers));
    let done = 0;
    for (const r of fresh) {
      const id = `${r.name}@${SHARED_MARKET}`;
      try {
        if (app === 'codex') await cli('add', id);
        else if (had[r.name]) await cli('update', id).catch(() => cli('install', id));
        else await cli('install', id);
        had[r.name] = r.version;
        done += 1;
        this.#save(app, { on: true, plugins: { ...had }, mcps });
      } catch (e) { this.warn(`share ${app} ${r.name}`, e?.said || e); }
    }
    if (JSON.stringify(this.#state(app).mcps) !== JSON.stringify(mcps)) this.#save(app, { on: true, plugins: { ...had }, mcps });
    return { tried: fresh.length, done };
  }
}
