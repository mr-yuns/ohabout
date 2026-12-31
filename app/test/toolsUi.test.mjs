// 도구 화면(components/Tools.jsx)과 그 저장소(lib/tools.js): 누르면 무엇이 불리는지, 상태마다 단추, 상세에서 뒤로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { openScreen } from './support/screen.mjs';
import { PAIRS, PICKS, STAGE, pickText } from '../core/toolPicks.mjs';
import { createTools, filterItems, groupMine, toolActs, toolLine } from '../src/lib/tools.js';
import { slashSorted, slashTitle } from '../src/lib/slashPick.js';
import { createI18n } from '../core/i18n/index.mjs';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = resolve(root, 'test', `.tmp-toolsUi-${process.pid}.mjs`);
test.after(() => rmSync(out, { force: true }));
await build({
  stdin: { contents: `
    export { default as Tools } from './src/components/Tools.jsx';
    export { macTools, TOOLS_HOME } from './src/lib/tools.js';
    export { I18nProvider } from './src/lib/i18n.jsx';
    export { setLocale } from './core/i18n/index.mjs';
  `, resolveDir: root, loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
});
const M = await import(pathToFileURL(out).href);
const { t: ko } = createI18n('ko');

const item = (key, title, extra = {}) => ({ key, name: key, title, desc: `${title} 설명`, kind: 'plugin', category: 'dev', markets: ['claude'], hasLogo: true, addedId: '', ...extra });
const mine = (id, key, title, extra = {}) => ({ id, key, title, kind: 'plugin', desc: '', hasLogo: false, on: true, state: 'ready', error: '', update: '', version: '1.0.0', skills: 1, mcps: 1, tools: 0, origin: '', account: false, needs: [], ...extra });
const ITEMS = [item('figma', 'Figma', { category: 'design' }), item('github', 'GitHub'), item('notion', 'Notion', { category: 'productivity' }), item('vercel', 'Vercel'), item('pg', 'Postgres', { kind: 'mcp', category: 'data' })];

/** 화면을 열어요. mineList: 내 도구 · api: 바꿔 볼 답 */
async function open(t, { view = {}, mineList = [], api = {} } = {}) {
  const calls = [], tried = [];
  let list = mineList;
  const log = (name, fn) => async (...a) => { calls.push([name, ...a]); return fn(...a); };
  const room = {
    toolsCatalog: log('catalog', () => ({ at: 1, markets: [{ id: 'claude', kind: 'claude', name: 'Claude', url: '', count: 5, error: '', own: false }], items: ITEMS })),
    toolsMine: log('mine', () => ({ tools: list, share: [] })), toolsLogos: log('logos', (keys) => Object.fromEntries(keys.map((k) => [k, '']))),
    toolsDetail: log('detail', (key) => ({ ...ITEMS.find((i) => i.key === key), long: '', version: '1.0.0', prompts: [], parts: [{ kind: 'mcp', name: key, desc: '', host: 'mcp.example.com', command: '' }], needs: [] })),
    toolsAdd: log('add', ({ key }) => { const tool = mine('9', key, key); list = [...list, tool]; return { tool, next: '' }; }),
    toolsSetOn: log('setOn', (id, on) => { list = list.map((x) => (x.id === id ? { ...x, on } : x)); return { tools: list, share: [] }; }),
    toolsUpdate: log('update', () => ({ tools: list, share: [] })), toolsRetry: log('retry', () => ({ tools: list, share: [] })),
    ...api,
  };
  const s = await openScreen(t, { React, act });
  s.view.room = room;
  globalThis.window.room = room;
  M.setLocale('ko'); M.macTools.reset();
  let at;
  function Page() {
    const [now, set] = React.useState({ ...M.TOOLS_HOME, ...view });
    at = now;
    return s.h(M.Tools, { view: now, onView: set, onTry: (x) => tried.push(x), onToast() {} });
  }
  await s.draw(s.h(M.I18nProvider, { locale: 'ko' }, s.h(Page)));
  const settle = async () => { for (let i = 0; i < 6; i += 1) await s.settle(); await s.run(() => new Promise((r) => { setTimeout(r, 30); })); };
  await settle();
  return { s, calls, tried, settle, view: () => at, did: (name) => calls.filter((c) => c[0] === name).map((c) => c.slice(1)) };
}

test('고른 도구: 추천 여섯 이상·무대 넷·함께 쓰기 둘, 모두 소개와 부탁 글이 두 언어에 있어요', () => {
  assert.ok(PICKS.length >= 6);
  assert.deepEqual([STAGE.length, PAIRS.length], [4, 2]);
  for (const lang of ['ko', 'en']) {
    const { t } = createI18n(lang);
    for (const key of new Set([...PICKS, ...STAGE, ...PAIRS.flatMap((p) => p.keys)])) { const x = pickText(t, key); assert.ok(x.short && x.long && x.asks.length >= 2 && ![x.short, x.long, ...x.asks].some((v) => /^tools\./.test(v)), `${lang} ${key}`); }
  }
});

test('상태마다 그 줄의 단추', () => {
  const of = (x) => toolActs(mine('1', 'a', 'A', x));
  assert.deepEqual(of({}), { act: '', toggle: true });
  assert.deepEqual(of({ update: '1.1.0' }), { act: 'update', toggle: true });
  assert.deepEqual(of({ state: 'login' }), { act: 'login', toggle: false });
  assert.deepEqual(of({ state: 'fields' }), { act: 'fields', toggle: false });
  assert.deepEqual(of({ state: 'failed' }), { act: 'retry', toggle: false });
  assert.deepEqual(of({ state: 'checking' }), { act: 'checking', toggle: true });
  for (const state of ['checking', 'failed', 'login', 'fields', 'ready']) assert.deepEqual(of({ on: false, state }), { act: '', toggle: true }, `꺼 둔 도구는 켜는 것부터: ${state}`);
  assert.equal(toolLine(mine('1', 'a', 'A', { skills: 12 }), ko), '스킬 12개, MCP 1개');
  assert.equal(toolLine(mine('1', 'a', 'A', { state: 'login', error: '로그인하지 못했어요' }), ko), '로그인하지 못했어요');
  assert.deepEqual(groupMine([mine('1', 'a', 'A', { kind: 'skill' }), mine('2', 'b', 'B')]).map((g) => g.kind), ['plugin', 'skill']);
  assert.deepEqual(filterItems(ITEMS, { category: 'data' }).map((i) => i.key), ['pg']);
});

test('저장소: 목록보다 먼저 물어 비어 온 로고는 새 목록이 오면 다시 묻고, 켜고 끄기는 실패하면 되돌려요', async () => {
  let push, ready = false, fail = false;
  const asked = [];
  const store = createTools({
    catalog: async () => ({ at: 0, markets: [], items: [] }), onCatalog: (f) => { push = f; }, mine: async () => ({ tools: [mine('1', 'figma', 'Figma')] }),
    logos: async (keys) => { asked.push(keys); return Object.fromEntries(keys.map((k) => [k, ready ? 'data:x' : ''])); },
    setOn: async () => { if (fail) throw new Error('못 바꿈'); return null; },
  });
  await store.loadCatalog(); await store.loadMine();
  store.wantLogos(['figma']); await new Promise((r) => { setTimeout(r, 40); });
  assert.deepEqual(store.get().logos, { figma: '' });
  ready = true; push({ at: 2, markets: [], items: ITEMS });
  assert.deepEqual(store.get().logos, {});
  store.wantLogos(['figma']); await new Promise((r) => { setTimeout(r, 40); });
  assert.deepEqual([store.get().logos, asked.length], [{ figma: 'data:x' }, 2]);
  // 늦게 온 마켓에 더 알맞은 로고가 있을 수 있어, 새 목록이 오면 지금 것을 보인 채 다시 물어요
  push({ at: 3, markets: [], items: ITEMS });
  assert.deepEqual([store.get().logos, store.needsLogo('figma')], [{ figma: 'data:x' }, true]);
  store.wantLogos(['figma']); await new Promise((r) => { setTimeout(r, 40); });
  assert.deepEqual([asked.length, store.needsLogo('figma')], [3, false]);
  fail = true;
  const done = store.run('setOn', '1', false);
  assert.equal(store.get().mine.tools[0].on, false, '누른 그대로 먼저');
  await assert.rejects(done);
  assert.equal(store.get().mine.tools[0].on, true);
});

test('저장소: 찾은 도구는 새 목록이 오면 다시 읽어요(로고와 설명이 목록에서 와요)', async () => {
  let push, listed = false;
  const store = createTools({ catalog: async () => ({ at: 0, markets: [], items: [] }), onCatalog: (f) => { push = f; }, found: async () => [{ id: '1', key: 'figma', title: 'Figma', hasLogo: listed }] });
  await store.loadCatalog(); await store.loadFound();
  assert.equal(store.get().found[0].hasLogo, false);
  listed = true; push({ at: 2, markets: [], items: ITEMS }); await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(store.get().found[0].hasLogo, true);
});

test('저장소: 답에서 빠진 로고는 이어서 물어요(폰은 한 번에 받을 수 있는 크기가 작음)', async () => {
  const asked = [];
  const store = createTools({ logoBatch: 3, logos: async (keys) => { asked.push(keys); return Object.fromEntries(keys.slice(0, 2).map((k) => [k, `로고 ${k}`])); } });
  store.wantLogos(['a', 'b', 'c', 'd']); await new Promise((r) => { setTimeout(r, 40); });
  assert.deepEqual(asked, [['a', 'b', 'c'], ['c', 'd']]);
  assert.deepEqual(Object.keys(store.get().logos), ['a', 'b', 'c', 'd']);
});

test('둘러보기: 누르면 그 자리에서 추가하고 ✓ 로, 줄을 누르면 상세, 부탁 글은 새 작업으로, 뒤로 가면 둘러보기', async (t) => {
  const v = await open(t);
  await v.s.press(ko('tools.addName', { name: 'GitHub' })); await v.settle();
  assert.deepEqual(v.did('add'), [[{ key: 'github', market: '' }]]);
  assert.ok(!v.s.button(ko('tools.addName', { name: 'GitHub' })), '추가한 것은 단추가 아님');
  await v.s.press(ko('tools.openName', { name: 'Vercel' })); await v.settle();
  assert.equal(v.view().key, 'vercel');
  assert.deepEqual(v.did('detail'), [['vercel']]);
  assert.match(v.s.text(), /mcp\.example\.com/);
  await v.s.press(pickText(ko, 'vercel').asks[0]);
  assert.deepEqual(v.tried, [pickText(ko, 'vercel').asks[0]]);
  await v.s.press(ko('tools.browse')); await v.settle();
  assert.equal(v.view().key, '');
});

test('내 도구: 켜고 끄기·업데이트·다시 연결이 그 도구로 불려요', async (t) => {
  const v = await open(t, { view: { page: 'mine' }, mineList: [mine('1', 'figma', 'Figma'), mine('2', 'github', 'GitHub', { update: '1.1.0' }), mine('3', 'pg', 'Postgres', { kind: 'mcp', state: 'failed', error: '서버에 연결하지 못했어요' })] });
  assert.match(v.s.text(), /서버에 연결하지 못했어요/);
  const onOff = v.s.all('[role="switch"]').find((x) => x.getAttribute('aria-label') === ko('tools.onOff', { name: 'Figma' }));
  const p = v.s.propsOf(onOff);
  await v.s.run(() => (p.onClick ? p.onClick({ currentTarget: onOff, target: onOff, stopPropagation() {}, preventDefault() {} }) : p.onChange({ target: { checked: false }, currentTarget: { checked: false } }))); await v.settle();
  assert.deepEqual(v.did('setOn'), [['1', false]]);
  await v.s.run(() => v.s.propsOf(v.s.all('button').find((b) => b.textContent === ko('tools.update'))).onClick({ stopPropagation() {}, preventDefault() {} })); await v.settle();
  await v.s.run(() => v.s.propsOf(v.s.all('button').find((b) => b.textContent === ko('tools.reconnect'))).onClick({ stopPropagation() {}, preventDefault() {} })); await v.settle();
  assert.deepEqual([v.did('update'), v.did('retry')], [[['2']], [['3']]]);
});

for (const [name, company, want] of [
  ['정할 수 있고 아직 없으면 연결', { url: '', canSet: true }, ['set']],
  ['정할 수 있고 이미 있으면 변경', { url: 'https://git.example.com/a/tools', canSet: true }, ['change']],
  ['정할 수 없으면 단추 없음', { url: 'https://git.example.com/a/tools', canSet: false }, []],
]) test(`회사 마켓(canSet): ${name}`, async (t) => {
  const markets = [{ id: 'claude', kind: 'claude', name: 'Claude', url: '', count: 5, error: '', own: false }, { id: 'company', kind: 'company', name: '우리 회사', count: 0, error: '', own: false, ...company }];
  const v = await open(t, { view: { market: 'company' }, api: { toolsCatalog: async () => ({ at: 1, items: ITEMS, markets }) } });
  assert.deepEqual(['set', 'change'].filter((k) => v.s.button(ko(`tools.companyMarket.${k}`))), want);
});

test('"/" 목록: 도구 묶음이 맨 위, 도구 이름으로도 찾고, 이름이 똑같은 명령은 앞으로', () => {
  const rows = [{ group: 'command', kind: 'app', name: 'model', aliases: [] }, { group: 'skill', kind: 'skill', name: 'figma:implement', aliases: [], tool: { key: 'figma', title: 'Figma' } }, { group: 'tool', kind: 'server', name: 'fig-mcp', aliases: [], tool: { key: 'figma', title: 'Figma' } }, { group: 'skill', kind: 'skill', name: 'remodel', aliases: [] }];
  assert.deepEqual(slashSorted(rows, '').map((i) => i.group), ['tool', 'skill', 'skill', 'command']);
  assert.deepEqual(slashSorted(rows, 'figma').map(slashTitle), ['Figma', 'implement']);
  assert.equal(slashSorted(rows, 'model')[0].name, 'model');
});

test('도구를 추가하거나 지우면 찾은 도구도 바로 다시 읽어요', async () => {
  let push = null, reads = 0;
  const store = createTools({ mine: async () => ({ tools: [] }), onChanged: (f) => { push = f; }, found: async () => { reads++; return reads === 1 ? [{ id: 'a' }] : []; } });
  await store.loadMine();
  await store.loadFound();
  push({ tools: [{ id: 'x', state: 'ready' }] });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([reads, store.get().found.length], [2, 0]);
  push({ tools: [{ id: 'x', state: 'login' }] });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(reads, 2, '상태만 바뀌면 다시 읽지 않아요');
});

/** box 안의 것(작은 문서의 고르기는 한 겹만 알아요) */
const within = (v, box, sel) => v.s.all(box).flatMap((b) => b.querySelectorAll(sel));
const slow = () => { let end; const done = new Promise((ok) => { end = ok; }); return { done, end }; };
const found = (id, title, extra = {}) => ({ id, key: `found:${id}`, kind: 'mcp', title, desc: '', hasLogo: false, from: ['claude'], login: false, blocked: '', ...extra });
const clickText = async (v, text, at = 0) => { const b = v.s.all('button').filter((x) => x.textContent === text)[at]; assert.ok(b, text); await v.s.run(() => { void v.s.propsOf(b).onClick?.({ stopPropagation() {}, preventDefault() {}, currentTarget: b, target: b }); }); await v.settle(); };

test('찾은 도구 모두 추가: 도는 동안 다른 화면으로 옮겨도 바쁨이 이어지고, 다시 눌러도 한 번만 불려요', async (t) => {
  const w = slow();
  let left = [found('a'.repeat(16), 'One'), found('b'.repeat(16), 'Two')];
  const v = await open(t, { api: { toolsFound: async () => left, toolsFoundHide: async () => true, toolsImport: async (ids) => { v.calls.push(['import', ids]); await w.done; left = []; return { tools: [mine('1', 'one', 'One'), mine('2', 'two', 'Two')], share: [], notice: '' }; } } });
  await clickText(v, ko('tools.found.all'));
  await v.s.press(ko('tools.mine')); await v.settle();
  const again = v.s.all('button').find((b) => b.getAttribute('aria-busy') === 'true');
  assert.ok(again, '옮겨 간 화면의 띠도 바쁨');
  await v.s.run(() => { void v.s.propsOf(again).onClick?.({ stopPropagation() {}, preventDefault() {}, currentTarget: again, target: again }); }); await v.settle();
  assert.equal(v.did('import').length, 1);
  await v.s.run(() => w.end()); await v.settle();
  assert.equal(M.macTools.get().importing, false);
  assert.ok(!v.s.all('[aria-busy="true"]').length);
});

/** 부를 때마다 끝내 줄 때까지 기다리는 답. ends[이름][n](값 | Error) */
const held = (names) => {
  const calls = [], ends = Object.fromEntries(names.map((n) => [n, []]));
  const api = Object.fromEntries(names.map((n) => [n, (...a) => { calls.push([n, ...a]); return new Promise((ok, no) => { ends[n].push((v) => (v instanceof Error ? no(v) : ok(v))); }); }]));
  return { calls, ends, api };
};
const tick = () => new Promise((r) => { setTimeout(r, 5); });

test('저장소: 다시 연결하는 동안 누른 삭제·저장·끄기·업데이트도 바로 하고, 앞의 일의 늦은 답은 화면을 되돌리지 않아요', async () => {
  const one = mine('1', 'a', 'A', { state: 'failed' });
  for (const [what, args, after] of [['remove', [], []], ['setFields', [{ K: 'new' }], [{ ...one, state: 'ready' }]], ['setOn', [false], [{ ...one, on: false }]], ['update', [], [{ ...one, version: '2' }]]]) {
    const w = held(['retry', what]);
    const store = createTools({ mine: async () => ({ tools: [one] }), ...w.api });
    await store.loadMine();
    const old = store.run('retry', '1');
    const now = store.run(what, '1', ...args);
    assert.deepEqual(w.calls, [['retry', '1'], [what, '1', ...args]], what);
    assert.equal(store.get().busy['1'], what);
    w.ends[what][0]({ tools: after });
    assert.deepEqual((await now).tools, after);
    w.ends.retry[0](what === 'remove' ? new Error('없는 도구') : { tools: [one] });
    assert.equal(await old, null, '앞의 일은 조용히 끝남');
    assert.deepEqual([store.get().mine.tools, store.get().busy], [after, {}], what);
  }
});

test('저장소: 같은 일을 두 번 누르면 한 번만, 켜고 끄기를 이어 누르면 마지막 것으로', async () => {
  const w = held(['retry', 'setOn', 'logout']);
  const store = createTools({ mine: async () => ({ tools: [mine('1', 'a', 'A'), mine('2', 'b', 'B')] }), ...w.api });
  await store.loadMine();
  const twice = [store.run('retry', '1'), store.run('retry', '1')];
  assert.equal(w.calls.length, 1);
  w.ends.retry[0]({ tools: [mine('1', 'a', 'A2'), mine('2', 'b', 'B')] });
  assert.deepEqual((await Promise.all(twice)).map((m) => m.tools[0].title), ['A2', 'A2']);
  const off = store.run('setOn', '1', false), on = store.run('setOn', '1', true), other = store.run('setOn', '2', false);
  assert.deepEqual(store.get().mine.tools.map((x) => x.on), [true, false]);
  w.ends.setOn[0](new Error('늦은 실패')); w.ends.setOn[2](new Error('못 바꿈'));
  assert.equal(await off, null);
  await assert.rejects(other, /못 바꿈/);
  assert.deepEqual(store.get().mine.tools.map((x) => x.on), [true, true], '안 된 도구만 되돌림');
  w.ends.setOn[1]({ tools: [mine('1', 'a', 'A'), mine('2', 'b', 'B')] });
  assert.ok(await on);
  // 끊지 않는 일은 함께 돌고, 남은 일이 있으면 계속 바쁨
  const r = store.run('retry', '1'), out = store.run('logout', '1');
  w.ends.logout[0]({ tools: [mine('1', 'a', 'A')] }); await out;
  assert.deepEqual(store.get().busy, {}); // 로그아웃은 앞의 연결을 끊음
  w.ends.retry[1]({ tools: [] }); assert.equal(await r, null);
  assert.equal(store.get().mine.tools.length, 1);
});

test('내 도구: 다시 연결하는 동안 삭제하면 바로 지우고, 되지 않으면 창이 남고 까닭을 보여요', async (t) => {
  let tries = 0, list = [mine('1', 'pg', 'Postgres', { kind: 'mcp', state: 'failed', error: '연결 실패' })];
  const v = await open(t, { view: { page: 'mine' }, mineList: list, api: { toolsMine: async () => ({ tools: list, share: [] }), toolsRetry: () => new Promise(() => {}), toolsRemove: async (id) => { v.calls.push(['remove', id]); tries += 1; if (tries === 1) throw new Error('지우지 못했어요'); list = []; return { tools: list, share: [] }; } } });
  await clickText(v, ko('tools.reconnect'));
  await v.s.press(ko('tools.menu.label', { name: 'Postgres' })); await v.settle();
  await clickText(v, ko('tools.menu.remove'));
  const yes = () => v.s.all('.danger-solid').at(-1);
  const press = async () => { await v.s.run(() => { void v.s.propsOf(yes()).onClick({ preventDefault() {}, stopPropagation() {} }); }); await v.s.run(() => new Promise((r) => { setTimeout(r, 600); })); };
  await press();
  assert.ok(yes(), '되지 않았으면 창이 그대로');
  await press();
  assert.deepEqual([v.did('remove'), v.s.all('.danger-solid').length, v.s.all('.tool-mine').length], [[['1'], ['1']], 0, 0]);
});

test('내 도구: 다시 연결하는 동안 값을 저장하면 저장하고 창을 닫아요', async (t) => {
  const v = await open(t, { view: { page: 'mine' }, mineList: [mine('1', 'pg', 'Postgres', { kind: 'mcp', state: 'failed', needs: [{ key: 'URL', label: '주소', secret: false, value: 'a', required: true, filled: true }] })],
    api: { toolsRetry: () => new Promise(() => {}), toolsSetFields: async (...a) => { v.calls.push(['setFields', ...a]); return { tools: [mine('1', 'pg', 'Postgres', { kind: 'mcp' })], share: [] }; } } });
  await clickText(v, ko('tools.reconnect'));
  await v.s.press(ko('tools.menu.label', { name: 'Postgres' })); await v.settle();
  await clickText(v, ko('tools.menu.values'));
  await v.s.type(v.s.all('input').at(-1), 'b'); await v.settle();
  await clickText(v, ko('common.save'));
  assert.deepEqual([v.did('setFields'), v.s.all('.tools-form').length], [[['1', { URL: 'b' }]], 0]);
});

const openAdd = async (v, name) => { await clickText(v, ko('tools.add')); await clickText(v, name); };
const enter = async (v, text) => { const el = within(v, '.tools-form', 'input').at(-1); await v.s.type(el, text); await v.settle(); };
const main = async (v, text) => { const b = v.s.all('.btn').filter((x) => x.textContent === text && /primary/.test(x.className)).at(-1); assert.ok(b, text); await v.s.run(() => { void v.s.propsOf(b).onClick({ preventDefault() {}, stopPropagation() {} }); }); await v.settle(); };

test('추가 창을 닫은 뒤 온 답은 쓰던 창을 닫거나 화면을 옮기지 않아요. 목록만 새로 고쳐요', async (t) => {
  const w = slow();
  const v = await open(t, { view: { page: 'mine' }, mineList: [mine('1', 'a', 'A')], api: { toolsAddDirect: async () => { await w.done; return { tools: [mine('2', 'b', 'B', { state: 'login' })], next: 'login' }; } } });
  await openAdd(v, ko('tools.addMenu.link'));
  await enter(v, 'acme/tools');
  await main(v, ko('tools.add'));
  await clickText(v, ko('common.cancel'));
  await openAdd(v, ko('tools.addMenu.command'));
  const before = v.did('mine').length;
  await v.s.run(() => w.end()); await v.settle();
  assert.ok(v.s.text().includes(ko('tools.command.title')), '쓰던 창은 그대로');
  assert.ok(!v.s.text().includes(ko('tools.connect.title', { name: 'B' })));
  assert.ok(v.did('mine').length > before, '목록은 새로');
});

test('회사 마켓 연결 해제가 안 되면 창 안에 까닭을 보여요', async (t) => {
  const markets = [{ id: 'company', kind: 'company', name: '우리 회사', url: 'https://git.example.com/a/tools', count: 0, error: '', own: false, canSet: true }];
  const v = await open(t, { view: { market: 'company' }, api: { toolsCatalog: async () => ({ at: 1, items: ITEMS, markets }), toolsCompanyMarket: async () => { throw new Error('바꿀 수 없어요'); } } });
  await clickText(v, ko('tools.companyMarket.change'));
  await clickText(v, ko('tools.companyMarket.off'));
  assert.ok(v.s.all('.tools-err').some((x) => x.textContent === '바꿀 수 없어요'));
});

test('찾기가 실패하면 가져오기 창에 실패와 [다시 시도]를 보이고, 다시 되면 목록이 나와요', async (t) => {
  let up = false;
  const v = await open(t, { view: { page: 'mine' }, mineList: [mine('1', 'a', 'A')], api: { toolsFound: async () => { if (!up) throw new Error('읽지 못함'); return [found('a'.repeat(16), 'One')]; } } });
  await openAdd(v, ko('tools.addMenu.import'));
  assert.ok(!v.s.text().includes(ko('tools.found.none')) && v.s.text().includes(ko('common.loadFail')), v.s.text());
  up = true;
  await clickText(v, ko('common.retry'));
  assert.equal(v.s.all('.tools-pick-row').length, 1);
});

test('가져오기 창은 그만 본 것과 지운 것은 골라 두지 않아요. 모두 선택은 모두', async (t) => {
  const v = await open(t, { view: { page: 'mine' }, mineList: [mine('1', 'a', 'A')], api: { toolsFound: async () => [found('a'.repeat(16), 'One'), found('b'.repeat(16), 'Two', { hidden: true })] } });
  await openAdd(v, ko('tools.addMenu.import'));
  const state = () => v.s.all('.tools-pick-row').map((x) => String(v.s.propsOf(x)['aria-checked']));
  assert.deepEqual(state(), ['true', 'false']);
  const all = async () => { await v.s.run(() => v.s.propsOf(v.s.all('.tools-pick-all')[0]).onClick({})); await v.settle(); };
  await all(); assert.deepEqual(state(), ['true', 'true']);
  await all(); assert.deepEqual(state(), ['false', 'false']);
  await v.s.run(() => v.s.propsOf(v.s.all('.tools-pick-row')[1]).onClick({})); await v.settle();
  assert.deepEqual(state(), ['false', 'true']);
});

test('저장소: 받지 못한 로고는 목록이 다시 오거나 인터넷이 돌아오면 다시 물어요', async () => {
  let up = false, back = null;
  const asked = [];
  const store = createTools({ onOnline: (f) => { back = f; }, catalog: async () => { if (!up) throw new Error('offline'); return { at: 1, markets: [], items: ITEMS }; }, logos: async (keys) => { asked.push(keys); if (!up) throw new Error('offline'); return Object.fromEntries(keys.map((k) => [k, 'data:x'])); } });
  await store.loadCatalog();
  const want = async () => { store.wantLogos(['figma'].filter((k) => !(k in store.get().logos))); await new Promise((r) => { setTimeout(r, 40); }); };
  await want(); await want();
  assert.deepEqual([asked.length, store.get().logos], [1, { figma: '' }], '못 받은 동안은 그림 자리');
  up = true; back(); await new Promise((r) => { setTimeout(r, 10); });
  assert.deepEqual([store.get().logos, store.get().catalogError, store.get().catalog.items.length], [{}, null, ITEMS.length]);
  await want();
  assert.deepEqual(store.get().logos, { figma: 'data:x' });
});

test('다른 앱에서도 사용: 누르면 바뀐 값으로 바로 보이고 끝날 때까지 한 번만. 폴더로 추가하는 동안 [추가]에 도는 표시', async (t) => {
  const w = slow(), f = slow();
  const share = (on) => [{ app: 'claude', on, able: true }];
  const v = await open(t, { view: { page: 'mine' }, api: { toolsMine: async () => ({ tools: [mine('1', 'a', 'A')], share: share(false) }), toolsShare: async (...a) => { v.calls.push(['share', ...a]); await w.done; return { tools: [mine('1', 'a', 'A')], share: share(true) }; }, toolsAddDirect: async () => { await f.done; return null; } } });
  const sw = () => v.s.all('[role="switch"]').find((x) => x.getAttribute('aria-label') === ko('tools.onOff', { name: 'Claude Code' }));
  const flip = async () => { await v.s.run(() => { v.s.propsOf(sw()).onClick({}); }); await v.settle(); };
  await flip();
  assert.deepEqual([v.s.propsOf(sw())['aria-checked'], v.s.propsOf(sw()).disabled, within(v, '.tool-mine', '.spin').length], [true, true, 1]);
  await flip();
  assert.deepEqual(v.did('share'), [['claude', true]]);
  await v.s.run(() => w.end()); await v.settle();
  assert.deepEqual([v.s.propsOf(sw())['aria-checked'], !!v.s.propsOf(sw()).disabled, within(v, '.tool-mine', '.spin').length], [true, false, 0]);
  await openAdd(v, ko('tools.addMenu.folder'));
  const add = within(v, '.tools-top', '.btn').at(-1) || v.s.all('.btn.primary')[0];
  assert.equal(v.s.propsOf(add)['aria-busy'], true);
  await v.s.run(() => f.end()); await v.settle();
  assert.ok(!v.s.propsOf(v.s.all('.btn.primary')[0])['aria-busy']);
});

test('이름 없는 칸과 단추가 없어요: 링크·마켓 창의 입력칸, 무대의 추가', async (t) => {
  const v = await open(t);
  assert.ok(v.s.button(ko('tools.addName', { name: 'GitHub' })), '무대와 줄 모두 도구 이름으로');
  assert.ok(!v.s.all('.tool-stage-cta').some((b) => !b.getAttribute('aria-label')));
  const m = await (async () => { await v.s.press(ko('tools.mine')); await v.settle(); return v; })();
  await openAdd(m, ko('tools.addMenu.link'));
  assert.equal(within(m, '.tools-form', 'input')[0].getAttribute('aria-label'), ko('tools.link.label'));
});

test('정보 수정: 바뀐 값만 보내고, 여러 줄 값은 줄이 보이는 칸으로', async (t) => {
  const need = (key, value) => ({ key, label: key, secret: false, value, required: false, filled: true });
  const v = await open(t, { view: { page: 'mine' }, mineList: [mine('1', 'pg', 'Postgres', { kind: 'mcp', state: 'fields', needs: [need('PEM', 'a\nb'), need('REGION', 'kr')] })], api: { toolsSetFields: async (...a) => { v.calls.push(['setFields', ...a]); return { tools: [], share: [] }; } } });
  await clickText(v, ko('tools.fields'));
  assert.equal(within(v, '.tools-form', 'textarea').length, 1);
  await v.s.type(within(v, '.tools-form', 'input')[0], 'us'); await v.settle();
  await clickText(v, ko('common.save'));
  assert.deepEqual(v.did('setFields'), [['1', { REGION: 'us' }]]);
});

test('저장소: 켜고 끄기를 이어 눌렀는데 모두 안 되면 처음 값으로, 앞의 것만 되었으면 그 값으로 돌아가요', async () => {
  for (const [first, want] of [[new Error('못 바꿈'), false], [{ tools: [mine('1', 'a', 'A', { on: true })] }, true]]) {
    const w = held(['setOn']);
    const store = createTools({ mine: async () => ({ tools: [mine('1', 'a', 'A', { on: false })] }), ...w.api });
    await store.loadMine();
    const a = store.run('setOn', '1', true), b = store.run('setOn', '1', false);
    w.ends.setOn[0](first); await a;
    w.ends.setOn[1](new Error('못 바꿈')); await assert.rejects(b);
    assert.equal(store.get().mine.tools[0].on, want);
  }
});
