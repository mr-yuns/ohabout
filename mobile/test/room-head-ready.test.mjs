// 방 머리(2026-12-22 QA MO-11): 방을 받기 전에도 두 줄이 다 있어, 받은 뒤 머리가 커지며 대화를 밀지 않아요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: RoomScreen } = await server.ssrLoadModule('/src/ui/RoomScreen.jsx');
const noop = () => {};
const room = { epoch: 1, on: () => noop, off: noop, api: async () => ({}), content: { deletedFiles: new Set(), on: noop, off: noop }, remote: { mac: null, macs: [], on: () => noop, off: noop, solo: {} } };
const head = (props) => renderToStaticMarkup(React.createElement(RoomScreen, {
  room, roomId: 7, me: { id: 1, name: '나' }, turn: { questions: [], decisions: [] }, onBack: noop, onThread: noop, onTurnChanged: noop, onProfile: noop, toast: noop,
  titleHint: '배포 준비', app: { user: { id: 1 }, rooms: [{ id: 7, title: '배포 준비', visibility: 'private', memberCount: 4, kind: 'feature', stage: 's4' }] }, ...props,
})).match(/<header[\s\S]*?<\/header>/)[0];

test('받기 전: 채널 목록이 아는 이름·공개 범위·구성원 수로 두 줄, 누르면 아직 열리지 않음', () => {
  const html = head();
  assert.match(html, /<header class="bar">/);
  assert.match(html, /class="room-details-trigger" aria-label="배포 준비, 비공개 채널, 구성원 4명, 채널 정보"[^>]*aria-disabled="true"/);
  assert.match(html, /<span class="room-details-trigger-sub">구성원 4명<\/span>/);
});

test('목록에 없는 방·1:1 대화·스레드도 둘째 줄 자리가 있음', () => {
  assert.match(head({ app: { user: { id: 1 }, rooms: [] } }), /aria-label="배포 준비, 채널 정보"[\s\S]*<span class="room-details-trigger-sub">\u00a0<\/span>/);
  assert.match(head({ dmHint: true, app: { user: { id: 1 }, rooms: [{ id: 7, title: '김동료', memberCount: 2, dm: { userId: 3 } }] } }), /<span class="room-details-trigger-sub">다이렉트 메시지<\/span>/);
  assert.match(head({ threadId: 5 }), /<h1>스레드<\/h1><p>배포 준비<\/p>/);
});
