// 채널 관리자가 구성원 내보내기(폰): Mac 정보 패널과 같은 요청·같은 글(서버 DELETE /api/rooms/:id/members/:userId).
//   · [내보내기]는 그 사람 프로필의 맨 아래와 구성원 줄을 길게 눌러 여는 시트에: 채널 관리자(canManageMembers)에게만, 나와 채널을 만든 사람은 없어요.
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

test('구성원 줄: 누르면 프로필에 내보낼 수 있는지(kick)를 넘기고, 나와 만든 사람은 빼요', async () => {
  const vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { RoomMembers } = await vite.ssrLoadModule('/src/ui/RoomDetails.jsx');
    const members = [{ userId: 1, name: '다솜' }, { userId: 2, name: '나래' }, { userId: 3, name: '라온' }];
    // 그린 줄의 onOpen 을 바로 불러 봐요(훅을 쓰는 줄은 그리지 않고 넘긴 값만)
    const seen = (props) => {
      const got = [];
      let tree = null;
      const Probe = () => { tree = RoomMembers({ members, userId: 2, createdBy: 1, onProfile: (p) => got.push([p.id, p.kick]), ...props }); return null; };
      renderToStaticMarkup(React.createElement(Probe));
      const rows = [];
      const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n?.props) { if (n.props.member) rows.push(n.props); walk(n.props.children); } };
      walk(tree);
      rows.forEach((r) => r.onOpen());
      return { got, hold: rows.filter((r) => r.onMore).map((r) => r.member.userId) };
    };
    assert.deepEqual(seen({ onKick: noop }), { got: [[1, false], [2, false], [3, true]], hold: [3] });
    assert.deepEqual(seen({}), { got: [[1, false], [2, false], [3, false]], hold: [] });
  } finally {
    await vite.close();
  }
});

test('프로필의 내보내기: 같은 요청·같은 확인 글, 끝나면 뒤로(목록에서 빠져 알림은 없음)', () => {
  const s = src('Profile.jsx');
  assert.match(s, /await room\.api\('DELETE', `\/api\/rooms\/\$\{fromRoom\}\/members\/\$\{person\.id\}`\);\s+setKickAsk\(false\);\s+haptic\('ok'\);\s+c\.back\(\);/);
  assert.match(s, /splitConfirmTitle\(t\('room\.members\.askKick', \{ name: person\.name \}\)\)/);
  assert.match(s, /\{person\.kick \? <NavRow danger chevron=\{false\} title=\{t\('room\.members\.kick'\)\}/);
});

test('정보 화면: 관리자만, 확인 시트를 거쳐 Mac 과 같은 요청', () => {
  const s = src('RoomDetails.jsx');
  assert.match(s, /const canKick = canInvite && !!\(data \? data\.canManageMembers : snapshot\?\.canManageMembers\);/);
  assert.match(s, /setData\(\{ info: out\.room, [^\n]*members: out\.members \|\| \[\], membersLite: !!out\.membersLite, membersTotal: out\.membersTotal, canManageMembers: !!out\.canManageMembers \}\);/);
  assert.match(s, /onKick=\{canKick \? \(member\) => setKickAsk\(\{ userId: member\.userId, name: member\.name \}\) : null\}/);
  assert.match(s, /await room\.api\('DELETE', `\/api\/rooms\/\$\{roomId\}\/members\/\$\{target\.userId\}`\);/);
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
