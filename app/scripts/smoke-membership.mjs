// macOS에서 npm run build 후 node scripts/smoke-membership.mjs로 실행한다.
// 두 개발용 Electron 창과 임시 로컬 서버에서 가입 승인과 초대한 팀원의 원문 수신을 확인한다.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';

// 회사 도메인이 생기면 비밀번호 재설정을 회사 관리자가 맡으므로, 이 점검의 메일 도메인은 회사 없는 공개 메일로 둡니다.
const h = await createHarness({ prefix: 'ohabout-membership-', serverOptions: { publicEmailDomains: ['example.invalid'] } });
const password = randomUUID();
const channel = '협업 점검';
const message = '승인된 팀원이 읽을 수 있는 합성 메시지';
const openClient = (name) => h.openClient(name, { fillMode: 'replace', firstLine: true });
const signup = (ui, email, name) => h.signup(ui, email, name, password);

const onboarding = h.onboarding;

// 관리자 쪽 "메시지 보기 요청": 사이드바 줄 → 설정 › 계정의 요청 줄 [확인] → 확인 창 [승인]. 요청이 없으면 아무것도 하지 않습니다.
// 승인하는 사이 같은 사람의 요청이 바뀌면 이어서 뜬 창도 승인합니다(사람도 다시 누름). 줄을 누르는 순간 줄이 다시 그려지면 눌림이 닿지 않으므로 창이 뜰 때까지 다시 누릅니다.
const askShown = `[...document.querySelectorAll('.modal.confirm')].some((el) => el.innerText.includes('점검 팀원'))`;
async function approveAsks(admin) {
  if (!(await admin.read(`!!document.querySelector('.pending-row')`))) return;
  await admin.click('메시지 보기 요청', '.pending-row');
  await until(async () => {
    if (await admin.read(askShown)) return true;
    await admin.clickInRow('.settings .user-row', '점검 팀원').catch(() => {});
    for (let i = 0; i < 15 && !(await admin.read(askShown)); i++) await delay(100);
    return admin.read(askShown);
  }, '메시지 보기 요청 확인 창');
  await until(async () => {
    if (await admin.read(askShown)) {
      await admin.click('승인', '.modal.confirm button').catch(() => {}); // 실제 마우스 입력(앱은 사람이 누른 승인만 받음)
      await delay(700);
      return false;
    }
    await delay(900);
    return !(await admin.read(askShown));
  }, '메시지 보기 요청 모두 승인');
  await admin.click('앱으로 돌아가기', '.settings button');
}

async function signInMember(ui, memberPassword) {
  await ui.has('#email');
  await ui.fill('#email', 'member@example.invalid');
  await ui.fill('#password', memberPassword);
  await ui.click('로그인', 'form button');
}

// 관리자 화면과 팀원 창에서 같은 계정의 상태 변화를 각각 확인합니다.
async function checkAccountRecovery(admin, member) {
  await admin.click('비밀번호 재설정', '.user-list button');
  await admin.click('재설정', '[role=dialog] .btn.danger-solid'); // 앱 안 확인 창은 [취소] [동작], 되돌리기 어려운 동작은 빨간 단추
  await admin.has('.temp-pw code');
  const temporary = await admin.read('document.querySelector(".temp-pw code").textContent');
  await admin.click('전달했어요');
  await signInMember(member, temporary);
  const chosen = randomUUID();
  await member.fill('#new-pw', chosen);
  await member.fill('#new-pw2', chosen + 'x');
  await member.click('비밀번호 바꾸고 로그인');
  await member.shows('[role=alert]', '서로 달라요');
  await member.fill('#new-pw2', chosen);
  await member.click('비밀번호 바꾸고 로그인');
  await member.has('button.rail-me[aria-label="점검 팀원 계정"]');
  await admin.click('점검 팀원 메뉴', '.user-list button'); // 사용 중인 줄의 ⋯ 메뉴
  await admin.click('사용 중지', '[role=menuitem]');
  await admin.click('중지', '[role=dialog] .btn.danger-solid');
  await signInMember(member, chosen);
  await member.shows('[role=alert]', '중지');
  await admin.click('다시 사용', '.user-list button');
  await signInMember(member, chosen);
  await member.has('button.rail-me[aria-label="점검 팀원 계정"]');
}

try {
  await h.writeFakes();
  await h.startServer();
  const port = h.server.server.address().port;
  const admin = await openClient('admin');
  const member = await openClient('member');
  await signup(admin, 'admin@example.invalid', '점검 관리자');
  await onboarding(admin);
  await signup(member, 'member@example.invalid', '점검 팀원');
  await member.shows('h1', '승인을 기다리고');
  // 관리자: 설정 › 사용자 관리에서 가입 승인(확인 창 거침). 이어서 같은 화면에서 비밀번호 재설정·사용 중지를 확인합니다.
  await admin.clickCss('button.rail-me');
  await admin.click('설정…', '[role=menuitem]');
  await admin.clickCss('.settings .set-tab:has(.badge.accent)');
  await admin.click('승인', '.user-list button');
  await onboarding(member);
  await admin.click('앱으로 돌아가기', '.settings button');
  await admin.click('채널', '.rail button');
  await admin.click('새 채널');
  await admin.fill('#room-title', channel);
  await admin.click('만들기', '[role=dialog] button');
  await admin.shows('.room-header', channel);
  await admin.clickCss('.room-list .room-more');
  await admin.click('사람 초대', '[role=menuitem]');
  await admin.fill('[role=dialog] .user-search input', 'member@example.invalid');
  await admin.click('초대', '[role=dialog] button');
  await admin.shows('[role=dialog]', '초대했어요');
  await admin.clickCss('[role=dialog] [aria-label="닫기"]');
  await member.click('채널', '.rail button');
  await member.click(channel, '.room-row');
  await approveAsks(admin);
  await admin.fill('textarea[aria-label="메시지"]', message);
  await admin.clickCss('button.send.ready');
  await until(async () => {
    await approveAsks(admin);
    return member.read(`[...document.querySelectorAll('.msg')].some((el) => el.innerText.includes(${JSON.stringify(message)}))`);
  }, message);
  // 새 열쇠가 생기는 비밀번호 재설정·사용 중지·복구는 메시지를 주고받은 뒤에 확인합니다.
  await admin.clickCss('button.rail-me');
  await admin.click('설정…', '[role=menuitem]');
  await admin.click('사용자 관리', '.settings button');
  await checkAccountRecovery(admin, member);
  await admin.click('앱으로 돌아가기', '.settings button');
  await h.stopServer();
  await admin.click('지금 다시 연결');
  await member.stop();
  const offline = await openClient('member');
  await offline.shows('h1', '서버에 연결하고 있어요');
  await offline.click('지금 다시 시도');
  await h.startServer(port);
  await offline.click('채널', '.rail button');
  await offline.click(channel, '.room-row');
  await offline.shows('.msg', message);
  await offline.stop();
  await h.stopServer();
  const switcher = await openClient('member');
  await switcher.click('다른 계정으로 로그인');
  await switcher.has('#email');
  await h.startServer(port);
  await switcher.fill('#email', 'admin@example.invalid');
  await switcher.fill('#password', password);
  await switcher.click('로그인');
  await switcher.has('button.rail-me[aria-label="점검 관리자 계정"]');
  console.log('가입 승인, 비밀번호 재설정, 사용 중지·복구, 초대, 원문 수신, 재연결, 저장된 로그인 복구 및 다른 계정 전환 확인');
} finally {
  await h.cleanup();
}
