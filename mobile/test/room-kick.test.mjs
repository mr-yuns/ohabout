// 채널 관리자가 구성원 내보내기(폰): Mac 정보 패널과 같은 요청·같은 글(서버 DELETE /api/rooms/:id/members/:userId).
//   · 구성원 화면의 [내보내기]: 채널 관리자(canManageMembers)에게만, 나와 채널을 만든 사람 줄에는 없어요.
//   · 위험 확인 시트를 거쳐 서버에 보내고, 끝나면 알림. 내보내진 사람의 폰은 "‘…’ 채널에서 내보내졌어요"를 알려요.
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
const noop = () => {};

test('구성원 화면: onKick 을 받으면 나와 만든 사람을 뺀 줄마다 [내보내기], 받지 않으면 없음', async () => {
  const vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { RoomMembers } = await vite.ssrLoadModule('/src/ui/RoomDetails.jsx');
    const members = [{ userId: 1, name: '다솜' }, { userId: 2, name: '나래' }, { userId: 3, name: '라온' }];
    const html = renderToStaticMarkup(React.createElement(RoomMembers, { members, onProfile: noop, userId: 2, createdBy: 1, onKick: noop }));
    const kicks = [...html.matchAll(/class="icon-btn room-member-kick" aria-label="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(kicks, [ko('room.members.kickOf', { name: '라온' })]); // 나(나래)와 만든 사람(다솜)은 없음
    assert.equal((html.match(/class="has-kick"/g) || []).length, 1);
    const plain = renderToStaticMarkup(React.createElement(RoomMembers, { members, onProfile: noop, userId: 2, createdBy: 1 }));
    assert.doesNotMatch(plain, /room-member-kick/);
  } finally {
    await vite.close();
  }
});

test('정보 화면: 관리자만, 확인 시트를 거쳐 Mac 과 같은 요청, 끝나면 알림', () => {
  const s = src('RoomDetails.jsx');
  assert.match(s, /const canKick = canInvite && !!\(data \? data\.canManageMembers : snapshot\?\.canManageMembers\);/);
  assert.match(s, /setData\(\{ info: out\.room, members: out\.members \|\| \[\], membersLite: !!out\.membersLite, membersTotal: out\.membersTotal, canManageMembers: !!out\.canManageMembers \}\);/);
  assert.match(s, /onKick=\{canKick \? \(member\) => setKickAsk\(\{ userId: member\.userId, name: member\.name \}\) : null\}/);
  assert.match(s, /await room\.api\('DELETE', `\/api\/rooms\/\$\{roomId\}\/members\/\$\{target\.userId\}`\);/);
  assert.match(s, /toast\?\.\(t\('room\.members\.kicked', \{ name: target\.name \}\)\);/);
  assert.match(s, /splitConfirmTitle\(t\('room\.members\.askKick', \{ name: kickAsk\.name \}\)\)/);
  assert.match(s, /confirm=\{t\('room\.members\.kick'\)\} danger onConfirm=\{kick\}/);
  assert.equal(ko('room.members.kick'), '내보내기');
  assert.equal(en('room.members.kick'), 'Remove');
});

test('내보내진 사람의 폰: 목록을 다시 받고 Mac 과 같은 글로 알려요', () => {
  const s = src('MobileApp.jsx');
  assert.match(s, /m\.event === 'member\.changed' && m\.data\?\.removed === true && m\.data\.left === room\.user\?\.id/);
  assert.match(s, /toast\(tNow\('nav\.app\.removedFrom', \{ title: roomsRef\.current\.find\(\(r\) => r\.id === Number\(m\.roomId\)\)\?\.title \|\| '' \}\), 'info'\);/);
  assert.equal(ko('nav.app.removedFrom', { title: '배포 준비' }), '‘배포 준비’ 채널에서 내보내졌어요.');
  assert.equal(en('nav.app.removedFrom', { title: 'Deploy' }), 'You were removed from "Deploy".');
});
