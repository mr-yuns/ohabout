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
