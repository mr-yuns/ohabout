// 작업 공간 채널 기록의 작업 카드 줄을 폰에 보내기(electron/remoteWork.mjs, remoteAi.mjs slimEntry·slimPage·room.log·entry)와
// 카드 단추의 원격 요청 room.answerReview(질문 답 공유·버리기·다시 조사)·ws.flowBrief(기준 문서 요약 확인), 흐름 상태의 brief·deferredId(WP3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned as openFromSelf, sealSigned as sealToSelf, remoteAiScope } from '../core/remote.mjs';
import { RemoteAi, REMOTE_OPS, publicFlow, publicWorkspace, slimEntry, slimPage } from '../electron/remoteAi.mjs';
import { WORK_KINDS, reviewBase, slimWork } from '../electron/remoteWork.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);

const LOG = [
  { id: 'm1', type: 'me', text: 'hello' },
  { id: 'p1', type: 'plan', status: 'pending', stageLabel: 'Build', items: [{ title: 'Write tests', ownerName: 'Kim', note: 'private note' }], questions: [{ toName: 'Lee', text: 'Which API?' }], held: [], memo: 'plan memo', visit: 'v', guideHash: 'h', at: '2027-01-02T01:00:00Z' },
  { id: 'r1', type: 'result', status: 'shared', outcome: 'done', title: 'Write tests', share: 'All green', postedBody: 'Posted', reason: 'rewritten', questions: [], memo: '' },
  { id: 'b1', type: 'brief', stageLabel: 'Build', text: 'Brief body', unread: '', sources: [{ id: 'S1', kind: 'link', status: 'read', title: 'Spec', url: 'https://x.test', path: '/secret/path' }], sourceTexts: [{ url: 'https://x.test', text: 'FULL SOURCE TEXT' }], summary: { goal: 'Ship', scope: [{ text: 'Phone', src: ['S1'] }], decided: [], open: [] } },
  { id: 't1', type: 'task', status: 'running', flow: 'plan', text: 'Reading the channel', streamId: 's1' },
  { id: 'd1', type: 'decision', text: 'Kim approved', pendingContext: true },
  { id: 'a1', type: 'answer', status: 'pending', questionId: 9, title: 'About the API', share: 'Use v2', sources: 'docs/api.md', reason: 'Check first', contextText: 'OTHER PEOPLE MESSAGES', contextNote: '3 messages', relayBy: 'bot', original: 'raw agent text' },
  { id: 'k1', type: 'aitask', status: 'done', dest: 'reply', origin: { id: 5, text: 'Can you check?', kind: 'chat', authorName: 'Park', authorId: 8 }, rounds: [{ note: 'be brief', batch: 'b9', files: [{ file: 'f1', name: 'log.txt', size: 12 }] }], result: { body: 'Checked', refs: [{ id: 5, snippet: 'Can you check?', authorName: 'Park', createdAt: '2027-01-02T00:00:00Z' }], memo: 'm' } },
  { id: 'x1', type: 'tool-noise' },
];

function setup(log = LOG) {
  const sent = [];
  const calls = [];
  let briefRun = null;
  const deps = {
    aiProvider: () => 'claude',
    aiConsents: async () => ({ grants: [{ provider: 'claude', version: 1, scope: 'workspace', roomId: 1 }] }),
    info: async () => ({ device: 'MacBook', ais: [{ id: 'claude', ok: true }], folders: [], defaultFolder: '' }),
    roomLog: async () => log,
    wsInfo: async (roomId) => { calls.push(['wsInfo', roomId]); return publicWorkspace({ has: false, available: true, folder: '/Users/me/shop', flow: { brief: { id: 'b1', confirm: '' } } }); },
    answerReview: async (...a) => { calls.push(['answerReview', ...a]); if (a[1] === 'gone') throw Object.assign(new Error('Already handled'), { friendly: true }); },
    answerEdit: async (...a) => { calls.push(['answerEdit', ...a]); return { draft: { [a[2]]: a[3] } }; },
    taskCancel: async (...a) => { calls.push(['taskCancel', ...a]); return a[1] !== TASK_DONE; },
    redraft: async (...a) => { calls.push(['redraft', ...a]); },
    wsTaskCarry: async (...a) => { calls.push(['wsTaskCarry', ...a]); if (a[3] === undefined && a[2] === 'nofolder') throw Object.assign(new Error('Pick a folder'), { code: 'no_folder', friendly: true }); return { started: true, cancelled: false }; },
    flowBrief: (...a) => { calls.push(['flowBrief', ...a]); if (a[2] === 'stale') return Promise.reject(Object.assign(new Error('Old summary'), { code: 'stale_brief', friendly: true })); briefRun = new Promise(() => {}); return briefRun; },
  };
  const timers = { set: (fn) => ({ fn }), clear: () => {} };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps, timers, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealToSelf({ op, args: { consentProvider: 'claude', ...args } }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    return id;
  };
  const open = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  const resultOf = (id) => sent.map((m) => open(m)).find((x) => x.t === 'result' && x.re === id);
  const events = (ev) => sent.map((m) => open(m)).filter((x) => x.t === 'event' && x.ev === ev);
  return { r, ask, resultOf, events, calls };
}

test('작업 카드 줄: Mac 작업 공간 패널이 그리는 칸만 싣고, 이 Mac 에만 두는 글(자료 원문·경로)은 빼요', () => {
  const byId = Object.fromEntries(LOG.map((e) => [e.id, slimEntry(e)]));
  assert.deepEqual(byId.p1.items, [{ title: 'Write tests', ownerName: 'Kim' }]);
  assert.deepEqual([byId.p1.type, byId.p1.status, byId.p1.stageLabel, byId.p1.memo, byId.p1.questions[0].text], ['plan', 'pending', 'Build', 'plan memo', 'Which API?']);
  assert.equal(byId.p1.visit, undefined);
  assert.deepEqual([byId.r1.share, byId.r1.postedBody, byId.r1.reason, byId.r1.outcome], ['All green', 'Posted', 'rewritten', 'done']);
  assert.equal(byId.b1.summary.scope[0].src[0], 'S1');
  assert.equal(byId.b1.sources[0].path, undefined, '폴더 경로는 보내지 않아요');
  assert.doesNotMatch(JSON.stringify(byId.b1), /FULL SOURCE TEXT/);
  assert.deepEqual([byId.t1.status, byId.t1.flow, byId.t1.text], ['running', 'plan', 'Reading the channel']);
  assert.deepEqual([byId.d1.text, byId.d1.pendingContext], ['Kim approved', undefined]);
  assert.deepEqual([byId.a1.status, byId.a1.share, byId.a1.sources, byId.a1.relayBy, byId.a1.original], ['pending', 'Use v2', 'docs/api.md', 'bot', 'raw agent text']);
  assert.deepEqual([byId.a1.context, byId.a1.contextNote, byId.a1.contextMore, byId.a1.more], ['OTHER PEOPLE MESSAGES', '3 messages', false, false], '짧은 넘긴 방의 글은 Mac 처럼 접어 보이게 함께 실어요');
  assert.deepEqual(byId.k1.files, [{ ref: 'b9/f1', name: 'log.txt', size: 12 }]);
  assert.deepEqual([byId.k1.notes[0], byId.k1.result.body, byId.k1.result.refs[0].id, byId.k1.origin.authorName], ['be brief', 'Checked', 5, 'Park']);
  // 줄이 바뀌어 까닭이 지워져도 폰에 지난 까닭이 남지 않게 빈 칸을 둬요(폰은 같은 번호의 줄에 덮어써요)
  assert.equal(slimWork({ id: 'a1', type: 'answer', status: 'superseded' }).reason, '');
  assert.equal(slimWork({ id: 'z', type: 'me' }), null);
  // 긴 답은 쪽의 자리만큼 잘라 표시해요
  const long = slimEntry({ id: 'a2', type: 'answer', status: 'shared', share: 'x'.repeat(50) }, 10);
  assert.deepEqual([long.share.length, long.cut], [10, true]);
  assert.deepEqual([...WORK_KINDS].sort(), ['aitask', 'answer', 'brief', 'decision', 'plan', 'result', 'task']);
});

test('room.log 쪽과 기록 줄 알림에 작업 카드 줄이 함께 와요(모르는 종류는 그대로 빼요)', async () => {
  const types = slimPage(LOG).map((e) => e.type);
  assert.deepEqual(types, ['me', 'plan', 'result', 'brief', 'task', 'decision', 'answer', 'aitask']);
  const t = setup();
  const page = t.resultOf(await t.ask('room.log', { roomId: 1 }));
  assert.equal(page.ok, true);
  assert.deepEqual(page.value.entries.map((e) => e.id), ['m1', 'p1', 'r1', 'b1', 't1', 'd1', 'a1', 'k1']);
  await t.ask('room.watch', { roomId: 1 });
  t.r.entry(1, { id: 'a1', type: 'answer', status: 'shared', share: 'Use v2' });
  const got = t.events('entry').map((x) => x.entry);
  assert.deepEqual(got.map((e) => [e.id, e.status]), [['a1', 'shared']]);
});

test('room.answerReview: 올리기·버리기는 동의 없이, 다시 조사는 작업 공간 동의를 거쳐 Mac 의 resolveReview 로', async () => {
  assert.ok(REMOTE_OPS.includes('room.answerReview'));
  assert.equal(remoteAiScope('room.answerReview', { roomId: 1, action: 'share' }), null);
  assert.equal(remoteAiScope('room.answerReview', { roomId: 1, action: 'discard' }), null);
  assert.equal(remoteAiScope('room.answerReview', { roomId: 1, action: 'retry' }), 'workspace');
  const t = setup();
  assert.deepEqual(t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'a1', action: 'share', share: 'Use v3', sources: 'docs' })).value, { ok: true });
  assert.equal(t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'a1', action: 'discard' })).ok, true);
  assert.equal(t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'a1', action: 'retry' })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'answerReview'), [
    ['answerReview', 1, 'a1', 'share', { share: 'Use v3', sources: 'docs' }], ['answerReview', 1, 'a1', 'discard', undefined], ['answerReview', 1, 'a1', 'retry', undefined],
  ]);
  for (const bad of [{ entryId: '../x', action: 'share', share: 'a' }, { entryId: 'a1', action: 'post', share: 'a' }, { entryId: 'a1', action: 'share', share: '  ' }, { entryId: 'a1', action: 'share', share: 'x'.repeat(20001) }, { entryId: 'a1', action: 'share', share: 'a', sources: 3 }]) {
    assert.equal(t.resultOf(await t.ask('room.answerReview', { roomId: 1, ...bad })).ok, false, JSON.stringify(bad));
  }
  assert.equal(t.resultOf(await t.ask('room.answerReview', { roomId: 2, entryId: 'a1', action: 'retry' })).ok, false, '동의가 없는 방의 다시 조사');
  const gone = t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'gone', action: 'discard' }));
  assert.equal(gone.ok, false);
  assert.equal(t.calls.filter((c) => c[0] === 'answerReview').length, 4);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /answerReview: \(roomId, entryId, action, edited\) => \{ needUser\(\); return orchestrator\.resolveReview\(roomNo\(roomId\), uuid\(entryId, 'entryNo'\), action,/);
  assert.match(main, /flowBrief: \(roomId, action, entryId, text\) => \{ needUser\(\); return orchestrator\.flowAnswerBrief\(roomNo\(roomId\), action, uuid\(entryId, 'entryNo'\), action === 'correct' \? cleanText\(text, 1000, 'fixBody'\) : ''\); \}/);
});

test('ws.flowBrief: 작업 공간 동의를 거치고, 곧바로 거절되는 것만 기다린 뒤(제안 조사는 알림으로) 작업 공간 정보로 답해요', async () => {
  assert.ok(REMOTE_OPS.includes('ws.flowBrief'));
  assert.equal(remoteAiScope('ws.flowBrief', { roomId: 1, action: 'confirm' }), 'workspace');
  const t = setup();
  const started = Date.now();
  const ok = t.resultOf(await t.ask('ws.flowBrief', { roomId: 1, entryId: 'b1', action: 'correct', text: 'Scope is phone only' }));
  assert.equal(ok.ok, true);
  assert.ok(Date.now() - started < 10000);
  assert.deepEqual(ok.value.workspace.flow.brief, { id: 'b1', confirm: '' });
  assert.deepEqual(t.calls.find((c) => c[0] === 'flowBrief'), ['flowBrief', 1, 'correct', 'b1', 'Scope is phone only']);
  const stale = t.resultOf(await t.ask('ws.flowBrief', { roomId: 1, entryId: 'stale', action: 'confirm' }));
  assert.deepEqual([stale.ok, stale.error?.code], [false, 'stale_brief']);
  for (const bad of [{ entryId: 'b1', action: 'ok' }, { entryId: 'b1', action: 'correct', text: ' ' }, { entryId: 'b1', action: 'correct', text: 'x'.repeat(1001) }, { entryId: 'b 1', action: 'confirm' }]) {
    assert.equal(t.resultOf(await t.ask('ws.flowBrief', { roomId: 1, ...bad })).ok, false, JSON.stringify(bad));
  }
  assert.equal(t.resultOf(await t.ask('ws.flowBrief', { roomId: 2, entryId: 'b1', action: 'confirm' })).ok, false, '동의가 없는 방');
});

test('흐름 상태: 기준 문서(확인 대기·방향 초안 줄의 단계 이름·다른 점)와 보류 제안 번호를 폰에 실어요', () => {
  const f = publicFlow({
    brief: { id: 'b1', confirm: 'wait', solo: true, draft: [{ stageId: 's1', produce: 'App', done: 'Shipped', decider: { userId: 7, extra: 1 }, quotes: [{ src: 'x', text: 'said so', at: 3 }], certainty: 'guess' }, { stageId: 's2', produce: 'Docs', decider: 'me', certainty: 'other' }], diff: [{ stageId: 's1', field: 'done', says: 'Beta first', quote: 'q' }], stages: [{ id: 's1', label: 'Build' }] },
    deferredId: 'p9',
  });
  assert.deepEqual(f.brief, { id: 'b1', confirm: 'wait', solo: true, draft: [{ stageId: 's1', label: 'Build', produce: 'App', done: 'Shipped', decider: { userId: 7 }, quotes: [{ src: 'x', text: 'said so' }], certainty: 'guess' }, { stageId: 's2', label: '', produce: 'Docs', done: '', decider: null, quotes: [], certainty: '' }], diff: [{ stageId: 's1', label: 'Build', field: 'done', says: 'Beta first' }] });
  assert.equal(f.deferredId, 'p9');
  const none = publicFlow({});
  assert.deepEqual([none.brief, none.deferredId], [undefined, undefined]);
  assert.equal(publicFlow({ brief: { id: 'b2', confirm: 'ok' } }).brief.confirm, '');
});

test('WP3b 답 카드: 긴 넘긴 방의 글은 펼칠 때(turn.entry full) 받고, Mac 에서 고치던 글(reviewDraft)은 확인 대기일 때만 실어요', () => {
  const ctx = 'm'.repeat(5000);
  const slim = slimEntry({ id: 'a3', type: 'answer', status: 'pending', share: 'S', contextText: ctx, contextNote: '2 messages', reviewDraft: { share: 'edited on Mac', extra: 1 } });
  assert.deepEqual([slim.context, slim.contextMore, slim.more], ['', true, true]);
  assert.deepEqual(slim.draft, { share: 'edited on Mac' });
  const whole = slimEntry({ id: 'a3', type: 'answer', status: 'pending', share: 'S', contextText: ctx }, 400000, { full: true });
  assert.deepEqual([whole.context.length, whole.contextMore, whole.more], [5000, false, false]);
  assert.equal(slimEntry({ id: 'a4', type: 'answer', status: 'shared', share: 'S', reviewDraft: { share: 'old' } }).draft, null, '정해진 답은 고치던 글을 싣지 않아요');
  assert.equal(slimEntry({ id: 'a5', type: 'answer', status: 'pending', share: 'S' }).draft, null);
  // 쪽에서도 contextMore 가 남아 폰이 [전체]를 받을 줄임을 알아요
  const page = slimPage([{ id: 'a3', type: 'answer', status: 'pending', share: 'S', contextText: ctx }]);
  assert.equal(page[0].more, true);
});

test('WP3b 답·맡긴 일의 한 일 조각: Mac PartsFold 처럼 조각을 싣고(turn 번호), 쪽이 모자라면 more 로 펼칠 때 받아요', () => {
  const parts = [{ id: 'x1', kind: 'tool', name: 'Read', input: { file_path: 'a.md' }, output: 'ok' }, { id: 'x2', kind: 'text', text: 'looked' }];
  const a = slimEntry({ id: 'a6', type: 'answer', status: 'shared', share: 'S', streamId: 'st-1', parts });
  assert.ok(Array.isArray(a.parts) && a.parts.length >= 1);
  assert.equal(a.turn, 'st-1');
  const k = slimEntry({ id: 'k9', type: 'aitask', status: 'done', parts });
  assert.ok(Array.isArray(k.parts) && k.parts.length >= 1);
  assert.equal(slimEntry({ id: 'p9', type: 'plan', status: 'pending', parts }).parts, undefined, '제안·결과 카드는 Mac 도 한 일을 그리지 않아요');
  const page = slimPage([{ id: 'a6', type: 'answer', status: 'shared', share: 'S', parts }], { room: 600 });
  assert.ok(page[0].parts || page[0].more, '조각이 빠지면 more');
});

const TASK_ID = '0f8e2c1a-1111-4a2b-8c3d-123456789abc';
test('WP3b room.answerEdit: 고친 칸 하나를 Mac 의 고친 글 보관소로(동의 없이, 글 길이·칸 이름 확인, 참여 확인부터)', async () => {
  assert.ok(REMOTE_OPS.includes('room.answerEdit'));
  assert.equal(remoteAiScope('room.answerEdit', { roomId: 1, field: 'share' }), null);
  const t = setup();
  const a1 = LOG.find((e) => e.id === 'a1');
  assert.deepEqual(t.resultOf(await t.ask('room.answerEdit', { roomId: 2, entryId: 'a1', field: 'share', value: 'Use v3', base: reviewBase(a1) })).value, { ok: true, base: reviewBase({ ...a1, reviewDraft: { share: 'Use v3' } }) }, '보내지 않는 일이라 동의가 없는 방도 돼요. 새 표를 돌려줘요');
  assert.deepEqual(t.resultOf(await t.ask('room.answerEdit', { roomId: 1, entryId: 'zz', field: 'sources', value: '' })).value, { ok: false }, '없는 답은 Mac 에 묻지 않아요');
  await t.ask('room.watch', { roomId: 1 });
  const stale = t.resultOf(await t.ask('room.answerEdit', { roomId: 1, entryId: 'a1', field: 'share', value: 'x', base: '00000000' }));
  assert.deepEqual([stale.ok, stale.error?.code], [false, 'changed'], '그사이 고친 글이면 덮어쓰지 않아요');
  assert.ok(t.events('entry').some((x) => x.entry.id === 'a1'), '거절하며 새 줄을 보내요');
  for (const bad of [{ entryId: 'a1', field: 'title', value: 'x' }, { entryId: 'a1', field: 'share', value: 3 }, { entryId: 'a1', field: 'share', value: 'x'.repeat(20001) }, { entryId: 'a1', field: 'sources', value: 'x'.repeat(2001) }, { entryId: '../a', field: 'share', value: 'x' }]) {
    assert.equal(t.resultOf(await t.ask('room.answerEdit', { roomId: 1, ...bad })).ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'answerEdit'), [['answerEdit', 2, 'a1', 'share', 'Use v3']]);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // Mac 의 ai:reviewEdit 와 같은 판단·같은 보관소(주 창), 확인 대기인 답만
  assert.match(main, /answerEdit: \(roomId, entryId, field, value\) => \{[\s\S]{0,200}orchestrator\.roomUnavailable\(id\)[\s\S]{0,300}entry\.status !== 'pending'\) return false;\s*reviewDrafts\.edit\(null, id, entry, field, cleanText\(value, field === 'share' \? 20000 : 2000\)\);/);
  // 기록 쪽·기록 줄 알림 모두 주 창의 고친 글을 붙이고, Mac 에서 고치면(ai:reviewEdit) 그 방을 보는 폰에 그 줄을 다시 보내요
  assert.match(main, /const withReviewDraft = \(scope, e\) => \{ const d = e\?\.type === 'answer' && reviewDrafts\.main\.get\(scope\)\?\.get\(e\.id\); return d \? \{ \.\.\.e, reviewDraft: d \} : e; \};/);
  assert.match(main, /return orchestrator\.shellAttachmentLog\(id\)\.map\(\(e\) => withReviewDraft\(id, e\)\); \},/);
  assert.match(main, /orchestrator\.on\('log', \(scope, entry\) => remoteAi\.entry\(scope, withReviewDraft\(scope, entry\)\)\);/);
  assert.match(main, /reviewDrafts\.edit\(popoutRoom, roomId, entry, field, cleanText\(value, field === 'share' \? 20000 : 2000\)\);\n  if \(entry && !popoutRoom\) pushReviewDraft\(roomId, entry\.id\);/);
  assert.match(main, /pushReviewDraft\(id, entry\.id\); \/\/ [^\n]*\n\s*return \{ draft \};/);
});

test('WP3b ws.taskCancel·ws.taskCarry: 옛 맡긴 일의 [그만두기]는 동의 없이, [작업 공간에서 이어 하기]는 작업 공간 동의로 넘기기와 같은 길', async () => {
  assert.ok(REMOTE_OPS.includes('ws.taskCancel') && REMOTE_OPS.includes('ws.taskCarry'));
  assert.equal(remoteAiScope('ws.taskCancel', { roomId: 1 }), null);
  assert.equal(remoteAiScope('ws.taskCarry', { roomId: 1 }), 'workspace');
  const t = setup();
  assert.deepEqual(t.resultOf(await t.ask('ws.taskCancel', { roomId: 1, entryId: TASK_ID })).value, { cancelled: true });
  assert.equal(t.resultOf(await t.ask('ws.taskCancel', { roomId: 1, entryId: 'k1' })).ok, false, '맡긴 일 번호 모양');
  const ok = t.resultOf(await t.ask('ws.taskCarry', { roomId: 1, entryId: TASK_ID, carry: true, folder: '/Users/me/shop' }));
  assert.deepEqual([ok.ok, ok.value.started, !!ok.value.workspace], [true, true, true]);
  assert.deepEqual(t.calls.find((c) => c[0] === 'wsTaskCarry'), ['wsTaskCarry', 1, TASK_ID, true, '/Users/me/shop', false]);
  assert.equal(t.resultOf(await t.ask('ws.taskCarry', { roomId: 1, entryId: TASK_ID, carry: 'yes' })).ok, false);
  assert.equal(t.resultOf(await t.ask('ws.taskCarry', { roomId: 2, entryId: TASK_ID })).ok, false, '동의가 없는 방');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /taskCancel: \(roomId, entryId\) => \{ needUser\(\); return orchestrator\.aiTaskCancel\(roomNo\(roomId\), taskEntryId\(entryId\)\); \}/);
  assert.match(main, /wsTaskCarry: async \(roomId, entryId, carry, folder, stopRepeats\) => \{ needUser\(\); const id = roomNo\(roomId\); const r = await orchestrator\.carryTask\(id, taskEntryId\(entryId\), \{ carry: flowCarry\(carry\), pickFolder: phonePick\(id, folder\), confirmRepeats: phoneRepeats\(stopRepeats\) \}\);/);
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /async carryTask\(roomId, entryId, \{ carry = null, confirmTakeover = null, confirmRepeats = null, pickFolder = null \} = \{\}\)[\s\S]{0,700}carry, confirmTakeover, confirmRepeats, pickFolder,/);
});

const TASK_DONE = '0f8e2c1a-2222-4a2b-8c3d-123456789abc';
test('리뷰 1: 확인 대기인 긴 답 뒤에 긴 줄 12개가 있어도 답 글은 쪽 자리에 잘리지 않아요(잘린 글을 올리지 않게)', () => {
  const rows = [{ id: 'a9', type: 'answer', status: 'pending', title: 'Q', share: '\uac00'.repeat(6000), sources: 'docs' }, ...Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, type: i % 2 ? 'ai' : 'me', text: '\uac00'.repeat(6000) }))]; // 여러 바이트 글자(쪽 자리를 빨리 채움)
  const page = slimPage(rows);
  const a = page.find((e) => e.id === 'a9');
  assert.deepEqual([a.share.length, a.cut, a.more], [6000, false, false]);
  assert.ok(page.find((e) => e.id === 'm11').text.length <= 6000);
  // 끝난 답은 지금처럼 쪽 자리만큼(더 받을 것은 more)
  const done = slimPage([{ ...rows[0], status: 'shared' }, ...rows.slice(1)]).find((e) => e.id === 'a9');
  assert.ok(done.share.length < 6000 && done.cut === true && done.more === true);
});

test('리뷰 1·3·5: room.answerReview 는 본 글의 표(base)·고치지 않은 글·잘린 앞부분을 확인하고, 이미 그 상태면 된 것으로', async () => {
  const row = { id: 'a9', type: 'answer', status: 'pending', questionId: 4, title: 'Q', share: 'Full answer text here', sources: 'docs', reviewDraft: { share: 'Mac edit' } };
  const t = setup([row, { id: 's9', type: 'answer', status: 'shared', share: 'x' }, { id: 'd9', type: 'answer', status: 'discarded', share: 'x' }]);
  await t.ask('room.watch', { roomId: 1 });
  const ask = async (args) => t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'a9', ...args }));
  const code = (r) => [r.ok, r.error?.code];
  assert.deepEqual(code(await ask({ action: 'share', share: 'Mac edit', base: '00000000' })), [false, 'changed'], '그사이 고친 글');
  assert.ok(t.events('entry').some((x) => x.entry.id === 'a9' && x.entry.draft?.share === 'Mac edit'), '새 줄(고친 글과 함께)을 보내요');
  assert.deepEqual(code(await ask({ action: 'share', share: 'Full answer', edited: false, base: reviewBase(row) })), [false, 'changed'], '고치지 않았다는데 지금 글과 다름');
  assert.deepEqual(code(await ask({ action: 'discard', base: '11111111' })), [false, 'changed']);
  assert.equal(t.calls.filter((c) => c[0] === 'answerReview').length, 0);
  assert.deepEqual(code(await ask({ action: 'share', share: 'Mac', edited: true, base: reviewBase(row) })), [true, undefined], '폰에서 지워 줄인 글은 올려요');
  assert.deepEqual(code(await ask({ action: 'share', share: 'Mac edit', edited: false, base: reviewBase(row) })), [true, undefined]);
  // 옛 폰(base·edited 없음)이 지금 글의 앞부분만 보내면(잘린 줄) 올리지 않아요
  assert.deepEqual(code(await ask({ action: 'share', share: 'Mac ed' })), [false, 'changed']);
  assert.equal(t.calls.filter((c) => c[0] === 'answerReview').length, 2);
  // 다시 누름: 이미 올렸거나 버렸으면 된 것으로(Mac 에 다시 묻지 않음)
  assert.deepEqual(t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 's9', action: 'share', share: 'x' })).value, { ok: true, already: true });
  assert.deepEqual(t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'd9', action: 'discard' })).value, { ok: true, already: true });
  assert.equal(t.calls.filter((c) => c[0] === 'answerReview').length, 2);
  assert.equal(t.resultOf(await t.ask('room.answerReview', { roomId: 1, entryId: 'a9', action: 'share', share: 'x', base: 'zz' })).ok, false, '표 모양');
  // room.redraft 다시 누름: 그 질문의 다시 조사한 답이 이미 확인을 기다리면 된 것으로
  assert.deepEqual(t.resultOf(await t.ask('room.redraft', { roomId: 1, requestId: 7, questionId: 4 })).value, { ok: true, already: true });
  assert.equal(t.calls.filter((c) => c[0] === 'redraft').length, 0);
  const rd = t.resultOf(await t.ask('room.redraft', { roomId: 1, requestId: 7, questionId: 5, note: 'again' })); assert.equal(rd.ok, true, JSON.stringify(rd.error));
  assert.equal(t.calls.filter((c) => c[0] === 'redraft').length, 1);
});

test('리뷰 3·4·6: 기록 줄 알림에도 고친 글·표가 오고, 줄인 맡긴 일 결과는 cut·more, 이미 끝난 맡긴 일을 그만두면 지금 줄을 보내요', async () => {
  const slim = slimEntry({ id: 'a8', type: 'answer', status: 'pending', share: 'S', reviewDraft: { share: 'T' } });
  assert.deepEqual([slim.draft, slim.base], [{ share: 'T' }, reviewBase({ share: 'S', reviewDraft: { share: 'T' } })]);
  assert.notEqual(slim.base, reviewBase({ share: 'S' }));
  assert.equal(slimEntry({ id: 'a8', type: 'answer', status: 'shared', share: 'S' }).base, '');
  const long = slimEntry({ id: 'k8', type: 'aitask', status: 'done', result: { body: 'y'.repeat(50) } }, 10);
  assert.deepEqual([long.result.body.length, long.cut, long.more], [10, true, true]);
  const edited = slimEntry({ id: 'k8', type: 'aitask', status: 'done', result: { body: 'short' }, edited: { body: 'z'.repeat(50) } }, 10);
  assert.deepEqual([edited.cut, edited.more], [true, true]);
  const short = slimEntry({ id: 'k8', type: 'aitask', status: 'done', result: { body: 'ok' } });
  assert.deepEqual([short.cut, short.more], [false, false], '칸을 늘 둬 지난 표시가 남지 않게');
  const t = setup([{ id: TASK_DONE, type: 'aitask', status: 'done', result: { body: 'done' } }]);
  await t.ask('room.watch', { roomId: 1 });
  assert.deepEqual(t.resultOf(await t.ask('ws.taskCancel', { roomId: 1, entryId: TASK_DONE })).value, { cancelled: false });
  assert.deepEqual(t.events('entry').map((x) => [x.entry.id, x.entry.status]), [[TASK_DONE, 'done']]);
});
