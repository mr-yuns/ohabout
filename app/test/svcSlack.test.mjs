// 서비스 봇 v2 PR 11(Slack 연결)의 Mac 쪽:
//   · 강제 승인: 원본 답 밖의 Slack 쓰기·지우기(curl 로 chat.postMessage·chat.delete 등, slack CLI, Slack MCP 도구)는 권한 방식과 상관없이 주인에게. 읽기는 그대로
//   · Codex 강제 승인 규칙에 slack chat send·delete
//   · 대화 설정 카드: [연결](Slack 앱 만들기·설치)·[규칙 켜기](채널 새 글), 지침에 봇이 들어간 채널 번호
//   · 트리거 이름·카드 글·PC 작업 확인 앞말(Slack 이벤트(채널 새 글))
//   · 화면: 설정 › 연결한 서비스의 Slack 줄, 연결 창, 연결 하나의 화면(넣기 전·승인 대기·빠짐·넣은 뒤), 규칙 칸
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forcedApproval } from '../electron/serviceBots/extGuard.mjs';
import { guardRules } from '../electron/serviceBots/codexGuard.mjs';
import { cleanSetup, ruleEvents, setupDone, setupRules } from '../core/serviceBotSetup.mjs';
import { sourceWhere } from '../electron/serviceBots/policy.mjs';
import { setupCard, triggerTitle } from '../src/lib/serviceBots.js';
import { bundle, screen } from './botScreen.mjs';

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const UI = await bundle({
  SvcConnList: ['components/SvcConnList.jsx', 'default'], ConnectedServices: ['components/ConnectedServices.jsx', 'default'],
  SlackRuleFields: 'components/ServiceBotSlack.jsx', slackRuleOf: 'components/ServiceBotSlack.jsx', slackRuleOut: 'components/ServiceBotSlack.jsx',
});

test('강제 승인: 원본 답 밖의 Slack 글 쓰기·지우기는 주인에게, 읽기는 그대로', () => {
  const bash = (command) => forcedApproval('Bash', { command })?.what || '';
  assert.equal(bash('curl -X POST https://slack.com/api/chat.postMessage -d channel=C1 -d text=hi'), 'Slack API 글 쓰기');
  assert.equal(bash('curl -s "https://slack.com/api/chat.delete?channel=C1&ts=1.2" -H "Authorization: Bearer $T"'), 'Slack API 메시지 삭제');
  assert.equal(bash('curl https://slack.com/api/chat.scheduleMessage -d x=1'), 'Slack API 글 쓰기');
  assert.equal(bash('curl https://slack.com/api/files.upload -F file=@a.txt'), 'Slack API 글 쓰기');
  assert.equal(bash('curl -s https://slack.com/api/conversations.history?channel=C1'), '', '읽기는 그대로');
  assert.equal(bash('slack chat send --channel C1 hi'), 'slack chat send(Slack 글 쓰기)');
  assert.equal(forcedApproval('mcp__claude_ai_Slack__slack_send_message', {})?.what, 'Slack 메시지 보내기·삭제');
  assert.equal(forcedApproval('mcp__slack__slack_delete_message', {})?.what, 'Slack 메시지 보내기·삭제');
  assert.equal(forcedApproval('mcp__ohabout__slack_post', {})?.what, '다른 Slack 채널·다이렉트 메시지에 글 쓰기');
  assert.equal(forcedApproval('mcp__claude_ai_Slack__slack_read_channel', {}), null);
  assert.match(guardRules(), /prefix_rule\(pattern=\["slack", "chat", "send"\], decision="prompt"/);
  assert.match(guardRules(), /prefix_rule\(pattern=\["slack", "chat", "delete"\], decision="prompt"/);
});

test('대화 설정 카드: Slack [연결]·[규칙 켜기], 채널 번호만 받고, 이벤트 모양·이미 바뀌었는지', () => {
  const known = { rooms: [3] };
  assert.deepEqual(cleanSetup({ type: 'connect', provider: 'slack', repos: ['x'] }, known), { type: 'connect', provider: 'slack', repos: [] });
  const rule = cleanSetup({ type: 'rule', provider: 'slack', channels: ['C0ENG', 'D0DM', 'bad'], words: ['배포'], room: 3, instructions: '원인 살펴 줘' }, known);
  assert.deepEqual([rule.repos, rule.words, rule.room], [['C0ENG'], ['배포'], 3], 'DM·모양이 틀린 번호는 버림');
  assert.equal(cleanSetup({ type: 'rule', provider: 'slack', channels: [] }, known), null);
  assert.deepEqual(ruleEvents(rule), { channels: ['C0ENG'], words: ['배포'] });
  assert.equal(setupDone({ type: 'connect', provider: 'slack', repos: [] }, { connectors: [{ provider: 'slack', state: 'on', status: 'relogin' }] }), false, '설치 전이면 아직');
  assert.equal(setupDone({ type: 'connect', provider: 'slack', repos: [] }, { connectors: [{ provider: 'slack', state: 'on', status: 'ok' }] }), true);
  assert.equal(setupDone(rule, { triggers: [{ kind: 'slack', events: { channels: ['C0ENG'], words: ['배포'] }, targetRoom: 3 }] }), true);
  const rules = setupRules({ slack: { connections: 1, connected: true, installed: true, channels: [{ id: 'C0ENG', name: 'eng' }] } });
  assert.match(rules, /"provider":"slack"/);
  assert.match(rules, /C0ENG: #eng/);
  assert.doesNotMatch(rules, /Slack 같은 다른 외부 연결은 아직/);
  assert.match(setupRules({ slack: { connections: 1, connected: true, installed: true, channels: [] } }), /\/invite @<핸들>/);
  assert.match(setupRules({}), /GitHub·Slack·Google 같은 외부 연결은 아직/);
  const rc = setupCard(rule, { roomTitle: () => '배포 준비', channelName: () => 'eng' });
  assert.equal(rc.title, 'Slack #eng에 ‘배포’ 낱말이 든 새 메시지가 오면 → 에이전트가 살펴 배포 준비에 올려요.');
  assert.deepEqual(rc.rows[0], ['어디에서', 'Slack · #eng']);
});

test('트리거 이름·PC 작업 확인 앞말: Slack 채널 새 글', () => {
  assert.equal(triggerTitle({ kind: 'slack', events: { channels: ['C0ENG'], words: ['배포'] }, replySource: true }, '봇', () => 'eng'), '#eng 새 메시지 · ‘배포’ · 스레드에도 답');
  assert.deepEqual(sourceWhere({ kind: 'ext', source: 'slack', ext: { label: '#eng' } }, { kind: 'event', event: 'message' }), { where: 'Slack 이벤트(채널 새 메시지) · #eng', who: 'Slack 이벤트(채널 새 메시지)로 시작한' });
  assert.equal(sourceWhere({ kind: 'ext', source: 'slack', ext: { label: '#eng 스레드' } }, { kind: 'call' }, { asker: '이동료' }).who, '이동료 님이 부른');
});

// ---------- 화면: 실제로 그리고 눌러 봐요(연결 창·연결 하나의 화면·설정 › 연결한 서비스·규칙 칸)
const bot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard', state: 'on', thisMac: true, places: [] };
const user = { id: 1, email: 'kim@example.com', features: { svcBotConnectors: true } };
const server = { publicUrl: 'https://o.example.com', https: true, reachable: true, usable: true };
const acme = { id: 1, teamId: 'T1', teamName: 'Acme', state: 'on', status: 'ok', hasToken: true, apps: 1, lastError: '' };
const app = { appId: 'A1', installed: false, pendingAdmin: false, revoked: false, dm: true, appUrl: 'https://api.slack.com/apps/A1', handle: 'ci-guard' };
const TOKEN = `xoxe-1-${'A'.repeat(40)}`;
/** 상태 하나(st)를 보고 답하는 가짜 서버 */
const slackServer = (st, log = []) => ({
  openExternal: (u) => { log.push(['OPEN', u]); },
  api: async (m, p, b) => {
    log.push([m, p, b]);
    if (p === '/api/svc-connect') return { server, admin: false, providers: [{ id: 'slack', label: 'Slack', scope: 'user' }], mine: st.conns.map((c) => ({ id: c.id, provider: 'slack', providerLabel: 'Slack', label: c.teamName, status: c.status, bots: 1, botNames: ['CI 지킴이'] })), identities: [] };
    if (p === '/api/svc-bots/3/connectors') return { connectors: st.app || st.on ? [{ provider: 'slack', providerLabel: 'Slack', connectionId: 1, state: 'on', status: st.app?.installed ? 'ok' : 'relogin', need: st.app?.installed ? undefined : 'install', scopes: [], connection: { id: 1, label: 'Acme', extAccount: 'Acme', status: 'ok' } }] : [] };
    if (p === '/api/svc-connect/slack' && m === 'GET') return { usable: true, connections: st.conns, linked: [], linkTeams: st.teams || [], appsUrl: 'https://api.slack.com/apps' };
    if (p === '/api/svc-connect/slack' && m === 'POST') { st.conns = [acme]; return { connection: acme }; }
    if (p === '/api/svc-bots/3/slack') return { connections: st.conns, connectionId: 1, app: st.app || null, channels: st.channels || [], account: '' };
    if (p === '/api/svc-bots/3/connectors/slack') { st.app = app; return { connector: { provider: 'slack' }, setup: { installUrl: 'https://slack.com/oauth/v2/authorize?x=1' } }; }
    if (p === '/api/svc-bots/3/slack/admin') { st.app = { ...st.app, pendingAdmin: b.pending }; return {}; }
    if (p.endsWith('/forget')) { st.conns = st.conns.map((c) => ({ ...c, hasToken: false })); return {}; }
    return {};
  },
});
const listProps = () => ({ bot, svc: { scope: `s${Math.random()}`, triggers: { 3: [] } }, user, onTab() {}, onToast() {}, onOpenApp() {}, onMessageAdmin() {} });
const mainButton = (ui) => ui.all((n) => n.tagName === 'BUTTON' && /\bprimary\b/.test(n.attrs.class || '')).at(-1);

test('설정 › 연결한 서비스의 Slack: 잘 되면 워크스페이스 이름만, 토큰을 지우면 다시 넣으라고, 내 이름을 모르는 워크스페이스는 [알려 주기]', async (t) => {
  const st = { conns: [acme], teams: [{ teamId: 'T2', teamName: 'Partner' }] };
  const log = [];
  const ui = await screen(t, slackServer(st, log));
  await ui.show(UI.ConnectedServices, { user, onToast() {} });
  assert.match(ui.text(), /SlackAcme봇 1개가 써요/);
  assert.match(ui.text(), /SlackPartner · 아직 몰라요알려 주기/);
  await ui.press('Slack Acme 관리');
  await ui.press('저장한 토큰 삭제');
  assert.match(ui.text(), /새 봇을 넣거나 봇 앱을 삭제하려면 토큰을 다시 넣어야 해요/, '지우기 전에 달라지는 것을 알려 줘요');
  assert.ok(!log.some(([, p]) => String(p).endsWith('/forget')));
  await ui.press(/^삭제⌘/);
  assert.match(ui.text(), /토큰을 다시 넣어야 새 봇을 넣을 수 있어요다시 연결/);
});

test('연결 창(Slack): 토큰 모양을 먼저 보고, 워크스페이스 이름을 확인한 뒤 Slack 화면에서 넣고, 넣으면 저절로 끝나요', async (t) => {
  const st = { conns: [] };
  const log = [];
  let push = () => {};
  const ui = await screen(t, { ...slackServer(st, log), onEvent: (fn) => { push = ((prev) => (e) => { prev(e); fn(e); })(push); return () => {}; } });
  await ui.show(UI.SvcConnList, listProps());
  await ui.press('Slack 연결');
  assert.match(ui.text(), /Refresh Token을 복사해요/);
  await ui.type((n) => n.type === 'password', 'xoxb-123');
  assert.match(ui.text(), /xoxe-/, '다른 토큰이면 어떤 것을 넣어야 하는지 말해요');
  assert.equal(ui.props(mainButton(ui)).disabled, true);
  await ui.type((n) => n.type === 'password', TOKEN);
  await ui.press(mainButton(ui));
  assert.match(ui.text(), /Acme/);
  assert.doesNotMatch(ui.text(), new RegExp(TOKEN), '넣은 토큰은 다시 보이지 않아요');
  await ui.press(mainButton(ui));
  assert.deepEqual(log.find(([m]) => m === 'OPEN'), ['OPEN', 'https://slack.com/oauth/v2/authorize?x=1']);
  assert.match(ui.text(), /기다리는 중|기다리고 있어요|허락하면/);
  st.app = { ...app, installed: true };
  push({ type: 'svc.connections' });
  push({ type: 'svc.changed', botId: 3 });
  await new Promise((r) => setTimeout(r, 20));
  await ui.settle();
  assert.doesNotMatch(ui.text(), /허락하면/);
  assert.match(ui.text(), /부를 수 있는 채널.*\/invite @ci-guard/, '넣으면 창이 닫히고 그 연결의 화면에서 초대하는 말을 알려 줘요');
});

test('Slack 연결 하나의 화면: 넣기 전·관리자 승인 대기·빠짐·넣은 뒤(채널, 초대하는 말, 다이렉트 메시지)', async (t) => {
  const st = { conns: [acme], app };
  const ui = await screen(t, slackServer(st));
  const seen = async (x, channels = []) => { st.app = { ...app, ...x }; st.channels = channels; await ui.show(UI.SvcConnList, listProps()); await ui.press(/^Slack/); const text = ui.text(); await ui.hide(); return text; };
  assert.match(await seen({}), /아직 Slack에 넣지 않았어요.*이어서 하기/);
  assert.match(await seen({ pendingAdmin: true }), /관리자 승인을 기다려요/);
  assert.match(await seen({ revoked: true }), /Slack에서 봇이 빠졌어요.*다시 연결/);
  const on = await seen({ installed: true }, [{ id: 'C1', name: 'eng', private: false }, { id: 'G1', name: 'ops', private: true }]);
  assert.match(on, /eng.*ops비공개/);
  assert.match(on, /\/invite @ci-guard/);
  assert.match(on, /다이렉트 메시지/);
});

test('규칙 칸: 봇이 들어간 채널 고르기·낱말(쉼표를 쳐도 그대로)·스레드 답·내 글 빼기, 채널이 없으면 /invite 안내', async (t) => {
  let rule = UI.slackRuleOf({ channels: ['C1'], words: ['배포'] });
  const ui = await screen(t);
  const props = (x = {}) => ({ rule, setRule: (r) => { rule = r; }, channels: [{ id: 'C1', name: 'eng' }, { id: 'C2', name: 'deploy' }], handle: 'ci-guard', ...x });
  await ui.show(UI.SlackRuleFields, props());
  assert.deepEqual(ui.all((n) => n.attrs['aria-pressed'] !== undefined).map((n) => [n.attrs.title, n.attrs['aria-pressed']]), [['#eng', 'true'], ['#deploy', 'false']]);
  const words = ui.field((n) => n.value === '배포' || ui.props(n).value === '배포');
  assert.ok(!!words, '저장한 낱말이 보여요');
  await ui.type(words, '배포, 장애');
  await ui.blur(words);
  assert.deepEqual(rule.words, ['배포', '장애']);
  assert.match(ui.text(), /스레드/);
  await ui.show(UI.SlackRuleFields, props({ rule: UI.slackRuleOf(null), channels: [] }));
  assert.match(ui.text(), /\/invite @ci-guard/);
  assert.deepEqual(UI.slackRuleOut(UI.slackRuleOf({ channels: ['C1'], words: ['배포'] })), { channels: ['C1'], words: ['배포'], people: [], threads: false, skipOwn: true });
});
