// 폰 상용 출시 전 다듬기(2026-12-12 점검 PX-xxx·B-xxx): 뒤로 단추·직접 답하기·실패 알림·알림 자리·설정 묶음·누르는 칸 크기 등을 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = () => [read('src/mobile.css'), ...['room', 'home', 'tasks', 'review', 'serviceBots', 'reportsBlocks', 'ladder', 'games', 'marble', 'settingsm', 'settingsFinal', 'conversations', 'activity', 'search', 'roomDetails', 'authm', 'setupm', 'ask', 'workspaceSheet', 'chatsFidelity', 'peoplePickFinal', 'settingsAccount', 'motion', 'entry'].map((n) => read(`src/ui/${n}.css`))].join('\n');

test('PX-001 안드로이드 뒤로 단추: 사진·파일 보기 닫기 단추에 data-close, 없으면 Escape 로 닫음', async () => {
  assert.match(read('src/ui/FileViewer.jsx'), /<IconButton icon="Close" label=\{t\('common\.close'\)\} close onClick=\{onClose\} \/>/);
  assert.match(read('src/ui/ImageViewer.jsx'), /className="iv-close" close onClick=\{close\}/);
  assert.match(read('src/ui/parts.jsx'), /data-close=\{close \|\| undefined\}/);
  assert.match(read('src/ui/MobileApp.jsx'), /if \(modal\) \{ closeModal\(modal\); return; \}/);
  const { closeModal } = await import('../src/ui/backTargets.js');
  let clicked = 0;
  assert.equal(closeModal({ querySelector: () => ({ click: () => { clicked++; } }) }), 'button');
  assert.equal(clicked, 1);
  const sent = [];
  globalThis.KeyboardEvent ??= class { constructor(type, o) { this.type = type; Object.assign(this, o); } };
  assert.equal(closeModal({ querySelector: () => null, dispatchEvent: (e) => sent.push(e.key) }), 'escape');
  assert.deepEqual(sent, ['Escape']);
});

test('PX-002 스레드 안 [직접 답하기]는 입력칸에 초점(빈 함수가 아님)', () => {
  const src = read('src/ui/RoomScreen.jsx');
  assert.match(src, /if \(threadId && String\(x\.id\) === String\(threadId\)\) setFocusTick\(\(n\) => n \+ 1\);/);
  assert.match(src, /autoFocus=\{focusTick\}/);
});

test('PX-003 실패 알림은 bad 톤 하나(error 로 불러도 빨강·경고 아이콘)', () => {
  for (const f of ['RoomScreen', 'Message', 'Me', 'BotMemory']) assert.doesNotMatch(read(`src/ui/${f}.jsx`), /toast\??\.?\([^)]*\), 'error'\)/, f);
  assert.match(read('src/ui/parts.jsx'), /tone: tone === 'error' \? 'bad' : tone/);
});

test('PX-004 알림 줄은 위쪽 머리줄을 덮지 않게 탭 막대 위에 떠요', () => {
  const rule = /\n\.toast \{[^}]*\}/.exec(read('src/mobile.css'))[0];
  assert.match(rule, /bottom: calc\(var\(--kb, 0px\)/);
  assert.doesNotMatch(rule, /top: calc\(var\(--top\)/);
});

test('PX-005 설정 › 연결은 설정 공통 묶음(Section) 안 줄', () => {
  const src = read('src/ui/ServiceBots.jsx');
  const page = src.slice(src.indexOf('export function AgentConnections'), src.indexOf('/** 내 연결의 GitLab'));
  assert.doesNotMatch(page, /className="svc-sec"/);
  assert.equal((page.match(/<Section className="svc-conn-sec"/g) || []).length, 3);
  assert.match(read('src/ui/serviceBots.css'), /\.section-body > \.svc-conn-row-m \{[^}]*border-radius: 0; background: transparent;/);
});

test('B-004·PR-08 보관한 채널: 미리 받아 0개면 줄을 숨기고, 실패하면 안내 + [다시 시도]', () => {
  const src = read('src/ui/Chats.jsx');
  assert.match(src, /\.then\(\(r\) => setArchived\(r\.rooms \|\| \[\]\), \(\) => setArchived\('failed'\)\)/);
  assert.match(src, /joined\.length && \(archived === 'failed' \|\| archivedShown\?\.length\)/);
  assert.match(src, /mobile\.chats\.archivedFailed[\s\S]{0,80}onClick=\{loadArchived\}/);
  assert.doesNotMatch(src, /catch\(\(\) => setArchived\(\[\]\)\)/, '실패를 빈 목록으로 삼키지 않음');
});

test('B-005·B-006·B-007 저장 계정 빼기는 묻고, 작업 공간 알림·연결 안 됨 로그아웃 실패는 알림 줄', () => {
  const auth = read('src/ui/Auth.jsx');
  assert.match(auth, /setForgetting\(a\)/);
  assert.match(auth, /mobile\.auth\.removeAsk/);
  const ws = read('src/ui/WorkspaceScreen.jsx');
  assert.doesNotMatch(ws, /catch \{ \/\* 다음에 다시 보임 \*\/ \}/);
  assert.equal((ws.match(/catch \(e\) \{ toast\?\.\(errorText\(e\), 'bad'\);/g) || []).length, 2);
  assert.match(read('src/ui/MobileApp.jsx'), /room\.logout\(\)\.then\(\(\) => setPhase\('auth'\)\)\} onError=/);
});

test('PX-012 작은 누르는 칸은 44pt(보이는 크기는 두고 ::after 로 넓힘)', () => {
  const all = css();
  for (const sel of ['.chat-chip', '.picked-chip', '.rep-retry', '.mfull-mode', '.who-btn', '.ws-chip', '.toast-action', '.svc-sec-act', '.inline-error .link-btn', '.activity-state .link-btn', '.ap-more', '.game-fair']) {
    assert.ok(all.includes(`${sel},`) || all.includes(`${sel})`), sel);
  }
  assert.match(all, /width: max\(100%, 44px\); height: max\(100%, 44px\)/);
  assert.match(all, /\.seg button, \.ai-todo-head, \.mac-row \{ min-height: var\(--tap\); \}/);
  for (const [f, re] of [['home', /memo-save \{[^}]*min-height: 36px/], ['room', /bot-line \.btn\.sm \{[^}]*min-height: 32px/], ['room', /handoff-actions \.btn\.sm \{ min-height: 34px/], ['tasks', /task-mac \.mac-chip \{ min-height: 36px/], ['review', /rv-line \{[^}]*1\.8rem/], ['reportsBlocks', /rep-open \{[^}]*30px/], ['ladder', /min-height: 32px/], ['games', /game-person \{ min-height: 36px/]]) {
    assert.doesNotMatch(read(`src/ui/${f}.css`), re, f);
  }
});
