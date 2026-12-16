// P4-A 처음 화면·로그인·가입·승인 대기·비밀번호 찾기·초대(PHONE-FLOWS 2.1~2.8): Mac 로그인 화면(app/src/components/Auth.jsx)과 같은 흐름을 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko, en } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const auth = read('src/ui/Auth.jsx');

test('2.1 연결 안 됨: Mac 연결 화면 문구, 시도 횟수, 세 번 넘으면 까닭 둘(인터넷 연결·서버 점검, 회사 VPN 없음), 로그아웃은 확인 시트', () => {
  assert.match(auth, /export function Offline\(\{ room, tries = 1, onRetry, onLogout, onError \}\)/);
  assert.match(auth, /const n = Math\.max\(1, tries\);[^\n]*\n\s*const off = n > 3;/);
  assert.match(auth, /t\('auth\.connect\.offTitle'\) : t\('auth\.connect\.connecting'\)/);
  for (const k of ['auth.connect.net', 'mobile.auth.netSub', 'auth.connect.maint', 'auth.connect.askAdmin']) assert.ok(auth.includes(`t('${k}'`), k);
  assert.doesNotMatch(auth, /vpn/i, '회사 VPN 까닭은 없어요(특정 망에서만 열리는 서버가 없음)');
  assert.equal((auth.slice(auth.indexOf('<ul className="m-why">'), auth.indexOf('</ul>', auth.indexOf('<ul className="m-why">'))).match(/<li>/g) || []).length, 2);
  assert.match(auth, /<ConfirmSheet open=\{askOut\}[^\n]*title=\{t\('mobile\.me\.logoutAsk'\)\}/);
  assert.match(read('src/ui/MobileApp.jsx'), /if \(r\.status === 'offline'\) \{ setOfflineTries\(\(n\) => n \+ 1\); setPhase\('offline'\); return; \}/);
  assert.equal(ko('mobile.auth.everyFew', { n: 2 }), '몇 초마다 다시 시도해요 · 2번째');
  assert.equal(en('mobile.auth.everyFew', { n: 2 }), 'Trying again every few seconds · attempt 2');
});

test('2.2 로그인 잠김: 서버가 알려 준 남은 시간 동안 단추가 m:ss 로 세고, 이메일을 바꾸거나 시간이 지나면 풀림', () => {
  assert.match(auth, /err\?\.code === 'locked' && Number\(err\.detail\?\.retryAfter\) > 0/);
  assert.match(auth, /if \(locked && \(!lockLeft \|\| email\.trim\(\)\.toLowerCase\(\) !== locked\.email\)\) setLocked\(null\);/);
  assert.match(auth, /disabled=\{busy \|\| !!locked\}>\{locked \? t\('auth\.login\.retryIn'/);
  assert.match(auth, /t\('auth\.login\.lockedTitle'\)[^\n]*t\('auth\.login\.lockedSub'\)/);
});

test('2.3 가입: 직함(선택, 30자)·비밀번호 세기·두 칸 같음 표시, 최소 길이 확인', () => {
  assert.match(auth, /room\.signup\(\{ email, name, title: title\.trim\(\), password/);
  assert.match(auth, /t\('auth\.login\.jobTitle'\)\}<small className="m-opt">\{t\('mobile\.auth\.optional'\)\}<\/small>/);
  assert.equal((auth.match(/<Meter pw=/g) || []).length, 3, '가입·임시 비밀번호·비밀번호 찾기');
  assert.equal((auth.match(/<Match a=/g) || []).length, 3);
  assert.ok((auth.match(/auth\.login\.pwMin/g) || []).length >= 3);
});

test('2.4 승인 대기: 서버가 확인한 승인자와 신청 → 메일 → 승인 → 시작 단계', () => {
  assert.match(auth, /t\('auth\.login\.stepPending'\)/);
  assert.match(auth, /<Steps items=\{steps\} \/>/);
  assert.match(auth, /approvalBy: err\.detail\?\.approvalBy|approvalBy/);
});

test('2.5 계정만 초기화: Mac 처럼 지워지는 것 셋을 보여 주고 확인 체크를 해야 [재설정]', () => {
  assert.match(auth, /if \(accountOnly && !confirmed && !device\.pending\) \{ setAcked\(false\); setAsk\(true\); return; \}/);
  for (const k of ['auth.recovery.askSignOut', 'auth.recovery.askMessages', 'auth.recovery.askRestore', 'auth.recovery.ack']) assert.ok(auth.includes(`t('${k}')`), k);
  assert.match(auth, /disabled=\{!acked\}/);
});

test('2.8 초대 링크를 받은 채 로그인 전이면 로그인·가입 화면에 초대 안내', () => {
  assert.equal((auth.match(/className="m-authinfo row m-invited"/g) || []).length, 2);
  assert.match(read('src/ui/MobileApp.jsx'), /invited=\{inviteState\.pending\}/);
  assert.ok(ko('mobile.auth.invited').includes('초대'));
  assert.doesNotMatch(en('mobile.auth.invited'), /[가-힣]/);
});
