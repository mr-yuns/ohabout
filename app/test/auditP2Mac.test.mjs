// 전수 검사 P2(Mac) 바로 고침: 원래 의도대로 맞춘 곳이 다시 어긋나지 않게 봐요.
// 계산이 있는 곳은 각 lib 시험(menuPlace·macShellUnify·serviceBotsView·screenTerms)에서, 여기서는 사전 값과 소스 연결을 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const rule = (css, sel) => {
  const at = css.indexOf(`\n${sel} {`);
  assert.ok(at >= 0, sel);
  return css.slice(at, css.indexOf('}', at) + 1);
};

test('MF-03: 보고 있는 작업의 오류는 창이 앞에 있으면 토스트를 한 번 더 띄우지 않음(창이 뒤면 그대로)', () => {
  const app = read('src/App.jsx');
  const at = app.indexOf('window.room.onSoloError?.(');
  const body = app.slice(at, app.indexOf('}) || (() => {}),', at));
  assert.match(body, /const viewing = soloPanesRef\.current\.includes\(key\) && deskVisibleRef\.current;/);
  assert.match(body, /if \(!viewing\) setSoloFailed\(/);
  assert.match(body, /if \(viewing && document\.hasFocus\(\) && !document\.hidden\) return;\s*notify\(tNow\('nav\.app\.agentFailed'/);
});

test('MF-03: 채널 탭에서 채널을 안 골랐을 때(에이전트 칸이 있어도 안 보임) 작업 실패는 빨간 점으로 남음', async () => {
  const app = read('src/App.jsx');
  // 보임 판정은 .home-workarea 의 hidden 과 같은 식(agentShown ?? homeShown)
  assert.match(app, /deskVisibleRef\.current = !!\(agentShown \?\? homeShown\);/);
  assert.match(app, /<div className="home-workarea" hidden=\{!\(agentShown \?\? homeShown\)\}/);
  const at = app.indexOf('window.room.onSoloLog?.(');
  assert.match(app.slice(at, app.indexOf('}) || (() => {}),', at)), /const seeing = soloPanesRef\.current\.includes\(key\) && deskVisibleRef\.current;/);
  // 채널 탭(포커스 chat)·에이전트 칸 1개: 채널 책상만 보임 → agentShown 거짓 → viewing 거짓 → 빨간 점
  const { workView, initialWork } = await import('../src/lib/workspace.js');
  assert.equal(workView({ work: initialWork(), focus: 'chat', chatTabs: 0, agentTabs: 1 }).agent, false);
  assert.equal(workView({ work: initialWork(), focus: 'work', chatTabs: 0, agentTabs: 1 }).agent, true);
});

test('MF-05: 그룹 칩 줄의 [+]는 미는 줄 밖 오른쪽(Mac·폰)', () => {
  const side = read('src/components/Sidebar.jsx');
  const rows = side.slice(side.indexOf('<div className="c-groups-row">'), side.indexOf('}, sameProps);', side.indexOf('<div className="c-groups-row">')));
  const strip = rows.slice(0, rows.indexOf('</SlideGroup>'));
  assert.doesNotMatch(strip, /side-group-add/, '[+]가 미는 줄 안에 없음');
  assert.match(rows.slice(rows.indexOf('</SlideGroup>')), /^<\/SlideGroup>\s*<button type="button" className="c-gchip add side-group-add" aria-label=\{t\('nav\.group\.create'\)\}/);
  const css = read('src/chatFidelity.css');
  assert.match(rule(css, '.c-groups-row'), /display: flex;[^}]*flex: none;/);
  assert.match(rule(css, '.c-groups-row > .c-groups'), /flex: 0 1 auto; min-width: 0;/);
  assert.match(rule(css, '.c-groups-row .side-group-add'), /\{ flex: none;/, '칩이 넘쳐도 [+]가 찌그러지지 않음');
  assert.match(rule(read('../mobile/src/mobile.css'), '.chat-chip'), /\{ flex: none;/, '폰 [+](.chat-chip)도 줄지 않음');
  const phone = read('../mobile/src/ui/ChatGroups.jsx');
  const chips = phone.slice(phone.indexOf('<div className="chat-chips-row">'), phone.indexOf('<Sheet open={!!menu}'));
  assert.doesNotMatch(chips.slice(0, chips.indexOf('</SlideGroup>')), /chat-chip add/);
  assert.match(chips.slice(chips.indexOf('</SlideGroup>')), /<button type="button" className="chat-chip add" aria-label=\{t\('nav\.group\.create'\)\}/);
  assert.match(rule(read('../mobile/src/mobile.css'), '.chat-chips-row > .chat-chips'), /flex: 0 1 auto; min-width: 0;/);
});

test('MF-06: 설정 › 서버의 두 문구가 서로 다른 것을 가리키게(접속 주소 / 공개 주소)', () => {
  assert.equal(ko('settings.connections.plainEmpty'), '공개 주소가 비어 있어요.');
  assert.equal(ko('settings.connections.plainNotHttps'), '공개 주소가 https 주소가 아니에요.');
  assert.match(ko('server.health.no_tls'), /^지금 서버에 접속하는 주소가 /);
  assert.match(ko('settings.server.noTls'), /^지금 서버에 접속하는 주소가 /);
  assert.equal(en('settings.connections.plainEmpty'), 'The public address is empty.');
  assert.match(en('server.health.no_tls'), /^The address used to reach the server /);
  for (const k of ['server.health.no_tls', 'settings.server.noTls', 'settings.connections.plainEmpty', 'settings.connections.plainNotHttps']) assert.doesNotMatch(ko(k), /서버 주소가/, k);
});

test('MF-07: 둔 곳이 없으면 "둔 곳 0" 대신 "아직 둔 곳이 없어요", 영어는 복수형', () => {
  assert.equal(ko('bots.ct.ohSub', { n: 0, who: '모두' }), '아직 둔 곳이 없어요 · 누가 부를 수 있나: 모두');
  assert.equal(ko('bots.ct.ohSub', { n: 2, who: '모두' }), '둔 곳 2 · 누가 부를 수 있나: 모두');
  assert.equal(en('bots.ct.ohSub', { n: 0, who: 'Everyone' }), 'Not placed anywhere yet · who can call it: Everyone');
  assert.equal(en('bots.ct.ohSub', { n: 1, who: 'Everyone' }), 'Placed in 1 place · who can call it: Everyone');
  assert.equal(en('bots.ct.ohSub', { n: 3, who: 'Everyone' }), 'Placed in 3 places · who can call it: Everyone');
  assert.match(read('src/components/ServiceBotTabs.jsx'), /sub=\{t\('bots\.ct\.ohSub', \{ n: places\.length, who: whoLabel\(bot\.whoCanAsk\) \}\)\}/);
});

test('MF-08: 서비스 봇 줄 부제에 확인 수를 다시 적지 않음(줄 끝 빨간 숫자 하나)', () => {
  assert.equal(ko('bots.status.asks', { asks: 4 }), '승인을 기다려요');
  assert.equal(en('bots.status.asks', { asks: 4 }), 'Waiting for approval');
  assert.doesNotMatch(ko('bots.status.asks', { asks: 4 }), /4/);
});

test('MF-09: 의견 [보내기]는 모자라도 눌러 까닭을 보이고(Mac·폰), 예약 전송은 흐릴 때 까닭 말풍선', () => {
  const dlg = read('src/dialogs/FeedbackDialog.jsx');
  assert.match(dlg, /<BusyButton className="btn primary" busy=\{!!sending\} busyText=\{t\('chat\.feedback\.sending'\)\} disabled=\{attach\.uploading > 0\} onClick=\{submit\}>/);
  assert.match(dlg, /if \(problem\) \{ setError\(problem\); return; \}/);
  assert.match(dlg, /\{\(error \|\| attach\.error\) && <div className="error-text" role="alert">/);
  const phone = read('../mobile/src/ui/SettingsApp.jsx');
  assert.match(phone, /<Busy className="btn primary lg" onClick=\{send\}/);
  assert.doesNotMatch(phone, /disabled=\{!!problem\}/);
  assert.match(phone, /if \(problem\) \{ haptic\('bad'\); setError\(problem\); return; \}/);
  assert.match(read('src/components/Composer.jsx'), /<ToolIcon label=\{t\('composer\.schedule'\)\} tip=\{!body \? t\('composer\.scheduleNoBody'\) : ''\} disabled=\{!body \|\| busy\}/);
  assert.equal(ko('composer.scheduleNoBody'), '메시지를 작성하면 예약해서 보낼 수 있어요.');
});

test('MF-16: 서버와 끊긴 동안 접속 중 창은 숫자 없이 끊겼다고 알리고 묻지 않음', () => {
  const rail = read('src/components/Rail.jsx');
  const online = rail.slice(rail.indexOf('function OnlineButton('), rail.indexOf('export default function Rail'));
  // 목록은 App 이 받아 넘기고(lib/onlineCount.js useSpaceOnline, 끊긴 동안은 받지 않음) 창은 따로 받지 않음
  assert.doesNotMatch(online, /api\(|\/api\/online/);
  assert.match(read('src/App.jsx'), /onlinePeople=\{connected && spaceOnline\.fresh \? spaceOnline\.rows : null\}/);
  assert.match(online, /const list = offline \? \[\] :/);
  assert.match(online, /\{offline \|\| !people \? t\('nav\.rail\.onlineMenu'\) : legacy \? t\('nav\.rail\.onlineHead', \{ n: counts\.online \}\) : t\('nav\.rail\.onlineHeadAll'/);
  assert.match(online, /\{offline && <div className="menu-empty" role="status">\{t\('nav\.rail\.onlineOffline'\)\}<\/div>\}/);
  assert.match(online, /\{!offline && people && people\.length === 0 && /, '끊긴 동안 "접속 중인 사람이 없어요" 없음');
  assert.equal(ko('nav.rail.onlineOffline'), '연결이 끊겨 접속 상태를 볼 수 없어요.');
});

test('MF-17·18·19: 그룹 칩 ⋯ 누르는 자리 24, 꺼진 접속 점은 어디서나 회색, 그룹 칩 숫자는 무채색', () => {
  const chat = read('src/chatFidelity.css');
  assert.match(rule(chat, '.c-gmore'), /width: 24px;/);
  const b = rule(chat, '.c-gchip b');
  assert.match(b, /color: var\(--sub\); background: var\(--chip\);/);
  assert.doesNotMatch(b, /--accent/);
  // 폰 그룹 칩 숫자도 같은 무채색(강조색 아님), 켜진 칩 위에서는 바탕색 글자
  const phoneCss = read('../mobile/src/mobile.css');
  const n = rule(phoneCss, '.chat-chip-n');
  assert.match(n, /background: var\(--press\); color: var\(--sub\);/);
  assert.doesNotMatch(n, /--accent/);
  assert.match(rule(phoneCss, '.chat-chip.on .chat-chip-n'), /color: var\(--bg\);/);
  const styles = read('src/styles.css');
  assert.match(styles, /\n\.presence\.off \{ background: var\(--idle\); \}/);
  assert.ok(styles.indexOf('\n.presence.off {') > styles.indexOf('\n.presence {'), '기본 점 뒤에');
  assert.match(read('src/components/Rail.jsx'), /<i className=\{`presence\$\{offline \? ' off' : ''\}`\} \/>/);
});

test('PH-013 후속: 연결한 플랫폼을 확인하지 못해 허용한 플랫폼만 보일 때 까닭 한 줄(Mac·폰)', () => {
  assert.match(read('src/components/BotConsentSettings.jsx'), /unknownNote=\{ids === undefined \? t\('composer\.permissions\.agentsUnknown'\) : ''\} \/>\}/);
  assert.match(read('src/components/WorkspaceConsent.jsx'), /\{unknownNote && <Section footer=\{unknownNote\} \/>\}\n\s+<ProviderPicker ui=\{ui\} ids=\{ids\}/);
  assert.equal(ko('composer.permissions.agentsUnknown'), '연결한 에이전트를 확인하지 못해 이미 허용한 플랫폼만 보여요.');
  assert.equal(ko('mobile.aiPermissions.macUnknown'), 'Mac 연결을 확인하지 못해 이미 허용한 플랫폼만 보여요.');
  assert.equal(en('mobile.aiPermissions.macUnknown'), "Couldn't reach your Mac, so only platforms you've already allowed are shown.");
});

test('Mac 리뷰 [보내기]가 꺼지면 까닭 한 줄: 입력칸이 꺼질 때와 같은 글(폰 리뷰의 "Mac이 켜지면"과 같은 자리)', () => {
  const pane = read('src/components/ReviewPane.jsx');
  assert.match(pane, /ready = true, offText = '', mode = 'dock'/);
  assert.match(pane, /\{comments\.length > 0 && !ready && <p className="review-tray-off" role="status">\{offText \|\| t\('ai\.chat\.off'\)\}<\/p>\}/);
  assert.match(read('src/components/AiChat.jsx'), /<ReviewPane [^\n]*ready=\{ready\} offText=\{offText \?\? t\('ai\.chat\.off'\)\}/);
  // 홈 작업의 리뷰는 그 작업 입력칸의 꺼진 글과 같음(작업 확인 중 / 여기서 이어 갈 수 없음)
  const home = read('src/components/Home.jsx');
  const off = "offText={!info ? t('solo.ui.checkingTask') : t('solo.ui.cantContinue')}";
  assert.ok(home.includes(`<ReviewPane api={api} scopeKey={skey} request={reviewReq} entries={entries} live={panelLive} working={working} ready={ready} ${off}`));
  assert.ok(home.includes(`} ${off}\n`), 'AiChat 에 넘기는 글과 같음');
  assert.match(rule(read('src/components/review.css'), '.review-tray-off'), /color: var\(--sub\);/);
  assert.match(read('../mobile/src/ui/Review.jsx'), /\{!ready \? <p className="rv-tray-off" role="status">\{t\('mobile\.aiHome\.whenMacOn'\)\}<\/p> : null\}/);
});
