// 작업 목록의 어긋난 차례(S2A-42·S2A-81): 늦고 가끔 실패하는 가짜 Claude·Codex 위에서 작업이 끝나고, 이름이 바뀌고, 지우고, 보관하고, 창에 돌아오는 일을
// 아무렇게나 겹쳐요. 조용해진 뒤 화면이 그린 목록은 플랫폼에 있는 것과 같아야 해요. 흉내 시계와 정해 둔 씨앗이라 결과가 늘 같아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SoloRunner } from '../electron/soloRunner.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { onFakeTime } from './support/fakeTime.mjs';

const WORLDS = 150, STEPS = 14;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const dice = (seed) => () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9) | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296; };

/** 한 세계를 끝까지 돌리고 화면과 플랫폼이 다른 줄을 돌려줌 */
async function world(seed) {
  const r = dice(seed + 1), real = { claude: new Map(), codex: new Map() }, did = [];
  let n = 0, clock = 1000, calm = false;
  const add = (ai) => { const id = `019b${String(seed).padStart(4, '0')}-0000-7000-8000-${String(++n).padStart(12, '0')}`; real[ai].set(id, { id, name: `처음 ${n}`, at: ++clock, archived: false }); return id; };
  for (const ai of ['claude', 'codex', 'claude', 'codex', 'claude', 'codex']) add(ai);
  const lag = () => wait(r() * (r() < 0.15 ? 600 : 60)), brief = () => wait(r() * 30);
  const read = async (f) => { await lag(); if (!calm && r() < 0.06) throw new Error('늦음'); const v = f(); await lag(); return v; };
  const have = (ai, id) => { const x = real[ai].get(id); if (!x) throw new Error('없는 작업'); return x; };
  const claude = (x) => ({ sessionId: x.id, customTitle: x.name, cwd: '/w', lastModified: x.at * 1000 }), codex = (x) => ({ id: x.id, name: x.name, cwd: '/w', updatedAt: x.at });
  const codexList = (archived) => () => read(() => Object.assign([...real.codex.values()].filter((x) => x.archived === archived).map(codex), { indexed: true }));
  const change = (f) => async (...a) => { await brief(); f(...a); await brief(); };
  const api = {
    listClaude: () => read(() => [...real.claude.values()].map(claude)), claudeElsewhere: async () => [], claudeInfo: (id) => read(() => (real.claude.has(id) ? claude(real.claude.get(id)) : null)),
    listCodex: codexList(false), listCodexArchived: codexList(true), codexThread: (id) => read(() => codex(have('codex', id))),
    claudeDelete: change((id) => real.claude.delete(id)), codexDelete: change((id) => real.codex.delete(id)),
    codexArchive: change((id) => { have('codex', id).archived = true; }), codexUnarchive: change((id) => { have('codex', id).archived = false; }),
  };
  const home = mkdtempSync(join(tmpdir(), 'ohabout-race-')), store = new SoloStore(join(home, 'meta'));
  store.setScope('http://test.local', 1);

  // 화면: 알림을 모았다가 읽고, 읽는 사이 온 것은 한 번 더(HomeBoard 의 load 와 같음)
  let shown = null, busy = null, next = null, timer = null, soft = true;
  const load = (cached) => {
    if (busy) { next = next === null ? cached : next && cached; return busy; }
    busy = (async () => { for (let c = cached; ; c = next) { next = null; shown = await solo.list({ cached: c }); if (next === null) return; } })().finally(() => { busy = null; });
    return busy;
  };
  const emit = (name, detail) => { if (name !== 'soloList') return; soft &&= !!detail?.cached; clearTimeout(timer); timer = setTimeout(() => { const c = soft; soft = true; void load(c); }, 30); };
  const save = (ai) => change((id, name) => Object.assign(have(ai, id), { name, at: ++clock }));
  const orch = { me: { id: 1 }, aiOk: {}, running: new Map(), waiting: new Map(), jobs: new Map(), titles: new Map(), inUse: new Map(), store: { rooms: () => [] }, prefs: () => ({}), emit, sessionApi: { claudeRename: save('claude'), codexName: save('codex') } };
  const solo = new SoloRunner(orch, { store, api, home, exists: () => true });
  const over = (ai, id) => { emit('soloList', { cached: true }); solo.rowSoon(ai, id); }; // 차례가 끝남(releaseSession)
  const manage = async (action, ai, x) => { await solo.manageDo(action, store.keyOf(ai, x.id) || soloKey(ai, x.id), { ai, sessionId: x.id, cwd: '/w' }); emit('soloList', { cached: true }); await load(false); };

  void load(false);
  const jobs = [];
  for (let i = 0; i < STEPS; i++) {
    await wait(r() * (r() < 0.3 ? 400 : 60));
    const what = r(), ai = r() < 0.7 ? 'codex' : 'claude', free = [...real[ai].values()].filter((x) => !x.held), x = free[Math.floor(r() * free.length)];
    const hold = (label, job) => { did.push(`${label} ${ai} ${x.id.slice(-2)}`); x.held = true; jobs.push(job().finally(() => { x.held = false; })); };
    if (what < 0.2) { const id = add(ai); did.push(`새 작업 ${ai} ${id.slice(-2)}`); over(ai, id); }
    else if (what < 0.4 && x) { did.push(`에이전트가 이름을 바꿈 ${ai} ${x.id.slice(-2)}`); Object.assign(x, { name: `지은 ${++n}`, at: ++clock }); over(ai, x.id); }
    else if (what < 0.55 && x) hold('내가 이름을 바꿈', () => { x.own = `내 ${++n}`; return solo.rename(soloKey(ai, x.id), x.own); });
    else if (what < 0.75 && x) hold('삭제', () => manage('delete', ai, x));
    else if (what < 0.87 && x && ai === 'codex') hold(x.archived ? '꺼냄' : '보관', () => manage(x.archived ? 'unarchive' : 'archive', ai, x));
    else { did.push('창에 돌아옴'); void load(false); }
  }
  await Promise.all(jobs);
  calm = true;
  await wait(3200); // 저절로 다시 읽기(1초 뒤)까지. 새로 읽게 하지 않고 화면에 남은 것을 봐요
  await busy;
  const row = (x) => `${x.id.slice(-2)} ${x.name}${x.archived ? ' 보관' : ''}`;
  const want = ['claude', 'codex'].flatMap((ai) => [...real[ai].values()]).map((x) => row({ ...x, name: x.own || x.name })).sort();
  return { seed, did, want, got: shown.rows.map(row).sort() };
}

test(`작업 ${WORLDS}묶음을 아무렇게나 겹쳐도, 조용해지면 보이는 목록이 플랫폼의 것과 같음`, () => onFakeTime(async () => {
  for (const w of await Promise.all(Array.from({ length: WORLDS }, (_, i) => world(i)))) assert.deepEqual(w.got, w.want, `씨앗 ${w.seed}: ${w.did.join(' → ')}`);
}));
