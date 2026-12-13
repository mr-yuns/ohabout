// macOS에서 npm run build 후 node scripts/smoke-account-delete.mjs로 실행한다.
// 두 개발용 Electron 창과 임시 로컬 서버(계정 삭제 켬)에서 설정 › 계정의 계정 삭제를 확인한다:
// 관리자는 먼저 넘겨야 할 권한 안내를 보고, 팀원은 틀린 비밀번호 거절 뒤 삭제하면 이 Mac 에 로그인해 둔 다른 계정(관리자)으로 옮겨 가며,
// 삭제된 계정의 이 Mac 자료만 사라지고 다른 계정의 자료는 그대로이고, 같은 메일로 다시 로그인할 수 없다.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';

const h = await createHarness({ prefix: 'ohabout-account-delete-', serverOptions: { accountDeletionEnabled: true, publicEmailDomains: ['example.invalid'] } });
const password = randomUUID();
const openClient = (name) => h.openClient(name, { fillMode: 'replace', firstLine: true });
// 실패했을 때 몇 번째 단계였는지 알 수 있게 단계마다 기록합니다.
let stepNo = 0;
let stepName = '';
const step = (name) => { stepNo += 1; stepName = name; console.log(`단계 ${stepNo}: ${name}`); };
const openAccountSettings = async (ui) => {
  await ui.clickCss('button.rail-me');
  await ui.click('설정…', '[role=menuitem]');
  await ui.has('.account-delete');
};

try {
  step('준비: 임시 서버와 두 창');
  await h.writeFakes();
  await h.startServer();
  const admin = await openClient('admin');
  const member = await openClient('member');
  step('가입과 승인');
  await h.signup(admin, 'admin@example.invalid', '점검 관리자', password);
  await h.onboarding(admin);
  await h.signup(member, 'member@example.invalid', '점검 팀원', password);
  await member.shows('h1', '승인을 기다리고');
  await admin.clickCss('button.rail-me');
  await admin.click('설정…', '[role=menuitem]');
  await admin.clickCss('.settings .set-tab:has(.count-badge)');
  await admin.click('승인', '.user-list button');
  await h.onboarding(member);
  await admin.click('앱으로 돌아가기', '.settings button');

  step('관리자 권한 인계 안내');
  // 서버 관리자가 한 명뿐이면 삭제하기 전에 권한을 먼저 넘기라고 안내하고 비밀번호를 묻지 않는다.
  await openAccountSettings(admin);
  await admin.click('계정 삭제', '.account-delete button');
  await admin.shows('[role=dialog]', '먼저 넘겨야 할 권한');
  await admin.shows('[role=dialog]', '서버 관리자');
  if (await admin.read(`!!document.querySelector('#account-delete-password')`)) throw new Error('넘길 권한이 있는데 비밀번호 칸이 보여요.');
  await admin.click('취소', '[role=dialog] button');
  await admin.click('앱으로 돌아가기', '.settings button');

  step('팀원 Mac 에 관리자 계정 추가(로그인 대기 60초)');
  // 팀원 Mac 에 관리자 계정도 로그인해 둔 뒤(다른 계정 추가) 팀원 계정으로 돌아옵니다. 삭제 뒤 관리자 계정으로 옮겨 가는지 보려는 준비예요.
  await member.clickCss('button.rail-me');
  await member.click('다른 계정 추가', '[role=menuitem]');
  await member.has('#email', 60000);
  await member.fill('#email', 'admin@example.invalid');
  await member.fill('#password', password);
  await member.click('로그인', 'form button');
  await member.has('button.rail-me[aria-label="점검 관리자 계정"]', 60000);
  // 다른 Mac 에서 처음 설정을 끝낸 계정이 이 Mac 에 처음 들어오면 '이 Mac에서 처음 열었어요'(에이전트·알림만) 처음 설정이 떠요.
  // 첫 단계가 환영이 아니라 [전부 나중에 하기]가 없어서(h.onboarding 은 못 씀) 닫고 그만둬요.
  for (let i = 0; i < 40 && !(await member.read(`!!document.querySelector('.ob-sheet')`)); i++) await delay(100);
  if (await member.read(`!!document.querySelector('.ob-sheet')`)) {
    await member.click('처음 설정 닫기', '.ob button');
    await member.click('그만두기', '.modal button');
    await member.gone('.ob-sheet');
  }
  await member.clickCss('button.rail-me');
  await member.click('member@example.invalid', '[role=menuitem]');
  await member.has('button.rail-me[aria-label="점검 팀원 계정"]', 60000);
  const ids = Object.fromEntries(['member', 'admin'].map((name) => [name, h.server.db.prepare('SELECT id FROM users WHERE email = ?').get(`${name}@example.invalid`).id]));
  const profile = join(h.root, 'member');
  const scopeDirs = (userId) => ['chats', 'search', 'trust', 'private', 'ai-files'].flatMap((dir) => {
    const base = join(profile, dir);
    if (!existsSync(base)) return [];
    return readdirSync(base).map((hash) => join(base, hash, String(userId))).filter(existsSync);
  });
  if (!scopeDirs(ids.member).length || !scopeDirs(ids.admin).length) throw new Error('삭제하기 전에 두 계정의 자료가 모두 있어야 해요.');

  step('틀린 비밀번호 거절');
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

  step('삭제와 다른 계정으로 전환·자료 정리(복원 대기 60초)');
  // 맞는 비밀번호로 삭제하면 이 Mac 에 남은 관리자 계정으로 바로 옮겨 가고, 삭제된 계정의 자료만 지워진다.
  await member.fill('#account-delete-password', password);
  await member.clickCss('#account-delete-confirm');
  await member.click('계정 영구 삭제', '[role=dialog] .btn.danger-solid');
  await member.has('button.rail-me[aria-label="점검 관리자 계정"]', 60000);
  await until(() => !scopeDirs(ids.member).length, '삭제된 계정의 이 Mac 자료 정리', 60000);
  if (!scopeDirs(ids.admin).length) throw new Error('다른 계정의 자료까지 지워졌어요.');
  // 관리자 계정은 이 Mac 에서 로그아웃하면 로그인 화면이 뜬다(삭제된 계정은 저장된 계정 목록에 남지 않는다).
  await member.clickCss('button.rail-me');
  await member.click('로그아웃', '[role=menuitem]');
  await member.click('로그아웃', '.modal.confirm button'); // 로그아웃 전에는 늘 확인 창이 떠요(electron/logoutAsk.mjs)
  await member.has('#email');
  if (await member.read(`[...document.querySelectorAll('.saved-account')].some((el) => el.innerText.includes('member@example.invalid'))`)) throw new Error('삭제된 계정이 저장된 계정 목록에 남았어요.');

  step('같은 메일 로그인 거절');
  // 같은 메일·비밀번호로 다시 로그인할 수 없다.
  await member.fill('#email', 'member@example.invalid');
  await member.fill('#password', password);
  await member.click('로그인', 'form button');
  await until(() => member.read(`!!document.querySelector('[role=alert]')`), '삭제된 계정의 로그인 거절');
  if (await member.read(`!!document.querySelector('button.rail-me')`)) throw new Error('삭제된 계정으로 로그인됐어요.');
  console.log('관리자 권한 인계 안내, 틀린 비밀번호 거절, Mac 에서 계정 삭제 뒤 다른 계정으로 전환, 삭제된 계정 범위 자료만 정리, 같은 메일 로그인 실패 확인');
} catch (error) {
  console.error(`실패한 단계: ${stepNo} (${stepName})`);
  throw error;
} finally {
  await h.cleanup();
}
