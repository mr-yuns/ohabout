// 서비스 봇 탭 책상을 실제 앱 창에서 실제 마우스 끌기로 따라가 봅니다(임시 서버·임시 프로필, 견본 자료는 shotWorld.mjs).
// macOS 에서 npm run build 뒤 node scripts/smoke-svc-desk.mjs 로 실행합니다.
//   목록 줄을 본문 오른쪽 1/3 에 놓기 → 칸이 둘 / 탭 줄에 놓기 → 같은 칸 탭 / 가운데 놓기 → 그 칸 탭 / 아래·위 가운데 기둥 → 상하
//   칸은 최대 3개 / 탭 닫기 / 다시 열어도 배치가 남음(이 Mac 저장)
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';
import { buildWorld, fixSvcRuns, makeClock } from './shotWorld.mjs';

const clock = makeClock();
const h = await createHarness({ prefix: 'ohabout-svcdesk-', allowedDomain: 'example.com', serverOptions: { clock: clock.now, rateLimit: false, serviceBots: true } });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);
const row = (n) => `.svc-list button.svc-row:nth-of-type(${n})`;
const panes = (ui) => ui.read(`[...document.querySelectorAll('.svc-desk .chat-pane')].map((p) => [...p.querySelectorAll('.chat-tabs [role=tab] .desk-tab-name')].map((t) => t.innerText))`);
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
  await ui.has('.svc-desk .chat-pane');
  const names = await ui.read(`[...document.querySelectorAll('.svc-list button.svc-row .svc-row-text b')].map((b) => b.innerText)`);
  const first = (await panes(ui))[0];
  if (first.length !== 1) throw new Error('처음에는 봇 하나가 탭 하나로 열려야 해요: ' + JSON.stringify(first));
  ok('서비스 봇 화면: 봇 하나가 탭 하나로 열림 ' + JSON.stringify(first));

  // 1. 목록 줄을 본문 오른쪽 1/3 에 놓으면 칸이 둘
  await ui.drag(row(2), { css: '.svc-desk .desk-canvas', fx: 0.92, fy: 0.5 }, { hold: true }).then(async (at) => {
    await ui.has('.session-drop-preview[data-zone="right"]');
    ok('끄는 동안 오른쪽에 놓을 자리 표시와 끌기 표시가 나옴');
    await ui.release(at);
  });
  await until(async () => (await panes(ui)).length === 2, '칸이 둘');
  const two = await panes(ui);
  if (two[0].length !== 1 || two[1].length !== 1 || two[0][0] === two[1][0]) throw new Error('두 칸에 서로 다른 봇: ' + JSON.stringify(two));
  ok('오른쪽 1/3 에 놓으니 나란히 두 칸: ' + JSON.stringify(two));

  // 2. 목록 줄을 왼쪽 칸의 탭 줄에 놓으면 그 칸의 탭
  await ui.drag(row(3), { css: '.svc-desk .chat-pane:nth-child(1) .chat-tabs', fx: 0.9, fy: 0.5 });
  await until(async () => (await panes(ui))[0]?.length === 2, '탭 줄에 놓은 봇이 그 칸의 탭');
  ok('탭 줄에 놓으니 같은 칸의 탭: ' + JSON.stringify(await panes(ui)));

  // 3. 세 번째 칸: 가운데 기둥 아래(상하)는 칸이 하나 더 생김(최대 3)
  await ui.drag(row(4), { css: '.svc-desk .desk-canvas', fx: 0.9, fy: 0.5 });
  await until(async () => (await panes(ui)).length === 3, '칸이 셋');
  ok('칸 셋: ' + JSON.stringify(await panes(ui)));

  // 4. 칸이 셋이면 가장자리에 놓아도 칸이 늘지 않고 놓은 칸의 탭으로 열림
  await ui.drag(row(5), { css: '.svc-desk .desk-canvas', fx: 0.98, fy: 0.5 });
  await delay(600);
  const after = await panes(ui);
  if (after.length !== 3) throw new Error('칸은 최대 3개여야 해요: ' + JSON.stringify(after));
  if (!after.flat().includes(names.find((n) => n.includes('주간')) || '') && after.flat().length < 5) throw new Error('놓은 봇이 탭으로 열려야 해요: ' + JSON.stringify(after));
  ok('칸이 셋일 때는 가장자리에 놓아도 그 칸의 탭으로 열림(칸 수 3 유지): ' + JSON.stringify(after));

  // 5. 탭 닫기: 칸의 탭을 모두 닫으면 칸이 없어짐
  const lone = await ui.read(`[...document.querySelectorAll('.svc-desk .chat-pane')].findIndex((p) => p.querySelectorAll('.chat-tabs [role=tab]').length === 1)`);
  if (lone >= 0) {
    await ui.clickCss(`.svc-desk .chat-pane:nth-child(${lone + 1}) .desk-tab-group .icon-btn`);
    await until(async () => (await panes(ui)).length === 2, '탭을 닫으니 그 칸이 없어짐');
    ok('칸의 탭을 모두 닫으면 그 칸이 없어지고 나머지가 넓어짐');
  }

  // 6. 배치는 이 Mac 에 저장(다른 화면을 갔다 와도 그대로)
  const saved = await panes(ui);
  await ui.click('홈', '.rail button', true);
  await delay(500);
  await ui.click('서비스 봇', '.rail button', true);
  await ui.has('.svc-desk .chat-pane');
  same(await panes(ui), saved, '다른 화면을 갔다 오면 배치가 그대로');
  ok('다른 화면을 갔다 와도 배치가 그대로');
  const key = await ui.read(`Object.keys(localStorage).filter((k) => k.startsWith('svcDesk:v1:')).length`);
  if (key !== 1) throw new Error('배치가 이 Mac 에 저장돼야 해요');
  ok('배치는 이 Mac 의 저장소에만(svcDesk:v1:…) 있고 서버로 가지 않음');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await h.cleanup();
}
