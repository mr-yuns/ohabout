import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalCardSummary, directAllow, stripApprovals } from '../src/ui/aiState.js';

const ask = (id, key, extra = {}) => ({ id, scope: { kind: 'solo', key }, canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1, ...extra });

test('승인 띠: 지금 보는 작업의 요청만 빼고 다른 작업·서비스 봇 승인은 그대로 셈', () => {
  const list = [ask('a', 's1'), ask('b', 's2'), ask('c', 's1', { svcBot: { botId: 1 } }), ask('d', 's3')];
  assert.deepEqual(stripApprovals(list, 's1').map((a) => a.id), ['b', 'd']);
  assert.deepEqual(stripApprovals(list, '').map((a) => a.id), ['a', 'b', 'd']);
  assert.equal(stripApprovals([ask('a', 's1')], 's1').length, 0); // 다른 작업 승인이 없을 때만 비어 띠를 숨김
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
