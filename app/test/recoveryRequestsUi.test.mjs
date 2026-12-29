import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const settings = readKoSource(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');

test('설정의 새 기기 로그인 요청은 띠·알림과 같은 창을 열기만 해요(두 앱)', () => {
  assert.match(settings, /새 기기 로그인 요청/);
  assert.match(settings, /keyReplacementRequests/);
  assert.match(settings, /keyReplacementShow\(requestId\)/);
  assert.doesNotMatch(settings, /keyReplacementAnswer|fingerprint/);
  const phone = readFileSync(new URL('../../mobile/src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(phone, /room\.deviceAsk\.show\(r\.requestId\)/);
  assert.doesNotMatch(phone, /approveKeyReplacement|rejectKeyReplacement/);
});

test('승인은 메인이 정한 물음에 주 창에서 사람이 방금 누른 것만 받고, 서명은 메인의 열쇠로 해요', () => {
  assert.match(preload, /keyReplacementShow: \(requestId, auto = false\) => call\('keys:replacementShow', requestId, auto\)/);
  assert.doesNotMatch(preload + main, /keys:replacement(Approve|Reject)/, '물음을 거치지 않고 승인·거절하는 통로는 없어요');
  const answer = main.slice(main.indexOf("handle('keys:replacementAnswer'"), main.indexOf("handle('keys:waiting'"));
  assert.match(answer, /if \(sender !== win\?\.webContents\) throw/);
  assert.match(answer, /if \(action === 'approve' \|\| action === 'anyway'\) \{\n\s+const may = await mayApprove\(\{\n\s+pressedAt: devicePress\.get\(sender\) \|\| 0, shownAt: deviceAsk\.shownAt,[\s\S]{0,200}if \(may === 'no'\) throw[^\n]*\n\s+if \(may === 'cancel'\) return false;/, '어떤 입력이 누름인지는 devicePress.test.mjs');
  assert.match(answer, /\}, \{ sender: true \}\);/);
  // 서명은 core/deviceApproval.mjs 가 메인의 열쇠로(app/test/keyCarry.test.mjs). 그사이 계정이 바뀌었으면 멈춰요
  assert.match(main, /approve: \(requestId, \{ partial \}\) => \{[\s\S]{0,300}accountChangedSignRequest[\s\S]{0,120}deviceApproval\.approve\(requestId, \{ check, partial \}\)/);
  assert.match(main, /reject: \(requestId, password\) => deviceApproval\.reject\(requestId, \{ email: orchestrator\.me\.email, password \}\)/);
  assert.match(main, /function forgetLocal\(\) \{\n\s+deviceAsk\.clear\(\);/, '로그아웃하면 묻던 창도 거둬요');
});

test('새 기기 로그인 요청의 기기 이름은 새 기기가 알려 준 값이라는 것을 드러내요(감사 P1-1, 설정과 묻는 창)', () => {
  assert.match(settings, /row\(r, r\.device && '새 기기가 알려 준 이름'/);
  assert.match(readFileSync(new URL('../src/components/DeviceAskBody.jsx', import.meta.url), 'utf8'), /const notes = \[name && t\(`\$\{K\}reportedBy`\), ago\]/);
});

test('이 Mac 이름(바꾼 이름)은 로그아웃·계정 바뀜 때 잊고, 옛 계정의 늦은 답은 버려요(감사 참고7)', () => {
  assert.match(main, /const forgetMacLabel = \(\) => \{ macLabelGen \+= 1; macLabel = ''; \};/);
  assert.match(main, /if \(gen === macLabelGen\) macLabel = /);
  assert.match(main, /remoteAi\.reset\(\);\n\s+forgetMacLabel\(\);/, 'endSession(로그아웃·세워 두기·만료)');
  assert.match(main, /forgetMacLabel\(\); \/\/ 새 계정의 이름은 연결되면 다시 읽어요/, 'startSession(계정 바뀜)');
});

test('로그인·재설정·복구 마침에 이 설치의 번호를 실어요(바꾼 기기 이름 이어받기, 감사 P2-2)', () => {
  // 서버 주소(origin)마다 따로 만든 번호(감사 참고 B): 지금 서버 주소로 account.installTag 를 부르고 installTags 에 둬요
  assert.match(main, /const installTagNow = \(\) => account\.installTag\(.*store\.set\('installTags', \{ \.\.\.installTags\(\), \[origin\]: tag \}\), store\.get\('serverUrl'\)\);/);
  assert.doesNotMatch(main, /store\.(get|set)\('installTag'[,)]/, '옛 단일 번호는 쓰지 않음');
  assert.match(main, /const INSTALL_PATHS = new Set\(\['\/api\/login', '\/api\/password\/reset-finish', '\/api\/password\/recovery\/finish'\]\);/);
  assert.match(main, /install: installTagNow\(\), ends: endsHere\(store\.get\('serverUrl'\)\) \}/, '이 Mac 의 옛 로그인도 함께 알려, 기기 목록에서 이 Mac 의 줄만 사라지게');
  assert.match(main, /const authApi = \(method, path, body\) => conn\.api\(method, path, withInstall\(path, body\)\);/);
  assert.match(main, /return recovery\.api\(method, path, withInstall\(path, body\)\);/);
});

test('설치 번호는 서버 주소(origin)마다 따로 만들고 같은 서버에는 같은 번호를 돌려줘요(감사 참고 B)', async () => {
  const { installTag, INSTALL_TAG_RE } = await import('../core/account.mjs');
  const saved = new Map();
  const tag = (url) => installTag((o) => saved.get(o), (o, v) => saved.set(o, v), url);
  const a = tag('https://a.example.com/api');
  assert.match(a, INSTALL_TAG_RE);
  assert.equal(tag('https://a.example.com'), a, '같은 origin 은 같은 번호(경로는 보지 않음)');
  const b = tag('https://b.example.com');
  const port = tag('https://a.example.com:8443');
  assert.notEqual(b, a);
  assert.notEqual(port, a, '포트가 다르면 다른 서버');
  assert.deepEqual([...saved.keys()], ['https://a.example.com', 'https://b.example.com', 'https://a.example.com:8443']);
  saved.set('https://c.example.com', 'short');
  assert.match(tag('https://c.example.com'), INSTALL_TAG_RE, '모양이 틀린 값은 새로 만듦');
});

test('새 기기 요청을 거절하면 두 앱 모두 메일 비밀번호를 바꾸라는 안내를 남기고, 새 기기에서는 못 쓰게 된 인증번호를 비운다(QA PA7-04)', () => {
  // 거절한 뒤의 한 문장은 두 앱이 함께 쓰는 물음의 내용에 있어요(deviceAskUi.test.mjs, 폰 home-review.test.mjs)
  assert.match(readFileSync(new URL('../src/components/DeviceAskBody.jsx', import.meta.url), 'utf8'), /ask\.state === 'declined' && <p>\{t\(`\$\{K\}advice`\)\}/);
  assert.match(readFileSync(new URL('../core/i18n/ko/settings.mjs', import.meta.url), 'utf8'), /advice: '내가 한 일이 아니면 이메일 비밀번호를 바꿔 주세요\.'/);
  // 새 기기는 번호를 다시 받아야 하고, 그때 칸이 비어요(homeReview.test.mjs 의 결정 60)
  assert.match(readFileSync(new URL('../src/lib/useRecovery.js', import.meta.url), 'utf8'), /const opened = \(address\) => \{[^}]*setCode\(''\);/);
});

test('관리자가 비밀번호를 재설정하면 무엇을 다시 볼 수 없는지 확인 창·임시 비밀번호 창·새 비밀번호 화면이 두 앱 모두에서 알려요(QA PA7-30)', () => {
  const at = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  for (const p of ['app/src/dialogs/Settings.jsx', 'mobile/src/ui/OrgAdmin.jsx']) {
    const s = at(p);
    assert.match(s, /settings\.users\.askResetNote/, p);
    assert.match(s, /confirm(?:Label)?: t\('settings\.users\.reset'\), title:/, `${p}: 이름이 한글이어도 영어 화면의 단추가 Confirm 이 되지 않게`);
    const temp = s.slice(s.indexOf("'settings.users.tempDesc'"), s.indexOf("'settings.users.tempDone'") + 1000);
    assert.match(temp, /t\('settings\.users\.tempLost', \{ (?:name: temp\.u\.name, )?code: temp\.code \}\)/, p);
    assert.match(s, /code: r\.codeBy \}\)/, p); // 새 비밀번호를 정할 때 넣을 인증번호를 어디서 받는지
  }
  for (const p of ['app/src/components/Auth.jsx', 'mobile/src/ui/Auth.jsx']) assert.match(at(p), /'auth\.login\.resetLost'\)/, p);
});

test('임시 비밀번호 창은 인증번호를 어디서 받는지 알리고, 옛 서버면 번호 이야기를 하지 않아요', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const ko = createI18n('ko').t, en = createI18n('en').t;
  const say = (t, code) => t('settings.users.tempLost', { code });
  assert.equal(say(ko, 'mail'), '이메일 인증번호도 필요해요.');
  assert.match(say(ko, 'operator'), /서버를 운영하는 사람에게 받은 인증번호도/);
  assert.doesNotMatch(say(ko, undefined), /인증번호/);
  assert.match(say(en, 'mail'), /verification code sent to their email/);
  // 되돌릴 수 없는 일을 하기 전에 두 문장 안에서. 서버는 그 사람에게 로그인된 기기가 있는지 관리자에게 알려 주지 않으므로(D-20) 기기 이야기는 하지 않아요
  assert.equal(ko('settings.users.askResetNote'), '모든 기기에서 로그아웃돼요. 메모와 봇 기억, 설정의 내 방식, 서비스 봇의 지시문, 혼자 쓰던 채널의 이전 메시지는 다시 볼 수 없어요.');
  assert.equal(en('settings.users.askResetNote'), "They'll be signed out on all devices. They'll permanently lose their notes, bot memory, way of working in Settings, service bot instructions, and earlier messages in channels they used alone.");
  // 잃는 것은 누르기 전의 확인 창에서만 말해요. 본인이 재설정할 때의 글(auth.login.resetLost)과 같은 네 가지예요
  const lost = [[ko, ['메모와 봇 기억', '설정의 내 방식', '서비스 봇의 지시문', '혼자 쓰던 채널의 이전 메시지']], [en, ['notes, bot memory', 'way of working in Settings', 'service bot instructions', 'earlier messages in channels']]];
  for (const [t, words] of lost) for (const w of words) {
    assert.ok(t('auth.login.resetLost').includes(w), w);
    assert.ok(t('settings.users.askResetNote', { name: 'A' }).includes(w), w);
    assert.ok(!(say(t, 'mail') + t('settings.users.tempDesc')).includes(w), w);
  }
  assert.match(ko('settings.users.askResetNote', { name: 'A' }), /^모든 기기에서 로그아웃돼요\./);
  for (const t of [ko, en]) for (const code of ['mail', 'operator', undefined]) assert.doesNotMatch(say(t, code) + t('settings.users.askResetNote', { name: 'A' }), /승인하면|approves/);
});
