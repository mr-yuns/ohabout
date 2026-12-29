// 봇 홈의 "확인할 것"과 확인 창: 부른 사람이 쓴 글이 그대로 보이고(S2B-30, 정함 142), 바뀐 기억을 그 자리에서 풀어요(S2B-32).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { koT } from '../core/i18n/index.mjs';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';

const UI = await bundle({
  Bots: ['components/ServiceBots.jsx', 'default'], Memory: ['components/ServiceBotMemory.jsx', 'ServiceBotMemory'], Row: ['components/ServiceBotParts.jsx', 'SvcAskRow'], Dialog: ['dialogs/ApprovalDialog.jsx', 'default'], setLocale: '../core/i18n/index.mjs', saidTitle: 'lib/serviceBots.js',
});
const SAID = 'test 폴더를 지워 줘\n둘째 줄도 그대로';
const bot = (extra = {}) => ({ id: 3, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'room', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [{ roomId: 50 }], settings: { platform: 'claude', permission: 'ask', purpose: 'CI 를 봐요' }, ...extra });
const svcOf = (b, extra = {}) => ({
  scope: `https://a|${Math.random()}`, enabled: true, bots: [b], triggers: { 3: [] }, runs: { 3: [] }, failed: {}, active: [], asks: [], extAsks: [], device: { id: 'mac', session: 's1' }, askCount: () => 0,
  loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, isCurrent: () => true, making: { current: null }, approveGrants: async () => true, approveService: async () => true, ...extra,
});
const show = async (t, b, svc, room = {}, over = {}) => {
  const ui = await screen(t, { svcBotInbox: async () => [], api: async () => ({}), ...room });
  await ui.show(UI.Bots, { svc: svcOf(b, svc), view: { botId: 3, tab: 'home' }, onView() {}, onToast() {}, user: { id: 7, features: {} }, rooms: [{ id: 50, dm: null, title: '배포 준비' }], roomTitle: () => '배포 준비', ...over });
  await ui.settle();
  return ui;
};
const NOW = new Date().toISOString();
const run = (id, o) => ({ id, botId: 3, kind: 'mention', state: 'done', roomId: 50, triggerId: null, createdAt: NOW, startedAt: NOW, endedAt: NOW, summary: { text: '했어요' }, ...o });

test('확인 줄: 다른 사람이 쓴 글이 그 사람 이름표 아래 그대로 있고, 봇이 적은 까닭과 나뉘어 보여요', async (t) => {
  const ui = await screen(t);
  const ask = { id: 1, botId: 3, kind: 'svcRun', tool: 'x', target: '', why: '이도윤 님이 부른 봇이 일하려고 해요', agentReason: '폴더를 정리하려고 해요', createdAt: NOW };
  await ui.show(UI.Row, { a: { ...ask, said: { who: '이도윤', text: SAID } }, onReply() {} });
  const by = ui.all((n) => n.attrs.class === 'svc-ask-by')[0];
  assert.equal(ui.text(by), `이도윤 님이 쓴 글${SAID}`);
  assert.doesNotMatch(ui.text(by), /정리하려고/);
  await ui.show(UI.Row, { a: { ...ask, said: { who: '', text: 'CI 실패' } }, onReply() {} });
  assert.match(ui.text(), /받은 글CI 실패/, '이벤트는 쓴 사람이 없어요');
  await ui.show(UI.Row, { a: ask, onReply() {} });
  assert.equal(ui.all((n) => n.attrs.class === 'svc-ask-by').length, 0, '내가 시킨 일에는 없어요');
});

test('승인 창: 앱의 까닭 → 부른 사람이 쓴 글 → 에이전트가 적은 까닭 차례', async (t) => {
  const ui = await screen(t);
  const req = { id: 9, kind: 'svcRun', tool: 'x', ai: 'claude', detail: '봇이 하려는 일', svcBot: { botId: 3, botName: 'CI 지킴이', runId: 4 }, why: '앱이 붙인 까닭', agentReason: '봇이 옮긴 까닭', said: { who: '이도윤', text: SAID } };
  await ui.show(UI.Dialog, { req, more: 0, onAnswer() {}, onDismiss() {} });
  const text = ui.text();
  const at = ['앱이 붙인 까닭', '이도윤 님이 쓴 글', 'test 폴더를 지워 줘', '둘째 줄도 그대로', '에이전트가 적은 까닭', '봇이 옮긴 까닭'].map((x) => text.indexOf(x));
  assert.deepEqual(at, [...at].sort((a, b) => a - b), text.slice(0, 600));
  assert.ok(at[0] >= 0);
});

test('실행 줄의 제목: 끝난 일·도는 일·기다리는 일 모두 "멘션" 대신 그 사람이 쓴 글(봇 이름은 빼고)', async (t) => {
  assert.equal(UI.saidTitle({ who: 'a', text: '@CI 지킴이 배포해 줘\n조심해서' }, 'CI 지킴이'), '배포해 줘');
  const runs = [run(5, { summary: { text: '했어요', said: { who: '이도윤', text: '@CI 지킴이 문서를 고쳐 줘' } } }), run(6, { state: 'running', summary: null }), run(7, { state: 'waiting_mac', summary: null }), run(8)];
  const ui = await show(t, bot(), { runs: { 3: runs }, active: [{ runId: 6, botId: 3, kind: 'mention', state: 'running', step: '', said: { who: '김하나', text: '@CI 지킴이 로그를 봐 줘' } }] }, {
    svcBotInbox: async () => [{ id: 'a', runId: 7, kind: 'mention', state: 'pending', said: { who: '박둘', text: '@CI 지킴이 표를 만들어 줘' } }],
  });
  for (const title of ['문서를 고쳐 줘', '로그를 봐 줘', '표를 만들어 줘']) assert.ok(ui.all((n) => n.tagName === 'B' && n.textContent === title).length, title);
  assert.equal(ui.all((n) => n.tagName === 'B' && n.textContent === '멘션').length, 1, '글을 남기지 않은 옛 실행만 "멘션"');
});

test('바뀐 기억: "확인할 것"에 바뀐 줄과 함께 있고, [괜찮아요]로 바로 풀려요. 본 것과 달라졌으면 알리고 다시 읽어요', async (t) => {
  const changed = { added: 1, removed: 0, lines: [{ t: '+', s: '- 배포는 금요일' }], mark: 'abc' };
  const seen = [];
  const toasts = [];
  let fail = null;
  let reloads = 0;
  const ui = await show(t, bot({ memoryReview: true, memoryChanged: changed }), { reloadBot: async () => { reloads++; } }, { svcBotMemoryOk: async (...a) => { seen.push(a); if (fail) throw fail; return true; } }, { onToast: (m) => toasts.push(m) });
  assert.match(ui.text(), /확인할 것/);
  assert.match(ui.text(), /밖에서 온 글을 읽고 기억이 바뀌었어요/);
  assert.match(ui.text(), /배포는 금요일/, '무엇이 바뀌었는지 그 자리에서 보여요');
  await ui.press('괜찮아요');
  assert.deepEqual([seen, reloads, toasts], [[[3, 'abc']], 1, []]);
  fail = Object.assign(new Error('그사이 바뀌었어요'), { code: 'changed_since' });
  await ui.press('괜찮아요');
  assert.deepEqual([reloads, toasts], [2, ['그사이 바뀌었어요']]);
});

test('바뀐 줄이 여기 다 보이지 않거나 기억을 새로 시작했으면 [기억 보기]만 있어요. 기억 화면에서 모두 보고 [괜찮아요]를 눌러요', async (t) => {
  const changed = { added: 1, removed: 0, lines: [{ t: '+', s: '- 배포는 금요일\u200b' }], mark: 'abc' };
  for (const [b, line] of [[{ memoryReview: true, memoryChanged: { ...changed, added: 900, cut: true } }, /기억이 바뀌었어요/], [{ memoryReview: true, memoryChanged: { lines: [], added: 0, removed: 0, cut: true } }, /기억이 바뀌었어요/], [{ memoryReview: true }, /기억이 바뀌었어요/], [{ memoryLost: true }, /기억을 열 수 없어 새로 시작했어요/], [{ memoryReview: true, memoryLost: true, memoryChanged: changed }, /기억이 바뀌었어요/]]) {
    const ui = await show(t, bot(b));
    assert.match(ui.text(), line);
    assert.deepEqual(['기억 보기', '괜찮아요'].map((x) => ui.all((n) => n.tagName === 'BUTTON' && n.textContent === x).length), [1, 0], JSON.stringify(b));
    await ui.hide();
  }
  const ui = await show(t, bot({ memoryReview: true, memoryChanged: changed }));
  assert.match(ui.text(), /금요일⟨U\+200B⟩/, '보이지 않는 글자도 드러내요(정함 156)');
});

test('ipc: 봇에는 바뀐 줄이 함께 오고, 대기 줄의 멘션에는 부른 글이 실려요. 읽지 못한 글은 실리지 않아요', async () => {
  const k = generateKeyPair();
  const me = { userId: 7, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() };
  const messages = { 1: { id: 1, authorName: '이도윤', body: '@봇 해 줘' }, 2: { id: 2, authorName: '이도윤', body: '잠김', locked: true }, 3: { id: 3, deleted: true, body: '' } };
  const paths = [];
  const api = async (m, p) => {
    paths.push(p);
    if (p === '/api/svc-bots') return { bots: [{ id: 3, sealed: '', rev: 1, hostDevice: 'mac' }, { id: 4, sealed: '', rev: 1, hostDevice: 'mac' }] };
    if (p === '/api/svc-bots/3/inbox') return { items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, kind: 'mention', state: 'pending', roomId: 50, messageId: n })) };
    const x = /messages\/(\d+)$/.exec(p);
    if (x && messages[x[1]]) return { message: messages[x[1]] };
    throw Object.assign(new Error('없음'), { status: 404 });
  };
  const review = { added: 1, removed: 0, lines: [], mark: 'm' };
  const home = { state: (id) => ({ memoryReview: id === 3 }), files: () => ({ review }) };
  const ipc = createSvcIpc({ api, me: () => me, device: () => 'mac', runner: {}, home, respond: () => true });
  const [a, b] = await ipc.list();
  assert.deepEqual([a.memoryReview, a.memoryChanged, b.memoryReview, b.memoryChanged], [true, review, false, undefined]);
  const items = await ipc.inbox(3);
  assert.deepEqual(items.map((i) => i.said), [{ who: '이도윤', text: '@봇 해 줘' }, undefined, undefined, undefined]);
  const n = paths.length;
  // 봇 홈에 다 보일 수 없는 바뀐 줄: 줄은 자르지 않고 뒤 줄부터 빼고, 다 온 것이 아니라고 알려요
  const long = { added: 3, removed: 0, lines: ['가', '나', '다'].map((c) => ({ t: '+', s: c.repeat(9000) })), mark: 'm' };
  home.files = () => ({ review: long });
  const [brief] = await ipc.list();
  assert.deepEqual([brief.memoryChanged.lines, brief.memoryChanged.cut, brief.memoryChanged.added], [long.lines.slice(0, 2), true, 3]);
  // 지금 기억을 읽지 못함(열쇠 준비 전, 파일 권한): 확인할 것은 그대로 있되 다 보인 것으로 치지 않아요
  home.files = () => { throw new Error('locked'); };
  const [unread] = await ipc.list();
  assert.deepEqual([unread.memoryReview, unread.memoryChanged], [true, { lines: [], added: 0, removed: 0, cut: true }]);
  await ipc.inbox(3);
  assert.equal(paths.slice(n).filter((p) => p.endsWith('/messages/1')).length, 0, '읽은 글은 다시 묻지 않아요');
});

test('폰에 가는 승인 요청에도 그 사람이 쓴 글이 실려요(긴 글은 줄여서). 서비스 봇의 것이 아니면 싣지 않아요', () => {
  const r = new RemoteAi({ send() {}, me: () => null, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps: {}, log: { info() {}, warn() {}, error() {} } });
  const item = { id: 1, kind: 'svcRun', tool: 'x', detail: 'd', svcBot: { botId: 3, runId: 4 }, said: { who: '이도윤', text: SAID } };
  assert.deepEqual(r.approvalView(item).said, { who: '이도윤', text: SAID });
  assert.equal(r.approvalView({ ...item, said: { who: '', text: '가'.repeat(20000) } }).said.text.length, 20000);
  assert.equal(r.approvalView({ ...item, said: { who: '', text: '가'.repeat(20001) } }).said.text.length, 20001);
  assert.equal(r.approvalView({ ...item, svcBot: undefined }).said, undefined);
});

const memoryTab = async (t, room, toasts = []) => {
  const ui = await screen(t, room);
  const b = bot();
  await ui.show(UI.Memory, { bot: b, svc: svcOf(b), onToast: (m) => toasts.push(m), onDirty() {}, now: Date.now() });
  return ui;
};
const button = (ui, name) => ui.all((n) => n.tagName === 'BUTTON' && ui.text(n).includes(name)).length;

test('기억 화면: [괜찮아요]는 거기 보인 것만 답해요. 그사이 또 바뀌었으면 알리고 바뀐 것을 다시 보여요', async (t) => {
  const review = (mark, s) => ({ lines: [{ t: '+', s }], added: 1, removed: 0, mark });
  let files = { exists: true, soul: '짧게', memory: '- 앞', canRevert: false, memoryReview: false, memoryLost: true, review: null };
  const sent = [];
  const toasts = [];
  let fail = false;
  const ui = await memoryTab(t, { svcBotFiles: async () => files, svcBotMemoryOk: async (...a) => { sent.push(a); if (fail) throw Object.assign(new Error('확인하는 사이 기억이 또 바뀌었어요.'), { code: 'changed_since' }); return true; } }, toasts);
  const ok = koT('bots.mem.ok');
  fail = true;
  files = { ...files, memory: '- 앞\n- 심은 줄', memoryReview: true, review: review('m1', '- 심은 줄') }; // "새로 시작했어요"만 보던 사이
  await ui.press(ok);
  assert.deepEqual([sent.at(-1), toasts], [[3, undefined, true], ['확인하는 사이 기억이 또 바뀌었어요.']]);
  assert.match(ui.text(), /밖에서 온 글을 읽고 기억이 바뀌었어요[\s\S]*심은 줄/, '보지 못한 줄을 바로 보여요');
  fail = false;
  for (let i = 0; i < 100 && !button(ui, ok); i += 1) { await new Promise((r) => setTimeout(r, 20)); await ui.settle(); } // 단추의 "확인하는 중"은 잠깐 머물러요
  await ui.press(ok);
  assert.deepEqual(sent.at(-1), [3, 'm1', true]);
  files = { ...files, memoryLost: false, review: { lines: [], added: 0, removed: 0, cut: true } }; // 견줄 판을 읽지 못함
  const ui2 = await memoryTab(t, { svcBotFiles: async () => files });
  assert.deepEqual([button(ui2, ok), button(ui2, koT('common.edit'))], [0, 2], '바뀐 줄을 보이지 못하면 [괜찮아요]가 없고, 고칠 수는 있어요');
});

test('기억 화면: 기억을 읽지 못하면 빈 기억이 아니라 까닭과 [다시 시도]만 있어요', async (t) => {
  let down = true;
  const ui = await memoryTab(t, { svcBotFiles: async () => { if (down) throw new Error('지금은 봇의 기억을 열 수 없어요.'); return { exists: true, soul: '', memory: '- 배포는 금요일', canRevert: false, memoryReview: false }; } });
  assert.match(ui.text(), /지금은 봇의 기억을 열 수 없어요/);
  assert.doesNotMatch(ui.text(), /아직 기억한 것이 없어요/);
  assert.deepEqual([koT('common.edit'), koT('bots.mem.ok'), koT('common.retry')].map((x) => button(ui, x)), [0, 0, 1]);
  down = false;
  await ui.press(koT('common.retry'));
  assert.match(ui.text(), /배포는 금요일/);
});
