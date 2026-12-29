// 목록 새로 고침은 당겨서(앱 공통 규칙): 폰의 설정 › 내 신고·차단한 사용자는 데스크톱 부품(ReportHistory·BlockedUsers)을 그대로 쓰므로
// 큰 [목록 새로 고침] 단추 없이 당겨서 새로 고침 표시(PullRefresh)가 목록 맨 위에 그려지는지 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { askPlace } from '../../app/core/viewAsks.mjs';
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
    // 폰 공통 당김 칸(usePull)이 화면 맨 위에, 목록은 그 아래(Mac 의 PullRefresh 는 쓰지 않음)
    assert.match(reports, /<div class="scroll grouped"><div class="pull" style="height:0" aria-hidden="true"><\/div><section class="reports-wrap" aria-label="내 신고 목록" aria-busy="true">/);
    assert.doesNotMatch(reports, /pull-refresh/);
    assert.doesNotMatch(reports, />목록 새로 고침</);
    const blocks = renderToStaticMarkup(React.createElement(BlocksPage, { room, onBack: noop }));
    assert.match(blocks, /<div class="scroll grouped"><div class="pull" style="height:0" aria-hidden="true"><\/div><section class="reports-wrap" aria-label="차단한 사용자">/);
  } finally {
    await server.close();
  }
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
    const { noticePlace } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const rooms = [{ id: 8, title: '이동료', dm: { userId: 3 } }, { id: 7, title: '쇼핑몰' }];
    assert.deepEqual(askPlace({ kind: 'room', targetId: 8, targetName: '다이렉트 메시지' }, rooms[0]), { target: '이동료', kind: 'dm' });
    assert.deepEqual(askPlace({ kind: 'room', targetId: 8 }, rooms[0]), { target: '이동료', kind: 'dm' });
    assert.deepEqual(askPlace({ kind: 'room', targetId: 7, targetName: '쇼핑몰' }, rooms[1]), { target: '쇼핑몰', kind: 'room' });
    assert.equal(noticePlace({ roomId: 8, roomTitle: '다이렉트 메시지' }, rooms), '이동료 님과의 다이렉트 메시지');
    assert.equal(noticePlace({ roomId: 7, roomTitle: '쇼핑몰' }, rooms), '쇼핑몰');
  } finally {
    await server.close();
  }
});

test('맨 위에서 위로 미는 손가락(목록 스크롤)은 당김을 시작하지 않아 화면을 다시 그리지 않음(2026-12 2차 측정: 홈 스크롤마다 227개 다시 그림)', () => {
  const src = readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  const move = src.slice(src.indexOf('onTouchMove: (e) => {'), src.indexOf('onTouchEnd: () => release('));
  const guard = move.indexOf('if (!gesture.current && dy <= 0) { start.current = null; return; }');
  assert.ok(guard > 0, '멀어지는 쪽 첫 움직임에서 당김을 끝내는 줄');
  assert.ok(guard < move.indexOf('setDragging(true)'), '상태를 바꾸기 전에 걸러요');
});
