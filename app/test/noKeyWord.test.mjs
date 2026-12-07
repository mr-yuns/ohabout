// 화면 글에는 '열쇠'라는 낱말을 쓰지 않습니다(docs/glossary.md). 소스에서 주석을 걷어 낸 뒤 남은 문자열·JSX 글에 그 낱말이 없는지 봅니다.
// 코드 식별자는 영문이라, 주석을 뺀 뒤에 남는 한글은 모두 문자열이나 JSX 글입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const WORD = '열쇠';
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => readFileSync(at(p), 'utf8');
// 주석 빼기: /* */ 묶음(JSX 의 {/* */} 포함)과 // 뒤(주소의 :// 는 남김).
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const hits = (src, only = () => true) => noComments(src).split('\n').map((line, i) => (only(line) && line.includes(WORD) ? `${i + 1}: ${line.trim()}` : '')).filter(Boolean);
const walk = (dir) => readdirSync(at(dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : /\.(jsx?|mjs)$/.test(d.name) ? [join(dir, d.name)] : []));

test("화면 글: app/src 의 문자열·JSX 글과 확인 창 글(dialogText.mjs)에 '열쇠'가 없음", () => {
  const files = [...walk('src'), 'electron/dialogText.mjs'];
  assert.ok(files.length > 50);
  for (const f of files) assert.deepEqual(hits(read(f)), [], f);
});

// 릴리스 노트는 정식 1.1.0 부터 쓰고 그 전에는 비워 둡니다(whatsNew.test.mjs). 예전에는 "맨 위 구획이 있음"을 함께 봤지만,
// 빈 노트가 정상이 되어 머리 주석(작성 규칙·예시)을 포함한 파일 전체에 '열쇠'가 없는지만 봅니다.
test("릴리스 노트: 파일 전체(머리 주석·모든 구획)에 '열쇠'가 없음", () => {
  const md = read('src/whats-new.md');
  assert.ok(md.length > 0);
  assert.ok(!md.includes(WORD));
});

test("메인 프로세스·방 서버: 화면에 닿는 오류·확인 창 문구에 '열쇠'가 없음(앱 기록에만 남는 글은 빼고 봄)", () => {
  // 던지는 오류(IPC 가 그 문구를 화면에 돌려줌)와 그 문구를 담은 대문자 상수, 확인 창을 띄우는 줄만 봅니다.
  const shownLine = (line) => /\bthrow\b|\bfriendly\(|\bconfirmBox\(|\bHttpError\(|\bbadKeys\(|^\s*const [A-Z_]+ = ['`]|^const cannotOpen\b/.test(line) || /keyBytes\([^)]*, '|gcmOpen\(.*, '[^']*'\)/.test(line);
  const files = ['e2ee', 'keys', 'content', 'account', 'orchestrator', 'flowRunner', 'main', 'soloRunner', 'soloSessions', 'mentionIndex', 'mentionText', 'aiCommands', 'memoryFiles', 'rewind'].map((n) => `electron/${n}.mjs`);
  for (const f of [...files, '../server/src/server.js']) assert.deepEqual(hits(read(f), shownLine), [], f);
  // 검사가 실제로 그 줄들을 잡는지: 예전 문구를 넣어 보면 걸립니다.
  assert.equal(hits("const WAITING = '이 방의 열쇠를 아직 받지 못했어요.';\nappLog.warn('keys', '열쇠를 맞추지 못했어요'); // 열쇠\n", shownLine).length, 1);
});

// 폰 화면 글도 Mac 과 같은 말을 써요(docs/glossary.md: '열쇠' 대신 겪는 상태와 할 일만).
test("화면 글: 폰(mobile/src)의 문자열·JSX 글에도 '열쇠'가 없음", () => {
  const files = walk('../mobile/src');
  assert.ok(files.length > 20);
  for (const f of files) assert.deepEqual(hits(read(f)), [], f);
});

// ---------- 사용자에게 암호·개발 말을 보이지 않음(docs/glossary.md "사용자에게 쓰지 않는 암호 말")
// 사용자는 키·지문·번호·서명·암호문을 보지도 관리하지도 않습니다. 화면·알림·확인 창·서버 오류·메일·사이트 글에 이 말들이 없는지 봅니다.
// 앱 기록(appLog)·콘솔에만 남는 줄은 사용자에게 보이지 않으므로 뺍니다.
// 영어 글(영문 사이트 문서·영어 안내)에도 같은 말을 쓰지 않습니다: 코드 식별자(botIsolation 등)는 걸리지 않게 낱말 경계·띄어쓰기를 둔 모양만 봅니다.
const FORBIDDEN = [/열쇠/, /지문/, /본인 확인 번호/, /내 번호/, /암호문/, /서명/, /잠긴/, /격리/, /확인 번호/, /컨텍스트/, /풀 수 없/, /구성원 확인/, /복구/, /복구 증명/, /(개인|공개|서명|암호) 키/, /(^|[^가-힣])키가 /, /내 키/];
// 영어 낱말은 띄어쓰기가 있는 문자열 글(영어 안내 문장)에서만 봅니다(fingerprint·botIsolation 같은 코드 식별자는 걸리지 않게).
const FORBIDDEN_EN = [/(?<![-\w])isolation(?![-\w])/i, /(?<![-\w])fingerprints?(?![-\w])/i, /private keys?/i, /ciphertext/i, /safety number/i];
const sentences = (line) => (line.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`/g) || []).filter((t) => /\s/.test(t) && /[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(t));
const forbiddenWord = (line) => FORBIDDEN.some((re) => re.test(line)) || sentences(line).some((t) => FORBIDDEN_EN.some((re) => re.test(t)));
// 앱 기록(appLog)·콘솔에만 남는 로그 호출의 글: 호출 자체(괄호 한 겹 안까지)만 걷어 내고 같은 줄의 나머지(notify·toast·throw HttpError 등)는 그대로 봅니다.
const LOG_CALL = /(appLog\.\w+|console\.\w+|\blog\.(?:info|warn)|\bwarn)\((?:[^()]|\([^()]*\))*\)/g;
// E2eeError 중 화면 문장이 코드별로 따로 있는 것(PLAIN)의 둘째 글은 앱 기록(logDetail)에만 남는 원문입니다.
const LOGGED_E2EE = /E2eeError\('(?:bad_format|bad_key|decrypt_failed|swapped|key_mismatch|key_unlinked|trust_broken|trust_version|login_mismatch)', (?:[^()]|\([^()]*\))*\)/g;
const withoutLogCalls = (line) => line.replace(LOG_CALL, '').replace(LOGGED_E2EE, '');
// 예외(그룹 C): 연동·관리자 화면은 연결하는 쪽 서비스의 이름을 따라야 연결 작업을 할 수 있어서 남깁니다. 서버 운영자용 메시지(DB·백업·키 교체)도 사용자에게 가지 않습니다.
// 파일 → 그 파일에서 허용하는 줄(이 모양의 줄은 건너뜀). 아래 "허용 목록이 낡지 않았음"이 모든 항목이 실제로 쓰이는지 봅니다.
const SIGN = /서명|개인 키|비밀값/;
// 오류 문구 사전에서 허용하는 키: GitLab 웹훅 서명 토큰, GitHub 앱 개인 키(.pem), Jira 프로젝트 키
const ERRORS_KO = /^\s*(bad_secret|gh_app_check_failed|bad_private_key(_2)?|bad_project_3):/;
const ALLOW = {
  // 서비스 봇 연결 화면: GitHub 앱 개인 키(.pem), 웹훅 서명 비밀값·HMAC·X-Ohabout-Signature
  'src/components/ServiceBotGithub.jsx': /개인 키|PRIVATE KEY|svcGh\.(pemLabel|newKeyAria)/,
  // 사전으로 옮긴 서비스 봇 연결 글(GitHub 앱 개인 키(.pem)·웹훅 서명 비밀값)
  'core/i18n/ko/bots.mjs': /서명|개인 키|비밀값|Private keys/,
  '../server/src/i18n/ko/bots.mjs': /서명|개인 키|비밀값|Private keys/,
  // 서버 오류 문구 사전(GitHub 앱 개인 키(.pem)·GitLab 웹훅 서명 토큰·비밀값 안내)
  'core/i18n/ko/errors.mjs': ERRORS_KO,
  '../server/src/i18n/ko/errors.mjs': ERRORS_KO,
  // GitHub 앱 설정 화면의 낱말 Private key(.pem)는 GitHub 가 쓰는 이름 그대로
  'core/i18n/en/bots.mjs': /[Pp]rivate keys?/,
  '../server/src/i18n/en/bots.mjs': /[Pp]rivate keys?/,
  // 웹훅 서명 확인과 그 오류(받는 쪽이 보내는 서비스에 돌려주는 말)
  'core/hookPresets/verify.mjs': /서명/,
  '../server/src/hookPresets/verify.mjs': /서명/,
  '../server/src/svcTriggers.js': /서명/,
  '../server/src/connectors/github.js': /서명|개인 키/,
  '../server/src/connectors/gitlab.js': /서명/,
  '../server/src/connectors/jira.js': /서명|Jira 프로젝트 키/,
  '../server/src/connectors/slack.js': /서명/,
  // 비밀 값 가림 표시: 사용자의 글에서 찾은 SSH·RSA 개인 키를 가렸다고 알림
  'electron/secrets.mjs': /개인 키|지문/,
  'electron/secretText.mjs': /개인 키/,
  // 같은 알림의 영어 사전(main 영역): 가린 SSH·RSA private key 이름
  'core/i18n/ko/main.mjs': /개인 키/,
  '../server/src/i18n/ko/main.mjs': /개인 키/,
  'core/i18n/en/main.mjs': /private key/,
  '../server/src/i18n/en/main.mjs': /private key/,
  // 서버 운영자용 메시지: 서버를 켜거나 DB·백업·키 교체를 할 때 운영자에게만 보임
  '../server/src/db.js': /방 열쇠|열쇠 요청|서버 키|서명 열쇠|열쇠가 남아|종단간 암호화/,
  '../server/src/svcSeal.js': /공개 열쇠|비밀값 열쇠|열쇠 교체|열쇠 바꾸기|현재 열쇠|열쇠 파일|같은 시점의 열쇠|복구할 수 없/,
  '../server/src/offsiteBackup.js': /복구 키 파일/,
  '../server/src/accountDeletion.js': /서버 키/,
  '../server/src/recoverAccountDeletions.js': /서버 키/,
  '../server/src/push.js': /iOS 알림 키\(APNS_KEY_FILE\)/,
  '../server/src/server.js': /서비스 봇 비밀값 열쇠/,
};
const forbiddenHits = (file, src) => noComments(src).split('\n').map((l, i) => [l.replace(/(^|\s)--\s.*$/, ''), i]).map(([line, i]) => {
  const shown = withoutLogCalls(line);
  if (!forbiddenWord(shown)) return '';
  const allowed = ALLOW[file];
  return allowed && allowed.test(line) ? '' : `${i + 1}: ${line.trim().slice(0, 140)}`;
}).filter(Boolean);
const SCOPES = ['src', 'electron', 'core', '../mobile/src', '../server/src'];

test("사용자에게 보이는 글: 앱·Mac 메인·핵심·폰·서버에 열쇠·지문·서명·잠긴 값·격리·확인 번호·컨텍스트 같은 말이 없음(예외는 ALLOW)", () => {
  let n = 0;
  for (const scope of SCOPES) {
    for (const f of walk(scope)) {
      n += 1;
      assert.deepEqual(forbiddenHits(f, read(f)), [], f);
    }
  }
  assert.ok(n > 250);
});

test("허용 목록이 낡지 않았음: 모든 항목이 실제 파일의 금지어 줄에 쓰임", () => {
  for (const [f, allowed] of Object.entries(ALLOW)) {
    const lines = noComments(read(f)).split('\n').map((l) => withoutLogCalls(l.replace(/(^|\s)--\s.*$/, ''))).filter((l) => forbiddenWord(l));
    assert.ok(lines.some((l) => allowed.test(l)), `${f}: 허용 목록이 쓰이지 않아요`);
  }
});

test("금지어 검사가 실제로 잡음: 예전 문구를 넣어 보면 걸림", () => {
  for (const old of ['열쇠를 맞추는 중이에요', '잠긴 값의 모양이 맞지 않아요.', '내 서명 정보를 풀 수 없어요', '격리 실행', '이메일 확인 번호', '컨텍스트 42% 사용', '구성원 확인 요청', '본인 확인 번호']) {
    assert.equal(forbiddenHits('x.js', `const a = '${old}';`).length, 1, old);
  }
  assert.equal(forbiddenHits('x.js', "const a = '메시지를 열지 못했어요.'; appLog.warn('keys', '열쇠를 맞추지 못했어요');").length, 0);
  // 로그 호출이 있는 줄도 그 호출 밖의 글(알림·throw)은 봄, 영어 글과 '복구'도 봄
  assert.equal(forbiddenHits('x.js', "appLog.warn('keys', 'x'); notify('열쇠를 받지 못했어요');").length, 1);
  assert.equal(forbiddenHits('x.js', "throw new HttpError(400, 'bad', '지문이 달라요'); log.warn('a');").length, 1);
  assert.equal(forbiddenHits('x.js', "const t = 'Check the Isolation status list';").length, 1);
  assert.equal(forbiddenHits('x.js', "const t = 'Your fingerprint is shown';").length, 1);
  assert.equal(forbiddenHits('x.js', "const t = 'Paste your private key here';").length, 1);
  assert.equal(forbiddenHits('x.js', "const t = '계정을 복구해 주세요';").length, 1);
  assert.equal(forbiddenHits('x.js', "const key = 'botIsolation'; const cls = `set-row isolation-row ${a}`; const f = fingerprint;").length, 0);
});

test("암호 처리 오류가 화면에 닿아도 일반 문장: E2eeError 의 message 는 코드별 문장이고 원문은 logDetail(앱 기록)에만 있음", async () => {
  const { E2eeError } = await import('../core/e2ee.mjs');
  const { describeError } = await import('../electron/appLog.mjs');
  for (const code of ['bad_format', 'bad_key', 'decrypt_failed', 'swapped', 'key_mismatch', 'key_unlinked', 'trust_broken', 'trust_version', 'login_mismatch', 'bad_replacement_proof']) {
    const e = new E2eeError(code, 'sealed value has a bad shape');
    assert.deepEqual(FORBIDDEN.filter((re) => re.test(e.message)), [], code);
    assert.ok(/[가-힣]/.test(e.message), code);
    assert.equal(e.logDetail, 'sealed value has a bad shape');
    assert.equal(e.detail, undefined, '화면으로 가는 detail 칸(AI 오류 "자세히"·IPC)에 원문이 실리지 않음');
    assert.ok(describeError(e).includes('sealed value has a bad shape'), '앱 기록에는 원문이 남음');
  }
  // 메시지가 아닌 곳의 오류는 "메시지"라고 말하지 않고, 로그인 오류는 로그인 문장
  for (const code of ['bad_key', 'key_mismatch', 'key_unlinked', 'trust_broken', 'trust_version']) assert.ok(!new E2eeError(code, 'x').message.includes('메시지'), code);
  assert.equal(new E2eeError('login_mismatch', 'x').message, '로그인 정보를 확인하지 못했어요. 비밀번호를 다시 입력해 주세요.');
  // 사용자가 읽을 수 있게 쓴 문장은 그대로 둠
  assert.equal(new E2eeError('weak_password', '비밀번호가 너무 짧아요.').message, '비밀번호가 너무 짧아요.');
});
