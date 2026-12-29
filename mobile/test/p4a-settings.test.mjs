// P4-A 설정·계정(PHONE-FLOWS 2.9, 2.31~2.36): Mac 설정과 같은 항목·문구를 폰에 맞는 모양으로 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko, en } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('2.9 Mac 연결 안내: 설정 › 봇과 에이전트 맨 위 줄, 에이전트 탭의 Mac 시트에서도 들어감', () => {
  const guide = read('src/ui/SetupMac.jsx');
  // 무엇인지 · 내 Mac 목록(여러 대면 고르기) · 연결 방법 4단계 · 설치 안내 · Mac 없이 되는 것 · Mac 이 있어야 하는 것
  for (const k of ['mobile.mac.lead', 'mobile.mac.mine', 'mobile.mac.howTitle', 'mobile.mac.step1', 'mobile.mac.step4', 'mobile.mac.install', 'mobile.mac.withoutTitle', 'mobile.mac.needTitle']) assert.ok(guide.includes(`t('${k}'`), k);
  assert.match(guide, /remote\.pickMac\(m\.sid\)/);
  assert.match(guide, /window\.room\.openExternal\(`\$\{PUBLIC_SITE_ORIGIN\}\/install`\)/);
  assert.match(read('src/ui/routes.jsx'), /'settings\.mac': \(p, c\) => <MacGuidePage room=\{c\.room\} onBack=\{c\.back\} onHow=\{\(\) => c\.go\('settings\.mac\.how'\)\} \/>/);
  assert.match(read('src/ui/ListRoot.jsx'), /onMacGuide=\{\(\) => c\.go\('settings\.mac'\)\}/);
  // 에이전트 탭: Mac 줄을 누르면 여는 시트의 [Mac 연결 안내] 줄(B7)
  assert.match(read('src/ui/AiParts.jsx'), /onGuide \? <Section><NavRow icon="Laptop" title=\{t\('mobile\.mac\.guide'\)\} onClick=\{\(\) => \{ close\(\); onGuide\(\); \}\} \/><\/Section> : null\}/);
  // Mac 의 실제 설정 위치(설정 › 작업 공간 › 폰에서 작업 공간 사용)를 가리켜요
  assert.equal(ko('mobile.mac.step4Sub', { place: `${ko('settings.nav.rules')} › ${ko('settings.rules.remote')}` }), 'Mac 설정 › 작업 공간 › 폰에서 작업 공간 사용');
  assert.ok(ko('mobile.aiParts.macSetting').includes(ko('settings.nav.rules')));
  assert.ok(en('mobile.aiParts.macSetting').includes(en('settings.nav.rules')));
});

test('2.32 계정·2.7 처음 설정: Mac 처럼 프로필 사진 고르기·자르기·지우기, 저장 전 미리 보기', () => {
  const photo = read('src/ui/AccountPhoto.jsx');
  // Mac 과 같은 함수로 96×96 JPEG 로 잘라요
  assert.match(photo, /import \{ CROP_VIEW, clampCrop, cropArea, cropPhoto, fingerCrop, loadPhoto \} from '@app\/lib\/profiles\.js';/);
  assert.match(photo, /onApply\(cropPhoto\(img, cropArea\(pos\)\)\)/);
  assert.match(photo, /accept="image\/png,image\/jpeg,image\/webp"/);
  const me = read('src/ui/Me.jsx');
  assert.match(me, /\.\.\.\(photo !== undefined \? \{ photo \} : \{\}\)/);
  assert.match(me, /if \(sentPhoto\) putPhoto\(out\.user\.id, out\.user\.photoV, sentPhoto\);/);
  // 사진 고르기·지우기와 색은 얼굴을 누르면 나오는 시트에서
  assert.match(me, /onClick=\{\(\) => \{ setLook\(false\); setPhoto\(''\); \}\}>\{t\('account\.profile\.removePhoto'\)\}/);
  assert.match(me, /\{noName \? <p className="field-error" role="alert">\{t\('account\.profile\.nameRequired'\)\}<\/p> : null\}/);
  // 사진은 이제 폰에서도 바꿔요(예전 안내 "Mac 앱에서 바꿔요" 없앰)
  assert.doesNotMatch(ko('mobile.me.photoNote'), /Mac 앱의 설정에서/);
  const parts = read('src/ui/parts.jsx');
  assert.match(parts, /const src = photo === undefined \? stored : PHOTO\.test\(photo\) \? photo : '';/);
  const setup = read('src/ui/Setup.jsx');
  assert.match(setup, /\.\.\.\(photo !== undefined \? \{ photo \} : \{\}\)/);
  assert.match(read('src/ui/setupm.css'), /body:has\(\.m-setup\) \.sheet-back \{ z-index: 80; \}/);
});

// 2.33 폰 알림 › 시험 알림(등록됐을 때만 · 한 번 보내기 · 까닭)은 settings-push.test.mjs 가 화면을 눌러 봐요.

test('관리: 사용자 관리(앱 관리자·회사 관리자) · 개선 요청 · 신고 관리 줄과 화면이 Mac 과 같은 요청을 씀', () => {
  const me = read('src/ui/Me.jsx');
  assert.match(me, /\{user\.isAdmin \|\| orgAdmin \? <NavRow icon="People"[^\n]*onGo\('settings\.users'/);
  assert.match(me, /\{user\.isAdmin \? <NavRow icon="Chat"[^\n]*onGo\('settings\.feedbackAdmin'\)/);
  assert.match(me, /\{user\.isAdmin && user\.moderationReports === true \? <NavRow icon="Flag"[^\n]*onGo\('settings\.moderation'\)/);
  const admin = read('src/ui/OrgAdmin.jsx');
  for (const req of ["app('/api/admin/users')", "app('/api/admin/settings')", "'PATCH', '/api/admin/settings'", "`/api/admin/users/${u.id}`", "`/api/admin/users/${u.id}/reset-password`", 'APP_AUDIT', "'GET', feedbackPath(null, newOnly)", "`/api/feedback/${item.id}/issue`", "'PATCH', `/api/feedback/${item.id}`", "'DELETE', `/api/feedback/${item.id}`"]) assert.ok(admin.includes(req), req);
  // 위험한 동작은 확인 시트(Mac Confirm 과 같은 문구), 임시 비밀번호는 한 번만 보이는 시트
  for (const k of ['settings.users.askDisable', 'settings.users.askAdmin', 'settings.users.askReset', 'settings.users.askApprovalOff', 'settings.users.askOrgRevoke', 'ui.approveAllAsk', 'settings.users.tempDesc', 'chat.feedback.deleteAsk']) assert.ok(admin.includes(`t('${k}'`), k);
  const rb = read('src/ui/ReportsBlocks.jsx');
  assert.match(rb, /const path = admin \? '\/api\/admin\/reports' : '\/api\/reports';/);
  // 저장 요청은 두 앱이 함께 쓰는 lib/reports.js 가 보내요
  for (const src of [rb, read('../app/src/components/ReportHistory.jsx')]) assert.match(src, /await saveReview\(api, item, status, note, me\)/);
  assert.match(read('../app/src/lib/reports.js'), /sendReport\(api, item, 'PATCH', '', \{ status, version: item\.version, resolutionNote: note \}/);
  assert.match(rb, /reportMoved\(err\)/);
  const routes = read('src/ui/routes.jsx');
  for (const r of ['settings.users', 'settings.feedbackAdmin', 'settings.moderation', 'settings.feedback', 'settings.whatsNew']) assert.ok(routes.includes(`'${r}': (p, c) =>`), r);
});

test('2.31 차단 해제는 Mac 처럼 한 번 묻고, 2.33 의견 보내기는 Mac 과 같은 규칙·요청(글만)', () => {
  const rb = read('src/ui/ReportsBlocks.jsx');
  assert.match(rb, /title=\{asking \? t\('misc\.block\.askUnblock', \{ name: asking\.name \}\) : ''\}/);
  const app = read('src/ui/SettingsApp.jsx');
  assert.match(app, /feedbackProblem\(\{ kind, title, body \}\)/);
  assert.match(app, /room\.api\('POST', '\/api\/feedback', \{ kind, title: title\.trim\(\), body, appVersion: env\?\.appVersion \|\| '', os: env\?\.os \|\| '' \}\)/);
  assert.match(app, /room\.api\('POST', `\/api\/feedback\/\$\{r\.id\}\/submit`\)/);
  // 비밀번호 바꾸기도 로그인 화면처럼 세기·같음 표시
  assert.match(read('src/ui/Me.jsx'), /<Meter pw=\{next\} min=\{min \|\| 6\} email=\{room\.user\?\.email\} \/>/);
});
