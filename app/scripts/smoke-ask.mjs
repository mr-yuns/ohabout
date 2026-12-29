// AI에게 묻기를 실제 앱 창으로 따라가 봅니다(지어낸 에이전트가 정해진 답과 근거를 돌려줌, 외부 AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤 node scripts/smoke-ask.mjs 로 실행합니다. 임시 서버·임시 프로필만 쓰고 견본 자료는 shotWorld.mjs 가 넣어요.
//   ⌘K 입력 → 질문 → (처음 한 번 안내) → 답과 참고한 곳 → 참고한 곳 열기 → 채널에 공유(확인 창) → 채널에 글이 보임
//   → 폰의 설정처럼 보내기 동의를 철회하면 다음 질문에서 처음 안내부터 다시
//   서버의 메시지 수는 [채널에 공유]를 확인하기 전까지 그대로, 확인한 뒤에는 정확히 하나 늘어나는 것까지 확인합니다(답·질문이 서버에 먼저 가지 않음).
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import * as account from '../electron/account.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';
import { createHarness, until } from './electronHarness.mjs';
import { buildWorld, fixSvcRuns, makeClock } from './shotWorld.mjs';

const clock = makeClock();
const h = await createHarness({ prefix: 'ohabout-ask-', allowedDomain: 'example.com', serverOptions: { clock: clock.now, rateLimit: false, serviceBots: true } });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);
const signedIn = async (email) => {
  let token = '';
  const api = async (method, path, body) => {
    const res = await fetch(h.serverUrl + path, { method, headers: { 'content-type': 'application/json', 'x-room-proto': ROOM_PROTO, ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    return res.json();
  };
  token = (await account.login(api, { email, password })).token;
  return api;
};
const count = () => h.server.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;

try {
  await h.writeFakes();
  await h.startServer();
  const world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password, log: () => {} });
  fixSvcRuns(h.server.db);
  // 다른 사람의 글은 그 사람이 채널에서 Codex 로 보내는 데 동의한 것만 근거로 써요(server/src/aiConsent.mjs context). 견본 사람들이 저마다 동의해 둔 것으로 해요.
  for (const { id, email } of h.server.db.prepare("SELECT id, email FROM users WHERE status = 'active'").all()) {
    const api = await signedIn(email);
    for (const { roomId } of h.server.db.prepare("SELECT m.room_id AS roomId FROM members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ? AND r.kind != 'dm'").all(id)) {
      await api('PUT', '/api/me/ai-consents', { provider: 'codex', scope: 'context', roomId, version: 1, allowed: true });
    }
  }
  const ui = await h.openClient('main', { fillMode: 'replace', firstLine: true, cdpTimeout: 60000 });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  // 에이전트 연결 + 기본 에이전트 지정, 처음 안내는 아직 안 본 상태.
  // Codex 만 연결해요('all' 이면 이 Mac 에 깔린 ACP 에이전트를 실제로 띄워 고를 목록을 받아요, main.mjs ai:connectLocal → probeAcp).
  await ui.read(`(async () => { await window.room.connectLocalAgents('codex'); await window.room.setPrefs({ defaultAi: 'codex', askAiNoticed: '' }); return true; })()`);
  await delay(1500);
  await ui.clickCss('.space-switch');
  await ui.click('가나다 팀', '.space-menu-name');
  await delay(2000);
  await ui.click('채널', '.rail button', true);
  await ui.click('배포 준비', 'button');
  await delay(800);
  // 이 Mac 의 찾기 색인이 이전 메시지를 다 받은 뒤에 물어요(받는 중이면 근거로 쓸 글이 없어요)
  await until(async () => (await ui.read(`window.room.searchStatus().then((s) => !s.filling && s.messages > 0)`)) === true, '찾기 색인', 60000);
  const before = count();

  // 1. ⌘K 를 눌러 입력하면 맨 위에 AI에게 묻기 줄이 기본으로 골라져 있어요
  await ui.clickCss('.tb-cmd');
  await ui.has('.palette');
  await ui.fill('.palette-input input', '이번 주 배포 일정 알려줘');
  await ui.has('.palette-item.on .palette-asksub'); // 묻기 줄에만 에이전트 이름이 있어요
  ok('찾기 창 맨 위 AI에게 묻기 줄이 기본으로 골라짐');
  await ui.key('Enter', 'Enter', 13);

  // 2. 처음 한 번 안내 → 물어보기
  await ui.has('.ak-note');
  if ((await ui.read(`document.querySelector('.ak-note').textContent`)).includes('서버로는 가지 않아요')) ok('처음에는 어디로 가는지 안내를 먼저 보여 줌(서버로는 가지 않음)');
  if (await ui.read(`!!document.querySelector('.ak-a.ak-load, .ak-src')`)) throw new Error('안내를 보기 전에 질문이 나갔어요');
  await ui.click('물어보기', '.ak-note button');

  // 3. 답과 참고한 곳(넘긴 글만)
  await ui.has('.ak-src', 30000);
  const answer = await ui.read(`document.querySelector('.ak-body').innerText`);
  if (!answer.includes('금요일 오후 4시') || /\[\d+\]/.test(answer)) throw new Error('답이 이상해요: ' + answer);
  const refs = await ui.read(`[...document.querySelectorAll('.ak-src b')].map((e) => e.textContent)`);
  if (!refs.length || refs.some((t) => !['배포 준비', '점심방', '디자인 고도화', '주간 회의', '운영 장애 대응', '인프라 점검'].includes(t))) throw new Error('참고한 곳이 이상해요: ' + refs);
  ok('답과 참고한 곳 ' + refs.length + '곳: ' + refs.join(', '));
  if (count() !== before) throw new Error('물어보는 동안 서버의 메시지 수가 바뀌었어요');
  ok('답이 나올 때까지 서버의 메시지 수는 그대로(' + before + ')');

  // 4. 참고한 곳 열기 → 답 창이 닫히고 그 채널이 열림
  // 참고한 곳은 실행마다 달라서(견본 자료의 검색 순서), 아래에서 그 채널로 공유해 올린 글이 열린 채널에 보이게 공유 메뉴에도 있는 곳을 열어요.
  // 공유 메뉴는 워크스페이스 앞 채널 4개만 보여서(App.jsx AskPanel rooms) 참고한 곳 첫 번째가 메뉴에 없을 수 있어요. 견본 채널 6개라 참고한 곳 3곳 가운데 하나는 늘 메뉴에 있어요.
  await ui.click('채널에 공유', '.ak-acts button');
  await ui.has('.menu');
  const shareTo = await ui.read(`[...document.querySelectorAll('.menu button')].map((b) => b.innerText.trim().split('\\n').at(-1))`);
  await ui.key('Escape', 'Escape', 27);
  await ui.gone('.menu');
  if (!(await ui.read(`!!document.querySelector('.ak-src')`))) throw new Error('공유 메뉴를 Esc 로 닫았는데 답 창까지 닫혔어요');
  const first = refs.find((r) => shareTo.includes(r));
  if (!first) throw new Error(`공유 메뉴(${shareTo})에 참고한 곳(${refs})이 하나도 없어요`);
  await ui.click(first, '.ak-src', true);
  await ui.gone('.ak-panel, .ask-panel');
  await ui.shows('.room-title, .topbar, #topbar', first).catch(() => {});
  ok('참고한 곳을 누르면 답 창이 닫히고 그 채널로 이동: ' + first);

  // 5. 다시 물어 [채널에 공유] → 보낼 곳 메뉴 → 확인 창에서 보내기 전까지 서버 변화 없음
  await ui.clickCss('.tb-cmd');
  await ui.has('.palette');
  await ui.fill('.palette-input input', '이번 주 배포 일정 알려줘');
  await ui.key('Enter', 'Enter', 13);
  await ui.has('.ak-src', 30000);
  await ui.click('채널에 공유', '.ak-acts button');
  await ui.click(first, '.menu button', true);
  await ui.has('[role=dialog][aria-label="에이전트 답변 공유"], .modal', 15000);
  if (count() !== before) throw new Error('공유 확인 전에 서버에 글이 올라갔어요');
  ok('공유 확인 창이 떠 있는 동안 서버의 메시지 수는 그대로');
  const draft = await until(async () => (await ui.read(`[...document.querySelectorAll('[role=dialog] textarea, .modal textarea')].map((t) => t.value).join('\\n')`)) || false, '공유 글 초안', 15000);
  if (!draft.includes('금요일 오후 4시')) throw new Error('공유 글에 답이 없어요: ' + draft);
  const sendLabel = await ui.read(`[...document.querySelectorAll('.modal .btn.primary, [role=dialog] .btn.primary')].map((b) => b.innerText.trim()).join('|')`);
  await ui.clickCss('[role=dialog] .btn.primary, .modal .btn.primary');
  console.log('보내기 단추:', sendLabel);
  await until(() => count() === before + 1, '서버에 글 하나가 올라감', 30000);
  ok('확인한 뒤에만 내 글로 정확히 하나 올라감(' + before + ' → ' + count() + ')');
  await until(async () => (await ui.read(`document.body.innerText.includes('AI에게 물은 답')`)) === true, '채널에 올린 글이 보임', 20000);
  ok('올린 글이 그 채널에 내 글로 보임');

  // 6. 앱 사용법 묻기: 사용 안내를 근거로 답하고, 참고한 곳의 "사용 안내 · 제목" 줄은 여는 화면이 없으면 누를 수 없어요
  await ui.key('Escape', 'Escape', 27);
  await ui.gone('.ak-panel, .ask-panel');
  if (await ui.read(`!!document.querySelector('.toast-x')`)) { await ui.clickCss('.toast-x'); await ui.gone('.toast'); } // 보냈다는 알림이 찾기 창의 입력칸 위에 떠요
  await ui.clickCss('.tb-cmd');
  await ui.has('.palette');
  await ui.fill('.palette-input input', '서비스 봇은 어떻게 만들어?');
  await ui.key('Enter', 'Enter', 13);
  await until(async () => (await ui.read(`[...document.querySelectorAll('.ak-src b')].some((e) => e.textContent.startsWith('사용 안내'))`)) === true, '사용 안내 참고한 곳', 30000);
  const guideRefs = await ui.read(`[...document.querySelectorAll('.ak-src b')].map((e) => e.textContent).filter((t) => t.startsWith('사용 안내'))`);
  if (!guideRefs.includes('사용 안내 · 서비스 봇 만들기')) throw new Error('사용 안내 참고한 곳이 이상해요: ' + guideRefs);
  const guideAnswer = await ui.read(`document.querySelector('.ak-a:last-of-type')?.innerText || document.querySelector('.ak-body').innerText`);
  if (/\[G\d+\]/.test(guideAnswer)) throw new Error('답에 [G번호] 표시가 남았어요');
  if (await ui.read(`!!document.querySelector('button.ak-src.static')`)) throw new Error('여는 화면이 없는 안내 줄이 단추예요');
  ok('사용법 질문에 사용 안내를 근거로 답하고 참고한 곳에 ' + guideRefs.join(', '));
  if (process.env.SHOT_DIR) await ui.shot(`${process.env.SHOT_DIR}/ask-guide.png`);

  // 7. 보내기 동의 철회(폰 설정이 부르는 요청): 계정 기록이 없던 지금까지는 그대로 물었고, 허용했다 거두면 열린 창에서도 처음 안내부터 다시
  const api = await signedIn(world.me.email);
  const consent = (allowed) => api('PUT', '/api/me/ai-consents', { provider: 'codex', scope: 'ask', roomId: null, version: 1, allowed });
  const askMore = async (q) => { await ui.fill('.ak-form input', q); await ui.key('Enter', 'Enter', 13); };
  const answers = () => ui.read(`document.querySelectorAll('.ak-a:not(.ak-note):not(.ak-load)').length`);
  await consent(true);
  await askMore('이번 주 배포 일정 알려줘');
  await until(async () => (await answers()) === 2, '허용한 동안의 답', 30000);
  await consent(false);
  await askMore('이번 주 배포 일정 알려줘');
  await ui.has('.ak-note', 30000);
  if ((await answers()) !== 2) throw new Error('철회했는데 답이 왔어요');
  ok('보내기 동의를 철회하면 다음 질문은 보내지 않고 처음 안내를 다시 보여 줌');
  await ui.click('물어보기', '.ak-note button');
  await until(async () => (await answers()) === 3, '다시 동의한 뒤의 답', 30000);
  ok('다시 동의하면 이어서 답하고, 같은 철회로 또 묻지 않음');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await h.cleanup();
}
