// 폰에서 고정한 작업(전체 QA PA5-01): Mac 처럼 맨 위 '고정한 작업' 묶음에 모이고, 아래를 읽던 중에 고정해도 보던 줄이 움직이지 않으며, 결과를 알려요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';
import { slimRow } from '../../app/electron/remoteAi.mjs';
import { taskSheetItems, taskSwipe } from '../src/ui/rowActions.js';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { TaskList } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
const { taskPlace } = await server.ssrLoadModule('/src/ui/aiState.js');
const { useTaskActions } = await server.ssrLoadModule('/src/ui/RowActions.jsx');
const { SlimContext } = await server.ssrLoadModule('/src/ui/slimRow.jsx');
const h = React.createElement;

const row = (key, at, over = {}) => ({ key, ai: 'claude', name: key, at, ...over });
const names = (html) => [...html.matchAll(/<strong>([^<]+)<\/strong>/g)].map((m) => m[1]);
const heads = (html) => [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1].replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim());
const now = new Date('2026-12-24T12:00:00').getTime();
const day = 864e5;

test('고정한 작업은 맨 위 묶음에 최근순으로 모이고 아래 묶음에 되풀이하지 않아요', () => {
  const rows = [row('오늘 일', now - 1000), row('오래된 고정', now - 40 * day, { pinned: true }), row('어제 고정', now - day, { pinned: true }), row('어제 일', now - day)];
  const html = renderToStaticMarkup(h(TaskList, { rows, onOpen() {}, now }));
  assert.deepEqual(heads(html), ['고정한 작업 2', '최근 작업']);
  assert.deepEqual(names(html), ['어제 고정', '오래된 고정', '오늘 일', '어제 일']);
  assert.match(html, /aria-label="오래된 고정[^"]*고정/, '화면 읽기는 줄마다 고정인 것을 들어요');
});

test('에이전트별로 묶어도 고정한 작업이 맨 위이고, 고정이 없으면 묶음도 없어요', () => {
  const rows = [row('가', 3), row('나', 1, { ai: 'codex', pinned: true }), row('다', 2, { ai: 'codex' })];
  const html = renderToStaticMarkup(h(TaskList, { rows, onOpen() {}, groupByAgent: true, now }));
  assert.deepEqual(heads(html), ['고정한 작업 1', 'Claude Code 1', 'Codex 1']);
  assert.deepEqual(names(html), ['나', '가', '다']);
  assert.doesNotMatch(renderToStaticMarkup(h(TaskList, { rows: [row('가', 3)], onOpen() {}, now })), /고정한 작업/);
});

/** 제목 40, 줄 60, 화면 300 인 스크롤 칸을 흉내 내요(작은 문서에는 자리 계산이 없어요). */
function layout(scroll) {
  let at = 0;
  Object.defineProperty(scroll, 'scrollTop', { configurable: true, get: () => at, set: (v) => { at = Math.max(0, v); } });
  scroll.getBoundingClientRect = () => ({ top: 0, bottom: 300 });
  const flow = () => scroll.querySelectorAll('h2, .side-row');
  const high = (el) => (el.tagName === 'H2' ? 40 : 60);
  const topOf = (el) => { let y = 0; for (const x of flow()) { if (x === el) break; y += high(x); } return y - at; };
  const measure = () => { for (const el of flow()) el.getBoundingClientRect = () => ({ top: topOf(el), bottom: topOf(el) + high(el), height: high(el) }); };
  measure();
  return { topOf, measure };
}

test('아래쪽을 보다 고정하거나 풀어도 보던 줄이 화면에서 움직이지 않고, 맨 위에서는 새 묶음이 그대로 보여요', async (t) => {
  const m = await mountMini(t, act);
  const all = Array.from({ length: 20 }, (_, i) => row(`일${i}`, now - 1000 * (i + 1)));
  const show = (pinned) => m.render(h('div', { className: 'scroll' }, h(SlimContext.Provider, { value: true }, h(TaskList, { rows: all.map((r) => ({ ...r, pinned: pinned.includes(r.key) })), onOpen() {}, now })))); // 첫 화면의 줄 모양 그대로
  await show([]);
  const scroll = m.container.querySelector('.scroll');
  const line = (name) => scroll.querySelectorAll('.side-row').find((el) => el.textContent.startsWith(name) || el.getAttribute('aria-label').startsWith(`${name},`));
  // 새로 그린 줄도 자리를 갖게: 문서 요소를 만들 때마다 재는 법을 붙여요
  const make = m.doc.createElement;
  const { topOf, measure } = layout(scroll);
  m.doc.createElement = (tag) => { const el = make(tag); if (tag === 'button' || tag === 'h2') el.getBoundingClientRect = () => ({ top: topOf(el), bottom: topOf(el) + (tag === 'h2' ? 40 : 60) }); return el; };
  scroll.scrollTop = 500;
  const y = topOf(line('일9'));
  await show(['일10']);
  measure();
  assert.equal(topOf(line('일9')), y, '고정할 때');
  await show([]);
  measure();
  assert.equal(topOf(line('일9')), y, '풀 때');
  scroll.scrollTop = 0;
  await show(['일10']);
  assert.equal(scroll.scrollTop, 0, '맨 위를 보고 있으면 고정한 작업이 바로 보임');
  await m.render(null);
});

test('고정하거나 풀 때 되면 조용히(줄이 묶음을 옮겨 보임), 실패하면 까닭을 알려요', async (t) => {
  const m = await mountMini(t, act);
  const said = [];
  let fail = null;
  let acts;
  const remote = { solo: { pin: async () => { if (fail) throw fail; } } };
  function Probe() { acts = useTaskActions({ remote, toast: (text, tone) => said.push([text, tone]), reload() {} }); return null; }
  await m.render(h(Probe));
  await act(async () => { acts.run(row('가', 1), 'pin'); });
  await act(async () => { acts.run(row('가', 1, { pinned: true }), 'pin'); });
  assert.deepEqual(said, []);
  fail = Object.assign(new Error('꺼짐'), { code: 'offline' });
  await act(async () => { acts.run(row('가', 1), 'pin'); });
  assert.equal(said.length, 1); assert.equal(said[0][1], 'bad');
  await m.render(null);
});

test('채널 작업 공간으로 옮긴 작업도 목록에 채널 이름과 함께 있고, 누르면 그 채널의 작업 공간이 열려요(S2A-88)', async (t) => {
  const mac = [{ key: 'claude:a', ai: 'claude', id: 'S1', name: 'README 요약', cwd: '/w/memo', at: now - 1000, channel: { roomId: 9, title: '메모 앱', dm: false, workspace: true } }, { key: 'claude:b', ai: 'claude', id: 'S2', name: '홈 작업', cwd: '/w/shop', at: now - 2000 }];
  assert.deepEqual(mac.map((r) => slimRow(r)?.key), [undefined, 'claude:b'], '작업 공간으로 열 줄 모르는 옛 폰에는 전처럼');
  const rows = mac.map((r) => slimRow(r, { channels: true }));
  const m = await mountMini(t, act);
  const went = [];
  await m.render(h(TaskList, { rows, onOpen: (r) => went.push(taskPlace({ ...r, mac: 'sid' })), now }));
  const lines = m.container.querySelectorAll('.task-line');
  assert.match(lines[0].getAttribute('aria-label'), /^README 요약, .*메모 앱/);
  assert.doesNotMatch(lines[0].textContent, /memo/, '폴더 대신 채널 이름');
  for (const el of lines) await act(async () => { el[Object.keys(el).find((k) => k.startsWith('__reactProps'))].onClick({}); });
  assert.deepEqual(went, [['channelAi.room', { roomId: 9 }], ['homeAi.chat', { key: 'claude:b', ai: 'claude', name: '홈 작업', cwd: '/w/shop', mac: 'sid' }]]);
  // 채널에서 쓰는 동안에도 고정·이름 바꾸기·분기·보관은 되고(2026-12-29 소유자 요청), 삭제만 Mac 처럼 막아요
  assert.deepEqual([taskSwipe(rows[0]).trail.map((x) => x.id), taskSheetItems(rows[0]).items.filter((x) => !x.sep && !x.disabled).map((x) => x.id)], [['archive'], ['pin', 'rename', 'fork', 'archive']]);
});
