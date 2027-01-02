// 채널에 둔 서비스 봇의 이름("@Everyone Digest"·"@전체 알림")을 폰이 모두 부르기로 읽지 않는지(Mac 과 같은 @app/lib/mentions.js callsEveryone).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';

const { usePlacedBots } = await load('ui/placedBots.js');
const { messageRequest } = await load('ui/roomDraft.js');
const { editPicks } = await load('ui/messageEdit.js');
const members = [{ userId: 1, name: '나' }, { userId: 2, name: '가나' }];
const placed = [{ id: 3, name: 'Everyone Digest' }, { id: 4, name: '전체 알림' }];

test('봇 이름을 적어 보내거나 고쳐도 모두를 부르지 않고, 진짜 모두 부르기는 그대로', () => {
  const sent = (text) => !!messageRequest({ text, rawText: text }, { members, meId: 1, placed }).meta?.mentionAll;
  const message = { id: 9, kind: 'chat', authorId: 1, body: '처음', meta: {} };
  const edited = (text) => editPicks(message, text, members, 1, false, placed).mentionAll;
  for (const call of [sent, edited]) {
    assert.deepEqual(['@Everyone Digest 요약', '@전체 알림 켜 줘', '@전체 알림 말고 @모두 봐 주세요', '@Everyone 확인'].map(call), [false, false, true, true]);
  }
});

test('채널에 들어오면 봇 목록을 읽고, 봇을 두거나 빼면 다시 읽음. 꺼진 계정·다이렉트 메시지에서는 묻지 않음', async (t) => {
  const asked = []; const listeners = new Set(); let bots = placed;
  const room = quietRoom({ epoch: 1, api: async (...a) => { asked.push(a.join(' ')); return { bots, runs: [] }; }, on: (_, fn) => listeners.add(fn), off: (_, fn) => listeners.delete(fn) });
  const Probe = ({ id, on }) => React.createElement('p', null, usePlacedBots(room, id, on).map((b) => b.name).join(','));
  const page = await phone(t);
  await page.open(Probe, { id: 7, on: false }); await page.settle();
  assert.deepEqual([asked, page.text()], [[], '']);
  await page.open(Probe, { id: 7, on: true }); await page.settle();
  assert.deepEqual([asked, page.text()], [['GET /api/rooms/7/svc-bots'], 'Everyone Digest,전체 알림']);
  bots = [placed[0]];
  await page.run(async () => { for (const fn of listeners) fn({ type: 'event', roomId: 7, event: 'svc.placed' }); }); await page.settle();
  assert.equal(page.text(), 'Everyone Digest');
  room.epoch = 2; // 다른 계정으로 로그인하면 앞 계정이 본 것을 쓰지 않음
  await page.open(Probe, { id: 8, on: true }); await page.settle();
  assert.equal(asked.at(-1), 'GET /api/rooms/8/svc-bots');
});

test('채널 진행 카드: 받은 실행으로 걸린 시간, Mac 을 기다리면 언제까지(Mac 카드와 같음), svc.run 소식으로 바뀜', async (t) => {
  const { SvcRunCard } = await load('ui/SvcMessage.jsx');
  const { cardText } = await import('../../app/electron/serviceBots/post.mjs');
  const until = new Date(Date.now() + 86400000 * 3).toISOString();
  const listeners = new Set();
  const room = quietRoom({ epoch: 1, api: async () => ({ bots: placed, runs: [{ id: 40, state: 'waiting_mac', expiresAt: until }] }), on: (_, fn) => listeners.add(fn), off: (_, fn) => listeners.delete(fn) });
  const card = (state) => ({ id: 5, authorId: 2, authorIsAi: true, body: cardText({ state, step: '로그 읽기' }), meta: { svcBot: { id: 3, name: '정리 봇', run: 40 }, svcAskedBy: 1 } });
  const Probe = ({ m }) => { usePlacedBots(room, 7, true); return React.createElement(SvcRunCard, { m, room, names: [], me: { id: 1, features: {} }, toast: () => {} }); };
  const page = await phone(t);
  await page.open(Probe, { m: card('requeued') }); await page.settle();
  assert.match(page.text(), /주인 Mac이 꺼져 있어 기다려요 · .+까지/);
  await page.run(async () => { for (const fn of listeners) fn({ type: 'event', roomId: 7, event: 'svc.run', data: { id: 40, state: 'running', startedAt: new Date(Date.now() - 65000).toISOString() } }); });
  await page.open(Probe, { m: card('running') }); await page.settle();
  assert.match(page.text(), /로그 읽기1분 5초째/);
});
