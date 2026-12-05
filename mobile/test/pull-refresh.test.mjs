// 목록 새로 고침은 당겨서(앱 공통 규칙): 폰의 설정 › 내 신고·차단한 사용자는 데스크톱 부품(ReportHistory·BlockedUsers)을 그대로 쓰므로
// 큰 [목록 새로 고침] 단추 없이 당겨서 새로 고침 표시(PullRefresh)가 목록 맨 위에 그려지는지, 질문 목록 머리 줄에 새로고침 단추가 없는지 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};

test('설정 › 내 신고·차단한 사용자: 단추 없이 당겨서 새로 고침 표시가 목록 맨 위에 있음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ReportsPage, BlocksPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const room = { api: async () => ({ items: [], next: null }) };
    const reports = renderToStaticMarkup(React.createElement(ReportsPage, { room, onBack: noop }));
    assert.match(reports, /<div class="scroll grouped"><section class="reports-wrap" aria-label="내 신고 목록" aria-busy="true"><div class="pull-refresh" data-state="idle" aria-hidden="true">/);
    assert.match(reports, /위로 당겨 새로 고침/);
    assert.doesNotMatch(reports, />목록 새로 고침</);
    const blocks = renderToStaticMarkup(React.createElement(BlocksPage, { room, onBack: noop }));
    assert.match(blocks, /<section class="reports-wrap" aria-label="차단한 사용자"><div class="pull-refresh"/);
  } finally {
    await server.close();
  }
});

test('나에게 온 질문: 머리 줄의 새로고침 단추 없이 목록을 당겨서 새로 고침', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { Questions } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const html = renderToStaticMarkup(React.createElement(Questions, { room: { api: async () => ({}) }, turn: { list: { questions: [] } }, onOpen: noop, onRefresh: async () => {}, onBack: noop, toast: noop }));
    assert.match(html, /나에게 온 질문/);
    assert.doesNotMatch(html, /aria-label="새로고침"/);
  } finally {
    await server.close();
  }
  // 같은 화면의 당기기(usePull)는 그대로
  assert.match(readFileSync(new URL('../src/ui/Notices.jsx', import.meta.url), 'utf8'), /export function Questions[\s\S]*?const \{ bind, indicator \} = usePull\(onRefresh\);/);
});

// 에이전트 탭 칩 줄을 좌우로 밀면 화면이 위아래로도 움직여 칩이 가려지고 새로 고침까지 걸리던 결함(사용자 제보, 2026-11-30).
test('가로로 미는 줄: 칩 줄은 좌우로만 밀리고, 가로 움직임이나 가로 줄에서 시작한 손가락은 새로 고침을 걸지 않음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { pullDirection, H_SCROLL } = await server.ssrLoadModule('/src/ui/parts.jsx');
    assert.equal(pullDirection(2, 3), 'wait');
    assert.equal(pullDirection(30, 8), 'side');
    assert.equal(pullDirection(-25, 10), 'side');
    assert.equal(pullDirection(4, 40), 'vertical');
    for (const sel of ['.chat-chips', '.marble-maps']) assert.ok(H_SCROLL.includes(sel), sel);
  } finally {
    await server.close();
  }
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.chat-chips \{ touch-action: pan-x pinch-zoom; overscroll-behavior-x: contain; \}/);
  const parts = readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /const sideways = e\.target\?\.closest\?\.\(H_SCROLL\);/);
});

test('열쇠 확인 요청·알림이 온 곳: 서버가 다이렉트 메시지의 이름으로 보내는 "다이렉트 메시지"는 이름으로 쓰지 않고 방 줄의 상대 이름을 씀', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { askTarget, noticePlace } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const rooms = [{ id: 8, title: '이동료', dm: { userId: 3 } }, { id: 7, title: '쇼핑몰' }];
    assert.equal(askTarget({ kind: 'room', targetId: 8, targetName: '다이렉트 메시지' }, rooms), '이동료 님과의 다이렉트 메시지를 보려는 요청');
    assert.equal(askTarget({ kind: 'room', targetId: 8 }, rooms), '이동료 님과의 다이렉트 메시지를 보려는 요청');
    assert.equal(askTarget({ kind: 'room', targetId: 7, targetName: '쇼핑몰' }, rooms), '‘쇼핑몰’ 채널의 메시지를 보려는 요청');
    assert.equal(noticePlace({ roomId: 8, roomTitle: '다이렉트 메시지' }, rooms), '이동료 님과의 다이렉트 메시지');
    assert.equal(noticePlace({ roomId: 7, roomTitle: '쇼핑몰' }, rooms), '쇼핑몰');
  } finally {
    await server.close();
  }
});
