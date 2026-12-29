// 봇 화면을 불러오지 못했을 때(D-23, 소유자 확정 2026-12-23): 보일 것이 없는 칸은 가운데 글과 글자 [다시 시도] 하나, 다른 내용이 있는 곳은 그 내용을 두고 한 줄.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({
  Bots: ['components/ServiceBots.jsx', 'default'], Memory: ['components/ServiceBotMemory.jsx', 'ServiceBotMemory'], Picker: ['components/SvcPicker.jsx', 'default'], clearKept: 'lib/keptDraft.js',
});
const user = { id: 7, features: { svcBotConnectors: true } };
const bot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [], settings: { platform: 'claude', permission: 'ask' } };
const svcOf = (extra = {}) => ({
  scope: `https://a|${Math.random()}`, enabled: true, bots: [bot], triggers: {}, runs: {}, failed: {}, active: [], asks: [], extAsks: [], device: { id: 'mac', session: 's1' }, askCount: () => 0,
  loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, isCurrent: () => true, making: { current: null }, approveGrants: async () => true, approveService: async () => true, ...extra,
});
const props = (svc, tab) => ({ svc, view: { botId: 3, tab }, onView() {}, onToast() {}, user, rooms: [], roomTitle: () => '' });
const has = (c) => (el) => String(el.getAttribute('class') || '').split(' ').includes(c);
const alone = (ui) => ui.all(has('load-fail'));
const retries = (ui) => ui.all((el) => el.tagName === 'BUTTON' && /다시 시도/.test(el.textContent));

test('봇 홈: 결과도 자동 실행도 못 읽었으면 가운데 하나, 읽은 것이 있으면 그대로 두고 한 줄', async (t) => {
  UI.clearKept();
  let loads = 0;
  const ui = await screen(t, { api: async () => ({}) });
  await ui.show(UI.Bots, props(svcOf({ failed: { 3: { runs: true, triggers: true } }, loadBot: async () => { loads += 1; } }), 'home'));
  assert.equal(alone(ui).length, 1);
  assert.match(alone(ui)[0].textContent, /^불러오지 못했어요다시 시도$/, '까닭이나 할 일이 없으면 한 줄과 단추만');
  assert.equal(ui.all((el) => el.tagName === 'SVG').filter((el) => alone(ui)[0].contains(el)).length, 0, '가운데 단추는 글자만(↻ 없음)');
  assert.equal(retries(ui).length, 1, '실패를 알리는 곳과 다시 하는 단추는 하나');
  const before = loads;
  await ui.press(retries(ui)[0]);
  assert.equal(loads, before + 1);
  await ui.hide();
  const run = { id: 'r1', kind: 'manual', state: 'done', createdAt: '2026-12-22T01:00:00Z', endedAt: '2026-12-22T01:01:00Z', summary: { text: '원인은 시험 자료예요' } };
  await ui.show(UI.Bots, props(svcOf({ runs: { 3: [run] }, failed: { 3: { runs: true } } }), 'home'));
  assert.equal(alone(ui).length, 0);
  assert.match(ui.text(), /원인은 시험 자료예요/);
  assert.match(ui.text(), /최근 결과를 불러오지 못했어요/);
});

test('기억: 파일을 하나도 못 읽었으면 가운데', async (t) => {
  const ui = await screen(t, { svcBotFiles: async () => { throw new Error('파일을 읽지 못했어요.'); } });
  await ui.show(UI.Memory, { bot, svc: svcOf(), onToast() {}, onDirty() {}, now: Date.now() });
  assert.equal(alone(ui).length, 1);
  assert.equal(retries(ui).length, 1);
});

test('고를 목록(저장소·프로젝트)을 못 읽었으면 가운데, 읽었으면 단추 없음', async (t) => {
  let again = 0;
  const ui = await screen(t);
  const pick = (extra) => ({ unit: 'project', items: null, chosen: [], onChange() {}, onRetry: () => { again += 1; }, ...extra });
  await ui.show(UI.Picker, pick({ error: '목록을 불러오지 못했어요.' }));
  assert.equal(alone(ui).length, 1);
  await ui.press(retries(ui)[0]);
  assert.equal(again, 1);
  await ui.show(UI.Picker, pick({ items: [{ id: 'acme/api', name: 'acme/api' }] }));
  assert.equal(retries(ui).length, 0);
});

test('연결 목록: 하나도 못 읽었으면 가운데, 읽은 연결이 있으면 그대로 두고 한 줄', () => {
  const list = readFileSync(new URL('../src/components/SvcConnList.jsx', import.meta.url), 'utf8');
  assert.match(list, /ext\.error && !hooks\.length && !sorted\.length \? <LoadFail /);
  assert.match(list, /ext\.error && \(hooks\.length \|\| sorted\.length\) \? <FailRow later /);
  const mine = readFileSync(new URL('../src/components/ConnectedServices.jsx', import.meta.url), 'utf8');
  assert.match(mine, /conn\.error && !rows\.length \? <LoadFail /);
  assert.match(mine, /conn\.error && rows\.length \? <FailRow later /);
});
