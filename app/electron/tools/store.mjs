// 앱에 추가한 도구(이 Mac 의 것). <자료>/tools/store.json 에 적고, 꾸러미 파일은 packs/<도구>/<판>/, 토큰과 입력값은 secrets.bin(잠금)에 둬요.
//   · 적는 일은 차례대로 하나씩, 온전한 파일로 바꿔치기해요(writeWhole). 꾸러미를 다 놓은 뒤에야 store.json 이 그 판을 가리켜요.
//   · 업데이트는 새 판 폴더를 놓고 가리키는 곳만 바꿔요. 앞의 판은 도는 작업이 쓸 수 있어 앱을 다음에 켤 때 치워요.
//   · 새 판이 넣어 둔 값을 다른 주소로 보내게 되면 그 값을 바로 보내지 않고, 사람이 값 넣기에서 다시 저장할 때까지 '값 필요'로 둬요(confirm).
//   · MCP 가 있는 도구는 추가하거나 켤 때 연결해 보고(probe) 상태와 도구 수를 적어요. 하나가 실패해도 다른 도구는 그대로예요.
// 도구 한 줄: { id, key, name, kind, title, desc, on, version, stamp, market, origin, source, ver, pack: { skills, commands, agents }, mcps: [{ name, def, state, tools, error, took: 첫 답까지 걸린 초 }], needs, confirm: { 값 이름: 새 주소 }, logo }
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { t } from '../../core/i18n/index.mjs';
import { writeWhole } from '../aside.mjs';
import { localError, spaceKey } from '../localError.mjs';
import { readKept } from '../readKept.mjs';
import { helperNeedsFiles, keyOf, looksSecret, needsOf, originOf, parseJson, safeName, serverName } from './format.mjs';
import { packReady, sweepPacks, writePack } from './packs.mjs';
import { serviceOf } from './services.mjs';

export const fail = (key, params) => localError(t(`main.tools.${key}`, params), { key: `main.tools.${key}`, ...(params ? { params } : {}) });
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const LOGO_KEEP = 2 * 1024 * 1024;
const BROKEN_KEEP_MS = 30 * 86400e3; // 깨진 목록을 되살릴 수 있게 꾸러미 폴더를 그대로 두는 동안
export const TOKEN = 'access_token.'; // 앱에서 로그인할 수 없는 서비스에 직접 넣는 토큰의 이름 앞말

export class ToolStore {
  /**
   * @param {{ dir: string, secrets: import('./secrets.mjs').ToolSecrets, probe?: (tool: object, mcp: object) => Promise<{ state: string, tools?: number, error?: object, token?: boolean, took?: number } | null>,
   *   onChange?: (what: { ids: string[], runs: boolean }) => void, now?: () => number, warn?: Function }} o
   */
  constructor({ dir, secrets, probe = async () => ({ state: 'ready', tools: 0 }), onChange = () => {}, now = Date.now, warn = () => {} }) {
    Object.assign(this, { dir, secrets, probe, onChange, now, warn });
    mkdirSync(join(dir, 'packs'), { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, 'data'), { recursive: true, mode: 0o700 });
    this.file = join(dir, 'store.json');
    this.readOnly = false;
    let raw = null;
    try { raw = readKept(this.file, 'utf8'); } catch (e) { this.readOnly = true; warn('store', e); } // 있는데 읽지 못함: 덮지 않아요
    const v = parseJson(raw);
    if (raw && !isObj(v)) { try { writeWhole(`${this.file}.broken`, raw); } catch { /* 옆에 두지 못함 */ } }
    this.tools = (Array.isArray(v?.tools) ? v.tools : []).filter((x) => isObj(x) && /^[\w.-]{1,100}$/.test(x.id) && Array.isArray(x.mcps)).map((x) => ({ ...x, mcps: x.mcps.map((m) => (m.state === 'checking' ? { ...m, state: 'failed', error: { key: 'notChecked' } } : m)) }));
    this.share = isObj(v?.share) ? v.share : {};
    this.checks = new Map(); // `${id}/${mcp}` → 마지막으로 시작한 확인의 번호
    this.turn = 0;
    this.adding = Promise.resolve();
    // 목록이 깨졌으면 어느 폴더가 쓰던 것인지 알 수 없어요. 옆에 둔 사본(.broken)으로 되살릴 수 있게 한동안 치우지 않아요
    const broken = (() => { try { return Date.now() - statSync(`${this.file}.broken`).mtimeMs < BROKEN_KEEP_MS; } catch { return !!raw && !isObj(v); } })();
    if (!this.readOnly && !broken) try { sweepPacks(join(dir, 'packs'), new Set(this.tools.flatMap((x) => [x.ver && `${x.id}/${x.ver}`, x.logo && `${x.id}/logo-${x.logo}`].filter(Boolean)))); } catch (e) { warn('sweep', e); }
  }

  #save(next = this.tools, share = this.share) {
    if (this.readOnly) throw fail('storeUnreadable');
    writeWhole(this.file, JSON.stringify({ v: 1, tools: next, share }));
    this.tools = next;
    this.share = share;
  }
  /** 도구 한 줄을 고쳐 적고 알려요. runs: 에이전트에 넘기는 것이 바뀜 */
  #patch(id, fn, { runs = true } = {}) {
    const cur = this.get(id);
    this.#save(this.tools.map((x) => (x.id === id ? { ...x, ...fn(x) } : x)));
    this.onChange({ ids: [id], runs });
    return cur;
  }
  setShare(share) { this.#save(this.tools, share); this.onChange({ ids: [], runs: true }); }
  get(id) { const x = this.tools.find((y) => y.id === id); if (!x) throw fail('gone'); return x; }
  byKey(key) { return this.tools.find((x) => x.key === keyOf(key)) || null; }
  addedId(key) { return this.byKey(key)?.id || ''; }
  verDir(tool) { return tool.ver ? join(this.dir, 'packs', tool.id, tool.ver) : ''; }
  packDir(tool) { return tool.ver ? join(this.verDir(tool), 'pack') : ''; }
  dataDir(tool) { const d = join(this.dir, 'data', tool.id); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }

  // ---------- 화면에 주는 모양

  async view() { return Promise.all(this.tools.map((x) => this.mine(x))); }
  async mine(tool) {
    const kept = await this.secrets.get(tool.id);
    // 이름은 평범해도 값이 비밀이면(비밀번호가 든 주소 등) 화면과 폰에 보내지 않아요
    const needs = this.secretNeeds(tool, kept.fields).map((n) => ({ ...n, ...(tool.confirm?.[n.key] ? { hint: t('main.tools.addressChanged', { host: tool.confirm[n.key] }) } : {}), value: n.secret ? '' : kept.fields?.[n.key] || n.value, filled: !!(kept.fields?.[n.key] || (!n.secret && n.value)) }));
    const { state, error } = this.state(tool, needs);
    return {
      id: tool.id, key: tool.key, kind: tool.kind, title: tool.title, desc: tool.desc, hasLogo: !!tool.logo, on: tool.on, state, error, update: tool.update?.label || '', version: tool.version,
      skills: tool.pack.skills.length, mcps: tool.mcps.length, tools: tool.mcps.reduce((n, m) => n + (m.state === 'ready' ? m.tools || 0 : 0), 0), origin: tool.origin || '',
      account: Object.values(kept.auth || {}).some((a) => a?.tokens), needs, commands: tool.pack.commands.length,
    };
  }
  /** all: 화면에서 묻지 않는 것까지(비밀 여부를 가릴 때, share.mjs) */
  needs(tool, all = false) { const local = (m) => !all && !!serviceOf(m.def)?.local; /* 이 Mac 의 앱으로 잇는 것은 받을 값이 없어요 */ return [...(tool.mcps.length && tool.mcps.every(local) ? [] : tool.needs || []).map((n) => { const hint = !n.hint && n.secret && tool.mcps.length === 1 && serviceOf(tool.mcps[0].def)?.hint; return hint ? { ...n, hint: t(`main.tools.${hint}`) } : n; }), ...tool.mcps.filter((m) => m.token && !local(m)).map((m) => ({ key: `${TOKEN}${m.name}`, label: t('main.tools.tokenLabel'), secret: true, hint: t(`main.tools.${serviceOf(m.def)?.hint || 'tokenHint'}`, { name: tool.title }), value: '', required: true }))]; }
  /** 묻는 값들. secret 은 이름뿐 아니라 넣은 값도 보고 정해요: 화면·폰에 보일지, 다른 앱의 폴더에 적을지(share.mjs)가 모두 이 기준이에요 */
  secretNeeds(tool, fields = {}, all = false) { return this.needs(tool, all).map((n) => ({ ...n, secret: !!n.secret || looksSecret(fields?.[n.key]) })); }
  state(tool, needs) {
    const err = (e) => (e?.key ? t(`main.tools.${e.key}`, e.params) : '');
    if (tool.ver && !packReady(this.verDir(tool))) return { state: 'failed', error: t('main.tools.filesMissing') };
    if (needs.some((n) => n.required && !n.filled)) return { state: 'fields', error: '' };
    const host = Object.values(tool.confirm || {})[0];
    if (host) return { state: 'fields', error: err({ key: 'addressChanged', params: { host } }) };
    for (const s of ['checking', 'login', 'fields', 'failed']) { const m = tool.mcps.find((x) => x.state === s); if (m) return { state: s, error: s === 'checking' ? '' : err(m.error) }; }
    return { state: 'ready', error: '' };
  }
  logo(key) { const x = this.byKey(key); if (!x?.logo) return ''; try { return readFileSync(join(this.dir, 'packs', x.id, `logo-${x.logo}`), 'utf8'); } catch { return ''; } }

  // ---------- 추가·업데이트

  /** 이름이 겹치지 않는 꾸러미 이름(에이전트에서 '이름:스킬' 로 보임) */
  #freeName(name, id = '') { const base = safeName(name) || 'tool'; let n = base; for (let i = 2; this.tools.some((x) => x.id !== id && keyOf(x.name) === keyOf(n)); i++) n = `${base}-${i}`; return n; }

  /** 다른 데서 온 같은 이름을 덮지 않는 key */
  #freeKey(title) { const base = safeName(title).toLowerCase() || 'mcp'; let k = base; for (let i = 2; this.byKey(k); i++) k = `${base}-${i}`; return k; }

  /**
   * 도구 하나를 추가해요(같은 key 가 있으면 새 판으로 바꿈, free 면 겹치지 않는 key 로, must 면 그 id 의 도구가 아직 있을 때만). pack 은 format.readPack 의 모양, files 는 꾸러미 파일(MCP 만이면 없음).
   * 놓는 데 시간이 걸려 한 번에 하나씩 해요(같은 도구가 둘이 되거나 서로 덮지 않게).
   * → 도구 한 줄. 연결 확인은 부르는 쪽이 check 로
   */
  add(o) { const run = this.adding.then(() => this.#add(o)); this.adding = run.catch(() => {}); return run; }
  async #add({ key, free = false, must = '', kind = '', title, desc, version = '', stamp = '', market = '', origin = '', source, pack = null, files = null, mcps = null, needs = null, fields = null, logo = '' }) {
    const k = free ? this.#freeKey(key) : keyOf(key);
    const had = this.byKey(k);
    if (must && had?.id !== must) throw fail('gone'); // 업데이트를 받는 사이 지움
    const id = had?.id || `${safeName(k.split('/').pop()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'tool'}-${randomBytes(4).toString('hex')}`;
    const name = this.#freeName(had?.name || pack?.name || k.split('/').pop(), id);
    const home = join(this.dir, 'packs', id);
    mkdirSync(home, { recursive: true, mode: 0o700 });
    let ver = '';
    let mark = '';
    try {
      if (files && pack && (pack.skills.length || pack.commands.length || pack.agents.length || usesFiles(pack))) ver = await writePack(home, { ...pack, name }, files);
      if (logo && logo.length < LOGO_KEEP) { mark = randomBytes(4).toString('hex'); writeWhole(join(home, `logo-${mark}`), logo); }
      const list = (mcps || pack?.mcps || []).map((m) => ({ name: serverName(m.name), def: m.def, state: 'checking', tools: 0 }));
      const asks = needs || pack?.needs || list.flatMap((m) => needsOf(m.def));
      const { moved, confirm } = had ? await this.#moved(had, list, asks, fields) : { moved: [], confirm: {} };
      if (moved.length || (fields && Object.keys(fields).length)) await this.secrets.update(id, (s) => ({ ...s, ...forget(s, moved), fields: { ...forget(s, moved).fields, ...fields } }));
      const old = had && this.tools.find((x) => x.id === id); // 놓는 사이 켜고 끈 것을 되돌리지 않게 지금 것을 다시 봐요
      if (had && !old) throw fail('gone');
      const row = {
        id, key: k, name, kind: kind || (pack ? kindOf(pack) : 'mcp'), title: title || pack?.title || name, desc: desc || pack?.desc || '', on: old ? old.on : true, version, stamp, market, origin, source, ver,
        pack: pack ? { skills: pack.skills.map(({ name: n, title: tt, desc: d }) => ({ name: n, title: tt || '', desc: d })), commands: pack.commands.map(({ name: n, desc: d, hint }) => ({ name: n, desc: d, hint: hint || '' })), agents: pack.agents.map((a) => ({ name: a.name, desc: a.desc })) } : { skills: [], commands: [], agents: [] },
        mcps: list.map((m) => { const was = old?.mcps.find((x) => x.name === m.name); return was?.token && !moved.includes(m.name) ? { ...m, token: true } : m; }), needs: asks, ...(Object.keys(confirm).length ? { confirm } : {}), logo: mark || old?.logo || '', addedAt: old?.addedAt || this.now(),
      };
      this.#save(old ? this.tools.map((x) => (x.id === id ? row : x)) : [...this.tools, row]);
      this.onChange({ ids: [id], runs: true });
      return row;
    } catch (e) {
      if (!had) await rm(home, { recursive: true, force: true }).catch(() => {});
      else for (const f of [ver, mark && `logo-${mark}`].filter(Boolean)) await rm(join(home, f), { recursive: true, force: true }).catch(() => {});
      if (e?.local || spaceKey(e).key) throw e;
      this.warn('add', e);
      throw fail('couldntSave');
    }
  }
  /**
   * 새 판의 서버 주소를 앞 판과 견줘요. moved: 다른 출처로 옮긴 MCP(그 서비스에서 받은 로그인과 토큰은 새 주소의 것이 아니라 지움) ·
   * confirm: 전에는 보내지 않던 출처로 가게 된, 사람이 넣어 둔 값 { 이름: 새 주소 }. 앞에서 아직 확인하지 않은 것은 그대로 이어져요
   */
  async #moved(old, list, asks, given) {
    const kept = (await this.secrets.get(old.id)).fields || {};
    const goes = (mcps, needs) => {
      const vars = { ...Object.fromEntries((needs || []).map((n) => [n.key, n.value || ''])), ...kept };
      return mcps.filter((m) => m.def.type !== 'stdio').map((m) => ({ name: m.name, to: originOf(m.def.url, vars), keys: needsOf({ url: m.def.url, headers: m.def.headers }).map((n) => n.key) }));
    };
    const [was, now] = [goes(old.mcps, old.needs), goes(list, asks)];
    const moved = old.mcps.filter((m) => m.def.type !== 'stdio' && was.find((x) => x.name === m.name)?.to !== now.find((x) => x.name === m.name)?.to).map((m) => m.name);
    const confirm = {};
    for (const { to, keys } of now) for (const k of keys) if (kept[k] && !given?.[k] && (old.confirm?.[k] || !was.some((x) => x.to === to && x.keys.includes(k)))) confirm[k] ??= to.replace(/^https?:\/\//, '');
    return { moved, confirm };
  }

  setOn(id, on) { this.#patch(id, () => ({ on: !!on })); }
  setUpdate(id, update) { const x = this.tools.find((y) => y.id === id); if (x && JSON.stringify(x.update || null) !== JSON.stringify(update || null)) this.#patch(id, () => ({ update: update || undefined }), { runs: false }); }
  async remove(id) {
    this.get(id);
    this.#save(this.tools.filter((x) => x.id !== id));
    this.onChange({ ids: [id], runs: true });
    await this.secrets.update(id, () => null).catch((e) => this.warn('secrets', e));
    // 꾸러미 폴더는 도는 작업이 아직 읽을 수 있어 다음에 켤 때 치워요. 도구가 쓰던 자료 폴더는 지금 지워요
    rmSync(join(this.dir, 'data', id), { recursive: true, force: true });
  }

  /** 값 넣기: 이 도구가 묻는 이름만 받아요. 빈 비밀값은 앞의 값을 그대로 둬요. 주소와 머리글에 쓰는 값은 한 줄이어야 해요 */
  async setFields(id, values) {
    const tool = this.get(id);
    const needs = this.needs(tool);
    const flat = new Set(tool.mcps.filter((m) => m.def.type !== 'stdio').flatMap((m) => needsOf({ url: m.def.url, headers: m.def.headers }).map((n) => n.key)));
    const next = {};
    for (const n of needs) { const v = isObj(values) ? values[n.key] : undefined; if (typeof v === 'string' && !(n.secret && !v)) next[n.key] = v.replace(flat.has(n.key) || n.key.startsWith(TOKEN) ? /[\r\n\0]+/g : /\0+/g, '').trim().slice(0, 8000); }
    await this.secrets.update(id, (s) => ({ ...s, fields: { ...s.fields, ...next } }));
    if (this.get(id).confirm) this.#save(this.tools.map((x) => (x.id === id ? { ...x, confirm: undefined } : x))); // 바뀐 주소를 보고 다시 저장함
    this.onChange({ ids: [id], runs: true });
  }

  // ---------- 연결 확인

  /** 켜 둔 도구의 MCP 를 하나씩 연결해 봐요. 필요한 값이 비었거나, 바뀐 주소로 보내도 되는지 아직 확인하지 않았으면 하지 않아요 */
  async check(id) {
    const tool = this.get(id);
    if (!tool.mcps.length || !tool.on) return;
    const mine = await this.mine(tool);
    if (tool.confirm || mine.needs.some((n) => n.required && !n.filled)) { this.#mcps(id, tool.mcps.map((m) => m.name), { state: 'fields', error: undefined }); return; }
    this.#mcps(id, tool.mcps.map((m) => m.name), { state: 'checking', error: undefined });
    await Promise.all(tool.mcps.map(async (m) => {
      const at = `${id}/${m.name}`;
      const turn = ++this.turn;
      this.checks.set(at, turn);
      const r = await this.probe(tool, m).catch((e) => { this.warn(`probe ${tool.key}`, e); return { state: 'failed', error: { key: 'cantConnect' } }; });
      if (!r || this.checks.get(at) !== turn || !this.tools.some((x) => x.id === id)) return; // 그사이 끊었거나 다시 확인했거나 지웠어요
      this.#mcps(id, [m.name], { state: r.state, tools: r.tools || 0, error: r.error, ...(r.took ? { took: r.took } : {}), ...(r.token !== undefined ? { token: r.token || undefined } : {}) });
    }));
  }
  #mcps(id, names, patch) {
    const cur = this.tools.find((x) => x.id === id);
    if (!cur) return;
    const next = cur.mcps.map((m) => (names.includes(m.name) ? { ...m, ...patch } : m));
    if (JSON.stringify(next) !== JSON.stringify(cur.mcps)) this.#patch(id, () => ({ mcps: next }));
  }
  /** 작업 중에 알게 된 연결 상태(로그인이 풀림 등) */
  noticed(id, mcp, patch) { if (this.tools.some((x) => x.id === id)) this.#mcps(id, [mcp], patch); }

  /** 에이전트에 넘길 수 있는 도구들: 켜 둔 것 가운데 파일이 온전한 스킬과 연결이 되는 MCP */
  ready() {
    return this.tools.filter((x) => x.on).map((x) => {
      const files = x.ver && packReady(this.verDir(x));
      return { ...x, dir: files ? this.packDir(x) : '', cmds: files && x.pack.commands.length ? join(this.verDir(x), 'cmds') : '', pack: files ? x.pack : { skills: [], commands: [], agents: [] }, mcps: x.ver && !files ? [] : x.mcps.filter((m) => m.state === 'ready') };
    }).filter((x) => x.dir || x.mcps.length);
  }
}

/** 그 서비스에서 받은 것(로그인·직접 넣은 토큰)을 뺀 칸 */
const forget = (s, names) => ({ auth: Object.fromEntries(Object.entries(s.auth || {}).filter(([n]) => !names.includes(n))), fields: Object.fromEntries(Object.entries(s.fields || {}).filter(([k]) => !names.some((n) => k === `${TOKEN}${n}`))) });

export const kindOf = (p) => (!p.skills.length && !p.commands.length && p.mcps.length ? 'mcp' : p.skills.length === 1 && !p.commands.length && !p.mcps.length ? 'skill' : 'plugin');
/** MCP 가 꾸러미 안의 파일로 도는지(그러면 스킬이 없어도 파일을 놓아야 해요) */
export const usesFiles = (p) => p.mcps.some((m) => helperNeedsFiles(m.def.helper) || (m.def.type === 'stdio' && (/PLUGIN_ROOT\}|extensionPath\}/.test(JSON.stringify(m.def)) || m.def.cwd || [m.def.command, ...m.def.args].some((a) => /^\.{1,2}\//.test(a)))));
