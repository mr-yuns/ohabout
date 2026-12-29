// 답을 기다리는 작업·오늘 끝난 작업을 세는 규칙이 Mac 홈과 같아요(2026-12-18 전수 검사 PH-001·PH-002). 탭 배지·띠에 보이는 수는 one-word-one-count·list-root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardStats } from '@app/lib/homeBoard.js';
import { waitCounts } from '@app/lib/waitCounts.js';
import { waitingTotal } from '../src/ui/aiState.js';
import { ko } from './support/dict.mjs';

const src = readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8');

// 폰 승인 요청 모양(scope): 한 작업(k)에 요청 2건 + 다른 작업(j) 1건 + 채널의 내 AI 1건 = 요청 4건, 작업 3개
const asks = [
  { id: 1, ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 배포 스크립트 점검' },
  { id: 2, ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 배포 스크립트 점검' },
  { id: 3, ai: 'codex', scope: { kind: 'solo', key: 'j' }, roomTitle: '에이전트 · 정리' },
  { id: 4, ai: 'claude', scope: { kind: 'room', roomId: 7 }, kind: 'choice', roomTitle: '제품' },
];

test('PH-002 답을 기다리는 작업: 승인 요청 건수가 아니라 작업 수(배지·띠·알림과 같은 3)', () => {
  assert.equal(waitCounts({ agentRequests: asks }).agentTasks, 3);
  assert.equal(waitingTotal(asks), 3);
  // 서비스 봇의 확인도 에이전트 탭 배지처럼 더해요(S2B-25: 봇이 승인을 기다리는데 0이었어요)
  assert.equal(waitingTotal([...asks, { id: 5, ai: 'claude', svcBot: { botId: 3 } }]), 4);
  assert.equal(ko('mobile.approvals.waitTasks', { n: 3 }), '답을 기다리는 작업 3개');
});

test('PH-001 오늘 끝난 작업: 승인을 기다리는 작업은 끝남으로 세지 않아요(눌러 연 목록 doneToday 와 같은 수)', () => {
  const now = new Date();
  const at = now.getTime();
  const rows = [{ key: 'k', at }, { key: 'a', at }, { key: 'b', at }];
  const waiting = new Map([['k', 'approval']]);
  assert.equal(boardStats({ rows, now }).doneN, 3, 'waiting 을 안 넘기면 기다리는 작업까지 셈(고치기 전)');
  assert.equal(boardStats({ rows, waiting, now }).doneN, 2);
  assert.equal(boardStats({ rows: [...rows, { key: 'f', at, failed: true }], waiting, now }).doneN, 2, '실패로 끝난 작업은 끝난 작업으로 세지 않음(정하신 것 30)');
  assert.match(src, /return doneRows\(\{ rows, waiting, now \}\);/, '눌러 연 목록도 Mac 과 같은 함수');
});

test('채널에서 승인·답을 기다리거나 일하는 작업은 폰의 오늘 끝난 작업에서 빠짐: 홈·목록·에이전트 줄이 쓰는 한 자료에 붙임', async () => {
  const { withRoomAsks, doneRows } = await import('@app/lib/homeBoard.js');
  const rows = [{ key: 'c', ai: 'claude', at: Date.now(), channel: { roomId: 7, workspace: true } }, { key: 'd', ai: 'claude', at: Date.now(), busy: true, channel: { roomId: 8, workspace: true } }];
  assert.deepEqual([doneRows({ rows: withRoomAsks(rows, asks) }).length, doneRows({ rows: withRoomAsks(rows, []) }).length], [0, 1]);
  assert.match(readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8'), /const alertTasks = useMemo\(\(\) => withRoomAsks\(taskRows, asked\.list\), \[taskRows, asked\.list\]\);/);
});
