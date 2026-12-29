// 서비스 봇 화면: 적던 글을 잃지 않기(다른 탭·봇·화면에 갔다 와도, MA6a-04·07·13·14), 실패를 "없음"으로 보이지 않기(MA6a-17), 실패한 그 일을 다시 하기(MA6a-01).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({
  Triggers: ['components/ServiceBotTriggers.jsx', 'default'], checkWhen: ['components/ServiceBotTriggers.jsx', 'checkWhen'],
  Create: ['components/ServiceBotDialogs.jsx', 'ServiceBotCreate'], Memory: ['components/ServiceBotMemory.jsx', 'ServiceBotMemory'], Bots: ['components/ServiceBots.jsx', 'default'],
  HookReceipt: ['components/ServiceBotHook.jsx', 'default'], SetupCards: ['components/ServiceBotSetup.jsx', 'default'], clearKept: ['lib/keptDraft.js', 'clearKept'],
});
const NOW = Date.parse('2026-12-23T01:00:00Z');
const bot = (extra = {}) => ({ id: 3, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [{ roomId: 50 }], settings: { platform: 'claude', permission: 'ask', purpose: 'CI 지켜보기' }, ...extra });
const svcOf = (extra = {}) => ({
  scope: 'https://a|1', enabled: true, bots: [bot()], triggers: { 3: [] }, runs: { 3: [] }, failed: {}, active: [], asks: [], extAsks: [], device: { id: 'mac', session: 's1' }, askCount: () => 0,
  loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, isCurrent: () => true, making: { current: null }, approveGrants: async () => true, approveService: async () => true, ...extra,
});
const base = (over = {}) => ({ rooms: [{ id: 50, title: '배포 준비', type: 'group' }], roomTitle: () => '배포 준비', onTab() {}, onToast() {}, user: { id: 1, features: {} }, now: NOW, ...over });
const area = (n) => n.tagName === 'TEXTAREA';
const failedRun = { id: 91, botId: 3, kind: 'chat', state: 'failed', error: 'run_error', roomId: null, createdAt: new Date(Date.now() - 60e3).toISOString(), endedAt: new Date().toISOString(), summary: { ask: 'CI 봐 줘', text: '' }, retryable: true, again: true };

test('봇 홈: 실패한 실행의 [다시 시도]는 그 일을 다시 시키고, 일할 AI 를 정하지 않은 봇이면 그 자리에서 고르는 메뉴를 열어요', async (t) => {
  UI.clearKept();
  const retried = [];
  const ui = await screen(t, { svcBotRetryRun: async (...a) => { retried.push(a); return { run: { id: 92 } }; } });
  const toasts = [], views = [];
  const props = (b) => ({ ...base(), svc: svcOf({ bots: [b], runs: { 3: [failedRun] } }), view: { botId: 3, tab: 'home' }, onView: (v) => views.push(v), onToast: (...a) => toasts.push(a) });
  await ui.show(UI.Bots, props(bot()));
  await ui.press('다시 하기');
  assert.deepEqual(retried, [[3, 91]]);
  assert.deepEqual(toasts, [], '화면에 보이는 일은 알리지 않아요');
  await ui.hide();
  toasts.length = 0; views.length = 0;
  await ui.show(UI.Bots, props(bot({ settings: { platform: '', permission: 'ask' } })));
  await ui.press('다시 하기');
  assert.equal(retried.length, 1, '플랫폼이 없으면 시키지 않음');
  assert.match(ui.text(), /연결한 일할 AI가 없어요|일할 AI 연결하기/);
  assert.deepEqual([toasts, views], [[], []]);
});

test('자동 실행: 적던 지시문은 다른 화면에 갔다 와도 남고, [취소]는 버릴지 물어요(MA6a-14)', async (t) => {
  UI.clearKept();
  const ui = await screen(t);
  const p = { ...base(), bot: bot(), svc: svcOf() };
  await ui.show(UI.Triggers, p);
  await ui.press('자동 실행 더하기');
  await ui.type(ui.field(area), '밤새 실패한 CI를 정리해 줘');
  await ui.hide();
  await ui.show(UI.Triggers, p);
  assert.equal(ui.props(ui.field(area)).value, '밤새 실패한 CI를 정리해 줘', '보던 폼과 글이 그대로');
  // 다른 봇의 화면에는 섞이지 않아요
  await ui.hide();
  await ui.show(UI.Triggers, { ...p, bot: bot({ id: 4 }), svc: svcOf({ triggers: { 4: [] }, runs: { 4: [] } }) });
  assert.equal(!!ui.field(area), false);
  await ui.hide();
  await ui.show(UI.Triggers, p);
  await ui.press('취소');
  assert.match(ui.text(), /닫을까요/);
  await ui.press(/^닫기⌘/);
  assert.equal(!!ui.field(area), false, '버리면 목록으로');
  assert.doesNotMatch(ui.text(), /작성하던 자동 실행이 있어요/);
});

test('자동 실행: 목록으로 나가면 만들다 만 것과 고치던 것을 알려 줘요', async (t) => {
  UI.clearKept();
  const ui = await screen(t);
  const trg = { id: 7, kind: 'schedule', state: 'on', action: 'ai', rev: 1, schedule: { cron: '0 9 * * 1-5', tz: 'Asia/Seoul' }, instructions: '아침 요약', replyConfirm: true, targetRoom: 50 };
  const dirty = [];
  await ui.show(UI.Triggers, { ...base({ onDirty: (v) => dirty.push(v) }), bot: bot(), svc: svcOf({ triggers: { 3: [trg] } }) });
  await ui.press(ui.all((n) => n.tagName === 'BUTTON').find((n) => /아침 요약/.test(n.textContent)));
  await ui.type(ui.field(area), '아침 요약을 더 짧게');
  assert.equal(dirty.at(-1), true, '설정 목록의 점');
  await ui.press(ui.all((n) => n.tagName === 'BUTTON').find((n) => (n.attrs.class || '').includes('svc-back')));
  assert.match(ui.text(), /수정하던 것이 있어요/);
  assert.equal(dirty.at(-1), true);
});

test('새 웹훅의 비밀값은 한 번만 보여요: 복사하지 않고 [다 했어요]를 누르면 한 번 물어요(MA6a-13)', async (t) => {
  const ui = await screen(t);
  const done = [];
  await ui.show(UI.HookReceipt, { hook: { id: 'h1', url: 'https://x.example/hooks/sb/h1', secret: 'shh-once' }, preset: 'github', onDone: () => done.push(1) });
  assert.match(ui.text(), /https:\/\/x\.example\/hooks\/sb\/h1/);
  await ui.press('다 했어요');
  assert.equal(done.length, 0, '비밀값을 복사하지 않았으면 바로 닫지 않음');
});

test('자동 실행을 읽지 못하면 "아직 없어요"가 아니라 실패와 다시 하기를 보여요(MA6a-17)', async (t) => {
  UI.clearKept();
  const ui = await screen(t);
  let loads = 0;
  await ui.show(UI.Triggers, { ...base(), bot: bot(), svc: svcOf({ triggers: {}, failed: { 3: { triggers: true } }, loadBot: async () => { loads += 1; } }) });
  assert.doesNotMatch(ui.text(), /아직/);
  await ui.press(/다시/);
  assert.equal(loads, 1);
});

test('다음 실행: 예약의 시간대로 계산하고, cron 이 틀리면 까닭을, 비면 저장만 막아요', () => {
  assert.equal(UI.checkWhen({ every: 'weekdays', time: '11:00', tz: 'Asia/Seoul' }, NOW).next.toISOString(), '2026-12-23T02:00:00.000Z');
  assert.equal(UI.checkWhen({ every: 'day', time: '09:00', tz: 'America/New_York' }, NOW).next.toISOString(), '2026-12-23T14:00:00.000Z');
  assert.equal(UI.checkWhen({ every: 'cron', cron: '', tz: 'Asia/Seoul' }, NOW).empty, true);
  for (const every of ['day', 'weekdays', 'week', 'days']) assert.equal(UI.checkWhen({ every, time: '', day: 1, days: [1], tz: 'Asia/Seoul' }, NOW).empty, true, '읽지 못한 시각으로는 저장하지 않아요(자정으로 바뀌지 않게)');
  assert.ok(UI.checkWhen({ every: 'hour', time: '', minute: 5, tz: 'Asia/Seoul' }, NOW).next);
  assert.ok(UI.checkWhen({ every: 'cron', cron: '0 9 * *', tz: 'Asia/Seoul' }, NOW).error);
  assert.ok(UI.checkWhen({ every: 'cron', cron: '* * * * *', tz: 'Asia/Seoul' }, NOW).error, '5분보다 잦으면 서버가 거절하는 까닭을 미리');
});

test('봇 만들기: 카드를 골라도 적던 글을 되돌릴 수 있고, 이미 있는 이름은 번호를 붙여요(MA6a-04·18)', async (t) => {
  const ui = await screen(t, { checkAi: async () => ({}) });
  const svc = svcOf({ bots: [bot({ name: 'CI 실패 살피기' }), bot({ id: 4, name: '새 봇 3', handle: 'bot-1' })] });
  await ui.show(UI.Create, { svc, onClose() {}, onCreated() {}, onToast() {} });
  await ui.type('svc-purpose', '매일 회의록을 정리해 줘');
  const card = () => ui.all((n) => n.tagName === 'BUTTON' && 'aria-pressed' in n.attrs);
  const ci = () => card().find((n) => n.textContent.startsWith('CI 실패 살피기'));
  await ui.press(ci());
  assert.notEqual(ui.props(ui.field('svc-purpose')).value, '매일 회의록을 정리해 줘');
  await ui.press('적던 글로 되돌리기');
  assert.equal(ui.props(ui.field('svc-purpose')).value, '매일 회의록을 정리해 줘');
  assert.ok(card().every((n) => n.attrs['aria-pressed'] === 'false'));
  assert.equal(ui.props(ui.field('svc-name')).placeholder, '새 봇 4', '이미 있는 이름은 건너뜀');
  await ui.press(ci());
  assert.equal(ui.props(ui.field('svc-name')).value, 'CI 실패 살피기 2', '같은 이름의 내 봇이 있으면 번호를 붙임');
  await ui.type('svc-purpose', '내가 고친 글');
  await ui.press(ci());
  assert.equal(ui.props(ui.field('svc-purpose')).value, '내가 고친 글', '카드를 빼도 고친 글은 그대로');
  assert.equal(ui.props(ui.field('svc-name')).value, '');
});

test('봇 만들기: 영어 이름을 다른 사람이 쓰고 있으면 다음 번호로 만들고, 직접 적은 이름이면 그 칸 아래에 알려요. 스스로 하는 일은 켜지 않아요(MA6a-18, 결정 46)', async (t) => {
  const sent = [];
  const taken = new Set(['bot-1', 'bot-2']);
  const ui = await screen(t, { checkAi: async () => ({}), svcBotCreate: async (o) => { sent.push(o); if (taken.has(o.handle)) throw Object.assign(new Error('이 서버에 같은 이름의 봇이 있어요.'), { code: 'svc_bot_handle_taken' }); return { bot: { ...bot(), id: 9, name: o.name } }; } });
  const made = [];
  // 플랫폼을 고르지 않아도 되는 "그대로 올리기" 카드
  await ui.show(UI.Create, { svc: svcOf({ bots: [] }), start: { template: 'raw' }, onClose() {}, onCreated: (b) => made.push(b.id), onToast() {} });
  await ui.type('svc-name', '알림봇');
  await ui.press(/^만들기/);
  assert.deepEqual(sent.map((x) => x.handle), ['bot-1', 'bot-2', 'bot-3']);
  assert.deepEqual(made, [9]);
  assert.deepEqual(sent[2].triggers.map((x) => x.kind), ['webhook'], '둘러보기·기억 정리를 만들지 않음');
  sent.length = 0; made.length = 0;
  await ui.hide();
  await ui.show(UI.Create, { svc: svcOf({ bots: [] }), start: { template: 'raw' }, onClose() {}, onCreated: (b) => made.push(b.id), onToast() {} });
  await ui.press('자세한 설정');
  await ui.type('svc-handle', 'bot-2');
  await ui.press(/^만들기/);
  assert.deepEqual(sent.map((x) => x.handle), ['bot-2'], '직접 적은 이름은 바꾸지 않음');
  assert.match(ui.text(), /같은 이름의 봇이 있어요/);
  assert.equal(made.length, 0);
});

test('성격과 기억: 고치는 동안 봇이 글을 바꾸면 덮지 않고 바뀐 글을 보여 준 뒤 정하게 해요(MA6a-07)', async (t) => {
  UI.clearKept();
  let files = { exists: true, soul: '친절하게', memory: '- 배포는 화요일', upkeep: { records: [] }, canRevert: false };
  const wrote = [];
  const ui = await screen(t, {
    svcBotFiles: async () => files,
    svcBotWriteMemory: async (id, text, b) => { wrote.push([text, b]); if (b !== undefined && b !== files.memory) throw Object.assign(new Error('그 사이 바뀌었어요'), { code: 'changed_since' }); files = { ...files, memory: text }; return files; },
  });
  const p = { ...base(), bot: bot(), svc: svcOf() };
  await ui.show(UI.Memory, p);
  assert.match(ui.text(), /배포는 화요일/);
  await ui.press(ui.all((n) => n.tagName === 'BUTTON' && /수정/.test(n.textContent + (n.attrs['aria-label'] || ''))).at(-1));
  await ui.type(ui.field(area), '- 배포는 수요일');
  await ui.hide();
  await ui.show(UI.Memory, p);
  assert.equal(ui.props(ui.field(area)).value, '- 배포는 수요일', '다른 탭에 갔다 와도 남음');
  files = { ...files, memory: '- 배포는 화요일\n- 봇이 더한 줄' };
  await ui.press('저장');
  assert.match(ui.text(), /봇이 더한 줄/, '바뀐 글을 보여 줌');
  assert.equal(ui.props(ui.field(area)).value, '- 배포는 수요일', '내 글도 그대로');
  assert.equal(files.memory, '- 배포는 화요일\n- 봇이 더한 줄', '덮지 않음');
});

test('대화의 제안 카드: 여럿이면 한 카드로 모으고, 승인 방식을 넓히는 줄은 꺼 둔 채. 켤 때 한 번에 저장해요(MA6a-02)', async (t) => {
  UI.clearKept();
  const saved = [], posted = [];
  const ui = await screen(t, {
    svcBotSaveSettings: async (...a) => { saved.push(a); },
    svcBotSaveTrigger: async (botId, id, fields) => { posted.push(fields); return { trigger: { id: 70, rev: 1, kind: fields.kind } }; },
    api: async (m, p, b) => { posted.push([m, p, b]); return p.endsWith('/triggers') ? { trigger: { id: 70, rev: 0 } } : {}; },
  });
  const b = bot({ settings: { platform: 'claude', permission: 'ask', effort: '' } });
  const items = [
    { index: 0, setup: { type: 'settings', effort: 'high' } },
    { index: 1, setup: { type: 'permission', permission: 'bypass' } },
    { index: 2, setup: { type: 'mention' } },
  ];
  await ui.show(UI.SetupCards, { items, run: { id: 900 }, bot: b, svc: svcOf({ bots: [b] }), roomTitle: () => '배포 준비', onTab() {}, onToast() {}, state: { bot: b, settings: b.settings, triggers: [{ kind: 'mention', id: 5, state: 'paused' }], connectors: [] }, placed: { people: [], failed: false }, connFailed: false, ctx: {}, onConnectors() {} });
  const boxes = () => ui.all((n) => n.tagName === 'INPUT' && n.type === 'checkbox');
  assert.deepEqual(boxes().map((n) => !!ui.props(n).checked), [true, false, true], '승인 방식을 넓히는 줄은 꺼 둠');
  await ui.press(/2개/);
  assert.equal(saved.length, 1);
  assert.equal(saved[0][1].effort, 'high');
  assert.equal(saved[0][1].permission, 'ask', '꺼 둔 줄은 저장하지 않음');
});

test('매시간: "매시 N 분에"로 읽히고, 59를 넘는 분은 다른 값으로 바꾸지 않고 받지 않아요(MA6a-23)', async (t) => {
  UI.clearKept();
  const ui = await screen(t);
  await ui.show(UI.Triggers, { ...base(), bot: bot(), svc: svcOf() });
  await ui.press('자동 실행 더하기');
  await ui.press('매시간');
  const minute = () => ui.field((n) => n.attrs.type === 'number' || n.type === 'number');
  assert.match(ui.text(), /매시분에/);
  await ui.type(minute(), '7');
  assert.equal(Number(ui.props(minute()).value), 7);
  await ui.type(minute(), '75');
  assert.equal(Number(ui.props(minute()).value), 7, '75 를 말없이 59 로 바꾸지 않음');
  assert.match(ui.text(), /매시 7분에 봇이 맡은 일을/, '"7분마다"로 읽히지 않게');
});
