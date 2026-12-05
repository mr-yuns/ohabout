// macOS에서 npm run build 후 node scripts/smoke-account-delete.mjs로 실행한다.
// 두 개발용 Electron 창과 임시 로컬 서버(계정 삭제 켬)에서 설정 › 계정의 계정 삭제를 확인한다:
// 관리자는 먼저 넘겨야 할 권한 안내를 보고, 팀원은 틀린 비밀번호 거절 뒤 삭제하면 로그인 화면으로 가며 같은 메일로 다시 로그인할 수 없다.
import { randomUUID } from 'node:crypto';
import { createHarness, until } from './electronHarness.mjs';

const h = await createHarness({ prefix: 'ohabout-account-delete-', serverOptions: { accountDeletionEnabled: true, publicEmailDomains: ['example.invalid'] } });
const password = randomUUID();
const openClient = (name) => h.openClient(name, { fillMode: 'replace', firstLine: true });
const openAccountSettings = async (ui) => {
  await ui.clickCss('button.rail-me');
  await ui.click('설정…', '[role=menuitem]');
  await ui.has('.account-delete');
};

try {
  await h.writeFakes();
  await h.startServer();
  const admin = await openClient('admin');
  const member = await openClient('member');
  await h.signup(admin, 'admin@example.invalid', '점검 관리자', password);
  await h.onboarding(admin);
  await h.signup(member, 'member@example.invalid', '점검 팀원', password);
  await member.shows('h1', '승인을 기다리고');
  await admin.clickCss('button.rail-me');
  await admin.click('설정…', '[role=menuitem]');
  await admin.clickCss('.settings .set-tab:has(.badge.accent)');
  await admin.click('승인', '.user-list button');
  await h.onboarding(member);
  await admin.click('앱으로 돌아가기', '.settings button');

  // 서버 관리자가 한 명뿐이면 삭제하기 전에 권한을 먼저 넘기라고 안내하고 비밀번호를 묻지 않는다.
  await openAccountSettings(admin);
  await admin.click('계정 삭제', '.account-delete button');
  await admin.shows('[role=dialog]', '먼저 넘겨야 할 권한');
  await admin.shows('[role=dialog]', '서버 관리자');
  if (await admin.read(`!!document.querySelector('#account-delete-password')`)) throw new Error('넘길 권한이 있는데 비밀번호 칸이 보여요.');
  await admin.click('취소', '[role=dialog] button');
  await admin.click('앱으로 돌아가기', '.settings button');

  // 팀원: 확인 두 개를 채우기 전에는 삭제 단추가 잠겨 있고, 틀린 비밀번호는 서버가 거절한다.
  await openAccountSettings(member);
  await member.click('계정 삭제', '.account-delete button');
  await member.has('#account-delete-password');
  if (!(await member.read(`document.querySelector('[role=dialog] .btn.danger-solid').disabled`))) throw new Error('확인 전에 삭제 단추가 눌려요.');
  await member.fill('#account-delete-password', 'wrong-' + password);
  await member.clickCss('#account-delete-confirm');
  await member.click('계정 영구 삭제', '[role=dialog] .btn.danger-solid');
  await member.shows('[role=dialog] [role=alert]', '비밀번호가 맞지 않아요');
  if (!(await member.read(`!!document.querySelector('button.rail-me')`))) throw new Error('거절됐는데 로그아웃됐어요.');

  // 맞는 비밀번호로 삭제하면 이 Mac 의 로그인이 끝나고 로그인 화면에 안내가 뜬다.
  await member.fill('#account-delete-password', password);
  await member.clickCss('#account-delete-confirm');
  await member.click('계정 영구 삭제', '[role=dialog] .btn.danger-solid');
  await member.has('#email');
  await member.shows('.callout', '서버에서 계정이 삭제됐어요');

  // 같은 메일·비밀번호로 다시 로그인할 수 없다.
  await member.fill('#email', 'member@example.invalid');
  await member.fill('#password', password);
  await member.click('로그인', 'form button');
  await until(() => member.read(`!!document.querySelector('[role=alert]')`), '삭제된 계정의 로그인 거절');
  if (await member.read(`!!document.querySelector('button.rail-me')`)) throw new Error('삭제된 계정으로 로그인됐어요.');
  console.log('관리자 권한 인계 안내, 틀린 비밀번호 거절, Mac 에서 계정 삭제 후 로그인 화면, 같은 메일 로그인 실패 확인');
} finally {
  await h.cleanup();
}
