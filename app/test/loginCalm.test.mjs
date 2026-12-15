// Mac 로그인·가입 화면 정리(2026-12 점검 Mac 로그인-가입): 연결 문제는 맨 위 안내 띠, 안내는 상자 없이 한 줄, 같은 일을 하는 단추는 하나
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const auth = readFileSync(new URL('../src/components/Auth.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/auth.css', import.meta.url), 'utf8');

test('연결 문제(offline·server_busy·not_room_server)는 폼 안 빨간 글·[다시 시도] 대신 맨 위 안내 띠 + ↻(같은 요청 다시)', () => {
  assert.match(auth, /const CONN_NOTE = \{ offline: 'nav\.app\.conn\.offline', server_busy: 'core\.conn\.busy', not_room_server: 'core\.conn\.notRoomServer' \};/);
  assert.match(auth, /<AppNotice notice=\{note\} onRefresh=\{onRetry\} icon=\{<Ico n="refresh" s=\{16\} \/>\} className="no-drag" \/>/);
  assert.match(auth, /note=\{connNote\} onRetry=\{\(\) => submit\(\{ preventDefault\(\) \{\} \}\)\}/);
  assert.equal((auth.match(/\{error && !connNote && <Err/g) || []).length, 2, '로그인·가입 폼과 인증번호 단계 모두');
  assert.doesNotMatch(auth, /au-retry|RETRYABLE|common\.retry/);
  assert.match(css, /\.auth\.au-shell > \.app-notice \{ position: absolute;[^}]*top: 8px; left: 96px;/);
});

test('로그인이 끝난 까닭 안내는 파란 상자 대신 제목 아래 흐린 한 단락(문장마다 줄 나눔 없음)', () => {
  assert.match(auth, /sub=\{signup \? '' : notice \|\| t\('auth\.login\.loginSub'\)\} flat=\{!signup && !!notice\}/);
  assert.doesNotMatch(auth, /<Note><Lines text=\{notice\} \/><\/Note>/);
});

test('저장된 계정 줄: 줄 전체가 단추, [바꾸기]·[다시 로그인] 글 단추 없음, × 는 마우스를 올릴 때만', () => {
  assert.doesNotMatch(auth, /au-pillbtn|auth\.saved\.(switch|relogin)\b/);
  assert.match(css, /\.au-accx \{[^}]*opacity: 0;[^}]*\} \.au-acc:hover \.au-accx, \.au-accx:focus-visible \{ opacity: 1; \}/);
  assert.doesNotMatch(css, /\.au-accx \{ opacity: \.75; \}/);
});

test('메일 재설정이 없는 서버: 안내 상자·큰 단추 대신 왼쪽 위 ‹ 로그인 하나 + 흐린 한 줄', () => {
  const block = auth.slice(auth.indexOf("if (mode === 'noRecovery')"), auth.indexOf('if (recovering)'));
  assert.match(block, /<button type="button" className="au-back" onClick=\{\(\) => switchMode\('login'\)\}><Ico n="back" s=\{14\} \/>\{t\('auth\.login\.login'\)\}<\/button>/);
  assert.match(block, /<Head title=\{t\('auth\.recovery\.title'\)\} sub=\{t\('auth\.login\.forgotNote'\)\} flat \/>/);
  assert.doesNotMatch(block, /au-full|<Note/);
});

test('가입: 인증번호 단계는 ‹ 가입 정보 하나로만 앞 단계로(아래 [이메일 바꾸기]·단추 아래 설명 없음)', () => {
  const block = auth.slice(auth.indexOf('{codeStep ? ('), auth.indexOf(') : (', auth.indexOf('{codeStep ? (')));
  assert.match(block, /className="au-back"/);
  assert.doesNotMatch(block, /auth\.changeEmail|au-hint/);
});

test('비밀번호 재설정: 기기 없음은 단추 아래 작은 링크, 새 기기 승인 기다림은 안내 상자 없이 [취소하고 로그인 화면으로] 하나', () => {
  const send = auth.slice(auth.indexOf('<form className="au-form" noValidate onSubmit={request}>'), auth.indexOf('</form>', auth.indexOf('onSubmit={request}')));
  assert.ok(send.indexOf('au-nodevice') > send.indexOf('<Go '), '링크는 단추 아래');
  assert.doesNotMatch(send, /className=\{`ck/);
  assert.match(auth, /device\.notice && device\.state !== 'waiting'/);
  assert.match(auth, /onClick=\{\(\) => \{ device\.clear\(\); setProblem\(''\); onBack\(\); \}\}>\{t\('auth\.recovery\.cancelToLogin'\)\}/);
  assert.match(auth, /\{!locked && <div className="au-foot">/);
});
