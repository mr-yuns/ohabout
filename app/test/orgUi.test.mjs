// 회사(조직) 화면: 가입 메일 인증번호, 승인 대기 안내(관리자·회사 관리자·회사 관리자 후보), 설정 › 회사 탭, 사용자 관리의 회사 표시와
// 회사 관리자 지정, 설정 › AI 의 "연결한 모델"(회사 공용·내가 추가), 회사 가입 승인 대기 알림·배지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';
import * as account from '../electron/account.mjs';
import { KDF_MIN_N } from '../electron/e2ee.mjs';
import { domainOf, hasOrg, isPublicDomain, signupCodeError, waitingText } from '../src/lib/org.js';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('회사 도메인: @ 뒤 전체(소문자), 공개 메일 도메인에는 회사가 없음', () => {
  assert.equal(domainOf(' Me@Sub.Example.COM '), 'sub.example.com');
  assert.equal(domainOf('nope'), '');
  assert.equal(isPublicDomain('gmail.com'), true);
  assert.equal(isPublicDomain('example.com'), false);
  assert.equal(hasOrg({ domain: 'example.com', isPublic: false }), true);
  assert.equal(hasOrg({ domain: 'gmail.com', isPublic: true }), false);
  assert.equal(hasOrg(null), false);
  assert.equal(hasOrg(undefined), false);
});

test('승인 대기 안내: 승인하는 사람(관리자·회사 관리자)과 회사 관리자 후보를 밝힘', () => {
  assert.equal(waitingText({ approvalBy: 'app', email: 'a@example.com' }), '관리자가 승인하면 바로 들어가요.');
  assert.equal(waitingText({ approvalBy: 'org', email: 'a@example.com' }), '회사 관리자가 승인하면 바로 들어가요.');
  assert.equal(waitingText({ approvalBy: 'app', orgAdminCandidate: true, email: 'a@Example.com' }), '관리자가 승인하면 바로 들어가요.\n승인되면 example.com의 회사 관리자가 돼요.');
  assert.equal(waitingText({}), '관리자가 승인하면 바로 들어가요.');
});

test('인증번호 오류: 틀리면 남은 횟수, 다 쓰면 다시 받기, 너무 자주 받으면(429) 기다리라는 안내', () => {
  assert.equal(signupCodeError({ code: 'bad_code', detail: { left: 3 } }), '인증번호가 맞지 않아요. 3번 더 입력할 수 있어요.');
  assert.match(signupCodeError({ code: 'bad_code', detail: { left: 0 } }), /다시 받아/);
  assert.match(signupCodeError({ code: 'bad_code' }), /다시 받아/);
  assert.match(signupCodeError({ code: 'too_many_codes', message: '많음' }), /너무 자주/);
  assert.equal(signupCodeError({ code: 'offline', message: '연결할 수 없어요.' }), '연결할 수 없어요.');
});

test('가입 요청: 인증번호가 있으면 code 를 함께 싣고, 없으면 싣지 않음(메일 확인을 끈 서버)', async () => {
  const sent = [];
  const api = async (method, path, body) => { sent.push({ method, path, body }); return { user: { status: 'pending', approvalBy: 'org' } }; };
  await account.signup(api, { email: 'me@example.com', name: '나', title: '', password: 'pass-word-1', code: '123456' }, { N: KDF_MIN_N });
  await account.signup(api, { email: 'me@example.com', name: '나', title: '', password: 'pass-word-1' }, { N: KDF_MIN_N });
  assert.equal(sent[0].path, '/api/signup');
  assert.equal(sent[0].body.code, '123456');
  assert.equal('code' in sent[1].body, false);
  assert.ok(!JSON.stringify(sent).includes('pass-word-1'), '비밀번호는 보내지 않음');
  const main = read('electron/main.mjs');
  assert.match(main, /handle\('auth:signupCode', async \(email\) => conn\.api\('POST', '\/api\/signup\/code', \{ email: cleanText\(email, 320, 'email'\) \}\)\);/);
  assert.match(main, /if \(!\/\^\\d\{6\}\$\/\.test\(code\)\) throw/);
});

test('가입 화면: signupCode 면 "인증번호 받기"·번호 칸, 다시 받기 대기 시간, 승인 대기 안내를 approvalBy 에 맞춤', () => {
  const auth = read('src/components/Auth.jsx');
  assert.match(auth, /setNeedCode\(info\.signupCode === true\)/);
  assert.match(auth, /if \(signup && needCode && !codeSent\) \{ await sendCode\(\); return; \}/);
  assert.match(auth, /wait > 0 \? '인증번호 다시 받기 \(\{n\}초\)' : '인증번호 다시 받기'/);
  assert.match(auth, /window\.room\.signup\(form\.email, form\.name, form\.password, form\.title, needCode \? code\.trim\(\) : undefined\)/);
  assert.match(auth, /setWaitInfo\(\{ approvalBy: r\.user\.approvalBy \?\? r\.approvalBy, orgAdminCandidate:/);
  // 로그인 전 화면의 머리(제목·설명)는 Head 하나로 그리고, 설명은 그 안에서 sentenceLines 로 줄을 나눕니다.
  assert.match(auth, /<Head title="승인을 기다리고 있어요" sub=\{sub\} \/>/);
  assert.match(auth, /const Lines = \(\{ text \}\) => String\(sentenceLines\(text\)/);
  assert.match(auth, /\['bad_code', 'too_many_codes'\]\.includes\(err\.code\)\) setError\(\{ message: signupCodeError\(err\)/);
});

test('Mac 가입 화면: 제목은 서버 가입 방식 그대로(신청/가입), 부제·단추 아래 안내 없이 단계 막대만. 승인 대기는 한 줄 + 도는 ↻', () => {
  const auth = readFileSync(new URL('../src/components/Auth.jsx', import.meta.url), 'utf8');
  assert.match(auth, /setSignupPolicy\(info\.signupApproval === false \? 'open' : 'approval'\)/);
  assert.match(auth, /const signupTitle = t\(approval \? 'auth\.login\.applyTitle' : 'auth\.login\.signupBtn'\);/);
  assert.match(auth, /<Head title=\{signup \? signupTitle : t\('auth\.login\.loginTitle'\)\} sub=\{signup \? '' :/);
  assert.doesNotMatch(auth, /auth\.login\.(applySub|signupSub|orgSignupSub|nextStep|domainCodeHint|every5|stepApplied|stepWho)/);
  assert.match(auth, /waitInfo\?\.approvalBy === 'org' \? t\('auth\.whoOrgAdmin'\) : waitInfo\?\.approvalBy === 'app' \? t\('auth\.login\.whoAppAdmin'\) : ''/);
  assert.match(auth, /<p className="au-status au-autolog" role="status"><i className="spin icon-spin" aria-hidden="true"><Ico n="refresh" s=\{14\} \/><\/i>\{t\('auth\.login\.waitNext'\)\}<\/p>/);
});

test('설정 › 회사: 회사가 있거나 앱 관리자일 때 탭을 두고, 가입 신청은 사용자 관리 한 곳에서 승인·거절(PATCH /api/org/users/:id), 배지는 사용자 관리에', () => {
  const s = read('src/dialogs/Settings.jsx');
  assert.match(s, /const showOrg = hasOrg\(org\) \|\| user\.isAdmin === true;/);
  assert.match(s, /\.\.\.\(showOrg \? \[\{ id: 'org', group: 'admin', label: '회사', icon: <Icon\.Building size=\{16\} \/>, keys: '[^']*' \}\] : \[\]\)/);
  assert.match(s, /\.\.\.\(showUsers \? \[\{ id: 'users', group: 'admin'/);
  const users = s.match(/function Users\([\s\S]*?\n\}\n/)[0];
  assert.match(users, /window\.room\.api\('GET', '\/api\/org\/pending'\)/);
  assert.match(users, /window\.room\.orgReview\(u\.id, approve \? 'active' : 'rejected'\)/);
  assert.match(users, /window\.room\.api\('POST', `\/api\/admin\/users\/\$\{u\.id\}`, \{ status: approve \? 'active' : 'disabled' \}\)/);
  assert.match(users, /review: 'reject', title: '\{name\}님의 가입 신청을 거절할까요\?'/);
  // 회사 화면에는 가입 신청·가입 방식이 없어요(D9)
  const orgFn = s.match(/function Org\(\{[\s\S]*?\n\}\n/)[0];
  assert.doesNotMatch(orgFn, /\/api\/org\/pending|orgReview|autoApprove|<Seg/);
  assert.match(s, /\{tb\.id === 'users' && <CountBadge n=\{\(user\.isAdmin \? pendingUsers : 0\) \+ \(orgAdmin \? orgPending : 0\)\} \/>\}/);
  assert.doesNotMatch(s, /tb\.id === 'org' && <CountBadge/);
  const main = read('electron/main.mjs');
  assert.match(main, /return conn\.api\('PATCH', `\/api\/org\/users\/\$\{id\}`, \{ status \}\);/);
  assert.match(main, /if \(status !== 'active' && status !== 'rejected'\) throw/);
});

test('설정 › 회사 가입: 대표 회사 관리자만 가입 방식을 고르고(바로 가입은 확인), 다른 사람은 지금 값만 본다', () => {
  const s = read('src/dialogs/Settings.jsx');
  // 대표는 두 칸 중 고르고, 이메일 인증을 하지 않는 서버에서는 바로 가입 칸이 꺼집니다.
  assert.match(s, /\{canAppoint\s*\? <Seg cols=\{2\} aria-label="가입 방식"/);
  assert.match(s, /\{ value: 'auto', label: '승인 없이 바로 가입', disabled: !autoAvailable \}/);
  assert.match(s, /if \(v === 'auto' && !autoOn\) setAskAuto\(true\)/, '바로 가입은 한 번 확인');
  assert.match(s, /window\.room\.api\('PATCH', '\/api\/org\/settings', \{ autoApprove: auto \}\)/);
  // 서브 관리자·구성원은 글자로만
  assert.match(s, /<span className="set-value">\{autoOn \? '이메일 인증 후 바로 가입' : '회사 관리자 승인 필요'\}<\/span>/);
});

test('사용자 관리: 다른 회사 관리자가 승인하는 신청에는 승인·거절 단추 대신 "회사 관리자가 승인해요"', () => {
  const s = read('src/dialogs/Settings.jsx');
  assert.match(s, /\{u\.byOrg \? <span className="hint">회사 관리자가 승인해요<\/span> : \(/);
  assert.match(s, /const requests = signupRequests\(app \? all : \[\], company \? orgList \|\| \[\] : \[\]\);/);
});

test('앱 관리자 화면: 최초 회사 관리자 승인, 회사 관리자 회수(확인), 대표 없는 회사에만 지정. 서브 관리자 지정은 회사에서', () => {
  const s = read('src/dialogs/Settings.jsx');
  assert.match(s, /\{u\.orgAdmin && <span className="me-tag org">\{u\.orgRole === 'sub' \? '서브 관리자' : '회사 관리자'\}<\/span>\}/);
  assert.match(s, /function OrgAdmins\(/, '설정 › 회사의 관리자·서브 관리자');
  assert.match(s, /window\.room\.orgSubAdmin\(u\.id, sub\)/);
  assert.match(s, /function OrgSpaces\(/, '설정 › 회사의 워크스페이스(삭제·되살리기)');
  assert.match(s, /u\.orgAdminCandidate && <span className="me-tag org"[^>]*>회사 관리자 후보<\/span>/);
  assert.match(s, /orgOf\(u\) \? '회사 \{domain\}' : '공개 이메일 \{domain\}'/);
  // 회수는 확인 창을 거치고(바로 update 하지 않음), 지정은 그 회사에 대표가 없을 때만 메뉴에 보입니다.
  assert.doesNotMatch(s, /update\(u, \{ orgAdmin: false \}, /);
  assert.match(s, /\{rowMenu\.u\.orgAdmin && \(\s*<MenuItem danger [^\n]*setAsk\(u\.orgRole === 'sub'/);
  assert.match(s, /!rowMenu\.u\.orgAdmin && orgOf\(rowMenu\.u\) && rowMenu\.u\.orgHasMain === false/);
  assert.match(s, /u, body: \{ orgAdmin: true \}, confirmLabel: '지정'/);
  assert.match(s, /title: '\{name\}님의 가입을 승인할까요\?\\n이 사람이 \{domain\}의 회사 관리자가 돼요\.'/);
  // 앱 관리자의 사용자 수정은 지금 경로(POST /api/admin/users/:id)를 그대로 씀
  assert.match(s, /await window\.room\.api\('POST', `\/api\/admin\/users\/\$\{u\.id\}`, body\);/);
});

// 회사 공용 공급자(API 키로 연결한 모델)를 없애 설정 › 에이전트 연결에는 회사 공용 칸이 없습니다.
// 2단계(Orca 의 모든 플랫폼 연결)부터 '곧 연결할 수 있어요' 묶음은 없고, 대화로 쓰는 에이전트(Claude·Codex·ACP)와 터미널로 여는 에이전트 두 묶음입니다.
test('설정 › 에이전트 연결: 대화로 쓰는 에이전트와 터미널로 여는 에이전트 두 묶음만 두고, API로 연결한 에이전트 묶음은 없음', () => {
  const s = read('src/dialogs/Settings.jsx');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.match(s, /<AgentGroup title="대화형으로 사용하는 에이전트"/);
  assert.match(s, /<AgentGroup title="터미널로 여는 에이전트"/);
  assert.doesNotMatch(s, /UpcomingAgents|곧 연결할 수 있어요/);
  assert.doesNotMatch(s, /API로 연결한 에이전트|LlmProviderSettings|회사 공용 공급자/);
  assert.doesNotMatch(s, /내 LLM/);
  assert.doesNotMatch(read('src'.concat('/lib/format.js')), /내 LLM/);
});

test('회사 가입 승인 대기: org_pending 이 오면 레일 아이콘·배지·알림, 누르면 설정 › 사용자 관리', () => {
  const app = read('src/App.jsx');
  assert.match(app, /if \(msg\.kind === 'org_pending'\) \{/);
  assert.match(app, /if \(count > orgPendingRef\.current\) notify\(/);
  assert.match(app, /if \(cmd === 'users'\) setOverlay\(\{ type: 'settings', tab: 'users' \}\);/);
  // 회사 관리자가 바뀌면(org_changed) 회사 정보와 내 정보를 다시 읽음
  assert.match(app, /if \(msg\.type === 'org_changed'\) \{\n\s*loadOrg\(\);\n\s*api\('GET', '\/api\/me'\)/);
  const rail = read('src/components/Rail.jsx');
  assert.match(rail, /function ApprovalButton/);
  assert.match(rail, /orgPending/);
  assert.doesNotMatch(rail, /onOrg\b/);
  const main = read('electron/main.mjs');
  assert.match(main, /if \(raw\.type === 'org_pending'\) raw = \{ type: 'notify', kind: 'org_pending'/);
  assert.match(main, /if \(m\.kind === 'org_pending'\) primaryNavigation\.send\('menu:command', 'users'\);/);
});

// 계정 숨기기: 앱 관리자는 사용자 관리에서(내 계정은 따로 단추), 회사 관리자도 사용자 관리의 회사 묶음에서. 숨길 때만 확인을 거쳐요.
// 접속 표시는 숨긴 계정도 받고(presence=1), 접속 중인 사람 수는 hiddenIds 를 빼고 셉니다(memberIds 는 그대로).
test('계정 숨기기: 사용자 관리 메뉴·숨김 표시, 사용자 관리의 회사 숨긴 계정, 접속자 수에서 빼기', () => {
  const s = read('src/dialogs/Settings.jsx');
  assert.match(s, /\{u\.hidden && <span className="me-tag"[^>]*>숨김<\/span>\}/);
  assert.match(s, /rowMenu\.u\.hidden\s*\? <MenuItem [^\n]*showAgain\(u\)[^\n]*>구성원 목록에 다시 보이기<\/MenuItem>\s*: <MenuItem [^\n]*hideAsk\(u\)[^\n]*>구성원 목록에서 숨기기<\/MenuItem>/);
  assert.match(s, /u, body: \{ hidden: true \}, confirmLabel: '숨기기'/);
  assert.match(s, /g\.key === 'active' && u\.id === me\.id && \(u\.hidden/, '내 계정도 숨길 수 있음');
  assert.match(s, /function OrgHidden\(/);
  assert.match(s, /\{company && <OrgHidden org=\{org\}/);
  assert.match(s, /window\.room\.api\('PATCH', `\/api\/org\/users\/\$\{u\.id\}\/hidden`, \{ hidden: on \}\)/);
  const appSrc = read('src/App.jsx');
  assert.match(appSrc, /api\('GET', '\/api\/online\?presence=1&all=1'\)/, '내 모든 워크스페이스의 접속 점(전체 워크스페이스 보기와 같은 범위)');
  // 접속자 수·목록은 서버가 숨긴 계정을 뺀 구성원 목록(/api/online?members=1)으로 세요. hiddenIds 는 관리하는 사람에게만 오므로
  // 앱이 hiddenIds 로 거르면 일반 구성원 화면에서 숨긴 계정까지 셌음(역할별 확인은 test/onlineCount.test.mjs).
  assert.match(appSrc, /const onlineCount = connected \? spaceOnline\.online : null;/, '막대 숫자 = 목록 머리 접속 수(받기 전에는 숫자 없음)');
  assert.doesNotMatch(appSrc, /hiddenIds \|\| \[\]\)\.includes\(id\)/);
  assert.match(readKoSource(new URL('../src/dialogs/SpaceDialogs.jsx', import.meta.url), 'utf8'), /\{m\.hidden && <span className="me-tag"[^>]*>숨김<\/span>\}/);
});

test('빈 가입 신청은 한 줄, 회사의 빈 워크스페이스는 채널과 같은 빈 화면을 쓰고 로딩은 구분해요', () => {
  const fs = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.ok(fs.includes("{requests.length === 0 ? <p className=\"hint\">{t('settings.users.noPending')}</p> : ("));
  // 워크스페이스가 없을 때: 설정 › 회사에는 [새 워크스페이스]가 없고(점검 Mac 작업 공간 001/008), 위 막대 워크스페이스 메뉴에서 만들라고 안내해요
  assert.ok(fs.includes("<EmptyState titleAs=\"strong\" title={t('settings.org.noSpaces')}>{t('settings.org.noSpacesHint')}</EmptyState>"));
  assert.doesNotMatch(fs, /onNewSpace|nav\.space\.create/);
  assert.doesNotMatch(readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8'), /<Settings [^\n]*onNewSpace=/);
  // 만드는 길은 위 막대 워크스페이스 메뉴에 그대로(회사 관리자)
  assert.match(readFileSync(new URL('../src/lib/spaceMenu.js', import.meta.url), 'utf8'), /user\.orgAdmin && \{ id: 'create' \}/);
  assert.match(readFileSync(new URL('../src/components/SpaceSwitcher.jsx', import.meta.url), 'utf8'), /\{has\('create'\) && <MenuItem icon=\{<Icon\.Plus size=\{16\} \/>\} onClick=\{\(\) => \{ close\(\); onCreate\(\); \}\}>\{t\('nav\.space\.create'\)\}<\/MenuItem>\}/);
  assert.match(fs, /!list && !error && <p className="list-empty"><LoadingText/);
});
