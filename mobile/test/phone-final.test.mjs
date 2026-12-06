// 폰 화면 마무리(최종 검수에서 나온 모양 차이): 가입 승인 대기, 임시 비밀번호 단계, 가입 인증번호 오류, 앱 정보·회사·신고·차단 줄 모양,
// 채널 찾기 화면, 촬영 도구의 장면별 안전 영역·로그인 전 촬영.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const noop = () => {};

async function withServer(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}

test('가입 승인 대기: 사람 줄(이름 · 이메일) 다음 [다시 확인], 그 아래 로그인으로 돌아가기', async () => {
  await withServer(async (server) => {
    const { Pending } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const html = renderToStaticMarkup(React.createElement(Pending, { room: {}, who: { email: 'new@example.com', name: '정새봄' }, checking: false, setChecking: noop, toast: noop, toastNode: null, onBack: noop }));
    assert.match(html, /<b>정새봄<\/b><small>new@example\.com<\/small>/);
    assert.ok(html.indexOf('정새봄') < html.indexOf('다시 확인') && html.indexOf('다시 확인') < html.indexOf('로그인으로 돌아가기'), '사람 줄 → [다시 확인] → 로그인으로 돌아가기');
    const login = renderToStaticMarkup(React.createElement(Pending, { room: {}, who: { email: 'kim@example.com' }, checking: false, setChecking: noop, toast: noop, toastNode: null, onBack: noop }));
    assert.match(login, /<b>kim<\/b>/, '이름을 모르면 이메일 앞부분');
  });
});

test('임시 비밀번호 단계: 앞 단계에서 이메일을 알면 이메일 칸이 없고, 모르는 길에서만 맨 위에 보임', async () => {
  await withServer(async (server) => {
    const { Reset } = await server.ssrLoadModule('/src/ui/Auth.jsx');
    const draw = (email) => renderToStaticMarkup(React.createElement(Reset, { room: {}, email, health: null, problem: '', setProblem: noop, onBack: noop }));
    const known = draw('me@example.com');
    assert.doesNotMatch(known, /<span>이메일<\/span>/);
    assert.ok(known.indexOf('임시 비밀번호') < known.indexOf('새 비밀번호</span>'), '임시 비밀번호 → 새 비밀번호 → 확인');
    assert.doesNotMatch(known, /<button[^>]*disabled[^>]*>.*새 비밀번호로 로그인/, '빈 칸이어도 [새 비밀번호로 로그인]은 켜져 있음');
    assert.match(draw(''), /<span>이메일<\/span>/);
  });
});

test('가입 인증번호: 6자리 미만이어도 [다음]이 켜져 있어 오류 상태가 나옴', () => {
  const src = read('src/ui/Auth.jsx');
  assert.match(src, /<button type="button" className="m-btn" style=\{problem \? \{ marginTop: 14 \} : undefined\} onClick=\{codeNext\}>다음<\/button>/);
  assert.match(src, /if \(!\/\^\\d\{6\}\$\/\.test\(code\)\) \{ setProblem\('이메일로 받은 인증번호 6자리를 입력해 주세요\.'\)/);
});

test('비밀번호 재설정 첫 화면: 새 기기 로그인 안내 문구, 메일 재설정을 안 쓰는 서버는 따로 선 안내 화면', () => {
  const src = read('src/ui/Auth.jsx');
  assert.match(src, /이메일에 접근할 수 있어야 재설정할 수 있어요\. 기기를 바꿨다면 새 기기 로그인을 이용해 주세요\./);
  assert.match(src, /onForgot=\{\(\) => go\(health\?\.accountRecovery \? 'recovery' : 'admin'\)\}/);
  assert.match(src, /if \(mode === 'admin'\) \{[^]*?<h1>비밀번호 재설정<\/h1>[^]*?로그인으로 돌아가기/);
});

test('앱 정보: 카드 없는 앱 아이콘 머리, 이 앱이 지키는 것은 폰에 두는 것 → 링크 → 채널 내용', async () => {
  await withServer(async (server) => {
    const { AboutPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const html = renderToStaticMarkup(React.createElement(AboutPage, { onBack: noop }));
    assert.match(html, /<div class="about-hero"><span class="m-brand sm">/);
    assert.doesNotMatch(html, /about-card|kv-row/);
    const order = ['폰에 두는 것', '링크', '채널 내용', '고객 지원'].map((t) => html.indexOf(`<span class="nav-title">${t}</span>`));
    assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || order[k - 1] < i), '줄 순서');
  });
});

test('내 신고·차단한 사용자: 당겨서 새로 고침 칸이 맨 위, 빈 목록 안내', async () => {
  await withServer(async (server) => {
    const { ReportsList, BlockedList } = await server.ssrLoadModule('/src/ui/ReportsBlocks.jsx');
    const api = async () => ({ items: [], next: null });
    assert.match(renderToStaticMarkup(React.createElement(ReportsList, { api })), /<section class="reports-wrap" aria-label="내 신고 목록" aria-busy="true"><div class="pull-refresh"/);
    assert.match(renderToStaticMarkup(React.createElement(BlockedList, { api })), /<section class="reports-wrap" aria-label="차단한 사용자"><div class="pull-refresh"/);
  });
});

test('채널 찾기: 칸을 누르면 열리는 찾기 화면은 칸·[취소]와 결과 묶음, 메시지는 Mac 에 물어 찾음', async () => {
  await withServer(async (server) => {
    const { ChatFind } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const c = { rooms: [], room: null, openRoom: noop };
    const html = renderToStaticMarkup(React.createElement(ChatFind, { c, joined: [], placeholder: '채널과 메시지 찾기', noun: '채널', none: (q) => `‘${q}’ 없음`, onClose: noop }));
    assert.match(html, /<header class="ms-bar">.*placeholder="채널과 메시지 찾기".*<button type="button" class="ms-cancel">취소<\/button>/);
  });
  const chats = read('src/ui/Chats.jsx');
  assert.match(chats, /onActivate=\{\(\) => setFinding\(true\)\}/);
  assert.match(chats, /\{finding \? <ChatFind /);
  const css = read('src/ui/chatsFidelity.css');
  assert.match(css, /\.chats-screen \.chat-chip\.add \{ width: 34px; padding: 0;/, '[+] 칩은 안쪽 여백이 없어야 점처럼 줄지 않음');
});

test('촬영 도구: 장면 칸 safeArea 로 장면마다 안전 영역을 고르고, 로그인 전 촬영은 견본 자료를 만들지 않음', () => {
  const shot = read('scripts/ui-shot.mjs');
  assert.match(shot, /SAFE = SAFE_BY\[scene\.safeArea\] \|\| SAFE_BY\[SAFE_DEFAULT\]/);
  assert.match(shot, /if \(!opt\.auth\) \{\s*world = await buildWorld\(/);
  assert.match(shot, /const RESET_STEPS = \[\{ clickIf: '취소', scope: '\.ms-cancel' \}/, '장면 시작 전에 열린 찾기 화면·시트를 닫음');
  assert.match(shot, /failed\+\+; if \(!opt\.auth\) await steps\(RESET_STEPS\)/, '실패한 장면이 열어 둔 시트도 닫음');
});
