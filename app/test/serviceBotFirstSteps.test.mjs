// 카드로 만든 봇이 실제로 일하기까지(전체 QA 2026-12-23, 화면에서 찾은 것): 무엇을 하면 시작하는지 말하고, 누르면 그 자리로 바로 가고, 적은 글이 그대로 일이 돼요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({
  Bots: ['components/ServiceBots.jsx', 'default'], Hub: ['components/ServiceBotSettingsHub.jsx', 'default'], Create: ['components/ServiceBotDialogs.jsx', 'ServiceBotCreate'], Memory: ['components/ServiceBotMemory.jsx', 'ServiceBotMemory'],
  Rule: ['components/ServiceBotGithub.jsx', 'GithubRuleFields'], ghPicks: 'components/ServiceBotGithub.jsx', ghPicked: 'components/ServiceBotGithub.jsx', ghRuleOut: 'components/ServiceBotGithub.jsx',
  setLocale: '../core/i18n/index.mjs', I18nProvider: 'lib/i18n.jsx',
  startSteps: 'components/ServiceBotStart.jsx', triggerTitle: 'lib/serviceBots.js', hookWaits: 'lib/serviceBots.js', roomsFirst: 'lib/serviceBots.js', answerLine: 'lib/serviceBots.js', TEMPLATES: 'lib/serviceBots.js', clearKept: 'lib/keptDraft.js',
});
const user = { id: 7, features: { svcBotConnectors: true } };
const bot = (extra = {}) => ({ id: 3, name: 'CI 지킴이', handle: 'ci-guard', whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [{ roomId: 50 }], settings: { platform: 'claude', permission: 'ask', purpose: 'CI가 실패하면 원인을 찾아요\n짧게' }, ...extra });
const svcOf = (b, extra = {}) => ({
  scope: `https://a|${Math.random()}`, enabled: true, bots: [b], triggers: { 3: [] }, runs: { 3: [] }, failed: {}, active: [], asks: [], extAsks: [], device: { id: 'mac', session: 's1' }, askCount: () => 0,
  loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, isCurrent: () => true, making: { current: null }, approveGrants: async () => true, approveService: async () => true, ...extra,
});
const hook = (over = {}, h = {}) => ({ id: 5, kind: 'webhook', state: 'paused', action: 'ai', origin: 'template', instructions: '실패한 작업의 로그를 읽어 줘', hook: { preset: 'github', url: 'https://o.example.com/hooks/x', filter: { events: ['workflow_run.failed'] }, lastAt: null, ...h }, ...over });
const rooms = [{ id: 9, dm: { id: 2 }, title: '보라' }, { id: 50, dm: null, title: '배포 준비' }];
const props = (b, svc, over = {}) => ({ svc, view: { botId: b.id, tab: 'home' }, onView() {}, onToast() {}, user, rooms, roomTitle: (id) => rooms.find((r) => r.id === id)?.title || '', ...over });
const hub = (b, triggers, view, { onTab = () => {}, onToast = () => {} } = {}) => { const svc = svcOf(b, { triggers: { 3: triggers } }); return { bot: b, svc, view, onTab, now: Date.now(), common: { svc, rooms, roomTitle: () => '배포 준비', onToast, user } }; };
const linked = { 'GET /api/svc-bots/3/connectors': { connectors: [{ provider: 'github', connectionId: 1, state: 'on', status: 'ok', scopes: ['owner/api'] }] } };
const apiOf = (routes = {}, log = []) => async (m, p, b) => { log.push([m, p, b]); const v = routes[`${m} ${p}`]; return typeof v === 'function' ? v(b) : v ?? {}; };

test('웹훅 자동 실행의 제목은 기다리는 일로 말해요. 고른 일이 없으면 어느 서비스의 웹훅인지', () => {
  assert.equal(UI.triggerTitle(hook()), 'CI 실패 · GitHub');
  assert.equal(UI.triggerTitle(hook({}, { filter: { events: ['pull_request.opened', 'pull_request.ready_for_review'] } })), 'PR 열림·리뷰 준비 · GitHub');
  assert.equal(UI.triggerTitle(hook({ action: 'raw' })), 'CI 실패 · GitHub · 그대로 올리기');
  assert.equal(UI.triggerTitle(hook({}, { preset: 'generic', filter: {} })), '다른 도구가 알리면');
  assert.equal(UI.triggerTitle(hook({ action: 'raw' }, { preset: 'generic', filter: {} })), '다른 도구가 알리면 · 그대로 올리기');
  // 새 이슈·새 PR 가운데 하나만 고른 연결 규칙
  assert.match(UI.triggerTitle({ kind: 'github', events: { groups: ['new'], newOnly: 'pr' } }), /새 PR/);
  assert.doesNotMatch(UI.triggerTitle({ kind: 'github', events: { groups: ['new'], newOnly: 'pr' } }), /이슈/);
  assert.match(UI.triggerTitle({ kind: 'gitlab', events: { groups: ['new'], newOnly: 'pr' } }), /새 MR/);
  assert.match(UI.triggerTitle({ kind: 'github', events: { groups: ['new'] } }), /이슈·PR/);
});

test('무엇을 기다리는지: 연결할 서비스 · 주소를 넣을 곳 · 이미 시작한 것과 직접 만든 것은 없음', () => {
  assert.equal(UI.hookWaits(hook()), 'conn');
  assert.equal(UI.hookWaits(hook({}, { preset: 'generic' })), 'address');
  assert.equal(UI.hookWaits(hook({}, { lastAt: '2026-12-22T00:00:00Z' })), '');
  assert.equal(UI.hookWaits(hook({ origin: 'owner' })), '');
  assert.equal(UI.hookWaits({ kind: 'github', origin: 'template' }), '');
});

test('시작하기: 다른 도구가 부르는 봇에는 주소를 넣는 걸음, 연결했는데 옛 주소를 기다리면 바꾸는 걸음', () => {
  const ids = (triggers, connected = {}) => UI.startSteps({ bot: bot(), triggers, connected }, (k) => k).map((s) => `${s.id}${s.done ? '✓' : ''}`);
  assert.deepEqual(ids([hook()]), ['ai✓', 'conn', 'place', 'try', 'on']);
  assert.deepEqual(ids([hook()], { github: { status: 'ok' } }), ['ai✓', 'switch', 'place', 'try', 'on']);
  assert.deepEqual(ids([{ kind: 'github', state: 'paused', events: { groups: ['ci_failed'] } }], { github: { status: 'ok' } }), ['ai✓', 'conn✓', 'place', 'try', 'on']);
  assert.deepEqual(ids([hook({}, { preset: 'generic', filter: {} })]), ['ai✓', 'hook', 'place', 'try', 'on']);
  assert.deepEqual(ids([hook({}, { preset: 'generic', filter: {}, lastAt: '2026-12-22T00:00:00Z' })]), ['ai✓', 'hook✓', 'place', 'try', 'on']);
});

test('시작하기: 결과 받을 곳은 실제로 결과가 가는 곳만. 채널에 넣기만 했으면 아직 정하지 않은 줄이고, 누르면 고르는 곳이 열려요(S2P-19)', async (t) => {
  const place = (triggers, extra = {}) => UI.startSteps({ bot: bot(), triggers, roomTitle: (id) => rooms.find((r) => r.id === id).title, ...extra }, (k, p) => (p?.name ? `${k} ${p.name}` : k)).find((s) => s.id === 'place');
  const at = (roomId, over = {}) => hook({ id: roomId || 5, targetRoom: roomId, ...over });
  assert.deepEqual([place([at(null)]).done, place([at(null)]).label], [false, 'bots.start.place']);
  assert.deepEqual([place([at(9)]).done, place([at(9)]).label], [true, 'bots.start.placeDone 보라'], '넣은 곳이 아니라 받을 곳');
  assert.equal(place([at(9), at(null)]).done, false, '하나라도 봇 화면에만 남으면 아직');
  assert.equal(place([at(9), at(50)]).label, 'bots.start.placeDone 보라, 배포 준비');
  assert.deepEqual([place([at(null)], { hereOnly: true }).done, place([at(null)], { hereOnly: true }).label], [true, 'bots.start.placeDone bots.start.placeHereDone']);
  assert.equal(place([{ id: 6, kind: 'mention', state: 'on' }]).label, 'bots.start.placeDone 배포 준비', '부르면 부른 채널에 답함');
  // 고르면 정하지 않은 자동 실행에만 넣어요
  const log = [], b = bot(), ui = await screen(t, { api: apiOf({}, log) });
  await ui.show(UI.Bots, props(b, svcOf(b, { triggers: { 3: [at(9), at(null)] } })));
  assert.match(ui.text(), /결과 받을 곳 정하기/);
  assert.doesNotMatch(ui.text(), /결과 받을 곳 · /);
  const row = ui.all((n) => n.tagName === 'LI' && /결과 받을 곳 정하기/.test(n.textContent))[0];
  await ui.press(ui.all((n) => n.tagName === 'BUTTON', row)[0]);
  await ui.press(ui.all((n) => n.tagName === 'BUTTON' && n.attrs.role === 'menuitem' && /배포 준비/.test(n.textContent))[0]);
  assert.deepEqual(log.filter(([m]) => m !== 'GET').map(([m, p, x]) => [m, p, x]), [['PUT', '/api/rooms/50/svc-bots/mine', { botId: 3 }], ['PATCH', '/api/svc-bots/3/triggers/5', { targetRoom: 50 }]]);
});

test('홈: 꺼져 있다고만 하지 않고 연결하면 시작한다고 말하고, [연결]은 그 서비스의 연결 창을 바로 열어요', async (t) => {
  UI.clearKept();
  const views = [];
  const b = bot();
  const run = { id: 'r1', kind: 'manual', state: 'done', createdAt: '2026-12-22T01:00:00Z', endedAt: '2026-12-22T01:01:00Z', summary: { text: '원인은 시험 자료예요' } };
  const ui = await screen(t, { api: apiOf() });
  await ui.show(UI.Bots, props(b, svcOf(b, { triggers: { 3: [hook()] }, runs: { 3: [run] } }), { onView: (v) => views.push(typeof v === 'function' ? v({}) : v) }));
  assert.match(ui.text(), /GitHub를 연결하면 시작해요/);
  assert.doesNotMatch(ui.text(), /꺼져 있어요|지금 하기로/);
  assert.match(ui.text(), /CI가 실패하면 원인을 찾아요/, '[지금 하기]로 한 일은 이 봇이 맡은 일로 불러요');
  await ui.press('연결');
  const v = views.at(-1);
  assert.deepEqual([v.tab, v.section, v.connect], ['settings', 'connections', 'github']);
});

test('이미 있는 자동 실행: "연결하지 않아도 만들 수 있어요"라 하지 않고 [연결하기]·[주소 보기]·[연결한 곳으로 바꾸기] 가운데 맞는 하나', async (t) => {
  UI.clearKept();
  const log = [];
  let kind = 'webhook';
  const tabs = [];
  const toasts = [];
  const routes = { 'PUT /api/svc-bots/3/connectors/github': () => { if (log.old) return {}; kind = 'github'; return {}; }, 'GET /api/svc-bots/3/triggers': () => ({ triggers: [{ ...hook(), kind }] }) };
  const ui = await screen(t, { api: async (m, p, x) => apiOf({ ...routes, ...(log.linked ? linked : {}) }, log)(m, p, x) });
  const b = bot();
  const show = (trg, jump) => ui.show(UI.Hub, hub(b, [trg], { tab: 'triggers', trigger: 5, jump }, { onTab: (...a) => tabs.push(a), onToast: (x) => toasts.push(x) }));
  await show(hook(), 1);
  assert.match(ui.text(), /GitHub를 연결하면 이런 일이 생길 때마다 시작해요/);
  assert.doesNotMatch(ui.text(), /연결하지 않아도 만들 수 있어요/);
  await ui.press('연결하기');
  assert.deepEqual([tabs.at(-1)[0], tabs.at(-1)[1].connect], ['connections', 'github']);
  await ui.hide();
  UI.clearKept();
  await show(hook({}, { lastAt: '2026-12-22T00:00:00Z' }), 2);
  await ui.press('주소 보기');
  assert.deepEqual([tabs.at(-1)[0], tabs.at(-1)[1].hooks], ['connections', true]);
  await ui.hide();
  // 예전에 만든 봇: 연결은 이미 있어요
  UI.clearKept();
  log.linked = true;
  log.old = true;
  await show(hook(), 3);
  await ui.press('연결한 곳으로 바꾸기');
  assert.match(ui.text(), /이 서버에서는 바꿀 수 없어요/, '옛 서버는 바꾸지 못했다고 말해요');
  assert.equal(toasts.length, 0);
  log.old = false;
  await ui.press('연결한 곳으로 바꾸기');
  assert.equal(toasts.length, 0, '바뀐 것이 화면에 바로 보여 알림은 없어요');
  assert.doesNotMatch(ui.text(), /이 서버에서는 바꿀 수 없어요/, '앞서 뜬 까닭은 지워요');
});

test('설정 왼쪽 목록: 보고 있는 묶음을 다시 누르면 그 묶음의 목록으로 돌아가요', async (t) => {
  UI.clearKept();
  const ui = await screen(t, { api: apiOf() });
  const b = bot();
  await ui.show(UI.Hub, hub(b, [hook()], { tab: 'triggers', trigger: 5, jump: 1 }));
  assert.equal(!!ui.button('새 자동 실행'), false);
  await ui.press(ui.all((n) => n.attrs['data-section'] === 'triggers' || n.dataset?.section === 'triggers')[0] || ui.all((n) => n.tagName === 'BUTTON' && n.attrs['aria-current'] === 'true')[0]);
  assert.match(ui.text(), /실패한 작업의 로그를 읽어 줘/);
  assert.ok(ui.all((n) => n.tagName === 'BUTTON' && /primary/.test(n.attrs.class || '')).some((n) => /자동 실행/.test(n.textContent)), '목록의 만들기 단추');
  // 웹훅 받기 주소로 바로 열기 → 다시 누르면 연결 목록
  await ui.hide();
  await ui.show(UI.Hub, hub(b, [hook()], { tab: 'connections', hooks: true, jump: 2 }));
  assert.match(ui.text(), /https:\/\/o\.example\.com\/hooks\/x/);
  assert.ok(ui.button('비밀값 새로 만들기'), '비밀값을 보여 준 적 없는 주소');
  await ui.press(ui.all((n) => n.tagName === 'BUTTON' && n.attrs['aria-current'] === 'true')[0]);
  assert.doesNotMatch(ui.text(), /hooks\/x/);
});

test('새 이슈와 새 PR 을 따로 골라요. 둘 다면 옛 서버도 아는 모양 그대로예요', async (t) => {
  const base = { groups: ['new', 'ci_failed'], repos: [], branches: [], ci: 'default', callers: [], skipOwn: true, publicOutsiders: false, reviewMine: true, mine: false };
  assert.deepEqual(UI.ghPicks(base), ['new_issue', 'new_pr', 'ci_failed']);
  assert.deepEqual(UI.ghPicks({ ...base, newOnly: 'pr' }), ['new_pr', 'ci_failed']);
  assert.deepEqual(UI.ghPicked(['new_pr', 'ci_failed']), { groups: ['new', 'ci_failed'], newOnly: 'pr' });
  assert.deepEqual(UI.ghPicked(['new_issue', 'new_pr']), { groups: ['new'], newOnly: '' });
  assert.deepEqual(UI.ghPicked(['ci_failed']), { groups: ['ci_failed'], newOnly: '' });
  assert.equal('newOnly' in UI.ghRuleOut(base), false);
  assert.equal(UI.ghRuleOut({ ...base, newOnly: 'issue' }).newOnly, 'issue');
  const ui = await screen(t);
  let rule = base;
  const show = () => ui.show(UI.Rule, { rule, setRule: (next) => { rule = next; }, scopes: ['owner/api'], provider: 'github' });
  await show();
  const box = (re) => ui.all((n) => n.tagName === 'LABEL').find((n) => re.test(n.textContent));
  assert.ok(box(/^새 이슈/) && box(/^새 PR/));
});

test('결과를 올릴 곳: 채널이 먼저, 다이렉트 메시지는 뒤로', () => {
  assert.deepEqual(UI.roomsFirst(rooms).map((r) => r.id), [50, 9]);
});

test('봇 만들기: 카드를 고른 뒤 고쳐 적은 글이 자동 실행이 할 일이 돼요. 고치지 않았으면 카드의 글 그대로', async (t) => {
  UI.clearKept();
  const made = [];
  const ui = await screen(t, { checkAi: async () => ({ claude: { connected: true } }), svcBotCreate: async (x) => { made.push(x); return { bot: bot() }; } });
  const show = () => ui.show(UI.Create, { svc: svcOf(bot(), { bots: [] }), start: { template: 'ci' }, onCreated() {}, onClose() {}, onToast() {}, user });
  await show();
  await ui.press(/^(봇 )?만들기/);
  assert.equal(made[0].triggers[0].instructions, UI.TEMPLATES.find((x) => x.id === 'ci').triggers[0].instructions);
  await ui.hide();
  await show();
  await ui.type((n) => n.tagName === 'TEXTAREA', 'CI가 실패하면 시험 이름만 알려 줘');
  await ui.press(/^(봇 )?만들기/);
  assert.equal(made[1].triggers[0].instructions, 'CI가 실패하면 시험 이름만 알려 줘');
  assert.equal(made[1].triggers[0].origin, 'template');
});

test('성격과 기억: 제목 줄뿐인 기억은 아직 기억한 것이 없다고 말해요', async (t) => {
  UI.clearKept();
  const ui = await screen(t, { svcBotFiles: async () => ({ exists: true, soul: '', memory: '# 기억\n\n', canRevert: false, memoryReview: false }) });
  const b = bot();
  await ui.show(UI.Memory, { bot: b, svc: svcOf(b), onToast() {}, onDirty() {}, now: Date.now() });
  assert.match(ui.text(), /아직 기억한 것이 없어요/);
  assert.match(ui.text(), /말투와 하지 말 것을 적어 두면/);
});

test('성격과 기억: 확인하는 사이 기억이 또 바뀌었으면 새 글을 다시 보여 주고 [확인]이 남아요', async (t) => {
  UI.clearKept();
  let memory = '# 기억\n- 본 줄\n', review = true, blocked = false;
  const first = `m${memory.length}`;
  const sent = [], said = [];
  const ui = await screen(t, {
    svcBotFiles: async () => ({ exists: true, soul: '짧게', memory, canRevert: false, memoryReview: review, review: review ? { lines: [], ...(blocked ? {} : { mark: `m${memory.length}` }) } : null }),
    svcBotMemoryOk: async (id, mark) => { sent.push([id, mark]); if (mark !== `m${memory.length}`) throw Object.assign(new Error('확인하는 사이 기억이 또 바뀌었어요.'), { code: 'changed_since' }); review = false; return true; },
  });
  const b = bot();
  await ui.show(UI.Memory, { bot: b, svc: svcOf(b), onToast: (...a) => said.push(a[0]), onDirty() {}, now: Date.now() });
  memory += '- 못 본 줄\n';
  await ui.press('괜찮아요');
  assert.deepEqual([said, review], [['확인하는 사이 기억이 또 바뀌었어요.'], true]);
  assert.match(ui.text(), /못 본 줄/);
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 450)); }); // 처리 중 표시의 최소 시간
  await ui.press('괜찮아요');
  assert.deepEqual([sent, review, said.length], [[[3, first], [3, `m${memory.length}`]], false, 1]);
  // 기억을 읽지 못해 바뀐 것을 다 보여 주지 못하면 [괜찮아요]를 두지 않아요
  review = true; blocked = true;
  await ui.hide();
  await ui.show(UI.Memory, { bot: b, svc: svcOf(b), onToast() {}, onDirty() {}, now: Date.now() });
  assert.match(ui.text(), /밖에서 온 글을 읽고 기억이 바뀌었어요/);
  assert.equal(ui.button('괜찮아요'), null);
});

test('결과 목록의 둘째 줄: 제목 줄뿐이면 그 제목, 아래에 글이 있으면 그 글', () => {
  assert.equal(UI.answerLine('### 짚을 곳\n- `auth.js` 42줄: 만료된 토큰을 그대로 받아요.'), 'auth.js 42줄: 만료된 토큰을 그대로 받아요.');
  assert.equal(UI.answerLine('## 바뀐 것 없음\n'), '바뀐 것 없음');
  assert.equal(UI.answerLine(''), '');
});

test('지금 하는 일: 도는 동안에도 부탁한 글이 제목이고, 막 시작했으면 "0초째"라고 하지 않아요', async (t) => {
  UI.clearKept();
  const b = bot();
  const run = { id: 'r9', kind: 'chat', state: 'running', createdAt: new Date().toISOString(), startedAt: new Date().toISOString() };
  const active = [{ runId: 'r9', botId: 3, kind: 'chat', state: 'running', step: '', ask: '오늘 배포 로그를 살펴봐 줘' }];
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {} });
  await ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: [run] }, active })));
  assert.match(ui.text(), /지금 하는 일오늘 배포 로그를 살펴봐 줘일하는 중/);
  assert.doesNotMatch(ui.text(), /0초째|봇 대화/);
  await ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: [run] }, active }), { view: { botId: 3, tab: 'chat' } }));
  assert.match(ui.text(), /오늘 배포 로그를 살펴봐 줘/);
  assert.doesNotMatch(ui.text(), /실행 Mac에서 열어요/);
});

test('영어: 봇이 여럿인 목록의 제목은 왼쪽 막대의 이름과 같이 여럿으로 말해요', async (t) => {
  UI.clearKept();
  const b = bot({ name: 'CI guard' });
  UI.setLocale('en');
  t.after(() => UI.setLocale('ko'));
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {} });
  const En = (p) => ui.React.createElement(UI.I18nProvider, { locale: 'en' }, ui.React.createElement(UI.Bots, p));
  await ui.show(En, props(b, svcOf(b, { runs: { 3: [{ id: 'r9', kind: 'chat', state: 'needs_owner', createdAt: new Date().toISOString() }] } })));
  assert.match(ui.text(), /^Service bots/);
  assert.match(ui.text(), /Waiting for your approval/);
});

test('이 Mac 이 내 것으로 확인하지 못한 설정: 무엇을 보고 어디를 누르면 되는지 봇 화면에서 알려요([저장] 단추가 없어도 한 번에)', async (t) => {
  UI.clearKept();
  const b = bot({ settingsUnsigned: true, rev: 4 });
  const saved = [], views = [], reloaded = [];
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {}, svcBotSaveSettings: async (...a) => { saved.push(a); return {}; } });
  const svc = svcOf(b, { reloadBot: async (id) => { reloaded.push(id); } });
  await ui.show(UI.Bots, props(b, svc, { onView: (v) => views.push(v) }));
  assert.match(ui.text(), /이 설정이 맞는지 확인하면 봇이 다시 일해요/);
  await ui.press('설정 보기');
  assert.equal(views.at(-1).tab, 'settings');
  await ui.show(UI.Bots, props(b, svc, { view: { botId: 3, tab: 'settings' } }));
  await ui.press('그대로 사용');
  assert.deepEqual(saved, [[3, b.settings, 4, {}]]);
  assert.deepEqual(reloaded, [3]);
  await ui.show(UI.Bots, props(bot(), svcOf(bot())));
  assert.doesNotMatch(ui.text(), /설정이 맞는지/);
});

test('시작하기: 첫 일을 하는 동안에는 [지금 해 보기]를 다시 누를 수 없어요(같은 일이 두 번 줄 서지 않게)', async (t) => {
  UI.clearKept();
  const b = bot();
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {} });
  const run = (state) => ({ id: 'r1', kind: 'manual', state, createdAt: '2026-12-22T01:00:00Z', startedAt: '2026-12-22T01:00:00Z' });
  await ui.show(UI.Bots, props(b, svcOf(b)));
  assert.match(ui.text(), /지금 해 보기/);
  for (const state of ['running', 'needs_owner', 'waiting_mac']) {
    await ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: [run(state)] } })));
    assert.match(ui.text(), /한 번 해 보기/, state);
    assert.doesNotMatch(ui.text(), /지금 해 보기/, state);
  }
  await ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: [run('failed')] } })));
  assert.match(ui.text(), /지금 해 보기/, '실패했으면 다시 해 볼 수 있어요');
});

test('봇 대화: 답에 설정 카드가 늦게 붙어도 끝까지 따라가고, 위로 올려 읽는 중이면 그대로 둬요', async (t) => {
  UI.clearKept();
  const b = bot();
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {} });
  const grown = [];
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe() { grown.push(this.fn); } unobserve() {} disconnect() {} };
  const run = { id: 'r1', kind: 'chat', state: 'done', createdAt: '2026-12-22T01:00:00Z', endedAt: '2026-12-22T01:01:00Z', summary: { ask: '해 줘', text: '이렇게 할게요.' } };
  await ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: [run] } }), { view: { botId: 3, tab: 'chat' } }));
  const log = ui.all((e) => String(e.getAttribute?.('class')).split(' ').includes('svc-log'))[0];
  const scroll = () => ui.act(() => ui.props(log).onScroll({ currentTarget: log, target: log }));
  const grow = (to) => { log.scrollHeight = to; };
  const settle = () => grown.forEach((fn) => fn([]));
  log.clientHeight = 400; grow(1000); log.scrollTop = 600; await scroll();
  // 스크롤 소식이 오기 전에 카드가 붙어 이미 바닥에서 멀어진 때: 사람이 올린 것이 아니에요
  grow(1216); await scroll(); settle();
  assert.equal(log.scrollTop, 1216);
  // 사람이 휠로 위로 올려 읽으면 더 커져도 끌어내리지 않아요
  log.scrollTop = 816; await scroll();
  for (const fn of log.listeners.wheel || []) fn({ target: log });
  log.scrollTop = 300; await scroll();
  grow(1500); settle();
  assert.equal(log.scrollTop, 300);
});

test('봇 대화: 앞의 일이 내 승인을 기다리는데 뒤에 시킨 일이 "곧 시작해요"라고 하지 않아요', async (t) => {
  UI.clearKept();
  const b = bot();
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {} });
  const run = (id, state, m) => ({ id, kind: 'chat', state, createdAt: `2026-12-22T01:0${m}:00Z`, startedAt: `2026-12-22T01:0${m}:00Z`, summary: { ask: `일 ${m}` } });
  const show = (runs) => ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: runs } }), { view: { botId: 3, tab: 'chat' } }));
  await show([run('r2', 'waiting_mac', 2), run('r1', 'needs_owner', 1)]);
  assert.match(ui.text(), /앞의 일이 끝나면 시작해요/);
  assert.doesNotMatch(ui.text(), /곧 시작해요/);
  await show([run('r2', 'waiting_mac', 2), run('r1', 'done', 1)]);
  assert.match(ui.text(), /곧 시작해요/);
});

test('기다리는 일: 이 Mac이 켜져 있으면 "Mac이 켜지면 시작해요"라고 하지 않아요(홈·대화)', async (t) => {
  UI.clearKept();
  const ui = await screen(t, { api: apiOf(), onSvcGoogleChanged: () => () => {}, svcBotInbox: async () => [{ runId: 'r1', expiresAt: '2099-01-01T00:00:00Z' }] });
  const run = { id: 'r1', kind: 'chat', state: 'waiting_mac', createdAt: '2026-12-22T01:00:00Z', summary: { ask: '일' } };
  const other = { runId: 'x1', botId: 99, state: 'running', step: '', full: true };
  const show = async (tab, over, active = []) => { const b = bot(over); await ui.hide().catch(() => {}); UI.clearKept(); await ui.show(UI.Bots, props(b, svcOf(b, { runs: { 3: [run] }, active }), { view: { botId: 3, tab } })); return ui.text(); };
  for (const tab of ['home', 'chat']) {
    const soon = await show(tab, { thisMac: true });
    assert.match(soon, /곧 시작해요/, tab);
    assert.doesNotMatch(soon, /Mac이 켜지면|Mac 대기/, tab);
    assert.match(await show(tab, { thisMac: true }, [{ ...other, full: false }]), /곧 시작해요/, `${tab}: 자리가 남아 있으면 다른 봇이 일해도 곧 시작해요`);
    // 다른 봇들이 자리를 다 쓰는 중
    const full = await show(tab, { thisMac: true }, [other]);
    assert.match(full, /앞의 일이 끝나면 시작해요/, tab);
    assert.doesNotMatch(full, /Mac이 켜지면|Mac 대기/, tab);
    assert.match(await show(tab, { thisMac: false, hostDevice: 'mac-b' }, [other]), /Mac이 켜지면 시작해요/, `${tab}: 다른 Mac 에서 도는 봇은 그대로`);
  }
  // 시작하기 카드의 "한 번 시켜 보기" 줄
  const doing = (over, active = [], more = []) => UI.startSteps({ bot: bot(over), runs: [run, ...more], active }, (k) => k).find((s) => s.id === 'try').doing;
  assert.equal(doing({}), 'bots.svcChat.soon');
  assert.equal(doing({}, [other]), 'bots.homeTab.chipQueued');
  assert.equal(doing({}, [], [{ id: 'r0', state: 'running' }]), 'bots.homeTab.chipQueued');
  assert.equal(doing({ thisMac: false }, [other]), 'bots.homeTab.chipMac');
});

// ---------- 적은 글에 되풀이하는 때가 있으면 자동 실행을 함께
const makeWith = async (t, text, { template = '' } = {}) => {
  const sent = [];
  const ui = await screen(t, { checkAi: async () => ({ claude: { connected: true } }), svcBotCreate: async (x) => { sent.push(x); return { bot: bot() }; }, api: apiOf() });
  await ui.show(UI.Create, { svc: svcOf(bot({ settings: { platform: 'claude' } })), start: template ? { template } : {}, onCreated() {}, onClose() {}, onToast() {}, user });
  await ui.type((n) => n.tagName === 'TEXTAREA', text);
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 560)); });
  await ui.settle();
  return { ui, sent, create: () => ui.press(/^만들기/) };
};
const plain = (x) => ({ kind: x.kind, state: x.state, origin: x.origin, schedule: { ...x.schedule, tz: undefined }, instructions: x.instructions });

test('"매일 아침 …"이라고 적으면 언제 하는지 보이고, [만들기] 한 번으로 켜진 자동 실행까지 만들어요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매일 아침 어제 바뀐 것을 정리해 줘');
  assert.match(ui.text(), /매일 오전 9:00에 자동 실행다음 실행 (오늘|내일)/);
  await create();
  assert.deepEqual(sent[0].triggers.map(plain), [{ kind: 'schedule', state: undefined, origin: undefined, schedule: { every: 'day', time: '09:00', tz: undefined }, instructions: '매일 아침 어제 바뀐 것을 정리해 줘' }]);
});

test('끄면 봇만 만들고, 글을 더 적어도 꺼진 채예요. 되풀이하는 말이 없으면 제안하지 않아요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매일 아침 어제 바뀐 것을 정리해 줘');
  const sw = () => ui.all((n) => n.getAttribute?.('role') === 'switch')[0];
  await ui.act(async () => { ui.props(sw()).onClick?.({ preventDefault() {}, stopPropagation() {} }); });
  await ui.type((n) => n.tagName === 'TEXTAREA', '매일 저녁 어제 바뀐 것을 정리해 줘');
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 560)); });
  assert.match(ui.text(), /매일 오후 6:00에 자동 실행/);
  assert.equal(seen(ui, (n) => n.tagName === 'SMALL' && /다음 실행/.test(n.textContent)).length, 0);
  await create();
  assert.deepEqual(sent[0].triggers, []);
  await ui.hide();
  const two = await makeWith(t, 'PR을 읽고 위험한 곳을 짚어 줘');
  assert.doesNotMatch(two.ui.text(), /자동 실행/);
  await two.ui.hide();
});

const swOf = (ui) => ui.all((n) => n.getAttribute?.('role') === 'switch')[0];
const onOf = (ui) => swOf(ui).getAttribute('aria-checked');

test('되풀이해 달라는 부탁은 또렷한데 요일이나 시각이 빠졌으면 채운 때를 보인 채 켜 둬요. 그대로 만들어도 자동 실행이 함께 생겨요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매주 새 이슈를 정리해 줘');
  assert.equal(onOf(ui), 'true');
  assert.match(ui.text(), /매주 월요일 오전 9:00에 자동 실행/);
  assert.ok(ui.button('평일') && ui.button('매주'), '채운 때를 바로 고칠 수 있게');
  await create();
  assert.deepEqual(sent[0].triggers.map((x) => x.schedule.every), ['week']);
  await ui.hide();
});

test('화면에 보인 적 없는 자동 실행은 켠 채 만들지 않아요: 적자마자 누르면 그 줄을 먼저 보이고, 꺼진 것이면 그대로 만들어요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '');
  const type = (text) => ui.type((n) => n.tagName === 'TEXTAREA', text);
  const rest = () => ui.act(async () => { await new Promise((r) => setTimeout(r, 560)); });
  const keys = (over = {}) => ui.act(async () => { ui.props(ui.all((n) => ui.props(n)?.onKeyDown && /svc-create/.test(ui.props(n).className))[0]).onKeyDown({ key: 'Enter', metaKey: true, repeat: false, preventDefault() {}, ...over }); });
  const click = (detail) => ui.act(async () => { ui.props(ui.button(/^만들기/)).onClick({ detail, preventDefault() {}, stopPropagation() {} }); });
  await type('매일 아침 메일을 정리해 줘');
  assert.doesNotMatch(ui.text(), /자동 실행/, '아직 읽지 않음');
  await create();
  assert.equal(sent.length, 0, '만들지 않음');
  assert.match(ui.text(), /매일 오전 9:00에 자동 실행/, '기다리지 않고 바로 보여요');
  assert.equal(onOf(ui), 'true');
  // 막 보인 줄에 바로 누른 것과 누르고 있는 것은 줄을 보고 누른 것이 아니에요
  await keys({ repeat: true });
  await click(2);
  assert.equal(sent.length, 0);
  await rest(); // 누르고 있으면 되풀이는 반 초쯤 뒤에 시작돼요
  await keys({ repeat: true });
  assert.equal(sent.length, 0);
  // 본 뒤에 같은 때로 글만 고쳤으면 다시 묻지 않아요. 때가 달라졌으면 달라진 줄을 먼저 보여요
  await rest();
  await type('매일 아침 8시에 새 이슈를 정리해 줘');
  await keys();
  assert.equal(sent.length, 0, '다른 때');
  assert.match(ui.text(), /매일 오전 8:00에 자동 실행/);
  await type('매일 아침 8시에 새 이슈를 요약해 줘');
  await rest();
  await keys();
  assert.deepEqual(sent[0].triggers.map(plain), [{ kind: 'schedule', state: undefined, origin: undefined, schedule: { every: 'day', time: '08:00', tz: undefined }, instructions: '매일 아침 8시에 새 이슈를 요약해 줘' }]);
  await ui.hide();
  // 부탁이 또렷하지 않아 꺼진 것이면 기다리지 않고 봇만 만들어요
  for (const text of ['매일 먹는 약 목록을 표로 만들어 줘', '서버가 매일 새벽 3시에 죽어요. 로그를 봐 주세요', 'Fix the cron job that runs every night at 2am']) {
    UI.clearKept();
    const off = await makeWith(t, '');
    await off.ui.type((n) => n.tagName === 'TEXTAREA', text);
    await off.create();
    assert.deepEqual(off.sent.map((x) => x.triggers), [[]], text);
    await off.ui.hide();
  }
});

test('켜진 줄을 본 뒤 글을 덧붙이면 켜 둔 채예요. 때가 달라지거나 없어졌으면 적자마자 눌러도 그것부터 보이고, 직접 끈 것은 때를 다시 적어도 꺼진 채예요', async (t) => {
  const ASK = '매일 아침 새 이슈를 정리해 줘';
  const START = /매일 오전 9:00에 자동 실행/;
  const open = async (text) => { UI.clearKept(); const x = await makeWith(t, text); return { ...x, type: (v) => x.ui.type((n) => n.tagName === 'TEXTAREA', v), line: () => [START.test(x.ui.text()), swOf(x.ui) ? onOf(x.ui) : null], made: () => x.sent.map((y) => y.triggers.map((z) => `${z.schedule.every} ${z.schedule.time}`)) }; };
  // 덧붙이고 바로 눌러도, 기다렸다 눌러도 보이던 그대로. 여러 번 덧붙이거나 앞에 붙여도 같아요
  for (const [wait, ...texts] of [[false, `${ASK}. 짧게 써 줘`], [true, `${ASK}. 짧게 써 줘`], [true, `${ASK}. 짧게`, `급한 것부터 봐 줘. ${ASK}. 짧게, 영어로 써 줘`]]) {
    const x = await open(ASK);
    assert.deepEqual(x.line(), [true, 'true']);
    for (const text of texts) { await x.type(text); if (wait) await rest(x.ui); }
    assert.deepEqual(x.line(), [true, 'true'], texts.at(-1));
    await x.create();
    assert.deepEqual(x.made(), [['day 09:00']], texts.at(-1));
    await x.ui.hide();
  }
  // 켜 둔 때와 다르게 만들어질 글: 바로 누르면 만들지 않고 바뀐 화면부터 보여요
  for (const [text, line] of [
    ['매일 저녁 8시에 올라오는 로그를 정리해 줘', [false, 'false']], ['새 이슈를 정리해 줘', [false, null]], [`${ASK}야 하는데 봇이 안 돌아`, [true, 'false']], ['매일 9시에 올라오는 로그를 정리해 줘', [true, 'false']], [`${ASK}. 오후 3시로 해 줘`, [true, 'false']],
  ]) {
    const x = await open(ASK);
    await x.type(text);
    assert.deepEqual(x.line(), [true, 'true'], '아직 앞의 것');
    await x.create();
    assert.deepEqual([x.sent.length, x.line()], [0, line], text);
    await rest(x.ui);
    assert.deepEqual(x.line(), line, text);
    await x.create();
    assert.deepEqual(x.made(), [[]], text);
    await x.ui.hide();
  }
  // 거둠·기간·조건·인용을 덧붙이면 꺼요. 한 번에 붙여넣은 것과 같아요
  for (const text of [`${ASK}. 아직 켜지 마`, `${ASK}. 이번 주만`, `${ASK} 라는 문장을 영어로 바꿔 줘`, `이슈가 많을 때만 ${ASK}`]) {
    const typed = await open(ASK);
    await typed.type(text);
    await typed.create();
    assert.deepEqual([typed.sent.length, typed.line()], [0, [true, 'false']], text);
    await typed.ui.hide();
    const pasted = await open(text);
    assert.deepEqual(pasted.line(), [true, 'false'], text);
    await pasted.ui.hide();
  }
  const mine = await open(ASK);
  await flip(mine.ui);
  for (const text of [`${ASK}. 짧게`, '새 이슈를 정리해 줘', ASK]) { await mine.type(text); await rest(mine.ui); assert.notEqual(mine.line()[1], 'true', text); }
  await mine.type(`${ASK}!`);
  await mine.create();
  assert.deepEqual(mine.made(), [[]]);
  await mine.ui.hide();
});

test('직접 켠 뒤 때가 다른 글이 되면 새 글로 다시 정해요. 때가 같으면 켠 채이고, 손으로 고른 때는 그대로 지켜요', async (t) => {
  const CAFE = '매일 아침 9시에 여는 카페 소개 글을 써 줘';
  const open = async () => { UI.clearKept(); const x = await makeWith(t, CAFE); assert.equal(onOf(x.ui), 'false'); await flip(x.ui); return { ...x, type: async (v) => { await x.ui.type((n) => n.tagName === 'TEXTAREA', v); await rest(x.ui); }, made: () => x.sent.map((y) => y.triggers.map((z) => `${z.schedule.every} ${z.schedule.time}`)) }; };
  for (const [text, line, made] of [[`${CAFE}. 가게는 골목에 있어`, 'true', ['day 09:00']], ['매시간 도는 크론 코드를 고쳐 줘', 'false', []], ['매주 월요일 9시에 여는 카페 소개 글을 써 줘', 'false', []], ['매주 월요일 오전 10시에 새 이슈를 정리해 줘', 'true', ['week 10:00']]]) {
    const x = await open();
    await x.type(text);
    assert.equal(onOf(x.ui), line, text);
    await x.create();
    assert.deepEqual(x.made(), [made], text);
    await x.ui.hide();
  }
  // 시각이 빈 채 켜 두었어도 요일이 달라지면 다른 때예요
  const blank = await open();
  await blank.type('매일 3시에 여는 카페 소개 글을 써 줘');
  await flip(blank.ui);
  await blank.type('매주 월요일 3시에 여는 카페 소개 글을 써 줘');
  assert.equal(onOf(blank.ui), 'false');
  await blank.ui.hide();
  const picked = await open();
  await picked.ui.press(button(picked.ui, '자동 실행 수정'));
  await picked.ui.type(timeOf(picked.ui), '오전 10시 30분');
  await picked.ui.blur(timeOf(picked.ui));
  await picked.type('매시간 도는 크론 코드를 고쳐 줘');
  await picked.create();
  assert.deepEqual(picked.made(), [['day 10:30']]);
  await picked.ui.hide();
});

test('30초를 넘겨 늦은 답이 온 뒤 봇을 읽는 동안 다시 눌러도 봇은 하나예요', async (t) => {
  UI.clearKept();
  const sent = [];
  let answer; let free; let made = 0;
  const ui = await screen(t, { checkAi: async () => ({ claude: { connected: true } }), svcBotCreate: async (x) => { sent.push(x.creationId); await new Promise((r) => { answer = r; }); return { bot: bot() }; }, api: apiOf() });
  await ui.show(UI.Create, { svc: svcOf(bot({ settings: { platform: 'claude' } }), { loadBot: () => new Promise((r) => { free = r; }) }), waitMs: 20, onCreated() { made += 1; }, onClose() {}, onToast() {}, user });
  await ui.type((n) => n.tagName === 'TEXTAREA', '이슈를 정리해 줘');
  const pause = () => ui.act(async () => { await new Promise((r) => setTimeout(r, 900)); }); // 하는 중 표시가 걷힐 때까지
  await ui.press(/^만들기/);
  await pause();
  assert.match(ui.text(), /확인하지 못했/);
  await ui.act(async () => { answer(); });
  await pause();
  assert.ok(free, '봇을 읽는 중');
  await ui.press(/^만들기/);
  await pause();
  assert.equal(sent.length, 1);
  await ui.act(async () => { free(); });
  await pause();
  assert.deepEqual([sent.length, made], [1, 1]);
  await ui.hide();
});

test('줄이 보인 뒤 이어서 누르면 만들어요: 0.4초가 지났으면 몇 번째 누름인지는 보지 않아요', async (t) => {
  UI.clearKept();
  const { ui, sent } = await makeWith(t, '');
  await ui.type((n) => n.tagName === 'TEXTAREA', '매일 아침 새 이슈를 정리해 줘');
  const made = [];
  for (const detail of [1, 2, 3]) {
    await ui.act(async () => { const b = ui.button(/^만들기/); if (b) ui.props(b).onClick({ detail, preventDefault() {}, stopPropagation() {} }); });
    made.push(sent.length);
    await ui.act(async () => { await new Promise((r) => setTimeout(r, 250)); });
  }
  assert.deepEqual(made, [0, 0, 1]);
  await ui.hide();
});

test('한글을 조합하던 ⌘↵ 는 받지 않고, 줄을 막 보인 뒤에는 잠깐 받지 않아요. 0.5초 뒤에 누르면 한 번에 만들어요', async (t) => {
  const { ui, sent } = await makeWith(t, '');
  const keys = (over = {}) => ui.act(async () => { ui.props(ui.all((n) => ui.props(n)?.onKeyDown && /svc-create/.test(ui.props(n).className))[0]).onKeyDown({ key: 'Enter', metaKey: true, repeat: false, nativeEvent: {}, preventDefault() {}, ...over }); });
  const foot = (type, e) => ui.act(async () => { ui.props(ui.button(/^만들기/))[type]?.({ detail: 0, nativeEvent: {}, preventDefault() {}, stopPropagation() {}, ...e }); });
  await ui.type((n) => n.tagName === 'TEXTAREA', '매일 아침 새 이슈를 정리해 줘');
  await keys({ nativeEvent: { isComposing: true } });
  await keys({ keyCode: 229 });
  assert.deepEqual([sent.length, /자동 실행/.test(ui.text())], [0, false], '조합을 끝내는 신호일 뿐이에요');
  await keys();
  assert.match(ui.text(), /매일 오전 9:00에 자동 실행/);
  await keys();
  await foot('onClick');
  assert.equal(sent.length, 0, '막 보인 줄을 보고 누른 것이 아니에요');
  // [만들기]에서 Enter 를 누르고 있으면 되풀이한 신호는 누른 것으로 보지 않아요
  let stopped = 0;
  await foot('onKeyDown', { key: 'Enter', repeat: true, preventDefault() { stopped += 1; } });
  await foot('onKeyDown', { key: 'Enter', repeat: false, preventDefault() { stopped += 1; } });
  assert.equal(stopped, 1);
  await ui.act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  await foot('onClick');
  assert.deepEqual(sent.map((x) => x.triggers.map((y) => y.schedule.time)), [['09:00']]);
  await ui.hide();
});

// 접는 동안과 접힌 뒤의 칸(lib/fold.jsx 의 inert)은 보이지 않는 것으로 봐요
const seen = (ui, test) => ui.all((n) => test(n) && !(() => { for (let x = n; x; x = x.parentNode) if (x.attrs && 'inert' in x.attrs) return true; return false; })());
const button = (ui, label) => seen(ui, (n) => n.tagName === 'BUTTON' && (n.textContent.trim() === label || n.attrs['aria-label'] === label))[0] || null;
const timeOf = (ui) => seen(ui, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === '시각')[0] || null;
const alerts = (ui) => seen(ui, (n) => n.getAttribute?.('role') === 'alert').map((n) => n.textContent);
const flip = (ui) => ui.act(async () => { ui.props(swOf(ui)).onClick?.({ preventDefault() {}, stopPropagation() {} }); });
const rest = (ui) => ui.act(async () => { await new Promise((r) => setTimeout(r, 560)); });

test('꺼진 채 제안하면 한 줄(글과 스위치)만 보여요. 때를 다 읽었으면 켜도 고르는 칸 없이 다음 실행과 [수정]만', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매일 9시에 올라오는 로그를 정리해 줘');
  assert.equal(onOf(ui), 'false', '모호하면 꺼진 채');
  const line = () => ui.all((n) => /^svc-new-auto\b(?!-)/.test(n.attrs.class || ''))[0];
  assert.equal(line().textContent, '매일 오전 9:00에 자동 실행');
  assert.deepEqual([!!button(ui, '평일'), !!timeOf(ui), !!button(ui, '자동 실행 수정')], [false, false, false]);
  await flip(ui);
  assert.match(line().textContent, /^매일 오전 9:00에 자동 실행다음 실행 (오늘|내일)/);
  assert.equal(!!button(ui, '평일'), false, '다 읽었으면 펼치지 않아요');
  await ui.press(button(ui, '자동 실행 수정'));
  assert.ok(button(ui, '평일') && timeOf(ui));
  await flip(ui);
  assert.deepEqual([!!button(ui, '평일'), !!timeOf(ui)], [false, false], '끄면 다시 한 줄');
  await create();
  assert.deepEqual(sent[0].triggers, []);
  await ui.hide();
});

test('부탁은 또렷하지 않아도 시각이 하나로 적혀 있으면 그 시각을 채워 둬요: 켜면 묻지 않고 그대로 만들어요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매일 오후 6시로 맞춰 정리해 줘');
  assert.match(ui.text(), /매일 오후 6:00에 자동 실행/);
  assert.deepEqual([onOf(ui), !!timeOf(ui)], ['false', false]);
  await flip(ui);
  assert.deepEqual([!!timeOf(ui), alerts(ui)], [false, []]);
  await create();
  assert.deepEqual(sent[0].triggers.map((x) => x.schedule.time), ['18:00']);
  await ui.hide();
});

test('채운 것이 있으면 켤 때 고르는 칸이 펼쳐져요. 껐다 켜도 고른 값이 그대로예요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '우리는 매주 배포하는데 배포 노트를 써 줘');
  assert.deepEqual([onOf(ui), !!button(ui, '평일')], ['false', false]);
  await flip(ui);
  assert.ok(button(ui, '평일') && timeOf(ui), '요일과 시각을 채웠으니 바로 고칠 수 있게');
  assert.deepEqual(alerts(ui), []);
  await ui.press(button(ui, '평일'));
  await flip(ui);
  assert.equal(!!button(ui, '평일'), false);
  assert.match(ui.text(), /평일 오전 9:00에 자동 실행/, '꺼져 있어도 고른 때로 보여요');
  await flip(ui);
  assert.equal(button(ui, '평일').getAttribute('aria-checked') ?? button(ui, '평일').getAttribute('aria-pressed') ?? button(ui, '평일').getAttribute('aria-selected'), 'true');
  await create();
  assert.deepEqual(sent[0].triggers.map((x) => [x.schedule.every, x.schedule.time]), [['weekdays', '09:00']]);
  await ui.hide();
});

test('시각이 빈 채 켜면 오류 대신 시각 칸에 초점을 두고 목록을 열어요. [만들기]를 눌렀을 때만 알려요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매일 6시로 맞춰 정리해 줘');
  assert.equal(onOf(ui), 'false');
  assert.doesNotMatch(ui.text(), /(?:오전 9:00|오후 2:00)에 자동 실행/);
  assert.equal(!!timeOf(ui), false, '꺼져 있으면 한 줄만');
  await flip(ui);
  await ui.settle();
  const list = () => ui.all((n) => n.getAttribute?.('role') === 'menu')[0] || null;
  assert.ok(ui.doc.activeElement === timeOf(ui), '바로 써넣을 수 있게 초점은 칸에');
  assert.ok(list(), '목록이 열려요');
  assert.deepEqual([alerts(ui), ui.props(timeOf(ui))['aria-invalid']], [[], undefined], '켜자마자 오류로 보이지 않아요');
  // 흐리지 않고, 누르면 만들지 않고 까닭을 말해요
  assert.equal(!!ui.props(ui.button(/^만들기/)).disabled, false);
  ui.doc.activeElement = null;
  await create();
  assert.equal(sent.length, 0);
  assert.deepEqual([alerts(ui), ui.props(timeOf(ui))['aria-invalid'], ui.doc.activeElement === timeOf(ui)], [['시각을 선택해 주세요.'], true, true]);
  // 껐다 켜면 처음처럼, 목록에서 고르면 그때로 만들어요
  await flip(ui);
  await flip(ui);
  await ui.settle();
  assert.deepEqual(alerts(ui), []);
  await ui.press('오전 9:00');
  assert.deepEqual([alerts(ui), !!list(), ui.props(timeOf(ui)).value], [[], false, '오전 9:00']);
  assert.match(ui.text(), /다음 실행은/);
  await create();
  assert.deepEqual(sent[0].triggers.map((x) => x.schedule.time), ['09:00']);
  await ui.hide();
  // 켜지 않으면 시각이 비어 있어도 그대로 만들어요
  const off = await makeWith(t, '매일 6시로 맞춰 정리해 줘');
  await off.create();
  assert.deepEqual(off.sent.map((x) => x.triggers), [[]]);
  await off.ui.hide();
});

test('시각을 써넣다가: 잘못 쓰면 짧게 알리고, 써넣은 채 ⌘↵ 를 누르면 옛 시각이 아니라 그 시각으로 만들어요', async (t) => {
  const { ui, sent } = await makeWith(t, '매일 6시로 맞춰 정리해 줘');
  await flip(ui);
  await ui.type(timeOf(ui), '저녁 먹고');
  await ui.blur(timeOf(ui));
  assert.equal(alerts(ui).length, 1);
  assert.match(alerts(ui)[0], /시각을 읽지 못했어요/);
  // 실제처럼 한 번 누른 것을 칸과 창이 차례로 받아요(창의 처리 함수는 누르기 전에 그린 것)
  const enter = () => ui.act(async () => {
    const e = { key: 'Enter', metaKey: true, repeat: false, nativeEvent: {}, preventDefault() {} };
    const form = ui.props(ui.all((n) => ui.props(n)?.onKeyDown && /svc-create/.test(ui.props(n).className))[0]).onKeyDown;
    ui.props(timeOf(ui)).onKeyDown(e);
    form(e);
  });
  await enter();
  assert.equal(sent.length, 0);
  await ui.type(timeOf(ui), '저녁 7시');
  await enter();
  assert.deepEqual(sent.map((x) => x.triggers.map((y) => y.schedule.time)), [['19:00']]);
  await ui.hide();
});

test('켜 둔 뒤 글을 고쳐 시각을 읽지 못하게 되면 꺼요. 시각이 빈 채 다시 켰으면 적는 동안 초점을 옮기거나 알리지 않고, [만들기]에서 물어봐요', async (t) => {
  const { ui, sent, create } = await makeWith(t, '매일 9시에 올라오는 로그를 정리해 줘');
  await flip(ui);
  await ui.type((n) => n.tagName === 'TEXTAREA', '매일 6시로 맞춰 정리해 줘');
  ui.doc.activeElement = null;
  await rest(ui);
  assert.deepEqual([onOf(ui), !!timeOf(ui), alerts(ui), !!ui.doc.activeElement], ['false', false, [], false], '읽은 때가 달라졌으니 새 글로 다시 정해요');
  await flip(ui);
  await ui.type((n) => n.tagName === 'TEXTAREA', '매일 6시로 맞춰 짧게 정리해 줘');
  await rest(ui);
  assert.deepEqual([onOf(ui), !!timeOf(ui), alerts(ui)], ['true', true, []], '때가 그대로면 켠 채예요');
  await create();
  assert.deepEqual([sent.length, alerts(ui)], [0, ['시각을 선택해 주세요.']]);
  await ui.hide();
  // 적자마자 눌러도 같아요: 빈 시각으로 보내지 않아요
  UI.clearKept();
  const fast = await makeWith(t, '매일 9시에 올라오는 로그를 정리해 줘');
  await flip(fast.ui);
  await fast.ui.type((n) => n.tagName === 'TEXTAREA', '매일 6시로 맞춰 정리해 줘');
  await fast.create();
  assert.deepEqual([fast.sent.length, onOf(fast.ui), alerts(fast.ui)], [0, 'false', []], '달라진 줄부터 보여요');
  await rest(fast.ui);
  await fast.create();
  assert.deepEqual(fast.sent.map((x) => x.triggers.length), [0]);
  await fast.ui.hide();
});

test('모호하던 글을 고쳐 또렷해지면 켜고, 다시 모호해지면 꺼요. 때를 정해 둔 카드에는 따로 제안하지 않아요', async (t) => {
  const LOG = '매일 9시에 올라오는 로그를 정리해 줘';
  const more = await makeWith(t, LOG);
  const type = async (text) => { await more.ui.type((n) => n.tagName === 'TEXTAREA', text); await rest(more.ui); };
  assert.equal(onOf(more.ui), 'false');
  await type('매일 아침 로그를 정리해 줘');
  assert.equal(onOf(more.ui), 'true');
  await type(LOG);
  assert.equal(onOf(more.ui), 'false');
  await more.ui.hide();
  const two = await makeWith(t, '매일 아침 로그를 정리해 줘', { template: 'weekly' });
  assert.doesNotMatch(two.ui.text(), /에 자동 실행/);
  await two.ui.hide();
});

test('시각 목록: Tab 으로 다른 칸에 가면 닫히고, 목록 안으로 가면 그대로예요. 고르거나 Esc 로 닫으면 초점이 시각 칸으로 돌아와 ⌘↵ 를 바로 쓸 수 있어요', async (t) => {
  const { ui } = await makeWith(t, '매일 6시로 맞춰 정리해 줘');
  const list = () => ui.all((n) => n.getAttribute?.('role') === 'menu').length;
  const blur = (to) => ui.act(async () => { ui.props(timeOf(ui)).onBlur({ relatedTarget: to }); });
  await flip(ui);
  await ui.settle();
  await blur({ closest: (q) => (q === '.time-menu' ? {} : null) });
  await blur(null);
  assert.equal(list(), 1);
  await blur({ closest: () => null });
  assert.equal(list(), 0);
  await ui.act(async () => { ui.props(timeOf(ui)).onKeyDown({ key: 'ArrowDown', nativeEvent: {}, preventDefault() {} }); });
  await ui.settle();
  const item = ui.button('오전 9:30');
  item.focus();
  await ui.press(item);
  assert.deepEqual([list(), ui.props(timeOf(ui)).value, ui.doc.activeElement === timeOf(ui)], [0, '오전 9:30', true]);
  await ui.hide();
});
