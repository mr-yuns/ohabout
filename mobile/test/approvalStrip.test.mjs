import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as aiState from '../src/ui/aiState.js';
import { approvalCardSummary, approvalRoomName, approvalWhere, directAllow, dockScope, stripApprovals } from '../src/ui/aiState.js';

const ask = (id, key, extra = {}) => ({ id, scope: { kind: 'solo', key }, canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1, ...extra });

test('승인 띠: 시트가 저절로 열리지 않으므로 다른 방·작업의 요청까지 모두 알리고, 보고 있는 작업의 것만 뺌(2026-12-23 확정 5번)', () => {
  const room = (id, roomId) => ({ id, scope: { kind: 'room', roomId }, ai: 'claude', canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1 });
  const list = [room('r5', 5), room('r6', 6), ask('a', 's1', { ai: 'claude' }), ask('b', 's2', { ai: 'claude' })];
  assert.deepEqual(stripApprovals(list).map((a) => a.id), ['r5', 'r6', 'a', 'b'], '어느 화면이든 모두');
  assert.deepEqual(stripApprovals(list, dockScope({ kind: 'homeAi.chat', params: { key: 's1' } })).map((a) => a.id), ['r5', 'r6', 'b'], '보고 있는 작업의 요청은 입력칸 위 카드에 있어 띠에서 빼요');
  assert.deepEqual(stripApprovals(null), []);
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /const seen = dockScope\(stack\.at\(-1\)\);[^]*const stripList = stripApprovals\(approvals\.list, seen\);/);
  // 채널 작업 공간도 그 채널의 것은 입력칸 위 카드에 있어요(S2A-84). 채널 화면에는 카드가 없어 띠로 알려요
  assert.deepEqual(stripApprovals(list, dockScope({ kind: 'channelAi.room', params: { roomId: 5 } })).map((a) => a.id), ['r6', 'a', 'b']);
  assert.deepEqual(stripApprovals(list, dockScope({ kind: 'room', params: { roomId: 5 } })).map((a) => a.id), ['r5', 'r6', 'a', 'b']);
  // 서비스 봇의 요청은 그 봇 화면에서만 빼요(그 화면의 입력칸 위 카드에 있어요)
  const bots = [...list, { ...room('v3', 5), svcBot: { botId: 3 } }, { ...room('v4', 5), svcBot: { botId: 4 } }];
  assert.deepEqual(stripApprovals(bots, dockScope({ kind: 'svcBot.chat', params: { botId: 3 } })).map((a) => a.id), ['r5', 'r6', 'a', 'b', 'v4']);
  assert.deepEqual(stripApprovals(bots, dockScope({ kind: 'homeAi.chat', params: { key: 's1' } })).map((a) => a.id), ['r5', 'r6', 'b', 'v3', 'v4']);
});

test('폰 작업 화면 카드도 목록 카드처럼 바로 허용은 directAllow 이고 접히거나 잘린 것이 없을 때만', () => {
  assert.equal(directAllow(ask('a', 's1')), true);
  assert.equal(directAllow(ask('a', 's1', { outside: true })), true);
  const src = readFileSync(new URL('../src/ui/Approvals.jsx', import.meta.url), 'utf8');
  const card = src.slice(src.indexOf('export const ApprovalCard'), src.indexOf('export function ApprovalStrip'));
  assert.match(card, /const direct = directAllow\(a\) && !hides && !cut;/);
  assert.match(card, /direct\s*\?\s*<Busy className="btn primary" onClick=\{\(\) => onRespond\(a, 'once'\)\}/);
});

test('12줄 넘는 요청은 카드 요약이 고정 글', () => {
  assert.equal(approvalCardSummary(ask('a', 's1', { summary: '테스트를 돌려요' })), '테스트를 돌려요');
  assert.match(approvalCardSummary(ask('a', 's1', { summary: '짧아요', lines: 30 })), /30줄을 끝까지 확인한 뒤/);
});

test('승인 띠와 [답을 기다리는 작업] 카드의 작업 이름은 목록과 같음: 목록에 있으면 그 이름, 아직 없으면 Mac 이 보낸 이름', () => {
  const first = '에이전트 · 메모에 태그를 붙이는 기능을 넣고 싶어. 먼저 계획부터 세워 줘';
  const room = { id: 'r', scope: { kind: 'room', roomId: 5 }, roomTitle: '배포', dm: false };
  const list = [ask('a', 's1', { roomTitle: first }), ask('b', 's2', { roomTitle: first }), ask('c', 's3', { roomTitle: first }), room];
  const named = aiState.namedAsks(list, [{ key: 's1', name: '메모 태그 기능' }, { key: 's3', name: 'src/a.js 와 /tmp/b 고치기' }, { key: 's2', name: '' }]);
  assert.equal(approvalRoomName(named[0]), '메모 태그 기능', '띠');
  assert.equal(approvalWhere(named[0]), '‘메모 태그 기능’', '카드');
  assert.equal(approvalRoomName(named[1]), approvalRoomName(list[1]), '이름을 모르면 받은 이름');
  assert.equal(approvalRoomName(named[2]), 'src/a.js 와 /tmp/b 고치기', '목록의 이름은 자르지 않고 그대로');
  assert.equal(named[3], room, '채널의 요청은 그대로');
  const same = [ask('b', 's2', { roomTitle: first })];
  assert.equal(aiState.namedAsks(same, []), same);
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /namedAsks\(asked\.list, alertTasks\)/);
});
