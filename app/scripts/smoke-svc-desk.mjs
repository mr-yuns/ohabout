// 서비스 봇 화면과 채널 책상을 실제 앱 창에서 실제 마우스 누르기·끌기로 따라가 봅니다(임시 서버·임시 프로필, 견본 자료는 shotWorld.mjs).
// macOS 에서 npm run build 뒤 node scripts/smoke-svc-desk.mjs 로 실행합니다.
//   서비스 봇: 처음 열면 첫 봇 → 줄을 누르면 그 봇(한 번에 하나, 탭 줄·나란히 보기 없음) → 홈·대화·설정 탭 → 다른 화면을 갔다 와도 그대로
//   채널 책상: 목록 줄을 본문 오른쪽 1/3 에 놓기 → 칸이 둘 / 탭 줄에 놓기 → 같은 칸 탭 / 가운데 놓기 → 그 칸 탭 / 아래 → 상하 /
//     탭을 모두 닫으면 칸이 없어짐 / 다른 화면을 갔다 와도 배치가 남음(이 Mac 저장)
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';
import { buildWorld, fixSvcRuns, makeClock } from './shotWorld.mjs';

const clock = makeClock();
const h = await createHarness({ prefix: 'ohabout-svcdesk-', allowedDomain: 'example.com', serverOptions: { clock: clock.now, rateLimit: false, serviceBots: true } });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);
const row = (n) => `.svc-list button.svc-row:nth-of-type(${n})`;
const tabOf = (ui) => ui.read(`document.querySelector('.svc-tabs [role=tab][aria-selected=true]')?.innerText.trim()`);
const shownBot = (ui) => ui.read(`document.querySelector('.svc-hd-name')?.innerText.split('\\n')[0].trim()`);
const panes = (ui) => ui.read(`[...document.querySelectorAll('.chat-desk .chat-pane')].map((p) => [...p.querySelectorAll('.chat-tabs [role=tab] .desk-tab-name')].map((t) => t.innerText))`);
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} 가 아니라 ${JSON.stringify(b)}`); };

try {
  await h.writeFakes();
  await h.startServer();
  const world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password, log: () => {} });
  fixSvcRuns(h.server.db);
  const ui = await h.openClient('main', { fillMode: 'replace', firstLine: true, cdpTimeout: 60000 });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  await ui.clickCss('.space-switch');
  await ui.click('가나다 팀', '.space-menu-name');
  await delay(1500);
  await ui.click('서비스 봇', '.rail button', true);
  // 1. 서비스 봇 화면: 봇은 한 번에 하나
  await ui.has('.svc-botview .svc-hd-name');
  const names = await ui.read(`[...document.querySelectorAll('.svc-list button.svc-row .svc-row-text b')].map((b) => b.innerText.trim())`);
  if (names.length < 3) throw new Error('견본 봇이 3개 이상이어야 해요: ' + JSON.stringify(names));
  same(await shownBot(ui), names[0], '처음 열면 목록의 첫 봇');
  ok('서비스 봇 화면을 열면 목록의 첫 봇이 보임: ' + names[0]);
  await ui.clickCss(row(2));
  await until(async () => (await shownBot(ui)) === names[1], '누른 봇이 보임');
  same(await ui.read(`[...document.querySelectorAll('.svc-list button.svc-row')].filter((b) => b.getAttribute('aria-current') === 'true').length`), 1, '고른 줄은 하나');
  if (await ui.read(`!!document.querySelector('.svc-main .chat-tabs, .svc-main .desk-canvas')`)) throw new Error('봇 화면에는 탭 책상이 없어야 해요');
  ok('목록 줄을 누르면 그 봇 하나로 바뀜: ' + names[1]);
  for (const [i, name] of ['홈', '대화', '설정'].entries()) {
    await ui.click(name, '.svc-tabs [role=tab]', true);
    await until(async () => (await tabOf(ui)) === name && await ui.read(`!!document.querySelector('.svc-body-${['home', 'chat', 'settings'][i]}')?.childElementCount`), `${name} 탭의 내용`);
  }
  ok('홈·대화·설정 탭이 모두 열림');
  await ui.click('홈', '.rail button', true);
  await ui.gone('.svc-botview');
  await ui.click('서비스 봇', '.rail button', true);
  await ui.has('.svc-botview');
  same([await shownBot(ui), await tabOf(ui)], [names[1], '설정'], '다른 화면을 갔다 오면 보던 봇과 탭 그대로');
  ok('다른 화면을 갔다 와도 보던 봇과 탭이 그대로');

  // 2. 채널 책상: 목록 줄을 끌어 탭·칸으로 엶
  await ui.click('채널', '.rail button', true);
  await ui.has('.room-list .room-row');
  const rooms = (await ui.read(`JSON.stringify([...document.querySelectorAll('.room-list .room-row[data-drag-id]')].map((b) => ({ id: b.dataset.dragId, name: b.dataset.dragLabel })))`));
  const list = JSON.parse(rooms);
  if (list.length < 5) throw new Error('견본 대화가 5개 이상이어야 해요: ' + rooms);
  const roomRow = (n) => `.room-list .room-row[data-drag-id="${list[n].id}"]`;
  await ui.clickCss(roomRow(0));
  await until(async () => (await panes(ui))[0]?.length === 1, '누른 채널이 탭 하나로 열림');
  ok('채널 하나가 탭 하나로 열림: ' + JSON.stringify(await panes(ui)));

  // 본문 오른쪽 1/3 에 놓으면 칸이 둘
  const at = await ui.drag(roomRow(1), { css: '.chat-desk .desk-canvas', fx: 0.94, fy: 0.5 }, { hold: true });
  await ui.has('.session-drop-preview[data-zone="right"]');
  ok('끄는 동안 오른쪽에 놓을 자리 표시가 나옴');
  await ui.release(at);
  await until(async () => (await panes(ui)).length === 2, '칸이 둘');
  same(await panes(ui), [[list[0].name], [list[1].name]], '두 칸에 서로 다른 채널');
  ok('오른쪽 1/3 에 놓으니 나란히 두 칸');

  // 왼쪽 칸의 탭 줄에 놓으면 그 칸의 탭, 가운데에 놓아도 그 칸의 탭
  await ui.drag(roomRow(2), { css: '.chat-desk .chat-pane:nth-child(1) .chat-tabs', fx: 0.9, fy: 0.5 });
  await until(async () => (await panes(ui))[0]?.length === 2, '탭 줄에 놓은 채널이 그 칸의 탭');
  ok('탭 줄에 놓으니 같은 칸의 탭: ' + JSON.stringify(await panes(ui)));
  await ui.drag(roomRow(3), { css: '.chat-desk .chat-pane:nth-child(2) .chat-pane-body', fx: 0.5, fy: 0.5 });
  await until(async () => (await panes(ui))[1]?.length === 2, '가운데에 놓은 채널이 그 칸의 탭');
  ok('가운데에 놓으니 그 칸의 탭: ' + JSON.stringify(await panes(ui)));

  // 아래에 놓으면 위아래로 나뉨
  await ui.drag(roomRow(4), { css: '.chat-desk .chat-pane:nth-child(2) .chat-pane-body', fx: 0.5, fy: 0.95 });
  await until(async () => (await panes(ui)).length === 3, '칸이 셋');
  const tops = await ui.read(`JSON.stringify([...document.querySelectorAll('.chat-desk .chat-pane')].map((p) => Math.round(p.getBoundingClientRect().top)))`);
  if (new Set(JSON.parse(tops)).size !== 2) throw new Error('아래에 놓으면 위아래로 나뉘어야 해요: ' + tops);
  ok('아래에 놓으니 위아래로 나뉨: ' + JSON.stringify(await panes(ui)));

  // 칸의 탭을 모두 닫으면 그 칸이 없어짐
  const lone = await ui.read(`[...document.querySelectorAll('.chat-desk .chat-pane')].findIndex((p) => p.querySelectorAll('.chat-tabs [role=tab]').length === 1)`);
  await ui.clickCss(`.chat-desk .chat-pane:nth-child(${lone + 1}) .desk-tab-group .icon-btn`);
  await until(async () => (await panes(ui)).length === 2, '탭을 닫으니 그 칸이 없어짐');
  ok('칸의 탭을 모두 닫으면 그 칸이 없어지고 나머지가 넓어짐');

  // 배치는 이 Mac 에 저장(다른 화면을 갔다 와도 그대로)
  const saved = await panes(ui);
  await ui.click('홈', '.rail button', true);
  await delay(500);
  await ui.click('채널', '.rail button', true);
  await ui.has('.chat-desk .chat-pane .chat-tabs');
  same(await panes(ui), saved, '다른 화면을 갔다 오면 배치가 그대로');
  const key = await ui.read(`Object.keys(localStorage).filter((k) => k.startsWith('chatDesk:v1:')).length`);
  if (key !== 1) throw new Error('배치가 이 Mac 에 저장돼야 해요');
  ok('다른 화면을 갔다 와도 배치가 그대로이고, 배치는 이 Mac 의 저장소(chatDesk:v1:…)에 있음');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await h.cleanup();
}
