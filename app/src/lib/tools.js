// 도구(마켓플레이스) 화면의 자료: 받아 둔 목록·내 도구·로고·지금 하는 일을 한곳에 두고, 어느 화면(둘러보기·상세·찾기 창·"/" 목록)에서나 같은 것을 봐요.
// 부르는 곳(api)만 바꿔 Mac(window.room.tools*)과 폰(Mac 에 묻기)이 같은 코드를 써요. 모양은 design/app-tools/DESIGN.md "화면 ↔ 메인 약속".
import { useEffect, useSyncExternalStore } from 'react';
import { bestFirst, matchesQuery } from '../../electron/choseong.mjs';
import { PICKED, PICKS, isPicked } from '../../core/toolPicks.mjs';

export const CATEGORIES = ['dev', 'design', 'productivity', 'chat', 'data', 'security'];
export const KINDS = ['plugin', 'mcp', 'skill'];
/** 도구 화면이 보는 곳: page('browse'|'mine') · 분류 · 마켓 · 종류 · 찾는 말 · 추천 모두 보기 · 내 도구 찾는 말 · 연 도구 */
export const TOOLS_HOME = { page: 'browse', category: '', market: '', kind: '', q: '', all: false, mineQ: '', key: '' };
export const ROWS_STEP = 60; // 목록은 이만큼씩 그려요

/** 목록에 없어도 이름과 자리를 그릴 수 있게: 고른 도구의 바탕 줄 */
export const pickedItem = (key) => (isPicked(key) ? { key, name: key, title: PICKED[key].title, desc: '', kind: 'plugin', category: PICKED[key].category, markets: [], hasLogo: true, addedId: '' } : null);

/** 목록을 고른 것으로 거르고, 찾는 말이 있으면 이름이 잘 맞는 것부터. 없으면 추천 도구가 앞 */
export function filterItems(items = [], { q = '', kind = '', category = '', market = '' } = {}, textOf = (i) => i.desc) {
  const word = String(q).trim();
  const rows = items.filter((i) => (!kind || i.kind === kind) && (!category || i.category === category) && (!market || (i.markets || []).includes(market))
    && (!word || matchesQuery(i.title || i.name, word) || matchesQuery(i.key, word) || matchesQuery(textOf(i) || '', word)));
  if (word) return bestFirst(rows, word, (i) => i.title || i.name);
  const rank = new Map(PICKS.map((k, i) => [k, i]));
  const at = (i) => rank.get(i.key) ?? PICKS.length;
  return rows.map((i, n) => [i, n]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(([i]) => i);
}

/** 내 도구를 묶음(플러그인 · MCP · 스킬)으로. 빈 묶음은 빼요 */
export function groupMine(tools = [], q = '') {
  const word = String(q).trim();
  const rows = word ? tools.filter((x) => matchesQuery(x.title, word) || matchesQuery(x.key, word) || matchesQuery(x.desc || '', word)) : tools;
  return KINDS.map((kind) => ({ kind, tools: rows.filter((x) => x.kind === kind) })).filter((g) => g.tools.length);
}

/** 넣은 값이 있는데 여기에는 보이지 않음(비밀값, 폰에는 이 Mac 의 경로도) */
export const keptNeed = (n) => !!n.filled && !n.value;
/** 정보 입력 창의 칸들에서 바뀐 값만. 보이지 않는 값은 새로 적었을 때만 */
export const givenFields = (needs, values) => Object.fromEntries(needs.flatMap((n) => { const v = values[n.key].trim(); return (n.secret || keptNeed(n) ? v : v !== (n.value || '').trim()) ? [[n.key, v]] : []; }));

/** 상태마다 그 줄에 둘 단추: act(먼저 할 일 하나) · toggle(켜고 끄기) */
export function toolActs(tool) {
  if (!tool) return { act: '', toggle: false };
  if (!tool.on) return { act: '', toggle: true }; // 켜야 연결해 봐요
  if (tool.state === 'login' || tool.state === 'fields') return { act: tool.state, toggle: false };
  if (tool.state === 'failed') return { act: 'retry', toggle: false };
  return { act: tool.state === 'checking' ? 'checking' : tool.update ? 'update' : '', toggle: true };
}

/** 지금 쓸 수 없는 까닭을 말할 도구인지(연결 실패, 로그인이 안 됨) */
export const toolBad = (tool) => tool.state === 'failed' || ((tool.state === 'login' || tool.state === 'fields') && !!tool.error);

/** 도구 한 줄의 설명. 플러그인은 든 것, MCP 는 온 곳과 도구 수, 스킬은 하는 일 */
export function toolLine(tool, t) {
  if (toolBad(tool)) return tool.error || t('tools.failed');
  if (tool.kind === 'plugin') return tool.skills || tool.mcps ? t('tools.counts', { skills: tool.skills || 0, mcps: tool.mcps || 0 }) : tool.desc || '';
  if (tool.kind === 'mcp') return [tool.origin || t('tools.direct'), tool.tools > 0 && t('tools.toolCount', { n: tool.tools })].filter(Boolean).join(', ');
  return tool.desc || '';
}

/** 로고가 없는 도구의 그림(Icon 이름) */
const TILE = { data: 'Database', productivity: 'Calendar', chat: 'Chat', design: 'Pen', dev: 'Code', security: 'Lock' };
export const tileOf = (item) => (item?.kind === 'skill' ? 'Doc' : TILE[item?.category] || (item?.kind === 'plugin' ? 'Puzzle' : 'Link'));

// 새로 누른 일이 끊는 앞의 일. 끊긴 일의 결과와 오류는 화면에 쓰지 않아요(Mac 도 앞의 연결을 끊고 새로 해요)
const CUTS = { remove: () => true, setFields: (w) => /^(retry|login|setFields)$/.test(w), update: (w) => w === 'retry', logout: (w) => /^(retry|login)$/.test(w), setOn: (w) => /^(retry|setOn)$/.test(w) };

/** busy 에 적는 자리 가운데 도구가 아닌 것 */
export const FOLDER = 'add:folder';
export const shareBusy = (app) => `share:${app}`;

const EMPTY = Object.freeze({ catalog: null, catalogError: null, loading: false, mine: null, mineError: null, found: null, foundError: null, importing: false, logos: {}, busy: {} });

/** api: { catalog, search, logos, detail, add, addDirect, mine, setOn, remove, update, retry, setFields, login, loginCancel, logout, found, foundHide, importTools, marketAdd, marketRemove, share, company, onCatalog, onChanged, onOnline } */
export function createTools(api) {
  let state = EMPTY;
  const views = new Set();
  const set = (patch) => { state = { ...state, ...patch }; for (const f of [...views]) f(); };
  const busy = (key, what) => { const next = { ...state.busy }; if (what) next[key] = what; else delete next[key]; set({ busy: next }); };
  // 새 목록이 오면 없다고 했던 로고를 다시 물어요(목록을 받기 전에는 어디에 있는지 몰라 비어 와요)
  const list = (catalog) => {
    const fresh = missed || catalog?.at !== state.catalog?.at || catalog?.items?.length !== state.catalog?.items?.length;
    missed = false;
    if (fresh) for (const [k, v] of Object.entries(state.logos)) if (v) stale.add(k); // 늦게 온 마켓에 더 알맞은 로고가 있을 수 있어, 지금 것을 보이면서 다시 물어요
    set({ catalog, catalogError: null, ...(fresh ? { logos: Object.fromEntries(Object.entries(state.logos).filter(([, v]) => v)) } : {}) });
    if (fresh && askedFound) void store.loadFound(); // 찾은 도구의 로고·설명도 목록에서 와요
  };
  const jobs = new Map(); // 내 도구 id → 지금 하는 일들 [{ what, key, cut, work }]
  const seen = new Map(); // 목록 밖에서 본 것(찾기 결과): 상세를 열 때 이름과 로고 자리를 먼저 그려요
  let wants = new Set();
  const stale = new Set(); // 보이고 있지만 새 목록에서 다시 물을 로고
  let missed = false; // 묻지 못한 로고가 있음(끊김): 다음에 목록이 오면 다시 물어요
  let reading = null, readingMine = null, wired = false, askedFound = false;
  const wire = () => {
    if (wired) return;
    wired = true;
    api.onCatalog?.((catalog) => { if (catalog?.items) list(catalog); });
    api.onChanged?.((mine) => { keep(mine); });
    api.onOnline?.(() => { // 인터넷이 돌아옴: 비어 온 로고를 다시 묻고, 목록을 받지 못했으면 다시 받아요
      missed = false;
      set({ logos: Object.fromEntries(Object.entries(state.logos).filter(([, v]) => v)) });
      if (state.catalogError) void store.loadCatalog({ force: true });
    });
  };
  const keep = (mine) => {
    if (!mine?.tools) return mine;
    const ids = (m) => (m?.tools || []).map((x) => x.id).join();
    const moved = !!state.mine && ids(mine) !== ids(state.mine);
    set({ mine, mineError: null });
    if (moved && state.found) void store.loadFound(); // 추가하거나 지운 것이 '찾은 도구'에도 바로 맞게
    return mine;
  };
  const store = {
    subscribe: (f) => { views.add(f); return () => views.delete(f); },
    get: () => state,
    canImport: () => api.canImport?.() !== false, // 이 Mac 의 다른 에이전트가 쓰던 도구를 찾을 수 있는지
    loadCatalog({ force = false } = {}) {
      wire();
      if (reading) return reading;
      set({ loading: true });
      reading = Promise.resolve(api.catalog({ force })).then(list, (e) => set({ catalogError: e })).finally(() => { reading = null; set({ loading: false }); });
      return reading;
    },
    loadMine() {
      wire();
      readingMine ||= Promise.resolve(api.mine()).then(keep, (e) => set({ mineError: e })).finally(() => { readingMine = null; });
      return readingMine;
    },
    async loadFound() { if (!store.canImport()) return null; askedFound = true; try { set({ found: (await api.found?.()) || [], foundError: null }); } catch (e) { set({ foundError: e }); } return state.found; },
    async hideFound(ids) { set({ found: (state.found || []).map((x) => (ids.includes(x.id) ? { ...x, hidden: true } : x)) }); try { await api.foundHide?.(ids); } catch { /* 다음에 다시 보일 뿐이에요 */ } },
    search: async (args) => { const r = await api.search(args); for (const i of r?.items || []) seen.set(i.key, i); return { items: r?.items || [], cursor: r?.cursor || '' }; },
    detail: (key) => api.detail(key),
    item: (key) => state.catalog?.items.find((i) => i.key === key) || seen.get(key) || pickedItem(key),
    mineOf: (key) => state.mine?.tools.find((x) => x.key === key) || null,
    needsLogo: (k) => !!k && (!(k in state.logos) || stale.has(k)),
    /** 화면에 보이는 것의 로고만 한꺼번에 받아요 */
    wantLogos(keys) {
      const fresh = keys.filter((k) => store.needsLogo(k) && !wants.has(k));
      if (!fresh.length) return;
      const first = !wants.size;
      for (const k of fresh) { wants.add(k); stale.delete(k); }
      if (first) setTimeout(async () => {
        const ask = [...wants];
        wants = new Set();
        // 폰은 한 번에 받을 수 있는 크기가 작아 조금씩(logoBatch). 답에 없는 것은 자리가 모자라 빠진 것이라 이어서 물어요
        for (let left = ask, step = api.logoBatch || 40; left.length;) {
          const part = left.slice(0, step);
          let got;
          try { got = await api.logos(part) || {}; } catch { got = Object.fromEntries(part.map((k) => [k, ''])); missed = true; }
          const late = Object.keys(got).length ? part.filter((k) => !(k in got)) : [];
          set({ logos: { ...state.logos, ...Object.fromEntries(part.filter((k) => !late.includes(k)).map((k) => [k, got[k] || state.logos[k] || ''])) } });
          left = [...late, ...left.slice(step)];
        }
      }, 16);
    },
    async add(key, market = '') {
      if (state.busy[key]) return null;
      busy(key, 'add');
      try {
        const r = await api.add({ key, market });
        await store.loadMine();
        return r;
      } finally { busy(key, ''); }
    },
    async addDirect(args) {
      const folder = args.how === 'folder';
      if (folder && state.busy[FOLDER]) return null;
      if (folder) busy(FOLDER, 'add');
      try { const r = await api.addDirect(args); if (r) await store.loadMine(); if (r?.market) void store.loadCatalog({ force: true }); return r; } finally { if (folder) busy(FOLDER, ''); }
    }, // market: 도구가 여럿인 저장소라 마켓으로 더함
    /** 찾은 것 가져오기. 어느 화면에서 눌렀든 한 번에 하나만이고, 도는 동안 바쁨은 모든 화면이 함께 봐요(importing) */
    async importTools(ids) {
      if (state.importing) return null;
      set({ importing: true });
      try { const r = keep(await api.importTools(ids)); if (r?.notice) throw new Error(r.notice); return r; } finally { void store.loadFound().finally(() => set({ importing: false })); }
    },
    /** 내 도구 하나에 하는 일. 바빠도 누른 것은 바로 해요: 앞의 일을 끊거나(CUTS) 함께 해요. 끊긴 일은 null 로 끝나요 */
    run(what, id, ...args) {
      const list = jobs.get(id) || [];
      const key = JSON.stringify(args);
      const same = list.find((j) => !j.cut && ((j.what === what && j.key === key) || j.what === 'remove'));
      if (same) return same.work; // 같은 일을 또 누름, 또는 지우는 중
      for (const j of list) if (CUTS[what]?.(j.what)) j.cut = true;
      const job = { what, key, cut: false, work: null };
      const turn = (on) => { if (state.mine) set({ mine: { ...state.mine, tools: state.mine.tools.map((x) => (x.id === id ? { ...x, on } : x)) } }); };
      job.was = what === 'setOn' ? (list.find((j) => j.what === 'setOn') || { was: state.mine?.tools.find((x) => x.id === id)?.on }).was : undefined; // 끝나지 않은 켜고 끄기가 있으면 그 앞의 값
      jobs.set(id, [...list, job]);
      busy(id, what);
      if (what === 'setOn') turn(args[0]); // 누른 그대로 먼저 보이고, 안 되면 되돌려요
      job.work = (async () => {
        try { const r = await api[what](id, ...args); if (what === 'setOn') for (const j of jobs.get(id) || []) if (j !== job && j.what === 'setOn') [j.was] = args; return job.cut ? null : keep(r); } catch (e) {
          if (job.cut) return null;
          if (job.was !== undefined) turn(job.was);
          throw e;
        } finally {
          const left = (jobs.get(id) || []).filter((j) => j !== job);
          if (left.length) jobs.set(id, left); else jobs.delete(id);
          busy(id, left.findLast((j) => !j.cut)?.what || '');
        }
      })();
      return job.work;
    },
    cancelLogin: (id) => api.loginCancel?.(id),
    /** 다른 앱에서도 사용. 끝날 때까지 바뀐 값으로 보여요(busy 의 'on'·'off') */
    async share(app, on) {
      const at = shareBusy(app);
      if (state.busy[at]) return null;
      busy(at, on ? 'on' : 'off');
      try { return keep(await api.share(app, on)); } finally { busy(at, ''); }
    },
    async marketAdd(url) { const m = await api.marketAdd(url); await store.loadCatalog({ force: true }); return m; },
    async marketRemove(id) { await api.marketRemove(id); await store.loadCatalog({ force: false }); },
    async company(url) { const m = await api.company(url); await store.loadCatalog({ force: true }); return m; },
    reset() { state = EMPTY; seen.clear(); for (const f of [...views]) f(); },
  };
  return store;
}

const room = (name) => (...args) => {
  const f = globalThis.window?.room?.[name];
  return typeof f === 'function' ? f(...args) : Promise.reject(new Error(name));
};
/** 이 Mac 의 도구 */
export const macTools = createTools({
  catalog: room('toolsCatalog'), search: room('toolsSearch'), logos: room('toolsLogos'), detail: room('toolsDetail'), add: room('toolsAdd'), addDirect: room('toolsAddDirect'), mine: room('toolsMine'),
  setOn: room('toolsSetOn'), remove: room('toolsRemove'), update: room('toolsUpdate'), retry: room('toolsRetry'), setFields: room('toolsSetFields'), login: room('toolsLogin'), loginCancel: room('toolsLoginCancel'), logout: room('toolsLogout'),
  found: room('toolsFound'), foundHide: room('toolsFoundHide'), importTools: room('toolsImport'), marketAdd: room('toolsMarketAdd'), marketRemove: room('toolsMarketRemove'), share: room('toolsShare'), company: room('toolsCompanyMarket'),
  canImport: () => typeof globalThis.window?.room?.toolsFound === 'function',
  onOnline: (f) => globalThis.window?.addEventListener?.('online', f),
  onCatalog: (f) => globalThis.window?.room?.onToolsCatalog?.(f), onChanged: (f) => globalThis.window?.room?.onToolsChanged?.(f),
});

/** 글을 쓰는 곳("/" 목록·입력칸·말풍선)이 로고를 받는 저장소. 폰은 켜질 때 자기 것으로 바꿔요 */
let here = () => macTools;
export const setToolStore = (read) => { here = read; };
export const toolStore = () => here();

export const useToolState = (store) => useSyncExternalStore(store.subscribe, store.get, store.get);

/** 이 도구들의 로고(받는 중이면 undefined, 없으면 ''). store 가 없으면 빈 묶음 */
export function useLogos(store, keys) {
  const { logos } = useSyncExternalStore(store.subscribe, store.get, store.get);
  const want = keys.filter(store.needsLogo).join('\n');
  useEffect(() => { if (want) store.wantLogos(want.split('\n')); }, [store, want]);
  return logos;
}
