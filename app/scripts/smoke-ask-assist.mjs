// AI 도우미 카드 흐름을 실제 앱 창으로 따라가 봅니다(가짜 ACP 에이전트가 앱 안 MCP 도구를 불러 카드 둘을 올림, 외부 AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤 node scripts/smoke-ask-assist.mjs 로 실행합니다. 임시 서버·임시 프로필만 쓰고 견본 자료는 shotWorld.mjs 가 넣어요.
//   ⌘K 로 "알림 낱말에 배포 더해 줘" → (처음 한 번 안내) → 진행 줄 → 카드 둘(바로 바꾸기·화면 열기) → [적용] → [되돌리기] → [열기]
//   서버의 메시지 수는 처음부터 끝까지 그대로인 것까지 확인합니다(질문·답·카드가 서버에 가지 않음).
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';
import { buildWorld, makeClock } from './shotWorld.mjs';

const clock = makeClock();
const h = await createHarness({ prefix: 'ohabout-ask-assist-', allowedDomain: 'example.com', serverOptions: { clock: clock.now, rateLimit: false, serviceBots: true } });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);
const count = () => h.server.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
const fakeAgent = fileURLToPath(new URL('../test/fixtures/fake-acp-agent.mjs', import.meta.url));
const mcpSteps = [
  { tool: 'list_actions', args: {} },
  { tool: 'propose', args: { action: 'notify.keywords.add', args: { words: ['배포'] } } },
  { tool: 'open_screen', args: { screen: 'settings.notify' } },
];

try {
  await h.writeFakes();
  await h.startServer();
  const world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password, log: () => {} });
  const ui = await h.openClient('main', {
    fillMode: 'replace', firstLine: true, cdpTimeout: 60000,
    extraEnv: { ROOM_FAKE_ACP: fakeAgent, ROOM_TEST_ASK_ACP: 'assist', FAKE_ACP_MCP: JSON.stringify(mcpSteps) },
  });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  await ui.read(`(async () => { await window.room.connectLocalAgents('all'); await window.room.setPrefs({ defaultAi: 'gemini', askAiNoticed: '' }); return true; })()`);
  await delay(1500);
  // 채널을 연 채로 물어요(smoke-ask 와 같게)
  await ui.clickCss('.space-switch');
  await ui.click('가나다 팀', '.space-menu-name');
  await delay(2000);
  await ui.click('채널', '.rail button', true);
  await ui.click('배포 준비', 'button');
  await delay(800);
  const before = count();
  const keywords = () => ui.read('window.room.getPrefs().then((p) => p.notifyKeywords || [])');

  // 진행 줄은 짧게 지나가서 ⌘K 에서 Enter 를 누르기 전에 화면 변화를 기록해 둬요
  await ui.read(`(() => { window.__prog = new Set(); new MutationObserver(() => { const s = document.querySelector('.ak-load small'); if (s && s.textContent.trim()) window.__prog.add(s.textContent.trim()); }).observe(document.body, { subtree: true, childList: true, characterData: true }); return true; })()`);
  await ui.clickCss('.tb-cmd');
  await ui.has('.palette');
  await ui.fill('.palette-input input', '알림 낱말에 배포 더해 줘');
  await ui.key('Enter', 'Enter', 13);

  // 처음 한 번 안내 → 물어보기
  await ui.has('.ak-note');
  if (await ui.read(`!!document.querySelector('.ak-card')`)) throw new Error('안내를 보기 전에 카드가 나왔어요');
  await ui.click('물어보기', '.ak-note button');

  // 1. 진행 줄
  await until(async () => (await ui.read(`document.querySelectorAll('.ak-card').length`)) === 2, '카드 두 장', 30000);
  const prog = await ui.read('[...window.__prog]');
  if (!prog.some((t) => t.includes('할 수 있는 일을 보는 중') || t.includes('초안을 만드는 중'))) throw new Error('진행 줄을 못 봤어요: ' + JSON.stringify(prog));
  ok('진행 줄: ' + prog.join(' / '));

  // 2. 카드 요약
  const cards = await ui.read(`[...document.querySelectorAll('.ak-card')].map((c) => ({ kind: c.querySelector('.ak-card-kind').textContent, sum: c.querySelector('.ak-card-sum').textContent }))`);
  const d = cards.find((c) => c.kind === '바로 바꾸기');
  const b = cards.find((c) => c.kind === '화면 열기');
  if (!d?.sum.includes('‘배포’가 들어간 메시지가 오면 알려요') || !b?.sum.includes('설정 › 알림 화면을 열어요')) throw new Error('카드 요약이 이상해요: ' + JSON.stringify(cards));
  ok('카드 요약: ' + d.sum + ' / ' + b.sum);

  // 3. [적용]
  if ((await keywords()).includes('배포')) throw new Error('적용 전에 이미 배포가 있어요');
  const cardOf = (kind) => `[...document.querySelectorAll('.ak-card')].find((c) => c.dataset.kind === '${kind}')`;
  const cardText = (kind) => ui.read(`${cardOf(kind)}?.innerText || ''`);
  // 막 뜨거나 바뀐 카드는 잠깐(0.6초, src/lib/pressGuard.js) 누름을 받지 않아요. 사람이 읽고 누르듯 조금 기다려요.
  const settle = () => delay(900);
  await settle();
  await ui.click('적용', '.ak-card[data-kind="D"] button');
  await until(async () => (await keywords()).includes('배포'), '알림 낱말에 배포가 더해짐');
  await until(async () => (await cardText('D')).includes('바꿨어요'), '카드에 바꿨어요');
  ok('[적용] 전에는 없던 ‘배포’가 알림 낱말에 생기고 카드에 바꿨어요');

  // 4. [되돌리기]
  await settle();
  await ui.click('되돌리기', '.ak-card[data-kind="D"] button');
  await until(async () => !(await keywords()).includes('배포'), '알림 낱말에서 배포가 빠짐');
  await until(async () => (await cardText('D')).includes('되돌렸어요'), '카드에 되돌렸어요');
  ok('[되돌리기]로 ‘배포’가 다시 빠지고 카드에 되돌렸어요');

  // 5. [열기]
  await settle();
  await ui.click('열기', '.ak-card[data-kind="B"] button');
  await ui.gone('.ak-panel, .ask-panel');
  await until(async () => (await ui.read(`document.querySelector('.set-tab.on')?.innerText.trim() || ''`)) === '알림', '설정 › 알림이 열림');
  ok('[열기]로 답 창이 닫히고 설정 › 알림이 열림');

  // 6. 서버
  if (count() !== before) throw new Error(`서버의 메시지 수가 바뀌었어요: ${before} → ${count()}`);
  ok('처음부터 끝까지 서버의 메시지 수는 그대로(' + before + ')');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await h.cleanup();
}
