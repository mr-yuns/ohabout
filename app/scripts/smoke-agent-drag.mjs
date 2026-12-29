// 에이전트 작업 줄(고정한 작업 포함)을 실제 마우스 끌기로 책상에 놓아 봅니다(임시 서버·임시 프로필, 견본 자료는 shotWorld.mjs).
// macOS 에서 npm run build 뒤 node scripts/smoke-agent-drag.mjs 로 실행합니다.
//   작업 줄을 눌러 열기 → 다른 줄을 본문 오른쪽에 놓기(칸이 둘) → 고정한 줄을 탭 줄에 놓기(탭으로 열림)
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';
import { buildWorld, fixSvcRuns, makeClock } from './shotWorld.mjs';

const clock = makeClock();
const h = await createHarness({ prefix: 'ohabout-agdrag-', allowedDomain: 'example.com', serverOptions: { clock: clock.now, rateLimit: false, serviceBots: true } });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);
const tabs = (ui) => ui.read(`[...document.querySelectorAll('.session-desk .desk-tabs [role=tab]')].map((t) => t.innerText.trim())`);
const views = (ui) => ui.read(`document.querySelectorAll('.session-desk .desk-view, .session-desk .desk-canvas > [data-session-pane]').length`);

try {
  await h.writeFakes();
  await h.startServer();
  const world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password, log: () => {} });
  fixSvcRuns(h.server.db);
  const ui = await h.openClient('main', { fillMode: 'replace', firstLine: true, cdpTimeout: 60000 });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  await ui.read(`(async () => { await window.room.connectLocalAgents('all'); return true; })()`);
  await ui.click('에이전트', '.rail button', true);
  await ui.has('.solo-row');
  const names = await ui.read(`[...document.querySelectorAll('.solo-row .solo-row-name')].map((n) => n.innerText.trim())`);
  if (names.length < 4) throw new Error('견본 작업이 4개 이상이어야 해요: ' + JSON.stringify(names));
  ok('에이전트 목록 ' + names.length + '개');

  // 1. 줄을 눌러 열기 → 탭 하나
  await ui.clickCss('.vrow:nth-child(2) .solo-row');
  await until(async () => (await tabs(ui)).length >= 1, '탭이 열림');
  ok('줄을 누르면 탭으로 열림: ' + JSON.stringify(await tabs(ui)));

  // 2. 다른 줄을 본문 오른쪽 1/3 에 놓기 → 칸이 둘
  const before = (await tabs(ui)).length;
  const at = await ui.drag('.vrow:nth-child(3) .solo-row', { css: '.session-desk .desk-canvas', fx: 0.94, fy: 0.5 }, { hold: true });
  await ui.has('.session-drop-preview[data-zone="right"]');
  ok('끄는 동안 오른쪽에 놓을 자리 표시가 나옴');
  await ui.release(at);
  await until(async () => (await ui.read(`document.querySelectorAll('.session-desk .desk-tabs').length`)) >= 1 && (await tabs(ui)).length >= before + 1, '놓은 작업이 열림');
  ok('오른쪽에 놓으니 열림: ' + JSON.stringify(await tabs(ui)));

  // 3. 고정한 작업 줄도 끌 수 있음(고정 → 탭 줄에 놓기)
  const key = await ui.read(`document.querySelector('.vrow:nth-child(5) .solo-row-wrap')?.dataset.key || ''`);
  await ui.read(`window.room.soloPin(${JSON.stringify(key)}, true).then(() => 1)`);
  await delay(1500);
  const pinned = await ui.read(`[...document.querySelectorAll('.solo-row-wrap')].find((w) => w.dataset.key === ${JSON.stringify(key)}) ? 1 : 0`);
  if (!pinned) throw new Error('고정한 줄을 찾지 못했어요');
  const pinName = await ui.read(`document.querySelector('.solo-row-wrap[data-key="${key}"] .solo-row-name').innerText.trim()`);
  if ((await tabs(ui)).includes(pinName)) throw new Error('이미 열린 작업은 고를 수 없어요: ' + pinName);
  await ui.drag(`.solo-row-wrap[data-key="${key}"] .solo-row`, { css: '.session-desk .desk-tabs', fx: 0.9, fy: 0.5 });
  await until(async () => (await tabs(ui)).includes(pinName), '고정한 줄을 탭 줄에 놓으니 그 작업이 탭으로 열림');
  const draggable = await ui.read(`document.querySelector('.solo-row-wrap[data-key="${key}"] .solo-row').dataset.dragSource`);
  if (draggable !== 'list') throw new Error('고정한 작업 줄도 끌 수 있어야 해요(data-drag-source=list): ' + draggable);
  ok('고정한 작업 줄도 끌 수 있음(data-drag-source=list), 탭 줄에 놓으면 탭: ' + JSON.stringify(await tabs(ui)));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await h.cleanup();
}
