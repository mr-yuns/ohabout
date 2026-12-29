// 서비스 봇 v2 13단계(설계안 9절 PR 13): 둘러보기(lookaround)·기억 정리(upkeep) 서버 쪽.
//   · 만들기: 봇마다 하나씩, 예약과 켬·멈춤만(결과 올릴 방·그대로 올리기·놓친 처리 없음), 한 시간에 한 번보다 잦으면 거절, 템플릿에서 온 것은 멈춘 채,
//     KST(여름시간 없음) 다음 회차, 방 구성원에게 보이는 트리거 요약에는 없음
//   · 회차: 둘러보기는 kind·source lookaround 로 줄 세움, 주인 Mac 이 꺼져 있으면 앞 회차를 놓침으로 끝내고(실행 cancelled missed·감사) 하나만 남김,
//     앞 회차가 돌고 있으면 건너뜀(busy), 봇이 멈춰 있으면 건너뜀
//   · 기억 정리는 앞 정리 뒤 끝난 실행(둘러보기·기억 정리 빼고)이 없으면 건너뜀(no_new)
//   · 겹치지 않기: 같은 봇의 다른 실행을 받아 간 동안에는 둘러보기를 주지 않고, 끝나면 줌
//   · 실행 표시(marks): 둘러보기 제안 s0~s9 asked·dismissed, 기억 정리 reverted 만, 주인만, 끝난 실행에만, 실행 목록·감사 기록에 남음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { inboxContext } from '../src/svcSeal.js';
import { appClient } from './support/client.js';
import { decryptText, openKey } from './support/e2ee.mjs';

let srv, call, dir, room;
const T = {};
const ID = {};
const DEVICE = 'mac-a';
const LOOK = { cron: '0 8-20/4 * * 1-5', tz: 'Asia/Seoul' };
const UPKEEP = { every: 'day', time: '03:00', tz: 'Asia/Seoul' };
const origLog = console.log;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-auto-'));
  console.log = () => {};
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, publicUrl: 'https://ohabout.example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '자동 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
});
after(async () => {
  await srv.close();
  console.log = origLog;
  rmSync(dir, { recursive: true, force: true });
});

const mkBot = async (handle) => (await call('POST', '/api/svc-bots', { name: `봇 ${handle}`, handle, hostDevice: DEVICE }, T.me)).bot.id;
const mk = (bot, body, token = T.me) => call('POST', `/api/svc-bots/${bot}/triggers`, body, token);
const claim = () => call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 4 }, T.me);
const ack = (i, result = 'done') => call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, result }, T.me);
const queued = (tid) => srv.db.prepare("SELECT * FROM svc_bot_inbox WHERE trigger_id = ? AND state = 'queued'").all(tid);
const audit = async (bot) => (await call('GET', `/api/svc-bots/${bot}/audit`, null, T.me)).entries;
const runs = async (bot) => (await call('GET', `/api/svc-bots/${bot}/runs`, null, T.me)).runs;
const due = (tid) => srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 60e3, tid);
function openPayload(item) {
  const me = call.vault(T.me);
  const p = item.sealedPayload.split('.');
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, item.botId, item.id, Number(p[1])));
  return JSON.parse(decryptText(key, p.slice(6).join('.'), { roomId: me.userId, kind: 'svc.inbox', keyVersion: item.botId }));
}
async function drainAll() {
  const out = [];
  for (let n = 0; n < 20; n++) {
    const { items } = await claim();
    if (!items.length) return out;
    for (const i of items) { out.push(i); await ack(i); }
  }
  return out;
}

test('만들기: 봇마다 하나씩, 예약과 켬·멈춤만, 한 시간보다 잦으면 거절, 템플릿은 멈춘 채, KST 다음 회차, 방 요약에는 없음', async () => {
  const bot = await mkBot('auto-make');
  const look = await mk(bot, { kind: 'lookaround', schedule: LOOK });
  assert.equal(look.status, 200);
  assert.deepEqual([look.trigger.kind, look.trigger.state, look.trigger.action, look.trigger.missed, look.trigger.targetRoom], ['lookaround', 'on', 'ai', 'once', null]);
  assert.deepEqual(look.trigger.schedule, LOOK);
  const at = new Date(look.trigger.nextAt);
  assert.ok([23, 3, 7, 11].includes(at.getUTCHours()), 'KST 8·12·16·20시 = UTC 23·3·7·11시');
  assert.equal(at.getUTCMinutes(), 0);
  assert.equal((await mk(bot, { kind: 'lookaround', schedule: LOOK })).error.code, 'svc_auto_exists');
  const up = await mk(bot, { kind: 'upkeep', schedule: UPKEEP });
  assert.deepEqual(up.trigger.schedule, { cron: '0 3 * * *', tz: 'Asia/Seoul' });
  assert.equal(new Date(up.trigger.nextAt).getUTCHours(), 18, '03:00 KST = 18:00 UTC');
  assert.equal((await mk(bot, { kind: 'upkeep', schedule: UPKEEP })).error.code, 'svc_auto_exists');
  const other = await mkBot('auto-make-2');
  for (const extra of [{ targetRoom: room }, { action: 'raw' }, { missed: 'skip' }, { preset: 'generic' }]) {
    assert.equal((await mk(other, { kind: 'lookaround', schedule: LOOK, ...extra })).error.code, 'bad_auto', JSON.stringify(extra));
  }
  assert.equal((await mk(other, { kind: 'lookaround', schedule: { cron: '*/30 * * * *', tz: 'UTC' } })).error.code, 'schedule_too_often');
  assert.equal((await mk(other, { kind: 'upkeep' })).error.code, 'bad_schedule');
  // 템플릿에서 온 것은 멈춘 채(다음 회차 없음)
  const tmpl = await mk(other, { kind: 'lookaround', origin: 'template', schedule: LOOK });
  assert.deepEqual([tmpl.trigger.state, tmpl.trigger.origin, tmpl.trigger.nextAt], ['paused', 'template', null]);
  // 고치기: 예약·켬/끔만
  assert.equal((await call('PATCH', `/api/svc-bots/${bot}/triggers/${look.trigger.id}`, { targetRoom: room }, T.me)).error.code, 'bad_auto');
  const moved = await call('PATCH', `/api/svc-bots/${bot}/triggers/${look.trigger.id}`, { schedule: { cron: '0 9-18/3 * * *', tz: 'America/New_York' } }, T.me);
  assert.deepEqual(moved.trigger.schedule, { cron: '0 9-18/3 * * *', tz: 'America/New_York' });
  assert.equal((await call('PATCH', `/api/svc-bots/${bot}/triggers/${look.trigger.id}`, { schedule: { cron: '0,30 * * * *', tz: 'UTC' } }, T.me)).error.code, 'schedule_too_often');
  const off = await call('PATCH', `/api/svc-bots/${bot}/triggers/${look.trigger.id}`, { state: 'paused' }, T.me);
  assert.equal(off.trigger.nextAt, null);
  // 남은 볼 수도 만들 수도 없음
  assert.equal((await mk(bot, { kind: 'upkeep', schedule: UPKEEP }, T.peer)).status, 404);
  // 방 구성원에게 보이는 트리거 요약에는 넣지 않아요
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot }, T.me)).status, 200);
  const placed = (await call('GET', `/api/rooms/${room}/svc-bots`, null, T.peer)).bots.find((b) => b.id === bot);
  assert.ok(placed);
  assert.ok(!(placed.triggers || []).some((t) => ['lookaround', 'upkeep'].includes(t.kind)));
  assert.equal((await call('DELETE', `/api/rooms/${room}/svc-bots/${bot}`, null, T.me)).status, 200);
});

test('둘러보기 회차: kind·source lookaround, 주인 Mac 이 꺼져 있으면 앞 회차는 놓침으로 끝내 하나만, 돌고 있으면 건너뜀, 봇이 멈추면 건너뜀', async () => {
  const bot = await mkBot('auto-look');
  const t = (await mk(bot, { kind: 'lookaround', schedule: LOOK })).trigger;
  due(t.id);
  srv.svcTick();
  let q = queued(t.id);
  assert.equal(q.length, 1);
  assert.deepEqual([q[0].kind, q[0].source, q[0].room_id], ['lookaround', 'lookaround', null]);
  const firstRun = (await runs(bot))[0];
  assert.deepEqual([firstRun.kind, firstRun.state], ['lookaround', 'waiting_mac']);
  // 주인 Mac 이 꺼져 있는 동안 다음 회차가 와도 쌓이지 않아요
  due(t.id);
  srv.svcTick();
  q = queued(t.id);
  assert.equal(q.length, 1, '하나만 기다려요');
  const list = await runs(bot);
  const missed = list.find((r) => r.id === firstRun.id);
  assert.deepEqual([missed.state, missed.error], ['cancelled', 'missed']);
  assert.ok((await audit(bot)).some((a) => a.action === 'skip' && a.source === 'lookaround' && a.detail === 'missed'));
  const firstInbox = srv.db.prepare('SELECT inbox_id FROM svc_bot_runs WHERE id = ?').get(firstRun.id).inbox_id;
  assert.ok(firstInbox);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(firstInbox).n, 0, '놓친 회차의 봉한 본문은 지워요');
  // Mac 이 받아 가면(돌고 있음) 다음 회차는 건너뛰어요
  const { items } = await claim();
  const item = items.find((i) => i.triggerId === t.id);
  assert.ok(item);
  assert.equal(openPayload(item).source, 'lookaround');
  due(t.id);
  srv.svcTick();
  assert.equal(queued(t.id).length, 0);
  assert.ok((await audit(bot)).some((a) => a.action === 'skip' && a.detail === 'busy'));
  await ack(item);
  // 봇이 멈춰 있으면 건너뛰어요
  await call('PATCH', `/api/svc-bots/${bot}`, { state: 'paused' }, T.me);
  due(t.id);
  srv.svcTick();
  assert.equal(queued(t.id).length, 0);
  assert.ok((await audit(bot)).some((a) => a.action === 'skip' && a.source === 'lookaround' && a.detail === 'paused'));
  await call('PATCH', `/api/svc-bots/${bot}`, { state: 'on' }, T.me);
  const a = await audit(bot);
  assert.ok(a.some((x) => x.action === 'look_around' && x.source === 'lookaround'), '감사 기록에 둘러보기');
  const after2 = (await call('GET', `/api/svc-bots/${bot}/triggers`, null, T.me)).triggers.find((x) => x.id === t.id);
  assert.ok(Date.parse(after2.nextAt) > Date.now());
});

test('기억 정리: 앞 정리 뒤 끝난 실행(둘러보기·기억 정리 빼고)이 없으면 건너뛰고, 봇 대화가 끝난 날 밤에는 줄 세워요', async () => {
  const bot = await mkBot('auto-upkeep');
  const t = (await mk(bot, { kind: 'upkeep', schedule: UPKEEP })).trigger;
  due(t.id);
  srv.svcTick();
  assert.equal(queued(t.id).length, 0);
  assert.ok((await audit(bot)).some((a) => a.action === 'skip' && a.source === 'upkeep' && a.detail === 'no_new'));
  // 둘러보기만 돌았던 날도 새 대화가 아니에요
  const look = (await mk(bot, { kind: 'lookaround', schedule: LOOK })).trigger;
  due(look.id);
  srv.svcTick();
  await drainAll();
  due(t.id);
  srv.svcTick();
  assert.equal(queued(t.id).length, 0, '둘러보기는 새 대화로 세지 않아요');
  // [지금 실행]이 끝난 뒤의 밤에는 정리해요
  assert.equal((await call('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual' }, T.me)).status, 200);
  const done = await drainAll();
  assert.equal(done.length, 1);
  due(t.id);
  srv.svcTick();
  const q = queued(t.id);
  assert.equal(q.length, 1);
  assert.deepEqual([q[0].kind, q[0].source], ['upkeep', 'upkeep']);
  assert.ok((await audit(bot)).some((a) => a.action === 'memory_upkeep'));
  const [item] = (await claim()).items.filter((i) => i.triggerId === t.id);
  await ack(item);
  // 그다음 밤에 새 실행이 없으면 다시 건너뛰어요(정리 실행 자신은 세지 않음). 회차를 따라잡아 줄 세웠어도(회차 < 지금) 그 사이 끝난 실행은 다시 세지 않아요.
  const row = srv.db.prepare('SELECT last_at FROM svc_bot_triggers WHERE id = ?').get(t.id);
  assert.ok(row.last_at >= Date.now() - 60e3, '앞 정리는 줄 세운 때(회차가 아님)');
  due(t.id);
  srv.svcTick();
  assert.equal(queued(t.id).length, 0);
});

test('기억 정리: 허용을 거둬 건너뛴 차례는 앞 정리로 치지 않아, 새 실행이 없어도 다음 차례에 이어서 해요', async () => {
  const bot = await mkBot('auto-consent');
  const t = (await mk(bot, { kind: 'upkeep', schedule: UPKEEP })).trigger;
  const night = () => { due(t.id); srv.svcTick(); return queued(t.id).length; };
  assert.equal((await call('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual' }, T.me)).status, 200);
  await drainAll();
  const skipped = async () => {
    const [i] = (await claim()).items.filter((x) => x.triggerId === t.id);
    assert.equal((await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, result: 'cancelled', error: 'ai_consent' }, T.me)).status, 200);
  };
  for (let n = 0; n < 2; n += 1) { assert.equal(night(), 1, `${n + 1}번째 밤`); await skipped(); }
  assert.equal((await call('GET', `/api/svc-bots/${bot}`, null, T.me)).bot.state, 'on');
  assert.equal(night(), 1, '다시 허용한 밤');
  await drainAll();
  assert.equal(night(), 0, '정리한 뒤에는 새 실행이 있어야 해요');
});

test('겹치지 않기: 같은 봇의 실행을 받아 간 동안에는 둘러보기를 주지 않고, 끝나면 줘요', async () => {
  const bot = await mkBot('auto-overlap');
  const t = (await mk(bot, { kind: 'lookaround', schedule: LOOK })).trigger;
  assert.equal((await call('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual' }, T.me)).status, 200);
  const first = (await claim()).items.filter((i) => i.botId === bot);
  assert.deepEqual(first.map((i) => i.kind), ['manual']);
  due(t.id);
  srv.svcTick();
  assert.equal(queued(t.id).length, 1, '줄은 서요');
  assert.deepEqual((await claim()).items.filter((i) => i.botId === bot), [], '앞 실행이 끝나기 전에는 주지 않아요');
  await ack(first[0]);
  const next = (await claim()).items.filter((i) => i.botId === bot);
  assert.deepEqual(next.map((i) => i.kind), ['lookaround']);
  await ack(next[0]);
});

test('실행 표시: 둘러보기 제안 asked·dismissed, 기억 정리 reverted 만, 주인만, 끝난 실행에만, 실행 목록·감사 기록에 남아요', async () => {
  const bot = await mkBot('auto-marks');
  const look = (await mk(bot, { kind: 'lookaround', schedule: LOOK })).trigger;
  const up = (await mk(bot, { kind: 'upkeep', schedule: UPKEEP })).trigger;
  due(look.id);
  srv.svcTick();
  const lookRun = (await runs(bot)).find((r) => r.kind === 'lookaround');
  const mark = (run, body, token = T.me) => call('POST', `/api/svc-bots/runs/${run}/marks`, body, token);
  assert.equal((await mark(lookRun.id, { key: 's0', value: 'asked' })).error.code, 'svc_run_not_done');
  await drainAll();
  assert.equal((await call('POST', `/api/svc-bots/${bot}/ask`, { kind: 'manual' }, T.me)).status, 200);
  await drainAll();
  due(up.id);
  srv.svcTick();
  await drainAll();
  const list = await runs(bot);
  const upRun = list.find((r) => r.kind === 'upkeep');
  const manual = list.find((r) => r.kind === 'manual');
  assert.deepEqual(lookRun && (await mark(lookRun.id, { key: 's0', value: 'asked' })).marks, { s0: 'asked' });
  assert.deepEqual((await mark(lookRun.id, { key: 's2', value: 'dismissed' })).marks, { s0: 'asked', s2: 'dismissed' });
  assert.deepEqual((await mark(upRun.id, { key: 'reverted', value: true })).marks, { reverted: true });
  for (const [run, body] of [[lookRun.id, { key: 'reverted', value: true }], [lookRun.id, { key: 's10', value: 'asked' }], [lookRun.id, { key: 's1', value: 'done' }], [upRun.id, { key: 's0', value: 'asked' }], [manual.id, { key: 's0', value: 'asked' }]]) {
    assert.equal((await mark(run, body)).error.code, 'bad_mark', JSON.stringify(body));
  }
  assert.equal((await mark(lookRun.id, { key: 's1', value: 'asked' }, T.peer)).status, 404);
  const after = await runs(bot);
  assert.deepEqual(after.find((r) => r.id === lookRun.id).marks, { s0: 'asked', s2: 'dismissed' });
  assert.deepEqual(after.find((r) => r.id === upRun.id).marks, { reverted: true });
  const a = await audit(bot);
  assert.ok(a.some((x) => x.action === 'memory_revert' && x.extId === String(upRun.id)));
  assert.ok(a.some((x) => x.action === 'suggest_asked' && x.detail === 's0'));
  assert.ok(a.some((x) => x.action === 'suggest_dismissed' && x.detail === 's2'));
  // 실행 목록의 실행 줄(카드 알림 svc.run)에는 표시를 싣지 않아요(주인의 실행 목록에만)
  assert.equal('marks' in (await call('GET', `/api/rooms/${room}/svc-bots`, null, T.me)), false);
});
