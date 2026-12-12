// macOS에서 npm run build 후 node scripts/smoke-onboarding.mjs로 실행한다.
// 실제 Electron 창과 임시 로컬 서버에서 처음 설정을 확인한다.
//   ① 새 계정 가입 → 처음 설정이 뜸 → 끝까지 → 홈 → 로그아웃·재로그인하면 안 뜸
//   ② 같은 계정을 새 프로필 폴더(= 새 Mac)로 로그인 → 이 Mac 에서 할 것(에이전트·알림)만 → 중간에 그만둠 → 앱을 다시 켜면 이어 하기 → 끝냄
//   ③ 서버에 onboarding 키가 없는 기존 계정(서버는 가입 때 키를 적으므로 키가 없으면 기존 계정) → 안 뜸 + 키가 저장됨
//   ④ 가입 승인을 기다리던 계정 → 승인 뒤 로그인하면 뜸
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, until } from './electronHarness.mjs';

// 회사 도메인이 생기면 가입 승인을 회사 관리자가 맡으므로, 이 점검의 메일 도메인은 회사 없는 공개 메일로 둡니다.
const h = await createHarness({ prefix: 'ohabout-onboarding-', serverOptions: { publicEmailDomains: ['example.invalid'] } });
const password = randomUUID();
const openClient = (name) => h.openClient(name, { fillMode: 'replace', firstLine: true });
const OWNER = 'owner@example.invalid';
const sheet = '.ob-sheet';
const next = (ui, text = '계속') => ui.click(text, '.ob-foot button', true);
const settingOf = (ui, key) => ui.read(`window.room.api('GET', '/api/me/settings').then((r) => JSON.stringify(r.settings[${JSON.stringify(key)}]?.value ?? null))`).then((v) => JSON.parse(v));
const stays = async (ui, selector, ms = 3500) => { // 이 시간 동안 그 요소가 한 번도 뜨지 않음
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ui.read(`!!document.querySelector(${JSON.stringify(selector)})`)) return false; await delay(150); }
  return true;
};
async function logout(ui) {
  await ui.clickCss('button.rail-me');
  await ui.click('로그아웃', '[role=menuitem]');
  await ui.click('로그아웃', '.modal.confirm button'); // 로그아웃 전에는 늘 확인 창이 떠요(electron/logoutAsk.mjs)
  await ui.has('#email');
}

try {
  await h.writeFakes();
  await h.startServer();

  // ① 새 계정: 가입하면 처음 설정이 뜨고, 끝까지 하면 홈, 다시 로그인하면 안 뜸
  const mac1 = await openClient('mac1');
  await h.signup(mac1, OWNER, '처음 사용자', password);
  await mac1.has(sheet, 30000);
  await mac1.shows('.ob-title', '환영해요');
  await next(mac1, '시작하기');
  await mac1.shows('.ob-title', '어떻게 보이고');
  await mac1.fill('#obName', '나주인');
  await mac1.fill('#obTitle', '백엔드');
  await next(mac1);
  await mac1.shows('.ob-title', '내 화면처럼');
  await mac1.click('초록', '.ob .sw');
  await until(async () => (await mac1.read(`window.room.getPrefs().then((p) => p.theme.accent)`)) === 'green', '고른 강조색이 바로 저장됨');
  await next(mac1);
  await mac1.shows('.ob-title', '이 Mac의 에이전트');
  await mac1.has('.ob-agtool', 40000); // 찾기가 끝나면 검색 칸이 보임
  await next(mac1);
  await mac1.shows('.ob-title', '내 봇을 준비');
  await mac1.fill('#obAlias', '점검봇');
  await next(mac1);
  await mac1.shows('.ob-title', '놓치지 않게');
  await next(mac1);
  await mac1.shows('.ob-title', '준비가 끝났어요');
  await mac1.shows('.ob-sumln', '나주인');
  await next(mac1, '시작하기');
  await mac1.gone(sheet);
  await mac1.has('.ob-check'); // 시작 목록
  // 계정에 저장됨: 프로필, 서버 설정 onboarding 이 끝남
  const me = JSON.parse(await mac1.read(`window.room.api('GET', '/api/me').then((r) => JSON.stringify({ name: r.user.name, title: r.user.title }))`));
  if (me.name !== '나주인' || me.title !== '백엔드') throw new Error(`프로필이 저장되지 않았어요: ${JSON.stringify(me)}`);
  await until(async () => (await settingOf(mac1, 'onboarding'))?.done === true, '서버 설정 onboarding 이 끝남');
  if ((await settingOf(mac1, 'onboarding')).profile !== true || (await settingOf(mac1, 'onboarding')).look !== true) throw new Error('프로필·화면 단계 표시가 저장되지 않았어요');
  const bot = JSON.parse(await mac1.read(`window.room.api('GET', '/api/me/bot').then((r) => JSON.stringify(r.bot))`));
  if (bot.alias !== '점검봇') throw new Error(`봇 별칭이 저장되지 않았어요: ${JSON.stringify(bot)}`);
  await mac1.click('시작 목록 닫기', '.ob-check button');
  await logout(mac1);
  await h.signin(mac1, OWNER, password);
  await mac1.has('button.rail-me');
  if (!(await stays(mac1, `${sheet}, .ob-resume`))) throw new Error('끝낸 계정이 같은 Mac 에서 다시 로그인했는데 처음 설정이 떴어요');
  console.log('① 새 계정: 처음 설정 → 홈 → 재로그인 안 뜸 확인');

  // ② 새 Mac(새 프로필 폴더): 이 Mac 에서 할 것만. 중간에 그만두면 이어 하기
  const mac2 = await openClient('mac2');
  await h.signin(mac2, OWNER, password);
  await mac2.has(sheet, 30000);
  await mac2.shows('.ob-eyebrow', '이 Mac에서 처음 열었어요');
  if ((await mac2.read(`document.querySelectorAll('.ob-prog button').length`)) !== 2) throw new Error('새 Mac 은 에이전트·알림 두 단계만이어야 해요');
  await mac2.has('.ob-agtool', 40000);
  await next(mac2);
  await mac2.shows('.ob-title', '놓치지 않게');
  await mac2.click('처음 설정 닫기', '.ob button');
  await mac2.click('그만두기', '.modal button');
  await mac2.gone(sheet);
  await mac2.has('.ob-resume');
  await mac2.stop();
  const mac2b = await openClient('mac2');
  await mac2b.has('.ob-resume', 30000); // 다시 켜면 이어 하기 카드
  await mac2b.shows('.ob-resume', '이어서 할까요');
  await mac2b.click('이어 하기', '.ob-resume button');
  await mac2b.has(sheet);
  await mac2b.shows('.ob-eyebrow', '이어서 할게요');
  await mac2b.shows('.ob-title', '놓치지 않게'); // 그만둔 단계에서 이어 함
  await next(mac2b);
  await mac2b.shows('.ob-title', '준비가 끝났어요');
  await next(mac2b, '시작하기');
  await mac2b.gone(sheet);
  if (await mac2b.read(`!!document.querySelector('.ob-check')`)) throw new Error('새 Mac 에서는 시작 목록이 뜨지 않아야 해요(계정 설정을 이미 끝냈음)');
  console.log('② 새 Mac: 에이전트·알림만 → 그만둠 → 재시작 이어 하기 → 끝 확인');

  // ③ 키가 없는 기존 계정: 서버의 onboarding 키만 지우고(처음 설정 기능이 생기기 전에 만든 계정처럼) 새 Mac 에서 로그인
  h.server.db.prepare(`DELETE FROM user_settings WHERE key = 'onboarding'`).run();
  const mac3 = await openClient('mac3');
  await h.signin(mac3, OWNER, password);
  await mac3.has('button.rail-me');
  if (!(await stays(mac3, `${sheet}, .ob-resume`, 5000))) throw new Error('이미 쓴 기존 계정에 처음 설정이 떴어요');
  await until(async () => (await settingOf(mac3, 'onboarding'))?.done === true, '키가 없던 기존 계정에 onboarding 키가 저장됨');
  console.log('③ 키 없는 기존 계정: 안 뜸 + 키 저장 확인');

  // ④ 가입 승인을 기다리던 계정: 승인 뒤 로그인하면 뜸
  const mac4 = await openClient('mac4');
  await h.signup(mac4, 'later@example.invalid', '나중 사용자', password);
  await mac4.shows('h1', '승인을 기다리고');
  await mac1.clickCss('button.rail-me');
  await mac1.click('설정…', '[role=menuitem]');
  await mac1.clickCss('.settings .set-tab:has(.badge.accent)');
  await mac1.click('승인', '.user-list button');
  await mac4.has(sheet, 40000);
  await mac4.shows('.ob-title', '환영해요');
  console.log('④ 승인 대기 계정: 승인 뒤 로그인하면 처음 설정이 뜸 확인');

  // 설정 › 앱 정보의 [처음 설정 다시 보기]
  await mac1.click('앱 정보', '.settings button');
  await mac1.click('처음 설정 다시 보기', '.settings button');
  await mac1.has(sheet);
  await mac1.click('처음 설정 닫기', '.ob button');
  await mac1.click('그만두기', '.modal button');
  await mac1.gone(sheet);
  console.log('설정 › 앱 정보 › 처음 설정 다시 보기 확인');
  console.log('처음 설정 smoke 통과');
} finally {
  await h.cleanup();
}
