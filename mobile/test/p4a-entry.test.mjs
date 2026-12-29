// P4-A 처음 화면·로그인·가입·승인 대기·비밀번호 찾기·초대(PHONE-FLOWS 2.1~2.8): Mac 로그인 화면(app/src/components/Auth.jsx)과 같은 흐름을 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko, en } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const auth = read('src/ui/Auth.jsx');

test('2.1 연결 안 됨: 연결 중이다가 세 번 넘으면 제목 하나로 알리고, 로그아웃은 확인 시트', () => {
  assert.match(auth, /export function Offline\(\{ tries = 1, onRetry, onLogout, onError \}\)/);
  assert.match(auth, /const off = tries > 3;/);
  assert.doesNotMatch(auth, /vpn/i, '회사 VPN 까닭은 없어요(특정 망에서만 열리는 서버가 없음)');
  assert.match(auth, /<ConfirmSheet open=\{askOut\}[^\n]*title=\{t\('mobile\.me\.logoutAsk'\)\}/);
  assert.match(read('src/ui/MobileApp.jsx'), /if \(r\.status === 'offline'\) \{ setOfflineTries\(\(n\) => n \+ 1\); setPhase\('offline'\); return; \}/);
});

test('2.2 로그인 잠김: 서버가 알려 준 남은 시간 동안 단추가 m:ss 로 세고, 이메일을 바꾸거나 시간이 지나면 풀림', () => {
  assert.match(auth, /err\?\.code === 'locked' && Number\(err\.detail\?\.retryAfter\) > 0/);
  assert.match(auth, /if \(locked && \(!lockLeft \|\| email\.trim\(\)\.toLowerCase\(\) !== locked\.email\)\) setLocked\(null\);/);
  assert.match(auth, /disabled=\{busy \|\| !!locked\}>\{t\('auth\.login\.login'\)\}/, 'DP-112: 꺼진 단추에는 시간을 적지 않아요');
  assert.match(auth, /t\('auth\.login\.lockedTitle'\)[^\n]*role="timer"[^\n]*t\('auth\.login\.retryIn'/, 'DP-112: 남은 시간은 상자 둘째 줄');
});

test('2.3 가입: 직함(선택, 30자)·비밀번호 세기·두 칸 같음 표시, 최소 길이 확인', () => {
  assert.match(auth, /room\.signup\(\{ email, name, title: title\.trim\(\), password/);
  assert.match(auth, /t\('auth\.login\.jobTitle'\)\} <small className="m-opt">\{t\('ui\.optional'\)\}<\/small>/);
  assert.equal((auth.match(/<Meter pw=/g) || []).length, 3, '가입·임시 비밀번호·비밀번호 찾기');
  assert.equal((auth.match(/<Match a=/g) || []).length, 2, '비밀번호 찾기는 한 번만 적고 눈으로 확인해요');
  assert.ok((auth.match(/auth\.login\.pwMin/g) || []).length >= 2);
});

test('2.4 승인 대기: 서버가 확인한 승인자만 말하고, 지난 일은 단계로 늘어놓지 않아요', () => {
  assert.match(auth, /approvalBy: err\.detail\?\.approvalBy/);
  assert.doesNotMatch(auth, /<Steps|auth\.login\.step(Pending|Applied|Email|Who|Start)/);
});
test('2.5 계정만 초기화: Mac 처럼 잃는 것을 한 단락으로 알리고 확인 체크를 해야 [재설정]', () => {
  // 승인은 받았지만 내 메모·봇 기억이 함께 오지 않은 때도 같은 창으로 먼저 알려요(QA MR-07).
  for (const k of ['auth.recovery.bareTitle', 'auth.recovery.ack']) assert.ok(auth.includes(`'${k}'`) && ko(k) && en(k), k);
  // 임시 비밀번호로 들어온 사람에게도 누르기 전에 알려요(QA PA7-30).
  assert.equal(auth.split("'auth.login.resetLost'").length - 1, 2);
  assert.match(auth, /danger disabled=\{!acked\} onConfirm=\{r\.sure\}/);
});

test('2.8 초대 링크를 받은 채 로그인 전이면 로그인·가입 화면에 초대 안내', () => {
  assert.equal((auth.match(/className="m-authinfo row m-invited"/g) || []).length, 2);
  assert.match(read('src/ui/MobileApp.jsx'), /invited=\{inviteState\.pending && inviteState\.problem !== 'ended'\} onInvited=\{invite\.promise\}/);
  assert.ok(ko('mobile.auth.invited').includes('초대'));
  assert.doesNotMatch(en('mobile.auth.invited'), /[가-힣]/);
});
