// 서비스 봇을 채널에 넣고 빼기(채널의 봇 창, DM-199)와 봇 머리의 고르기(DM-200): 줄마다 하는 일 한 줄과 단추 하나, 바꾸기·빼기는 묻고, 못 읽으면 "없음"이라 하지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({ Rooms: ['components/ServiceBotDialogs.jsx', 'ServiceBotsRoom'], Bots: ['components/ServiceBots.jsx', 'default'], Panel: ['components/AiOptionsPanel.jsx', 'default'], Memory: ['components/ServiceBotMemory.jsx', 'ServiceBotMemory'], clearKept: ['lib/keptDraft.js', 'clearKept'] });
const bot = (id, name, extra = {}) => ({ id, name, handle: `bot-${id}`, whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [], settings: { platform: 'claude', permission: 'ask', purpose: `${name}의 일` }, ...extra });
const svcOf = (bots, extra = {}) => ({
  scope: 'https://a|1', enabled: true, bots, triggers: {}, runs: Object.fromEntries((bots || []).map((b) => [b.id, []])), failed: {}, active: [], asks: [], extAsks: [], device: { id: 'mac', session: 's1' }, askCount: () => 0,
  loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, isCurrent: () => true, making: { current: null }, approveGrants: async () => true, approveService: async () => true, ...extra,
});
const room = { id: 50, title: '배포 준비', dm: false };

test('채널의 봇 창: [넣기]는 바로, 다른 봇으로 바꾸기와 빼기는 무엇이 달라지는지 묻고 해요', async (t) => {
  let here = [];
  const sent = [];
  const mine = [bot(1, 'CI 지킴이'), bot(2, '주간 보고')];
  const row = (id) => ({ id, name: mine.find((b) => b.id === id).name, mine: true, triggers: [], canAsk: true });
  const ui = await screen(t, {
    api: async (m, path, body) => {
      if (m === 'GET') return { bots: here };
      sent.push([m, path.split('/').at(-1), body?.botId]);
      here = m === 'PUT' ? [row(body.botId)] : [];
      return {};
    },
  });
  await ui.show(UI.Rooms, { room, user: { id: 7 }, svc: svcOf(mine), onClose() {}, onOpenScreen() {}, onToast() {} });
  assert.match(ui.text(), /CI 지킴이의 일/, '봇마다 하는 일 한 줄');
  await ui.press('넣기');
  assert.deepEqual(sent.shift(), ['PUT', 'mine', 1]);
  assert.match(ui.text(), /CI 지킴이 여기 있어요/);
  assert.equal(!!ui.button('넣기'), false, '하나만 넣을 수 있으니 나머지는 바꾸기');
  await ui.press('이 봇으로 바꾸기');
  assert.equal(sent.length, 0, '묻기 전에는 바꾸지 않음');
  assert.match(ui.text(), /‘주간 보고’로 바꿀까요\?/);
  assert.match(ui.text(), /‘CI 지킴이’는 빠지고, 여기에 올리던 결과도 더 올라오지 않아요/);
  await ui.press(/^이 봇으로 바꾸기⌘/);
  assert.deepEqual(sent.shift(), ['PUT', 'mine', 2]);
  await ui.press('빼기');
  assert.equal(sent.length, 0);
  assert.match(ui.text(), /‘주간 보고’를 이 채널에서 뺄까요\?/);
  await ui.press(/^빼기⌘/);
  assert.deepEqual(sent.shift(), ['DELETE', '2', undefined]);
  assert.ok(ui.button('넣기'));
});

test('채널의 봇 창: 못 읽으면 "없음"이 아니라 다시 시도, 다른 사람의 봇은 있을 때만', async (t) => {
  let down = true;
  const ui = await screen(t, { api: async () => { if (down) throw new Error('서버에 연결하지 못했어요'); return { bots: [{ id: 9, name: '남의 봇', mine: false, ownerName: '보라', triggers: [], canAsk: true }] }; } });
  await ui.show(UI.Rooms, { room, user: { id: 7 }, svc: svcOf([]), onClose() {}, onOpenScreen() {}, onToast() {} });
  assert.match(ui.text(), /불러오지 못했어요/);
  assert.doesNotMatch(ui.text(), /아직 만든 봇이 없어요|다른 사람/);
  down = false;
  await ui.press('다시 시도');
  assert.match(ui.text(), /아직 만든 봇이 없어요/);
  assert.match(ui.text(), /남의 봇/);
});

test('봇 머리: 정하지 않은 AI 와 채널은 눌러서 그 자리에서 고르고, 다 정했으면 회색 글만', async (t) => {
  UI.clearKept();
  const sent = [];
  const ui = await screen(t, {
    checkAi: async () => ({ claude: { connected: true }, codex: { connected: false } }),
    svcBotSaveSettings: async (id, s, rev) => { sent.push(['save', id, s.platform, rev]); return { settings: s, rev: rev + 1 }; },
    api: async (m, path, body) => { if (m === 'PUT') sent.push([m, path, body.botId]); return {}; },
  });
  const props = (b) => ({ svc: svcOf([b]), view: { botId: b.id, tab: 'chat' }, onView() {}, onToast() {}, user: { id: 7, features: {} }, rooms: [room], roomTitle: () => '배포 준비' });
  await ui.show(UI.Bots, props(bot(1, 'CI 지킴이', { settings: { platform: '', permission: 'ask' } })));
  await ui.press('일할 AI 정하기');
  const item = (re) => ui.all((n) => /^menuitem/.test(n.attrs.role || '')).find((n) => re.test(n.textContent));
  assert.equal(!!item(/Codex/), false, '연결한 AI 만');
  await ui.press(item(/Claude/));
  assert.deepEqual(sent.shift(), ['save', 1, 'claude', 1]);
  await ui.press('채널에 넣기');
  await ui.press(item(/배포 준비/));
  assert.deepEqual(sent.shift(), ['PUT', '/api/rooms/50/svc-bots/mine', 1]);
  await ui.hide();
  await ui.show(UI.Bots, props(bot(1, 'CI 지킴이', { places: [{ roomId: 50 }] })));
  assert.equal(!!ui.button('일할 AI 정하기'), false);
  assert.equal(!!ui.button('채널에 넣기'), false);
  assert.doesNotMatch(ui.text(), /이 Mac에서 실행/, '실행 Mac 은 다른 Mac 일 때만');
  // 머리 단추는 ▶ 그림만(확정 시안 18). 말은 말풍선과 화면 읽기에
  const run = ui.button('지금 하기');
  assert.deepEqual([run.textContent, run.attrs['aria-label']], ['', '지금 하기']);
  assert.match(run.attrs.class, /\bicon-btn\b/, '옆의 ⋯ 와 같은 테두리 없는 그림 단추');
});

test('모델 칸: 목록을 받지 못했으면 빈 칸이 아니라 그렇게 말해요(MA6a-28)', async (t) => {
  const ui = await screen(t);
  const p = { anchor: ui.doc.body, ai: 'codex', opts: { model: '', effort: '' }, change() {}, setConfig() {}, agentName: 'Codex', optionKeys: ['effort'], onReload() {}, onClose() {} };
  await ui.show(UI.Panel, { ...p, info: { models: [], settings: [] } });
  assert.match(ui.text(), /모델 목록을 받지 못했어요/);
  assert.ok(ui.button('모델 목록 새로고침'));
  await ui.show(UI.Panel, { ...p, info: { models: [{ id: 'm1', name: 'M1' }], settings: [] } });
  assert.doesNotMatch(ui.text(), /모델 목록을 받지 못했어요/);
});

test('성격과 기억: 파일 이름은 ⋯ 안에만, 정리는 마지막 것 한 줄(누르면 바뀐 줄), 못 여는 파일은 까닭을 말해요(DM-195)', async (t) => {
  UI.clearKept();
  const shown = [];
  const toasts = [];
  const done = (id, over = {}) => ({ id, kind: 'upkeep', state: 'done', createdAt: '2026-12-22T18:00:00Z', endedAt: '2026-12-22T18:00:10Z', summary: { upkeep: { changed: true, summary: '겹친 줄 1개를 합쳤어요', added: 0, removed: 1, lines: [{ t: '-', s: '배포는 금요일' }] } }, ...over });
  const ui = await screen(t, {
    svcBotFiles: async () => ({ exists: true, soul: '## 말투\n짧게', memory: '- 배포는 금요일 오후 4시', canRevert: false, memoryReview: false }),
    svcBotRevealFile: async (id, name) => { if (name === 'MEMORY.md') throw new Error('아직 만들어지지 않은 파일이에요.'); shown.push([id, name]); return true; },
  });
  const b = bot(1, 'CI 지킴이');
  let dirty = null;
  await ui.show(UI.Memory, { bot: b, svc: svcOf([b], { triggers: { 1: [] }, runs: { 1: [done('a'), done('b', { endedAt: '2026-12-21T18:00:10Z' })] } }), onToast: (x) => toasts.push(x), onDirty: (v) => { dirty = v; }, now: Date.parse('2026-12-23T01:00:00Z') });
  assert.doesNotMatch(ui.text(), /SOUL\.md|MEMORY\.md|##/, '파일 이름과 기호를 화면에 두지 않음');
  assert.match(ui.text(), /마지막 정리겹친 줄 1개를 합쳤어요/);
  assert.equal(ui.text().match(/겹친 줄 1개/g).length, 1, '지난 정리는 접어 둠');
  assert.doesNotMatch(ui.text(), /배포는 금요일−|−배포는 금요일/);
  await ui.press(/^마지막 정리/);
  assert.match(ui.text(), /−배포는 금요일/);
  await ui.press('지난 정리 1개');
  assert.equal(ui.text().match(/겹친 줄 1개/g).length, 2);
  await ui.press('성격과 규칙 더 보기');
  const item = () => ui.all((n) => /^menuitem/.test(n.attrs.role || '')).find((n) => /Finder에서 보기/.test(n.textContent));
  await ui.press(item());
  assert.deepEqual(shown, [[1, 'SOUL.md']]);
  await ui.press('기억 더 보기');
  await ui.press(item());
  assert.match(toasts.at(-1), /아직 만들어지지 않은 파일/);
  // 고치던 것이 있으면 설정 목록에 점을 찍게 알려 줘요
  assert.equal(dirty, false);
  await ui.press('수정');
  await ui.type((n) => n.tagName === 'TEXTAREA', '## 말투\n길게');
  assert.equal(dirty, true);
});

test('연결이 끊겨 멈춘 자동 실행은 끈 것과 다르게 말해요', async (t) => {
  UI.clearKept();
  const ui = await screen(t);
  const trg = (id, over) => ({ id, kind: 'github', state: 'paused', action: 'ai', instructions: `${id}번 일`, events: { groups: ['new'], repos: [] }, ...over });
  const b = bot(1, 'CI 지킴이', { places: [{ roomId: 50 }] });
  const svc = svcOf([b], { triggers: { 1: [trg(5, { pausedBy: 'conn' }), trg(6)] } });
  const p = { svc, view: { botId: 1, tab: 'home' }, onView() {}, onToast() {}, user: { id: 7, features: {} }, rooms: [room], roomTitle: () => '배포 준비' };
  await ui.show(UI.Bots, p);
  assert.equal(ui.text().match(/연결이 끊겨 멈췄어요/g)?.length, 1);
  assert.equal(ui.text().match(/꺼져 있어요|꺼 둠|꺼짐/g)?.length, 1);
  await ui.show(UI.Bots, { ...p, view: { botId: 1, tab: 'settings', section: 'triggers', jump: 1 } });
  assert.equal(ui.text().match(/연결이 끊겨 멈췄어요/g)?.length, 1);
});
