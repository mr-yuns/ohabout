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

test('MF-05: Mac 그룹 칩 줄의 [+]는 미는 줄 밖 오른쪽, 폰은 거르기 시트의 그룹 아래 [새 그룹]', () => {
  const side = read('src/components/Sidebar.jsx');
  const rows = side.slice(side.indexOf('<div className="c-groups-row">'), side.indexOf('}, sameProps);', side.indexOf('<div className="c-groups-row">')));
  const strip = rows.slice(0, rows.indexOf('</SlideGroup>'));
  assert.doesNotMatch(strip, /side-group-add/, '[+]가 미는 줄 안에 없음');
  assert.match(rows.slice(rows.indexOf('</SlideGroup>')), /^<\/SlideGroup>\s*<button type="button" className="c-gchip add side-group-add" aria-label=\{t\('nav\.group\.create'\)\}/);
  const css = read('src/chatFidelity.css');
  assert.match(rule(css, '.c-groups-row'), /display: flex;[^}]*flex: none;/);
  assert.match(rule(css, '.c-groups-row > .c-groups'), /flex: 0 1 auto; min-width: 0;/);
  assert.match(rule(css, '.c-groups-row .side-group-add'), /\{ flex: none;/, '칩이 넘쳐도 [+]가 찌그러지지 않음');
  const phone = read('../mobile/src/ui/ChatGroups.jsx');
  const sheet = phone.slice(phone.indexOf('<ListFilter label={label}'), phone.indexOf('</ListFilter>'));
  assert.ok(sheet.indexOf('groups.map(') > 0 && sheet.indexOf('groups.map(') < sheet.indexOf('</Section>'));
  assert.match(sheet.slice(sheet.indexOf('</Section>')), /<SheetAction icon="Plus" onClick=\{\(\) => choose\(create\)\}>\{t\('nav\.group\.create'\)\}<\/SheetAction>/);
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

test('MF-07: 봇이 있는 채널이 없으면 "0명" 대신 말로, 영어는 복수형', () => {
  assert.equal(ko('bots.st.nobody'), '아직 봇이 있는 채널이 없어요.');
  assert.equal(en('bots.st.nobody'), 'It isn’t in any channel yet.');
  assert.match(en('bots.st.roomMembers', { n: 1 }), /^1 member$/);
  assert.match(en('bots.st.roomMembers', { n: 3 }), /^3 members$/);
  assert.match(read('src/components/ServiceBotSettings.jsx'), /!\(bot\.places \|\| \[\]\)\.length \? t\('bots\.st\.nobody'\) : roomReach === null/);
});

test('MF-08: 서비스 봇 줄 부제에 확인 수를 다시 적지 않음(줄 끝 빨간 숫자 하나)', () => {
  assert.equal(ko('bots.status.asks', { asks: 4 }), '승인을 기다려요');
  assert.equal(en('bots.status.asks', { asks: 4 }), 'Waiting for approval');
  assert.doesNotMatch(ko('bots.status.asks', { asks: 4 }), /4/);
});

test('MF-09: 의견 [보내기]는 모자라면 Mac 은 꺼지고 올리면 까닭 말풍선, 폰은 눌러 까닭을 보임. 예약 전송은 흐릴 때 까닭 말풍선', () => {
  const dlg = read('src/dialogs/FeedbackDialog.jsx');
  assert.match(dlg, /<BusyButton className="btn primary" busy=\{!!sending\} busyText=\{t\('chat\.feedback\.sending'\)\} disabled=\{!!problem \|\| attach\.uploading > 0\} why=\{problem\} onClick=\{submit\}>/);
  assert.match(dlg, /if \(busy \|\| problem\) return;/);
  assert.match(dlg, /\{\(error \|\| attach\.error\) && <div ref=\{showError\} className="error-text" role="alert">/);
  const phone = read('../mobile/src/ui/SettingsApp.jsx');
  assert.match(phone, /right=\{<Busy className="bar-save" onClick=\{send\}/);
  assert.doesNotMatch(phone, /disabled=\{!!problem\}/);
  assert.match(phone, /if \(problem\) \{ const at = feedbackProblemAt\(\{ title \}\); haptic\('bad'\);[^\n]* return; \}/);
  assert.match(read('src/components/Composer.jsx'), /<ToolIcon fold label=\{t\('composer\.schedule'\)\} tip=\{!body \? t\('composer\.scheduleNoBody'\) : ''\} disabled=\{!body \|\| busy\}/);
  assert.equal(ko('composer.scheduleNoBody'), '메시지를 작성하면 예약해서 보낼 수 있어요.');
});

test('MF-16: 서버와 끊긴 동안 접속 중 창은 숫자 없이 다른 빈 칸과 같은 한 줄만 두고(까닭은 맨 위 띠) 묻지 않음', () => {
  const rail = read('src/components/Rail.jsx');
  const online = rail.slice(rail.indexOf('function OnlineButton('), rail.indexOf('export default function Rail'));
  // 목록은 App 이 받아 넘기고(lib/onlineCount.js useSpaceOnline, 끊긴 동안은 받지 않음) 창은 따로 받지 않음
  assert.doesNotMatch(online, /api\(|\/api\/online/);
  assert.match(read('src/App.jsx'), /onlinePeople=\{connected && spaceOnline\.fresh \? spaceOnline\.rows : null\}/);
  assert.match(online, /const list = offline \? \[\] :/);
  assert.match(online, /\{offline \|\| !people \? t\('nav\.rail\.onlineMenu'\) : legacy \? t\('nav\.rail\.onlineHead', \{ n: count \?\? 0 \}\) : t\('nav\.rail\.onlineHeadAll'/);
  assert.match(online, /\{offline && <div className="menu-empty" role="status">\{t\('common\.loadWhenBack'\)\}<\/div>\}/);
  assert.match(online, /\{!offline && people && people\.length === 0 && /, '끊긴 동안 "접속 중인 사람이 없어요" 없음');
});

test('MF-17·18·19: 그룹 칩 ⋯ 누르는 자리 24, 꺼진 접속 점은 어디서나 회색, 그룹 칩 숫자는 무채색', () => {
  const chat = read('src/chatFidelity.css');
  assert.match(rule(chat, '.c-gmore'), /width: 24px;/);
  const b = rule(chat, '.c-gchip b');
  assert.match(b, /color: var\(--sub\); background: var\(--chip\);/);
  assert.doesNotMatch(b, /--accent/);
  // 폰 거르기 시트의 그룹 숫자도 같은 무채색(강조색 아님)
  assert.match(read('../mobile/src/ui/ChatGroups.jsx'), /<span className="task-pick-n">\{num\(n\)\}<\/span>/);
  const n = rule(read('../mobile/src/ui/tasks.css'), '.task-pick-n');
  assert.match(n, /color: var\(--sub\);/);
  assert.doesNotMatch(n, /--accent/);
  const styles = read('src/styles.css');
  assert.match(styles, /\n\.presence\.off \{ background: var\(--idle\); \}/);
  assert.ok(styles.indexOf('\n.presence.off {') > styles.indexOf('\n.presence {'), '기본 점 뒤에');
  assert.match(read('src/components/Rail.jsx'), /<i className=\{`presence\$\{offline \? ' off' : ''\}`\} \/>/);
});

test('PH-013 후속(D-24): 연결한 플랫폼을 확인하지 못하면 말하지 않고 조용히 다시 확인, 허용한 것도 없을 때만 한 줄(Mac·폰)', () => {
  const mac = read('src/components/BotConsentSettings.jsx');
  const phone = read('../mobile/src/ui/AiConsentSettings.jsx');
  for (const ui of [mac, phone]) assert.match(ui, /useQuietRetry\(ids === undefined, readIds\);/);
  // 이미 허용한 플랫폼은 그대로 보여요. 하나도 없으면 "연결한 에이전트가 없어요"라고 단정하지 않아요.
  assert.match(mac, /emptyNote=\{ids === undefined \? t\('common\.loadFail'\) : ''\}/);
  assert.match(phone, /emptyNote=\{ids === undefined \? t\(macWhy\(session\.remote\)\) : ''\}/);
  assert.match(read('src/components/WorkspaceConsent.jsx'), /if \(!ids\.length\) return <Section footer=\{emptyNote \|\| t\('composer\.permissions\.noAgents'\)\} \/>;/);
  for (const f of ['src/components/WorkspaceConsentMac.jsx', 'src/components/WorkspaceConsent.jsx', 'src/components/BotConsentSettings.jsx', '../mobile/src/ui/AiConsentSettings.jsx']) assert.doesNotMatch(read(f), /unknownNote/, f);
});

test('Mac 리뷰 [보내기]가 꺼지면 까닭 한 줄: 입력칸이 꺼질 때와 같은 글(폰 리뷰의 "Mac이 켜지면"과 같은 자리)', () => {
  const pane = read('src/components/ReviewPane.jsx');
  assert.match(pane, /ready = true, offText = '', mode = 'dock'/);
  assert.match(pane, /\{comments\.length > 0 && !ready && <p className="review-tray-off" role="status">\{offText \|\| t\('ai\.chat\.off'\)\}<\/p>\}/);
  assert.match(read('src/components/AiChat.jsx'), /<ReviewPane [^\n]*ready=\{ready\} offText=\{offText \?\? t\('ai\.chat\.off'\)\}/);
  // 홈 작업의 리뷰는 그 작업 입력칸의 꺼진 글과 같음(작업 확인 중 / 여기서 이어 갈 수 없음 / 시작할 수 없음)
  const home = read('src/components/Home.jsx');
  assert.ok(home.includes("const offText = !info ? t('solo.ui.checkingTask') : started || info.lost ? t('solo.ui.cantContinue') : t('solo.ui.cantStart');"));
  assert.ok(home.includes('<ReviewPane api={api} scopeKey={skey} request={reviewReq} entries={entries} live={panelLive} working={working} ready={ready} offText={offText}'));
  assert.ok((home.match(/offText=\{offText\}/g) || []).length >= 2, 'AiChat 에 넘기는 글과 같음');
  assert.match(rule(read('src/components/review.css'), '.review-tray-off'), /color: var\(--sub\);/);
  assert.match(read('../mobile/src/ui/Review.jsx'), /\{!ready \? <p className="rv-tray-off" role="status">\{t\(macWhy\(remote\)\)\}<\/p> : null\}/);
});
