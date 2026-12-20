// 폰 홈 숫자 카드가 Mac 홈·에이전트 탭 띠·눌러 연 목록과 같은 수를 보여요(2026-12-18 전수 검사 PH-001·PH-002).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardStats } from '@app/lib/homeBoard.js';
import { waitCounts } from '@app/lib/waitCounts.js';
import { approvalStripText } from '../src/ui/aiState.js';
import { en, ko } from './support/dict.mjs';

const src = readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8');

// 폰 승인 요청 모양(scope): 한 작업(k)에 요청 2건 + 다른 작업(j) 1건 + 채널의 내 AI 1건 = 요청 4건, 작업 3개
const asks = [
  { id: 1, ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 배포 스크립트 점검' },
  { id: 2, ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 배포 스크립트 점검' },
  { id: 3, ai: 'codex', scope: { kind: 'solo', key: 'j' }, roomTitle: '에이전트 · 정리' },
  { id: 4, ai: 'claude', scope: { kind: 'room', roomId: 7 }, kind: 'choice', roomTitle: '제품' },
];

test('PH-002 답을 기다리는 작업: 승인 요청 건수가 아니라 작업 수(에이전트 탭 띠와 같은 3)', () => {
  assert.equal(waitCounts({ agentRequests: asks }).agentTasks, 3);
  assert.match(approvalStripText(asks), /^작업 3개가 승인·답을 기다려요/);
  assert.match(src, /const waitN = waitCounts\(\{ agentRequests: asks \}\)\.agentTasks;/);
  assert.doesNotMatch(src, /const waitN = asks\.length;/, '요청 건수(4)를 작업 수로 보이지 않아요');
  // 화면 읽기 글은 작업 수와, 누르면 열리는 승인 요청 화면의 건수를 함께 읽어요
  assert.match(src, /t\('mobile\.home\.waitAria', \{ n: waitN, asks: asks\.length \}\)/);
  assert.equal(ko('mobile.home.waitAria', { n: 3, asks: 4 }), '답을 기다리는 작업 3개, 승인 요청 4건');
  assert.equal(en('mobile.home.waitAria', { n: 1, asks: 2 }), 'Waiting on you, 1 task, 2 approval requests');
});

test('PH-001 오늘 끝난 작업: 승인을 기다리는 작업은 끝남으로 세지 않아요(눌러 연 목록 doneToday 와 같은 수)', () => {
  const now = new Date();
  const at = now.getTime();
  const rows = [{ key: 'k', at }, { key: 'a', at }, { key: 'b', at }];
  const waiting = new Map([['k', 'approval']]);
  assert.equal(boardStats({ rows, now }).doneN, 3, 'waiting 을 안 넘기면 기다리는 작업까지 셈(고치기 전)');
  assert.equal(boardStats({ rows, waiting, now }).doneN, 2);
  assert.match(src, /const stats = boardStats\(\{ rows: c\.alertTasks \|\| \[\], waiting, unread \}\);/);
  // 카드를 누르면 여는 작업(MF-01)도 같은 waiting 으로 빼고 고른 가장 최근 것
  assert.match(src, /const openDone = \(\) => \{ const row = doneToday\(c\.alertTasks \|\| \[\], waiting\)\[0\]; return row \? onOpenTask\(row\) : onTab\('ai'\); \};/);
});
