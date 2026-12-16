// 결정 D9(폰): 가입 신청과 사람은 설정 › 사용자 관리 한 곳, 설정 › 회사는 회사 전체 설정만(앱 관리자에게는 회사 목록 보기만)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

test('사용자 관리: 앱 관리자·회사 관리자가 받은 가입 신청을 한 목록으로, 회사 신청은 회사 경로로 승인·거절', () => {
  const s = read('ui/OrgAdmin.jsx');
  assert.match(s, /const requests = signupRequests\(app \? all : \[\], company \? orgList \|\| \[\] : \[\]\);/);
  assert.match(s, /room\.api\('PATCH', `\/api\/org\/users\/\$\{u\.id\}`, \{ status: approve \? 'active' : 'rejected' \}\)/);
  assert.match(s, /room\.api\('POST', `\/api\/admin\/users\/\$\{u\.id\}`, \{ status: approve \? 'active' : 'disabled' \}\)/);
  assert.match(s, /\{u\.byOrg \? <p className="ua-note">\{t\('settings\.users\.orgApproves'\)\}<\/p> : \(/);
  // 회사 가입 방식도 여기(대표만 고르고, 다른 관리자는 값만)
  assert.match(s, /room\.api\('PATCH', '\/api\/org\/settings', \{ autoApprove: auto \}\)/);
  // 사용 중인 사람 줄은 ⋯ 없이 줄 전체를 눌러 시트
  assert.doesNotMatch(s, /Icon\.More|ua-more/);
});

test('회사: 가입 신청·가입 방식·사람 묶음이 없고, 앱 관리자에게는 회사 목록(도메인 · 구성원 수) 보기만', () => {
  const me = read('ui/Me.jsx');
  const page = me.slice(me.indexOf('export function OrgPage('), me.indexOf('function InfoRow('));
  assert.doesNotMatch(page, /\/api\/org\/pending|autoApprove|org-pending|setSubAdmin|setHidden|\/scope`/);
  assert.match(page, /appAdmin \? room\.api\('GET', '\/api\/admin\/users'\) : null/);
  assert.match(page, /setCompanies\(companiesOf\(u\.users \|\| \[\]\)\)/);
  assert.match(page, /data-company=\{c\.domain\}/);
  // 가입 신청이 있으면 도메인 아래 대기 수, 목록 아래에 이메일 도메인으로 묶은 대략적인 수라는 안내
  assert.match(page, /\{c\.pending \? <span className="nav-sub">\{t\('settings\.users\.waiting', \{ n: c\.pending \}\)\}<\/span> : null\}/);
  assert.match(page, /footer=\{companies\.length \? t\('settings\.org\.companiesNote'\) : null\}/);
});

test('설정 목록·알림 화면: 사용자 관리 줄은 앱 관리자와 회사 관리자, 배지는 두 대기 수의 합. 알림의 관리 줄도 사용자 관리로', () => {
  const me = read('ui/Me.jsx');
  assert.match(me, /\{user\.isAdmin \|\| orgAdmin \? <NavRow icon="People"/);
  assert.match(read('ui/Activity.jsx'), /onClick=\{\(\) => c\.go\('settings\.users'\)\}/);
  assert.match(me, /const PHONE_HANDOFF_PLACE = \{ users: 'settings\.users' \};/);
});
