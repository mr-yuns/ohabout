// 도구 마켓: 공개 목록(Claude·OpenAI)·MCP Registry·우리 회사·직접 더한 Git 저장소에서 목록을 받아 하나로 합쳐요.
//   · 받아 둔 목록(catalog.json)으로 바로 열고, 오래됐으면(STALE_MS) 뒤에서 새로 받아 바뀌면 onCatalog 로 알려요. 받지 못해도 앞의 목록은 남아요.
//   · 저장소는 git.mjs 로 목록 파일과 표시 파일만 받아요. 꾸러미의 스킬 글은 상세를 열 때, 전체 파일은 추가할 때 받아요.
//   · 다른 저장소를 가리키는 꾸러미는 무엇이 들었는지 열어 봐야 알아요. 열어 보니 스킬·MCP·명령이 없으면 그때 목록에서 빼고 기억해요(none).
//   · Registry 는 부를 때만 묻고 답을 한 시간 기억해요(전체를 훑지 않음).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../../core/i18n/index.mjs';
import { writeWhole } from '../aside.mjs';
import { localError } from '../localError.mjs';
import { MARKET_FILES, categoryOf, helperNeedsFiles, githubOwner, gitUrl, keyOf, manifestFiles, moreFiles, packRoots, parseJson, parseMarket, readPack, registryServer, repoId, safeName, titleOf, webUrl } from './format.mjs';

export const REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0.1/servers';
export const STALE_MS = 6 * 3600e3;
const GRACE_MS = 300; // 첫 마켓이 온 뒤 다른 마켓을 더 기다리는 만큼(보통은 한 번에 다 보이게)
const REGISTRY_KEEP_MS = 3600e3;
const REPO_KEEP_MS = 7 * 24 * 3600e3;
const NO_LOGO_MS = 10 * 60e3; // 그림이 없던 자리를 다시 묻지 않는 동안
const LOGO_MAX = 1024 * 1024;
const PACK_MAX = 80 * 1024 * 1024;
const PACK_FILES_MAX = 6000;
const BUILT_IN = [{ id: 'claude', kind: 'claude', name: 'Claude', url: 'https://github.com/anthropics/claude-plugins-official' }, { id: 'openai', kind: 'openai', name: 'OpenAI', url: 'https://github.com/openai/plugins' }];
// 공식 마켓에 함께 든 다른 회사의 도구: 목록의 주소가 마켓 저장소라, 그 회사의 GitHub 계정을 따로 적어 둬요(그림이 없는 것만)
const MAKERS = { adobe: 'adobe', asana: 'Asana', context7: 'upstash', discord: 'discord', firebase: 'firebase', github: 'github', gitlab: 'gitlabhq', 'laravel-boost': 'laravel', linear: 'linear', playwright: 'microsoft', serena: 'oraios', terraform: 'hashicorp' };
/** 로고로 쓸 GitHub 계정. 공식 마켓에서 만든 곳이 그 회사가 아니면 마켓 주인의 그림을 쓰지 않아요 */
function ownerOf(market, name, author, owner) {
  if (!['claude', 'openai'].includes(market.kind) || owner.toLowerCase() !== githubOwner(market.url).toLowerCase() || /^(anthropic|openai)\b/i.test(author || '')) return owner;
  return MAKERS[keyOf(name)] || '';
}
const V = 3; // 읽은 결과의 모양이 바뀌면 올려요(받아 둔 목록을 새로 읽음)

const hash = (s) => createHash('sha256').update(String(s)).digest('hex');
const fail = (key, params) => localError(t(`main.tools.${key}`, params), { key: `main.tools.${key}`, ...(params ? { params } : {}) });
/** git 오류 → 사람에게 보일 글 */
export const gitProblem = (e) => (e?.local ? e : fail(['offline', 'auth', 'missing', 'large', 'nogit'].includes(e?.kind) ? `git_${e.kind}` : 'git_failed'));
const score = (h) => (h ? (h.skills || h.commands ? 1 : 0) + (h.mcps ? 1 : 0) : 0);
const countOf = (p) => ({ skills: p.skills.length, mcps: p.mcps.length, commands: p.commands.length });
const docsOf = (tree, root) => [...tree.files].filter((f) => (!root || f.startsWith(`${root}/`)) && (f.endsWith('/SKILL.md') || f === 'SKILL.md' || (/(^|\/)(commands|agents)\//.test(f) && f.endsWith('.md')))).slice(0, 600);

export class ToolMarket {
  /**
   * @param {{ dir: string, git: import('./git.mjs').GitReader, fetch?: typeof fetch, now?: () => number, onCatalog?: (c: object) => void, addedId?: (key: string) => string,
   *   shrink?: (buf: Buffer, mime: string) => ({ data: Buffer, mime: string }), builtIn?: object[], registryUrl?: string, warn?: (text: string, e?: Error) => void }} o
   */
  constructor({ dir, git, fetch: fetchImpl = fetch, now = Date.now, onCatalog = () => {}, onFresh = () => {}, addedId = () => '', shrink = (data, mime) => ({ data, mime }), builtIn = BUILT_IN, registryUrl = REGISTRY_URL, warn = () => {} }) {
    Object.assign(this, { dir, git, fetch: fetchImpl, now, onCatalog, onFresh, addedId, shrink, builtIn, registryUrl, warn });
    mkdirSync(join(dir, 'logos'), { recursive: true, mode: 0o700 });
    const kept = parseJson(this.#read('markets.json')) || {};
    this.own = (Array.isArray(kept.git) ? kept.git : []).flatMap((m) => { const url = m && this.#url(m.url); return url ? [{ id: `git-${hash(repoId(url)).slice(0, 10)}`, kind: 'git', name: String(m.name || '').slice(0, 80) || repoName(url), url }] : []; });
    const c = parseJson(this.#read('catalog.json'));
    this.lists = new Map(c?.v === V && c.lists ? Object.entries(c.lists) : []);
    this.none = new Set(c?.v === V && Array.isArray(c.none) ? c.none : []);
    this.company = { url: '', admin: false };
    this.pages = new Map(); // Registry 답: 주소 → { at, items, cursor }
    this.servers = new Map(); // Registry 서버: 이름 → registryServer
    this.packs = new Map(); // 열어 본 꾸러미
    this.noLogo = new Map();
    this.fetching = null;
    this.waiting = []; // 첫 마켓이 오기를 기다리는 화면
    this.sweep();
  }

  #read(name) { try { return readFileSync(join(this.dir, name), 'utf8'); } catch { return ''; } }
  #url(url) { return this.git.allowFile && /^file:\/\//.test(url || '') ? url : gitUrl(url); }
  #save() { try { writeWhole(join(this.dir, 'catalog.json'), JSON.stringify({ v: V, lists: Object.fromEntries(this.lists), none: [...this.none].slice(-2000) })); } catch (e) { this.warn('catalog', e); } }
  #saveOwn(list) { writeWhole(join(this.dir, 'markets.json'), JSON.stringify({ v: 1, git: list.map(({ url, name }) => ({ url, name })) })); this.own = list; }

  /** 열어 본 뒤 오래 쓰지 않은 저장소를 치워요(목록의 저장소는 남김) */
  sweep() {
    const root = this.git.dir;
    let names = [];
    try { names = readdirSync(root); } catch { return; }
    for (const n of names) if (n.startsWith('x-')) { try { if (this.now() - statSync(join(root, n)).mtimeMs > REPO_KEEP_MS) rmSync(join(root, n), { recursive: true, force: true }); } catch { /* 다음에 */ } }
  }

  /** 목록을 받는 저장소들(보이는 차례이자 이기는 차례) */
  sources() { return [...(this.company.url ? [{ id: 'company', kind: 'company', name: t('main.tools.company'), url: this.company.url }] : []), ...this.builtIn, ...this.own]; }

  /** 우리 회사 마켓 주소(서버가 줌). 바뀌면 목록을 다시 받아요 */
  setCompany({ url = '', admin = false } = {}) {
    const next = { url: this.#url(url) || '', admin: !!admin };
    if (next.url === this.company.url && next.admin === this.company.admin) return;
    const moved = next.url !== this.company.url;
    this.company = next;
    if (moved && this.lists.get('company')?.url !== next.url) this.lists.delete('company');
    this.#tell();
    if (moved && next.url && !this.lists.has('company')) this.refresh({ only: ['company'] }).catch(() => {});
  }

  view() {
    const markets = this.sources().map((m) => { const l = this.lists.get(m.id); return { id: m.id, kind: m.kind, name: m.kind === 'git' ? l?.title || m.name : m.name, url: m.url, count: l ? l.entries.filter((e) => this.#shown(m.id, e)).length : 0, error: l?.error ? gitProblem({ kind: l.error }).message : '', own: m.kind === 'git', ...(m.kind === 'company' ? { canSet: this.company.admin } : {}) }; });
    if (!this.company.url && this.company.admin) markets.unshift({ id: 'company', kind: 'company', name: t('main.tools.company'), url: '', count: 0, error: '', own: false, canSet: true });
    markets.push({ id: 'registry', kind: 'registry', name: 'MCP Registry', url: 'https://registry.modelcontextprotocol.io', count: 0, error: '', own: false });
    return { at: Math.max(0, ...[...this.lists.values()].map((l) => l.at || 0)), markets, items: [...this.#merged().values()].map((g) => this.#item(g)).sort((a, b) => a.title.localeCompare(b.title)) };
  }
  #tell() { this.onCatalog(this.view()); }
  #shown(market, e) { return !e.none && !this.none.has(this.#noneKey(market, e)); }
  #noneKey(market, e) { return hash(`${market}\0${e.key}\0${JSON.stringify(e.source)}`).slice(0, 24); }
  /** 같은 이름끼리 묶음: key → [{ market, e }] */
  #merged() {
    const out = new Map();
    for (const m of this.sources()) for (const e of this.lists.get(m.id)?.entries || []) if (this.#shown(m.id, e)) { if (!out.has(e.key)) out.set(e.key, []); out.get(e.key).push({ market: m, e }); }
    return out;
  }
  #item(group) {
    // 로고·표시 이름은 갖춘 쪽(OpenAI 것)이 먼저, 설명은 있는 것
    const nice = [...group].sort((a, b) => (b.e.logo ? 1 : 0) - (a.e.logo ? 1 : 0) || (b.market.kind === 'openai' ? 1 : 0) - (a.market.kind === 'openai' ? 1 : 0));
    const titled = nice.find((x) => x.e.title)?.e.title;
    const known = group.map((x) => x.e.has).filter(Boolean);
    const kind = known.length && !known.some((h) => h.skills || h.commands) ? 'mcp' : known.length && !known.some((h) => h.mcps) && known.every((h) => h.skills === 1 && !h.commands) ? 'skill' : 'plugin';
    const category = nice.map((x) => x.e.cat).find((c) => c && c !== 'other') || 'other';
    return { key: group[0].e.key, name: group[0].e.name, title: titled || titleOf(group[0].e.name), desc: nice.map((x) => x.e.desc).find(Boolean) || '', kind, category, markets: group.map((x) => x.market.id), hasLogo: this.#logoSources(group).length > 0, addedId: this.addedId(group[0].e.key) };
  }

  /** 화면의 toolsCatalog: 받아 둔 것이 있으면 바로, 없으면 먼저 온 마켓부터(나머지는 오는 대로 onCatalog). force 면 새로 받은 뒤, whole 이면 받는 중인 것까지 기다려 답해요 */
  async catalog({ force = false, whole = false } = {}) {
    const have = this.sources().some((m) => this.lists.get(m.id)?.entries.length);
    const old = this.sources().some((m) => this.now() - (this.lists.get(m.id)?.tried || 0) > STALE_MS);
    if (force) await this.refresh();
    else if (whole && this.fetching) await this.fetching;
    else if (!have && whole) await this.refresh();
    else if (!have) await Promise.race([this.refresh(), new Promise((r) => { this.waiting.push(() => setTimeout(r, GRACE_MS)); })]);
    else if (old) this.refresh().catch(() => {});
    return this.view();
  }

  /** 목록을 새로 받아요(함께 부르면 한 번만). 바뀌었으면 onCatalog */
  refresh({ only = null } = {}) {
    if (this.fetching && !only) return this.fetching;
    const before = JSON.stringify(this.view());
    const list = this.sources().filter((m) => !only || only.includes(m.id));
    const work = Promise.all(list.map(async (m) => {
      const first = !this.lists.get(m.id)?.entries.length;
      await this.#load(m);
      if (!first || !this.lists.get(m.id)?.entries.length || list.length < 2) return;
      this.waiting.splice(0).forEach((r) => r()); // 처음 받는 마켓은 다른 마켓을 기다리지 않고 바로 보여요
      this.#tell();
    })).then(() => {
      for (const id of [...this.lists.keys()]) if (!this.sources().some((m) => m.id === id)) this.lists.delete(id);
      this.#save();
      const after = this.view();
      if (JSON.stringify({ ...after, at: 0 }) !== JSON.stringify({ ...JSON.parse(before), at: 0 })) this.onCatalog(after);
      this.onFresh(); // 보이는 것이 같아도 새 판이 왔을 수 있어요
    });
    if (only) return work;
    this.fetching = work.finally(() => { this.fetching = null; });
    return this.fetching;
  }

  /** 앱이 켜지고 조금 뒤: 처음 열 때 기다리지 않게 목록과 앞에 세우는 도구의 로고를 받아 둬요 */
  async warm(keys) {
    const old = this.sources().some((m) => this.now() - (this.lists.get(m.id)?.tried || 0) > STALE_MS);
    if (old) await this.refresh();
    await this.logos(keys);
  }

  async #load(m) {
    const old = this.lists.get(m.id);
    try {
      const tree = await this.git.open(`m-${m.id}`, m.url);
      const base = { at: this.now(), tried: this.now(), url: m.url, error: '' };
      if (old && old.head === tree.head && old.url === m.url && !old.error) { this.lists.set(m.id, { ...old, ...base }); return; }
      const { title, entries } = await this.#entries(tree, m);
      if (this.sources().some((x) => x.id === m.id && x.url === m.url)) this.lists.set(m.id, { ...base, head: tree.head, title, entries });
    } catch (e) {
      this.warn(`market ${m.id}`, e);
      this.lists.set(m.id, { at: 0, entries: [], head: '', title: '', ...(old || {}), url: m.url, tried: this.now(), error: e?.kind || 'failed' });
    }
  }

  /** 저장소 하나의 꾸러미들. 목록 파일이 없으면 꾸러미·스킬 폴더를 찾아요 */
  async #entries(tree, m) {
    const found = MARKET_FILES.filter((f) => tree.files.has(f));
    await tree.readMany(found);
    let title = '';
    const rows = [];
    for (const f of found) { const p = parseMarket(parseJson(tree.text(f))); if (!p) continue; title ||= p.title; for (const e of p.plugins) if (!rows.some((r) => r.key === e.key)) rows.push(e); }
    if (!rows.length) for (const root of packRoots(tree.files)) { const name = root.split('/').pop() || repoName(m.url); rows.push({ name, key: keyOf(name), title: '', desc: '', category: '', version: '', author: '', homepage: '', source: { type: 'path', path: root }, bare: true }); }
    const local = rows.filter((e) => e.source.type === 'path');
    await tree.readMany(local.flatMap((e) => manifestFiles(tree.files, e.source.path)));
    await tree.readMany([...local.flatMap((e) => moreFiles({ files: tree.files, text: tree.text, root: e.source.path })), ...local.filter((e) => e.bare).flatMap((e) => docsOf(tree, e.source.path).slice(0, 40))]);
    const entries = [];
    const ownRepo = rows.length === 1;
    for (const e of rows) {
      const homeOwner = githubOwner(e.homepage);
      if (e.source.type === 'git') { entries.push({ ...e, cat: categoryOf(e.category), has: null, logo: '', owner: githubOwner(e.source.url) || homeOwner }); continue; }
      const p = readPack({ files: tree.files, text: tree.text, root: e.source.path, entry: e.bare ? null : e, fallbackName: e.name });
      if (!p.usable) continue;
      const name = e.bare ? p.name : e.name;
      entries.push({ name, key: keyOf(name), title: p.title === titleOf(p.name) && !e.title ? '' : p.title, desc: p.desc, cat: p.category, version: p.version, author: p.author, homepage: p.website, source: e.source, ...(e.inline ? { inline: e.inline } : {}), has: countOf(p), stamp: tree.stamp(e.source.path) || tree.head, logo: p.logo ? (e.source.path ? `${e.source.path}/${p.logo}` : p.logo) : '', owner: ownerOf(m, name, p.author, homeOwner || githubOwner(m.url)), ...(e.bare ? { bare: true } : {}) });
    }
    return { title: ownRepo && !found.length ? entries[0]?.title || title : title, entries };
  }

  // ---------- 상세·받기

  /** 묶음 하나를 열어 무엇이 들었는지 읽어요 → { market, e, tree, root, pack } */
  async #open({ market, e }) {
    const id = `${market.id}\0${e.key}\0${e.stamp || JSON.stringify(e.source)}`;
    const kept = this.packs.get(id);
    if (kept) return kept;
    const ext = e.source.type === 'git';
    let tree;
    try {
      if (ext) tree = await this.git.open(`x-${hash(repoId(e.source.url)).slice(0, 16)}`, e.source.url, e.source);
      else { const head = this.lists.get(market.id)?.head; tree = await this.git.open(`m-${market.id}`, market.url, head ? { sha: head } : {}); }
      const out = await openPack(tree, e.source.path, e.bare ? null : e, e.name);
      const got = { market, e, ...out };
      this.packs.set(id, got);
      if (this.packs.size > 60) this.packs.delete(this.packs.keys().next().value);
      if (!out.pack.usable) { this.none.add(this.#noneKey(market.id, e)); this.#save(); }
      return got;
    } catch (err) { throw gitProblem(err); }
  }

  /** 같은 이름의 묶음 가운데 스킬과 MCP 가 다 되는 쪽을 골라요. 이미 아는 것으로 정해지지 않을 때만 다른 저장소를 열어 봐요 */
  async pick(key, market = '') {
    const group = this.#merged().get(keyOf(key));
    if (!group) throw fail('notInList');
    const only = market && group.find((x) => x.market.id === market);
    const list = only ? [only] : group;
    const known = list.filter((x) => x.e.has).sort((a, b) => score(b.e.has) - score(a.e.has));
    if (known[0] && (score(known[0].e.has) === 2 || known.length === list.length)) return this.#open(known[0]);
    const opened = await Promise.allSettled(list.map((x) => this.#open(x)));
    const ok = opened.filter((r) => r.status === 'fulfilled').map((r) => r.value).filter((x) => x.pack.usable).sort((a, b) => score(countOf(b.pack)) - score(countOf(a.pack)));
    if (ok[0]) return ok[0];
    const bad = opened.find((r) => r.status === 'rejected');
    if (bad) throw bad.reason;
    this.#tell(); // 쓸 것이 없는 묶음은 목록에서 빠졌어요
    throw fail('nothingUsable');
  }

  async detail(key) {
    const k = keyOf(key);
    const group = this.#merged().get(k);
    if (!group && k.includes('/')) {
      const s = await this.server(k);
      const host = s.mcp.def.url ? hostOf(s.mcp.def.url) : '';
      return { ...this.#serverItem(s), long: s.desc, version: s.version, license: '', website: s.website, author: s.author, prompts: [], parts: [{ kind: 'mcp', name: s.title, desc: s.desc, host, command: commandText(s.mcp.def) }], needs: s.needs };
    }
    const { pack } = await this.pick(k);
    return { ...this.#item(group), ...packDetail(pack) };
  }

  /** 추가할 파일들까지 받아요 → { pack, files: [{ path, data, exec }], version, stamp, market, source, logo } */
  async take(key, market = '') {
    const got = await this.pick(key, market);
    const out = await takeFiles(got).catch((e) => { throw gitProblem(e); });
    const logo = (await this.logos([key]))[keyOf(key)] || '';
    return { ...out, version: got.pack.version || got.e.version, stamp: stampOf(got.e, got), market: got.market, title: this.#item(this.#merged().get(keyOf(key)) || [got]).title, logo };
  }
  /** 추가한 도구의 새 판(없으면 null) → { stamp, version } */
  latest(key, market) {
    const x = this.#merged().get(keyOf(key))?.find((y) => y.market.id === market);
    return x ? { stamp: stampOf(x.e), version: x.e.version || '' } : null;
  }

  // ---------- 직접 더한 저장소

  /** 주소 하나를 열어 봐요 → { tree, url, ref, path, market: 목록 파일이 있음, roots } */
  async look(url, { ref = '', path = '' } = {}) {
    const at = this.#url(url);
    if (!at) throw fail('badGitUrl');
    try {
      const tree = await this.git.open(`x-${hash(repoId(at)).slice(0, 16)}`, at, { ref });
      return { tree, url: at, ref, path, market: !path && MARKET_FILES.some((f) => tree.files.has(f)), roots: packRoots(tree.files, path) };
    } catch (e) { throw gitProblem(e); }
  }
  async add(url) {
    const at = this.#url(url);
    if (!at) throw fail('badGitUrl');
    const known = this.sources().find((m) => repoId(m.url) === repoId(at));
    if (known) return this.view().markets.find((m) => m.id === known.id);
    const m = { id: `git-${hash(repoId(at)).slice(0, 10)}`, kind: 'git', name: repoName(at), url: at };
    try {
      const tree = await this.git.open(`m-${m.id}`, at);
      const { title, entries } = await this.#entries(tree, m);
      if (!entries.length) throw fail('nothingInRepo');
      this.lists.set(m.id, { at: this.now(), tried: this.now(), url: at, error: '', head: tree.head, title, entries });
      this.#saveOwn([...this.own, { ...m, name: title || m.name }]);
    } catch (e) { rmSync(join(this.git.dir, `m-${m.id}.git`), { recursive: true, force: true }); throw gitProblem(e); }
    this.#save();
    this.#tell();
    return this.view().markets.find((x) => x.id === m.id);
  }
  remove(id) {
    if (!this.own.some((m) => m.id === id)) throw fail('notInList');
    this.#saveOwn(this.own.filter((m) => m.id !== id));
    this.lists.delete(id);
    rmSync(join(this.git.dir, `m-${id}.git`), { recursive: true, force: true });
    this.#save();
    this.#tell();
    return this.view();
  }

  // ---------- MCP Registry

  async #registry(path) {
    const kept = this.pages.get(path);
    if (kept && this.now() - kept.at < REGISTRY_KEEP_MS) return kept.json;
    let json;
    try {
      const res = await this.fetch(`${this.registryUrl}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20e3) });
      if (!res.ok) throw new Error(`status ${res.status}`);
      json = await res.json();
    } catch (e) { this.warn('registry', e); throw fail('registryFailed'); }
    this.pages.set(path, { at: this.now(), json });
    if (this.pages.size > 200) this.pages.delete(this.pages.keys().next().value);
    return json;
  }
  #serverItem(s) { return { key: s.key, name: s.name, title: s.title, desc: s.desc, kind: 'mcp', category: s.category, markets: ['registry'], hasLogo: !!(s.icon || githubOwner(s.repo)), addedId: this.addedId(s.key) }; }

  async search({ market = 'registry', q = '', cursor = '' } = {}) {
    const word = String(q).trim().slice(0, 100);
    if (market !== 'registry') {
      const low = word.toLowerCase();
      return { items: this.view().items.filter((i) => (!market || i.markets.includes(market)) && (!low || `${i.title} ${i.name} ${i.desc}`.toLowerCase().includes(low))), cursor: '' };
    }
    const query = new URLSearchParams({ version: 'latest', limit: '40', ...(word ? { search: word } : {}), ...(cursor ? { cursor: String(cursor).slice(0, 500) } : {}) });
    const json = await this.#registry(`?${query}`);
    const items = [];
    for (const row of Array.isArray(json.servers) ? json.servers : []) {
      const s = registryServer(row);
      if (!s || items.some((i) => i.key === s.key)) continue;
      this.servers.set(s.key, s);
      items.push(this.#serverItem(s));
    }
    return { items, cursor: String(json.metadata?.nextCursor || '') };
  }
  /** Registry 의 서버 하나(찾아 둔 것, 없으면 이름으로 물음) */
  async server(key, { fresh = false } = {}) {
    const k = keyOf(key);
    if (!fresh && this.servers.has(k)) return this.servers.get(k);
    const json = await this.#registry(`?${new URLSearchParams({ search: k, version: 'latest', limit: '20' })}`);
    for (const row of Array.isArray(json.servers) ? json.servers : []) { const s = registryServer(row); if (s) this.servers.set(s.key, s); }
    if (!this.servers.has(k)) throw fail('notInList');
    return this.servers.get(k);
  }

  // ---------- 로고

  #logoSources(group) {
    const out = [];
    for (const { market, e } of [...group].sort((a, b) => (b.market.kind === 'openai' ? 1 : 0) - (a.market.kind === 'openai' ? 1 : 0))) if (e.logo) out.push({ id: `git ${market.id} ${e.logo} ${e.stamp}`, market, path: e.logo });
    for (const { market, e } of group) { const p = this.packs.get(`${market.id}\0${e.key}\0${e.stamp || JSON.stringify(e.source)}`); if (p?.pack.logo && !e.logo) out.push({ id: `ext ${e.key} ${p.tree.head}`, tree: p.tree, path: p.root ? `${p.root}/${p.pack.logo}` : p.pack.logo }); }
    // 저장소 주인의 그림: 남의 저장소를 가리키는 것이 먼저(공식 목록을 만든 곳의 그림보다 그 서비스의 것)
    const owners = [...new Set([...group].sort((a, b) => (b.e.source.type === 'git' ? 1 : 0) - (a.e.source.type === 'git' ? 1 : 0)).map((x) => x.e.owner).filter(Boolean))];
    for (const o of owners) out.push(avatar(o));
    return out;
  }
  /** → { key: data URL | '' }. 받은 것은 앱 폴더에 두고 다시 받지 않아요 */
  async logos(keys) {
    const merged = this.#merged();
    const want = [...new Set((Array.isArray(keys) ? keys : []).map(keyOf))].slice(0, 200).map((key) => {
      const group = merged.get(key);
      const s = this.servers.get(key);
      return { key, sources: group ? this.#logoSources(group) : s ? [...(s.icon ? [{ id: `url ${s.icon}`, url: s.icon }] : []), ...(githubOwner(s.repo) ? [avatar(githubOwner(s.repo))] : [])] : [] };
    });
    // 저장소에 든 그림은 저장소마다 한 번에 받아요
    const need = new Map();
    for (const w of want) { const s = w.sources[0]; if (s?.market && !this.#keptLogo(s)) need.set(s.market.id, { market: s.market, paths: [...(need.get(s.market.id)?.paths || []), s.path] }); }
    const trees = new Map();
    await Promise.all([...need.values()].map(async ({ market, paths }) => {
      try { const tree = await this.git.open(`m-${market.id}`, market.url, { sha: this.lists.get(market.id)?.head || '' }); await tree.readMany(paths, { max: 60 * 1024 * 1024 }); trees.set(market.id, tree); } catch (e) { this.warn('logos', e); }
    }));
    const out = {};
    let next = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < want.length) {
        const { key, sources } = want[next++];
        out[key] = '';
        for (const s of sources) { out[key] = this.#keptLogo(s) || await this.#logo(s, trees); if (out[key]) break; }
      }
    }));
    return out;
  }
  #logoFile(s) { return join(this.dir, 'logos', hash(s.id).slice(0, 32)); }
  #keptLogo(s) { try { return readFileSync(this.#logoFile(s), 'utf8'); } catch { return ''; } }
  async #logo(s, trees) {
    if (this.now() - (this.noLogo.get(s.id) || 0) < NO_LOGO_MS) return '';
    try {
      let data;
      if (s.url) data = await this.#picture(s.url);
      else {
        const tree = s.tree || trees.get(s.market.id) || await this.git.open(`m-${s.market.id}`, s.market.url, { sha: this.lists.get(s.market.id)?.head || '' });
        data = (await tree.readMany([s.path])).get(s.path);
      }
      const url = dataUrl(data, this.shrink);
      if (url) { writeWhole(this.#logoFile(s), url); return url; }
    } catch (e) { this.warn('logo', e); return ''; } // 인터넷이 끊긴 것일 수 있어 없는 것으로 적지 않아요
    this.noLogo.set(s.id, this.now());
    return '';
  }
  async #picture(url) {
    let at = url;
    for (let hop = 0; hop < 4; hop++) {
      const u = new URL(at);
      if (!webUrl(at) || u.port || /^\[|^[\d.]+$|^localhost$|\.(local|internal|lan|home|corp)$/i.test(u.hostname) || !u.hostname.includes('.')) return null; // 이 Mac 안이나 사내 주소는 부르지 않아요
      const res = await this.fetch(at, { redirect: 'manual', signal: AbortSignal.timeout(15e3), headers: { accept: 'image/*' } });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { at = new URL(res.headers.get('location'), at).href; continue; }
      if (!res.ok || Number(res.headers.get('content-length')) > LOGO_MAX) return null;
      const parts = [];
      let size = 0;
      for await (const c of res.body) { size += c.length; if (size > LOGO_MAX) return null; parts.push(c); }
      return Buffer.concat(parts);
    }
    return null;
  }
}

const avatar = (owner) => ({ id: `avatar ${owner.toLowerCase()}`, url: `https://github.com/${owner}.png?size=128` });
export const repoName = (url) => safeName(String(url).replace(/\/+$/, '').split(/[/:]/).pop().replace(/\.git$/, '')) || 'tools';
export const hostOf = (url) => { try { return new URL(String(url).replace(/\$\{[^}]*\}/g, 'x')).host; } catch { return ''; } };
// 이 Mac 에서 도는 명령: stdio 는 띄우는 명령, 원격은 로그인 머리글을 만드는 명령(헤더 명령도 이 Mac 에서 돌아요)
export const commandText = (def) => (def.type === 'stdio' ? [def.command, ...def.args].map((a) => (/^[\w@%+=:,./${}-]+$/.test(a) ? a : JSON.stringify(a))).join(' ').slice(0, 500) : String(def.helper || '').slice(0, 500));
const stampOf = (e, got = null) => e.stamp || (e.source.type === 'git' ? e.source.sha || e.version || got?.tree.head || '' : '');

/** 그림 바이트 → data URL. 앞머리 바이트로 종류를 보고, 큰 그림은 줄여요. 그림이 아니면 '' */
export function dataUrl(buf, shrink = (data, mime) => ({ data, mime })) {
  if (!buf?.length || buf.length > 4 * LOGO_MAX) return '';
  const head = buf.toString('latin1', 0, 16);
  const mime = head.startsWith('\x89PNG') ? 'image/png' : head.startsWith('\xff\xd8\xff') ? 'image/jpeg' : head.startsWith('GIF8') ? 'image/gif' : head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP' ? 'image/webp' : /<svg[\s>]/i.test(buf.toString('utf8', 0, 2000)) ? 'image/svg+xml' : '';
  if (!mime) return '';
  const r = mime === 'image/svg+xml' ? { data: buf, mime } : shrink(buf, mime);
  return r.data.length > (mime === 'image/svg+xml' ? 300 * 1024 : LOGO_MAX) ? '' : `data:${r.mime};base64,${Buffer.from(r.data).toString('base64')}`;
}

/** 저장소의 한 자리를 꾸러미로 읽어요(스킬·명령의 설명까지) */
export async function openPack(tree, root, entry, fallbackName) {
  await tree.readMany([...manifestFiles(tree.files, root), ...docsOf(tree, root)]);
  await tree.readMany(moreFiles({ files: tree.files, text: tree.text, root }));
  return { tree, root, pack: readPack({ files: tree.files, text: tree.text, root, entry, fallbackName }) };
}
/** 꾸러미의 파일 전부. 저장소가 너무 크면 스킬·명령·에이전트 폴더와 표시 파일만 받아요(앱에서 띄우는 MCP 의 파일이 필요하면 그만둠) */
export async function takeFiles({ tree, root, pack }) {
  const cut = (f) => (root ? f.slice(root.length + 1) : f);
  const all = [...tree.files].filter((f) => (!root || f.startsWith(`${root}/`)) && !/(^|\/)(node_modules|\.github|\.git)\//.test(cut(f)));
  const dirs = [...pack.skills.map((s) => s.dir), 'commands', 'agents'].filter(Boolean);
  const part = all.filter((f) => dirs.some((d) => cut(f).startsWith(`${d}/`)) || !cut(f).includes('/') || /^\.(claude|codex)-plugin\/|^assets\/(icon|logo)/.test(cut(f)));
  const read = async (list) => { if (list.length > PACK_FILES_MAX) throw Object.assign(new Error('git large'), { kind: 'large' }); return tree.readMany(list, { max: PACK_MAX }); };
  let got;
  try { got = await read(all); } catch (e) {
    if (e?.kind !== 'large' || pack.mcps.some((m) => helperNeedsFiles(m.def.helper) || /\$\{\w*(PLUGIN_ROOT|extensionPath)\}|^\.{1,2}\//.test(JSON.stringify([m.def.command, m.def.args]))) || part.length === all.length) throw e;
    got = await read(part);
  }
  return { pack, files: [...got].map(([f, data]) => ({ path: cut(f), data, exec: tree.isExec(f) })) };
}
export function packDetail(pack) {
  return {
    long: pack.long, version: pack.version, license: pack.license, website: pack.website, author: pack.author, prompts: pack.prompts, needs: pack.needs,
    parts: [...pack.mcps.map((m) => ({ kind: 'mcp', name: m.name, desc: '', host: m.def.url ? hostOf(m.def.url) : '', command: commandText(m.def) })),
      ...pack.skills.map((s) => ({ kind: 'skill', name: s.name, desc: s.desc, host: '', command: '' })),
      ...pack.commands.map((c) => ({ kind: 'command', name: c.name, desc: c.desc, host: '', command: '' })),
      ...pack.agents.map((a) => ({ kind: 'agent', name: a.name, desc: a.desc, host: '', command: '' }))],
  };
}
