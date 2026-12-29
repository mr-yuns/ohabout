// 서비스 연결 화면(시안 25·26): 봇 설정 › 연결, 연결 창 하나, 설정 › 연결한 서비스를 실제로 그리고 눌러 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({
  SvcConnList: ['components/SvcConnList.jsx', 'default'], SvcConnect: ['components/SvcConnect.jsx', 'default'], ConnectedServices: ['components/ConnectedServices.jsx', 'default'], unlinkName: 'components/ConnectedServices.jsx',
  connState: 'lib/svcConn.js', connText: 'lib/svcConn.js', sortConns: 'lib/svcConn.js', eventText: 'lib/svcText.js', SvcPicker: ['components/SvcPicker.jsx', 'default'],
  SetupCards: ['components/ServiceBotSetup.jsx', 'default'], quickConnect: 'components/ServiceBotSetup.jsx', GithubServerRow: 'components/ServiceBotGithub.jsx', ServerConnSection: 'components/SvcAccounts.jsx', useKept: 'lib/keptDraft.js', dropKept: 'lib/keptDraft.js', clearKept: 'lib/keptDraft.js',
  mailQuery: 'lib/ruleText.js', mailFields: 'lib/ruleText.js', splitList: 'lib/ruleText.js',
  pickRows: 'components/SvcPicker.jsx', useSvcRead: 'lib/svcRead.js', rulePick: 'components/ServiceBotTriggers.jsx', ListInput: 'components/ServiceBotParts.jsx',
});
const t0 = (k, p) => `${k}${p?.name ? `(${p.name})` : ''}`;
const bot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard', state: 'on', thisMac: true, canAsk: true, places: [] };
const user = { id: 1, email: 'kim@example.com', features: { svcBotConnectors: true } };
const PROVIDERS = [{ id: 'github', label: 'GitHub', scope: 'server' }, { id: 'gitlab', label: 'GitLab', scope: 'user' }, { id: 'jira', label: 'Jira', scope: 'user' }, { id: 'slack', label: 'Slack', scope: 'user' }];
const server = { publicUrl: 'https://o.example.com', https: true, reachable: true, usable: true };
const glConn = { id: 7, host: 'gitlab.example.com', baseUrl: 'https://gitlab.example.com', account: 'kim', state: 'on', status: 'ok', tokenKind: 'personal', user: { username: 'kim', name: '김서버' } };
const k = (x = {}) => ({ provider: 'gitlab', providerLabel: 'GitLab', connectionId: 7, state: 'on', status: 'ok', scopes: ['group/api'], lastEventAt: null, connection: { id: 7, baseUrl: glConn.baseUrl, extAccount: 'kim', label: 'gitlab.example.com', status: 'ok' }, how: [], ...x });
/** 가짜 서버: 길 → 답(함수면 부름). 없는 길은 빈 답 */
const apiOf = (routes, log = []) => async (m, p, b) => {
  log.push([m, p, b]);
  const key = Object.keys(routes).find((x) => x === `${m} ${p}` || (x.endsWith('*') && `${m} ${p}`.startsWith(x.slice(0, -1))));
  const v = key ? routes[key] : {};
  return typeof v === 'function' ? v(b, p) : v;
};
/** 뒤늦게(0ms 뒤에) 읽는 목록이 보일 때까지 */
const see = async (ui, re) => { for (let i = 0; i < 60 && !re.test(ui.text()); i += 1) { await new Promise((r) => setTimeout(r, 5)); await ui.settle(); } assert.match(ui.text(), re); };
const err = (message, code = 'bad', status = 400) => Object.assign(new Error(message), { code, status });
const base = (x = {}) => ({
  'GET /api/svc-connect': { server, admin: false, providers: PROVIDERS, mine: [], identities: [], serverConnections: [] },
  'GET /api/svc-bots/3/connectors': { connectors: [] },
  'GET /api/svc-connect/github': { app: { id: 1, slug: 'ohabout-o' }, usable: true, installs: [], pending: 0, linked: [] },
  'GET /api/svc-bots/3/github': { app: { id: 1, slug: 'ohabout-o' }, repos: [], pending: 0, linked: false, account: '' },
  'GET /api/svc-connect/gitlab': { usable: true, connections: [] },
  'GET /api/svc-bots/3/gitlab': { connections: [], hooks: [], account: '' },
  'GET /api/svc-connect/jira': { usable: true, connections: [] },
  'GET /api/svc-bots/3/jira': { connections: [], hook: null, deliveries: [], account: '' },
  'GET /api/svc-connect/slack': { usable: true, connections: [], linkTeams: [], appsUrl: 'https://api.slack.com/apps' },
  'GET /api/svc-bots/3/slack': { connections: [], app: null, channels: [] },
  ...x,
});
const mainButton = (ui) => ui.all((n) => n.tagName === 'BUTTON' && /\bprimary\b/.test(n.attrs.class || '')).at(-1); // 창의 주 단추(창은 목록 뒤에 그려져요)
const listProps = (x = {}) => ({ bot, svc: { scope: `s${Math.random()}`, triggers: { 3: [] } }, user, onTab() {}, onToast() {}, onOpenApp() {}, onMessageAdmin() {}, ...x });

test('상태 한 줄: 잘 되면 상태 글이 없고, 문제 있는 것만 색과 할 일이 있어 맨 위로 와요', () => {
  const say = (x, src) => UI.connText(k(x), { t: t0, src, name: 'GitLab' });
  assert.deepEqual([say({}).tone, say({}).act], ['', '']);
  assert.deepEqual([say({ gone: true, connection: null }).state, say({ gone: true, connection: null }).act], ['gone', 'again']);
  assert.equal(say({ status: 'relogin' }).act, 'again');
  assert.equal(say({ status: 'expiring', connection: { ...k().connection, expiresAt: '2027-01-05T00:00:00Z' } }).act, 'renew');
  assert.equal(say({ state: 'off' }).act, 'on');
  assert.deepEqual([say({}, { glBot: { data: { hooks: [{ project: 'a', state: 'manual' }] } } })].map((x) => [x.state, x.tone, x.act]), [['hook', 'warn', 'more']]);
  assert.deepEqual([say({}, { glBot: { data: { hooks: [{ project: 'a', state: 'failed' }] } } }).state, say({}, { glBot: { data: { hooks: [{ project: 'a', state: 'failed' }] } } }).act], ['deaf', 'retry']);
  const slack = (app, x = {}) => UI.connState(k({ provider: 'slack', ...x }), { slBot: { data: { app } } });
  assert.equal(slack({ installed: false }), 'unfinished');
  assert.equal(slack({ installed: false, pendingAdmin: true }), 'admin');
  assert.equal(slack({ installed: false, revoked: true }), 'removed');
  assert.equal(slack({ installed: true }), 'ok');
  assert.deepEqual(UI.sortConns([k({ provider: 'jira' }), k({ provider: 'gitlab', status: 'relogin' }), k({ provider: 'github', state: 'off' })], {}).map((x) => x.provider), ['gitlab', 'jira', 'github']);
  assert.deepEqual(UI.sortConns(['calendar', 'gitlab', 'gmail', 'jira', 'slack', 'github'].map((provider) => k({ provider })), { slBot: { data: { app: { installed: true } } } }).map((x) => x.provider), ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar'], '문제가 없으면 연결할 수 있는 것과 같은 차례');
});

test('봇 설정 › 연결: 연결한 것과 연결할 수 있는 것, 문제 있는 줄의 단추, 끊긴 연결은 처음부터 이어 가기', async (t) => {
  const ui = await screen(t, { api: apiOf(base({
    'GET /api/svc-bots/3/connectors': { connectors: [k({ status: 'relogin', gone: true, connection: null })] },
  })) });
  await ui.show(UI.SvcConnList, listProps());
  const text = ui.text();
  assert.match(text, /연결한 것GitLab/);
  assert.match(text, /연결할 수 있는 것GitHub/);
  assert.doesNotMatch(text, /연결됨|꺼짐/, '잘 되는 줄에는 상태 글을 쓰지 않아요');
  await ui.press('다시 연결');
  assert.match(ui.text(), /GitLab 다시 연결/);
  assert.match(ui.text(), /GitLab에서 토큰을 만들어 붙여 넣어 주세요/);
});

test('읽지 못하면 "연결 없음"이 아니라 실패와 다시 하기를 보여요', async (t) => {
  const ui = await screen(t, { api: async (m, p) => { if (p.endsWith('/connectors')) throw err('서버에 닿지 못했어요', 'net', 0); return base()[`${m} ${p}`] || {}; } });
  await ui.show(UI.SvcConnList, listProps());
  assert.match(ui.text(), /불러오지 못했어요/);
  assert.equal(ui.all((el) => el.tagName === 'BUTTON' && el.textContent === '다시 시도').length, 1);
  assert.doesNotMatch(ui.text(), /연결할 수 있는 것/, '이미 연결한 것인지 모를 때는 연결하라고 하지 않아요');
});

test('연결을 읽는 동안에는 연결하라고도 하지 않고, 읽은 뒤에 한 번에 보여요', async (t) => {
  let free;
  const slow = new Promise((r) => { free = r; });
  const ui = await screen(t, { api: apiOf(base({ 'GET /api/svc-bots/3/connectors': () => slow.then(() => ({ connectors: [k()] })) })) });
  await ui.show(UI.SvcConnList, listProps());
  await ui.settle();
  assert.doesNotMatch(ui.text(), /연결할 수 있는 것|연결한 것/);
  free();
  await see(ui, /연결한 것GitLab/);
  assert.match(ui.text(), /연결할 수 있는 것GitHub/);
});

test('연결 하나의 화면: 웹훅을 못 만든 저장소는 그 줄에서 다시 받고, 빼기는 달라지는 것을 먼저 물어요(MA6b-01·03)', async (t) => {
  const log = [];
  let state = 'failed';
  const ui = await screen(t, { api: apiOf(base({
    'GET /api/svc-bots/3/connectors': { connectors: [k()] },
    'GET /api/svc-connect/gitlab': { usable: true, connections: [glConn] },
    'GET /api/svc-bots/3/gitlab': () => ({ connections: [glConn], connectionId: 7, hooks: [{ project: 'group/api', state }], account: 'kim' }),
    'POST /api/svc-connect/gitlab/7/hooks': () => { state = 'ok'; return { hook: { state: 'ok' } }; },
  }), log) });
  await ui.show(UI.SvcConnList, listProps());
  assert.match(ui.text(), /GitLab에서 새 소식을 못 받아요/);
  await ui.press(/^GitLab/);
  assert.match(ui.text(), /볼 수 있는 프로젝트/);
  assert.match(ui.text(), /\/ohabout ci-guard/);
  await ui.press('다시 받기');
  assert.ok(log.some(([m, p, b]) => m === 'POST' && p.endsWith('/hooks') && b.project === 'group/api'));
  assert.doesNotMatch(ui.text(), /새 소식을 못 받아요/);
  await ui.press('GitLab 관리');
  await ui.press(/빼기/);
  assert.match(ui.text(), /이 봇에서 GitLab 연결을 뺄까요/);
  assert.ok(!log.some(([m]) => m === 'DELETE'), '묻기 전에는 빼지 않아요');
});

// 손으로 넣는 웹훅: 서버는 첫 소식이 올 때까지 manual 이라고 해요
const manualLab = (st, log = []) => ({ api: apiOf(base({
  'GET /api/svc-bots/3/connectors': () => ({ connectors: st.gone ? [] : [k({ scopes: st.projects })] }),
  'GET /api/svc-connect/gitlab': { usable: true, connections: [glConn] },
  'GET /api/svc-bots/3/gitlab': () => ({ connections: [glConn], connectionId: 7, hooks: st.projects.map((project) => ({ project, state: st.hook })), account: 'kim', ...(st.hook === 'manual' ? { manual: { url: 'https://o.example.com/hooks/gl', secret: st.secret, connectionId: 7, events: ['push'] } } : {}) }),
  'POST /api/svc-connect/gitlab/7/hooks': () => ({ hook: { state: st.hook } }),
  'POST /api/svc-connect/gitlab/7/secret': () => { st.secret = 'new-secret'; return { rotated: true, secret: st.secret, manual: st.projects }; },
  'GET /api/svc-connect/gitlab/7/projects*': { projects: [{ path: 'group/api', visibility: 'private' }, { path: 'group/web', visibility: 'private' }] },
  'PUT /api/svc-bots/3/connectors/gitlab': (b) => { st.projects = b.scopes; return { connector: k({ scopes: b.scopes }), setup: { ok: true } }; },
  'DELETE /api/svc-bots/3/connectors/gitlab': () => { st.gone = true; return {}; },
}), log) });

test('손으로 넣는 값: [다 넣었어요] 뒤에는 할 일이 남았다고 하지 않고 첫 소식을 기다린다고만 해요. 새 값을 만들면 다시 할 일', async (t) => {
  UI.clearKept();
  const st = { hook: 'manual', projects: ['group/api'], secret: 'old-secret' };
  const toasts = [];
  const ui = await screen(t, manualLab(st));
  await ui.show(UI.SvcConnList, listProps({ onToast: (...a) => toasts.push(a) }));
  assert.match(ui.text(), /GitLab에 넣을 값이 남았어요이어서 하기/);
  await ui.press('이어서 하기');
  assert.match(ui.text(), /GitLab에 이 두 가지를 붙여 넣어 주세요/);
  await ui.press('다 넣었어요');
  assert.match(ui.text(), /GitLab의 첫 소식을 기다려요/);
  assert.doesNotMatch(ui.text(), /넣을 값이 남았어요|이어서 하기/);
  await ui.press(/^GitLab/);
  await ui.press('값 보기');
  assert.match(ui.text(), /GitLab에 이 두 가지를 붙여 넣어 주세요/, '값은 다시 볼 수 있어요');
  await ui.press('다 넣었어요');
  await ui.press('자세히');
  const last = () => ui.all((n) => n.tagName === 'BUTTON' && /^바꾸기/.test(n.textContent)).at(-1);
  await ui.press(last());
  assert.match(ui.text(), /새로 만들까요|바꿀까요/, '새 값을 만들기 전에 물어요');
  await ui.press(last());
  assert.match(ui.text(), /붙여 넣어 주세요/, '새 비밀값을 넣는 창으로 이어져요');
  await ui.press('닫기');
  assert.match(ui.text(), /넣을 값이 남았어요/, '새 값은 아직 넣지 않았어요');
  await ui.hide();
  st.hook = 'ok';
  await ui.show(UI.SvcConnList, listProps());
  assert.doesNotMatch(ui.text(), /첫 소식|넣을 값/, '소식이 오면 상태를 말하지 않아요');
  assert.deepEqual(toasts, [], '화면이 바로 바뀌니 알림은 없어요');
});

test('볼 곳을 바꾸거나 이 봇에서 빼면 화면이 바로 바뀌고, 같은 말을 알림으로 또 하지 않아요', async (t) => {
  UI.clearKept();
  const st = { hook: 'ok', projects: ['group/api'] };
  const toasts = [];
  const ui = await screen(t, manualLab(st));
  await ui.show(UI.SvcConnList, listProps({ onToast: (...a) => toasts.push(a) }));
  await ui.press(/^GitLab/);
  await ui.press('수정');
  await see(ui, /group\/web/);
  await ui.press(/group\/web/);
  await ui.press(mainButton(ui));
  assert.deepEqual(st.projects, ['group/api', 'group/web']);
  assert.match(ui.text(), /group\/web/);
  await ui.press('GitLab 관리');
  await ui.press(/빼기/);
  assert.match(ui.text(), /선택한 곳도 함께 삭제돼요\./);
  await ui.press(ui.all((n) => n.tagName === 'BUTTON' && /빼기/.test(n.textContent)).at(-1));
  assert.ok(st.gone);
  assert.ok(ui.button('GitLab 연결'), '목록으로 돌아가 연결할 수 있는 것에 있어요');
  assert.deepEqual(toasts, []);
});

test('웹훅을 못 만든 곳이 여럿이면 [다시 받기] 한 번에 알림은 하나예요', async (t) => {
  UI.clearKept();
  const log = [];
  const toasts = [];
  const ui = await screen(t, manualLab({ hook: 'failed', projects: ['group/api', 'group/web'] }, log));
  await ui.show(UI.SvcConnList, listProps({ onToast: (...a) => toasts.push(a) }));
  await ui.press(/^GitLab/);
  await ui.press(ui.button('다시 받기'));
  assert.deepEqual(log.filter(([m, p]) => m === 'POST' && p.endsWith('/hooks')).map(([, , b]) => b.project), ['group/api', 'group/web']);
  assert.deepEqual(toasts, [['GitLab에서 권한을 확인해 주세요.', null, 'error']]);
});

test('Google 을 다른 Mac 의 봇에 연결할 때: 어느 Mac 인지 이름으로 알려 줘요', async (t) => {
  const ui = await screen(t);
  const src = { gh: {}, gl: {}, glBot: {}, jr: {}, jrBot: {}, sl: {}, slBot: {}, gg: { data: { device: 'mac-a' }, load() {} } };
  for (const [hostName, want] of [['회의실 Mac mini', /이 봇은 회의실 Mac mini에서 일해요/], ['', /이 봇은 다른 Mac에서 일해요/]]) {
    await ui.show(UI.SvcConnect, { provider: 'gmail', mode: 'connect', bot: { ...bot, thisMac: false, hostName }, src, server, keep: `far${hostName}`, onClose() {}, onToast() {} });
    assert.match(ui.text(), want);
    await ui.hide();
  }
});

test('연결 창: GitLab 토큰을 넣으면 볼 곳을 고르고, 끝나면 창이 닫히고 부르는 말이 있는 그 연결의 화면이 열려요', async (t) => {
  const log = [];
  const conns = [];
  let on = false;
  const ui = await screen(t, { api: apiOf(base({
    'GET /api/svc-bots/3/connectors': () => ({ connectors: on ? [k()] : [] }),
    'GET /api/svc-connect/gitlab': () => ({ usable: true, connections: [...conns] }),
    'POST /api/svc-connect/gitlab': () => { conns.push(glConn); return { connection: glConn }; },
    'GET /api/svc-connect/gitlab/7/projects*': { projects: [{ path: 'group/api', visibility: 'private' }, { path: 'group/web', visibility: 'public' }] },
    'PUT /api/svc-bots/3/connectors/gitlab': () => { on = true; return { connector: k(), setup: { ok: true } }; },
  }), log) });
  await ui.show(UI.SvcConnList, listProps());
  await ui.press('GitLab 연결');
  await ui.press('회사 GitLab');
  await ui.type((n) => n.attrs.placeholder === 'https://gitlab.example.com', 'gitlab.example.com');
  await ui.type((n) => n.type === 'password', `glpat-${'x'.repeat(20)}`);
  await ui.press('다음');
  assert.deepEqual(log.find(([m, p]) => m === 'POST' && p === '/api/svc-connect/gitlab')[2].baseUrl, 'https://gitlab.example.com', '앞의 https:// 를 빼고 적어도 돼요');
  await see(ui, /group\/api/);
  await ui.press(/group\/api/);
  assert.match(mainButton(ui).textContent, /^연결$/, '앞 걸음의 처리 중 표시가 남지 않아요');
  await ui.press(mainButton(ui));
  assert.deepEqual(log.find(([m]) => m === 'PUT')[2], { connectionId: 7, scopes: ['group/api'] });
  assert.equal(mainButton(ui), undefined, '다 됐다는 화면을 따로 두지 않아요');
  assert.match(ui.text(), /볼 수 있는 프로젝트1.*\/ohabout ci-guard.*새 이슈나 MR이 생길 때자동 실행 만들기/);
  assert.doesNotMatch(ui.text(), /1\/3|2\/3|3\/3/);
});

test('끊긴 연결을 다시 연결할 때: 쓰던 회사 주소를 다시 적지 않아요', async (t) => {
  for (const [provider, lastUrl, addr] of [['gitlab', 'https://git.acme.example', '회사 GitLab'], ['jira', 'https://jira.acme.example', '회사 서버의 Jira예요.']]) {
    const ui = await screen(t, { api: apiOf(base({
      'GET /api/svc-bots/3/connectors': { connectors: [k({ provider, gone: true, connection: null, lastUrl })] },
      'GET /api/svc-connect/gitlab': { usable: true, connections: [] }, 'GET /api/svc-connect/jira': { usable: true, connections: [] },
    })) });
    await ui.show(UI.SvcConnList, listProps());
    await ui.press('다시 연결');
    assert.ok(ui.all((n) => n.tagName === 'INPUT').some((n) => ui.props(n).value === lastUrl), `${provider}: 주소가 채워져 있음`);
    assert.match(ui.text(), new RegExp(addr.replace('.', '\\.')));
    if (provider === 'gitlab') assert.doesNotMatch(ui.text(), /Jira를 열고/, 'GitLab 창의 안내는 GitLab 것');
    await ui.hide();
  }
});

test('연결 창: 확인하는 동안 닫으면 방금 생긴 연결을 되돌리고, 적던 것이 있으면 닫을지 물어요(MA6b-16)', async (t) => {
  const log = [];
  let finish = null;
  const ui = await screen(t, { api: apiOf(base({ 'POST /api/svc-connect/gitlab': () => new Promise((r) => { finish = () => r({ connection: glConn }); }) }), log) });
  await ui.show(UI.SvcConnList, listProps());
  await ui.press('GitLab 연결');
  await ui.type((n) => n.type === 'password', `glpat-${'x'.repeat(20)}`);
  await ui.press('닫기');
  assert.match(ui.text(), /닫을까요|버릴까요|그만할까요|나갈까요/, '적던 것을 버릴지 물어요');
  await ui.press(/계속|이어서/);
  const next = mainButton(ui);
  void ui.props(next).onClick({ currentTarget: next, target: next, preventDefault() {}, stopPropagation() {}, nativeEvent: {} }); // 답을 기다리는 채로 둬요
  await ui.settle();
  await ui.hide();
  finish();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(log.some(([m, p]) => m === 'DELETE' && p === '/api/svc-connect/connections/7'), '아무도 모르는 연결이 남지 않아요');
});

const noAddress = (admin) => ({ api: apiOf(base({ 'GET /api/svc-connect': { server: { ...server, publicUrl: '', usable: false }, admin, providers: PROVIDERS, mine: [], identities: [] } })) });
test('연결 창: 서버 주소가 아직이면 직원은 관리자에게 보낼 글이 채워진 메시지로(MA6b-11)', async (t) => {
  const asked = [];
  const ui = await screen(t, noAddress(false));
  await ui.show(UI.SvcConnList, listProps({ onMessageAdmin: (text) => asked.push(text) }));
  await ui.press('Jira 연결');
  await ui.press(/^관리자/);
  assert.match(asked[0], /봇에 Jira를 연결하고 싶어요/);
});
test('연결 창: 서버 주소가 아직이면 관리자는 서버 설정으로 바로 가요(MA6b-35)', async (t) => {
  const opened = [];
  const ui = await screen(t, noAddress(true));
  await ui.show(UI.SvcConnList, listProps({ onOpenApp: (id) => opened.push(id) }));
  await ui.press('Jira 연결');
  await ui.press('서버 설정 보기');
  assert.deepEqual(opened, ['server']);
});

test('저장소 고르기: 앞이 같은 긴 이름은 끝이 보이게 나누고, 볼 수 없게 된 것도 목록에서 뺄 수 있어요', async (t) => {
  const got = [];
  const ui = await screen(t);
  await ui.show(UI.SvcPicker, { items: [{ id: 'g/a', open: false }, { id: 'g/b', open: true }], chosen: ['g/gone'], onChange: (v) => got.push(v), unit: 'repo' });
  assert.match(ui.text(), /볼 수 없어요/);
  await ui.press(/g\/a/);
  assert.deepEqual(got.at(-1), ['g/gone', 'g/a']);
});

test('설정 › 연결한 서비스: 끊기 전에 멈출 봇을 알려 주고, Slack 에 남은 앱은 주소와 함께 알려 줘요(MA6b-06·07)', async (t) => {
  const log = [];
  const toasts = [];
  const sl = { id: 9, teamId: 'T1', teamName: 'Acme', state: 'on', status: 'ok', hasToken: true, apps: 1 };
  const ui = await screen(t, { api: apiOf(base({
    'GET /api/svc-connect': { server, admin: false, providers: PROVIDERS, mine: [{ id: 9, provider: 'slack', providerLabel: 'Slack', label: 'Acme', status: 'ok', bots: 1, botNames: ['CI 지킴이'] }], identities: [{ provider: 'gitlab', extId: 'gitlab.example.com/12', how: 'token', label: '@kim' }] },
    'GET /api/svc-connect/slack': { usable: true, connections: [sl], linkTeams: [] },
    'DELETE /api/svc-connect/connections/9': { ok: true, apps: { deleted: 0, left: [{ name: 'CI 지킴이', url: 'https://api.slack.com/apps/A1' }] } },
    'POST /api/svc-connect/identities/unlink': { ok: true },
  }), log) });
  await ui.show(UI.ConnectedServices, { user, onToast: (...a) => toasts.push(a) });
  assert.match(ui.text(), /SlackAcme/);
  await ui.press('Slack Acme 관리');
  await ui.press(/연결 끊기/);
  assert.match(ui.text(), /봇 1개\(CI 지킴이\)가 Slack에서 더는 답하지 않아요/);
  assert.ok(!log.some(([m]) => m === 'DELETE'));
  await ui.press(/^연결 끊기⌘/);
  assert.match(ui.text(), /Slack에 앱이 남아 있어요CI 지킴이Slack에서 앱 삭제/);
  await ui.press(/^닫기$/);
  await ui.press('@kim 삭제');
  await ui.press(/^삭제⌘/);
  assert.deepEqual(log.find(([, p]) => p.endsWith('/unlink'))[2], { provider: 'gitlab', extId: 'gitlab.example.com/12' }, '주소에 넣지 못하는 이름도 지워져요(MA6b-02)');
  assert.deepEqual(toasts, [], '줄이 사라진 것이 결과예요');
});

const ghInstall = (x = {}) => ({ installationId: 55, account: 'kim', accountType: 'User', state: 'ok', repos: [{ name: 'kim/api' }], ...x });
for (const [who, install, url, note] of [
  ['내 계정', ghInstall({ botNames: ['릴리스 봇', '이슈 정리 봇'] }), 'https://github.com/settings/installations/55', false],
  ['조직', ghInstall({ account: 'acme', accountType: 'Organization' }), 'https://github.com/organizations/acme/settings/installations/55', true],
]) {
  test(`GitHub 연결을 끊으면 멈추는 봇을 먼저 알리고 앱을 삭제하는 GitHub 쪽을 열어 줘요: ${who}`, async (t) => {
    const opened = [];
    const toasts = [];
    const ui = await screen(t, { openExternal: (x) => opened.push(x), api: apiOf(base({ 'GET /api/svc-connect/github': { app: { id: 1, slug: 'ohabout-o', baseUrl: 'https://github.com' }, usable: true, installs: [install], pending: 0, linked: [] } })) });
    await ui.show(UI.ConnectedServices, { user, onToast: (...a) => toasts.push(a) });
    await ui.press(`GitHub ${install.account} 관리`);
    if (install.botNames) assert.match(ui.text(), /저장소 1개 · 봇 2개가 써요/);
    await ui.press('연결 끊기');
    assert.match(ui.text(), new RegExp(`GitHub ${install.account} 연결을 끊을까요`));
    assert.match(ui.text(), install.botNames ? /봇 2개\(릴리스 봇, 이슈 정리 봇\)가 GitHub에서 더는 답하지 않아요/ : /여기 저장소를 보던 내 봇은 더 답하지 않아요/, '옛 서버는 봇을 알려 주지 않아서 이름 없이 말해요');
    await ui.press(/^연결 끊기⌘/);
    assert.match(ui.text(), /GitHub에 앱이 남아 있어요/);
    assert.equal(/다른 사람의 봇도/.test(ui.text()), note);
    await ui.press('GitHub에서 앱 삭제');
    assert.deepEqual([opened, toasts], [[url], []]);
  });
}

const APP = { id: 1, slug: 'ohabout-o', baseUrl: 'https://github.com' };
test('끊은 GitHub 계정이 아직 설치돼 있으면 [연결]에서 계정을 골라 바로 연결하고, 계정 추가는 GitHub 로 가요', async (t) => {
  const log = [];
  const opened = [];
  let installs = [];
  let left = 2;
  const ui = await screen(t, { openExternal: (x) => opened.push(x), api: apiOf(base({
    'GET /api/svc-connect/github': () => ({ app: APP, usable: true, installs, left, pending: 0, linked: [] }),
    'GET /api/svc-connect/github/left': () => ({ left: [{ installationId: 55, account: 'kim' }, { installationId: 56, account: 'acme' }] }),
    'POST /api/svc-connect/github/installs/55/again': () => { installs = [ghInstall()]; left = 1; return { connected: true }; },
    'POST /api/svc-connect/github/installs/56/again': { url: 'https://o.example.com/o/github/start/s' },
    'POST /api/svc-connect/github/install': { url: 'https://o.example.com/o/github/start/i' },
  }), log) });
  await ui.show(UI.ConnectedServices, { user, onToast() {} });
  await ui.press('GitHub 연결');
  assert.ok(ui.button('kim 연결') && ui.button('acme 연결'), ui.text());
  assert.doesNotMatch(ui.text(), /Install/, '새로 설치하는 설명은 없어요');
  await ui.press('kim 연결');
  assert.deepEqual(opened, [], 'GitHub 화면을 거치지 않아요');
  assert.equal(ui.button('acme 연결'), null, '창이 닫혀요');
  assert.ok(ui.button('GitHub kim 관리'));
  // 연결된 계정이 있어도 계정 추가에서 고를 수 있어요. 서버가 확인하지 못하면 GitHub 로그인을 열어요
  await ui.press('GitHub kim 관리');
  await ui.press('계정 추가');
  await ui.press('acme 연결');
  assert.deepEqual(opened, ['https://o.example.com/o/github/start/s']);
  assert.match(ui.text(), /허락하면 저절로 넘어가요/);
  await ui.hide();
  const two = await screen(t, { openExternal: (x) => opened.push(x), api: apiOf(base({ 'GET /api/svc-connect/github': { app: APP, usable: true, installs: [], left: 1, pending: 0, linked: [] }, 'GET /api/svc-connect/github/left': { left: [{ installationId: 55, account: 'kim' }] }, 'POST /api/svc-connect/github/install': { url: 'https://o.example.com/o/github/start/i' } })) });
  await two.show(UI.ConnectedServices, { user, onToast() {} });
  await two.press('GitHub 연결');
  await two.press('계정 추가');
  assert.equal(opened.at(-1), 'https://o.example.com/o/github/start/i');
});

test('GitHub 로그인을 했는데 고른 계정이 내 것이 아니면 기다림을 멈추고, 까닭과 함께 목록으로 돌아와요', async (t) => {
  const opened = [];
  const hear = new Set();
  const url = (x) => ({ url: `https://o.example.com/o/github/start/${x}` });
  const ui = await screen(t, { openExternal: (x) => opened.push(x.at(-1)), onEvent: (fn) => { hear.add(fn); return () => hear.delete(fn); }, api: apiOf(base({
    'GET /api/svc-connect/github': { app: APP, usable: true, installs: [], left: 2, pending: 0, linked: [] },
    'GET /api/svc-connect/github/left': { left: [{ installationId: 55, account: 'kim' }, { installationId: 56, account: 'acme' }] },
    'POST /api/svc-connect/github/installs/56/again': url('s'), 'POST /api/svc-connect/github/install': url('i'),
  })) });
  const tell = async (msg) => { await ui.act(async () => { for (const fn of [...hear]) fn(msg); }); await ui.settle(); };
  await ui.show(UI.ConnectedServices, { user, onToast() {} });
  await ui.press('GitHub 연결');
  await ui.press('acme 연결');
  await ui.press('다시 열기');
  assert.deepEqual(opened, ['s', 's'], '다시 열어도 고른 계정으로');
  await tell({ type: 'svc.connections' });
  await tell({ type: 'svc.connections', denied: 55 });
  assert.match(ui.text(), /허락하면 저절로 넘어가요/, '다른 알림에는 그대로 기다려요');
  await tell({ type: 'svc.connections', denied: 56 });
  assert.match(ui.text(), /acme 계정에는 접근할 수 없어요/);
  assert.doesNotMatch(ui.text(), /허락하면 저절로 넘어가요/);
  assert.ok(ui.button('kim 연결') && ui.button('acme 연결') && ui.button('계정 추가'));
  // 그사이 내가 다른 창에서 끊은 것이면 접근할 수 없다고 하지 않아요
  await ui.press('acme 연결');
  await tell({ type: 'svc.connections', denied: 56, cut: true });
  assert.doesNotMatch(ui.text(), /접근할 수 없어요|허락하면 저절로 넘어가요/);
  assert.ok(ui.button('acme 연결'));
});

test('봇에서: 끊은 GitHub 계정을 다시 연결하면 저장소를 고르는 걸음으로 가요. 저장소를 고르다가도 고를 수 있어요', async (t) => {
  let repos = [];
  let left = 2;
  const open = [];
  const ui = await screen(t, { openExternal: (x) => open.push(x), api: apiOf(base({
    'GET /api/svc-bots/3/github': () => ({ app: { id: 1, slug: 'ohabout-o' }, repos, left, pending: 0, linked: true, account: '@kim' }),
    'GET /api/svc-connect/github/left': () => ({ left: [{ installationId: 55, account: 'kim' }, { installationId: 56, account: 'acme' }].slice(2 - left) }),
    'POST /api/svc-connect/github/installs/55/again': () => { repos = [...repos, { name: 'kim/api', private: true }]; left -= 1; return { connected: true }; },
    'POST /api/svc-connect/github/installs/56/again': () => { repos = [...repos, { name: 'acme/web', private: true }]; left -= 1; return { connected: true }; },
  })) });
  await ui.show(UI.SvcConnList, listProps());
  await see(ui, /GitHub/);
  await ui.press('GitHub 연결');
  await ui.press('kim 연결');
  assert.match(ui.text(), /kim\/api/);
  await ui.press('찾는 저장소가 없나요?');
  await ui.press('acme 연결');
  assert.match(ui.text(), /acme\/web/);
  assert.deepEqual(open, []);
});

test('끊은 계정이 GitHub 에도 남아 있지 않거나 옛 서버면 전처럼 바로 GitHub 로 가요', async (t) => {
  for (const x of [{ left: 1 }, {}]) {
    const ui = await screen(t, { openExternal() {}, api: apiOf(base({ 'GET /api/svc-connect/github': { app: APP, usable: true, installs: [], pending: 0, linked: [], ...x }, 'GET /api/svc-connect/github/left': () => { if (!('left' in x)) throw new Error('부르지 않아요'); return { left: [] }; } })) });
    await ui.show(UI.ConnectedServices, { user, onToast() {} });
    await ui.press('GitHub 연결');
    assert.match(ui.text(), /GitHub에서 저장소를 허락해 주세요/);
    await ui.hide();
  }
});

test('Google 이 접근을 거두지 못했을 때만 계정 설정을 열어 줘요', async (t) => {
  for (const revoked of [true, false]) {
    const toasts = [];
    const opened = [];
    const st = { connected: true, email: 'kim@example.com', hasClient: true, keychain: true, connId: 4, device: 'd1', scopes: [] };
    const ui = await screen(t, { openExternal: (x) => opened.push(x), svcGoogleStatus: async () => st, svcGoogleDisconnect: async () => ({ revoked }), api: apiOf(base({ 'GET /api/svc-connect': { server, admin: false, providers: [{ id: 'google', label: 'Google', scope: 'user' }], mine: [{ id: 4, provider: 'google', extAccount: 'kim@example.com', status: 'ok', bots: 0, botNames: [], google: { device: 'd1' } }], identities: [] } })) });
    await ui.show(UI.ConnectedServices, { user, onToast: (...a) => toasts.push(a) });
    await ui.press('Google kim@example.com 관리');
    await ui.press('연결 끊기');
    await ui.press(/^연결 끊기⌘/);
    if (revoked) assert.deepEqual(toasts, []);
    else {
      assert.equal(toasts.length, 1);
      assert.equal(toasts[0][3].label, '열기');
      toasts[0][3].run();
      assert.deepEqual(opened, ['https://myaccount.google.com/connections']);
    }
    await ui.hide();
  }
});

test('이 서버에서 GitHub 를 끄면 앱을 삭제하는 GitHub 쪽을 열어 줘요. 끄지 못하면 열지 않아요', async (t) => {
  for (const [settingsUrl, want] of [['https://github.com/organizations/acme/settings/apps/ohabout-o', 'https://github.com/organizations/acme/settings/apps/ohabout-o/advanced'], [undefined, 'https://github.com/settings/apps/ohabout-o/advanced']]) {
    const opened = [];
    const toasts = [];
    let fail = true;
    const app = { id: 1, slug: 'ohabout-o', name: 'OhAbout O', baseUrl: 'https://github.com', installs: 1, hasOauth: true, settingsUrl };
    const ui = await screen(t, { openExternal: (x) => opened.push(x), api: apiOf(base({
      'GET /api/svc-connect/github': { app, usable: true, admin: true, installs: [], pending: 0, linked: [] },
      'DELETE /api/svc-connect/connections/1': () => { if (fail) throw err('끊지 못했어요'); return { deleted: true }; },
    })) });
    const conn = { data: { server, admin: true, providers: PROVIDERS, serverConnections: [{ id: 1, provider: 'github', providerLabel: 'GitHub', status: 'ok', baseUrl: 'https://github.com' }] }, error: '', load: async () => {}, fetchData: async () => {} };
    await ui.show(UI.ServerConnSection, { conn, onToast: (...a) => toasts.push(a) });
    for (const _ of [1, 2]) {
      await ui.press('GitHub 앱 관리');
      await ui.press('이 서버에서 GitHub 끄기');
      await ui.press(/^끄기⌘/);
      assert.equal(/GitHub에 앱이 남아 있어요OhAbout O/.test(ui.text()), !fail);
      fail = false;
    }
    await ui.press('GitHub에서 앱 삭제');
    assert.deepEqual([opened, toasts.length], [[want], 1]);
    await ui.hide();
  }
});

test('내 이름 지우기: 옛 서버면 주소에 넣어도 되는 이름만 옛 길로 지워요', async () => {
  const calls = [];
  const old = async (m, p) => { calls.push([m, p]); if (m === 'POST') throw err('없는 길', 'not_found', 404); return {}; };
  await UI.unlinkName(old, { provider: 'github', extId: '12345' });
  assert.deepEqual(calls.at(-1), ['DELETE', '/api/svc-connect/identities/github/12345']);
  await assert.rejects(UI.unlinkName(old, { provider: 'gitlab', extId: 'host/12' }));
  await assert.rejects(UI.unlinkName(async () => { throw err('이미 없음', 'no_identity', 404); }, { provider: 'github', extId: '1' }), /이미 없음/);
});

test('받은 소식의 이름: 코드 대신 쉬운 말로, 뒤의 번호는 떼요(MA6b-25)', () => {
  assert.doesNotMatch(UI.eventText('issues.opened:179'), /issues|179/);
  assert.doesNotMatch(UI.eventText('ping:11'), /ping|11/);
});

test('GitHub 앱을 끊는 물음: 앱이 바뀌면 물음을 거둬 다른 앱을 끊지 않아요', async (t) => {
  const ui = await screen(t);
  const gh = (id) => ({ data: { app: { id, slug: `app-${id}`, baseUrl: 'https://github.com', installs: 1, hasOauth: true }, usable: true, admin: true }, error: '', load: async () => {} });
  const dropped = [];
  const props = (id) => ({ gh: gh(id), serverName: 'o', publicUrl: 'https://o.example.com', usable: true, onToast() {}, onDrop: () => dropped.push(id), onAddress() {} });
  await ui.show(UI.GithubServerRow, props(1));
  await ui.press(ui.all((n) => n.tagName === 'BUTTON' && n.attrs['aria-haspopup'] || (n.tagName === 'BUTTON' && /관리/.test(n.attrs['aria-label'] || '')))[0]);
  await ui.press('이 서버에서 GitHub 끄기');
  assert.match(ui.text(), /이 서버에서 GitHub를 끌까요/);
  await ui.show(UI.GithubServerRow, props(2));
  assert.doesNotMatch(ui.text(), /이 서버에서 GitHub를 끌까요/);
  assert.deepEqual(dropped, []);
});

test('자동 실행의 글 칸: 이름 속 빈칸은 지키고, 메일 규칙은 두 칸과 Gmail 검색식을 오가도 같아요. 못 옮기는 식은 그대로 둬요', () => {
  assert.deepEqual(UI.splitList(' good first issue ,bug,, bug , In  Progress '), ['good first issue', 'bug', 'In Progress']);
  for (const f of [{ from: ['a@b.com'], subject: [] }, { from: ['a@b.com', 'c@d.com'], subject: ['배포 실패'] }, { from: [], subject: ['긴급', '장애 알림'] }, { from: [], subject: [] }]) assert.deepEqual(UI.mailFields(UI.mailQuery(f)), f);
  assert.equal(UI.mailQuery({ from: ['a@b.com', 'c@d.com'], subject: ['배포 실패'] }), 'from:(a@b.com OR c@d.com) subject:"배포 실패"');
  for (const q of ['from:a@b.com has:attachment', '-from:a@b.com', 'label:inbox', 'subject:(a b)']) assert.equal(UI.mailFields(q), null, q);
});

test('고르는 목록: 열 때 고른 것이 먼저, 볼 수 없게 된 것도 뺄 수 있게 남고, 찾는 동안에는 맞는 것만', () => {
  const items = ['o/web', 'o/api', 'o/docs'].map((id) => ({ id }));
  assert.deepEqual(UI.pickRows(items, new Set(['o/docs', 'o/gone']), { full: true }), [{ id: 'o/gone', lost: true }, { id: 'o/docs' }, { id: 'o/web' }, { id: 'o/api' }]);
  assert.deepEqual(UI.pickRows(items, new Set(['o/docs', 'o/gone']), { full: true, word: 'o/a' }).map((x) => x.id), ['o/api']);
  // 서버에서 찾는 목록은 일부만 와요: 목록에 없다고 볼 수 없는 것이라고 하지 않아요
  assert.deepEqual(UI.pickRows([{ id: 'o/web' }], new Set(['o/docs']), { remote: true }), [{ id: 'o/docs' }, { id: 'o/web' }]);
  assert.deepEqual(UI.pickRows(null, new Set(['o/docs'])), [{ id: 'o/docs' }]);
});

test('연결 자료를 다시 읽지 못하면 앞에 읽은 것을 그대로 두고 실패를 알려요. 다른 봇의 것은 섞지 않아요(MA6b-04)', async (t) => {
  let answer = async () => ['o/web'];
  let hear = null;
  const ui = await screen(t, { onEvent: (fn) => { hear = fn; return () => {}; } });
  let got;
  const View = ({ id }) => { got = UI.useSvcRead(id, () => answer()); return ui.React.createElement('p', null, got.error || JSON.stringify(got.data)); };
  await ui.show(View, { id: 'bot:1' });
  assert.deepEqual([got.data, got.error], [['o/web'], '']);
  answer = async () => { throw new Error('인터넷 연결을 확인해 주세요.'); };
  await ui.act(async () => { hear({ type: 'svc.connections' }); });
  await ui.settle();
  assert.deepEqual([got.data, got.error], [['o/web'], '인터넷 연결을 확인해 주세요.']);
  await ui.show(View, { id: 'bot:2' });
  assert.deepEqual([got.data, got.error], [null, '인터넷 연결을 확인해 주세요.'], '앞 봇의 목록을 보여 주지 않음');
  answer = async () => [];
  await ui.act(async () => { await got.load(); });
  assert.deepEqual([got.data, got.error], [[], '']);
});

test('저장하기 전에: 한 번도 시작하지 않을 규칙이면 무엇을 골라야 하는지 알려요(MA6b-24)', () => {
  const gh = (groups) => ({ kind: 'github', gh: { groups } });
  assert.deepEqual([UI.rulePick(gh([])), UI.rulePick(gh(['issues.opened']))], ['event', '']);
  assert.equal(UI.rulePick({ kind: 'jira', jira: { groups: [] } }), 'event');
  assert.deepEqual([[], ['C1']].map((channels) => UI.rulePick({ kind: 'slack', slack: { channels } })), ['channel', '']);
  assert.deepEqual([[], ['INBOX']].map((labels) => UI.rulePick({ kind: 'gmail', gmail: { labels } })), ['mailbox', '']);
  assert.deepEqual([{ calendars: [], soon: true }, { calendars: ['a'] }, { calendars: ['a'], invites: true }].map((calendar) => UI.rulePick({ kind: 'calendar', calendar })), ['calendar', 'when', '']);
  assert.equal(UI.rulePick({ kind: 'schedule' }), '');
});

test('연결 제안: 고를 것이 없을 때만 창 없이 바로 켜고, 이미 보던 저장소는 빼지 않아요', () => {
  const src = { gh: { data: { app: { id: 1 }, repos: [{ name: 'o/web' }, { name: 'o/api' }] } } };
  const s = (provider, repos = []) => ({ type: 'connect', provider, repos });
  assert.deepEqual(UI.quickConnect(s('github', ['o/web']), { cur: k({ provider: 'github', scopes: ['o/api'] }), src }), { connectionId: 1, scopes: ['o/api', 'o/web'] });
  assert.equal(UI.quickConnect(s('github', ['o/none']), { cur: null, src }), null, '볼 수 없는 저장소면 창에서 골라요');
  assert.equal(UI.quickConnect(s('github'), { cur: null, src }), null, '저장소를 말하지 않았으면 창에서 골라요');
  assert.equal(UI.quickConnect(s('slack', ['x']), { cur: null, src }), null);
  assert.deepEqual(UI.quickConnect(s('gmail'), { cur: null, src: { gg: { st: { connected: true, connId: 9, scopes: ['https://www.googleapis.com/auth/gmail.readonly'] } } } }), { connectionId: 9, scopes: [] });
  assert.equal(UI.quickConnect(s('gmail'), { cur: null, src: { gg: { st: { connected: true, relogin: true, connId: 9 } } } }), null, '로그인이 끝났으면 창에서 다시 로그인');
});

test('쉼표로 여럿 적는 칸: 한 글자씩 쳐도 쉼표와 빈칸이 사라지지 않고, 떠날 때 가지런해져요(MA6b-01)', async (t) => {
  const ui = await screen(t);
  let value = ['bug'];
  const props = () => ({ label: '라벨', value, onChange: (v) => { value = v; } });
  const typed = async (text) => { await ui.type('라벨', text); await ui.show(UI.ListInput, props()); return ui.props(ui.field('라벨')).value; };
  await ui.show(UI.ListInput, props());
  for (const text of ['bug,', 'bug, ', 'bug, good', 'bug, good ', 'bug, good f', 'bug, good first issue,,']) assert.equal(await typed(text), text);
  assert.deepEqual(value, ['bug', 'good first issue']);
  await ui.blur('라벨');
  assert.equal(ui.props(ui.field('라벨')).value, 'bug, good first issue');
  value = ['urgent'];
  await ui.show(UI.ListInput, props());
  assert.equal(ui.props(ui.field('라벨')).value, 'urgent', '밖에서 바뀐 값은 따라가요');
});

test('처음 연결하는 관리자: 설정 › 서버로 보내지 않고 그 창에서 GitHub 앱을 만들고 이어서 기다려요. 앱이 생기면 다음 걸음으로', async (t) => {
  const log = [];
  const opened = [];
  const ui = await screen(t, { api: apiOf(base({ 'POST /api/svc-connect/github/manifest': { url: 'https://github.example.com/settings/apps/new?state=s' } }), log), openExternal: (u) => { opened.push(u); } });
  const src = (app) => ({ gh: { data: { app, repos: [], pending: 0, linked: false }, load() {} }, gl: {}, glBot: {}, jr: {}, jrBot: {}, sl: {}, slBot: {}, gg: {} });
  let server0 = 0;
  const p = (app) => ({ provider: 'github', mode: 'connect', bot, src: src(app), server, admin: true, keep: 'first', onClose() {}, onToast() {}, onServer: () => { server0 += 1; } });
  await ui.show(UI.SvcConnect, p(null));
  assert.match(ui.text(), /우리 회사에서 GitHub를 처음 연결해요/);
  await ui.press('시작하기');
  assert.equal(server0, 0);
  assert.match(ui.text(), /이슈와 PR을 읽고 답해요/, '권한 줄이 비어 있지 않아요');
  await ui.press(/^취소/);
  assert.ok(ui.button('시작하기'), '취소하면 앞 화면으로');
  await ui.press('시작하기');
  await ui.press(mainButton(ui));
  assert.deepEqual(log.filter((x) => x[0] === 'POST').map((x) => x[2].name), ['Oh! About · o']);
  assert.match(ui.text(), /\[Create GitHub App\]을 눌러 주세요/);
  assert.equal(!!ui.button('시작하기'), false, '기다리는 동안에는 [다시 열기]만');
  assert.ok(ui.button('다시 열기'));
  await ui.show(UI.SvcConnect, p({ id: 1, slug: 'ohabout-o' }));
  assert.doesNotMatch(ui.text(), /처음 연결해요|Create GitHub App/);
  assert.equal(!!ui.button('다시 열기'), false, '앱을 만든 뒤에는 기다리는 줄이 아니라 저장소를 허락하는 단추');
  assert.ok(ui.button(/GitHub 열기/));
  // 공개 주소가 아직이면 그대로 설정 › 서버로
  await ui.hide();
  await ui.show(UI.SvcConnect, { ...p(null), keep: 'second', server: { ...server, usable: false } });
  await ui.press('서버 설정 보기');
  assert.equal(server0, 1);
});

// ---------- 맡긴 일 고치기: 연결 상세의 [수정]에서 한 화면으로. Google 화면을 기다리는 동안 다시 열거나 그만둘 수 있어요(다른 로그인 자리와 같게)
const radio = (ui, i) => ui.all((n) => n.tagName === 'INPUT' && ui.props(n).type === 'radio')[i];
const pickLevel = async (ui, i) => { await ui.act(async () => { ui.props(radio(ui, i)).onChange(); }); await ui.settle(); };
const tap = async (ui, label) => { const b = ui.button(label); await ui.act(async () => { void ui.props(b).onClick(); }); await ui.settle(); };
const COMPANY = { org: 'example.com', set: true, testing: false, clientHint: '1…apps.googleusercontent.com', canSet: false };
const gmailDetail = async (t, login, { triggers = [], google = COMPANY, saved = [] } = {}) => {
  const log = [];
  const calls = [];
  const said = [];
  let scopes = ['openid', 'https://www.googleapis.com/auth/gmail.readonly'];
  const ui = await screen(t, {
    svcGoogleStatus: async () => ({ keychain: true, hasClient: true, connected: true, relogin: false, scopes, email: 'kim@example.com', connId: 41, device: 'mac-a' }),
    svcGoogleLogin: (want) => { calls.push(want); return login(() => { scopes = [...scopes, 'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.send']; }); },
    svcGoogleCancelLogin: async () => { calls.push('cancel'); },
    svcBotSaveTrigger: async (...a) => { saved.push(a); return {}; },
    api: apiOf(base({
      'GET /api/svc-connect': { server, admin: false, providers: [{ id: 'gmail', label: 'Gmail', scope: 'user' }], mine: [{ id: 41, provider: 'google', google: { device: 'mac-a' } }], identities: [], serverConnections: [], ...(google ? { google } : {}) },
      'GET /api/svc-bots/3/connectors': { connectors: [k({ provider: 'gmail', providerLabel: 'Gmail', connectionId: 41, scopes: [], connection: { id: 41, extAccount: 'kim@example.com', label: 'Google', status: 'ok', google: { device: 'mac-a' } } })] },
    }), log),
  });
  await ui.show(UI.SvcConnList, listProps({ onToast: (...a) => said.push(a), svc: { scope: `s${Math.random()}`, triggers: { 3: triggers }, loadBot: async () => {} } }));
  await see(ui, /Gmail/);
  await ui.press(/^Gmail/);
  await ui.press('수정');
  return { ui, log, calls, said, puts: () => log.filter(([m]) => m === 'PUT') };
};
test('연결 상세의 맡긴 일: 이메일 보내기를 고르면 Google 로그인으로 바뀌고 기다리는 줄이 보여요. 그만두면 바뀌지 않아요', async (t) => {
  const { ui, calls, said, puts } = await gmailDetail(t, () => new Promise(() => {}));
  assert.ok(ui.button('저장'), '이미 허락받은 일이면 로그인하지 않고 저장해요');
  await pickLevel(ui, 2);
  assert.equal(ui.button('저장'), null);
  await tap(ui, 'Google로 로그인');
  assert.ok(ui.props(radio(ui, 0)).disabled, '로그인하는 동안 고른 것이 바뀌지 않아요');
  assert.deepEqual(calls, [{ send: true }]);
  assert.ok(ui.button('다시 열기') && ui.button('그만두기'), ui.text());
  await tap(ui, '다시 열기');
  assert.deepEqual(calls, [{ send: true }, { send: true }]);
  await ui.press('그만두기');
  assert.equal(calls.at(-1), 'cancel');
  assert.deepEqual([puts(), said], [[], []], '켜지도 않고 실패라고 하지도 않아요');
  assert.equal(ui.button('그만두기'), null);
  assert.ok(ui.button('Google로 로그인') && !ui.props(radio(ui, 0)).disabled, '다시 고를 수 있어요');
});
test('연결 상세의 맡긴 일: 기다리다 화면을 떠나면 로그인도 그만두고, 허락받으면 바로 저장돼요', async (t) => {
  const one = await gmailDetail(t, () => new Promise(() => {}));
  await pickLevel(one.ui, 2);
  await tap(one.ui, 'Google로 로그인');
  await one.ui.hide();
  assert.equal(one.calls.at(-1), 'cancel');
  assert.deepEqual(one.puts(), []);
  const two = await gmailDetail(t, async (grant) => { grant(); return {}; });
  await pickLevel(two.ui, 2);
  await two.ui.press('Google로 로그인');
  assert.deepEqual(two.puts().map(([, p, b]) => [p, b]), [['/api/svc-bots/3/connectors/gmail', { connectionId: 41, scopes: ['send'] }]]);
  assert.equal(two.ui.button('Google로 로그인'), null, '창이 닫혀요');
  await two.ui.hide();
});
test('연결 상세의 맡긴 일: 답장 초안을 쓰는 자동 실행이 있으면 초안까지 맡긴 것이고, 보기만으로 줄이면 그 자동 실행도 초안을 그만 써요', async (t) => {
  const saved = [];
  const { ui, puts } = await gmailDetail(t, async () => ({}), { saved, triggers: [{ id: 5, kind: 'gmail', replySource: true, configVersion: 'c1' }, { id: 6, kind: 'gmail', replySource: false }] });
  assert.match(ui.text(), /맡긴 일읽고 답장 초안까지/);
  assert.deepEqual([0, 1, 2].map((i) => ui.props(radio(ui, i)).checked), [false, true, false]);
  assert.doesNotMatch(ui.text(), /초안을 그만 써요/);
  await pickLevel(ui, 0);
  assert.match(ui.text(), /답장 초안을 쓰던 자동 실행 1개도 초안을 그만 써요/);
  await ui.press('저장');
  assert.deepEqual(puts().map(([, , b]) => b.scopes), [[]]);
  assert.deepEqual(saved, [[3, 5, { replySource: false, configVersion: 'c1' }, null]]);
});
test('연결 상세의 맡긴 일: 초안을 따로 저장하지 못하는 옛 서버에서는 두 가지만 고르고, 표시 없는 연결은 초안까지예요', async (t) => {
  const { ui } = await gmailDetail(t, async () => ({}), { google: null });
  assert.match(ui.text(), /맡긴 일읽고 답장 초안까지/);
  assert.equal(ui.all((n) => n.tagName === 'INPUT' && ui.props(n).type === 'radio').length, 2);
  assert.doesNotMatch(ui.text(), /이메일 보기만/);
});

// ---------- 회사가 함께 쓰는 Google
const BOSS = { admins: [{ id: 9, name: '박대표', email: 'boss@example.com', role: 'main' }] };
const needGoogle = async (t, google, { org = BOSS, ...x } = {}) => {
  const asked = [];
  const ui = await screen(t, {
    svcGoogleStatus: async () => ({ keychain: true, hasClient: false, company: false, connected: false, relogin: false, scopes: [], email: '', connId: null, device: 'mac-a' }),
    svcGoogleGcloud: async () => ({ installed: false }), ...x,
    api: apiOf(base({ 'GET /api/svc-connect': { server, admin: false, providers: [{ id: 'gmail', label: 'Gmail', scope: 'user' }], mine: [], identities: [], serverConnections: [], google }, 'GET /api/org': org })),
  });
  await ui.show(UI.SvcConnList, listProps({ onMessageAdmin: (...a) => asked.push(a) }));
  await see(ui, /Gmail/);
  await ui.press('Gmail 연결');
  return { ui, asked };
};
test('회사가 Google 을 만들어 두었으면 직원은 어디까지 맡길지 고르고 로그인만 해요', async (t) => {
  const { ui } = await needGoogle(t, COMPANY);
  assert.match(ui.text(), /어디까지 맡길까요\?이메일 보기만.*읽고 답장 초안까지.*이메일 보내기도.*Google로 로그인/);
});
test('회사가 아직이면 관리자는 한 번 만들고, 직원은 관리자에게 부탁하거나 직접 만들어요', async (t) => {
  const boss = await needGoogle(t, { ...COMPANY, set: false, canSet: true });
  assert.match(boss.ui.text(), /우리 회사에서 Google을 처음 연결해요한 번만 하면 모두가 써요\./);
  await boss.ui.press('시작하기');
  assert.match(boss.ui.text(), /1\/4/);
  await boss.ui.hide();
  const { ui, asked } = await needGoogle(t, { ...COMPANY, set: false });
  assert.match(ui.text(), /회사 관리자가 Google을 먼저 연결해야 해요/);
  await ui.press('직접 만들기');
  assert.match(ui.text(), /1\/4/);
  await ui.press('닫기');
  await ui.press('관리자에게 메시지 보내기');
  assert.match(asked[0][0], /봇에 Google을 연결하고 싶어요/);
  assert.deepEqual(asked[0][1], [9], '받을 사람은 회사 관리자예요(앱 관리자가 아니라)');
});
test('앱에 회사 관리자가 없으면 글을 보여 주고 복사해요', async (t) => {
  const { ui } = await needGoogle(t, { ...COMPANY, set: false }, { org: { admins: [] } });
  assert.match(ui.text(), /봇에 Google을 연결하고 싶어요/);
  assert.equal(ui.button('관리자에게 메시지 보내기'), null);
  assert.ok(ui.button('글 복사') && ui.button('직접 만들기'));
});
test('회사가 Google 을 막아 두었으면 관리자에게 보낼 글을 채워 주고, 저절로 보내지 않아요', async (t) => {
  const login = () => new Promise(() => {});
  const ID = '1234567890-abcdefgh.apps.googleusercontent.com';
  const svcGoogleStatus = async () => ({ keychain: true, hasClient: false, company: false, clientId: ID, connected: false, relogin: false, scopes: [], email: '', connId: null, device: 'mac-a' });
  const { ui, asked } = await needGoogle(t, COMPANY, { svcGoogleStatus, svcGoogleLogin: login, svcGoogleCancelLogin: async () => {} });
  assert.equal(ui.button('Google에서 막혔나요?'), null, '로그인하기 전에는 보이지 않아요');
  await tap(ui, 'Google로 로그인');
  await tap(ui, 'Google에서 막혔나요?');
  assert.match(ui.text(), /회사에서 Google 연결을 막아 두었어요/);
  await tap(ui, '이전');
  assert.match(ui.text(), /어디까지 맡길까요/);
  await tap(ui, 'Google에서 막혔나요?');
  assert.deepEqual(asked, []);
  await ui.press('관리자에게 메시지 보내기');
  assert.ok(asked[0][0].endsWith(`API 제어에서 이 앱을 허용해 주실 수 있나요?\nClient ID: ${ID}`), asked[0][0]);
  assert.deepEqual(asked[0][1], [9]);
  await ui.hide();
  // Google 이 막았다고 알려 준 때는 바로 이 화면이에요
  const two = await needGoogle(t, COMPANY, { svcGoogleLogin: async () => { throw Object.assign(new Error('막힘'), { code: 'company_blocked' }); } });
  await tap(two.ui, 'Google로 로그인');
  assert.match(two.ui.text(), /회사에서 Google 연결을 막아 두었어요/);
  assert.doesNotMatch(two.ui.text(), /막힘/);
});

test('회사 앱이 없어졌으면 직원은 관리자에게 부탁하기로, 관리자는 만들기로 이어져요', async (t) => {
  const svcGoogleLogin = async () => { throw Object.assign(new Error('OAuth 클라이언트'), { code: 'no_client' }); };
  const { ui, asked } = await needGoogle(t, COMPANY, { svcGoogleLogin });
  await tap(ui, 'Google로 로그인');
  assert.match(ui.text(), /회사 관리자가 Google을 먼저 연결해야 해요/);
  assert.doesNotMatch(ui.text(), /OAuth/);
  await ui.press('관리자에게 메시지 보내기');
  assert.match(asked[0][0], /봇에 Google을 연결하고 싶어요/);
  await ui.hide();
  const boss = await needGoogle(t, { ...COMPANY, canSet: true }, { svcGoogleLogin });
  await tap(boss.ui, 'Google로 로그인');
  assert.match(boss.ui.text(), /우리 회사에서 Google을 처음 연결해요/);
  await boss.ui.hide();
});

// ---------- 다시 연결: 새 토큰을 확인하는 동안 닫으면 쓰던 토큰이 그대로예요
const againProps = (x = {}) => ({ provider: 'gitlab', mode: 'again', bot, k: k(), src: { gl: { data: { usable: true, connections: [glConn] }, load: async () => {} }, glBot: { data: null, load: async () => {} } }, server, onClose() {}, onToast() {}, ...x });
const pressLater = async (ui) => { const b = mainButton(ui); await ui.act(async () => { void ui.props(b).onClick({ currentTarget: b, target: b, preventDefault() {}, stopPropagation() {}, nativeEvent: {} }); }); await ui.settle(); };
test('연결 창: 다시 연결하는 토큰은 확인만 먼저 하고, 확인하는 동안 닫으면 저장하지 않아요', async (t) => {
  const posts = [];
  let finish = null;
  const ui = await screen(t, { api: async (m, p, b) => { if (m !== 'POST') return {}; posts.push(b); return new Promise((r) => { finish = () => r({ checked: true }); }); } });
  await ui.show(UI.SvcConnect, againProps());
  await ui.type((n) => n.type === 'password', `glpat-${'n'.repeat(20)}`);
  await pressLater(ui);
  assert.deepEqual(posts.map((b) => [b.id, b.check]), [[7, true]]);
  await ui.hide();
  finish();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(posts.length, 1, '닫은 뒤에는 저장을 부르지 않아요');
});
test('연결 창: 확인되면 이어서 저장하고 닫아요. 확인만 하는 것을 모르는 옛 서버의 답이면 다시 부르지 않아요', async (t) => {
  for (const old of [false, true]) {
    const posts = [];
    let closed = 0;
    const ui = await screen(t, { api: async (m, p, b) => { if (m !== 'POST') return {}; posts.push(b); return b.check && !old ? { checked: true } : { connection: glConn }; } });
    await ui.show(UI.SvcConnect, againProps({ onClose: () => { closed += 1; } }));
    await ui.type((n) => n.type === 'password', `glpat-${'n'.repeat(20)}`);
    await ui.press(mainButton(ui));
    assert.deepEqual(posts.map((b) => b.check), old ? [true] : [true, undefined]);
    assert.equal(closed, 1);
    await ui.hide();
  }
});

test('연결 화면: 새로 읽지 못한 줄(FailRow later)은 목록 아래(D-23, retryIcons.test.mjs 와 같은 규칙)', () => {
  for (const [file, end] of [['ConnectedServices.jsx', 'onClick={u.go}'], ['SvcConnList.jsx', "setWiz({ id: p.id, mode: 'connect' })"]]) {
    const src = fs.readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
    const row = src.search(/<FailRow[^>]* later/);
    assert.ok(row > 0 && src.lastIndexOf(end, row) > 0, `${file}: 마지막 목록 뒤에 실패 줄`);
  }
});
