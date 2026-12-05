// macOS에서 npm run build 후 node scripts/smoke-membership.mjs로 실행한다.
// 두 개발용 Electron 창과 임시 로컬 서버에서 가입 승인과 초대한 팀원의 원문 수신을 확인한다.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';

const h = await createHarness({ prefix: 'ohabout-membership-' });
const password = randomUUID();
const channel = '협업 점검';
const message = '승인된 팀원이 읽을 수 있는 합성 메시지';
const openClient = (name) => h.openClient(name, { fillMode: 'replace', firstLine: false });
const signup = (ui, email, name) => h.signup(ui, email, name, password);

async function onboarding(ui) {
  await ui.click('AI 없이 시작', '[role=dialog] button');
  // 고른 값이 저장되어야 창이 닫힘. 닫히기 전에 다음 단계(관리자의 재설정 등)로 로그인이 끝나면 고른 값이 남지 않아 다음 로그인 때 다시 물음
  await ui.gone('[role=dialog][aria-label="기본 AI 선택"]');
  await ui.has('.side-action');
  const releaseNotes = '[role=dialog][aria-label="릴리스 노트"]';
  if (await ui.read(`!!document.querySelector(${JSON.stringify(releaseNotes)})`)) {
    await ui.click('닫기', releaseNotes + ' .btn.primary');
  }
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
  await member.shows('.profile-name', '점검 팀원');
  await admin.click('사용 중지', '.user-list button');
  await admin.click('중지', '[role=dialog] .btn.danger-solid');
  await signInMember(member, chosen);
  await member.shows('[role=alert]', '중지');
  await admin.click('다시 사용', '.user-list button');
  await signInMember(member, chosen);
  await member.shows('.profile-name', '점검 팀원');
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
  await admin.clickCss('.pending-row:has(.badge.accent)');
  await admin.click('승인', '.user-list button');
  await onboarding(member);
  await checkAccountRecovery(admin, member);
  await member.clickCss('button.profile');
  await member.click('프로필', '[role=menuitem]');
  await member.click('보안', '.settings button'); // 본인 확인 번호는 계정 탭 맨 아래 접힌 '보안' 안에 있음
  await member.has('.print-masked span');
  const fingerprint = await member.read('document.querySelector(".print-masked span").textContent.trim()');
  await admin.click('계정', '.settings button');
  await admin.shows('.settings .user-row', fingerprint);
  if (!/^\d{5}( \d{5}){5}$/.test(fingerprint)) throw new Error('팀원의 본인 확인 번호를 읽지 못했어요.');
  // 팀원이 다시 접속하면 '바뀐 열쇠 확인' 줄이 '공간 열쇠 요청' 줄로 바뀌어 새로 그려집니다. 누르는 순간 줄이 바뀌면 눌림이 닿지 않으므로
  // 확인 창이 뜰 때까지 다시 누릅니다(사람도 다시 누름). 이미 떠 있는 창은 같은 줄을 다시 눌러도 하나만 뜹니다.
  const askShown = `!!document.querySelector('.modal.confirm[aria-label*="점검 팀원"]')`;
  await until(async () => {
    if (await admin.read(askShown)) return true;
    await admin.clickInRow('.settings .user-row', fingerprint);
    for (let i = 0; i < 15 && !(await admin.read(askShown)); i++) await delay(100);
    return admin.read(askShown);
  }, '구성원 확인 창');
  // 승인하는 사이 같은 사람의 요청이 바뀌면(바뀐 열쇠 확인 → 공간 대화 보기) 이어서 뜬 창도 승인합니다. 남은 창이 없을 때까지.
  await until(async () => {
    if (await admin.read(askShown)) {
      await admin.click('승인', '.modal.confirm[aria-label*="점검 팀원"] button').catch(() => {}); // 실제 마우스 입력(앱은 사람이 누른 승인만 받음)
      await delay(700);
      return false;
    }
    await delay(900);
    return !(await admin.read(askShown));
  }, '구성원 확인 창 모두 승인');
  await member.clickCss('.settings [aria-label="닫기"]');
  await admin.clickCss('.settings [aria-label="닫기"]');
  await admin.click('새 채널 만들기');
  await admin.fill('#room-title', channel);
  await admin.click('만들기', '[role=dialog] button');
  await admin.shows('.room-title', channel);
  await admin.clickCss('.room-list .room-more');
  await admin.click('사람 초대', '[role=menuitem]');
  await admin.fill('[role=dialog] .user-search input', 'member@example.invalid');
  await admin.click('초대', '[role=dialog] button');
  await admin.shows('[role=dialog]', '초대했어요');
  await admin.clickCss('[role=dialog] [aria-label="닫기"]');
  await member.click(channel, '.room-row');
  // 팀원의 열쇠가 바뀐 뒤라 새 채널의 대화를 건넬 때 관리자에게 다시 물을 수 있습니다(보안상 의도된 동작). 뜨면 승인합니다.
  const approveAsks = async () => {
    for (let i = 0; i < 10 && await admin.read(askShown); i++) {
      await admin.click('승인', '.modal.confirm[aria-label*="점검 팀원"] button').catch(() => {});
      await delay(500);
    }
  };
  await approveAsks();
  await admin.fill('textarea[aria-label="메시지"]', message);
  await admin.clickCss('button.send.ready');
  await until(async () => {
    await approveAsks();
    return member.read(`[...document.querySelectorAll('.msg')].some((el) => el.innerText.includes(${JSON.stringify(message)}))`);
  }, message);
  await h.stopServer();
  await admin.click('지금 다시 연결');
  await member.stop();
  const offline = await openClient('member');
  await offline.shows('h1', '서버에 연결하고 있어요');
  await offline.click('서버 주소 변경');
  await offline.click('취소', '[role=dialog] button');
  await offline.click('지금 다시 시도');
  await h.startServer(port);
  await offline.has('.room-row');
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
  await switcher.shows('.profile-name', '점검 관리자');
  console.log('가입 승인, 비밀번호 재설정, 사용 중지·복구, 초대, 원문 수신, 재연결, 저장된 로그인 복구 및 다른 계정 전환 확인');
} finally {
  await h.cleanup();
}
