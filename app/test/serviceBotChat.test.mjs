// 서비스 봇 대화(설계안 7.3 대화 탭·7.3.5 설정 카드)의 Mac 쪽: 봇 대화(kind 'chat')·[지금 실행](manual) 실행, 설정 제안 블록을 주인 대화에서만 받기,
// 화면 통로(ipc.ask·runNow·maxRuns). 서버는 메모리 가짜, 플랫폼은 가짜 실행부예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { openAtRest, sealAtRest, sealOwned } from '../core/sealed.mjs';
import { openOwnerAsk, sealInbox, sealOwnerAsk } from '../core/serviceBotInbox.mjs';
import { suggestionAsk } from '../core/serviceBotAuto.mjs';
import { isServiceBotControlApi } from '../electron/ipcGuard.mjs';
import { SvcRunner } from '../electron/serviceBots/runner.mjs';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { createExecute } from '../electron/serviceBots/execute.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { until as wait } from './support/until.mjs';
// 이 Mac 이 이미 받아들인 권한 방식(권한이 넓어질 때의 확인은 serviceBotRunner.test.mjs 에서 따로 봐요)
const ACCEPTED = { get: () => 'bypass', set() {} };

const OWNER = 7;
const OTHER = 8;
const ROOM = 50;
const me = (() => { const k = generateKeyPair(); return { userId: OWNER, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() }; })();
const iid = (n) => `${'B'.repeat(20)}${String(n).padStart(2, '0')}`;
const bot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard', ownerId: OWNER, hostDevice: 'mac-a', state: 'on', rev: 1, sealed: sealOwned({ platform: 'claude', permission: 'bypass' }, me, { key: 'svcbot:3', rev: 1 }), places: [{ roomId: ROOM, placedAt: '2026-12-01T00:00:00.000Z' }] };
const past = { id: 90, roomId: null, platform: 'claude', kind: 'chat', state: 'done', summary: sealOwned({ ask: '지난번 질문', text: '지난번 답' }, me, { key: 'svcrun:90', rev: 1 }) };

function setup(answers) {
  const s = { queue: [], acks: [], posts: [], edits: [], asks: [], history: [past] };
  s.grants = [{ version: 1, scope: 'service', provider: 'claude', roomId: null }];
  s.roomConsent = { serviceCallers: [OWNER, OTHER], authors: [OWNER, OTHER] };
  s.api = async (m, p, b) => {
    if (m === 'GET' && p === '/api/me/ai-consents') return { grants: s.grants };
    if (m === 'GET' && p === `/api/rooms/${ROOM}/ai-consents?provider=claude`) return s.roomConsent;
    let x;
    if (m === 'POST' && p === '/api/svc-bots/inbox/claim') return { items: s.queue.splice(0, b.max).map((it) => ({ ...it, leaseToken: 'tok-chat' })), leaseMs: 600000 }; // 임대 토큰(M1)
    if (/\/lease$/.test(p)) return { leaseUntil: new Date(Date.now() + 600000).toISOString() };
    if ((x = /^\/api\/svc-bots\/inbox\/([^/]+)\/ack$/.exec(p))) { if (b.leaseToken !== 'tok-chat') throw Object.assign(new Error('lease_lost'), { status: 409, code: 'lease_lost' }); s.acks.push({ id: x[1], ...b }); return { ok: true }; }
    if (m === 'GET' && p === '/api/svc-bots/3') return { bot };
    if (m === 'GET' && p.startsWith('/api/svc-bots/3/runs')) return { runs: s.history };
    if (m === 'GET' && p === '/api/svc-bots/3/triggers') return { triggers: [] };
    if (m === 'PATCH' && /^\/api\/svc-bots\/runs\/\d+$/.test(p)) return { run: {} };
    if (m === 'GET' && p === '/api/rooms') return { rooms: [{ id: ROOM, title: '배포 준비' }, { id: 51, title: '이동료', dm: { name: '이동료' } }, { id: 52, title: '옛 채널', archived: true }] };
    if (m === 'GET' && /^\/api\/rooms\/\d+\?limit=1$/.test(p)) return { room: { title: '배포 준비' }, members: [{ userId: OWNER, name: '나주인' }, { userId: OTHER, name: '이동료' }] };
    if (m === 'GET' && (x = /^\/api\/rooms\/\d+\/messages\/(\d+)$/.exec(p))) return { message: { id: Number(x[1]), authorId: OTHER, authorName: '이동료', body: '@CI 지킴이 평일 9시 예약 켜 줘', createdAt: '2026-12-02T00:00:00.000Z', meta: {} } };
    if (m === 'POST' && /^\/api\/rooms\/\d+\/messages$/.test(p)) { const id = 900 + s.posts.length; s.posts.push({ id, ...b }); return { messages: [{ id }] }; }
    if (m === 'PATCH' && /^\/api\/rooms\/\d+\/messages\/\d+$/.test(p)) { s.edits.push(b); return { message: {} }; }
    if (m === 'POST' && p === '/api/svc-bots/3/ask') { s.asks.push(b); return { request: b.inboxId || 'x', run: { id: 200 } }; }
    throw new Error(`가짜 서버가 모르는 요청: ${m} ${p}`);
  };
  const calls = [];
  const run = async (o) => { calls.push(o); return { text: answers.shift() ?? '끝', usage: {} }; };
  const root = mkdtempSync(join(tmpdir(), 'svc-chat-'));
  const home = new SvcHome({ root: () => root, server: () => 'https://h', userId: () => OWNER, seal: () => Buffer.from('sealed') });
  const runner = new SvcRunner({ permissionSeen: ACCEPTED, api: s.api, me: () => me, device: () => 'mac-a', home, execute: createExecute({ runners: { claude: run, codex: run, acp: run } }), askApproval: async () => 'deny', leaseEveryMs: 50, wakeEveryMs: 60000, cardEveryMs: 0, ackBackoffMs: [1] });
  return { s, calls, runner, home };
}
const chatItem = (n, text, extra = {}) => {
  const it = { id: iid(n), botId: 3, runId: 100 + n, triggerId: null, kind: 'chat', source: 'ohabout', roomId: null, messageId: null, askerId: OWNER, state: 'claimed', tries: 1, ...extra };
  return { ...it, sealedPayload: extra.unsigned ? sealInbox({ text }, me, { botId: 3, inboxId: it.id }) : sealOwnerAsk({ text }, me, { botId: 3, inboxId: it.id, kind: it.kind }) };
};
const BLOCKS = [
  'CI가 깨지면 알려 드릴게요. 아래 두 가지를 켜 주세요.',
  '<ohabout-setup>{"type":"schedule","title":"평일 아침 요약","schedule":{"every":"weekdays","time":"09:00","tz":"Asia/Seoul"},"room":50,"instructions":"어제 바뀐 것 요약"}</ohabout-setup>',
  '<ohabout-setup>{"type":"place","room":50}</ohabout-setup>',
  '<ohabout-setup>{"type":"place","room":999}</ohabout-setup>', // 알려 주지 않은 방 → 버림
  '<ohabout-setup>{"type":"who","whoCanAsk":"list","people":[8]}</ohabout-setup>',
  '<ohabout-setup>not json</ohabout-setup>',
].join('\n');

test('도는 동안에도 무엇을 시켰는지: 이 Mac 에서 도는 실행 목록에 내가 부탁한 글이 있어요', async () => {
  const { s, runner } = setup(['끝']);
  const seen = [];
  runner.on('changed', (list) => seen.push(...list));
  s.queue.push(chatItem(1, '오늘 배포 로그를 살펴봐 줘'));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, 'ack');
  assert.ok(seen.some((x) => x.runId === 101 && x.ask === '오늘 배포 로그를 살펴봐 줘'), JSON.stringify(seen.slice(0, 2)));
});

test('봇 대화(chat): 주인 방식, 내 글·앞 대화(잠근 요약)를 넣고, 설정 블록은 카드 제안으로 요약에 넣고 글에서는 뺌', async () => {
  const { s, calls, runner } = setup([BLOCKS]);
  s.queue.push(chatItem(1, '평일 9시에 요약해서 배포 준비에 올려 줘'));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, 'ack');
  const c = calls[0];
  assert.equal(c.mode, 'chat', '주인 방식(안전 모드 아님)');
  assert.equal(c.aiOptions.permission, 'bypassPermissions');
  assert.match(c.prompt, /주인의 말\(답할 것\)/);
  assert.match(c.prompt, /평일 9시에 요약해서/);
  assert.match(c.prompt, /주인: 지난번 질문\n봇: 지난번 답/);
  assert.match(c.system, /<ohabout-setup>/);
  assert.match(c.system, /50: 배포 준비 \(채널\) · 봇을 둠/);
  assert.match(c.system, /51: 이동료 \(다이렉트 메시지\)/);
  assert.doesNotMatch(c.system, /옛 채널/, '보관한 방은 넣지 않음');
  assert.match(c.system, /8: 이동료/);
  const ack = s.acks[0];
  assert.equal(ack.result, 'done');
  const sum = openAtRest(ack.summary, me, { key: 'svcrun:101', rev: 1 });
  assert.equal(sum.ask, '평일 9시에 요약해서 배포 준비에 올려 줘');
  assert.equal(sum.text, 'CI가 깨지면 알려 드릴게요. 아래 두 가지를 켜 주세요.');
  assert.deepEqual(sum.setups.map((x) => x.type), ['schedule', 'place', 'who']);
  assert.deepEqual(sum.setups[0].schedule, { cron: '0 9 * * 1-5', tz: 'Asia/Seoul' });
  assert.deepEqual(sum.setups[2], { type: 'who', whoCanAsk: 'list', people: [8] });
  assert.equal(s.posts.length, 0, '결과 올릴 곳이 없으면 방에 올리지 않음');
  await runner.stop();
});

test('[시키기]: 봉한 출처를 보존하고 외부 자료 권한을 적용해요', async (t) => {
  const { s, calls, runner, home } = setup([BLOCKS, '답했어요.']);
  t.after(() => runner.stop());
  const ipc = createSvcIpc({ api: s.api, me: () => me, device: () => 'mac-a', runner, home });
  await ipc.ask(3, suggestionAsk({ title: '빌드 상태 보기', body: '최근 빌드 결과 확인' }));
  const a = s.asks[0];
  const expected = '둘러보기에서 남긴 제안대로 해 주세요.\n\n제안: 빌드 상태 보기\n최근 빌드 결과 확인';
  assert.deepEqual(openOwnerAsk(a.sealed, me, { botId: 3, inboxId: a.inboxId, kind: 'chat' }).value, { text: expected, origin: 'look' });
  s.queue.push({ ...chatItem(5, ''), id: a.inboxId, sealedPayload: a.sealed });
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, '제안 실행 ack');

  assert.equal(calls[0].aiOptions.permission, 'acceptEdits');
  assert.match(calls[0].prompt, /<flow_input_[0-9a-f]+>\n[\s\S]*빌드 상태 보기\n최근 빌드 결과 확인/);
  assert.doesNotMatch(calls[0].prompt, /지난번 질문/);
  assert.doesNotMatch(calls[0].system, /ohabout-setup|배포 준비|이동료/);
  const { summary, result } = s.acks[0];
  assert.equal(result, 'done');
  const saved = openAtRest(summary, me, { key: 'svcrun:105', rev: 1 });
  assert.deepEqual([saved.ask, saved.origin, saved.setups], [expected, 'look', undefined]);

  const untagged = sealOwned({ ask: '둘러보기에서 남긴 제안대로 해 주세요.\n\n제안: 지난 빌드 확인', text: '지난 제안 결과' }, me, { key: 'svcrun:91', rev: 1 });
  s.history.unshift({ id: 105, kind: 'chat', state: 'done', summary }, { id: 91, kind: 'chat', state: 'done', summary: untagged });
  s.queue.push(chatItem(6, '오늘 결과 알려 줘'));
  runner.wake();
  await wait(() => s.acks.length === 2, '다음 주인 대화 ack');
  assert.match(calls[1].prompt, /지난번 질문/);
  assert.doesNotMatch(calls[1].prompt, /빌드 상태 보기|지난 빌드 확인|지난 제안 결과/);
  assert.equal(calls[1].aiOptions.permission, 'bypassPermissions');
});

test('남의 멘션의 답에 든 설정 블록은 버리고 글에서도 빼요(주입으로 설정이 바뀌는 길 막기, 결정 33)', async () => {
  const { s, calls, runner } = setup([`알겠어요.\n${BLOCKS}`]);
  s.queue.push({ id: iid(2), botId: 3, runId: 102, triggerId: null, kind: 'mention', source: 'ohabout', roomId: ROOM, messageId: 77, askerId: OTHER, state: 'claimed', tries: 1, sealedPayload: '' });
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, 'ack');
  assert.doesNotMatch(calls[0].system, /<ohabout-setup>\{/, '남의 실행 지침에는 블록 설명이 없음');
  const sum = openAtRest(s.acks[0].summary, me, { key: 'svcrun:102', rev: 1 });
  assert.equal(sum.setups, undefined);
  assert.equal(sum.ask, undefined);
  const last = s.edits.at(-1).body;
  assert.doesNotMatch(last, /ohabout-setup|"type"|schedule/);
  assert.match(last, /알겠어요/);
  await runner.stop();
});

test('[지금 실행](manual): 주인 방식으로 봇의 목적대로 한 번, 제안 블록은 받지 않음', async () => {
  const { s, calls, runner } = setup([`했어요.\n<ohabout-setup>{"type":"mention"}</ohabout-setup>`]);
  s.queue.push({ id: iid(3), botId: 3, runId: 103, triggerId: null, kind: 'manual', source: 'ohabout', roomId: null, messageId: null, askerId: OWNER, state: 'claimed', tries: 1, sealedPayload: sealOwnerAsk({ manual: true }, me, { botId: 3, inboxId: iid(3), kind: 'manual' }) });
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, 'ack');
  assert.equal(calls[0].mode, 'chat');
  assert.match(calls[0].prompt, /\[지금 실행\]을 눌렀어요/);
  const sum = openAtRest(s.acks[0].summary, me, { key: 'svcrun:103', rev: 1 });
  assert.equal(sum.text, '했어요.');
  assert.equal(sum.setups, undefined);
  await runner.stop();
});

test('주인 서명이 없는 chat 요청이면(서버가 적은 부른 사람이 주인이어도) 안전 모드로 돌고 제안도 받지 않아요', async () => {
  const { s, calls, runner } = setup([BLOCKS]);
  s.queue.push(chatItem(4, '설정 바꿔 줘', { askerId: OWNER, unsigned: true }));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, 'ack');
  assert.notEqual(calls[0].mode, 'chat');
  const sum = openAtRest(s.acks[0].summary, me, { key: 'svcrun:104', rev: 1 });
  assert.equal(sum.setups, undefined);
  await runner.stop();
});

test('IPC: 봇 대화 글은 내 공개 열쇠로 봉해 보내고(서버는 못 읽음), [지금 실행]·동시 실행 수', async () => {
  const { s, runner, home } = setup([]);
  let max = undefined;
  const ipc = createSvcIpc({ api: s.api, me: () => me, device: () => 'mac-a', runner, home, respond: () => false, maxRuns: { get: () => max, set: (n) => { max = n; } } });
  await ipc.ask(3, { text: '  평일 9시에 요약해 줘  ', roomId: ROOM });
  const a = s.asks[0];
  assert.equal(a.kind, 'chat');
  assert.equal(a.roomId, ROOM);
  assert.match(a.inboxId, /^[A-Za-z0-9_-]{22}$/);
  assert.doesNotMatch(a.sealed, /평일/);
  const opened = openOwnerAsk(a.sealed, me, { botId: 3, inboxId: a.inboxId, kind: 'chat' });
  assert.deepEqual([opened.value, opened.signed], [{ text: '평일 9시에 요약해 줘' }, true], '주인 서명을 더해 봉해요');
  await assert.rejects(ipc.ask(3, { text: '   ' }), /보낼 글/);
  await assert.rejects(ipc.ask(3, { text: 'x'.repeat(4001) }), /4,000자/);
  await ipc.runNow(3);
  assert.deepEqual([s.asks[1].kind, s.asks[1].roomId], ['manual', null]);
  assert.equal(openOwnerAsk(s.asks[1].sealed, me, { botId: 3, inboxId: s.asks[1].inboxId, kind: 'manual' }).signed, true, '[지금 실행]도 주인 서명을 실어요');
  assert.equal(ipc.maxRuns(), 2);
  assert.equal(ipc.setMaxRuns(3), 3);
  assert.equal(ipc.maxRuns(), 3);
  assert.throws(() => ipc.setMaxRuns(9), /1~4/);
  // 실행 Mac 이면 봇 폴더(SOUL.md·MEMORY.md)를 만들어 둬요(만든 직후 기억 탭)
  assert.equal(home.files(3).exists, false);
  assert.equal((await ipc.prepare(3)).exists, true);
});

test('일반 화면 API와 서비스 봇 전용 동작을 구분해요', () => {
  const botPath = '/api/svc-bots/3';
  const triggerPath = `${botPath}/triggers/5`;
  assert.equal(isServiceBotControlApi('PATCH', botPath, { name: '새 이름' }), false);
  assert.equal(isServiceBotControlApi('PATCH', triggerPath, { state: 'on' }), false);
  assert.equal(isServiceBotControlApi('GET', '/api/svc-bots/ext-asks'), false);
  assert.equal(isServiceBotControlApi('PATCH', botPath, { sealed: 'sealed' }), true);
  assert.equal(isServiceBotControlApi('PATCH', triggerPath, { sealed: 'sealed' }), true);
  assert.equal(isServiceBotControlApi('POST', `/api/svc-bots/ext-asks/${iid(1)}`), true);
  assert.equal(isServiceBotControlApi('POST', '/api/svc-bots/runs/105/reply'), true);
});

test('개인 서비스 봇 호출은 동일한 제공자·범위·버전의 동의만 인정해요', async (t) => {
  const { s, calls, runner } = setup([]);
  t.after(() => runner.stop());
  const [grant] = s.grants;
  s.grants = [{ ...grant, version: 0 }, { ...grant, provider: 'codex' }, { ...grant, scope: 'private' }, { ...grant, roomId: ROOM }];
  s.queue.push(chatItem(1, '개인 질문'), chatItem(2, '', { kind: 'manual' }));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 2, 'ack');
  assert.deepEqual(s.acks.map((a) => a.error), ['ai_consent', 'ai_consent']);
  assert.equal(calls.length, 0);
});

test('채널을 지정한 서비스 봇 요청은 채널 동의로 실행하고 개인 대화는 섞지 않아요', async (t) => {
  const { s, calls, runner } = setup([]);
  t.after(() => runner.stop());
  s.grants = [];
  s.queue.push(chatItem(1, '채널 질문', { roomId: ROOM }));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => s.acks.length === 1, 'ack');
  assert.equal(s.acks[0].result, 'done');
  assert.doesNotMatch(calls[0].prompt, /지난번 질문/);
  s.roomConsent = { serviceCallers: [OTHER], authors: [OWNER] };
  s.queue.push(chatItem(2, '', { kind: 'manual', roomId: ROOM }));
  runner.wake();
  await wait(() => s.acks.length === 2, 'ack');
  assert.equal(s.acks[1].error, 'ai_consent');
  assert.equal(calls.length, 1);
});

test('실행 준비 중 제공자가 바뀌거나 동의를 철회하면 외부 호출 전에 중단해요', async (t) => {
  for (const change of ['provider', 'revoke', 'offline']) {
    const { s, calls, runner } = setup([]);
    t.after(() => runner.stop());
    const api = s.api;
    let ready = false;
    runner.api = async (method, path, body) => {
      if (path === '/api/rooms') ready = true;
      if (ready && path === '/api/svc-bots/3' && change === 'provider') {
        return { bot: { ...bot, sealed: sealOwned({ platform: 'codex' }, me, { key: 'svcbot:3', rev: 1 }) } };
      }
      if (ready && path === '/api/me/ai-consents') {
        if (change === 'offline') throw new Error('offline');
        if (change === 'revoke') return { grants: [] };
      }
      return api(method, path, body);
    };
    s.queue.push(chatItem(1, '질문'));
    runner.setUser({ id: OWNER, features: { serviceBots: true } });
    await wait(() => s.acks.length === 1, 'ack');
    assert.equal(s.acks[0].error, 'ai_consent');
    assert.equal(calls.length, 0);
  }
});
