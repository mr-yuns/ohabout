// 로그인 전 화면(가입·로그인·비밀번호 재설정·복구)의 키보드·상태 막대·Return·오류·선택 표시(시뮬레이터 점검 S1~S6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { backdropOf, TOP_BACKDROP_PX } from '../src/ui/topBackdrop.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const auth = read('../src/ui/Auth.jsx');
const css = read('../src/ui/authm.css');
const keyboard = read('../src/ui/keyboard.js');

test('S1: 키보드가 떠 있으면 화면이 키보드 위에서 끝나 끝까지 스크롤되고, 키보드 뒤는 같은 바탕', () => {
  assert.match(css, /html\.kb \.m-auth \{ bottom: var\(--kb, 0px\); padding-bottom: 16px; \}/);
  assert.doesNotMatch(css, /html\.kb \.m-auth \{ padding-bottom: calc\([^)]*var\(--kb/, '아래 여백으로 늘리던 옛 방식은 없음');
  assert.match(css, /html\.kb \.m-auth::after \{[^}]*position: fixed;[^}]*height: var\(--kb, 0px\);[^}]*background: var\(--tray\);/);
  // 다음 칸으로 가면 keyboard.js 가 보이는 자리로 끌어옴(대화 화면이 아닌 곳의 reveal)
  assert.match(keyboard, /const onFocusIn = \(\) => \{\n    byHand = false;[\s\S]*?\n    if \(height\) revealLater\(60\);\n  \};/);
});

test('S2: 키보드가 내려가면 키보드를 올리기 전 스크롤 자리로 돌아감(data-kb-restore)', () => {
  assert.match(auth, /<main ref=\{ref\} className="m-auth" data-kb-restore>/);
  assert.match(keyboard, /if \(from === 0\) \{ screen = [^;]+; keep\(\); \}/);
  assert.match(keyboard, /if \(to === 0\) \{ screen = null; restoreScroll\(\); giveBack\(\); \}/);
  assert.match(keyboard, /closest\?\.\('\[data-kb-restore\]'\)/);
  for (const f of ['Setup.jsx', 'OrgHome.jsx']) assert.match(read(`../src/ui/${f}`), /data-kb-restore/, f);
});

test('S3: 상태 막대 자리에 탭 머리줄과 같은 판·선이 스크롤한 만큼 짙어짐', () => {
  assert.match(css, /\.m-auth::before \{[^}]*position: sticky; top: calc\(-8px - var\(--top\)\);[^}]*height: var\(--top\);[^}]*background: var\(--glass-strong-solid\); border-bottom: \.5px solid var\(--sep\); opacity: var\(--collapse, 0\);/);
  assert.match(read('../src/mobile.css'), /\.tab-top::before \{[^}]*background: var\(--glass-strong-solid\); border-bottom: \.5px solid var\(--sep\); opacity: var\(--collapse\);/, '탭 머리줄과 같은 판');
  assert.match(auth, /useTopBackdrop\(ref\);/);
  assert.equal(backdropOf(0), 0);
  assert.equal(backdropOf(TOP_BACKDROP_PX / 2), 0.5);
  assert.equal(backdropOf(400), 1);
  assert.equal(backdropOf(-20), 0, '위로 당겨 튕길 때');
});

test('S4: 마지막 칸 전에는 Return 이 다음 칸(enterKeyHint next), 마지막 칸만 제출(go)', () => {
  const forms = auth.match(/<form\b[^>]*>/g);
  assert.equal(forms.length, 9); // 재설정의 걸음마다 하나씩
  for (const f of forms) assert.match(f, /onKeyDown=\{enterToNext\}/);
  // 가입: 이메일·이름·직함·비밀번호는 next, 비밀번호 확인은 go
  const signup = auth.slice(auth.indexOf('function Signup('), auth.indexOf('export function Reset('));
  const hints = [...signup.matchAll(/enterKeyHint="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(hints, ['next', 'next', 'next', 'next', 'go']);
  const reset = auth.slice(auth.indexOf('export function Reset('), auth.indexOf('function Recovery('));
  assert.deepEqual([...reset.matchAll(/enterKeyHint="(\w+)"/g)].map((m) => m[1]), ['next', 'next', 'next', 'go']);
});

test('S5: 칸을 고치면 그 칸 오류를 지움(가입·로그인·재설정·복구)', () => {
  const signup = auth.slice(auth.indexOf('function Signup('), auth.indexOf('export function Reset('));
  for (const setter of ['setName', 'setTitle', 'setPassword', 'setAgain']) assert.match(signup, new RegExp(`${setter}\\(e\\.target\\.value\\); setProblem\\(''\\);`), setter);
  assert.match(auth, /const edited = \(\) => \{ if \(problem\) setProblem\(''\); if \(bad\) setBad\(false\); \};/);
  assert.match(auth, /setEmail\(e\.target\.value\); edited\(\);/);
  assert.match(auth, /setPassword\(e\.target\.value\); edited\(\);/);
  const recovery = auth.slice(auth.indexOf('function Recovery('));
  assert.match(recovery, /r\.setPassword\(e\.target\.value\)/);
  assert.match(read('../../app/src/lib/useRecovery.js'), /setPassword: \(v\) => \{ setPassword\(v\); clean\(\); \}/);
});

test('S6: 선택 칸 표시는 앱 공용 "(선택)"(ui.optional) 하나', () => {
  assert.match(auth, /\{t\('auth\.login\.jobTitle'\)\} <small className="m-opt">\{t\('ui\.optional'\)\}<\/small>/);
  assert.doesNotMatch(auth, /mobile\.auth\.optional/);
});
