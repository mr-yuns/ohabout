// 도구 기능의 창구: 마켓(market)·추가한 도구(store)·이음(link)을 묶어 화면(window.room.tools*)과 폰(remoteAi)이 부르는 함수로 내놓아요.
// 입력은 여기서 확인해요. 메인(main.mjs)은 폴더 고르기·브라우저 열기·알림 보내기만 넘겨요.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { cleanRel, githubOwner, gitUrl, goodRef, keyOf, mcpDef, needsOf, packRoots, readPack, repoId, safeName, secretDef, serverName, splitCommand, titleOf } from './format.mjs';
import { FoundTools, lockDef, marketOf, openFolder } from './found.mjs';
import { GitReader } from './git.mjs';
import { ToolLinks } from './link.mjs';
import { ToolMarket, dataUrl, gitProblem, hostOf, openPack, packDetail, repoName, takeFiles } from './market.mjs';
import { each, loadFolder } from './packs.mjs';
import { ToolSecrets } from './secrets.mjs';
import { serviceOf } from './services.mjs';
import { ToolShare } from './share.mjs';
import { ToolStore, fail } from './store.mjs';

const ADD_WAIT_MS = 15e3; // 추가할 때 연결 확인을 기다리는 만큼. 더 걸리면 '확인 중'으로 답하고 끝나면 알려요
const SEND_WAIT_MS = 6000; // 막 켠 도구의 확인을 보내기 전에 기다리는 만큼(확인을 시작한 때부터)
const RECHECK_MS = 10 * 60e3;
const CHECKS = 4; // 한꺼번에 이어 보는 도구 수(npx 가 한꺼번에 여럿 뜨지 않게)
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const waitAtMost = (work, ms) => { let timer; return Promise.race([work, new Promise((r) => { timer = setTimeout(r, ms); })]).finally(() => clearTimeout(timer)); };

/** 붙여 넣은 주소를 가려요 → { git: { url, ref, path } } | { mcp: 주소 } | { both: 주소 }(열어 봐야 앎) | null */
export function linkKind(raw) {
  const s = String(raw || '').trim();
  try {
    const page = /^https:\/\/(?:www\.)?(github\.com|gitlab\.com|bitbucket\.org)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:-\/)?(?:tree|blob|src)\/([^/?#]+)(?:\/([^?#]*))?)?\/?(?:[?#].*)?$/i.exec(s);
    if (page) {
      const path = cleanRel(decodeURIComponent(page[5] || '').replace(/(^|\/)SKILL\.md$/i, ''));
      const ref = page[4] ? decodeURIComponent(page[4]) : '';
      return path === null || (ref && !goodRef(ref)) ? null : { git: { url: `https://${page[1].toLowerCase()}/${page[2]}/${page[3]}`, ref, path } };
    }
    if (/^[A-Za-z0-9][\w-]*\/[\w.-]+$/.test(s)) return { git: { url: `https://github.com/${s}`, ref: '', path: '' } };
    if (/\.git$/.test(s) || /^(ssh:|[\w.-]+@[\w.-]+:)/.test(s)) { const url = gitUrl(s); return url ? { git: { url, ref: '', path: '' } } : null; }
    const u = new URL(s);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return null;
    return u.protocol === 'https:' && gitUrl(s) ? { both: s } : { mcp: s };
  } catch { return null; }
}

export class Tools {
  /**
   * @param {{ dir: string, safeStorage: object, env?: () => object, loginPath?: () => Promise<string>, openExternal?: (url: string) => void, pickFolder?: () => Promise<string|null>, shrink?: Function,
   *   onCatalog?: Function, onChanged?: Function, fetch?: typeof fetch, warn?: Function, share?: object, git?: GitReader, market?: object, loginMs?: number, home?: string }} o
   */
  constructor({ dir, safeStorage, env, loginPath, openExternal, pickFolder = async () => null, shrink, onCatalog = () => {}, onChanged = () => {}, fetch: fetchImpl, warn = () => {}, share = null, git = null, market = {}, loginMs, home }) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    dir = realpathSync(dir); // Codex 는 스킬을 실제 경로로 알아봐요(링크를 거친 경로로 부르면 본문이 실리지 않음, 실측)
    Object.assign(this, { dir, pickFolder, warn, onChanged });
    this.secrets = new ToolSecrets({ file: join(dir, 'secrets.bin'), safeStorage });
    this.links = new ToolLinks({ secrets: this.secrets, env, loginPath, openExternal, fetch: fetchImpl, warn, loginMs, noticed: (id, mcp, patch) => this.store.noticed(id, mcp, patch), needs: (tool) => this.store.needs(tool), rootOf: (tool) => this.store.packDir(tool), dataOf: (tool) => this.store.dataDir(tool) });
    this.store = new ToolStore({
      dir, secrets: this.secrets, warn, probe: (tool, mcp) => this.links.check(tool, mcp),
      onChange: ({ ids, runs }) => { if (runs) { for (const id of ids) this.links.moved(id, this.store.tools.find((x) => x.id === id) || null); } this.#tell(); },
    });
    this.market = new ToolMarket({ dir, git: git || new GitReader({ dir: join(dir, 'git'), env }), ...(fetchImpl ? { fetch: fetchImpl } : {}), shrink, warn, addedId: (key) => this.store.addedId(key), ...market, onCatalog, onFresh: () => { this.updates().catch((e) => warn('updates', e)); } });
    this.foundTools = new FoundTools({ dir, home, env, store: this.store, items: () => this.market.view().items, warn });
    this.sharer = share ? new ToolShare({ dir, store: this.store, secrets: this.secrets, env, warn, ...share }) : null; // share: { locate, own } (없으면 '다른 앱에서도 사용'을 할 수 없음)
    this.telling = null;
    this.importing = Promise.resolve();
    this.waiting = new Map(); // 연결 확인을 기다리는 도구의 id → 그 확인이 끝나는 때
    this.checking = new Map(); // 지금 이어 보는 도구의 id → 그 확인
    this.fresh = new Map(); // 내가 켜거나 추가해 시작한 확인 id → { work, at }. 뒤에서 가끔 다시 보는 것은 아님(보낼 때마다 기다리지 않게)
    this.rechecked = 0;
  }
  close() { this.links.close(); }

  /** 실행에 실을 도구(runs.mjs 의 재료). 연결하지 못했던 것은 가끔 뒤에서 다시 확인해, 인터넷이 돌아오면 저절로 다시 쓰여요 */
  ready() { this.recheck(); return this.store.ready(); }
  /** 방금 켜거나 추가해 연결을 확인하는 중인 도구가 있는지 */
  pending() { return this.fresh.size > 0; }
  /** 막 켠 도구가 바로 보낸 말에서 빠지지 않게, 도는 확인을 잠깐 기다려요. 처음 받느라 오래 걸리는 것(npx 등)은 다음 말부터 실려요 */
  async settled(ms = SEND_WAIT_MS) {
    const now = Date.now();
    await Promise.all([...this.fresh.values()].map(({ work, at }) => (at + ms > now ? waitAtMost(work.catch(() => {}), at + ms - now) : null)));
  }
  /** 그 앱(claude·codex)에 등록해 둔 것의 이름 { plugins, mcps }. 앱 안의 실행에서는 꺼요 */
  shared(app) { return this.sharer?.names(app) || null; }
  recheck(gap = RECHECK_MS) {
    if (Date.now() - this.rechecked < gap) return;
    this.rechecked = Date.now();
    void this.#checkAll(this.store.tools.filter((x) => x.on && !this.checking.has(x.id) && x.mcps.some((m) => m.state === 'failed' || m.state === 'checking')).map((x) => x.id), true);
  }
  /** 하나를 바로 이어 봐요. 앞의 확인이 돌고 있으면 끊고 새로 해요(link.check) */
  #check(id, quiet = false) {
    const work = this.store.check(id);
    this.checking.set(id, work);
    if (!quiet) this.fresh.set(id, { work, at: Date.now() });
    const end = () => { if (this.checking.get(id) === work) this.checking.delete(id); if (this.fresh.get(id)?.work === work) this.fresh.delete(id); };
    work.then(end, end);
    return work;
  }
  /** 몇 개씩 이어 봐요. 줄 서 있거나 이미 도는 것은 그것을 함께 기다리고, 기다리는 사이 지웠거나 확인이 끝난 것은 넘어가요. */
  async #checkAll(ids, quiet = false) {
    const before = ids.flatMap((id) => this.waiting.get(id) || []);
    const list = ids.filter((id) => !this.waiting.has(id));
    const ends = new Map();
    for (const id of list) this.waiting.set(id, new Promise((ok) => { ends.set(id, ok); }));
    await each(list, async (id) => {
      this.waiting.delete(id);
      try { if (this.store.tools.find((x) => x.id === id)?.mcps.some((m) => m.state !== 'ready')) await (this.checking.get(id) || this.#check(id, quiet)); } catch (e) { this.warn('check', e); } finally { ends.get(id)(); }
    }, CHECKS);
    await Promise.all(before);
  }

  #tell() { this.telling ??= new Promise((r) => { setTimeout(r, 60); }).then(async () => { this.telling = null; this.onChanged(await this.mine()); }).catch((e) => this.warn('changed', e)); }

  // ---------- 둘러보기
  catalog(o) { return this.market.catalog({ force: o?.force === true, whole: o?.whole === true }); }
  search(o) { return this.market.search({ market: text(o?.market, 60) || 'registry', q: text(o?.q, 100), cursor: text(o?.cursor, 500) }); }
  async logos(keys) {
    const list = (Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k.length <= 300).slice(0, 200);
    const mine = Object.fromEntries(list.flatMap((k) => { const l = this.store.logo(k); return l ? [[k, l]] : []; }));
    for (const k of list) { const f = this.foundTools.logoFile(k); if (f) mine[k] = dataUrl(f.data, this.market.shrink); }
    const rest = list.filter((k) => !mine[k] && !k.startsWith('found:'));
    const got = rest.length ? await this.market.logos(rest) : {};
    return Object.fromEntries(list.map((k) => [k, mine[k] || got[keyOf(k)] || '']));
  }
  async detail(key) {
    const k = text(key, 300);
    const added = this.store.byKey(k);
    if (added && !added.market) return this.#ownDetail(added);
    try { return await this.market.detail(k); } catch (e) { if (added) return this.#ownDetail(added); throw e; }
  }
  /** 마켓에 없는 도구(폴더·주소·명령으로 추가한 것)의 상세 */
  async #ownDetail(tool) {
    const mine = await this.store.mine(tool);
    const web = tool.source?.type === 'git' && /^https:/.test(tool.source.url) ? tool.source.url : '';
    return {
      key: tool.key, name: tool.name, title: tool.title, desc: tool.desc, kind: tool.kind, category: 'other', markets: tool.market ? [tool.market] : [], hasLogo: !!tool.logo, addedId: tool.id,
      ...packDetail({ ...tool.pack, mcps: tool.mcps, long: tool.desc, version: tool.version, license: '', website: web, author: '', prompts: [], needs: mine.needs }),
    };
  }

  // ---------- 내 도구
  async mine() { return { tools: await this.store.view(), share: this.sharer ? await this.sharer.view() : [{ app: 'claude', on: false, able: false }, { app: 'codex', on: false, able: false }] }; }

  /** 추가한 것을 연결해 보고, 화면이 다음에 열 창을 정해요 */
  async #settle(ids, wait = ADD_WAIT_MS) {
    await waitAtMost(this.#checkAll(ids), wait);
    this.#shareLater();
    const tools = await Promise.all(this.store.tools.filter((x) => ids.includes(x.id)).map((x) => this.store.mine(x)));
    return { tools, next: tools.some((x) => x.state === 'fields') ? 'fields' : tools.some((x) => x.state === 'login') ? 'login' : '' };
  }
  /** 켜 둔 다른 앱을 지금 도구와 맞춰요(꺼진 사이 못 한 것은 메인이 켤 때 한 번) */
  shareLater() { this.#shareLater(); }
  #shareLater() { this.sharer?.sync().catch((e) => this.warn('share', e)); }

  async add(o) {
    const key = text(o?.key, 300);
    if (!key) throw fail('notInList');
    const { tools, next } = await this.#settle([await this.#take(key, text(o?.market, 60))], o?.wait);
    return { tool: tools[0], next };
  }
  async #take(key, market, must = '') {
    if (market === 'registry' || (key.includes('/') && !this.market.view().items.some((i) => i.key === keyOf(key)))) {
      const s = await this.market.server(key, { fresh: true });
      const logo = (await this.market.logos([s.key]))[s.key];
      return (await this.store.add({ must, key: s.key, kind: 'mcp', title: s.title, desc: s.desc, version: s.version, stamp: s.version, market: 'registry', origin: 'MCP Registry', source: { type: 'registry', name: s.name }, mcps: [s.mcp], needs: s.needs, logo })).id;
    }
    const got = await this.market.take(key, market);
    const m = this.market.view().markets.find((x) => x.id === got.market.id);
    return (await this.store.add({ must, key, title: got.title, pack: got.pack, files: got.files, version: got.version, stamp: got.stamp, market: got.market.id, origin: m?.name || got.market.name, source: { type: 'market' }, logo: got.logo })).id;
  }

  async addDirect(o) {
    if (o?.how === 'folder') {
      const dir = await this.pickFolder();
      return dir ? this.#settle(await this.#folder(dir)) : null;
    }
    if (o?.how === 'command') return this.#settle([await this.#command(o)]);
    if (o?.how === 'link') return this.#link(text(o.url, 1000));
    throw fail('badLink');
  }

  async #readDir(dir, read = loadFolder) { try { return await read(dir); } catch (e) { throw fail(e?.kind === 'large' ? 'folderLarge' : 'folderUnreadable'); } }
  async #folder(dir) {
    const f = await this.#readDir(dir);
    const name = dir.split('/').filter(Boolean).pop() || 'tools';
    const ids = [];
    for (const root of packRoots(f.files).slice(0, 20)) {
      const pack = readPack({ files: f.files, text: f.text, root, fallbackName: root.split('/').pop() || name });
      if (pack.usable) ids.push(await this.#put(pack, await this.#readDir(root, f.list), { source: { type: 'folder', path: root ? join(dir, root) : dir } }));
    }
    if (!ids.length) throw fail('nothingInFolder');
    return ids;
  }
  /** 이 Mac 의 폴더 하나를 꾸러미로(다른 앱의 표시 파일도 읽음). 파일 내용은 앱이 멈추지 않게 읽어요 */
  async #openDir(root, name) {
    const { pack } = await this.#readDir(root, (dir) => openFolder(dir, name));
    if (!pack.usable) throw fail('nothingInFolder');
    const f = await this.#readDir(root);
    return { pack, files: await this.#readDir('', f.list) };
  }
  /** 마켓을 거치지 않은 꾸러미 하나를 추가해요 */
  async #put(pack, files, { source, key = '', free = false, must = '', stamp = '', origin = '' }) {
    const logo = pack.logo ? files.find((f) => f.path === pack.logo)?.data : null;
    return (await this.store.add({ key: key || pack.name, free, must, title: pack.title, pack, files, version: pack.version, stamp, origin, source, logo: logo ? dataUrl(logo, this.market.shrink) : '' })).id;
  }

  async #command({ name, command, env }) {
    const words = splitCommand(text(command, 4000));
    if (!words?.length) throw fail('badCommand');
    // 앞에 적은 이름=값 은 환경 변수로 받아요(문서에서 그대로 붙여 넣는 모양)
    const vars = {};
    while (words.length > 1 && /^[A-Za-z_]\w*=/.test(words[0])) { const w = words.shift(); vars[w.slice(0, w.indexOf('='))] = w.slice(w.indexOf('=') + 1); }
    for (const e of (Array.isArray(env) ? env : []).slice(0, 60)) {
      const k = text(e?.key, 120);
      if (!k) continue;
      if (!/^[A-Za-z_]\w*$/.test(k)) throw fail('badEnvName', { name: k });
      vars[k] = text(e.value, 8000);
    }
    const raw = mcpDef({ command: words[0], args: words.slice(1), env: vars });
    if (!raw) throw fail('badCommand');
    const title = text(name, 80) || titleOf(words.slice(1).find((w) => !w.startsWith('-'))?.replace(/@[\d.]+$/, '') || words[0]);
    const { def, fields } = secretDef(raw);
    return (await this.store.add({ key: title, free: true, kind: 'mcp', title, desc: '', source: { type: 'command' }, mcps: [{ name: serverName(title), def }], needs: needsOf(def), fields })).id;
  }

  async #link(url) {
    const kind = linkKind(url);
    if (!kind) throw fail('badLink');
    if (kind.git) return this.#gitLink(kind.git);
    const at = kind.mcp || kind.both;
    const found = await this.links.isMcp(at);
    if (!found) { if (kind.mcp) throw fail('notMcp'); return this.#gitLink({ url: gitUrl(at), ref: '', path: '' }); }
    const host = hostOf(at).replace(/:\d+$/, '');
    const name = /^[\d.]+$/.test(host) ? 'mcp' : host.split('.').filter((p) => !/^(mcp|www|api|app)$/.test(p))[0] || host;
    return this.#settle([(await this.store.add({ key: name, free: true, kind: 'mcp', title: found.title || titleOf(name), desc: host, source: { type: 'url' }, mcps: [{ name: serverName(name), def: { type: found.type, url: at, headers: {} } }] })).id]);
  }
  async #gitLink({ url, ref, path }) {
    const got = await this.market.look(url, { ref, path });
    if (got.market && !ref) {
      // 마켓: 꾸러미가 하나뿐이면 그것을 바로 추가하고, 여럿이면 마켓으로 더해 둘러보기에서 고르게
      const m = await this.market.add(url);
      const only = this.market.view().items.filter((i) => i.markets.includes(m.id));
      if (m.own && only.length === 1) return this.#settle([await this.#take(only[0].key, m.id)]);
      return { tools: [], next: '', market: m };
    }
    const owner = githubOwner(url);
    const ids = [];
    for (const root of got.roots.slice(0, 20)) {
      const { pack, files } = await this.#open(got.tree, root, root.split('/').pop() || repoName(url));
      if (pack) ids.push(await this.#put(pack, files, { source: { type: 'git', url: got.url, ref, path: root }, stamp: got.tree.stamp(root) || got.tree.head, origin: owner ? `${owner}/${repoName(url)}` : repoId(url) }));
    }
    if (!ids.length) throw fail('nothingInRepo');
    return this.#settle(ids);
  }
  async #open(tree, root, name) {
    try { const one = await openPack(tree, root, null, name); return one.pack.usable ? await takeFiles(one) : {}; } catch (e) { throw gitProblem(e); }
  }

  // ---------- 다른 앱에 이미 연결해 둔 것(found.mjs)
  found() { return this.foundTools.view(); }
  foundHide(ids) { this.foundTools.hide(this.#ids(ids)); return true; }
  #ids(ids) { return (Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)).slice(0, 1000); }
  /** 고른 것을 가져와요 → 내 도구 전체. 하나가 안 되어도 나머지는 추가하고, 안 된 것이 있으면 notice 로 알려요 */
  async importFound(ids, { wait } = {}) {
    // 겹쳐 눌러도(다른 화면, 폰) 같은 것이 둘이 되지 않게 한 묶음씩
    const run = this.importing.then(() => this.#importAll(this.#ids(ids)));
    this.importing = run.catch(() => {});
    const { done, failed, first, had } = await run;
    if (!done.length && (first || !had)) throw first || fail('gone');
    if (done.length) await this.#settle(done, wait);
    return { ...await this.mine(), notice: failed.length ? fail('importPartly', { names: failed.slice(0, 5).join(', ') + (failed.length > 5 ? ' …' : '') }).message : '' };
  }
  async #importAll(ids) {
    const { rows, had } = await this.foundTools.pick(ids);
    const out = { done: [], failed: [], first: null, had };
    const taken = [];
    for (const r of rows) {
      if (this.foundTools.added(r, out.done)) { out.had = true; continue; } // 넣는 사이 다른 길로 추가됨
      try { out.done.push(await this.#import(r)); taken.push(r.id); } catch (e) { out.first ??= e; out.failed.push(r.title); this.warn(`import ${r.kind}`, e); }
    }
    if (taken.length) this.foundTools.hide(taken); // 나중에 앱에서 지워도 저절로 다시 권하지 않아요. 추가 메뉴의 가져오기에는 남아요
    return out;
  }
  async #import(r) {
    const env = this.links.env() || {};
    if (!r.root) {
      const { def, fields, needs } = lockDef(r.raw, env);
      const b = this.foundTools.brand(r);
      const logo = b?.hasLogo ? (await this.market.logos([b.key]))[b.key] || '' : '';
      return (await this.store.add({ key: r.name, free: true, kind: 'mcp', title: b?.key === keyOf(r.name) ? b.title : r.title, desc: r.desc || b?.desc || '', source: { type: 'found', found: r.id, names: r.names }, mcps: [{ name: serverName(r.name), def }], needs, fields, logo })).id;
    }
    // 마켓에서 받은 플러그인은 그 마켓의 것으로 추가해 업데이트가 이어지게 해요. 마켓에 닿지 않으면 이 Mac 의 파일로
    let id = '';
    if (r.market) {
      try {
        const m = marketOf(this.market.sources(), r.market) || await this.market.add(r.market);
        if (!this.market.view().items.some((i) => i.key === keyOf(r.name) && i.markets.includes(m.id))) await this.market.refresh({ only: [m.id] });
        if (this.market.view().items.some((i) => i.key === keyOf(r.name) && i.markets.includes(m.id))) id = await this.#take(keyOf(r.name), m.id);
      } catch (e) { this.warn('import market', e); }
    }
    if (!id) {
      const { pack, files } = await this.#openDir(r.root, r.name);
      id = await this.#put(pack, files, { source: { type: 'folder', path: r.root, found: r.id, ...(r.names ? { names: r.names } : {}) }, key: r.name, free: true });
    }
    // 그 앱이 이미 알던 값(플러그인 설정·환경 변수)은 다시 묻지 않게 채워요
    const known = Object.fromEntries(this.store.needs(this.store.get(id)).flatMap((n) => { const v = n.key.startsWith('user_config.') ? r.config?.[n.key.slice(12)] : env[n.key]; return ['string', 'number', 'boolean'].includes(typeof v) && v !== '' ? [[n.key, String(v)]] : []; }));
    if (Object.keys(known).length) await this.store.setFields(id, known);
    return id;
  }

  #id(id) { const s = text(id, 120); this.store.get(s); return s; }
  async setOn(id, on) { const i = this.#id(id); if (on !== true) this.links.cut(i); this.store.setOn(i, on === true); if (on === true) this.#check(i).catch((e) => this.warn('check', e)); this.#shareLater(); return this.mine(); }
  async remove(id) { const i = this.#id(id); await this.links.forget(i); await this.store.remove(i); this.#shareLater(); this.market.onCatalog(this.market.view()); return this.mine(); }
  async retry(id, { wait = 0 } = {}) { const work = this.#check(this.#id(id)); await (wait ? waitAtMost(work, wait) : work); return this.mine(); }
  async setFields(id, values) { const i = this.#id(id); this.links.loginCancel(i); await this.store.setFields(i, values); await waitAtMost(this.#check(i), ADD_WAIT_MS); return this.mine(); }

  /** 지금 판으로 바꿔요. 마켓의 것은 마켓에서, 폴더·저장소의 것은 처음 그 자리에서 다시 읽어요 */
  async update(id, { wait } = {}) {
    const i = this.#id(id);
    const tool = this.store.get(i);
    const s = tool.source || {};
    if (tool.market) await this.#take(tool.market === 'registry' ? s.name || tool.key : tool.key, tool.market, i);
    else if (s.type === 'git') {
      const got = await this.market.look(s.url, { ref: s.ref, path: s.path });
      const { pack, files } = await this.#open(got.tree, s.path, tool.name);
      if (!pack) throw fail('nothingInRepo');
      await this.#put(pack, files, { source: s, key: tool.key, must: i, stamp: got.tree.stamp(s.path) || got.tree.head, origin: tool.origin });
    } else if (s.type === 'folder') {
      const { pack, files } = await this.#openDir(s.path, tool.name);
      await this.#put(pack, files, { source: s, key: tool.key, must: i });
    }
    this.store.setUpdate(i, null);
    this.checking.delete(i); // 정의가 바뀌었으니 도는 확인이 있어도 새로 이어 봐요
    await this.#settle([i], wait);
    return this.mine();
  }
  /** 마켓이나 저장소에 새 판이 있는지 */
  async updates() {
    for (const tool of [...this.store.tools]) {
      const s = tool.source || {};
      let now = null;
      try {
        if (tool.market === 'registry') { const r = await this.market.server(tool.key, { fresh: true }); now = { stamp: r.version, version: r.version }; }
        else if (tool.market) now = this.market.latest(tool.key, tool.market);
        else if (s.type === 'git' && !s.path) now = { stamp: await this.market.git.remoteHead(s.url, s.ref), version: '' };
        else if (s.type === 'git') now = { stamp: (await this.market.look(s.url, { ref: s.ref, path: s.path })).tree.stamp(s.path), version: '' };
      } catch (e) { this.warn(`update ${tool.key}`, e); continue; }
      const newer = now?.stamp && tool.stamp && now.stamp !== tool.stamp;
      this.store.setUpdate(tool.id, newer ? { label: now.version && now.version !== tool.version ? now.version : now.stamp.slice(0, 7) } : null);
    }
  }

  // ---------- 로그인
  async login(id) {
    const i = this.#id(id);
    const tool = this.store.get(i);
    for (const m of tool.mcps.filter((x) => x.state !== 'ready' && x.def.type !== 'stdio' && !serviceOf(x.def)?.local)) {
      const r = await this.links.login(tool, m);
      if (r.token) { this.store.noticed(i, m.name, { token: true, state: 'fields', error: { key: 'loginNeedsToken', params: { name: tool.title } } }); return this.mine(); }
    }
    await this.#check(i);
    return this.mine();
  }
  /** 기다리지 않은 로그인(폰이 부탁함)이 실패함: 까닭을 그 도구에 남겨요. 취소는 남기지 않아요 */
  loginFailed(id, e) {
    const tool = this.store.tools.find((x) => x.id === id);
    const key = /^main\.tools\.(\w+)$/.exec(e?.key || '')?.[1];
    if (tool && key && e.code !== 'cancelled') for (const m of tool.mcps) if (m.state === 'login') this.store.noticed(id, m.name, { error: { key, params: e.params } });
  }
  async loginCancel(id) { this.links.loginCancel(text(id, 120)); return this.mine(); }
  async logout(id) { const i = this.#id(id); this.links.loginCancel(i); await this.links.logout(this.store.get(i)); await this.#check(i); return this.mine(); }

  // ---------- 마켓·회사·다른 앱
  marketAdd(url) { const s = text(url, 500); return this.market.add(linkKind(s)?.git?.url || s); }
  marketRemove(id) { this.market.remove(text(id, 60)); return true; }
  setCompany(o) { this.market.setCompany(isObj(o) ? o : {}); }
  /** 서버에 보낼 회사 마켓 주소: 저장소 안을 가리키는 웹 주소는 저장소 주소로. 빈 글이면 연결 해제 */
  companyUrl(url) {
    const s = text(url, 500);
    if (!s) return '';
    const to = linkKind(s)?.git?.url || s;
    if (!gitUrl(to)) throw fail('badGitUrl');
    return to;
  }
  /** 회사 마켓을 받아 본 뒤의 모습(주소가 없으면 null) */
  async companyMarket() {
    if (!this.market.company.url) return null;
    await this.market.refresh({ only: ['company'] });
    return this.market.view().markets.find((m) => m.kind === 'company') || null;
  }
  async share(app, on) {
    if (!['claude', 'codex'].includes(app) || !this.sharer) throw fail('shareUnable');
    await this.sharer.set(app, on === true);
    return this.mine();
  }
}
