// 폰 화면 마무리(최종 검수에서 나온 모양 차이): 가입 승인 대기, 임시 비밀번호 단계, 가입 인증번호 오류, 앱 정보·회사·신고·차단 줄 모양,
// 채널 찾기 화면, 촬영 도구의 장면별 안전 영역·로그인 전 촬영.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { ko } from './support/dict.mjs';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const noop = () => {};

async function withServer(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}

test('가입 인증번호: 5자리면 가입 요청 없이 6자리 안내, 틀린 번호는 같은 단계에서 알림(Mac 과 같은 두 단계)', async () => {
  await withServer(async (server) => {
    const { signupCodeProblem } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    assert.equal(signupCodeProblem('48291'), ko('auth.login.need6'));
    assert.equal(signupCodeProblem(''), ko('auth.login.need6'));
    assert.equal(signupCodeProblem('482915'), '');
    assert.equal(ko('auth.login.need6'), '이메일로 받은 인증번호 6자리를 입력해 주세요.');
  });
  const src = read('src/ui/Auth.jsx');
  assert.match(src, /const why = signupCodeProblem\(code\);\s*if \(why\) \{ wrong\('code', why\); return; \}\s*finish\(\);/, '번호가 6자리가 아니면 가입 요청을 보내지 않음');
  assert.match(src, /if \(err\?\.code === 'bad_code'\) setCode\(''\);\s*refused\(err\);/, '틀린 번호는 번호 단계에 그대로 남아 알림');
  assert.doesNotMatch(src, /setStep\(3\)/, '세 번째 단계 없음');
});

test('임시 비밀번호 단계: 빈 칸·두 칸이 다를 때 먼저 막는 말', async () => {
  await withServer(async (server) => {
    const { resetProblem } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const ok = { email: 'me@example.com', temp: 't', next: 'abcdef', again: 'abcdef' };
    assert.equal(resetProblem(ok), '');
    assert.equal(resetProblem({ ...ok, email: ' ' }), '이메일을 입력해 주세요.');
    assert.equal(resetProblem({ ...ok, temp: '' }), '임시 비밀번호를 입력해 주세요.');
    assert.equal(resetProblem({ ...ok, next: '', again: '' }), '새 비밀번호를 입력해 주세요.');
    assert.equal(resetProblem({ ...ok, again: 'x' }), '비밀번호가 서로 달라요.');
  });
});

test('승인 대기 확인: 아직·연결 끊김이면 pending, 승인되면 로그인 한 번, 거절이면 rejected, 정보가 없으면 nocreds, 다른 오류는 던짐', async () => {
  await withServer(async (server) => {
    const { recheckApproval } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const who = { email: 'new@example.com', password: 'pw-123456' };
    const calls = [];
    const pending = { login: async (...a) => { calls.push(a); throw Object.assign(new Error('대기'), { code: 'pending' }); } };
    assert.equal(await recheckApproval(pending, who), 'pending');
    assert.deepEqual(calls, [['new@example.com', 'pw-123456']]);
    const done = []; 
    assert.equal(await recheckApproval({ login: async (...a) => { done.push(a); } }, who), 'approved');
    assert.equal(done.length, 1, '성공하면 한 번만 불림');
    let touched = 0;
    assert.equal(await recheckApproval({ login: async () => { touched++; } }, { email: 'a@example.com' }), 'nocreds');
    assert.equal(touched, 0, '비밀번호가 없으면 로그인을 부르지 않음');
    assert.equal(await recheckApproval({ login: async () => { throw Object.assign(new Error('x'), { code: 'offline' }); } }, who), 'pending');
    assert.equal(await recheckApproval({ login: async () => { throw Object.assign(new Error('x'), { code: 'disabled' }); } }, who), 'rejected');
    await assert.rejects(recheckApproval({ login: async () => { throw Object.assign(new Error('x'), { code: 'bad_login' }); } }, who), { code: 'bad_login' });
  });
});

test('승인 대기: [다시 확인] 단추 없이 저절로 확인(Mac 과 같은 제목), 승인 대기를 떠나면 비밀번호가 지워짐', async () => {
  await withServer(async (server) => {
    const { Pending, keepPending } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const html = (who) => renderToStaticMarkup(React.createElement(Pending, { room: {}, who, onBack: noop }));
    const shown = html({ email: 'new@example.com', name: '정새봄', password: 'pw' });
    assert.match(shown, new RegExp(`<b>${ko('auth.login.waitTitle')}</b>`));
    assert.match(shown, new RegExp(ko('auth.login.waitNext', { who: ko('auth.whoAdmin') })));
    assert.doesNotMatch(shown, /btn primary/, '누르는 [다시 확인] 없음');
    assert.doesNotMatch(html({ email: 'new@example.com' }), /자동으로 로그인돼요/, '저절로 확인할 수 없으면 자동으로 로그인된다고 하지 않아요');
    const pend = { email: 'a@example.com', password: 'secret' };
    assert.equal(keepPending(pend, 'pending'), pend);
    for (const next of ['login', 'signup', 'reset', 'recovery', 'admin']) assert.equal(keepPending(pend, next), null, next);
  });
  assert.match(read('src/ui/Auth.jsx'), /setPend\(\(prior\) => keepPending\(prior, next\)\)/, 'go() 가 승인 대기 밖으로 갈 때 지움');
});

test('임시 비밀번호 단계: 이메일을 알면 이메일 칸이 없고, 모르면 맨 위에 보임', async () => {
  await withServer(async (server) => {
    const { Reset } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const draw = (email) => renderToStaticMarkup(React.createElement(Reset, { room: {}, email, health: null, problem: '', setProblem: noop, onBack: noop }));
    assert.doesNotMatch(draw('me@example.com'), /<span>이메일<\/span>/);
    assert.match(draw(''), /<span>이메일<\/span>/);
    // 새 비밀번호 두 칸을 채우기 전에는 끝내는 단추를 누를 수 없어요(Mac·가입·인증번호 화면과 같음). 까닭은 칸 안의 '6자 이상'이 말해요.
    assert.match(draw('me@example.com'), /<button type="submit"[^>]*disabled/);
    assert.match(draw('me@example.com'), new RegExp(`placeholder="${ko('auth.pwMinPh', { n: 6 })}"`));
  });
});

test('Android 뒤로 가기: 안 보이는 탭·inert 안의 찾기 [취소]는 누르지 않음', async () => {
  await withServer(async (server) => {
    const { visibleSearchCancel } = await server.ssrLoadModule('/src/ui/backTargets.js');
    const btn = (hidden) => ({ closest: (sel) => (hidden && sel.includes('.tab-pane-hidden') ? {} : null) });
    const root = (list) => ({ querySelectorAll: () => list });
    const shown = btn(false);
    assert.equal(visibleSearchCancel(root([btn(true), shown])), shown);
    assert.equal(visibleSearchCancel(root([btn(true)])), null);
  });
  // 찾기 [취소]가 있는 화면은 찾기 화면 하나(채널·DM 목록에는 찾기 칸이 없어요)
  assert.doesNotMatch(read('src/ui/Chats.jsx'), /ms-cancel|setFinding/);
  const root = read('src/ui/ListRoot.jsx');
  assert.match(root, /<Chats kind="channel" active=\{active && part === 'channel'\}/);
  assert.match(root, /<Chats kind="dm" active=\{active && part === 'dm'\}/);
});

test('폰 메시지 찾기 결과: 가입했고 보관하지 않은 방의 글만', async () => {
  await withServer(async (server) => {
    const { knownHits } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const rooms = [{ id: 1, joined: true }, { id: 2, joined: true, archived: true }, { id: 3, joined: false }];
    const hits = [{ roomId: 1, id: 10 }, { roomId: 2, id: 11 }, { roomId: 3, id: 12 }, { roomId: 9, id: 13 }];
    assert.deepEqual(knownHits(hits, rooms), [{ roomId: 1, id: 10 }]);
  });
});

test('비밀번호 재설정 첫 화면: 이메일만 묻고, 메일 재설정을 안 쓰는 서버는 따로 선 안내 화면', () => {
  const src = read('src/ui/Auth.jsx');
  assert.match(src, /go\(health\?\.accountRecovery \? 'recovery' : 'admin'\)/);
  assert.match(src, /if \(mode === 'admin'\) \{[^]*?<h1>\{t\('auth\.recovery\.title'\)\}<\/h1>[^]*?auth\.toLogin/);
});

test('앱 정보: 카드 없는 앱 아이콘 머리, 줄은 버전 → 고객 지원 → 개인정보처리방침 → 이용약관만', async () => {
  await withServer(async (server) => {
    const { AboutPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const html = renderToStaticMarkup(React.createElement(AboutPage, { onBack: noop }));
    assert.match(html, /<div class="about-hero"><span class="m-brand sm">/);
    assert.doesNotMatch(html, /about-card|kv-row|폰에 두는 것|고객 지원 이메일/);
    const titles = [...html.matchAll(/<span class="nav-title">([^<]+)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(titles, ['버전', '고객 지원', '개인정보처리방침', '이용약관']);
  });
});

test('내 신고·차단한 사용자: 당겨서 새로 고침은 설정 하위 화면 공통 칸(화면 맨 위), 목록 안에는 따로 없음', async () => {
  await withServer(async (server) => {
    const { ReportsList, BlockedList } = await server.ssrLoadModule('/src/ui/ReportsBlocks.jsx');
    const api = async () => ({ items: [], next: null });
    assert.match(renderToStaticMarkup(React.createElement(ReportsList, { api })), /^<section class="reports-wrap" aria-label="내 신고 목록" aria-busy="true"><p class="rep-note"/);
    assert.match(renderToStaticMarkup(React.createElement(BlockedList, { api })), /^<section class="reports-wrap" aria-label="차단한 사용자"><p class="rep-note"/);
  });
});

test('찾기는 아래 찾기 단추로 여는 한 화면뿐: 채널·DM 목록에는 찾기 칸이 없음', () => {
  assert.doesNotMatch(read('src/ui/Chats.jsx'), /SearchField|ChatFind|setFinding/);
  assert.doesNotMatch(read('src/ui/Search.jsx'), /export function ChatFind/);
});

test('촬영 도구: 장면 칸 safeArea 로 장면마다 안전 영역을 고르고, 로그인 전 촬영은 견본 자료를 만들지 않음', () => {
  const shot = read('scripts/ui-shot.mjs');
  assert.match(shot, /SAFE = SAFE_BY\[scene\.safeArea\] \|\| SAFE_BY\[SAFE_DEFAULT\]/);
  assert.match(shot, /if \(!opt\.auth\) \{\s*world = await buildWorld\(/);
  assert.match(shot, /const RESET_STEPS = \[\{ clickIf: '취소', scope: '\.ms-cancel' \}/, '장면 시작 전에 열린 찾기 화면·시트를 닫음');
  assert.match(shot, /failed\+\+; if \(!opt\.auth\) await steps\(RESET_STEPS\)/, '실패한 장면이 열어 둔 시트도 닫음');
});

test('로그인(글라스 시안 → B9): 칸은 카드 없이 화면 폭, 비밀번호 보기 단추, 잊었나요는 비밀번호 라벨 옆, 저장된 계정은 폼 위, 표지는 검은 칸', () => {
  const src = read('src/ui/Auth.jsx');
  assert.match(src, /<form className=\{`flds\$\{bad \? ' shake' : ''\}`\} data-form="login"/);
  assert.doesNotMatch(src, /as="form"/, '가입·재설정 칸도 카드 없이');
  assert.match(src, /aria-label=\{t\(show \? 'auth\.hidePw' : 'auth\.showPw'\)\} aria-pressed=\{show\}/, '보기 단추는 이름과 눌림 상태를 가짐');
  assert.match(src, /<div className="m-lblrow"><label htmlFor="m-login-pw">\{t\('auth\.login\.password'\)\}<\/label><button type="button" className="m-link" onClick=\{onForgot\}>/);
  const login = src.slice(src.indexOf("if (mode === 'login')"), src.indexOf("if (mode === 'signup')"));
  assert.ok(login.indexOf('<SavedAccounts ') < login.indexOf('<Login '), '저장된 계정은 폼 위(바닥 링크에 가리지 않게)');
  assert.match(src, /<small className="saved-account-sub">\{a\.email\}<\/small><\/span>\s*\{expired\[a\.key\] \? <span className="chip warn">\{t\('mobile\.auth\.relogin'\)\}<\/span> : null\}/, '설정의 계정 줄과 같게: 이름 / 이메일, 오른쪽에 다시 로그인 표시');
  assert.match(read('src/ui/brand.jsx'), /<AppMark size="100%" \/>/, 'Mac과 같은 표지');
  assert.match(read('../app/src/ui/AppMark.jsx'), /fill="#191A1C"/, '앱 아이콘과 같은 검은 칸');
  assert.doesNotMatch(read('src/ui/authm.css').replace(/\/\*[\s\S]*?\*\//g, ''), /color-mix\(/, 'iOS 16.0·16.1 에서도 같은 색');
});

test('가입 인증번호(글라스 시안): 공용 CodeInput, 보낸 뒤 60초 동안 다시 받기 N초, 틀리면 빨간 칸', () => {
  const src = read('src/ui/Auth.jsx');
  assert.match(src, /<CodeInput length=\{n\} value=\{value\} onChange=\{onChange\} label=\{label\} status=\{bad \? 'bad' : ''\} autoFocus=\{bare\}/);
  assert.match(src, /useResendWindow\(email\)/);
  assert.match(read('../app/src/lib/useRecovery.js'), /setResendAt\(place\(address\), Date\.now\(\) \+ SIGNUP_CODE_RESEND_SEC \* 1000\)/);
  assert.match(src, /SIGNUP_CODE_RESEND_SEC \* 1000/);
  assert.match(src, /wait > 0 \? t\('auth\.resendIn', \{ n: wait \}\) : t\('auth\.resend'\)/);
  assert.equal(ko('auth.resendIn', { n: 25 }), '인증번호 다시 받기 (25초)');
  assert.equal(ko('auth.getCode'), '인증번호 받기', '가입·재설정 같은 말');
});

test('다른 계정 추가 중: 지금 계정 열쇠를 남기고, 로그인 머리줄 [취소]로 세워 둔 계정에 돌아감', async () => {
  const { markAdding, addingFrom, clearAdding } = await import('../src/ui/addAccount.js');
  const m = new Map(); const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  assert.equal(addingFrom(st), '');
  markAdding('srv|7', st);
  assert.equal(addingFrom(st), 'srv|7');
  clearAdding(st);
  assert.equal(addingFrom(st), '');
  assert.match(read('src/ui/Me.jsx'), /markAdding\(\(await room\.accounts\(\)\)\.find\(\(a\) => a\.current\)\?\.key\); await room\.park\(\{ email \}\);/);
  assert.match(read('src/ui/Auth.jsx'), /room\.switchTo\(addingBack\)\.finally\(\(\) => returnToSettings\(false\)\); if \(r\.status !== 'offline'\) \{ clearAdding\(\);/);
});

test('묶음 카드(글라스 시안): 유리 카드에 흐림 없음, 머리줄 아이콘 색은 하나', () => {
  assert.match(read('src/ui/Home.jsx'), /<div className="home-card">/);
  const css = read('src/ui/home.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(/\.home-card \{[^}]*\}/.exec(css)[0], /backdrop-filter/, '목록 카드는 흐림 없음(안쪽 시트가 갇히지 않게)');
  assert.match(read('src/mobile.css'), /\.toolbar-side > \.icon-btn, \.bar-side > \.icon-btn \{ color: var\(--ink\); \}/, '머리줄 아이콘 색 하나(P-07)');
});

test('방 안 검색(글라스 시안 제안): 아래 시트 대신 위쪽 검색 칸 + 방 이름 칩 + [취소], 치는 대로 검색, 찾은 글자 강조', async () => {
  const src = read('src/ui/RoomMessageSearch.jsx');
  assert.doesNotMatch(src, /<Sheet /, '아래 시트를 쓰지 않음');
  assert.match(src, /<div className="search-screen room-find" role="dialog" aria-modal="true"/);
  assert.match(src, /className="ms-cancel" data-close/);
  assert.match(read('src/ui/RoomScreen.jsx'), /className="screen room-screen" inert=\{active && searchOpen/);
  assert.match(src, /className="ms-cancel"/, 'Android 뒤로 가기가 누르는 [취소](backTargets.js)');
  assert.match(src, /setTimeout\(\(\) => \{ void search\(\); \}, 300\)/, '치는 대로(멈춘 뒤 300ms)');
  await withServer(async (server) => {
    const { markHits } = await server.ssrLoadModule('/src/ui/RoomMessageSearch.jsx');
    const html = renderToStaticMarkup(React.createElement('p', null, markHits('배포 체크리스트, 다음 배포', '배포')));
    assert.equal(html, '<p><mark class="found">배포</mark> 체크리스트, 다음 <mark class="found">배포</mark></p>');
    assert.equal(markHits('abc', ''), 'abc');
  });
  assert.match(read('src/ui/RoomScreen.jsx'), /roomTitle=\{threadId \? '' : title\}/);
});

test('설정(글라스 시안): 프로필은 따로 큰 카드, 다른 계정 묶음에 다시 로그인 배지, 로그아웃 확인은 Mac 확인 창 틀([취소] [로그아웃]), 묶음은 유리 카드와 흑백 아이콘', () => {
  const src = read('src/ui/Me.jsx');
  // 계정 추가·바꾸기와 로그아웃은 맨 아래 한 묶음(U-073, B8)
  assert.match(src, /<Section className="accounts-section" title=\{t\('mobile\.me\.accounts'\)\}>\n        <AccountSwitch key=\{accountsKey\} room=\{room\} user=\{user\} toast=\{toast\} \/>\n        <NavRow title=\{t\('account\.signOut'\)\} danger onClick=\{askSignOut\} \/>\n      <\/Section>/);
  assert.match(src, /const askSignOut = \(\) => \{ setLoses\(room\.onlyHere\?\.\(\) \|\| \{\}\); setOut\(true\); \};/);
  assert.match(src, /expired\[a\.key\] \? <span className="chip warn">\{t\('mobile\.auth\.relogin'\)\}<\/span>/);
  assert.match(src, /<ConfirmSheet open=\{out\} onClose=\{\(\) => setOut\(false\)\} title=\{t\('mobile\.me\.logoutAsk'\)\}[^\n]*\s*confirm=\{t\('account\.signOut'\)\}/, '로그아웃 확인은 Mac 확인 창 틀: [취소] [로그아웃](빨강 채움)');
  const css = read('src/ui/settingsm.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.section-body(, [^,{]+)* \{[^}]*var\(--glass-strong\)/);
  assert.match(read('src/mobile.css'), /\n\.sheet-note \{[^}]*text-align: left;/, '묻기 설명은 왼쪽 맞춤');
  assert.equal(ko('mobile.me.previewName'), '가나다 팀', '견본 팀 이름(P-28)');
});
