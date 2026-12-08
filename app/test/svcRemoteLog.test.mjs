// 서비스 봇 v2 6단계(나) Mac 쪽: 폰의 "내 확인 필요" 카드 시각과 실행 기록 원격 요청(electron/remoteAi.mjs).
//   · 승인 항목에 만든 시각(createdAt)을 실어 폰이 "3분 전"으로 보여요(목업 31). 모양이 틀린 값·옛 항목은 싣지 않아요.
//   · svcBots.runLog: 실행한 Mac 의 기록을 쪽으로 나눠 보내요. 첫 쪽은 단계·상태, 다음 쪽부터 결과 글 RUN_LOG_PART 글자씩.
//     잠근 body 가 서버 상한(REMOTE_BODY_MAX 256KB) 안에 들고, 이 Mac 이 실행 Mac 이 아니면 not_host, 기록이 없으면 log: null.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { REMOTE_BODY_MAX, openSigned as openFromSelf, sealSigned as sealToSelf } from '../core/remote.mjs';
import { RemoteAi, REMOTE_OPS, RUN_LOG_PART, RUN_LOG_TEXT_MAX } from '../electron/remoteAi.mjs';
import { agoText } from '../src/lib/serviceBots.js';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);

function setup({ logs = {}, host = true, approvals = [] } = {}) { // logs.changed: 기억 정리 뒤 기억이 더 바뀐 Mac(PR 13)
  const sent = [];
  const deps = {
    svcRunLog: async (botId, runId) => ({ host, log: logs[`${botId}:${runId}`] || null }),
    approvalItems: () => approvals,
    svcRevertUpkeep: async (botId, runId, force) => {
      if (!host) throw Object.assign(new Error('이 Mac은 이 봇을 실행하는 Mac이 아니에요.'), { code: 'not_host', remote: true });
      if (!force && logs.changed) throw Object.assign(new Error('기억 정리 뒤에 기억이 더 바뀌었어요.'), { code: 'changed_since', remote: true });
      return { reverted: true, marked: true, botId, runId };
    },
  };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealToSelf({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    const m = sent.find((x) => openFromSelf(x.body, ME, { id: x.id, dir: 'm2p' }).value.re === id);
    return { ...openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value, bytes: m.body.length };
  };
  return { ask };
}

test('승인 항목의 만든 시각: 폰에 그대로 실어 "3분 전", 모양이 틀린 값·옛 항목은 빼요', async () => {
  const at = new Date(Date.now() - 3 * 60e3).toISOString();
  const t = setup({ approvals: [
    { id: 1, roomId: 5, roomTitle: '배포 준비', tool: 'Bash', summary: 'npm test', detail: 'npm test', createdAt: at, svcBot: { botId: 7, botName: 'CI 지킴이', runId: 12 } },
    { id: 2, roomId: 5, tool: 'Bash', detail: 'ls', createdAt: 'nope' },
    { id: 3, roomId: 5, tool: 'Bash', detail: 'ls' },
  ] });
  const items = (await t.ask('approval.list', {})).value.items;
  assert.equal(items[0].createdAt, at);
  assert.equal(agoText(items[0].createdAt), '3분 전');
  assert.equal(items[1].createdAt, undefined);
  assert.equal(items[2].createdAt, undefined);
});

test('svcBots.runLog: REMOTE_OPS 에 있고, 첫 쪽은 단계·상태, 다음 쪽부터 글을 이어 붙이면 원문과 같아요', async () => {
  assert.ok(REMOTE_OPS.includes('svcBots.runLog'));
  const text = '가나다라마바사아자차'.repeat(9000); // 90,000자(한글 3바이트) → 글 3쪽
  const t = setup({ logs: { '7:12': { steps: ['저장소 읽기', '시험 돌리기'], text, result: 'done', platform: 'claude', startedAt: '2026-12-02T01:00:00.000Z', endedAt: '2026-12-02T01:05:00.000Z', pr: { url: 'https://github.com/o/r/pull/3', number: 3 }, secretPath: '/Users/me/.ssh' } } });
  const first = await t.ask('svcBots.runLog', { botId: 7, runId: 12, part: 0 });
  assert.equal(first.ok, true);
  assert.deepEqual(first.value.log.steps, ['저장소 읽기', '시험 돌리기']);
  assert.equal(first.value.log.textLength, text.length);
  assert.equal(first.value.parts, 1 + Math.ceil(text.length / RUN_LOG_PART));
  assert.equal(first.value.log.pr.number, 3);
  assert.equal(JSON.stringify(first.value).includes('.ssh'), false, '정해 둔 값만 실어요');
  let joined = '';
  for (let part = 1; part < first.value.parts; part += 1) {
    const r = await t.ask('svcBots.runLog', { botId: 7, runId: 12, part });
    assert.equal(r.ok, true);
    assert.ok(r.bytes <= REMOTE_BODY_MAX, `쪽 ${part}: ${r.bytes}`);
    joined += r.value.text;
  }
  assert.equal(joined, text);
  assert.equal((await t.ask('svcBots.runLog', { botId: 7, runId: 12, part: first.value.parts })).error.code, 'bad_request');
});

test('svcBots.runLog: 아주 긴 글은 RUN_LOG_TEXT_MAX 에서 자르고(cut), 단계는 100개까지', async () => {
  const t = setup({ logs: { '7:13': { steps: Array.from({ length: 130 }, (_, i) => `단계 ${i}`), text: 'x'.repeat(RUN_LOG_TEXT_MAX + 10) } } });
  const first = (await t.ask('svcBots.runLog', { botId: 7, runId: 13 })).value;
  assert.equal(first.log.cut, true);
  assert.equal(first.log.steps.length, 100);
  assert.equal(first.log.stepsCut, 30);
  assert.equal(first.parts, 1 + RUN_LOG_TEXT_MAX / RUN_LOG_PART);
});

test('svcBots.runLog: 이 Mac 이 실행 Mac 이 아니면 not_host, 실행 Mac 인데 기록이 없으면 log: null, 번호가 틀리면 bad_request', async () => {
  assert.equal((await setup({ host: false }).ask('svcBots.runLog', { botId: 7, runId: 12 })).error.code, 'not_host');
  assert.deepEqual((await setup({ host: true }).ask('svcBots.runLog', { botId: 7, runId: 12 })).value, { log: null, parts: 0 });
  for (const args of [{ botId: 'x', runId: 1 }, { botId: 1, runId: -1 }, { botId: 1, runId: 1, part: 1.5 }]) {
    assert.equal((await setup().ask('svcBots.runLog', args)).error.code, 'bad_request');
  }
});

test('svcBots.revertUpkeep(PR 13): 실행 Mac 이 되돌리고, 아니면 not_host, 정리 뒤 바뀜은 changed_since → force 로 다시, 값이 틀리면 bad_request', async () => {
  assert.ok(REMOTE_OPS.includes('svcBots.revertUpkeep'));
  assert.deepEqual((await setup().ask('svcBots.revertUpkeep', { botId: 7, runId: 30 })).value, { reverted: true, marked: true, botId: 7, runId: 30 });
  assert.equal((await setup({ host: false }).ask('svcBots.revertUpkeep', { botId: 7, runId: 30 })).error.code, 'not_host');
  const t = setup({ logs: { changed: true } });
  assert.equal((await t.ask('svcBots.revertUpkeep', { botId: 7, runId: 30 })).error.code, 'changed_since');
  assert.equal((await t.ask('svcBots.revertUpkeep', { botId: 7, runId: 30, force: true })).value.reverted, true);
  for (const args of [{ botId: 'x', runId: 1 }, { botId: 1, runId: 0 }, { botId: 1, runId: 1, force: 'yes' }]) {
    assert.equal((await setup().ask('svcBots.revertUpkeep', args)).error.code, 'bad_request');
  }
});

test('svcBots.runLog: 코드로 남은 걸음은 stepCodes 로 싣고, steps 는 같은 걸음을 이 Mac 의 언어로 그린 글이에요', async () => {
  const t = setup({ logs: { '7:14': { steps: ['@work', '@more:1:3', 'Bash 실행'], text: '' } } });
  const log = (await t.ask('svcBots.runLog', { botId: 7, runId: 14, part: 0 })).value.log;
  assert.deepEqual(log.stepCodes, ['@work', '@more:1:3', 'Bash 실행']);
  assert.deepEqual(log.steps, ['일하는 중', '앞 메시지를 더 읽는 중 (1/3)', 'Bash 실행']);
});
