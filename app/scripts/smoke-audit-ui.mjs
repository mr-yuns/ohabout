// 2026-11-21 전수 점검에서 고친 화면을 실제 개발용 Electron 창에서 눌러 확인합니다(AI 는 실행하지 않음).
// macOS 에서 npm run build 뒤 node scripts/smoke-audit-ui.mjs 로 실행합니다. 임시 로컬 서버와 임시 프로필만 씁니다.
//   - 설정 › 작업 공간의 "작업 흐름에 작업 공간 자동 참여"(기본 켜짐)
//   - 알림 판(위 막대 종 단추)이 "불러오는 중"에 머물지 않음
//   - 채널 설정에서 이름을 고친 뒤 Esc 로 닫히지 않음(쓰던 내용 보존), 고치지 않았으면 Esc 로 닫힘
//   - 새 채널 창의 AI 지침에 파일을 붙이면 쓰던 지침 뒤에 이어 붙음
//   - 앱 관리자 지정은 확인 창을 거침(취소하면 그대로)
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';

const h = await createHarness({ prefix: 'ohabout-audit-ui-' });
const password = randomUUID();
const ok = (text) => console.log('확인 · ' + text);
const openClient = (name) => h.openClient(name, { fillMode: 'append', firstLine: true });
const signup = (ui, email, name) => h.signup(ui, email, name, password);
const onboarding = h.onboarding;

try {
  await h.writeFakes();
  await h.startServer();
  const admin = await openClient('admin');
  const member = await openClient('member');
  await signup(admin, 'admin@example.invalid', '점검 관리자');
  await onboarding(admin);

  // 1) 설정 › AI: 작업 흐름 자동 참여(기본 켜짐)
  await admin.clickCss('button.rail-me');
  await admin.click('설정…', '[role=menuitem]');
  await admin.click('작업 공간', '.settings button');
  await admin.shows('.settings', '작업 흐름에 작업 공간 자동 참여');
  const autoJoin = await admin.read(`(() => { const t = [...document.querySelectorAll('.settings [role=switch], .settings input[type=checkbox]')].find(el => (el.ariaLabel || el.closest('label')?.innerText || '').includes('작업 흐름에 작업 공간 자동 참여')); return t ? (t.getAttribute('aria-checked') ?? String(t.checked)) : 'missing'; })()`);
  if (autoJoin !== 'true') throw new Error(`자동 참여 스위치가 켜져 있지 않아요: ${autoJoin}`);
  ok('설정 › 작업 공간의 작업 흐름 자동 참여 스위치가 기본으로 켜져 있음');
  await admin.click('앱으로 돌아가기', '.settings button');

  // 2) 알림 판: 위 막대 종 단추를 누르면 바로 읽어 "불러오는 중"에 머물지 않고, 모두 보기는 알림 목록 화면을 엶
  await admin.clickCss('.tb-bell');
  await admin.shows('.alerts-pop .alert-empty', '처리할 일이 없어요');
  ok('알림 판이 바로 읽혀 "처리할 일이 없어요"를 보임');
  await admin.click('모두 보기', '.alerts-pop button', true);
  await admin.gone('.alerts-pop');
  await admin.shows('.sidebar[data-nav="alerts"] .alert-empty', '처리할 일이 없어요');
  ok('모두 보기가 둘째 칸 알림 목록을 엶');

  // 3) 새 채널 창: AI 지침을 쓴 뒤 파일을 붙이면 뒤에 이어 붙음
  // 알림 구역의 빈 책상은 알림 안내만 보여요(MX-001). 채널 구역으로 옮겨 채널 빈 책상의 [새 채널]을 눌러요(U-018: 단추 하나).
  await admin.clickCss('.rail-btn[aria-label^="채널"]');
  await admin.click('새 채널', '.empty-actions button');
  await admin.fill('#room-title', '점검 채널');
  await admin.click('기능 개발', '[role=dialog] [role=radio]');
  await admin.click('설정 더 보기', '[role=dialog] summary');
  await admin.has('#room-guide');
  await admin.fill('#room-guide', '직접 쓴 지침 첫 줄');
  // 사람이 Finder 에서 .md 파일을 지침 칸에 끌어다 놓는 것과 같은 drop 이벤트를 보냅니다.
  await admin.read(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['# 파일로 붙인 기획\\n파일 본문 한 줄'], '기획.md', { type: 'text/markdown' }));
    document.querySelector('#room-guide').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
  await until(async () => (await admin.read(`document.querySelector('#room-guide').value`)).includes('파일 본문 한 줄'), '지침 파일 읽기');
  const guide = await admin.read(`document.querySelector('#room-guide').value`);
  if (!guide.startsWith('직접 쓴 지침 첫 줄') || !guide.includes('파일로 붙인 기획')) throw new Error(`지침이 이어 붙지 않았어요: ${guide}`);
  await admin.shows('[role=dialog]', '기존 지침 뒤에 붙였어요');
  ok('AI 지침에 파일을 붙이면 쓰던 지침 뒤에 이어 붙고 그렇다고 알림');
  await admin.click('만들기', '[role=dialog] button');
  await admin.shows('.room-header', '점검 채널');
  // 채널을 만든 뒤 작업 흐름 시작 창은 이제 저절로 뜨지 않아요(작업 공간에서 시작, ce472ea2). 떠 있으면만 닫아요.
  if (await admin.read(`!!document.querySelector('[role=dialog][aria-label="작업 흐름 시작"]')`)) await admin.click('나중에', '[role=dialog][aria-label="작업 흐름 시작"] button');

  // 4) 채널 설정: 고친 뒤 Esc 로 닫히지 않음, 고치지 않았으면 Esc 로 닫힘
  await admin.click('더 보기', '.room-header button');
  await admin.click('채널 설정', '[role=menuitem]');
  await admin.has('#rs-title');
  await admin.key('Escape', 'Escape', 27);
  await admin.gone('#rs-title');
  ok('고치지 않은 채널 설정은 Esc 로 닫힘');
  await admin.click('더 보기', '.room-header button');
  await admin.click('채널 설정', '[role=menuitem]');
  await admin.fill('#rs-title', ' 바꿈');
  await admin.key('Escape', 'Escape', 27);
  await delay(400);
  if (!(await admin.read(`!!document.querySelector('#rs-title')`))) throw new Error('고친 채널 설정이 Esc 로 닫혔어요.');
  await admin.shows('[role=dialog]', '작성 중인 내용이 있어요');
  ok('이름을 고친 채널 설정은 Esc 로 닫히지 않고 "작성 중인 내용이 있어요" 확인을 물음(쓰던 내용 보존)');
  await admin.click('계속 작성', '[role=dialog] button');
  await admin.click('취소', '[role=dialog] button');
  await admin.gone('#rs-title');

  // 5) 앱 관리자 지정은 확인 창을 거침
  await signup(member, 'member@example.invalid', '점검 팀원');
  await member.shows('h1', '승인을 기다리고');
  await admin.clickCss('button.rail-me');
  await admin.click('설정…', '[role=menuitem]');
  await admin.clickCss('.settings .set-tab:has(.count-badge)');
  await admin.click('승인', '.user-list button');
  await admin.shows('.modal.confirm', '가입을 승인할까요?');
  await admin.click('승인', '.modal.confirm button');
  await admin.click('점검 팀원 메뉴', '.user-list button'); // 사용 중 줄의 ⋯ 메뉴
  await admin.click('관리자로', '[role=menuitem]');
  await admin.shows('.modal.confirm, [role=dialog]', '앱 관리자로 정할까요');
  await admin.click('취소', '.modal.confirm button'); // 앱 안 확인 창은 [취소] [동작]
  await delay(300);
  if (await admin.read(`[...document.querySelectorAll('.user-list li')].some(li => li.innerText.includes('점검 팀원') && [...li.querySelectorAll('.me-tag')].some(t => t.innerText.trim() === '관리자'))`)) throw new Error('확인 창에서 거절했는데 관리자가 됐어요.');
  ok('앱 관리자 지정은 확인 창을 거치고, 거절하면 그대로임');
  console.log('통과 · 전수 점검 화면 수정 5가지');
} finally {
  await h.cleanup();
}
