import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalCardSummary, directAllow, stripApprovals } from '../src/ui/aiState.js';

const ask = (id, key, extra = {}) => ({ id, scope: { kind: 'solo', key }, canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1, ...extra });

test('승인 띠(r3 D4): 지금 보는 방·작업의 요청만, 다른 방·작업의 요청은 띠에 올리지 않음', () => {
  const room = (id, roomId) => ({ id, scope: { kind: 'room', roomId }, ai: 'claude', canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1 });
  const list = [room('r5', 5), room('r6', 6), ask('a', 's1', { ai: 'claude' }), ask('b', 's2', { ai: 'claude' })];
  assert.deepEqual(stripApprovals(list, 5).map((a) => a.id), ['r5'], '이 방의 요청만');
  assert.deepEqual(stripApprovals(list, 7).map((a) => a.id), [], '요청이 없는 방은 띠 없음');
  assert.deepEqual(stripApprovals(list, 'solo:claude:s2').map((a) => a.id), ['b'], '이 작업의 요청만');
  assert.deepEqual(stripApprovals(list, 'solo:claude:s1', 's1'), [], '보고 있는 작업의 요청은 입력칸 위 카드에 있어 띠에서 빼요');
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /const stripList = stripApprovals\(approvals\.list, stripHere, topKey\);/);
});

test('폰 작업 화면 카드도 목록 카드처럼 바로 허용은 directAllow 일 때만', () => {
  assert.equal(directAllow(ask('a', 's1')), true);
  assert.equal(directAllow(ask('a', 's1', { detail: Array(20).fill('x').join('\n'), lines: 20 })), false);
  assert.equal(directAllow(ask('a', 's1', { outside: true })), false);
  assert.equal(directAllow(ask('a', 's1', { context: { kind: 'question' } })), false);
  const src = readFileSync(new URL('../src/ui/Approvals.jsx', import.meta.url), 'utf8');
  const card = src.slice(src.indexOf('export function ApprovalCard'), src.indexOf('export function ApprovalStrip'));
  assert.match(card, /const direct = directAllow\(a\)/);
  assert.match(card, /direct\s*\?\s*<Busy className="btn primary" onClick=\{\(\) => onRespond\(a, 'once'\)\}/);
});

test('12줄 넘는 요청은 카드 요약이 고정 글', () => {
  assert.equal(approvalCardSummary(ask('a', 's1', { summary: '테스트를 돌려요' })), '테스트를 돌려요');
  assert.match(approvalCardSummary(ask('a', 's1', { summary: '짧아요', lines: 30 })), /30줄로 길어요/);
});
