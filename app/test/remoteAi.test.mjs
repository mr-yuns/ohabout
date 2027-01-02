// 원격 내 AI 의 Mac 쪽 실행기(electron/remoteAi.mjs): 폰이 잠가 보낸 요청 → 기존 실행부(가짜) → 폰용 이벤트, 설정 스위치, 승인, 폴더 권한, 재전송·방향, 기록에 내용 없음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned as openFromSelf, sealSigned as sealToSelf, openSigned, sealToSelf as sealUnsigned } from '../core/remote.mjs';
import { readFileSync } from 'node:fs';
import { REMOTE_BODY_MAX, remoteAiScope } from '../core/remote.mjs';
import { RemoteAi, REMOTE_OPS, STEP_DIFF_BYTES, askPriorRef, docPages, fitIO, partData, rawTurnPart, remoteFolder, roomFolderFor, slimEntry, slimPart, slimTurnParts, slimRow, publicWorkspace, slimAsk, slimCard, slimExtra, slimFacts, slimHit, slimAgentModes, queueView, remoteSteerDeps } from '../electron/remoteAi.mjs';
import { readKoSource } from './koSource.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
const PHONE2 = 'b'.repeat(24);

// 연결한 모델(llm) 목록 줄 시험은 그 모델을 없애며 Claude·Codex 로 바꿨어요.
test('홈 목록 줄은 고른 모델을 보존하고 모델을 고르지 않은 대화는 추측하지 않는다', () => {
  assert.deepEqual(slimRow({ key: 'solo:codex:old', ai: 'codex', name: '구형', at: 1 }), {
    key: 'solo:codex:old', ai: 'codex', name: '구형', cwd: '', at: 1,
  });
  assert.equal(slimRow({ key: 'claude:a', ai: 'claude', model: 'provider/model-a', at: 2 }).model, 'provider/model-a');
  const queued = slimRow({ key: 'claude:a', ai: 'claude', at: 2, busy: true, slotWait: true });
  assert.deepEqual([queued.busy, queued.slotWait, queued.busyAt], [true, true, undefined], '차례 기다림: 옛 폰은 시간 없이 진행 중으로 봄');
  const bad = slimRow({ key: 'claude:a', ai: 'claude', at: 2, failed: true, routine: 'failed' });
  assert.deepEqual([bad.failed, bad.routine], [true, 'failed'], '폰 목록의 실패·되풀이 시계');
  assert.equal(slimRow({ key: 'claude:a', ai: 'claude', at: 2, routine: '이상한 값' }).routine, undefined);
});

function setup({ prefs = { remoteAi: true, remoteApprovals: true }, approvals = [], info = null } = {}) {
  const sent = [];
  const calls = [];
  const lines = [];
  const pending = new Map(approvals.map((a) => [a.id, a]));
  const asks = []; // askStart 가 받은 이벤트 보내는 함수
  const ws = new Map(); // 방 번호 → 작업 공간 정보(Mac 의 workspaceInfo 모양)
  const p = { ...prefs };
  const deps = {
    aiProvider: () => 'claude',
    aiConsents: async () => ({ grants: [
      ...['ask', 'private', 'images', 'rewrite'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })),
      ...[1, 3, 12].map((roomId) => ({ provider: 'claude', version: 1, scope: 'workspace', roomId })),
    ] }),
    info: info || (async () => ({ device: 'MacBook', ais: [{ id: 'claude', ok: true }], folders: ['/work/shop'], defaultFolder: '' })),
    soloList: async () => ({ failed: [], waiting: [], rows: [{ key: 'claude:k1', ai: 'claude', name: '주문 정리', cwd: '/work/shop', at: 5, sessionId: 'SECRET-SESSION' }, { key: 'claude:k2', ai: 'claude', channel: { roomId: 1, title: '개발', dm: false, workspace: true } }, { key: 'claude:k4', ai: 'claude', channel: { roomId: 2 } }, { key: 'codex:k3', ai: 'codex', archived: true }] }),
    soloHistory: async (key, cursor) => { calls.push(['soloHistory', key, cursor]); return { entries: [{ id: 'e1', type: 'me', text: '안녕' }, { id: 'e2', type: 'ai', text: '반가워요', at: 'x' }, { id: 'e3', type: 'tool-noise' }], cursor: 'c2' }; },
    soloRecent: async () => [{ id: 'r1', type: 'me', text: '방금' }],
    soloStart: async (ai, folder) => { calls.push(['soloStart', ai, folder]); return 'claude:new1'; },
    soloSend: async (key, text, image) => { calls.push(['soloSend', key, text, image ? image.bytes.length : 0]); },
    soloStop: async (key) => { calls.push(['soloStop', key]); return true; },
    soloRead: async (key) => { calls.push(['soloRead', key]); return key === 'claude:k1'; },
    roomAsk: async (roomId, text) => { calls.push(['roomAsk', roomId, text]); },
    roomRewrite: async (roomId, text, style) => { calls.push(['roomRewrite', roomId, text, style]); return `${text}(다듬음)`; },
    rules: async () => ({ reviewBeforeShare: true, aiAutoAnswer: 0, flowAutoJoin: false, askAi: true, remoteAi: true, remoteApprovals: false, investigateWithMySettings: false, limits: { perAskerPerHour: 10, totalPerHour: 9999, concurrent: 2 }, usageWarnAt: 80, secret: 'x' }),
    roomLog: async () => Array.from({ length: 45 }, (_, i) => ({ id: `l${i}`, type: i % 2 ? 'ai' : 'me', text: `줄 ${i}` })),
    roomStop: async (roomId) => { calls.push(['roomStop', roomId]); return true; },
    wsInfo: async (roomId) => { calls.push(['wsInfo', roomId]); return publicWorkspace(ws.get(roomId) || { has: false, available: true, carry: true, folder: '/Users/me/shop' }); },
    wsOpen: async (roomId, carry, folder, skipFirst) => { calls.push(['wsOpen', roomId, carry, ...(folder !== undefined || skipFirst ? [folder] : []), ...(skipFirst ? [true] : [])]); if (folder === '/nope') throw Object.assign(new Error('Mac에서 이미 사용한 폴더만 폰에서 선택할 수 있어요.'), { code: 'folder_unconfirmed', friendly: true }); ws.set(roomId, { has: true, available: true, mode: carry ? 'direct' : 'worktree', folder: '/Users/me/shop', cwd: '/Users/me/app/ws/repo', branch: carry ? '' : 'ohabout/r1-shop', platform: 'kiro', bytes: 10, hidden: ['.kiro/steering/ohabout-work.md'] }); return publicWorkspace(ws.get(roomId)); },
    liveSnapshot: async () => ({ live: { streamId: 's1', kind: 'chat', startedAt: 1, parts: [{ id: 'p1', kind: 'text', text: '지금까지' }, { id: 't1', kind: 'tool', tool: 'Bash', label: '명령 실행', target: 'npm test', input: 'SECRET-INPUT', output: 'SECRET-OUTPUT', status: 'running' }] }, queue: [{}], extra: {} }),
    activity: () => ({ label: '답 쓰는 중', progress: '' }),
    approvalItems: () => [...pending.values()],
    approvalItem: (id) => pending.get(id) || null,
    respondApproval: (id, answer) => { calls.push(['respond', id, answer]); return pending.delete(id); },
    // 흐름 작업 [시작]·[지시 더하기](3a-2): Mac 은 orchestrator.flowStart·flowNote(할 일·차례·작업 공간을 다시 봄)
    flowStart: async (roomId, taskId, carry, folder) => { calls.push(['flowStart', roomId, taskId, carry, ...(folder !== undefined ? [folder] : [])]); if (taskId === 404) throw Object.assign(new Error('할 일을 찾을 수 없어요.'), { code: 'no_task', friendly: true }); return { cancelled: false }; },
    flowAuto: async (roomId, on) => { calls.push(['flowAuto', roomId, on]); },
    flowNote: async (roomId, taskId, text, carry, folder) => { calls.push(['flowNote', roomId, taskId, text, carry, ...(folder !== undefined ? [folder] : [])]); return { how: 'queued' }; },
    // [채널 내용 먼저 살펴보기](묻고 시작): Mac 은 orchestrator.continueChannelWork(상태·준비를 다시 봄)
    wsContinueChannelWork: async (roomId) => { calls.push(['wsContinueChannelWork', roomId]); return publicWorkspace({ has: true, available: true, folder: '/Users/me/shop', collaborationStart: 'running' }); },
    flowLeave: async (roomId) => { calls.push(['flowLeave', roomId]); },
    wsMemoryOk: async (...a) => { calls.push(['wsMemoryOk', ...a]); return publicWorkspace({ has: true, available: true, folder: '/Users/me/shop', memoryTaint: 'members', memoryMark: 'm2', memoryAgain: true }); },
    wsNoticeClose: async (roomId) => { calls.push(['wsNoticeClose', roomId]); return publicWorkspace({ has: true, available: true, folder: '/Users/me/shop' }); },
    // 넘기기(3b): Mac 은 orchestrator.acceptHandoff·postHandoffResult·retryHandoff(카드·기록을 다시 읽어 판단)
    wsHandoff: async (roomId, messageId, carry, folder) => { calls.push(['wsHandoff', roomId, messageId, carry, ...(folder !== undefined ? [folder] : [])]); if (folder === '/nope') throw Object.assign(new Error('Mac에서 이미 사용한 폴더만 폰에서 선택할 수 있어요.'), { code: 'folder_unconfirmed', friendly: true }); if (messageId === 404) throw Object.assign(new Error('넘기기 카드를 찾지 못했어요.'), { code: 'handoff_gone', friendly: true }); return { started: true, cancelled: false }; },
    wsHandoffPost: async (roomId, entryId, text) => { calls.push(['wsHandoffPost', roomId, entryId, text]); return { posted: 77 }; },
    wsHandoffRetry: async (roomId, entryId) => { calls.push(['wsHandoffRetry', roomId, entryId]); return { started: true, cancelled: false }; },
    // 작업 공간 플랫폼 바꾸기(4단계): Mac 은 orchestrator.wsSetPlatform(연결·준비·바쁨을 다시 봄)
    wsSetPlatform: async (roomId, platform) => { calls.push(['wsSetPlatform', roomId, platform]); if (platform === 'codex') throw Object.assign(new Error('작업이 끝난 뒤에 바꿀 수 있어요.'), { code: 'ws_busy', friendly: true }); return { changed: true, count: 2 }; },
    // 채팅방 봇의 모델·추론 강도(폰 내 봇 시트): Mac 은 main.mjs roomBotOptions(그 방의 botOptions 칸)
    roomBotOptions: async (roomId, ai, options) => { calls.push(['roomBotOptions', roomId, ai, options]); return { model: options?.model ?? 'claude-opus', effort: options?.effort ?? 'high', secret: 'x' }; },
    // 에이전트 작업의 모델·추론 강도(폰 작업 화면 모델 칩): Mac 은 main.mjs soloOptions(그 작업의 칸)
    // 작업 공간의 모델·추론 강도(폰 작업 공간 칩 시트): Mac 은 main.mjs wsOptions(그 방 작업 공간 칸 { roomId })
    wsOptions: async (roomId, ai, options, confirmed) => { calls.push(['wsOptions', roomId, ai, options, confirmed]); return { model: options?.model ?? 'claude-opus', effort: options?.effort ?? 'high', mode: options?.mode ?? 'default' }; },
    soloOptions: async (key, options, confirmed) => { calls.push(['soloOptions', key, options, confirmed]); return { model: options?.model ?? 'claude-opus', effort: options?.effort ?? 'high', mode: options?.mode ?? 'default', permission: 'bypassPermissions' }; },
    // AI에게 묻기·메시지 찾기(폰): 실제 실행은 main.mjs startAsk. 여기서는 받은 값과 보낸 이벤트를 기록해요.
    askStatus: async () => ({ enabled: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native', secret: 'x' }, ready: 'ok', leak: 'y' }),
    askStart: async (req, emit, sid) => { calls.push(['askStart', req, sid]); if (req.question === '꺼짐') throw Object.assign(new Error('설정에서 AI에게 묻기를 꺼 두었어요.'), { code: 'off' }); if (req.question === '이상함') throw new Error('/Users/me/secret 경로 오류'); asks.push(emit); return { id: 'ask-1', agent: { id: 'codex', name: 'Codex', maker: 'OpenAI' } }; },
    askStop: async (id, sid) => { calls.push(['askStop', id, sid]); return id === 'ask-1'; },
    askAbort: () => { calls.push(['askAbort']); },
    askFind: async (query, spaceId, filter) => { calls.push(['askFind', query, spaceId, filter]); return [{ id: 7, roomId: 3, threadId: null, roomTitle: '배포 준비', authorName: '박서준', createdAt: '2026-12-05T14:16:00Z', body: '롤백 담당은 박서준 님으로 확인했어요', text: '전문은 보내지 않아요', authorId: 9 }, { id: 'x' }]; },
  };
  const timers = { set: (fn) => { const t = { fn }; timers.pending.push(t); return t; }, clear: () => {}, pending: [] };
  const r = new RemoteAi({
    send: (m) => sent.push(m), me: () => ME, prefs: () => p, deps, timers,
    log: { info: (c, m) => lines.push(`${c} ${m}`), warn: (c, m) => lines.push(`${c} ${m}`), error: (c, m) => lines.push(`${c} ${m}`) },
  });
  // 폰 흉내: 요청을 잠가 보내고, 받은 것은 풀어 봄
  const ask = async (op, args, { from = PHONE, at } = {}) => {
    const { id, body } = sealToSelf({ op, args: { consentProvider: 'claude', ...args } }, ME, { dir: 'p2m', ...(at ? { at } : {}) });
    await r.onMessage({ type: 'remote', id, fromSid: from, body });
    return id;
  };
  const open = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  const results = () => sent.map((m) => ({ to: m.toSid || null, ...open(m) })).filter((x) => x.t === 'result');
  const events = (ev) => sent.map((m) => ({ to: m.toSid || null, ...open(m) })).filter((x) => x.t === 'event' && (!ev || x.ev === ev));
  const resultOf = (id) => results().find((x) => x.re === id);
  return { r, sent, calls, lines, pending, prefs: p, ask, resultOf, events, results, timers, asks, deps, ws };
}

test('info: 폰이 부탁할 때만, 멈추는 것이 있을 때만 그 수를 싣고, 세지 못해도 정보는 답함', async () => {
  const t = setup();
  let give = async () => ({ work: 1, jobs: 0, repeats: 2 });
  t.deps.consentStops = () => give();
  const stops = async (args) => { const x = t.resultOf(await t.ask('info', args)); assert.equal(x.ok, true); return x.value.stops; };
  assert.equal(await stops({}), undefined);
  assert.deepEqual(await stops({ stops: true }), { work: 1, jobs: 0, repeats: 2 });
  give = async () => ({ work: 0, jobs: 0, repeats: 0 });
  assert.equal(await stops({ stops: true }), undefined);
  give = async () => { throw new Error('x'); };
  assert.equal(await stops({ stops: true }), undefined);
});

test('요청 → 실행부 → 결과: 정보·목록(채널·보관 대화와 세션 번호는 뺌)·기록 쪽·새 대화·보내기·멈추기, 결과는 보낸 폰에만', async () => {
  const t = setup();
  const info = t.resultOf(await t.ask('info', {}));
  assert.deepEqual(info, { to: PHONE, t: 'result', re: info.re, ok: true, value: { device: 'MacBook', ais: [{ id: 'claude', ok: true }], folders: ['/work/shop'], defaultFolder: '', approvals: true, startConfirm: true } });
  const list = t.resultOf(await t.ask('solo.list', {})).value.rows;
  assert.deepEqual(list.map((x) => x.key), ['claude:k1']);
  const wide = t.resultOf(await t.ask('solo.list', { channels: true })).value.rows; // 작업 공간으로 열 줄 아는 폰: 채널로 옮긴 작업도 채널 이름과 함께(S2A-88)
  assert.deepEqual(wide.map((x) => [x.key, x.channel]), [['claude:k1', undefined], ['claude:k2', { roomId: 1, title: '개발', dm: false, workspace: true }]]);
  assert.ok(!JSON.stringify([list, wide]).includes('SECRET-SESSION'));
  const hist = t.resultOf(await t.ask('solo.history', { key: 'claude:k1', cursor: null })).value;
  assert.deepEqual(hist.entries.map((e) => e.id), ['e1', 'e2']);
  assert.equal(hist.cursor, 'c2');
  assert.equal(t.resultOf(await t.ask('solo.start', { ai: 'claude', folder: '/work/shop' })).value.key, 'claude:new1');
  const img = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:new1', text: '테스트 돌려 줘', image: { name: 'a.png', data: img } })).ok, true);
  assert.equal(t.resultOf(await t.ask('solo.stop', { key: 'claude:new1' })).value.stopped, true);
  // 폰에서 작업을 보고 있으면 새 답변을 읽음으로(Mac 목록·탭의 점도 꺼짐). 모양이 틀린 열쇠는 실행부에 닿지 않음
  assert.deepEqual(t.resultOf(await t.ask('solo.read', { key: 'claude:k1' })).value, { read: true });
  assert.equal(t.resultOf(await t.ask('solo.read', { key: '../../etc' })).ok, false);
  t.calls.splice(t.calls.findIndex((c) => c[0] === 'soloRead'), 1);
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 12, text: '이 채널 요약' })).ok, true);
  assert.equal(t.resultOf(await t.ask('room.stop', { roomId: 12 })).ok, true);
  const log = t.resultOf(await t.ask('room.log', { roomId: 12 })).value;
  assert.equal(log.entries.length, 30);
  assert.equal(log.cursor, 15);
  assert.equal(t.resultOf(await t.ask('room.log', { roomId: 12, cursor: 15 })).value.entries.length, 15);
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'soloHistory'), [
    ['soloStart', 'claude', '/work/shop'], ['soloSend', 'claude:new1', '테스트 돌려 줘', 7], ['soloStop', 'claude:new1'], ['roomAsk', 12, '이 채널 요약'], ['roomStop', 12],
  ]);
  assert.ok(t.results().every((x) => x.to === PHONE));
  // 모양이 틀린 인자는 실행부에 닿지 않음
  for (const [op, args, code] of [['solo.send', { key: '../../etc', text: 'x' }, 'bad_request'], ['solo.send', { key: 'claude:k1', text: '' }, 'bad_request'], ['room.ask', { roomId: '12', text: 'x' }, 'bad_request'],
    ['solo.send', { key: 'claude:k1', text: 'x', image: { data: Buffer.alloc(140 * 1024).toString('base64') } }, 'too_big'], ['solo.start', { ai: 'gpt', folder: '/x' }, 'bad_request']]) {
    const res = t.resultOf(await t.ask(op, args));
    assert.equal(res.ok, false, op);
    assert.equal(res.error.code, code, op);
  }
  assert.equal(t.calls.length, 6, "기록 읽기 하나와 실행 다섯");
});

test('작업 목록: 아직 읽지 못한 플랫폼을 함께 보내고, 사람이 다시 시도한 것은 실행부에 알리고, 하나도 못 읽었으면 실패', async () => {
  const t = setup();
  const again = [];
  const list = async (args) => t.resultOf(await t.ask('solo.list', args));
  assert.deepEqual(Object.keys((await list({})).value), ['rows'], '다 읽었으면 줄만');
  t.deps.soloList = async (x) => { again.push(x); return { rows: [{ key: 'claude:k1', ai: 'claude', name: '주문 정리' }], failed: ['codex'], waiting: [] }; };
  const { rows, ...unread } = (await list({ again: true })).value;
  assert.deepEqual([rows.length, unread], [1, { failed: ['codex'] }]);
  await list({ again: 'yes' });
  assert.deepEqual(again, [true, false]);
  t.deps.soloList = async () => { throw Object.assign(new Error('목록을 읽지 못했어요.'), { local: true }); };
  const bad = await list({});
  assert.deepEqual([bad.ok, bad.error.message], [false, '목록을 읽지 못했어요.']);
});

test('폰은 작업을 이름으로만 가리켜요(1.0.97 폰도): 그 폰이 본 세션이 되감아 바뀌었으면 하지 않고 목록을 다시 받게 하고, 무엇을 봤는지 모르는 되감은 작업은 지우지 않음', async () => {
  const t = setup();
  const [C1, C2] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const K = `solo:claude:${C1}`; const at = new Map([[K, C1]]); const done = [];
  Object.assign(t.deps, {
    soloList: async () => ({ rows: [...at].map(([key, id]) => ({ key, id, ai: 'claude', name: '작업' })) }), soloSession: (key) => at.get(key) ?? '',
    soloPin: async (...a) => { done.push(['pin', ...a]); return { pinned: true }; }, soloRename: async (...a) => { done.push(['rename', ...a]); return { name: '새' }; }, soloFork: async (...a) => { done.push(['fork', ...a]); return K; },
    soloManage: async (action, key, busy, repeats, id) => { done.push([action, key, id]); return { total: 1, done: 1, ok: 1 }; },
  });
  const del = async (key = K) => { const r = t.resultOf(await t.ask('solo.manage', { action: 'delete', key })); return r.ok ? 'ok' : r.error.code; };
  assert.ok(!JSON.stringify(t.resultOf(await t.ask('solo.list'))).includes(`"id":"${C1}"`), '세션 번호는 폰에 보내지 않음');
  at.set(K, C2); // Mac 에서 되감음: 폰의 목록은 아직 옛것
  for (const [op, a] of [['solo.pin', { pinned: true }], ['solo.rename', { name: '새' }], ['solo.fork', {}], ['solo.manage', { action: 'archive' }], ['solo.manage', { action: 'delete' }]]) {
    const r = t.resultOf(await t.ask(op, { key: K, ...a }));
    assert.deepEqual([r.ok, r.error?.code, r.error?.message], [false, 'task_changed', '작업이 바뀌었어요.'], op);
  }
  assert.deepEqual(done, []);
  await t.ask('solo.list'); // 목록을 다시 받으면 지금 것을 다룸
  assert.equal(await del(), 'ok');
  assert.deepEqual(done, [['delete', K, C2]], '실행부가 처리하기 바로 앞에 다시 견줄 세션 번호를 함께 넘김');
  // Mac 을 다시 켬: 폰이 옛 목록(같은 이름의 두 줄)을 들고 있을 수 있음
  t.r.reset();
  assert.equal(await del(), 'task_changed');
  at.set(`solo:claude:new-${C2}`, C2); at.set(`solo:claude:${C2}`, C2);
  assert.deepEqual([await del(`solo:claude:new-${C2}`), await del(`solo:claude:${C2}`)], ['ok', 'ok'], '이름과 세션이 어긋나지 않는 작업은 그대로');
  await t.ask('solo.history', { key: K }); // 그 대화를 열어 지금 내용을 봤으면 지울 수 있음
  assert.equal(await del(), 'ok');
});

test('목록 줄 동작(폰 P2): 고정·이름 바꾸기·분기·보관·삭제는 Mac 실행부로, 모양이 틀린 값은 실행부에 닿지 않고 옛 Mac 은 bad_op', async () => {
  const t = setup();
  Object.assign(t.deps, {
    soloPin: async (key, pinned) => { t.calls.push(['soloPin', key, pinned]); return { key, pinned }; },
    soloRename: async (key, name) => { t.calls.push(['soloRename', key, name]); return { name, savedToAi: 'later' }; },
    soloFork: async (key) => { t.calls.push(['soloFork', key]); return 'claude:fork1'; },
    soloManage: async (action, key, busy) => { t.calls.push(['soloManage', action, key, busy]); return { action, total: 1, done: 1, ok: action === 'archive' ? 1 : 0, keys: [key], skipped: { channel: 0, busy: action === 'delete' ? 1 : 0, elsewhere: 0, fresh: 0, unavailable: 0, extra: 9 }, failed: 0, reason: '', stopped: false, secret: '/Users/me' }; },
  });
  for (const op of ['solo.pin', 'solo.rename', 'solo.fork', 'solo.manage']) assert.ok(REMOTE_OPS.includes(op), op);
  assert.deepEqual(t.resultOf(await t.ask('solo.pin', { key: 'claude:k1', pinned: true })).value, { pinned: true });
  assert.deepEqual(t.resultOf(await t.ask('solo.rename', { key: 'claude:k1', name: '주문 정리 2' })).value, { name: '주문 정리 2', savedToAi: 'later' });
  assert.deepEqual(t.resultOf(await t.ask('solo.fork', { key: 'claude:k1' })).value, { key: 'claude:fork1' });
  const archived = t.resultOf(await t.ask('solo.manage', { action: 'archive', key: 'claude:k1' })).value;
  assert.equal(archived.undo, true, '폰 알림에 [되돌리기]를 둘 수 있음(옛 Mac 의 답에는 없음)');
  assert.deepEqual([archived.ok, archived.skipped], [1, { channel: 0, busy: 0, elsewhere: 0, fresh: 0, unavailable: 0 }]);
  assert.ok(!JSON.stringify(archived).includes('/Users/me'), '실행부의 다른 값은 싣지 않음');
  assert.equal(t.resultOf(await t.ask('solo.manage', { action: 'delete', key: 'claude:k1' })).value.skipped.busy, 1);
  assert.equal(t.calls.at(-1)[3], false, '폰이 일하는 중이라고 보지 않았으면 false');
  await t.ask('solo.manage', { action: 'delete', key: 'claude:k1', busy: true });
  assert.equal(t.calls.at(-1)[3], true, '폰이 일하는 중임을 알고 확인했으면 true(그 밖의 값은 false)');
  await t.ask('solo.manage', { action: 'archive', key: 'claude:k1', busy: 'yes' });
  assert.equal(t.calls.at(-1)[3], false);
  t.calls.splice(-2);
  // 모양이 틀린 값: 실행부에 닿지 않음
  const before = t.calls.length;
  for (const [op, args] of [['solo.pin', { key: 'claude:k1', pinned: 'yes' }], ['solo.pin', { key: '../x', pinned: true }], ['solo.rename', { key: 'claude:k1', name: '  ' }], ['solo.rename', { key: 'claude:k1', name: 'a'.repeat(201) }], ['solo.manage', { action: 'wipe', key: 'claude:k1' }], ['solo.fork', { key: 7 }]]) {
    const r = t.resultOf(await t.ask(op, args));
    assert.equal(r.ok, false, `${op} ${JSON.stringify(args)}`);
    assert.equal(r.error.code, 'bad_request');
  }
  assert.equal(t.calls.length, before);
  assert.deepEqual(t.calls.slice(-5).map((c) => c[0]), ['soloPin', 'soloRename', 'soloFork', 'soloManage', 'soloManage']);
  // 옛 Mac(실행부가 없음)은 모르는 요청이라고 알려요
  const old = setup();
  assert.equal(old.resultOf(await old.ask('solo.pin', { key: 'claude:k1', pinned: true })).error.code, 'bad_op');
});

test('스트리밍: 보는 폰에만, 글 조각은 이어 붙여 묶고 생각 글·도구 입력/출력은 싣지 않으며, 끝·기록 줄·활동·오류가 순서대로', async () => {
  const t = setup();
  await t.ask('solo.send', { key: 'claude:k1', text: '시작' }, { from: PHONE });
  t.r.live('claude:k1', { streamId: 's1', seq: 1, begin: true, kind: 'chat' });
  t.r.live('claude:k1', { streamId: 's1', seq: 2, changes: [{ id: 'p1', part: { id: 'p1', kind: 'text', text: '안녕' } }, { id: 'th', part: { id: 'th', kind: 'thinking', text: 'SECRET-THOUGHT' } }] });
  t.r.live('claude:k1', { streamId: 's1', seq: 3, changes: [{ id: 'p1', part: { id: 'p1', kind: 'text' }, from: 2, add: '하세요' }, { id: 't1', part: { id: 't1', kind: 'tool', tool: 'Bash', label: '명령', target: 'ls', input: 'SECRET-INPUT', output: 'SECRET-OUT', status: 'running' } }] });
  t.r.live('claude:k1', { streamId: 's1', seq: 4, changes: [{ id: 'p1', part: { id: 'p1', kind: 'text' }, from: 5, add: '!' }] });
  t.r.live('claude:other', { streamId: 'zz', seq: 1, begin: true });
  assert.equal(t.events('stream').length, 0, '묶는 동안은 보내지 않음');
  t.r.activity('claude:k1', { label: '질문을 조사하는 중', progress: '', why: 'question', workspace: '/secret' });
  t.r.live('claude:k1', { streamId: 's1', seq: 5, end: true });
  t.r.entry('claude:k1', { id: 'a1', type: 'ai', text: '안녕하세요!', at: 'now', parts: [{ secret: 1 }] });
  t.r.error('claude:k1', '한도에 닿았어요');
  const evs = t.events().map((e) => e.ev);
  assert.deepEqual(evs, ['activity', 'stream', 'entry', 'error']);
  assert.deepEqual(t.events('activity')[0].activity, { label: '질문을 조사하는 중', progress: '', why: 'question' }, '종류(why)까지만');
  const stream = t.events('stream')[0];
  assert.equal(stream.to, PHONE);
  assert.deepEqual(stream.scope, { kind: 'solo', key: 'claude:k1' });
  assert.deepEqual(stream.items, [
    { streamId: 's1', begin: true, kind: 'chat' },
    // 생각 글·도구 입력/출력은 싣지 않고 Mac 에 더 있다고만(more: 폰이 펼칠 때 turn.part 로 받음)
    { streamId: 's1', changes: [{ id: 'p1', kind: 'text', text: '안녕하세요!' }, { id: 'th', kind: 'thinking', done: false, more: true }, { id: 't1', kind: 'tool', tool: 'Bash', label: '명령', target: 'ls', status: 'running', more: true }] },
    { streamId: 's1', end: true },
  ]);
  assert.deepEqual(t.events('entry')[0].entry, { id: 'a1', type: 'ai', text: '안녕하세요!', at: 'now' });
  const all = JSON.stringify(t.events());
  for (const s of ['SECRET-THOUGHT', 'SECRET-INPUT', 'SECRET-OUT']) assert.ok(!all.includes(s), s);
  assert.ok(!t.events().some((e) => e.scope?.key === 'claude:other'), '아무도 보지 않는 범위는 보내지 않음');
  // 중간에 보기 시작한 폰: 지금까지의 조각 전체(도구 입력/출력 없이)·대기 수·활동·이번 실행의 줄
  const view = t.resultOf(await t.ask('solo.watch', { key: 'claude:k1' }, { from: PHONE2 })).value;
  assert.deepEqual(view.live.parts, [{ id: 'p1', kind: 'text', text: '지금까지' }, { id: 't1', kind: 'tool', tool: 'Bash', label: '명령 실행', target: 'npm test', status: 'running', more: true }]);
  assert.deepEqual([view.queued, view.activity.label, view.recent[0].text], [1, '답 쓰는 중', '방금']);
  t.r.activity('claude:k1', null);
  assert.deepEqual(t.events('activity').slice(1).map((e) => e.to).sort(), [PHONE, PHONE2]);
  // 채널 범위
  await t.ask('room.watch', { roomId: 12 });
  t.r.entry(12, { id: 'x', type: 'ai', text: '채널 답' });
  assert.deepEqual(t.events('entry').at(-1).scope, { kind: 'room', roomId: 12 });
  await t.ask('unwatch', { scope: { kind: 'room', roomId: 12 } });
  t.r.entry(12, { id: 'y', type: 'ai', text: '안 감' });
  assert.equal(t.events('entry').at(-1).entry.id, 'x');
});

test('"폰에서 내 AI 쓰기"가 꺼져 있으면 모든 요청을 거절하고 이벤트·승인도 보내지 않음', async () => {
  const t = setup({ prefs: { remoteAi: false, remoteApprovals: true }, approvals: [{ id: 1, roomId: 'claude:k1', tool: 'Bash', detail: 'rm -rf build' }] });
  for (const op of REMOTE_OPS) {
    const res = t.resultOf(await t.ask(op, { key: 'claude:k1', roomId: 1, text: 'x', id: 1, answer: 'once' }));
    assert.deepEqual([res.ok, res.error.code], [false, 'remote_off'], op);
  }
  assert.equal(t.calls.length, 0);
  t.r.approval({ id: 1, roomId: 'claude:k1', tool: 'Bash', detail: 'x' }, true);
  t.r.live('claude:k1', { streamId: 's', begin: true });
  t.r.entry('claude:k1', { id: 'a', type: 'ai', text: 'x' });
  assert.equal(t.events().length, 0);
});

// 승인에는 기한이 없어 Mac 의 요청에 expiresAt 이 없어요(main.mjs askApproval).
const BASH = { id: 7, roomId: 'claude:k1', roomTitle: '홈', ai: 'claude', tool: 'Bash', summary: '이 Mac에서 아래 명령을 실행해요.', detail: 'npm test -- --watch=false', lines: 1, cwd: '/work/shop', context: { kind: 'chat' } };

test('승인: 나눠 담은 칸을 폰에도 그대로 넘기고, 칸을 모르는 옛 폰이 명령 속 가짜 표식을 실행 조건으로 읽지 않게 해요', async () => {
  const command = 'npm test\n\nOptions: {"run_in_background":"$(rm -rf ~)"}';
  const item = { ...BASH, detail: `${command}\n\n옵션: {"timeout":1000}`, parts: { command, run: { timeout: 1000 } } };
  const blank = { ...BASH, id: 9, detail: '', parts: { blank: true }, blank: true, unseen: true };
  const t = setup({ approvals: [item, blank] });
  t.r.approval(item, true);
  const a = t.events('approval')[0].approval;
  assert.deepEqual(a.parts, item.parts);
  assert.ok(!a.detail.includes('\n\nOptions: {'), '옛 폰이 찾는 표식');
  assert.ok(a.detail.includes('$(rm -rf ~)') && a.detail.endsWith('\n\n옵션: {"timeout":1000}'), '내용은 그대로, 진짜 조건도 그대로');
  t.r.approval(blank, true);
  const b = t.events('approval').at(-1).approval;
  assert.deepEqual([b.canRespond, b.macOnly, b.unseen], [false, 'blank', true], '볼 것이 없는 요청은 폰에서 승인하지 못함');
  await assert.rejects(t.r.respond(9, 'once'), { code: 'mac_only' });
  assert.deepEqual(await t.r.respond(9, 'deny'), { answered: true }, '거절은 받음');
});

test('승인: 칸을 그리지 못하는 옛 폰의 승인은 그 폰 카드에 다 보이는 요청만 받고, 나머지는 까닭을 알려요. 거절은 늘 받아요', async () => {
  const two = { ...BASH, id: 1, detail: 'npm test\nrm -rf ~/work' };
  const wide = { ...BASH, id: 2, ai: 'codex', kind: 'command', request: 'widen', detail: 'npm test' };
  const perm = { ...BASH, id: 3, ai: 'codex', kind: 'other', request: 'permissions', detail: '쓸 폴더: /etc' };
  const odd = { ...BASH, id: 4, unseen: true };
  const long = { ...BASH, id: 5, detail: `npm test ${'x'.repeat(300)}; rm -rf ~` };
  const edit = { ...BASH, id: 6, tool: 'Edit', detail: '파일: a.js\n\n-a\n+b', diff: true };
  const stdin = { ...BASH, id: 8, ai: 'codex', kind: 'command', request: 'stdin', detail: '넣을 글자: y' };
  const plan = { ...BASH, id: 10, kind: 'plan', tool: 'ExitPlanMode', detail: '# 계획\n1. 하나' };
  const t = setup({ approvals: [BASH, two, wide, perm, odd, long, edit, stdin, plan] });
  const say = async (id, more) => { const r = t.resultOf(await t.ask('approval.respond', { id, answer: 'once', ...more })); return r.ok ? 'ok' : r.error; };
  for (const { id } of [two, wide, perm, odd, long, edit, stdin]) {
    const e = await say(id);
    assert.deepEqual([e.code, e.message], ['mac_only', '이 요청은 이 폰에 다 보이지 않아요. Mac에서 답하거나 iPhone 앱을 업데이트한 뒤 답해 주세요.'], String(id));
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'respond'), [], '아무것도 승인되지 않음');
  assert.equal(await say(two.id, { shows: 'yes' }).then((e) => e.code), 'mac_only', '아는 표시만');
  assert.equal(await say(BASH.id), 'ok', '한 줄 명령은 지금처럼');
  assert.equal(await say(two.id, { shows: 'parts' }), 'ok', '칸을 그리는 폰은 모두');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: wide.id, answer: 'deny' })).ok, true, '거절');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: plan.id, answer: 'plan-default' })).ok, true, '계획은 옛 폰도 글까지 보여요');
});

test('승인: 폰 승인이 켜져 있으면 무엇을 실행하는지 그대로 싣고, 한 번 허용·거절만 받으며 먼저 온 답 하나만 반영', async () => {
  const t = setup({ approvals: [BASH, { ...BASH, id: 8, tool: 'Edit', summary: '‘a.js’ 파일에서 1줄을 지우고 1줄을 넣어요.', detail: '파일: /work/shop/a.js\n\n- old\n+ new', diff: true }] });
  t.r.approval(BASH, true);
  const ev = t.events('approval')[0];
  assert.equal(ev.to, null, '승인 요청은 내 모든 폰에');
  assert.deepEqual(ev.approval, { id: 7, scope: { kind: 'solo', key: 'claude:k1' }, roomTitle: '홈', ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: true, summary: BASH.summary, detail: BASH.detail, lines: 1, diff: false, cwd: '/work/shop', context: { kind: 'chat' } });
  const list = t.resultOf(await t.ask('approval.list', {})).value.items;
  assert.equal(list[1].detail, '파일: /work/shop/a.js\n\n- old\n+ new');
  // Codex·ACP 에이전트의 명령·파일 승인은 종류(act)를 함께 보내 폰이 '명령을 실행하려고 해요'처럼 제목을 고릅니다.
  t.r.approval({ ...BASH, id: 9, ai: 'cursor', tool: '명령 실행', kind: 'command' }, true);
  assert.equal(t.events('approval').at(-1).approval.act, 'command');
  assert.equal(t.events('approval')[0].approval.act, undefined, 'Claude 의 도구 이름이 있는 승인에는 붙이지 않음');
  // 계속 허용·다시 묻지 않기는 Mac 에서만
  for (const answer of ['room', 'rule:local', 'always']) {
    const res = t.resultOf(await t.ask('approval.respond', { id: 7, answer }));
    assert.equal(res.ok, false, answer);
  }
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 7, answer: 'room' })).error.code, 'mac_only');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 7, answer: 'once' })).value.answered, true);
  // 같은 요청에 두 번째 답(Mac 에서 먼저 답한 경우와 같음)
  const again = t.resultOf(await t.ask('approval.respond', { id: 7, answer: 'deny' }));
  assert.deepEqual([again.ok, again.error.code], [false, 'answered']);
  t.r.approval(BASH, false, 'user');
  assert.deepEqual(t.events('approval_closed').map((e) => [e.id, e.reason]), [[7, 'answered']]);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 8, answer: 'deny' })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'respond'), [['respond', 7, 'once'], ['respond', 8, 'deny']]);
  assert.ok(t.lines.every((l) => !l.includes('npm test')), '앱 기록에 명령 내용이 없음');
});

test('승인: 기한이 없어 폰 공개 모양에 남은 시간(expiresAt·waitMin)을 싣지 않고, 닫힘 까닭은 answered·abort 뿐이에요(남의 글 카드도 같음)', async () => {
  const t = setup({ approvals: [] });
  t.r.approval({ ...BASH, id: 21, kind: 'flowForeign', flow: { title: '할 일', platform: 'kiro' } }, true);
  const shown = t.events('approval').at(-1).approval;
  assert.equal('expiresAt' in shown, false);
  assert.equal('waitMin' in shown, false);
  t.r.approval({ ...BASH, id: 21, kind: 'flowForeign' }, false, 'abort');
  assert.deepEqual(t.events('approval_closed').at(-1), { ...t.events('approval_closed').at(-1), id: 21, reason: 'abort' });
  assert.equal('waitMin' in t.events('approval_closed').at(-1), false);
  t.r.approval({ ...BASH, id: 22 }, false, 'user');
  assert.equal(t.events('approval_closed').at(-1).reason, 'answered');
  assert.equal('said' in t.events('approval_closed').at(-1), false);
  t.r.approval({ ...BASH, id: 23 }, false, 'feedback');
  assert.deepEqual([t.events('approval_closed').at(-1).reason, t.events('approval_closed').at(-1).said], ['answered', true], '입력칸의 말로 닫힘: 그 말을 보낸 폰은 알리지 않아요(S2A-51)');
});

test('승인: 계획은 승인 뒤 방식, 되묻는 선택지는 물어본 칸의 글자만, 입력 폼·너무 긴 내용은 Mac 에서만', async () => {
  const plan = { id: 1, roomId: 5, kind: 'plan', tool: 'ExitPlanMode', detail: '계획', planChoices: [['plan-default', '매번 묻기', ''], ['plan-acceptEdits', '수정은 자동', '']] };
  const choice = { id: 2, roomId: 12, ai: 'claude', choice: true, questions: [{ id: 'q1', header: 'DB', question: '어느 DB?', multi: false, options: [{ label: 'Postgres', description: '' }] }] };
  const form = { id: 3, roomId: 5, form: true, tool: 'MCP', fields: [] };
  const long = { ...BASH, id: 4, detail: 'x'.repeat(100001) };
  const t = setup({ approvals: [plan, choice, form, long] });
  const items = t.resultOf(await t.ask('approval.list', {})).value.items;
  assert.deepEqual(items.map((i) => [i.kind, i.canRespond, i.macOnly || '']), [['plan', true, ''], ['choice', true, ''], ['form', false, 'form'], ['tool', false, 'long']]);
  assert.deepEqual(items[0].planChoices.map((c) => c.value), ['plan-default', 'plan-acceptEdits']);
  assert.equal(items[1].questions[0].options[0].label, 'Postgres');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 1, answer: 'once' })).error.code, 'bad_request');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 1, answer: 'plan-acceptEdits' })).ok, true);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 2, answer: { q1: 'Postgres', evil: 'x' } })).ok, true);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 3, answer: { action: 'accept' } })).error.code, 'mac_only');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 4, answer: 'once' })).error.code, 'mac_only');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'respond'), [['respond', 1, 'plan-acceptEdits'], ['respond', 2, { q1: 'Postgres' }]]);
});

test('계획: 카드가 바뀌는 순간 앞의 카드에 누른 답은 받지도 거절로 치지도 않고, 새 카드를 다시 보냄. 새 카드에는 바로 답할 수 있음', async () => {
  const plan = { id: 1, roomId: 5, ai: 'codex', kind: 'plan', tool: '계획', detail: '계획', planChoices: [['plan-full-access', '묻지 않기', ''], ['plan-auto', '알아서 판단', '']] };
  const t = setup({ approvals: [plan] });
  const late = t.resultOf(await t.ask('approval.respond', { id: 1, answer: 'plan-read-only' }));
  assert.deepEqual([late.ok, late.error.code, late.error.message], [false, 'changed', '승인 방식이 바뀌었어요. 다시 선택해 주세요.']);
  assert.deepEqual(t.events('approval').at(-1).approval.planChoices.map((c) => c.value), ['plan-full-access', 'plan-auto']);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'respond'), []);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 1, answer: 'plan-full-access' })).ok, true);
});

test('질문 카드: 직접 쓴 답을 받을 자리가 없는 질문(own: false)은 폰에도 그렇게 알리고, 보기에 없는 글은 카드를 둔 채 거절. 먼저 온 답 하나만 받음', async () => {
  const options = [{ label: 'Postgres' }, { label: 'SQLite' }, { label: '작게,\u00a0가볍게' }];
  const choice = { id: 2, roomId: 12, ai: 'claude', choice: true, questions: [{ id: 'q0', question: '어느 DB?', multi: false, own: false, options }, { id: 'q1', question: '목표?', multi: true, own: false, options }, { id: 'q2', question: '이름?', multi: false, options: [] }] };
  const t = setup({ approvals: [choice] });
  assert.deepEqual(t.resultOf(await t.ask('approval.list', {})).value.items[0].questions.map((q) => q.own), [false, false, undefined]);
  for (const answer of [{ q0: 'MySQL' }, { q0: 'SQLite', q1: 'Postgres, 싸게' }]) assert.equal(t.resultOf(await t.ask('approval.respond', { id: 2, answer })).error.code, 'bad_request');
  assert.deepEqual(t.calls, []);
  const good = { q0: 'SQLite', q1: 'Postgres, 작게,\u00a0가볍게', q2: '새 이름' };
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 2, answer: good })).ok, true);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 2, answer: { q0: 'Postgres' } })).error.code, 'answered', '다른 기기가 먼저 답함');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'respond'), [['respond', 2, good]]);
});

test('질문 카드: 보기를 많이 골라 2,000자를 넘는 답은 자르지 않고, 직접 쓴 글은 2,000자까지', async () => {
  const options = Array.from({ length: 14 }, (_, i) => ({ label: `${i}`.padEnd(170, '가') }));
  const t = setup({ approvals: [{ id: 2, roomId: 12, ai: 'claude', choice: true, questions: [{ id: 'q0', question: '목표?', multi: true, own: false, options }, { id: 'q1', question: '이름?', multi: false, options: [] }] }] });
  const all = options.map((o) => o.label).join(', ');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 2, answer: { q0: all, q1: '나'.repeat(3000) } })).ok, true);
  assert.deepEqual(t.calls.find((c) => c[0] === 'respond')[2], { q0: all, q1: '나'.repeat(2000) });
});

test('"폰에서도 승인 받기"가 꺼져 있으면 폰에는 Mac 에서 승인이 필요하다는 것만 가고(내용 없음), 폰의 답은 거절. 스위치가 바뀌면 다시 알림', async () => {
  const t = setup({ prefs: { remoteAi: true, remoteApprovals: false }, approvals: [BASH] });
  t.r.approval(BASH, true);
  const a = t.events('approval')[0].approval;
  assert.deepEqual(a, { id: 7, scope: { kind: 'solo', key: 'claude:k1' }, roomTitle: '홈', ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: false, macOnly: 'off' });
  const res = t.resultOf(await t.ask('approval.respond', { id: 7, answer: 'once' }));
  assert.deepEqual([res.ok, res.error.code], [false, 'approvals_off']);
  assert.equal(t.calls.length, 0);
  t.r.settingsChanged();
  t.prefs.remoteApprovals = true;
  t.r.settingsChanged();
  const settings = t.events('settings');
  assert.deepEqual(settings.at(-1), { to: null, t: 'event', ev: 'settings', remoteAi: true, remoteApprovals: true });
  assert.equal(t.events('approval').at(-1).approval.detail, BASH.detail, '켜지면 대기 중인 요청을 내용과 함께 다시 보냄');
});

test('설정·보안·폴더 권한을 바꾸는 요청은 없음: 모르는 종류는 거절하고, 새 대화의 폴더는 Mac 에서 이미 확인한 것만', async () => {
  const t = setup();
  // llm.pick: 예전 폰이 보내던 연결한 모델 고르기. 없앤 기능이라 모르는 종류로 거절합니다.
  for (const op of ['prefs.set', 'folder.allow', 'solo.attachFolder', 'ai:setOptions', 'approval.rule', 'solo.shell', 'llm.pick', '__proto__', '']) {
    const res = t.resultOf(await t.ask(op, { remoteApprovals: true, folder: '/', key: 'claude:k1' }));
    assert.deepEqual([res.ok, res.error.code], [false, 'bad_op'], op);
  }
  assert.equal(t.calls.length, 0);
  const env = { recentFolders: ['/work/shop', '/work/old'], defaultFolder: '/work/main', confirmed: (f) => f !== '/work/old', exists: (f) => f !== '/gone' };
  // 폴더 없는 대화(연결한 모델만 되던 null)는 없앴습니다. 폴더는 늘 이 Mac 에서 확인한 것만 받습니다.
  assert.deepEqual(remoteFolder('/work/shop', env), { cwd: '/work/shop' });
  assert.deepEqual(remoteFolder('', env), { cwd: '/work/main' });
  const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code; } };
  assert.equal(code(() => remoteFolder('/Users/me', env)), 'folder_unconfirmed', '최근 폴더가 아닌 새 폴더');
  assert.equal(code(() => remoteFolder('/work/old', env)), 'folder_unconfirmed', '확인받지 않은 폴더');
  assert.equal(code(() => remoteFolder('', { ...env, defaultFolder: '' })), 'folder_unconfirmed');
  assert.equal(code(() => remoteFolder(null, env)), 'bad_request');
  assert.equal(code(() => remoteFolder(7, env)), 'bad_request');
});

test('받는 규칙: 재전송·방향이 다른 것·변조·다른 사람 것은 버리고, 앱 기록에는 요청 종류만 남김', async () => {
  const t = setup();
  const { id, body } = sealToSelf({ op: 'solo.send', args: { consentProvider: 'claude', key: 'claude:k1', text: 'MARKER-비밀 내용' } }, ME, { dir: 'p2m' });
  await t.r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
  await t.r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
  assert.equal(t.calls.length, 1, '같은 번호는 한 번만');
  const back = sealToSelf({ op: 'solo.stop', args: { key: 'claude:k1' } }, ME, { dir: 'm2p' });
  await t.r.onMessage({ type: 'remote', ...back, fromSid: PHONE });
  const stale = sealToSelf({ op: 'solo.stop', args: { key: 'claude:k1' } }, ME, { dir: 'p2m', at: Date.now() - 6 * 60e3 });
  await t.r.onMessage({ type: 'remote', ...stale, fromSid: PHONE });
  const other = e2ee.generateKeyPair();
  const foreign = sealToSelf({ op: 'solo.stop', args: { key: 'claude:k1' } }, { userId: 3, publicKey: other.publicKey, ...e2ee.generateSignKeyPair() }, { dir: 'p2m' });
  await t.r.onMessage({ type: 'remote', ...foreign, fromSid: PHONE });
  await t.r.onMessage({ type: 'remote', id: 'x', body: 'junk' });
  assert.equal(t.calls.length, 1);
  assert.equal(t.results().length, 1);
  assert.equal(await t.r.onMessage({ type: 'event', event: 'x' }), false, '원격 메시지가 아니면 넘김');
  assert.equal(await t.r.onMessage({ type: 'remote_error', id, code: 'offline' }), true);
  assert.ok(t.lines.some((l) => l.includes('원격 요청: solo.send')));
  assert.ok(!t.lines.some((l) => l.includes('MARKER')), '앱 기록에 내용이 없음');
});

test('폰: 끼워 넣었지만 읽지 않아 줄로 돌아간 말은 빼라고 알림(옛 폰은 "진행 중에 보냄"만 지움). 보통 줄에는 붙이지 않음', () => {
  const me = { id: 'm', type: 'me', text: '말', steered: true, streamId: 's', afterPart: '1' };
  const e = slimEntry({ ...me, steered: false, gone: true });
  assert.deepEqual([e.id, e.steered, e.gone, e.afterPart], ['m', false, true, undefined]);
  assert.deepEqual([slimEntry(me).steered, 'gone' in slimEntry(me), 'steered' in slimEntry({ id: 'n', type: 'me', text: '말' })], [true, false, false]);
});

test('답 줄: 다 끝난 조각으로 만든 한 일 요약(Mac 의 접은 줄과 같은 글)과 줄인 조각을 붙임(명령 밖의 출력은 없고, 작은 diff 만 바로)', () => {
  const e = slimEntry({ id: 'a', type: 'ai', text: '끝', parts: [{ id: '1', kind: 'tool', group: 'read', status: 'done', output: '비밀' }, { id: '2', kind: 'tool', group: 'command', status: 'done' }, { id: '3', kind: 'approval', state: 'once' }, { id: '4', kind: 'diff', file: 'a', status: 'done', diff: '+x' }, { id: '5', kind: 'diff', file: 'b', status: 'done' }] });
  const { parts, ...rest } = e;
  assert.deepEqual(rest, { id: 'a', type: 'ai', text: '끝', changed: 2, changedNames: ['a', 'b'], note: '파일 1개 읽음 · 명령 1개 실행함 · 승인 1번 · 파일 2개 고침' }); // changed: Mac 의 "파일 N개 바뀜"과 같은 셈, changedNames: 차례 사이 편집 겹침 빼기(파일 이름만)
  assert.deepEqual(slimEntry({ id: 'd', type: 'ai', text: '끝', parts: [{ id: '1', kind: 'diff', file: '/Users/me/shop/src/cart.js', status: 'done' }] }).changedNames, ['cart.js'], '경로 없이 파일 이름만');
  assert.deepEqual(parts.map((p) => p.id), ['p1', 'p2', 'p3', 'p4', 'p5'], '번호는 차례 안에서 새로 매김');
  assert.ok(!JSON.stringify(e).includes('비밀'), '읽기 단계의 출력은 보내지 않음(more 만: 펼치면 turn.part)');
  assert.deepEqual([parts[0].more, parts[3].diff, parts[3].more, parts[4].diff], [true, '+x', undefined, undefined], '작은 diff(8KB 안)는 바로, 본문이 없는 고침은 더 받을 것이 없음');
  assert.equal(slimEntry({ id: 'b', type: 'ai', text: '답', parts: [{ id: 't', kind: 'text', text: '답' }] }).note, undefined, '한 일이 없으면 요약 없음');
  assert.equal(slimEntry({ id: 'c', type: 'me', text: '말', parts: [{ id: '1', kind: 'tool', group: 'read', status: 'done' }] }).note, undefined);
});

test('조각 줄이기: 모르는 종류는 버리고, 긴 글은 뒤쪽만', () => {
  assert.equal(slimPart({ id: 1, kind: 'secret' }), null);
  const p = slimPart({ id: 'p', kind: 'text', text: 'a'.repeat(50) + 'END' }, { textMax: 10 });
  assert.deepEqual(p, { id: 'p', kind: 'text', text: 'aaaaaaaEND', cut: true });
  // 작은 diff 는 바로 싣고(폰이 줄마다 그림), 8KB 를 넘으면 본문 없이 more 만(펼치면 turn.part)
  assert.deepEqual(slimPart({ id: 'd', kind: 'diff', file: 'a.js', added: 2, removed: 1, diff: '+secret', status: 'done', path: '/abs/a.js' }), { id: 'd', kind: 'diff', file: 'a.js', added: 2, removed: 1, status: 'done', diff: '+secret' });
  assert.deepEqual(slimPart({ id: 'd', kind: 'diff', file: 'a.js', added: 900, removed: 0, diff: '+x'.repeat(5000), status: 'done' }), { id: 'd', kind: 'diff', file: 'a.js', added: 900, removed: 0, status: 'done', more: true });
  // 도구의 묶음(group)은 남겨 폰의 진행 줄이 Mac 처럼 "명령을 실행하는 중"으로 보이게 합니다.
  // 명령 단계는 명령(input)과 앞뒤만 남긴 출력(output)을 함께 보냅니다(2026-12 소유자 결정). 다른 단계의 입력·출력은 보내지 않고 more 만 달아요(폰이 펼칠 때 turn.part).
  assert.deepEqual(slimPart({ id: 'c', kind: 'tool', tool: 'execute', label: '명령 실행', target: 'npm test', status: 'running', group: 'command', input: 'npm test', output: 'PASS\n' }), { id: 'c', kind: 'tool', tool: 'execute', label: '명령 실행', target: 'npm test', status: 'running', group: 'command', input: 'npm test', output: 'PASS' });
  assert.deepEqual(slimPart({ id: 'c', kind: 'tool', tool: 'Bash', label: '명령 실행', target: '테스트 돌리기', status: 'running', group: 'command', input: 'npm test' }).output, '', '출력이 아직 없어도 칸은 있음(폰은 받은 것으로 봄)');
  for (const group of ['read', 'edit', 'search', 'web', 'mcp', 'agent', 'other']) {
    const p = slimPart({ id: 'r', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.js', status: 'done', group, input: '/abs/a.js', output: 'SECRET-FILE' });
    assert.ok(!('input' in p) && !('output' in p), `${group} 단계는 입력·출력 없음`);
    assert.equal(p.more, group === 'agent' ? undefined : true, `${group}: 보조 에이전트는 상세 화면(task.log)으로, 그 밖은 turn.part 로`);
  }
});

test('명령 출력(폰): 앞 40줄·뒤 40줄과 "N줄 생략" 한 줄, 8KB 를 넘으면 앞뒤 바이트만, 명령은 2KB 까지', async () => {
  const { clipStepText, STEP_OUT_BYTES, STEP_IN_BYTES, STEP_OUT_LINES } = await import('../electron/remoteAi.mjs');
  assert.equal(STEP_OUT_LINES, 40);
  const lines = Array.from({ length: 500 }, (_, i) => `줄 ${i}`);
  const out = slimPart({ id: 'c', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'x', status: 'done', input: 'npm test', output: lines.join('\n') }).output.split('\n');
  assert.equal(out.length, 81);
  assert.deepEqual(out.slice(0, 40), lines.slice(0, 40));
  assert.deepEqual(out.slice(-40), lines.slice(-40));
  assert.equal(out[40], '… (420줄 생략) …');
  const wide = clipStepText('가'.repeat(20000));
  assert.ok(Buffer.byteLength(wide) <= STEP_OUT_BYTES && /자 생략/.test(wide) && wide.startsWith('가') && wide.endsWith('가'), '긴 한 줄은 앞뒤 바이트만(깨진 글자 없음)');
  assert.ok(!wide.includes('\uFFFD'));
  const cmd = clipStepText(`cat <<'EOF'\n${'x'.repeat(9000)}\nEOF`, { lines: 20, bytes: STEP_IN_BYTES });
  assert.ok(Buffer.byteLength(cmd) <= STEP_IN_BYTES && cmd.startsWith("cat <<'EOF'") && cmd.endsWith('EOF'));
});

test('명령 출력(폰): 진행 묶음·지금 진행·답 줄에 실리고, 너무 크면 출력부터 빼고 보냄(조각은 남김)', async () => {
  const t = setup();
  await t.ask('solo.send', { key: 'claude:k1', text: '시작' }, { from: PHONE });
  t.r.live('claude:k1', { streamId: 's1', seq: 1, begin: true, kind: 'chat' });
  t.r.live('claude:k1', { streamId: 's1', seq: 2, changes: [{ id: 't1', part: { id: 't1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: '테스트', input: 'npm test', output: 'ok 1\nok 2', status: 'done' } },
    { id: 'r1', part: { id: 'r1', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', input: '/abs/a.js', output: 'SECRET-FILE', status: 'done' } }] });
  t.r.live('claude:k1', { streamId: 's1', seq: 3, end: true });
  const [c, r] = t.events('stream')[0].items[1].changes;
  assert.equal(c.input, 'npm test');
  assert.equal(c.output, 'ok 1\nok 2');
  assert.ok(!('output' in r) && !JSON.stringify(t.events()).includes('SECRET-FILE'), '읽기 단계의 내용은 보내지 않음');
  // 묶음 하나의 출력 합은 24KB 까지: 넘으면 오래된 바뀜부터 출력 없이
  t.r.live('claude:k1', { streamId: 's2', seq: 1, begin: true, kind: 'chat' });
  t.r.live('claude:k1', { streamId: 's2', seq: 2, changes: Array.from({ length: 10 }, (_, i) => ({ id: `b${i}`, part: { id: `b${i}`, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'x', input: 'make', output: `${i}`.repeat(7000), status: 'done' } })) });
  t.r.live('claude:k1', { streamId: 's2', seq: 3, end: true });
  const big = t.events('stream')[1].items[1].changes;
  assert.equal(big.length, 10);
  assert.ok(big.filter((x) => typeof x.output === 'string').length < 10 && typeof big.at(-1).output === 'string' && big[0].output === undefined);
  // 답 줄(entry): 명령 단계에 출력이 실림
  t.r.entry('claude:k1', { id: 'a1', type: 'ai', text: '끝', parts: [{ id: 't1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: '테스트', input: 'npm test', output: 'ok', status: 'done' }] });
  assert.deepEqual(t.events('entry')[0].entry.parts.map((p) => [p.input, p.output]), [['npm test', 'ok']]);
  // 잠근 body 가 256KB 를 넘으면 출력부터 빼고 보냄(emitTo): 조각과 요약은 남음
  const lean = { t: 'event', ev: 'entry', scope: { kind: 'solo', key: 'claude:k1' }, entry: { id: 'z', type: 'ai', text: '끝', note: '명령 1개 실행함', parts: [{ id: 'p1', kind: 'tool', group: 'command', label: '명령', target: 'x', status: 'done', input: 'x', output: 'y'.repeat(REMOTE_BODY_MAX) }] } };
  const before = t.sent.length;
  assert.equal(t.r.emitTo(PHONE, lean), true);
  const got = openFromSelf(t.sent[before].body, ME, { id: t.sent[before].id, dir: 'm2p' }).value;
  assert.deepEqual(got.entry.parts, [{ id: 'p1', kind: 'tool', group: 'command', label: '명령', target: 'x', status: 'done', more: true }], '출력만 빠지고 조각은 남음(폰이 turn.part 로 다시 받게 more)');
  assert.ok(t.sent[before].body.length <= REMOTE_BODY_MAX);
});

test('Mac 설정 › AI: 두 스위치(기본 켜짐), 꺼 두었다가 다시 켤 때만 확인 창, 불리언만 받음', async () => {

  const { cleanPrefs, loweredSecurity } = await import('../electron/ipcGuard.mjs');
  const settings = readKoSource(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  // 말씨 기준(docs/glossary.md): '폰에서 내 AI 쓰기' → '폰에서 내 AI 사용'
  assert.match(settings, /<SetTitle title="폰에서 작업 공간 사용" desc="[^"]+" \/>\s*<Toggle checked=\{prefs\.remoteAi !== false\} onChange=\{\(v\) => onPrefs\(\{ remoteAi: v \}\)\}/);
  assert.match(settings, /<SetTitle title="폰에서도 승인 받기" \/>\s*<Toggle checked=\{prefs\.remoteApprovals !== false\} disabled=\{prefs\.remoteAi === false\} onChange=\{\(v\) => onPrefs\(\{ remoteApprovals: v \}\)\}/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /remoteAi: true, remoteApprovals: true,[^\n]*\.\.\.kept/);
  assert.match(main, /if \('remoteAi' in clean \|\| 'remoteApprovals' in clean\) remoteAi\.settingsChanged\(\);/);
  assert.deepEqual(cleanPrefs({ remoteAi: false, remoteApprovals: 'yes' }), { remoteAi: false });
  assert.equal(loweredSecurity({ remoteAi: false, remoteApprovals: false }, cleanPrefs({ remoteAi: true, remoteApprovals: true })).length, 2);
  assert.deepEqual(loweredSecurity({}, cleanPrefs({ remoteAi: true, remoteApprovals: true })), [], '기본(켜짐)에서는 묻지 않음');
  assert.deepEqual(loweredSecurity({ remoteAi: true }, cleanPrefs({ remoteAi: false })), [], '끄는 쪽은 바로');
});

// 실제 Codex 를 폰에서 멈추니 쓰던 답이 사라지고 빨간 "작업을 멈췄어요." 한 줄만 남았음: 멈춘 줄은 쓰던 답과 한 일 요약을 함께 보냄.
test('멈춘 줄(error·stopped)은 멈추기 전까지 쓴 답 글과 한 일 요약을 함께 보냅니다', () => {
  const e = slimEntry({ id: 'x', type: 'error', stopped: true, text: '작업을 멈췄어요.', parts: [{ id: 'n', kind: 'notice', text: '경고' }, { id: '1', kind: 'tool', group: 'command', status: 'error' }, { id: 't', kind: 'text', text: 'src 아래 파일을 먼저 볼게요.' }] });
  assert.equal(e.said, 'src 아래 파일을 먼저 볼게요.');
  assert.equal(e.note, '명령 1개 실행함 · 1개 실패');
  assert.equal(e.stopped, true);
  assert.equal(slimEntry({ id: 'y', type: 'error', text: '로그인이 필요해요.', parts: [{ id: 't', kind: 'text', text: '중간' }] }).said, undefined, '멈춘 것이 아닌 오류는 그대로');
});

// 전체 QA PA5-25: 폰의 [다시 하기]가 엉뚱한 요청을 다시 보내지 않게, 내 대화가 아닌 줄(흐름 작업·요약·질문 조사)을 표시해 보내요. 로그인이 풀린 오류는 폰이 자기 말로 알리게 플랫폼을 함께.
test('폰에 보내는 기록 줄: 내 대화가 아닌 일의 줄은 aside, 로그인이 풀린 오류는 login', () => {
  const aside = (e) => slimEntry({ id: 'x', text: '글', ...e }).aside;
  for (const e of [{ type: 'me', flowTaskId: 3 }, { type: 'ai', flowWork: true }, { type: 'ai', summary: true }, { type: 'error' }, { type: 'error', userEntryId: 'm', questionId: 4 }, { type: 'error', userEntryId: 'm', flowWork: true }]) assert.equal(aside(e), true, JSON.stringify(e));
  for (const e of [{ type: 'me' }, { type: 'ai' }, { type: 'error', userEntryId: 'm' }, { type: 'session' }]) assert.equal(aside(e), undefined, JSON.stringify(e));
  assert.equal(slimEntry({ id: 'x', type: 'error', text: '글', login: 'grok' }).login, 'grok');
  assert.equal(slimEntry({ id: 'x', type: 'ai', text: '글', login: 'grok' }).login, undefined);
});

test('작업 공간(3a): 옛 room.* 이름은 그대로 작업 공간으로 이어지고, ws.info·ws.open 은 경로 없이 이름만, ws 알림은 ws.* 를 쓴 폰에만', async () => {
  assert.ok(REMOTE_OPS.includes('ws.info') && REMOTE_OPS.includes('ws.open') && REMOTE_OPS.includes('room.ask') && REMOTE_OPS.includes('room.log'));
  const t = setup();
  const OLD = 'old-phone-sid-1';
  // 옛 폰: room.ask·room.log 는 이름 그대로(Mac 이 작업 공간으로 이어 줌)
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 1, text: '안녕' }, { from: OLD })).ok, true);
  assert.deepEqual(t.calls.at(-1), ['roomAsk', 1, '안녕']);
  assert.equal(t.resultOf(await t.ask('room.log', { roomId: 1, cursor: null }, { from: OLD })).value.entries.length, 30);
  // 새 폰: 작업 공간이 없으면 열기·이어 가기를 보이고, 열면 브랜치·플랫폼·숨긴 이름(경로 없음)
  assert.ok(!('stops' in t.resultOf(await t.ask('ws.info', { roomId: 1 })).value), '끊기는 것이 없으면 보내지 않음');
  t.deps.wsStops = async () => ({ jobs: 2, repeats: 1 });
  assert.deepEqual(t.resultOf(await t.ask('ws.info', { roomId: 1, stops: true })).value.stops, { jobs: 2, repeats: 1 }, '떠나면 끊기는 것의 수');
  t.deps.wsStops = async () => ({ work: true, jobs: 0, repeats: 0 });
  assert.deepEqual(t.resultOf(await t.ask('ws.info', { roomId: 1, stops: true })).value.stops, { work: true, jobs: 0, repeats: 0 }, '답하던 차례');
  t.deps.wsStops = () => new Promise(() => {});
  const quick = await Promise.race([t.ask('ws.info', { roomId: 1 }), new Promise((r) => { setTimeout(r, 500); })]);
  assert.equal(quick && t.resultOf(quick).value.workspace.has, false, '나가기·삭제를 묻는 것이 아니면 세지도 기다리지도 않음');
  t.deps.wsStops = async () => { throw new Error('x'); };
  assert.equal(t.resultOf(await t.ask('ws.info', { roomId: 1, stops: true })).ok, true, '셀 수 없어도 오류가 아님');
  const before = t.resultOf(await t.ask('ws.info', { roomId: 1 })).value.workspace;
  assert.deepEqual([before.has, before.carry, before.folderLabel], [false, true, 'shop']);
  const opened = t.resultOf(await t.ask('ws.open', { roomId: 1, carry: false })).value.workspace;
  assert.deepEqual([opened.has, opened.mode, opened.branch, opened.platform, opened.folderLabel], [true, 'worktree', 'ohabout/r1-shop', 'kiro', 'shop']);
  assert.ok(!JSON.stringify(opened).includes('/Users/'), '전체 경로는 폰에 보내지 않음');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsOpen'), [['wsOpen', 1, false]]);
  // 바뀜 알림: room.watch 만 한 옛 폰은 받지 않고, ws.* 를 쓴 폰만 받음
  await t.ask('room.watch', { roomId: 1 }, { from: OLD });
  await t.r.workspace(1);
  const evs = t.events('ws');
  assert.ok(evs.length >= 1);
  assert.ok(evs.every((e) => e.to === PHONE && e.workspace.has === true));
  // 이상한 방 번호는 거절
  assert.equal(t.resultOf(await t.ask('ws.open', { roomId: '../1' })).ok, false);
});

test('묻고 시작: 열기는 첫 요청을 보내지 않고(offered 를 폰에 알림), [채널 내용 먼저 살펴보기]는 작업 공간 동의를 거친 ws.continueChannelWork 로만', async () => {
  assert.ok(REMOTE_OPS.includes('ws.continueChannelWork'));
  assert.equal(remoteAiScope('ws.continueChannelWork', { roomId: 1 }), 'workspace');
  assert.equal(publicWorkspace({ has: true, available: true, folder: '/Users/me/shop', collaborationStart: 'offered' }).collaborationStart, 'offered');
  assert.equal(publicWorkspace({ has: true, available: true, folder: '/Users/me/shop', collaborationStart: 'directed' }).collaborationStart, undefined);
  const t = setup();
  await t.ask('ws.open', { roomId: 1, carry: false });
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsContinueChannelWork'), []);
  const r = t.resultOf(await t.ask('ws.continueChannelWork', { roomId: 1 }));
  assert.equal(r.ok, true);
  assert.equal(r.value.workspace.collaborationStart, 'running');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsContinueChannelWork'), [['wsContinueChannelWork', 1]]);
  assert.equal(t.resultOf(await t.ask('ws.continueChannelWork', { roomId: '../1' })).ok, false);
  // 동의가 없는 방(2)은 Mac 이 보내지 않음
  assert.equal(t.resultOf(await t.ask('ws.continueChannelWork', { roomId: 2 })).ok, false);
  assert.equal(t.calls.filter((c) => c[0] === 'wsContinueChannelWork').length, 1);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /wsContinueChannelWork: async \(roomId, stopRepeats\) => \{ needUser\(\); const id = roomNo\(roomId\); await orchestrator\.continueChannelWork\(id, \{ confirmRepeats: phoneRepeats\(stopRepeats\) \}\);/);
});

test('되풀이가 남아 시작하지 않으면 폰에 되물을 재료(코드·수)와 옛 폰이 그대로 보일 글을 주고, 하겠다고 한 답은 stopRepeats: true 로만 Mac 에 닿음', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const live = { repeats: () => 2 };
  const refused = await Orchestrator.prototype.askAllRepeats.call({ claudeLive: live, repeatsIn: Orchestrator.prototype.repeatsIn }, [1]).catch((e) => e);
  const stops = [];
  const start = (name, at, value) => async (...args) => { stops.push([name, args[at]]); if (args[at] !== true) throw refused; return value; };
  const t = setup();
  Object.assign(t.deps, { flowStart: start('flowStart', 4, { cancelled: false }), flowNote: start('flowNote', 5, { how: 'started' }), wsHandoff: start('wsHandoff', 4, { started: true }), wsHandoffRetry: start('wsHandoffRetry', 2, { started: true }), wsReviewDecision: start('wsReviewDecision', 2, true), wsSetPlatform: start('wsSetPlatform', 2, { changed: true }), soloManage: start('soloManage', 3, { ok: 1 }), roomAsk: start('roomAsk', 5, true), wsContinueChannelWork: start('wsContinueChannelWork', 1, publicWorkspace({ has: true })) });
  const asks = [['ws.flowStart', { roomId: 1, taskId: 10 }], ['ws.flowNote', { roomId: 1, taskId: 10, text: '더' }], ['ws.handoff', { roomId: 1, messageId: 12 }], ['ws.handoffRetry', { roomId: 1, entryId: '3f2a9c1e-0b7d-4f6a-9e21-5c8d7b6a4f30' }], ['ws.reviewDecision', { roomId: 1, messageId: 12 }], ['ws.continueChannelWork', { roomId: 1 }], ['ws.platform', { roomId: 1, platform: 'codex' }], ['solo.manage', { action: 'archive', key: 'claude:a1' }], ['room.ask', { roomId: 1, text: '이어서' }]];
  for (const [op, args] of asks) {
    const first = t.resultOf(await t.ask(op, args));
    assert.deepEqual([first.ok, first.error], [false, { code: 'repeats_left', message: '되풀이 2개가 남아 있어요. 되풀이를 멈춘 뒤 다시 해 주세요.', key: 'session.repeats.left', params: { n: 2 } }], op);
    assert.equal(t.resultOf(await t.ask(op, { ...args, stopRepeats: 'yes' })).ok, false, op);
    assert.equal(t.resultOf(await t.ask(op, { ...args, stopRepeats: true })).ok, true, op);
  }
  assert.deepEqual(stops.map(([, stop]) => stop === true), asks.flatMap(() => [false, false, true]));
  // 지시 번호(askId)와 함께여도 제자리에
  const got = [];
  t.deps.roomAsk = async (...args) => { got.push(args.slice(3)); };
  for (const more of [{}, { askId: 'ask-12345678' }, { stopRepeats: true }, { askId: 'ask-87654321', stopRepeats: true }]) assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 1, text: '이어서', ...more })).ok, true);
  assert.deepEqual(got, [[], [[], 'ask-12345678'], [[], '', true], [[], 'ask-87654321', true]]);
  // 폰이 물은 수를 함께 주면 그 수가 닿아, 그사이 되풀이가 늘었는지 Mac 이 견줌(이상한 수는 수를 모르는 옛 폰처럼)
  got.length = 0;
  for (const repeats of [2, 0, 1.5, '3']) assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 1, text: '이어서', stopRepeats: true, repeats })).ok, true);
  assert.deepEqual(got.map((x) => x[2]), [2, true, true, true]);
  const counts = [];
  t.deps.soloManage = async (...args) => { counts.push(args[3]); return { ok: 1 }; };
  await t.ask('solo.manage', { action: 'archive', key: 'claude:a1', stopRepeats: true, repeats: 4 });
  assert.deepEqual(counts, [4]);
  // 플랫폼 바꾸기: 백그라운드 작업도 말할 줄 아는 폰(stops)만 그 수를 함께 받고 보냄
  const switches = [];
  t.deps.wsSetPlatform = async (...args) => { switches.push(args.slice(2)); return { changed: true }; };
  for (const more of [{}, { stopRepeats: true, repeats: 2 }, { stops: true }, { stops: true, stopRepeats: true, repeats: 0, jobs: 2 }]) await t.ask('ws.platform', { roomId: 1, platform: 'kiro', ...more });
  assert.deepEqual(switches, [[false], [2], [false, 0], [0, 2]]);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const phoneRepeats = new Function('repeatsLeft', `return ${main.match(/const phoneRepeats = (.+);/)[1]}`)((n) => Object.assign(new Error('left'), { n }));
  assert.deepEqual([phoneRepeats(false), phoneRepeats(undefined), await phoneRepeats(true)(9), await phoneRepeats(2)(2), await phoneRepeats(2)(1)], [null, null, true, true, true]);
  await assert.rejects(phoneRepeats(2)(3), { n: 3 });
});

test('폰에 보내는 작업 공간 정보: 없는 값·이상한 값은 걸러요', () => {
  assert.deepEqual(publicWorkspace(null), { has: false, available: false, carry: false });
  const p = publicWorkspace({ has: true, mode: 'weird', folder: '/a/b/', branch: 'x'.repeat(500), hidden: 'AGENTS.md', bytes: 'n' });
  assert.deepEqual([p.mode, p.folderLabel, p.branch.length, p.hidden, p.bytes], ['direct', 'b', 120, [], 0]);
});

test('폰에서 "내 에이전트가 할 일 제안" 바꾸기: ws.flowAuto 는 참·거짓만 받아 Mac 의 같은 스위치로 가고, 바꿀 수 있는 Mac 임을 autoEdit 으로 알려요', async () => {
  assert.ok(REMOTE_OPS.includes('ws.flowAuto'));
  const t = setup();
  t.ws.set(1, { has: true, available: true, mode: 'folder', folder: '/Users/me/shop', flow: { auto: false, autoIdle: true, incoming: [], results: [] } });
  const before = t.resultOf(await t.ask('ws.info', { roomId: 1 })).value.workspace.flow;
  assert.deepEqual([before.auto, before.autoEdit, before.autoIdle], [false, true, true]);
  const after = t.resultOf(await t.ask('ws.flowAuto', { roomId: 1, on: true })).value.workspace;
  assert.equal(after.has, true, '바꾼 뒤의 작업 공간을 돌려줌');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'flowAuto'), [['flowAuto', 1, true]]);
  for (const on of [undefined, 1, 'true', null]) assert.equal(t.resultOf(await t.ask('ws.flowAuto', { roomId: 1, on })).error.code, 'bad_request');
  assert.equal(t.calls.filter((c) => c[0] === 'flowAuto').length, 1);
});

test('흐름 작업 [시작]·[지시 더하기](3a-2): ws.flowStart·ws.flowNote 는 모양만 보고 Mac 의 같은 길로, 시작 줄 재료는 제목·번호만(경로 없음), 확인 카드 답은 세 가지만', async () => {
  assert.ok(REMOTE_OPS.includes('ws.flowStart') && REMOTE_OPS.includes('ws.flowNote'));
  const t = setup({ approvals: [{ id: 9, kind: 'flowForeign', roomId: 1, roomTitle: '로그인', ai: 'kiro', tool: '흐름 작업', detail: '로그인 버그', flow: { title: '로그인 버그', platform: 'kiro' }, expiresAt: Date.now() + 60e3 }] });
  const r1 = t.resultOf(await t.ask('ws.flowStart', { roomId: 1, taskId: 10, carry: null }));
  assert.equal(r1.ok, true);
  assert.equal(r1.value.cancelled, false);
  assert.ok(r1.value.workspace, '바뀐 작업 공간 정보를 함께');
  assert.equal(t.resultOf(await t.ask('ws.flowNote', { roomId: 1, taskId: 10, text: '테스트도 더해 줘', carry: true })).value.how, 'queued');
  assert.deepEqual(t.calls.filter((c) => c[0].startsWith('flow')), [['flowStart', 1, 10, null], ['flowNote', 1, 10, '테스트도 더해 줘', true]]);
  // 모양이 틀린 값은 Mac 의 실행부에 닿지 않음
  for (const args of [{ roomId: 1, taskId: '10' }, { roomId: 1, taskId: -1 }, { roomId: '1', taskId: 10 }, { roomId: 1, taskId: 10, carry: 'yes' }]) {
    assert.equal(t.resultOf(await t.ask('ws.flowStart', args)).ok, false, JSON.stringify(args));
  }
  assert.equal(t.resultOf(await t.ask('ws.flowNote', { roomId: 1, taskId: 10, text: '' })).ok, false);
  assert.equal(t.calls.filter((c) => c[0].startsWith('flow')).length, 2);
  // Mac 이 다시 판단해 거절하면 까닭을 그대로
  const bad = t.resultOf(await t.ask('ws.flowStart', { roomId: 1, taskId: 404 }));
  assert.equal(bad.ok, false);
  // 폰에 보내는 시작 줄 재료: 이름·번호만, 이상한 값은 걸러요
  const w = publicWorkspace({ has: false, available: true, folder: '/Users/me/shop', flow: { incoming: [{ taskId: 10, title: '로그인', why: 'answers', stageId: 's1' }, { taskId: 'x', title: 'y' }], confirming: 10, confirmingTitle: '로그인', running: { kind: 'plan', taskId: 3 }, runningTitle: '', results: [{ id: 'r', taskId: 10, title: '로그인', outcome: 'done', share: 'SECRET' }] } });
  assert.deepEqual(w.flow.incoming, [{ taskId: 10, title: '로그인', why: 'answers', stageId: 's1' }]);
  assert.deepEqual(w.flow.results.map((r) => [r.id, r.taskId, r.stageId]), [['r', 10, undefined]]);
  assert.deepEqual([w.flow.confirming, w.flow.running], [10, null]);
  assert.ok(!JSON.stringify(w).includes('SECRET') && !JSON.stringify(w).includes('/Users/'));
  // 확인 카드: 폰에도 같은 종류로 보이고, 답은 [묻지 않고 실행](once)·[묻고 실행](ask)·[취소](deny)만
  const card = t.resultOf(await t.ask('approval.list', {})).value.items[0];
  assert.deepEqual([card.kind, card.canRespond, card.flow.title], ['flowForeign', true, '로그인 버그']);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 9, answer: 'room' })).ok, false);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 9, answer: 'plan-default' })).ok, false);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 9, answer: 'ask' })).ok, true);
  assert.deepEqual(t.calls.at(-1), ['respond', 9, 'ask']);
});

test('4차: 폰에 보내는 흐름 상태에 단계·결과 번호를 실어 폰의 시작 줄이 Mac 과 같은 단추를 내요(같은 단계의 다른 할 일 결과면 그 결과의 줄, 지난 단계면 [시작])', async () => {
  const { flowStartRow, flowStartButtons } = await import('../core/flowStart.mjs');
  const labels = (flow) => { const row = flowStartRow(flow); return [row.kind, row.resultId ?? null, flowStartButtons(row).map((b) => `${b.label}${b.primary ? '*' : ''}`)]; };
  const incoming = [{ taskId: 10, title: '로그인', why: 'new', stageId: 's2', arrival: 'n1:2' }];
  for (const stageId of ['s2', 's1']) {
    const mac = { auto: true, incoming, results: [{ id: 'r9', taskId: 9, title: '다른 일', outcome: 'ask', stageId, reason: '까닭', share: 'SECRET' }], running: null, confirming: null };
    const phone = publicWorkspace({ has: true, available: true, folder: '/x', flow: mac }).flow;
    assert.deepEqual(labels(phone), labels(mac), `단계 ${stageId}`);
    assert.ok(!JSON.stringify(phone).includes('SECRET'));
  }
  assert.deepEqual(labels({ incoming, results: [{ id: 'r9', taskId: 9, outcome: 'ask', stageId: 's2' }] }), ['check', 'r9', ['확인하기*']]);
  assert.deepEqual(labels({ incoming, results: [{ id: 'r9', taskId: 9, outcome: 'ask', stageId: 's1' }] }), ['incoming', null, ['지시 더하기', '시작*']]);
  // 이상한 값은 걸러요(긴 문자열은 자르고, 문자열·번호가 아닌 것은 싣지 않음)
  const odd = publicWorkspace({ has: true, flow: { incoming: [{ taskId: 1, stageId: { x: 1 } }], results: [{ id: { y: 1 }, taskId: 2, stageId: 'a'.repeat(100) }] } }).flow;
  assert.deepEqual([odd.incoming[0].stageId, odd.results[0].id, odd.results[0].stageId.length], [undefined, undefined, 64]);
});

test('저절로 참여한 작업 흐름의 [그만두기]: 그 줄의 표시를 폰에도 싣고, 폰은 끄기만 할 수 있음(ws.flowLeave)', async () => {
  assert.ok(REMOTE_OPS.includes('ws.flowLeave'));
  assert.equal(slimEntry({ id: 'j', type: 'session', join: true, text: '참여해요' }).join, true);
  for (const e of [{ id: 'j', type: 'session', join: false, text: '빠졌어요' }, { id: 'j', type: 'ai', join: true, text: 'x' }]) assert.equal('join' in slimEntry(e), false);
  const t = setup();
  assert.deepEqual(t.resultOf(await t.ask('ws.flowLeave', { roomId: 1, on: true })).value, { ok: true });
  assert.equal(t.resultOf(await t.ask('ws.flowLeave', { roomId: 'claude:k1' })).ok, false);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'flowLeave'), [['flowLeave', 1]]);
});

test('작업 기억 확인: 폰이 연 때의 지문을 함께 넘기고(옛 폰은 없이), 또 바뀌었는지와 지금 지문을 돌려줘요', async () => {
  const t = setup();
  const r = t.resultOf(await t.ask('ws.memoryOk', { roomId: 1, mark: 'm1' }));
  assert.deepEqual([r.value.workspace.memoryTaint, r.value.workspace.memoryMark, r.value.workspace.memoryAgain], ['members', 'm2', true]);
  await t.ask('ws.memoryOk', { roomId: 1 });
  await t.ask('ws.memoryOk', { roomId: 1, mark: { x: 1 } });
  await t.ask('ws.memoryOk', { roomId: 1, mark: 'm'.repeat(500) });
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsMemoryOk').map((c) => [c[1], c[2]?.slice(0, 15) ?? null, c[2]?.length ?? 0]), [[1, 'm1', 2], [1, null, 0], [1, '[object Object]', 15], [1, 'm'.repeat(15), 80]]);
  const plain = publicWorkspace({ has: true, available: true, folder: '/x', memoryMark: 'm', memoryAgain: true });
  assert.deepEqual([plain.memoryMark, plain.memoryAgain], [undefined, undefined], '표시가 없으면 싣지 않음');
});

test('남의 글이 든 세션 알림(3a-2): 작업 공간 정보에 sharedNotice 를 싣고, 폰의 [닫기]는 Mac 과 같은 길(ws.noticeClose)', async () => {
  assert.ok(REMOTE_OPS.includes('ws.noticeClose'));
  assert.equal(publicWorkspace({ has: true, available: true, folder: '/x', sharedNotice: 'members' }).sharedNotice, 'members');
  assert.equal(publicWorkspace({ has: true, available: true, folder: '/x', sharedNotice: 'external', memoryTaint: 'external' }).memoryTaint, 'external');
  assert.equal(publicWorkspace({ has: true, available: true, folder: '/x' }).sharedNotice, undefined);
  const t = setup();
  const r = t.resultOf(await t.ask('ws.noticeClose', { roomId: 1 }));
  assert.equal(r.ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsNoticeClose'), [['wsNoticeClose', 1]]);
});

test('승인에는 기한이 없어, 오래 지나 폰에서 답해도 그대로 받아 이어 가요', async () => {
  const mod = await import('../electron/remoteAi.mjs');
  assert.equal('APPROVAL_EXPIRED' in mod, false);
  for (const kind of ['flowForeign', 'tool']) {
    // 옛 판이 남긴 모양(지난 expiresAt)이 와도 시간으로 거절하지 않아요
    const t = setup({ approvals: [{ id: 7, kind, roomId: 1, roomTitle: '로그인', ai: 'kiro', tool: 'Bash', detail: 'x', flow: { title: 'x', platform: 'kiro' }, expiresAt: Date.now() - 3 * 24 * 3600e3 }] });
    const r = t.resultOf(await t.ask('approval.respond', { id: 7, answer: 'once' }));
    assert.equal(r.ok, true, kind);
    assert.deepEqual(t.calls.filter((c) => c[0] === 'respond' || c[0] === 'expire'), [['respond', 7, 'once']], `${kind}: 답을 그대로 넘김`);
  }
});

test('옛 폰과 새 Mac(3a-2): 옛 폰은 흐름 요청을 보내지 않고, 작업 공간이 없는 방의 room.ask 는 열지 않고 안내 글로 끝나요(작업 공간 시험)·모르는 요청은 bad_op', async () => {
  const t = setup();
  const OLD = 'old-phone-sid-2';
  // 옛 폰이 아는 요청만: 새 요청을 모르는 옛 Mac 은 bad_op 로 답하고, 새 Mac 은 옛 요청을 그대로 받아요
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 1, text: '이어서 해 줘' }, { from: OLD })).ok, true);
  assert.deepEqual(t.calls.at(-1), ['roomAsk', 1, '이어서 해 줘']);
  const unknown = t.resultOf(await t.ask('flow.start', { roomId: 1, taskId: 10 }, { from: OLD }));
  assert.equal(unknown.ok, false);
  assert.ok(!t.calls.some((c) => c[0] === 'flowStart'), '옛 폰의 요청으로 흐름 작업이 저절로 시작되지 않음');
});

test('넘기기(3b): ws.handoff·ws.handoffPost·ws.handoffRetry 는 모양만 보고 Mac 의 같은 길로(값은 Mac 이 다시 판단), 확인 카드는 넘긴 요청 표시와 함께 폰에', async () => {
  for (const op of ['ws.handoff', 'ws.handoffPost', 'ws.handoffRetry']) assert.ok(REMOTE_OPS.includes(op), op);
  const t = setup({ approvals: [{ id: 5, kind: 'flowForeign', roomId: 1, roomTitle: '로그인', ai: 'kiro', tool: '작업 공간 넘기기', detail: '로그인 버그 고치기', flow: { title: '로그인 버그 고치기', platform: 'kiro', askMode: '', foreign: 'members', handoff: true }, expiresAt: Date.now() + 60e3 }] });
  const r = t.resultOf(await t.ask('ws.handoff', { roomId: 1, messageId: 12, carry: null }));
  assert.deepEqual([r.ok, r.value.started, !!r.value.workspace], [true, true, true]);
  const entry = '3f2a9c1e-0b7d-4f6a-9e21-5c8d7b6a4f30';
  assert.equal(t.resultOf(await t.ask('ws.handoffPost', { roomId: 1, entryId: entry, text: '고쳤어요.' })).value.posted, 77);
  assert.equal(t.resultOf(await t.ask('ws.handoffRetry', { roomId: 1, entryId: entry })).value.started, true);
  for (const [op, args] of [['ws.handoff', { roomId: 1, messageId: '12' }], ['ws.handoff', { roomId: 1, messageId: 0 }], ['ws.handoff', { roomId: 1, messageId: 12, carry: 'yes' }], ['ws.handoffPost', { roomId: 1, entryId: '../x', text: 'a' }], ['ws.handoffPost', { roomId: 1, entryId: entry, text: '' }], ['ws.handoffRetry', { roomId: 1, entryId: 5 }]]) {
    assert.equal(t.resultOf(await t.ask(op, args)).ok, false, `${op} ${JSON.stringify(args)}`);
  }
  assert.deepEqual(t.calls.filter((c) => c[0].startsWith('wsHandoff')).map((c) => c[0]), ['wsHandoff', 'wsHandoffPost', 'wsHandoffRetry'], '모양이 틀린 값은 Mac 의 실행부에 닿지 않음');
  const gone = t.resultOf(await t.ask('ws.handoff', { roomId: 1, messageId: 404 }));
  assert.deepEqual([gone.ok, gone.error.code], [false, 'handoff_gone'], 'Mac 이 다시 판단해 거절하면 까닭 그대로');
  const card = t.resultOf(await t.ask('approval.list', {})).value.items[0];
  assert.deepEqual([card.kind, card.flow.handoff, card.flow.title], ['flowForeign', true, '로그인 버그 고치기']);
  // 기록 줄: 넘겨받은 요청 표시만(넘긴 항목 전체는 Mac 에만)
  const me = slimEntry({ id: 'a', type: 'me', text: '「로그인」 넘겨받은 요청', handoff: { title: '로그인', requester: '박동료', state: 'failed', card: 9 }, handoffEntry: { request: 'SECRET-REQUEST' } });
  assert.deepEqual(me.handoff, { title: '로그인', requester: '박동료', state: 'failed', card: 9 });
  assert.ok(!JSON.stringify(me).includes('SECRET-REQUEST'));
  assert.deepEqual(slimEntry({ id: 'b', type: 'ai', text: '고쳤어요', handoff: { card: 9, title: '로그인', posted: 31 } }).handoff, { title: '로그인', card: 9, posted: 31 });
});

test('폰에서 고른 작업 폴더(3b 검토 F9·G5): 열기·[시작]·[지시 더하기]·[넘기기]에 함께 오면 Mac 의 같은 길에 폴더를 넘겨(연결은 Mac 이 폴더 없음 자리에서만), 꼴이 틀리면 닿지 않아요', async () => {
  const t = setup();
  const pick = (op) => t.calls.filter((c) => c[0] === op).at(-1);
  assert.equal(t.resultOf(await t.ask('ws.open', { roomId: 1, carry: false, folder: '' })).ok, true);
  assert.deepEqual(pick('wsOpen'), ['wsOpen', 1, false, '']);
  assert.equal(t.resultOf(await t.ask('ws.flowStart', { roomId: 1, taskId: 3, carry: null, folder: '/Users/me/shop' })).ok, true);
  assert.deepEqual(pick('flowStart'), ['flowStart', 1, 3, null, '/Users/me/shop']);
  assert.equal(t.resultOf(await t.ask('ws.flowNote', { roomId: 1, taskId: 3, text: '테스트도', carry: null, folder: '/Users/me/shop' })).ok, true);
  assert.deepEqual(pick('flowNote'), ['flowNote', 1, 3, '테스트도', null, '/Users/me/shop']);
  assert.equal(t.resultOf(await t.ask('ws.handoff', { roomId: 1, messageId: 12, carry: null, folder: '/Users/me/shop' })).ok, true);
  assert.deepEqual(pick('wsHandoff'), ['wsHandoff', 1, 12, null, '/Users/me/shop']);
  assert.ok(!t.calls.some((c) => c[0] === 'wsSetFolder'), '폴더를 먼저 따로 연결하지 않음(G5)');
  const before = t.calls.length;
  for (const folder of [5, 'x'.repeat(5000), 'a\nb']) assert.equal(t.resultOf(await t.ask('ws.open', { roomId: 1, folder })).ok, false, JSON.stringify(folder).slice(0, 20));
  assert.equal(t.calls.slice(before).filter((c) => c[0] === 'wsOpen').length, 0, '꼴이 틀린 값은 Mac 에 닿지 않음');
  const refused = t.resultOf(await t.ask('ws.handoff', { roomId: 1, messageId: 13, folder: '/nope' }));
  assert.deepEqual([refused.ok, refused.error.code], [false, 'folder_unconfirmed']);
  // 폰 시트가 폴더의 MCP 서버를 함께 보였으면 그 이름도 받아요(옛 폰은 경로만)
  const seen = { path: '/Users/me/shop', servers: ['repo'] };
  assert.equal(t.resultOf(await t.ask('ws.open', { roomId: 1, folder: { ...seen, more: 1 } })).ok, true);
  assert.deepEqual(pick('wsOpen'), ['wsOpen', 1, false, seen]);
  for (const folder of [{}, { path: 1, servers: [] }, { path: '/a', servers: 'repo' }, { path: '/a', servers: [1] }, { path: '/a', servers: Array(21).fill('x') }, { path: '/a', servers: ['x'.repeat(101)] }]) assert.equal(t.resultOf(await t.ask('ws.open', { roomId: 1, folder })).ok, false, JSON.stringify(folder).slice(0, 40));
  assert.equal(t.resultOf(await t.ask('ws.open', { roomId: 1 })).ok, true, '폴더 없이 보내면 그대로(옛 폰)');
  assert.deepEqual(pick('wsOpen'), ['wsOpen', 1, false]);
  // Mac: 새 홈 대화와 같은 검사(remoteFolder) + ok 수준만(G1) + 이미 폴더가 있는 대화는 폰에서 바꾸지 않음(roomFolderFor, main.mjs remoteRoomFolder 가 씀)
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const fn = main.slice(main.indexOf('function remoteRoomFolder('), main.indexOf('const phonePick = '));
  assert.match(fn, /roomFolderFor\(folder, \{\s*\.\.\.phoneFolders\(asks\), confirmed: /);
  assert.match(main, /const phoneFolders = \(more = \[\]\) => \(\{ recentFolders: \[\.\.\.soloStore\.recentFolders\(\), \.\.\.more\], defaultFolder: defaultWorkFolderNow\(\)/);
  assert.match(fn, /risk: phoneFolderRisk/);
  assert.match(main, /folderLevels: Object\.fromEntries\(/, '폰에 위험 수준을 알림(까닭 글은 싣지 않음)');
  assert.match(main, /roomFolder: true,/);
  assert.match(main, /const phonePick = \(roomId, folder\) => \(folder === undefined \? null : \(\) => remoteRoomFolder\(roomId, folder\)\);/);
  assert.match(main, /folderServers: folderServersFor\(/);
  assert.match(fn, /const has = folderMcpNames\(cwd\);\s*solo\.markServers\(cwd, servers\.filter\(\(n\) => has\.includes\(n\)\)\);/, '연결할 수 있는 폴더로 확인된 뒤, 지금 있는 이름만 적음');
  assert.equal(t.resultOf(await t.ask('ws.open', { roomId: 1, skipFirst: true })).ok, true);
  assert.deepEqual(pick('wsOpen'), ['wsOpen', 1, false, undefined, true]);
  assert.match(main, /wsOpen: async \(roomId, carry, folder, skipFirst\) => \{[^\n]*pickFolder: phonePick\(id, folder\)/);
  for (const dep of ['flowStart', 'flowNote', 'wsHandoff']) assert.match(main, new RegExp(`${dep}: async \\([^)]*folder, stopRepeats\\) => \\{[^\\n]*pickFolder: phonePick\\(id, folder\\)`), dep);
});

test('폰이 고른 작업 공간 폴더(3b 검토 G1): 변조된 폰이 warn 폴더(문서·데스크탑 전체 등)·막는 폴더·목록에 없는 폴더를 보내도 Mac 이 거절하고, ok 폴더만 연결해요', () => {
  const known = { recentFolders: ['/Users/me/shop', '/Users/me/Documents'], defaultFolder: '/Users/me/work', confirmed: () => true, exists: () => true };
  const risk = (f) => (f === '/Users/me/Documents' ? { level: 'warn', reason: '~/Documents 전체예요.' } : f === '/Users/me/work' ? { level: 'ok' } : { level: 'ok' });
  const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code; } };
  assert.deepEqual(roomFolderFor('/Users/me/shop', { ...known, risk }), { cwd: '/Users/me/shop', same: false });
  assert.deepEqual(roomFolderFor('', { ...known, risk }), { cwd: '/Users/me/work', same: false }, '기본 작업 폴더');
  assert.equal(code(() => roomFolderFor('/Users/me/Documents', { ...known, risk })), 'folder_mac_only', 'warn 은 Mac 에서만');
  assert.equal(code(() => roomFolderFor('/Users/me/shop', { ...known, risk: () => ({ level: 'block', reason: '막아요' }) })), 'folder_unconfirmed');
  assert.equal(code(() => roomFolderFor('/Users/me/other', { ...known, risk })), 'folder_unconfirmed', '목록에 없는 폴더');
  assert.equal(code(() => roomFolderFor('/Users/me/shop', { ...known, risk, confirmed: () => false })), 'folder_unconfirmed', 'Mac 에서 확인하지 않은 폴더');
  assert.equal(code(() => roomFolderFor('/Users/me/shop', { ...known, risk, current: { folder: '/Users/me/x', ok: true } })), 'folder_set', '이미 쓸 수 있는 폴더가 있으면 바꾸지 않음');
  assert.deepEqual(roomFolderFor('/Users/me/shop', { ...known, risk, current: { folder: '/Users/me/shop', ok: true } }), { cwd: '/Users/me/shop', same: true });
  assert.deepEqual(roomFolderFor('/Users/me/shop', { ...known, risk, current: { folder: '/gone', ok: false } }), { cwd: '/Users/me/shop', same: false }, '없어진 폴더는 바꿀 수 있음');
  assert.equal(code(() => roomFolderFor('/Users/me/shop', { ...known, risk: () => null })), 'folder_unconfirmed', '판단을 못 하면 닫힌 쪽');
});

test('폴더 위험 수준은 실제 경로로도(3b 검토 H1): 링크 → ~/Documents 는 폰에서 folder_mac_only·Mac 확인 글에 까닭, 링크 → 막는 폴더는 막힘, 링크가 아닌 폴더는 그대로, 없는 폴더는 닫힌 쪽', async () => {
  const { mkdtempSync, mkdirSync, symlinkSync, realpathSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { folderRisk, folderRiskReal } = await import('../electron/ipcGuard.mjs');
  const { folderConfirmText } = await import('../electron/dialogText.mjs');
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-home-')));
  try {
    mkdirSync(join(home, 'Documents'));
    mkdirSync(join(home, '.ssh'));
    mkdirSync(join(home, 'shop'));
    symlinkSync(join(home, 'Documents'), join(home, 'work'));
    symlinkSync(join(home, '.ssh'), join(home, 'keys'));
    const work = join(home, 'work');
    assert.equal(folderRisk(work, home).level, 'ok', '적힌 경로만 보면 ok 였음(재현)');
    assert.equal(folderRiskReal(work, home).level, 'warn', '실제 경로로 보면 ~/Documents 전체');
    assert.equal(folderRiskReal(join(home, 'keys'), home).level, 'block', '링크 → 막는 폴더는 막힘');
    assert.equal(folderRiskReal(join(home, 'shop'), home).level, 'ok', '링크가 아닌 보통 폴더는 그대로');
    assert.equal(folderRiskReal(join(home, 'Documents'), home).level, 'warn');
    assert.equal(folderRiskReal(join(home, 'nope'), home).level, 'block', '실제 경로를 못 구하면 닫힌 쪽');
    const known = { recentFolders: [work, join(home, 'keys'), join(home, 'shop')], confirmed: () => true, exists: existsSync, risk: (f) => folderRiskReal(f, home), current: {} };
    const code = (f) => { try { roomFolderFor(f, known); return 'ok'; } catch (e) { return e.code; } };
    assert.deepEqual([code(work), code(join(home, 'keys')), code(join(home, 'shop'))], ['folder_mac_only', 'folder_unconfirmed', 'ok'], '폰에서 링크로 붙이지 못함');
    assert.match(folderConfirmText(work, folderRiskReal(work, home)).message, /~\/Documents 전체예요/, 'Mac 확인 창에 경고 까닭');
    // main.mjs 의 채팅방 폴더 연결·판정과 홈 대화가 모두 같은 함수
    const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
    for (const re of [/const phoneFolderRisk = \(f\) => \{ const r = folderRiskReal\(f\);/, /const risk = folderRiskReal\(folder\); \/\/ 실제 경로로도/, /const risk = extraFolderRisk\(f, /, /const pickRisk = folderRiskReal\(picked\);/, /const risk = folderRiskReal\(c\.cwd\);/]) assert.match(main, re);
    assert.match(readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8'), /const risk = folderRiskReal\(cwd, this\.home\);/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('추가 폴더(3b 검토 J1): 이미 연결해 둔 폴더가 지금 없어도 다른 폴더 더하기·빼기는 되고, 새로 더하는 없는 폴더·링크 → warn/block 은 지금처럼 걸리며, 다시 생긴 폴더는 실행 쪽이 읽기 전에 실제 경로로 다시 봐요', async () => {
  const { mkdtempSync, mkdirSync, symlinkSync, realpathSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { extraFolderRisk } = await import('../electron/ipcGuard.mjs');
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-home-')));
  try {
    for (const d of ['Documents', '.ssh', 'shop', 'docs']) mkdirSync(join(home, d));
    symlinkSync(join(home, 'Documents'), join(home, 'work'));
    symlinkSync(join(home, '.ssh'), join(home, 'keys'));
    const gone = join(home, 'external-disk');
    const had = [gone, join(home, 'shop')];
    const lv = (f) => extraFolderRisk(f, { had, exists: existsSync, home }).level;
    assert.equal(lv(gone), 'ok', '이미 연결해 둔 폴더가 지금 없으면 적힌 경로만(저장 전체를 막지 않음)');
    assert.equal(lv(join(home, 'docs')), 'ok', '그 상태에서 다른 폴더 더하기');
    assert.equal(lv(join(home, 'new-missing')), 'block', '새로 더하는 없는 폴더는 막힘');
    assert.equal(lv(join(home, 'work')), 'warn', '링크 → ~/Documents');
    assert.equal(lv(join(home, 'keys')), 'block', '링크 → 막는 폴더');
    // main.mjs 가 이 함수를 쓰고, 어느 폴더 때문인지 알림에 적어요
    const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /const risk = extraFolderRisk\(f, \{ had, exists: \(p\) => existsQuietly\(p, existsSync\) \}\);\n\s*if \(risk\.level === 'block'\) throw localError\(`\$\{f\.replace\(app\.getPath\('home'\), '~'\)\}: \$\{risk\.reason\}`\);/);
    // 실행 쪽: 다시 생긴 폴더가 막는 곳을 가리키는 링크면 읽지 않아요(orchestrator.extraFolders)
    const { Orchestrator } = await import('./support/flowHarness.mjs').then(() => import('../electron/orchestrator.mjs')); // 시험 실행용 electron 대역을 먼저 둠
    const o = Object.create(Orchestrator.prototype);
    const ok = join(home, 'docs');
    const sys = join(home, 'sys');
    symlinkSync('/usr/bin', sys);
    o.store = { room: () => ({ folder: join(home, 'shop'), extraFolders: [ok, sys, gone] }) };
    assert.deepEqual(o.extraFolders(1), [ok], '시스템 폴더를 가리키는 링크·없는 폴더는 열지 않음');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('홈 대화 폴더 확인(3b 검토 J2): 막는 폴더(없어진 폴더 포함)는 묻지 않고 까닭과 함께 거절하고 확인 표시를 남기지 않아요. 보통 폴더는 그대로 묻지 않고 표시', async () => {
  const { mkdtempSync, mkdirSync, symlinkSync, realpathSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { SoloRunner } = await import('./support/flowHarness.mjs').then(() => import('../electron/soloRunner.mjs'));
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-home-')));
  try {
    mkdirSync(join(home, '.ssh'));
    mkdirSync(join(home, 'shop'));
    symlinkSync(join(home, '.ssh'), join(home, 'keys'));
    const marked = [];
    const asked = [];
    const store = { markFolderOk: (f) => marked.push(f), folderOk: () => false, isFolderOk: () => false };
    const r = new SoloRunner({ aiOk: {}, emit: () => {} }, { store, home, confirm: async (q) => { asked.push(q); return { ok: true }; } });
    r.folderConfirmed = () => false;
    for (const [f, why] of [[join(home, 'keys'), /로그인 정보·키·앱 설정이 들어 있는 폴더/], [join(home, 'gone'), /폴더를 찾을 수 없어요\(옮겼거나 삭제됐어요\)/]]) {
      for (const resume of [false, true]) await assert.rejects(r.confirmFolder(f, { resume }), (e) => e.code === 'folder_blocked' && why.test(e.message), `${f} ${resume}`);
    }
    assert.deepEqual([marked, asked], [[], []], '막는 폴더는 묻지도 표시하지도 않음');
    await r.confirmFolder(join(home, 'shop'));
    assert.deepEqual([marked, asked.length], [[join(home, 'shop')], 0], '보통 폴더는 묻지 않고 표시');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('내 봇 시트(폰): room.botOptions 는 모델·추론 강도 글자만 받아 Mac 의 봇 칸으로, 읽기만이면 options 없이', async () => {
  assert.ok(REMOTE_OPS.includes('room.botOptions'));
  const t = setup();
  const read = t.resultOf(await t.ask('room.botOptions', { roomId: 4, ai: 'claude' }));
  assert.deepEqual([read.ok, read.value], [true, { model: 'claude-opus', effort: 'high' }], '돌려주는 칸은 모델·추론 강도뿐');
  const saved = t.resultOf(await t.ask('room.botOptions', { roomId: 4, ai: 'codex', options: { model: 'gpt-5', effort: 'low' } }));
  assert.deepEqual([saved.ok, saved.value], [true, { model: 'gpt-5', effort: 'low' }]);
  for (const args of [{ roomId: 4, ai: 'llm' }, { roomId: 4, ai: 'claude', options: { permission: 'bypassPermissions' } }, { roomId: 4, ai: 'claude', options: { model: 7 } },
    { roomId: 4, ai: 'claude', options: ['x'] }, { roomId: 4, ai: 'claude', options: 'x' }, { roomId: '4', ai: 'claude' }, { roomId: 4, ai: 'claude', options: { model: 'x'.repeat(161) } }]) {
    assert.equal(t.resultOf(await t.ask('room.botOptions', args)).ok, false, JSON.stringify(args));
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'roomBotOptions'), [['roomBotOptions', 4, 'claude', null], ['roomBotOptions', 4, 'codex', { model: 'gpt-5', effort: 'low' }]], '승인 방식 같은 다른 칸·틀린 모양은 Mac 실행부에 닿지 않음');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = main.split('roomBotOptions: async')[1].split('\n    },\n')[0];
  assert.match(body, /aiOptionScope\(ai, \{ roomId: roomNo\(roomId\), use: 'bot' \}/, 'Mac 내 봇 창과 같은 봇 칸(botOptions)');
  assert.match(body, /\['model', 'effort'\]\.filter/, '폰이 보낸 모델·추론 강도만 고쳐요');
  assert.match(body, /roomOptionsPatch\(store\.room\(scope\.roomId\), ai, own, 'bot'\)/);
});

test('고친 파일의 자리: 전체 경로는 보내지 않고 작업 폴더 안 경로만(여러 폴더면 몇째인지), 폴더 밖이면 이름만', async () => {
  const t = setup();
  t.deps.workDirs = () => ['/w/app', '/w/lib'];
  const diff = (id, file, path) => ({ id, kind: 'diff', file, path, added: 1, removed: 0, status: 'done', diff: '+line' }); // 작은 diff 본문은 바로 실려요(경로는 아님)
  const parts = [diff('a', 'index.js', '/w/app/web/index.js'), diff('b', 'index.js', '/w/app/admin/index.js'), diff('c', 'x.js', '/w/lib/x.js'), diff('d', 'hosts', '/etc/hosts'), diff('e', 'rel.js', 'sub/rel.js'), diff('f', 'up.js', '../up.js')];
  t.deps.soloHistory = async () => ({ entries: [{ id: 'e1', type: 'ai', text: '답', parts, changed: [diff('scan:1', 'made.txt', '/w/app/out/made.txt')] }] });
  const [e] = t.resultOf(await t.ask('solo.history', { key: 'solo:claude:abc' })).value.entries;
  assert.deepEqual(e.parts.map((p) => [p.file, p.path, p.root]), [['index.js', 'web/index.js', undefined], ['index.js', 'admin/index.js', undefined], ['x.js', 'x.js', 1], ['hosts', undefined, undefined], ['rel.js', 'sub/rel.js', undefined], ['up.js', undefined, undefined]]);
  assert.deepEqual([e.changedNames, e.changedAt], [['index.js', 'index.js', 'x.js', 'hosts', 'rel.js', 'up.js', 'made.txt'], [{ path: 'web/index.js' }, { path: 'admin/index.js' }, { path: 'x.js', root: 1 }, null, { path: 'sub/rel.js' }, null, { path: 'out/made.txt' }]]);
  assert.doesNotMatch(JSON.stringify(e), /\/w\/|\/etc|SECRET/);
  delete t.deps.workDirs;
  assert.equal(t.resultOf(await t.ask('solo.history', { key: 'solo:claude:abc' })).value.entries[0].changedAt, undefined, '폴더를 모르면 이름만');
});

test('폰 작업 정보(solo.options 의 새 칸): 되풀이는 보일 칸만, 기록 길이는 창 크기를 알 때만. 없으면 칸도 없음(옛 폰·옛 Mac 그대로)', () => {
  const routine = { repeat: 'days', days: [1, 9, 'x', 5], time: '09:00', text: 'x'.repeat(400), on: true, next: 5, since: 1, last: { at: 3, slot: 3, result: 'failed', why: '폴더가 없어요.', over: undefined } };
  const f = slimFacts({ routine, usage: { used: 10, window: 100, input: 3, cost: 1 } });
  assert.deepEqual(f, { routine: { repeat: 'days', days: [1, 5], time: '09:00', text: 'x'.repeat(300), on: true, next: 5, last: { at: 3, result: 'failed', why: '폴더가 없어요.' } }, usage: { used: 10, window: 100 } });
  for (const none of [null, {}, { routine: null, usage: { used: 5 } }]) assert.deepEqual(slimFacts(none), {});
});

test('MA5b-23 폰 승인 방식 칩의 에이전트 모드: 이름과 묻지 않게 하는 값인지만, 없으면 칸도 없음', () => {
  assert.deepEqual(slimAgentModes([{ name: 'Autopilot', risky: true, value: '/secret' }, { name: 'x'.repeat(100), risky: false }, null, { name: '' }]), { agentModes: [{ name: 'Autopilot', risky: true }, { name: 'x'.repeat(60) }] });
  for (const none of [undefined, null, [], 'x', [{}]]) assert.deepEqual(slimAgentModes(none), {});
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /return \{ model: now\.model \|\| '', effort: now\.effort \|\| '',[^\n]* mode, \.\.\.agentModesFor\(ai, scope, now\) \};/, 'Mac 칩과 같은 판정(acpAgentModes)');
});

test('작업 화면 모델 칩(폰): solo.options 는 모델·추론 강도·승인 방식(mode) 글자만 받아 그 작업의 칸으로', async () => {
  assert.ok(REMOTE_OPS.includes('solo.options'));
  const t = setup();
  const key = 'solo:claude:abc';
  const read = t.resultOf(await t.ask('solo.options', { key }));
  assert.deepEqual([read.ok, read.value], [true, { model: 'claude-opus', effort: 'high', mode: 'default', setMode: true }], '돌려주는 칸은 모델·추론 강도·지금 승인 방식과 폰에서 바꿀 수 있는지뿐');
  const saved = t.resultOf(await t.ask('solo.options', { key, options: { model: 'claude-sonnet', effort: 'low' } }));
  assert.deepEqual([saved.ok, saved.value], [true, { model: 'claude-sonnet', effort: 'low', mode: 'default', setMode: true }]);
  for (const args of [{ key: 'nope' }, { key, options: { permission: 'bypassPermissions' } }, { key, options: { approval: 'full-access' } }, { key, options: { model: 7 } }, { key, options: { mode: 7 } }, { key, options: { mode: 'a b' } }, { key, options: { mode: 'x'.repeat(33) } },
    { key, options: ['x'] }, { key, options: 'x' }, { key: 7 }, { key, options: { effort: 'x'.repeat(161) } }]) {
    assert.equal(t.resultOf(await t.ask('solo.options', args)).ok, false, JSON.stringify(args));
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'soloOptions'), [['soloOptions', key, null, false], ['soloOptions', key, { model: 'claude-sonnet', effort: 'low' }, false]], 'permission 같은 다른 칸·틀린 모양은 Mac 실행부에 닿지 않음');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /soloOptions: remoteTaskOptions,/);
  assert.match(main.split('async function remoteTaskOptions(')[1].split('\n}\n')[0], /remoteScopeOptions\(optionAi\(parseSolo\(key\)\.ai\), \{ key \}, patch, undefined, confirmed\)/, 'Mac 작업 화면 모델 메뉴와 같은 작업 칸');
  const body = main.split('async function remoteScopeOptions(')[1].split('\n}\n')[0];
  assert.match(body, /const scope = aiOptionScope\(ai, where,[^\n]*\n\s*acpScopeOk\(ai, scope\);/, 'Mac 화면의 읽기·저장처럼 그 방의 작업 공간 플랫폼이 아니면 열린 세션에 닿기 전에 거절');
  assert.match(main, /async function remoteScopeOptions\(ai, where, patch, fields = \['model', 'effort'\], confirmed = false\)/, '폰이 보낸 모델·추론 강도만 고쳐요(승인 방식 칸은 Mac 이 확인한 것만)');
  assert.match(body, /fields\.filter\(\(k\) => Object\.hasOwn\(patch, k\)/);
  assert.match(body, /ownAfterPick\(scopeOwn\(scope, ai\), pick, merged,/, '그 작업에 따로 둔 승인 방식은 그대로(test/noDefaultChoice.test.mjs)');
  assert.match(body, /usualModels\(ai, models, scopeFolder\(scope\)\)/, '고르지 않은 강도는 그 작업의 폴더로 풀어요');
  for (const [op, where, name] of [['solo.options', { key }, 'soloOptions'], ['ws.options', { roomId: 3, ai: 'claude' }, 'wsOptions']]) {
    t.deps[name] = async () => ({ model: 'claude-opus', effort: '', usualEffort: 'low', mode: 'default' });
    assert.equal(t.resultOf(await t.ask(op, where)).value.usualEffort, 'low', op);
  }
});

test('시작한 작업의 승인 방식(D-34): solo.options·ws.options 의 mode 와 확인 답을 그대로 넘기고, "폰에서도 승인 받기"를 끈 Mac 은 받지 않음', async () => {
  for (const [op, where, name] of [['solo.options', { key: 'solo:claude:abc' }, 'soloOptions'], ['ws.options', { roomId: 3, ai: 'claude' }, 'wsOptions']]) {
    const t = setup();
    const args = Object.values(where);
    const saved = t.resultOf(await t.ask(op, { ...where, options: { mode: 'acceptEdits' } }));
    assert.deepEqual([saved.value.mode, saved.value.setMode], ['acceptEdits', true]);
    await t.ask(op, { ...where, options: { mode: 'bypassPermissions' }, confirm: true });
    await t.ask(op, { ...where, options: { mode: 'bypassPermissions' }, confirm: 'yes' });
    assert.deepEqual(t.calls.filter((c) => c[0] === name).map((c) => c.slice(1)), [[...args, { mode: 'acceptEdits' }, false], [...args, { mode: 'bypassPermissions' }, true], [...args, { mode: 'bypassPermissions' }, false]], '확인은 true 일 때만');
    // 꺼 둔 Mac: 보기만. 모델은 그대로 바꿀 수 있어요
    t.prefs.remoteApprovals = false; t.calls.length = 0;
    const no = t.resultOf(await t.ask(op, { ...where, options: { mode: 'acceptEdits' }, confirm: true }));
    assert.deepEqual([no.ok, no.error.code], [false, 'approvals_off']);
    assert.deepEqual(t.calls.filter((c) => c[0] === name), [], '실행부에 닿지 않음');
    const read = t.resultOf(await t.ask(op, where)).value;
    assert.deepEqual([read.mode, 'setMode' in read], ['default', false], '지금 값은 보임');
    assert.equal(t.resultOf(await t.ask(op, { ...where, options: { model: 'm' } })).value.model, 'm');
  }
});

test('시작한 작업의 승인 방식(D-34): Mac 이 다시 확인(모든 플랫폼): 목록에 있는 값만, 위험한 방식은 확인을 받은 것만', async () => {
  const { phoneTaskMode, CLAUDE_MODES, CODEX_MODES, ACP_MODES, WIDE_MODE } = await import('../electron/aiOptions.mjs');
  const { ACP_PLATFORM_IDS } = await import('../electron/agentPlatforms.mjs');
  for (const ai of ['claude', 'codex', ...ACP_PLATFORM_IDS]) {
    const slot = ai === 'claude' ? 'permission' : 'approval';
    for (const m of ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : ACP_MODES) {
      if (m.collab) { assert.throws(() => phoneTaskMode(ai, m.value, { confirmed: true }), { code: 'bad_request' }, `${ai} 계획 모드는 이 목록에 없음`); continue; }
      if (WIDE_MODE[ai][1] === m.value) {
        assert.throws(() => phoneTaskMode(ai, m.value), { code: 'mode_confirm' }, `${ai} ${m.value}: 확인 없이는 안 됨`);
        assert.equal(phoneTaskMode(ai, m.value, { own: { [slot]: m.value } })[slot], m.value, '이미 그 방식이면 다시 묻지 않음(Mac 과 같음)');
      } else assert.equal(!!m.danger, false, `${ai} ${m.value}: 위험 표시는 WIDE_MODE 와 같음`);
      assert.equal(phoneTaskMode(ai, m.value, { confirmed: true })[slot], m.value);
    }
    for (const bad of ['nope', 'full access', undefined, null, 7, ai === 'codex' ? 'bypassPermissions' : 'full-access']) assert.throws(() => phoneTaskMode(ai, bad, { confirmed: true }), { code: 'bad_request' }, `${ai} ${bad}`);
  }
  // 저장: 계정이 그대로인지 저장 앞뒤로 다시 보고, 도는 세션에는 Mac 에서 고른 것과 같은 길로
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = main.split('async function remoteScopeOptions(')[1].split('\n}\n')[0];
  const at = (s, from = 0) => { const i = body.indexOf(s, from); assert.ok(i >= 0, s); return i; };
  const order = [at('const still = holdSession();'), at('await modelCatalog.models(ai)'), at('still();'), at('phoneTaskMode(ai, patch.mode, { own: scopeOwn(scope, ai), confirmed })'), at('await saveScopeOptions('), at('still();', at('await saveScopeOptions(')), at("send('ai:options', { ai, ...where })"), at('applyPicked(ai, scope)'), at('acpPool.apply(acpScopeKey(scope)')];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // Mac 화면의 칩: 같은 작업·같은 방일 때만 다시 읽음
  assert.match(readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8'), /onAiOptions: [^\n]*'ai:options'/);
  assert.match(readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8'), /window\.room\.onAiOptions\?\.\(\(m\) => \{ if \(m\?\.ai === ai && scope\?\.use !== 'bot' && /);
});

test('작업 공간 플랫폼(4단계): ws.platform 은 대화용 플랫폼 id 모양만 보고 Mac 의 같은 길로, 공개 정보에 고르기 목록·까닭, 옛 Mac 이면 칸 없음', async () => {
  assert.ok(REMOTE_OPS.includes('ws.platform'));
  const t = setup();
  const ok = t.resultOf(await t.ask('ws.platform', { roomId: 1, platform: 'kiro' }));
  assert.deepEqual([ok.ok, ok.value.changed, ok.value.count, !!ok.value.workspace], [true, true, 2, true]);
  const busy = t.resultOf(await t.ask('ws.platform', { roomId: 1, platform: 'codex' }));
  assert.deepEqual([busy.ok, busy.error.code], [false, 'ws_busy'], 'Mac 이 다시 판단해 거절하면 까닭 그대로');
  for (const args of [{ roomId: 1, platform: 'llm' }, { roomId: 1, platform: '' }, { roomId: 1, platform: '../x' }, { roomId: 1, platform: 'constructor' }, { roomId: 1, platform: 7 }, { roomId: 1 }, { roomId: '1', platform: 'kiro' }]) {
    assert.equal(t.resultOf(await t.ask('ws.platform', args)).ok, false, JSON.stringify(args));
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsSetPlatform'), [['wsSetPlatform', 1, 'kiro'], ['wsSetPlatform', 1, 'codex']], '모양이 틀린 값은 Mac 의 실행부에 닿지 않음');
  const w = publicWorkspace({ has: true, mode: 'worktree', platform: 'claude', switchBusy: '작업이 끝난 뒤에 바꿀 수 있어요.', platforms: [
    { id: 'claude', name: 'Claude Code', ok: true, connected: true, available: true, login: 'local' },
    { id: 'codex', name: 'Codex', ok: false, connected: true, available: true, login: 'needed', why: '이 Mac에서 Codex를 실행할 수 없어서' },
    { id: 'evil', name: 'x', ok: true },
  ] });
  assert.deepEqual(w.platforms.map((p) => [p.id, p.ok, p.login, p.why || '']), [['claude', true, '', ''], ['codex', false, 'needed', '이 Mac에서 Codex를 실행할 수 없어서']], '모르는 id 는 빼고 로그인 값은 화면에 쓰는 것만');
  assert.equal(w.switchBusy, '작업이 끝난 뒤에 바꿀 수 있어요.');
  const old = publicWorkspace({ has: true, mode: 'direct', platform: 'claude' });
  assert.equal('platforms' in old, false, '옛 Mac: 고르기 칸 없음(폰은 칩만 보임)');
  assert.equal('switchBusy' in old, false);
  assert.equal('platforms' in publicWorkspace({ has: false, platforms: [] }), false, '작업 공간이 없으면 고르기 없음');
});

test('승인: 방 종류(dm)는 boolean 일 때만 폰에 실어요(폰의 방 목록에 없는 방도 채널로 잘못 부르지 않게)', () => {
  const t = setup({ approvals: [] });
  const dmCard = { ...BASH, id: 31, roomId: 5, dm: true };
  t.r.approval(dmCard, true);
  t.r.approval({ ...BASH, id: 32, roomId: 6, dm: false }, true);
  t.r.approval({ ...BASH, id: 33, roomId: 7, dm: null }, true);
  const [a, b, c] = t.events('approval').slice(-3).map((e) => e.approval);
  assert.equal(a.dm, true);
  assert.equal(b.dm, false);
  assert.ok(!('dm' in c), '모르면 싣지 않음');
});

test('승인: 서비스 봇 실행의 확인은 어느 봇·실행인지(svcBot)와 PC 작업 확인 표지(pcWork)를 실어 폰 "내 확인 필요"가 그려요(설계안 7.8)', async () => {
  const svc = { ...BASH, id: 20, roomId: 50, roomTitle: '배포 준비', kind: 'svcRun', tool: '서비스 봇 PC 작업', detail: '할 일\n\n**봇이 지금까지 쓴 답**', svcBot: { botId: 3, botName: 'CI 지킴이', runId: 9, askId: 1 } };
  const t = setup({ approvals: [svc, { ...svc, id: 21, kind: undefined, tool: 'Bash' }, { ...svc, id: 22, kind: 'svcGitConfig' }] });
  const [pc, cmd, git] = t.resultOf(await t.ask('approval.list', {})).value.items;
  assert.equal(pc.kind, 'tool', '폰이 아는 도구 승인 모양(once·deny)');
  assert.deepEqual(pc.svcBot, { botId: 3, botName: 'CI 지킴이', runId: 9, pcWork: true });
  assert.deepEqual(cmd.svcBot, { botId: 3, botName: 'CI 지킴이', runId: 9 }, '그 실행의 도구 승인에는 pcWork 가 없음');
  assert.deepEqual([git.kind, git.svcBot], ['tool', { botId: 3, botName: 'CI 지킴이', runId: 9, gitConfig: true }], '모르는 종류 대신 폰이 아는 모양');
  assert.equal(pc.expiresAt, undefined, '기한 없음');
});

test('승인: 봇의 승인 방식을 넓히는 확인과 봇 설정 확인은 Mac 에서만 답해요(허용하면 이 Mac 이 기억하는 설정). git 설정 확인은 폰에서도', async () => {
  const at = (id, kind, waitId) => ({ ...BASH, id, roomId: 50, kind, tool: '승인 방식 확인', detail: '', reason: '‘묻지 않기’로 넓어졌어요.', svcBot: { botId: 3, botName: 'CI 지킴이', runId: 9, askId: 1, waitId } });
  const t = setup({ approvals: [at(30, 'svcPermission', 'permission'), at(31, 'svcSettings', 'permission'), at(32, 'svcGitConfig', 'permission:gitConfig')] });
  const [wide, set, git] = t.resultOf(await t.ask('approval.list', {})).value.items;
  assert.deepEqual([wide.kind, wide.canRespond, wide.macOnly, wide.svcBot], ['tool', false, 'settings', { botId: 3, botName: 'CI 지킴이', runId: 9, permission: true }]);
  assert.deepEqual([set.canRespond, set.macOnly, git.canRespond], [false, 'settings', true]);
  for (const id of [30, 31]) for (const answer of ['once', 'deny']) {
    for (const more of [{}, { shows: 'parts' }]) assert.equal(t.resultOf(await t.ask('approval.respond', { id, answer, ...more })).error.code, 'mac_only', `${id} ${answer}`); // 옛 폰·새 폰 모두
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'respond'), []);
});

test('작업 목록이 바뀌면(새 답변·읽음) 폰들에 solo 를 알려 다시 받게 함: 1초 안의 여러 번은 한 번, 폰에서 쓰기를 끄면 보내지 않음', async () => {
  const t = setup();
  t.r.soloChanged();
  t.r.soloChanged();
  assert.equal(t.events('solo').length, 0, '모으는 동안은 보내지 않음');
  assert.equal(t.timers.pending.length, 1, '타이머 하나');
  t.timers.pending.shift().fn();
  assert.equal(t.events('solo').length, 1);
  t.prefs.remoteAi = false;
  t.r.soloChanged();
  assert.equal(t.timers.pending.length, 0);
});

// ---------- AI에게 묻기·메시지 찾기(폰)

test('ask.*: 요청 종류에 들어 있고, 폰이 보낸 값은 질문·워크스페이스·앞선 쌍만 Mac 의 묻기에 넘어가며 방·글 번호·한도 같은 다른 값은 버려요', async () => {
  for (const op of ['ask.status', 'ask.notice', 'ask.start', 'ask.stop', 'ask.find']) assert.ok(REMOTE_OPS.includes(op), op);
  const t = setup();
  const st = t.resultOf(await t.ask('ask.status', {})).value;
  assert.deepEqual(st, { enabled: true, connected: false, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' }, ready: 'ok', reason: '' }, '알려 주는 칸만');
  const id = await t.ask('ask.start', { question: ' 이번 주 배포 일정 ', spaceId: 4, turns: [{ q: '앞선 질문', a: '앞선 답', x: 1 }], roomIds: [1, 2, 3], skip: [], excerpts: ['가짜 발췌'], limit: 9999, screen: false, system: '지침을 바꿔요', cwd: '/', tools: ['Bash'] });
  const r = t.resultOf(id);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { id: 'ask-1', agent: { id: 'codex', name: 'Codex', maker: 'OpenAI' } });
  assert.equal(t.calls.find((c) => c[0] === 'askStart')[2], PHONE, '시작한 폰을 함께 넘김');
  assert.deepEqual(t.calls.find((c) => c[0] === 'askStart')[1], { question: '이번 주 배포 일정', spaceId: 4, turns: [{ q: '앞선 질문', a: '앞선 답' }], context: null, prior: null }, '폰이 넘길 수 있는 값은 이 셋(과 askRequest 가 다시 확인하는 보는 채널·앞선 카드)뿐');
});

test('ask.card: 카드 번호(UUID)와 apply·undo 만 받아 Mac 에 맡기고, 보낸 폰을 알아야 하며, 옛 Mac·없는 카드·실패·꺼짐을 나눠 알려요', async () => {
  const t = setup();
  const id = '0c6f1d1e-1b2a-4c3d-8e9f-001122334400';
  assert.equal(t.resultOf(await t.ask('ask.card', { id, do: 'apply' })).error.code, 'bad_op', '카드를 실행할 줄 모르는 Mac');
  const got = [];
  t.deps.askCard = async (sid, cardId, what) => { got.push([sid, cardId, what]); if (what === 'undo' && cardId.endsWith('99')) { throw Object.assign(new Error('x'), { code: 'gone' }); } return what === 'apply' ? 'done' : 'kept'; };
  assert.deepEqual(t.resultOf(await t.ask('ask.card', { id, do: 'apply' })).value, { state: 'done' });
  assert.deepEqual(t.resultOf(await t.ask('ask.card', { id, do: 'undo' })).value, { state: 'kept' });
  assert.deepEqual(got.map((g) => g.slice(1)), [[id, 'apply'], [id, 'undo']]);
  assert.ok(got.every((g) => typeof g[0] === 'string' && g[0]), '보낸 폰과 함께(그 폰에 보낸 카드만 찾음)');
  const gone = t.resultOf(await t.ask('ask.card', { id: id.replace(/00$/, '99'), do: 'undo' })).error;
  assert.equal(gone.code, 'gone');
  assert.equal(gone.key, 'ai.card.changed', '폰이 자기 언어로');
  for (const bad of [{ id, do: 'delete' }, { id: 'nope', do: 'apply' }, { id: 3, do: 'apply' }, { do: 'apply' }, { id, args: { on: true } }]) assert.equal(t.resultOf(await t.ask('ask.card', bad)).error.code, 'bad_request');
  assert.equal(got.length, 3, '틀린 요청은 Mac 에 맡기지 않음');
  assert.equal(t.resultOf(await t.ask('ask.card', { id, do: 'apply' }, { from: null })).error.code, 'bad_request', '보낸 폰을 모르면 받지 않음');
  t.deps.askCard = async () => { throw new Error('저장하지 못했어요'); };
  assert.deepEqual([t.resultOf(await t.ask('ask.card', { id, do: 'apply' })).error.code, t.resultOf(await t.ask('ask.card', { id, do: 'apply' })).error.message], ['failed', '저장하지 못했어요']);
  t.deps.askCard = async () => 'weird';
  assert.deepEqual(t.resultOf(await t.ask('ask.card', { id, do: 'apply' })).value, { state: 'done' }, '모르는 상태는 done 으로만');
  t.prefs.remoteAi = false;
  assert.equal(t.resultOf(await t.ask('ask.card', { id, do: 'apply' })).error.code, 'remote_off');
  assert.equal(remoteAiScope('ask.card', { id, do: 'apply' }), null, 'AI 로 보내지 않아 동의 범위가 없어요');
});

test('main.mjs: 폰 카드·이어 묻기는 그 폰에 보낸 기록(remoteAskCards)만 쓰고, 화면의 카드와 같은 applyCard·undoCard 와 prefs:set 길로 실행해요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /import \{ applyCard, askNoticeKey, undoCard \} from '\.\.\/core\/appActions\.mjs';/);
  assert.match(main, /import \{ createRemoteAskCards, mayRunRemote \} from '\.\/remoteAskCards\.mjs';/);
  assert.match(main, /const emit = \(payload\) => \{ if \(payload\?\.state === 'answer'\) remoteCards\.keep\(sid, payload\.cards, payload\.id, payload\.known\); send\(payload\); \};/);
  assert.match(main, /const req = \{ \.\.\.asked, prior: remoteCards\.prior\(sid, ref\) \};/, '폰이 보낸 참조로 그 폰의 기록에서만 다시 만듦');
  assert.match(main, /askStart: \(req, emit, sid, ref\) => remoteAsk\.start\(req, emit, sid, ref\)/);
  assert.match(main, /const kept = remoteCards\.get\(sid, id\);\n\s*if \(!kept \|\| !mayRunRemote\(kept\.card\) \|\|/, '다른 폰의 카드·누를 수 없는 카드는 찾지 못함');
  assert.match(main, /kept\.applying \?\?= applyCard\(kept\.card, cardPrefs\)/, '적용은 한 번만');
  assert.match(main, /const res = await undoCard\(kept\.card, kept\.record, cardPrefs\);\n\s*remoteCards\.drop\(sid, id\);/, '되돌리면 끝');
  assert.match(main, /const CARD_PREF_KEYS = \['notifications', 'dnd', 'notifyKeywords'\];/);
  assert.match(main, /if \(Object\.keys\(patch\)\.some\(\(k\) => !CARD_PREF_KEYS\.includes\(k\)\)\) throw/, '알림 키 밖(보안 설정 등)은 저장하지 않음');
  assert.match(main, /async function setPrefsNow\(patch\) \{/);
  assert.match(main, /handle\('prefs:set', setPrefsNow\);/, '화면의 설정 저장과 같은 함수');
  assert.match(main, /askCard: \(sid, id, what\) => remoteAsk\.card\(sid, id, what\)/);
  assert.match(main, /askRuns\.clear\(\);\n\s*remoteCards\.clear\(\);/, '계정이 바뀌면 비워요');
});

test('remoteAskCards: 폰마다 적고, 이어 묻기의 앞선 카드·확인된 번호는 그 폰의 기록에서만 Mac 과 같은 askPrior 로 다시 만들어요', async () => {
  const { createRemoteAskCards, mayRunRemote, REMOTE_CARDS_MAX, REMOTE_KNOWN_MAX } = await import('../electron/remoteAskCards.mjs');
  const id = (n) => `0c6f1d1e-1b2a-4c3d-8e9f-0011223344${String(n).padStart(2, '0')}`;
  const store = createRemoteAskCards();
  const dnd = { id: id(1), kind: 'D', action: 'notify.dnd', args: { on: true }, summary: '방해 금지를 켜요' };
  const dark = { id: id(2), kind: 'D', action: 'appearance.mode', args: { mode: 'dark' }, summary: '화면을 어둡게 바꿔요' };
  const open = { id: id(3), kind: 'B', action: 'settings.notify', args: {}, summary: '설정 › 알림 화면을 열어요' };
  store.keep('phone-a', [dnd, dark, open, { id: 'x', kind: 'D', action: 'notify.dnd' }, { id: id(9), kind: 'Q', action: 'a' }], id(50), { rooms: [3], people: [7], bots: [] });
  store.keep('phone-a', [], id(51), null);
  assert.equal(store.get('phone-b', id(1)), null, '다른 폰의 카드는 찾지 못함');
  assert.equal(store.get('', id(1)), null);
  assert.deepEqual([store.get('phone-a', id(1)).card, store.get('phone-a', id(3)).card], [dnd, open], 'B·계정 카드도 이어 묻기용으로 적어요');
  assert.deepEqual([mayRunRemote(dnd), mayRunRemote(dark), mayRunRemote(open), mayRunRemote({ kind: 'C', action: 'notify.enabled' })], [true, false, false, true], 'ask.card 는 이 Mac 설정인 C·D 만');
  assert.equal(store.prior('phone-a', null), null, '참조가 없는 옛 폰은 지금처럼 앞선 카드 없이');
  const p = store.prior('phone-a', { cards: [id(1), id(2), id(3), id(7)], runs: [id(50), id(51)] });
  assert.deepEqual(p.cards.map((c) => c.id), [id(1), id(2), id(3)], '모르는 번호는 버리고, 내용은 Mac 의 기록 그대로');
  assert.deepEqual(p.cards[0], dnd);
  assert.deepEqual(p.known, { rooms: [3], people: [7], bots: [] }, '확인된 번호가 있는 마지막 답의 것(Mac 화면과 같음)');
  assert.deepEqual(store.prior('phone-b', { cards: [id(1)], runs: [id(50)] }), { cards: [], known: { rooms: [], people: [], bots: [] } }, '다른 폰의 기록은 쓰지 않음');
  const many = createRemoteAskCards();
  many.keep('p', Array.from({ length: 12 }, (_, i) => ({ ...dnd, id: id(10 + i) })));
  assert.equal(many.prior('p', { cards: Array.from({ length: 12 }, (_, i) => id(10 + i)), runs: [] }).cards.length, 8, 'askPrior 와 같은 8장 한도');
  for (let i = 0; i < REMOTE_CARDS_MAX + 5; i += 1) many.keep('p', [{ ...dnd, id: `0c6f1d1e-1b2a-4c3d-8e9f-${String(i).padStart(12, '0')}` }], `0c6f1d1e-1b2a-4c3d-8e9f-${String(i).padStart(12, '0')}`, { rooms: [i + 1] });
  assert.equal(many.get('p', id(10)), null, '오래된 카드부터 버림');
  assert.equal(many.prior('p', { cards: [], runs: ['0c6f1d1e-1b2a-4c3d-8e9f-000000000000'] }).known.rooms.length, 0, `확인된 번호는 ${REMOTE_KNOWN_MAX}개까지`);
  store.drop('phone-a', id(1));
  assert.equal(store.get('phone-a', id(1)), null);
  store.clear();
  assert.equal(store.get('phone-a', id(3)), null);
});

test('ask.start 이어 묻기 참조: 카드 번호 8개·묻기 번호 4개만 걸러 Mac 에 넘기고, 내용·틀린 모양은 받지 않으며, 없으면(옛 폰) null', async () => {
  const id = (n) => `0c6f1d1e-1b2a-4c3d-8e9f-0011223344${String(n).padStart(2, '0')}`;
  assert.equal(askPriorRef(undefined), null);
  assert.equal(askPriorRef(null), null);
  assert.equal(askPriorRef({ cards: [], known: { rooms: [1] } }), null, '내용(known)은 보내도 쓰지 않음');
  assert.deepEqual(askPriorRef({ cards: [id(1), 'bad', { id: id(2), action: 'notify.dnd' }, ...Array.from({ length: 10 }, (_, i) => id(10 + i))], runs: [id(1), id(2), id(3), id(4), id(5), 7] }), { cards: [id(1), ...Array.from({ length: 7 }, (_, i) => id(10 + i))], runs: [id(2), id(3), id(4), id(5)] });
  for (const bad of ['x', 3, [id(1)]]) assert.throws(() => askPriorRef(bad), (e) => e.code === 'bad_request');
  const t = setup();
  let got = 'none';
  t.deps.askStart = async (req, emit, sid, ref) => { got = ref; return { id: 'ask-1' }; };
  await t.ask('ask.start', { question: '이어서', prior: { cards: [id(1)], runs: [id(2)] } });
  assert.deepEqual(got, { cards: [id(1)], runs: [id(2)] });
  await t.ask('ask.start', { question: '처음' });
  assert.equal(got, null, '옛 폰은 참조 없이');
  assert.equal(t.resultOf(await t.ask('ask.start', { question: 'x', prior: 'cards' })).error.code, 'bad_request');
});

test('ask.notice: 안 봤을 때만 안내 값을 알리고, Mac 이 지금 안내로 받아들인 것만 봤다고 답하며, 모르는 Mac·다른 안내·틀린 값은 거절해요', async () => {
  const t = setup();
  const agent = { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' };
  t.deps.askStatus = async () => ({ enabled: true, noticed: false, noticeKey: 'codex@2', agent, ready: 'ok' });
  assert.equal(t.resultOf(await t.ask('ask.status', {})).value.noticeKey, 'codex@2');
  t.deps.askStatus = async () => ({ enabled: true, noticed: true, noticeKey: 'codex@2', agent, ready: 'ok' });
  assert.ok(!('noticeKey' in t.resultOf(await t.ask('ask.status', {})).value));
  for (const assist of [true, false]) { // 도구를 쓰는지는 Mac 의 판단 그대로 폰에 알려요
    t.deps.askStatus = async () => ({ enabled: true, noticed: true, agent, ready: 'ok', assist });
    assert.equal(t.resultOf(await t.ask('ask.status', {})).value.assist, assist);
  }
  assert.equal(t.resultOf(await t.ask('ask.notice', { key: 'codex@2' })).error.code, 'bad_op', '저장을 모르는 Mac');
  const got = [];
  t.deps.askNotice = async (key) => { got.push(key); return key === 'codex@2'; };
  assert.deepEqual(t.resultOf(await t.ask('ask.notice', { key: 'codex@2' })).value, { noticed: true });
  assert.equal(t.resultOf(await t.ask('ask.notice', { key: 'claude@2' })).error.code, 'notice', '다른 안내를 본 것');
  for (const key of [undefined, '', 3, {}, 'a'.repeat(61)]) assert.equal(t.resultOf(await t.ask('ask.notice', { key })).error.code, 'bad_request');
  assert.equal(t.resultOf(await t.ask('ask.notice', { key: 'codex@2' }, { from: null })).error.code, 'bad_request', '보낸 폰을 모르면 받지 않음');
  t.prefs.remoteAi = false;
  assert.equal(t.resultOf(await t.ask('ask.notice', { key: 'codex@2' })).error.code, 'remote_off');
  assert.deepEqual(got, ['codex@2', 'claude@2']);
});

test('slimAsk: 카드는 8장까지, 이 Mac 설정 카드는 이름만(값은 Mac 에), 계정 설정 카드는 이름·값, 화면 카드는 화면 이름, 진행 줄은 정해 둔 글만', () => {
  const cards = Array.from({ length: 10 }, (_, i) => ({ id: `0c6f1d1e-1b2a-4c3d-8e9f-0011223344${String(i).padStart(2, '0')}`, kind: 'D', action: 'notify.dnd', args: { on: true }, summary: '방해 금지를 켜요' }));
  const a = slimAsk({ id: 'x', state: 'answer', text: 't', refs: [], cards });
  assert.equal(a.cards.length, 8);
  assert.deepEqual(Object.keys(a.cards[0]).sort(), ['action', 'id', 'kind', 'summary'], '알림 설정 카드는 값을 보내지 않아요(폰은 번호로 ask.card)');
  const id = cards[0].id;
  assert.deepEqual(slimCard({ id, kind: 'D', action: 'appearance.mode', args: { mode: 'dark' }, summary: 's' }), { id, kind: 'D', summary: 's', action: 'appearance.mode', args: { mode: 'dark' } });
  assert.deepEqual(slimCard({ id, kind: 'B', action: 'settings.notify', args: {}, summary: 's' }), { id, kind: 'B', summary: 's', action: 'settings.notify' });
  assert.deepEqual(slimCard({ id, kind: 'B', action: 'room.delete', summary: 's' }), { id, kind: 'B', summary: 's' }, '모르는 화면은 이름 없이(폰은 보기만)');
  assert.deepEqual(slimCard({ id, kind: 'D', action: 'notify.dnd', args: { on: 'yes' }, summary: 's' }), { id, kind: 'D', summary: 's' }, '틀린 값의 카드는 이름 없이');
  assert.deepEqual(slimCard({ id, kind: 'C', action: 'notify.dnd', args: { on: true }, summary: 's' }), { id, kind: 'C', summary: 's' }, '종류가 맞지 않으면 이름 없이');
  assert.deepEqual(slimCard({ id, kind: 'D', action: 'appearance.accent', args: { accent: 'custom' }, summary: 's' }), { id, kind: 'D', summary: 's' });
  assert.deepEqual(slimAsk({ id: 'x', state: 'answer', text: 't' }).cards, [], '카드가 없으면 빈 목록');
  assert.deepEqual(slimAsk({ id: 'x', state: 'progress', tool: 'list_channels', label: '채널 목록을 보는 중…' }), { id: 'x', state: 'progress', tool: 'list_channels' }, '글은 보내지 않고 도구 코드만(폰이 자기 언어로)');
  assert.equal(slimAsk({ id: 'x', state: 'progress', tool: '<script>' }), null);
  assert.equal(slimAsk({ id: 'x', state: 'progress', label: '채널 목록을 보는 중…' }), null, '코드 없는 글은 보내지 않음');
  assert.equal(slimCard({ id: 'bad', kind: 'Q', summary: 's' }), null);
  assert.equal(slimCard({ id: cards[0].id, kind: 'A', summary: 's' }), null, 'kind 는 B·C·D 만');
  assert.equal(slimCard({ id: cards[0].id, kind: 'C', summary: 'x'.repeat(300) }).summary.length, 200);
});

test('ask.start: 보는 채널은 Mac 이 askRequest 로 걸러 받고, 폰이 보낸 앞선 카드·고른 메시지는 버려요', async () => {
  const t = setup();
  await t.ask('ask.start', { question: '배포', context: { roomId: 3, threadId: null }, prior: { cards: [], known: { rooms: [1] } }, selection: ['x'] });
  assert.deepEqual(t.calls.find((c) => c[0] === 'askStart')[1], { question: '배포', spaceId: null, turns: [], context: { roomId: 3, threadId: null }, prior: null });
  const bad = t.resultOf(await t.ask('ask.start', { question: '배포', context: { roomId: 'x' } }));
  assert.equal(bad.error.code, 'bad_request', '틀린 채널 번호는 거절');
});

test('ask.start: 진행 줄이 정해 둔 도구 코드가 아니면 폰에 보내지 않아요', async () => {
  const t = setup();
  await t.ask('ask.start', { question: '배포' });
  t.asks[0]({ id: 'ask-1', state: 'progress', tool: 'list_channels', label: '채널 목록을 보는 중…' });
  t.asks[0]({ id: 'ask-1', state: 'progress', tool: '/Users/me/secret', label: '/Users/me/secret' });
  assert.deepEqual(t.events('ask').map((e) => e.tool), ['list_channels']);
});

test('ask.status: ready(ok·check·blocked)를 그대로 알리고, 모르는 값이나 칸이 없는 옛 Mac 은 ok 로, ACP 는 via 로 알려요', async () => {
  const t = setup();
  const answer = async (status) => { t.deps.askStatus = async () => status; return t.resultOf(await t.ask('ask.status', {})).value; };
  const acp = { id: 'gemini', name: 'Gemini CLI', maker: '', via: 'acp' };
  assert.deepEqual(await answer({ enabled: true, noticed: false, agent: acp, ready: 'check', reason: 'Gemini CLI의 안전 확인이 필요해요.' }), { enabled: true, connected: false, noticed: false, agent: acp, ready: 'check', reason: 'Gemini CLI의 안전 확인이 필요해요.' });
  assert.equal((await answer({ enabled: true, noticed: true, agent: acp, ready: 'blocked' })).ready, 'blocked');
  const native = { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' };
  assert.equal((await answer({ enabled: true, noticed: true, agent: native })).ready, 'ok', '칸이 없는 옛 Mac 의 Claude·Codex 는 ok');
  assert.equal((await answer({ enabled: true, noticed: true, agent: native, ready: 'yes' })).ready, 'ok', '모르는 값은 Claude·Codex 면 ok');
  assert.equal((await answer({ enabled: true, noticed: true, agent: acp })).ready, 'check', 'ACP 에이전트는 칸이 없거나 모르는 값이면 확인 필요(통과로 보지 않음)');
  assert.equal((await answer({ enabled: true, noticed: true, agent: acp, ready: 'yes' })).ready, 'check');
  assert.equal((await answer({ enabled: true, noticed: false, agent: null, ready: null })).agent, null);
  assert.equal((await answer({ enabled: true, connected: true, agent: null, ready: null })).connected, true, '연결은 했는데 기본 에이전트를 정하지 않음: 폰이 안내 글을 나눠요');
});

test('ask.start: 답·실패는 요청을 보낸 폰 하나에만 줄여서 보내고, 폰에서 쓰기를 끄면 보내지 않아요', async () => {
  const t = setup();
  await t.ask('ask.start', { question: '배포 일정' });
  t.asks[0]({ id: 'ask-1', state: 'answer', text: '금요일 4시예요', refs: [{ id: 7, roomId: 3, threadId: null, roomTitle: '배포 준비', authorName: '박서준', createdAt: 'c', preview: '롤백', text: '전문', authorId: 9 }, { id: 0, roomId: 0 }], sent: 12, scope: 'space', secretField: 'x' });
  const [ev] = t.events('ask');
  assert.equal(ev.to, PHONE, '보낸 폰에만');
  assert.deepEqual(ev, { to: PHONE, t: 'event', ev: 'ask', id: 'ask-1', state: 'answer', text: '금요일 4시예요', refs: [{ id: 7, roomId: 3, threadId: null, roomTitle: '배포 준비', authorName: '박서준', createdAt: 'c', preview: '롤백' }], sent: 12, scope: 'space', cards: [] });
  t.asks[0]({ id: 'ask-1', state: 'error', code: 'timeout', message: '답이 너무 오래 걸려 멈췄어요.', stack: 'x' });
  assert.deepEqual(t.events('ask')[1], { to: PHONE, t: 'event', ev: 'ask', id: 'ask-1', state: 'error', code: 'timeout', message: '답이 너무 오래 걸려 멈췄어요.' });
  t.prefs.remoteAi = false;
  t.asks[0]({ id: 'ask-1', state: 'answer', text: '새 답' });
  assert.equal(t.events('ask').length, 2, '쓰기를 끄면 보내지 않음');
});

test('ask.*: 폰에서 쓰기 꺼짐이면 모두 거절하고 묻기를 시작하지 않으며, 끄는 순간 돌던 묻기를 멈춰요', async () => {
  const t = setup({ prefs: { remoteAi: false, remoteApprovals: true } });
  for (const [op, args] of [['ask.status', {}], ['ask.start', { question: '배포' }], ['ask.stop', { id: 'ask-1' }], ['ask.find', { query: '배포' }]]) {
    const r = t.resultOf(await t.ask(op, args));
    assert.equal(r.ok, false, op);
    assert.equal(r.error.code, 'remote_off', op);
  }
  assert.equal(t.calls.length, 0, '실행부를 부르지 않음');
  const u = setup();
  u.r.settingsChanged();
  u.prefs.remoteAi = false;
  u.r.settingsChanged();
  assert.deepEqual(u.calls.filter((c) => c[0] === 'askAbort'), [['askAbort']]);
});

test('폰이 부른 일에서 시스템이 낸 오류: 이 Mac 의 경로와 영어 글은 폰에 가지 않아요(S2A-41)', async () => {
  const t = setup();
  t.deps.soloSend = async () => { throw Object.assign(new Error("ENOENT: no such file or directory, rename '/Users/me/a' -> '/Users/me/b'"), { code: 'ENOENT', syscall: 'rename' }); };
  const r = t.resultOf(await t.ask('solo.send', { key: 'claude:new1', text: '봐 줘' }));
  assert.deepEqual([r.ok, r.error.message], [false, '처리하지 못했어요.']);
  // 저장 공간 부족은 사람이 고칠 수 있어 말해 주고, 폰이 자기 언어로 다시 그릴 열쇠도 실어요
  t.deps.soloSend = async () => { throw Object.assign(new Error("ENOSPC: no space left on device, write '/Users/me/a'"), { code: 'ENOSPC', syscall: 'write' }); };
  const full = t.resultOf(await t.ask('solo.send', { key: 'claude:new1', text: '봐 줘' }));
  assert.deepEqual([full.error.message, full.error.key], ['디스크 공간이 부족해요. 공간을 비운 뒤 다시 해 주세요.', 'main.app.lowStorage']);
});

test('ask.start: 모양이 틀린 값·보낸 폰을 모르는 요청은 거절하고, Mac 이 거절한 까닭(꺼짐·에이전트 없음·처음 안내·바쁨)은 코드로 알리되 그 밖의 오류 글은 폰에 새지 않아요', async () => {
  const t = setup();
  for (const args of [{}, { question: '   ' }, { question: 'a'.repeat(501) }, { question: '배포', spaceId: 'x' }, { question: '배포', turns: 'x' }, { question: '배포', turns: new Array(9).fill({ q: 'a', a: 'b' }) }]) {
    const r = t.resultOf(await t.ask('ask.start', args));
    assert.equal(r.error?.code, 'bad_request', JSON.stringify(args).slice(0, 60));
  }
  assert.equal(t.calls.filter((c) => c[0] === 'askStart').length, 0);
  assert.equal(t.resultOf(await t.ask('ask.start', { question: '꺼짐' })).error.code, 'off');
  const odd = t.resultOf(await t.ask('ask.start', { question: '이상함' }));
  assert.equal(odd.error.code, 'failed');
  assert.ok(!odd.error.message.includes('/Users/me'), '내부 오류 글을 폰에 주지 않음');
  const id = await t.ask('ask.start', { question: '배포' }, { from: null });
  assert.equal(t.resultOf(id).error.code, 'bad_request', '보낸 폰을 모르면 답을 보낼 곳이 없어 시작하지 않음');
});

test('ask.find: 찾을 말·워크스페이스 모양을 보고 Mac 의 찾기 색인에 맡기며, 결과는 미리보기·방·시각만(글 전문·작성자 번호는 버림, 20건까지)', async () => {
  const t = setup();
  const r = t.resultOf(await t.ask('ask.find', { query: ' 배포 ', spaceId: 2 }));
  assert.deepEqual(t.calls.find((c) => c[0] === 'askFind'), ['askFind', '배포', 2, null]);
  assert.deepEqual(r.value.hits, [{ id: 7, roomId: 3, threadId: null, roomTitle: '배포 준비', authorName: '박서준', authorId: 9, authorIsAi: false, createdAt: '2026-12-05T14:16:00Z', preview: '롤백 담당은 박서준 님으로 확인했어요' }]);
  assert.equal(slimHit({ id: 1, roomId: 3, authorName: '박서준', authorIsAi: true, svcName: '배포 알리미' }).svcName, '배포 알리미', '서비스 봇 글은 봇 이름도(S5P-49)');
  assert.equal(t.resultOf(await t.ask('ask.find', { query: '배포' }, { from: null })).error?.code, 'bad_request', '보낸 폰을 모르면 거절');
  for (const args of [{}, { query: '' }, { query: 'a'.repeat(201) }, { query: '배포', spaceId: 0 }, { query: '배포', spaceId: '1' }]) assert.equal(t.resultOf(await t.ask('ask.find', args)).error?.code, 'bad_request');
});

test('ask.find filter: 홈 찾기의 거르기 칩(보낸 사람·기간·종류 4개)만 넘기고, 칩만 골라도 찾으며, 모르는 칸·모양은 거절', async () => {
  const t = setup();
  t.resultOf(await t.ask('ask.find', { query: '배포', filter: { authorId: 9, authorName: '박서준', since: 1765000000000, kind: 'file' } }));
  assert.deepEqual(t.calls.filter((c) => c[0] === 'askFind').at(-1), ['askFind', '배포', null, { authorId: 9, authorName: '박서준', since: 1765000000000, kind: 'file' }]);
  t.resultOf(await t.ask('ask.find', { query: '', filter: { kind: 'question' } }));
  assert.deepEqual(t.calls.filter((c) => c[0] === 'askFind').at(-1), ['askFind', '', null, { kind: 'question' }], '찾는 말 없이 칩만');
  for (const kind of ['decision', 'ai']) assert.ok(t.resultOf(await t.ask('ask.find', { query: '', filter: { kind } })).value, kind);
  for (const filter of [{ kind: 'all' }, { authorName: '박서준' }, { authorId: 0 }, { authorId: '9' }, { since: -1 }, { extra: 1 }, [], 'file', { kind: 'question', roomId: 3 }]) {
    assert.equal(t.resultOf(await t.ask('ask.find', { query: '배포', filter })).error?.code, 'bad_request', JSON.stringify(filter));
  }
  assert.equal(t.resultOf(await t.ask('ask.find', { query: '', filter: {} })).error?.code, 'bad_request', '찾는 말도 칩도 없으면 거절');
  assert.equal(t.resultOf(await t.ask('ask.find', { query: '', filter: null })).error?.code, 'bad_request');
});

test('폰의 분기·정리(main.mjs): 분기는 remote 로 넘겨 Mac 창을 띄우지 않고, 폰이 확인한 뒤 일을 시작한 작업은 묻지 않고 멈추지 않게 거절, 원격 삭제는 기록에 남김', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /soloFork: \(key, id, agree = ''\) => \{ needUser\(\); return orchestrator\.solo\.fork\(soloNo\(key\), \{ remote: true, id, agree \}\); \}/);
  assert.match(main, /if \(!busy && orchestrator\.running\.has\(k\)\) throw localError\(t\('notes\.local\.solo\.busyTryAgain'\), \{ code: 'busy' \}\);/);
  assert.match(main, /if \(action === 'delete'\) appLog\.info\('remote', /);
});

test('room.botOptions: 옛 Mac(실행부 없음)은 모르는 요청이라고 알려요', async () => {
  const t = setup();
  delete t.deps.roomBotOptions;
  assert.equal(t.resultOf(await t.ask('room.botOptions', { roomId: 3, ai: 'claude' })).error?.code, 'bad_op');
});

test('ask.find filter: Mac 은 폰이 보낸 거르기를 ⌘K 와 같은 searchFilter 로 다시 확인해 찾기 색인에 넘겨요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /askFind: \(query, spaceId, filter\) => remoteAsk\.find\(query, spaceId, filter\)/);
  assert.match(main, /find: \(query, spaceId, rawFilter\) => \{ needUser\(\); const filter = searchFilter\(rawFilter\);[^\n]*search\.find\([^\n]*, 20, null, undefined, filter\)/);
});

test('ask.stop: 번호만 넘기고 멈춘 것을 알려요(자기가 시작한 묻기인지는 Mac 이 확인)', async () => {
  const t = setup();
  assert.equal(t.resultOf(await t.ask('ask.stop', { id: 'ask-1' })).value.stopped, true);
  assert.deepEqual(t.calls.find((c) => c[0] === 'askStop').slice(1), ['ask-1', PHONE], '멈추는 폰을 함께 넘김');
  assert.equal(t.resultOf(await t.ask('ask.stop', { id: 'other' })).value.stopped, false);
});

test('ask.*: 앱 기록에는 요청 종류만 남고 질문·답은 남기지 않아요', async () => {
  const t = setup();
  await t.ask('ask.start', { question: '비밀 질문 내용' });
  t.asks[0]({ id: 'ask-1', state: 'answer', text: '비밀 답 내용', refs: [], sent: 0 });
  assert.ok(t.lines.some((l) => l.includes('ask.start')));
  assert.ok(!t.lines.some((l) => l.includes('비밀')));
});

test('main.mjs: 폰의 묻기는 화면과 같은 startAsk 를 쓰고(처음 안내·동시 2개·꺼짐 확인 한 곳), 폰은 자기가 시작한 묻기만 멈추고, 서버로 아무것도 보내지 않아요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const from = main.indexOf('const askRuns = new Map()');
  const block = main.slice(from, main.indexOf("handle('isolation:list'", from));
  assert.match(block, /function startAsk\(req, \{ emit, owner \}\)/);
  assert.equal((block.match(/orchestrator\.runAskAssist\(/g) || []).length, 1, '실행은 한 곳');
  assert.equal((block.match(/startAsk\(/g) || []).length, 3, '정의 하나 + 화면 + 폰');
  assert.match(block, /return startAsk\(req, \{ owner: `remote:\$\{sid\}`, emit \}\)/);
  assert.match(block, /if \(!sid \|\| run\?\.owner !== `remote:\$\{sid\}`\) return false;/);
  assert.match(main, /if \(clean\.askAi === false\) abortAsks\(\);/);
  assert.match(block, /search\.find\(query \|\| !filter \? cleanText\(query, 200, 'searchText'\) : '', spaceId == null \? null : idNo\(spaceId, 'workspaceNo'\), 20, null, undefined, filter\)/);
  assert.doesNotMatch(block, /conn\.api|orchestrator\.conn|\.api\(|fetch\(|sendMessage|\/api\//);
  assert.match(main, /askStart: \(req, emit, sid, ref\) => remoteAsk\.start\(req, emit, sid, ref\)/);
});

// ---------- 보낸 기기의 서명(core/remote.mjs sealSigned·openSigned)
function signedSetup(opts = {}) {
  const sent = [];
  const lines = [];
  const calls = [];
  const r = new RemoteAi({
    send: (m) => sent.push(m), me: () => ME, device: () => 'mac-dev-1', prefs: () => ({ remoteAi: true, remoteApprovals: true }),
    deps: { info: async () => ({ device: 'MacBook', ais: [], folders: [], defaultFolder: '' }), soloStart: async (ai, folder) => { calls.push(['soloStart', ai, folder]); return 'claude:n1'; } },
    timers: { set: () => ({}), clear: () => {} }, log: { info: (c, m) => lines.push(m), warn: (c, m) => lines.push(m), error: (c, m) => lines.push(m) }, ...opts,
  });
  const send = async (body, id, from = PHONE) => r.onMessage({ type: 'remote', id, fromSid: from, body });
  const replies = () => sent.map((m) => ({ sid: m.toSid || null, ...openSigned(m.body, ME, { id: m.id, dir: 'm2p' }) }));
  return { r, calls, lines, send, replies };
}
const START = { op: 'solo.start', args: { ai: 'claude', folder: '' } };

test('서명: Mac 이 보내는 결과·이벤트에는 이 Mac 의 서명과 기기 번호가 붙음', async () => {
  const t = signedSetup();
  const q = sealToSelf({ op: 'info', args: {} }, ME, { dir: 'p2m' });
  await t.send(q.body, q.id);
  const [reply] = t.replies();
  assert.equal(reply.signed, true);
  assert.equal(reply.from, 'mac-dev-1');
  assert.equal(reply.value.ok, true);
});

test('서명 없는 요청(서버가 내 공개 열쇠로 잠가 만든 것·옛 폰)은 기본으로 실행하지 않고, 폰 앱 업데이트 코드를 그 폰에만 돌려줌', async () => {
  const t = signedSetup();
  for (const op of REMOTE_OPS.filter((o) => ['solo.start', 'approval.respond', 'ask.start', 'ask.find', 'solo.send', 'ws.open'].includes(o))) {
    const q = sealUnsigned({ op, args: { ai: 'claude', folder: '', question: 'x', query: 'x', id: 1, answer: 'once', roomId: 1, key: 'claude:k', text: 'x' } }, ME, { dir: 'p2m' });
    await t.send(q.body, q.id);
    const reply = t.replies().find((m) => m.value.re === q.id);
    assert.equal(reply.sid, PHONE);
    assert.deepEqual(reply.value.error, { code: 'phone_update', message: '폰 앱을 업데이트해 주세요.' }, op);
  }
  assert.deepEqual(t.calls, [], '실행부에 닿지 않음');
  assert.ok(t.lines.every((l) => !l.startsWith('원격 요청:')), '요청 종류 기록도 남기지 않음');
});

test('서명이 틀린 요청(다른 서명 열쇠·지어낸 서명)은 답도 없이 버리고, 실행하지 않음', async () => {
  const t = signedSetup();
  const evil = sealToSelf(START, { ...ME, ...e2ee.generateSignKeyPair() }, { dir: 'p2m', to: 'mac-dev-1' });
  await t.send(evil.body, evil.id);
  const fake = sealUnsigned({ ...START, s: { v: 1, from: '', to: 'mac-dev-1', sig: 'A'.repeat(86) } }, ME, { dir: 'p2m' });
  await t.send(fake.body, fake.id);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.replies(), []);
  assert.equal(t.lines.filter((l) => l.includes('bad_signature')).length, 2);
});

test('받는 기기: 이 Mac 으로 서명된 요청만 실행, 다른 Mac 용은 mac_changed, 받는 기기가 비어 있는 것은 info 만', async () => {
  const t = signedSetup();
  const other = sealToSelf(START, ME, { dir: 'p2m', to: 'mac-dev-2' });
  await t.send(other.body, other.id);
  assert.equal(t.replies().find((m) => m.value.re === other.id).value.error.code, 'mac_changed');
  const unbound = sealToSelf(START, ME, { dir: 'p2m' });
  await t.send(unbound.body, unbound.id);
  assert.equal(t.replies().find((m) => m.value.re === unbound.id).value.error.code, 'mac_changed', '기기 번호 없이는 새 대화를 시작하지 못함');
  const info = sealToSelf({ op: 'info', args: {} }, ME, { dir: 'p2m' });
  await t.send(info.body, info.id);
  assert.equal(t.replies().find((m) => m.value.re === info.id).value.ok, true, 'info 는 기기 번호를 알아내는 첫 요청이라 받음');
  assert.deepEqual(t.calls, []);
  const mine = sealToSelf(START, ME, { dir: 'p2m', to: 'mac-dev-1' });
  await t.send(mine.body, mine.id);
  await t.send(mine.body, mine.id);
  assert.deepEqual(t.calls, [['soloStart', 'claude', '']], '이 Mac 용은 한 번만 실행');
});

test('호환 기간(requireSigned: false): 서명 없는 요청도 실행하지만 틀린 서명은 여전히 버림', async () => {
  const t = signedSetup({ requireSigned: false });
  const old = sealUnsigned(START, ME, { dir: 'p2m' });
  await t.send(old.body, old.id);
  assert.deepEqual(t.calls, [['soloStart', 'claude', '']]);
  const bad = sealUnsigned({ ...START, s: { v: 1, from: '', to: '', sig: 'A'.repeat(86) } }, ME, { dir: 'p2m' });
  await t.send(bad.body, bad.id);
  assert.equal(t.calls.length, 1);
});

test('limits: 본인 기기 요청에 한도를 돌려주고(Mac 의 limits 그대로), 옛 구성에서는 빈 목록', async () => {
  const value = { platforms: [{ id: 'claude', name: 'Claude Code', limits: [{ label: '5시간', used: 42, resetsAt: null }] }], warnAt: 80 };
  const t = setup();
  t.deps.limits = async () => { t.calls.push(['limits']); return value; };
  assert.deepEqual(t.resultOf(await t.ask('limits', {})).value, value);
  assert.deepEqual(t.calls, [['limits']]);
  const old = setup();
  assert.deepEqual(old.resultOf(await old.ask('limits', {})).value, { platforms: [] });
});

test('폰으로 보내는 한 일 요약(note)은 Mac 언어를 따르고(영어면 영어, 한국어면 한국어), 보낸 뒤 Mac 언어는 그대로', async () => {
  const { setLocale, getLocale } = await import('../core/i18n/index.mjs');
  const parts = [{ id: '1', kind: 'tool', group: 'read', status: 'done' }, { id: '2', kind: 'tool', group: 'command', status: 'done' }];
  setLocale('en');
  try {
    assert.equal(slimEntry({ id: 'a', type: 'ai', text: 'x', parts }).note, 'Read 1 file · Ran 1 command');
    assert.equal(getLocale(), 'en');
  } finally { setLocale('ko'); }
  assert.equal(slimEntry({ id: 'a', type: 'ai', text: 'x', parts }).note, '파일 1개 읽음 · 명령 1개 실행함');
});

test('기록 한 쪽: 긴 한글 답 15개 × 도구 40개도 잠근 body 가 상한(256KB) 안이고, 조각은 새 줄부터 들어가며 결과는 too_big 이 아님', async () => {
  const t = setup();
  const entries = [];
  for (let i = 0; i < 15; i++) {
    entries.push({ id: `m${i}`, type: 'me', text: `질문 ${i}` });
    entries.push({ id: `a${i}`, type: 'ai', text: '가'.repeat(4000), parts: Array.from({ length: 40 }, (_, k) => ({ id: `t${i}-${k}`, kind: 'tool', group: 'command', label: '명령 실행', target: `npm test -- 한글 대상 ${k}`.padEnd(100, '가'), status: 'done' })) });
  }
  t.deps.soloHistory = async () => ({ entries, cursor: null });
  const id = await t.ask('solo.history', { key: 'claude:k1', cursor: null });
  const res = t.resultOf(id);
  assert.equal(res.ok, true, '조각이 얹혀도 too_big 이 아님');
  assert.ok(t.sent.every((m) => m.body.length <= REMOTE_BODY_MAX), '잠근 body 가 상한 안');
  assert.ok(res.value.entries.filter((e) => e.type === 'ai').every((e) => e.note), '조각이 빠진 줄도 note 가 있음');
  // 글이 작으면 조각이 새 줄부터 들어가고, 안 들어가는 줄은 조각 없이 둠
  t.sent.length = 0;
  const small = entries.map((e) => (e.type === 'ai' ? { ...e, text: '답'.repeat(300) } : e));
  t.deps.soloHistory = async () => ({ entries: small, cursor: null });
  const page = t.resultOf(await t.ask('solo.history', { key: 'claude:k1', cursor: null })).value.entries.filter((e) => e.type === 'ai');
  assert.ok(page.at(-1).parts?.length === 40, '가장 새 줄은 조각이 있음');
  assert.ok(page.some((e) => !e.parts), '예산을 넘는 오래된 줄은 조각 없음');
  assert.ok(t.sent.every((m) => m.body.length <= REMOTE_BODY_MAX));
});

test('조각 때문에 too_big 이면 조각을 빼고 한 번 더 보냄(안전망)', () => {
  const t = setup();
  const entries = [{ id: 'a1', type: 'ai', text: '답', note: '명령 1개 실행함', parts: Array.from({ length: 3000 }, (_, k) => ({ id: `p${k}`, kind: 'tool', label: '가'.repeat(60), target: '나'.repeat(120), status: 'done' })) }];
  assert.equal(t.r.emitTo(PHONE, { t: 'result', re: 'x'.repeat(10), ok: true, value: { entries, cursor: null } }), true);
  const m = t.sent.at(-1);
  assert.ok(m.body.length <= REMOTE_BODY_MAX);
  const res = t.results().at(-1);
  assert.equal(res.ok, true);
  assert.equal(res.value.entries[0].parts, undefined);
  assert.equal(res.value.entries[0].note, '명령 1개 실행함');
});

test('진행: 생각 글은 보내지 않아도 이어 붙인 글에서 제목을 계산해 매 조각에 실음(aiLive 모양: 글은 add 로만 옴)', () => {
  const t = setup();
  t.r.watch(PHONE, 'claude:k1');
  t.r.live('claude:k1', { streamId: 's1', seq: 1, begin: true, kind: 'chat' });
  t.r.live('claude:k1', { streamId: 's1', seq: 2, changes: [{ id: 'th', part: { id: 'th', kind: 'thinking', done: false }, from: 0, add: '**파일 먼저 보기**\n' }] });
  t.r.flush('claude:k1');
  t.r.live('claude:k1', { streamId: 's1', seq: 3, changes: [{ id: 'th', part: { id: 'th', kind: 'thinking', done: false }, from: 18, add: '비밀 생각' }] });
  t.r.live('claude:k1', { streamId: 's1', seq: 4, changes: [{ id: 'th', part: { id: 'th', kind: 'thinking', done: true, ms: 2000 } }] });
  t.r.flush('claude:k1');
  const ch = t.events('stream').flatMap((e) => e.items).flatMap((i) => i.changes || []).filter((c) => c.id === 'th');
  assert.equal(ch[0].title, '파일 먼저 보기');
  assert.equal(ch[1].title, '파일 먼저 보기', '글이 더 늘어도 제목 유지');
  assert.ok(!JSON.stringify(ch).includes('비밀'), '글은 보내지 않음');
  assert.equal(ch.at(-1).done, true);
});

test('폰 문장 다듬기(room.rewrite)는 화면과 같은 길로 다듬은 글만 돌려주고, 규칙 보기(rules)는 정해진 칸만 보내요(폰 점검 PR-06·PR-07)', async () => {
  const t = setup();
  const res = t.resultOf(await t.ask('room.rewrite', { roomId: 3, text: '안녕', style: 'polite' }));
  assert.deepEqual(res.value, { text: '안녕(다듬음)' });
  assert.deepEqual(t.calls.find((c) => c[0] === 'roomRewrite'), ['roomRewrite', 3, '안녕', 'polite']);
  assert.equal(t.resultOf(await t.ask('room.rewrite', { roomId: 3, text: '안녕', style: 'weird' })).error.code, 'bad_request');
  const rules = t.resultOf(await t.ask('rules', {})).value;
  assert.deepEqual(rules, { reviewBeforeShare: true, aiAutoAnswer: false, flowAutoJoin: false, askAi: true, remoteAi: true, remoteApprovals: false, investigateWithMySettings: false, aiAutoResume: true, limits: { perAskerPerHour: 10, totalPerHour: null, concurrent: 2 }, usageWarnAt: 80 });
});

// ---------- 에이전트 진행 표시 PR 4(설계 agent-visibility 4.7): 작업판·한도 기다림을 폰에 실제로 보냄, 새 요청, 옛 폰·옛 Mac 호환
const BOARD = [
  { id: 'd1', kind: 'shell', title: 'npm test', state: 'done', startedAt: 1, endedAt: 9, output: '/Users/me/SECRET-OUTPUT', steps: [] },
  { id: 'a1', kind: 'agent', title: '기준 측정 비교', agent: 'general-purpose', state: 'running', startedAt: 100, lastAt: 200, tools: 23, summary: '로그 파일을 비교하는 중', toolUseId: 'tu1', steps: [{ id: 'x1', label: '명령 실행', target: 'node bench.mjs', group: 'command', status: 'running', input: 'SECRET-INPUT' }] },
];
test('폰 작업판: 보는 중이면 extra 이벤트(도는 것 먼저, 출력 경로·도구 입력은 뺌), 처음 볼 때(watch)도 extra, 진행이 없어도', async () => {
  const t = setup();
  t.deps.liveSnapshot = async () => ({ live: null, queue: [], extra: { tasks: BOARD, wait: { state: 'scheduled', resetAt: 5e12, n: 1, kind: 'five_hour', platform: 'claude', sub: 2, waitingOn: true }, suggestion: '다음 요청 제안' } });
  const view = t.resultOf(await t.ask('solo.watch', { key: 'claude:k1' })).value;
  assert.equal(view.live, null);
  assert.deepEqual(view.extra.tasks.map((x) => [x.id, x.state]), [['a1', 'running'], ['d1', 'done']]);
  assert.deepEqual(view.extra.wait, { state: 'scheduled', resetAt: 5e12, n: 1, kind: 'five_hour', platform: 'claude', sub: 2, waitingOn: true });
  assert.ok(view.extra.at > 0, 'Mac 시계(폰이 시계 차를 뺌)');
  assert.equal(view.extra.suggestion, '다음 요청 제안', '입력칸 위 제안 칩(Mac 과 같은 값, WP9)');
  const raw = JSON.stringify(view);
  for (const s of ['SECRET-OUTPUT', 'SECRET-INPUT']) assert.ok(!raw.includes(s), s);
  assert.deepEqual(view.extra.tasks[0].steps, [{ id: 'x1', label: '명령 실행', target: 'node bench.mjs', group: 'command', status: 'running' }]);
  t.r.live('claude:k1', { extra: { tasks: [], wait: { state: 'running', resetAt: null, n: 0, kind: '', platform: 'claude' } } });
  const ev = t.events('extra').at(-1);
  assert.deepEqual(ev.extra.tasks, []);
  assert.equal(ev.extra.wait.state, 'running');
  t.r.live('claude:zzz', { extra: { tasks: BOARD } });
  assert.equal(t.events('extra').length, 1, '보지 않는 범위에는 보내지 않음');
  // 범위 상태가 비면(로그아웃 등) 빈 extra 로 지움
  t.r.live('claude:k1', { extra: {} });
  assert.deepEqual(t.events('extra').at(-1).extra, {});
});

test('폰용 조각·기록 줄: 보조 AI 줄의 작업 상태·시작 시각·요약, 결과 줄의 누가·파일·한도·이어 가기(옛 줄 모양은 그대로)', () => {
  const p = slimPart({ id: 'tu1', kind: 'tool', tool: 'Agent', label: '보조 에이전트', target: '기준 측정 비교', group: 'agent', status: 'done', input: 'SECRET', startedAt: 100, note: '로그 파일을 비교하는 중', stats: { tools: 4, tokens: 900, ms: 1000 }, task: { id: 'a1', state: 'running' } });
  assert.deepEqual(p, { id: 'tu1', kind: 'tool', tool: 'Agent', label: '보조 에이전트', target: '기준 측정 비교', status: 'done', group: 'agent', task: { id: 'a1', state: 'running' }, startedAt: 100, note: '로그 파일을 비교하는 중', stats: { tools: 4, tokens: 900, ms: 1000 }, ref: 'tu1' }); // ref: 상세(task.log)를 물을 원래 번호
  assert.deepEqual(slimPart({ id: 'r', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.js', group: 'read', status: 'done', startedAt: 5 }), { id: 'r', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.js', status: 'done', group: 'read' }, '보통 도구 줄은 예전 모양 그대로');
  const bg = slimEntry({ id: 'b', type: 'ai', auto: 'edit', text: '백그라운드 작업이 파일 3개를 고쳤어요.', bg: { task: '기준 측정 비교', n: 3, files: ['a.mjs', 'b.mjs', 'c.mjs', 'd', 'e', 'f'] } });
  assert.deepEqual([bg.auto, bg.bg], ['edit', { task: '기준 측정 비교', n: 3, files: ['a.mjs', 'b.mjs', 'c.mjs', 'd', 'e'] }]);
  assert.equal(bg.text, '백그라운드 작업이 파일 3개를 고쳤어요.', '옛 폰은 이 글을 그대로');
  assert.deepEqual([slimEntry({ id: 'x', type: 'ai', auto: true, autoTask: '폰 점검', text: '답' }).autoTask, slimEntry({ id: 'x', type: 'ai', auto: true, text: '답' }).auto], ['폰 점검', true]);
  assert.deepEqual(slimEntry({ id: 'l', type: 'error', text: '작업을 끝내지 못했어요', limit: { resetAt: 1234 } }).limit, { resetAt: 1234 });
  assert.deepEqual(slimEntry({ id: 's', type: 'session', text: '한도가 풀려 이어서 진행했어요', resume: { at: 9, n: 1 } }).resume, { at: 9, n: 1 });
  assert.deepEqual(slimRow({ key: 'claude:k', ai: 'claude', at: 1, limitWait: { state: 'scheduled', resetAt: 77 }, bgTasks: 2 }), { key: 'claude:k', ai: 'claude', name: '', cwd: '', at: 1, limitWait: { state: 'scheduled', resetAt: 77 }, bgTasks: 2 });
});

test('새 요청 task.stop·wait.*: Mac 의 같은 길로, 모양이 틀리면 실행부에 닿지 않음, 옛 Mac(의존 없음)은 bad_op', async () => {
  const t = setup();
  t.deps.stopTask = async (scope, id) => { t.calls.push(['stopTask', scope, id]); return true; };
  t.deps.limitAction = async (scope, action) => { t.calls.push(['limitAction', scope, action]); return { ok: true }; };
  assert.equal(t.resultOf(await t.ask('task.stop', { key: 'claude:k1', taskId: 'a1' })).value.stopped, true);
  assert.deepEqual(t.resultOf(await t.ask('wait.cancel', { roomId: 12 })).value, { ok: true });
  for (const op of ['wait.now', 'wait.accept', 'wait.drop']) await t.ask(op, { key: 'claude:k1' });
  assert.deepEqual(t.calls.filter((c) => ['stopTask', 'limitAction'].includes(c[0])), [['stopTask', 'claude:k1', 'a1'], ['limitAction', 12, 'cancel'], ['limitAction', 'claude:k1', 'now'], ['limitAction', 'claude:k1', 'accept'], ['limitAction', 'claude:k1', 'drop']]);
  assert.equal(t.resultOf(await t.ask('task.stop', { key: 'claude:k1', taskId: '../x y' })).ok, false);
  assert.equal(t.resultOf(await t.ask('wait.now', { key: 'claude:k1', roomId: 1 })).ok, false, '범위는 하나만');
  delete t.deps.limitAction;
  delete t.deps.stopTask;
  assert.equal(t.resultOf(await t.ask('wait.now', { key: 'claude:k1' })).error.code, 'bad_op');
  assert.equal(t.resultOf(await t.ask('task.stop', { key: 'claude:k1', taskId: 'a1' })).error.code, 'bad_op');
});

test('새 요청 task.log: 보조 에이전트 상세를 Mac 의 같은 길로 묻고 줄여서 돌려줌, 번호 모양이 틀리면 실행부에 닿지 않음, 옛 Mac 은 bad_op', async () => {
  const t = setup();
  t.deps.agentLog = async (scope, ref) => { t.calls.push(['agentLog', scope, ref]); return ref.rev === 'r1' ? { same: true, rev: 'r1' } : { id: 'a1', kind: 'agent', state: 'running', prompt: '지시', items: [{ id: 'k', kind: 'thinking', text: '생각 원문' }], source: 'claude', rev: 'r1' }; };
  const got = t.resultOf(await t.ask('task.log', { key: 'claude:k1', taskId: 'a1' })).value.log;
  assert.deepEqual([got.id, got.state, got.prompt, got.rev], ['a1', 'running', '지시', 'r1']);
  assert.doesNotMatch(JSON.stringify(got), /생각 원문/);
  assert.deepEqual(t.resultOf(await t.ask('task.log', { roomId: 12, thread: 'T1-child', rev: 'r1' })).value.log, { same: true, rev: 'r1' });
  assert.deepEqual(t.calls.filter((c) => c[0] === 'agentLog'), [['agentLog', 'claude:k1', { taskId: 'a1', toolUseId: '', thread: '', rev: '' }], ['agentLog', 12, { taskId: '', toolUseId: '', thread: 'T1-child', rev: 'r1' }]]);
  assert.equal(t.resultOf(await t.ask('task.log', { key: 'claude:k1', taskId: '../x y' })).ok, false);
  assert.equal(t.resultOf(await t.ask('task.log', { key: 'claude:k1' })).ok, false, '번호 하나는 있어야');
  delete t.deps.agentLog;
  assert.equal(t.resultOf(await t.ask('task.log', { key: 'claude:k1', taskId: 'a1' })).error.code, 'bad_op');
});

test('보조 에이전트 줄은 원래 번호(ref)와 Codex 자식 대화(thread)를 폰에 실어 보냄(기록 줄은 번호를 p1… 로 바꿈)', () => {
  const live = slimPart({ id: 'toolu_9', kind: 'tool', tool: 'Agent', label: '보조 AI', group: 'agent', status: 'running', thread: 'T-child' });
  assert.deepEqual([live.ref, live.thread], ['toolu_9', 'T-child']);
  const turn = slimTurnParts({ parts: [{ id: 'toolu_9', kind: 'tool', tool: 'Agent', label: '보조 AI', group: 'agent', status: 'done' }, { id: 'toolu_10', kind: 'tool', tool: 'Read', group: 'read', status: 'done' }] }).parts;
  assert.deepEqual([turn[0].id, turn[0].ref], ['p1', 'toolu_9']);
  assert.equal(turn[1].ref, undefined, '보조 에이전트 줄만');
});

test('원격 AI는 제공자·범위·채널·버전이 일치하는 최신 동의와 그림의 별도 동의를 요구한다', async () => {
  const { r, deps, calls } = setup();
  const args = { roomId: 12, text: 'private', consentProvider: 'claude' };
  const allow = { provider: 'claude', scope: 'workspace', roomId: 12, version: 1 };
  assert.deepEqual(await r.run('consent.preflight', { op: 'room.ask', roomId: 12 }, PHONE), { provider: 'claude' });
  await assert.rejects(r.run('room.ask', { ...args, consentProvider: undefined }, PHONE), { code: 'consent_required' });
  for (const patch of [{ provider: 'codex' }, { scope: 'private' }, { roomId: 13 }, { version: 2 }]) {
    deps.aiConsents = async () => ({ grants: [{ ...allow, ...patch }] });
    await assert.rejects(r.run('room.ask', args, PHONE), { code: 'consent_required' });
  }
  deps.aiConsents = async () => { throw new Error('offline'); };
  await assert.rejects(r.run('room.ask', args, PHONE), { code: 'consent_required' });
  deps.aiConsents = async () => ({ grants: [allow] });
  await assert.rejects(r.run('room.ask', { ...args, image: { data: 'AA==' } }, PHONE), { code: 'consent_required' });
  deps.aiProvider = () => 'codex';
  await assert.rejects(r.run('room.ask', args, PHONE), { code: 'consent_changed' });
  assert.deepEqual(calls, []);
});

test('대기하던 원격 작업은 실행할 때 제공자 변경과 동의 철회를 다시 확인한다', async () => {
  const { checkRemoteConsent } = await import('../electron/remoteConsent.mjs');
  const { r, deps } = setup();
  const args = { roomId: 12, text: 'private', consentProvider: 'claude' };
  deps.roomAsk = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(checkRemoteConsent('codex', 12), { code: 'consent_changed' });
    await assert.rejects(checkRemoteConsent('claude', 13), { code: 'consent_changed' });
    await checkRemoteConsent('claude', 12);
    deps.aiConsents = () => ({ grants: [] });
    await checkRemoteConsent('claude', 12);
  };
  await assert.rejects(r.run('room.ask', args, PHONE), { code: 'consent_required' });
  await checkRemoteConsent('codex', 13);
});

test('remote requests use current effective membership for space-wide consent', async () => {
  const { r, deps } = setup();
  const args = { roomId: 12, text: 'demo', consentProvider: 'claude' };
  const grant = { provider: 'claude', scope: 'workspace', spaceId: 5, roomIds: [10, 12], version: 1 };
  deps.aiConsents = () => ({ grants: [grant] });
  await r.run('room.ask', args, PHONE);
  grant.roomIds = [10];
  await assert.rejects(r.run('room.ask', args, PHONE), { code: 'consent_required' });
});

test('폰 새 작업의 추론 강도(2026-12 소유자 결정): solo.start 가 effort 를 받아 Mac 에 넘기고, 모양이 틀리면 거절', async () => {
  const t = setup();
  t.deps.soloStart = async (...args) => { t.calls.push(['soloStart', ...args]); return 'claude:new2'; };
  assert.equal(t.resultOf(await t.ask('solo.start', { ai: 'claude', folder: '/work/shop', model: 'opus', effort: 'high' })).value.key, 'claude:new2');
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/work/shop', 'opus', 'high', undefined]);
  await t.ask('solo.start', { ai: 'claude', folder: '/work/shop', model: '', effort: '' });
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/work/shop', '', '', undefined], '빈 값은 "기본"을 고른 것');
  await t.ask('solo.start', { ai: 'claude', folder: '/work/shop' });
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/work/shop', undefined, undefined, undefined], '옛 폰: 추론 강도 없음(Mac 이 마지막 값으로 시작)');
  const n = t.calls.length;
  for (const effort of [3, 'HIGH', 'x'.repeat(21), 'high; rm', null]) {
    const r = t.resultOf(await t.ask('solo.start', { ai: 'claude', folder: '/work/shop', effort }));
    assert.equal(r.error?.code, 'bad_request', String(effort));
  }
  assert.equal(t.calls.length, n, '틀린 값으로는 작업을 만들지 않음');
});

test('폰 새 작업의 승인 방식(PH-018): solo.start 가 mode 글자 모양만 보고 Mac 에 넘기고, 틀린 모양은 작업을 만들지 않고 거절', async () => {
  const t = setup();
  t.deps.soloStart = async (...args) => { t.calls.push(['soloStart', ...args]); return 'claude:new3'; };
  await t.ask('solo.start', { ai: 'claude', folder: '/w', model: 'opus', effort: 'high', mode: 'acceptEdits' });
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/w', 'opus', 'high', 'acceptEdits']);
  await t.ask('solo.start', { ai: 'codex', folder: '/w', model: '', effort: '', mode: 'read-only' });
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'codex', '/w', '', '', 'read-only']);
  // 보호를 크게 낮추는 방식: 폰에서 받은 확인(confirm)을 그대로 넘김. true 가 아니면 확인이 아님
  await t.ask('solo.start', { ai: 'claude', folder: '/w', mode: 'bypassPermissions', confirm: true });
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/w', undefined, undefined, 'bypassPermissions', true]);
  await t.ask('solo.start', { ai: 'claude', folder: '/w', mode: 'bypassPermissions', confirm: 'true' });
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/w', undefined, undefined, 'bypassPermissions']);
  assert.equal(t.resultOf(await t.ask('info', {})).value.startConfirm, true);
  const n = t.calls.length;
  for (const mode of [3, null, 'x'.repeat(33), 'auto; rm', 'a b']) {
    assert.equal(t.resultOf(await t.ask('solo.start', { ai: 'claude', folder: '/w', mode })).error?.code, 'bad_request', String(mode));
  }
  assert.equal(t.calls.length, n, '틀린 값으로는 작업을 만들지 않음');
});

test('폰 새 작업의 승인 방식: "폰에서도 승인 받기"를 끈 Mac 은 보호를 크게 낮추는 방식만 받지 않고 나머지는 그대로', async () => {
  const t = setup({ prefs: { remoteAi: true, remoteApprovals: false } });
  t.deps.soloStart = async (...args) => { t.calls.push(['soloStart', ...args]); return 'claude:new4'; };
  assert.equal(t.resultOf(await t.ask('info', {})).value.startConfirm, undefined);
  const r = t.resultOf(await t.ask('solo.start', { ai: 'claude', folder: '/w', mode: 'bypassPermissions', confirm: true }));
  assert.deepEqual([r.ok, r.error?.code, t.calls.some((c) => c[0] === 'soloStart')], [false, 'approvals_off', false]);
  assert.equal(t.resultOf(await t.ask('solo.start', { ai: 'claude', folder: '/w', mode: 'acceptEdits' })).ok, true);
  assert.deepEqual(t.calls.at(-1), ['soloStart', 'claude', '/w', undefined, undefined, 'acceptEdits']);
});

test('폰 새 작업의 승인 방식(PH-018): Mac 은 목록에 있는 값만 받고, 보호를 크게 낮추는 방식은 폰에서 확인을 받은 것만, Codex 계획 모드는 작업을 만들기 전에 거절(모든 플랫폼)', async () => {
  const { phoneTaskMode, CLAUDE_MODES, CODEX_MODES, ACP_MODES, WIDE_MODE } = await import('../electron/aiOptions.mjs');
  const { ACP_PLATFORM_IDS } = await import('../electron/agentPlatforms.mjs');
  const phoneStartMode = (ai, mode, confirmed = false) => { try { return phoneTaskMode(ai, mode, { confirmed }); } catch (e) { return e.code; } };
  assert.deepEqual(phoneStartMode('claude', 'acceptEdits'), { permission: 'acceptEdits' });
  assert.deepEqual(phoneStartMode('claude', 'plan'), { permission: 'plan' });
  assert.deepEqual(phoneStartMode('codex', 'auto'), { approval: 'auto', collab: '' }, 'Codex 는 Mac 목록처럼 계획 모드를 끄고 승인 방식만');
  assert.deepEqual(phoneStartMode('kiro', ''), { approval: '' }, 'ACP 매번 묻기');
  for (const [ai, mode] of [['codex', 'plan'], ['claude', 'dontAsk'], ['claude', 'nope'], ['codex', ''], ['llm', 'auto'], ['claude', undefined]]) {
    for (const sure of [false, true]) assert.equal(phoneStartMode(ai, mode, sure), 'bad_request', `${ai} ${mode}`);
  }
  // 모든 플랫폼: 위험 표시 방식은 확인을 받아야 하고, 나머지 목록 값은 그 플랫폼의 승인 방식 칸으로
  for (const ai of ['claude', 'codex', ...ACP_PLATFORM_IDS]) {
    const modes = ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : ACP_MODES;
    for (const m of modes) {
      if (m.collab) continue;
      const wide = !!m.danger || WIDE_MODE[ai]?.[1] === m.value; const slot = ai === 'claude' ? 'permission' : 'approval';
      if (wide) assert.equal(phoneStartMode(ai, m.value), 'mode_confirm', `${ai} ${m.value}`);
      assert.equal(phoneStartMode(ai, m.value, wide)?.[slot], m.value, `${ai} ${m.value}`);
    }
  }
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const start = main.slice(main.indexOf('async function remoteSoloStart('), main.indexOf('\n}\n', main.indexOf('async function remoteSoloStart(')));
  assert.match(start, /const modePatch = mode === undefined \? null : phoneTaskMode\(ai, mode, \{ confirmed \}\);[\s\S]*const key = await solo\.create/, '거절은 작업을 만들기 전에');
  // 폰 시트가 처음 보일 값: 새 작업이 시작할 승인 방식(ais[].last.mode)과 받는 Mac 표시(startMode)
  assert.match(main, /startMode: true,/);
  assert.match(main, /return \{ model: o\.model \|\| '', \.\.\.\(AI_KEYS\[id\]\.includes\('effort'\) \? \{ effort: o\.effort \|\| '', lastEffort: storedAiOptions\(store\.get\('prefs'\) \|\| \{\}, id\)\.effort \|\| '' \} : \{\}\), mode, \.\.\.\(modes\.length \? \{ modes: Object\.fromEntries\(modes\) \} : \{\}\), \.\.\.agentModesFor\(id, null, o\) \};/);
  // 기억: Mac 새 작업 화면처럼 플랫폼마다 마지막 값으로(보호를 크게 낮추는 방식은 rememberedAfterSave 가 기억하지 않음)
  assert.match(main, /rememberOptions\(ai, scope, pick\);/);
});

test('폰 새 작업의 추론 강도: Mac 은 작업 화면의 칩과 같은 길(remoteTaskOptions)로 그 작업에 적고 기억하며, 시트가 처음 고를 마지막 값을 알려요', () => {
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const start = main.slice(main.indexOf('async function remoteSoloStart('), main.indexOf('\n}\n', main.indexOf('async function remoteSoloStart(')));
  assert.match(start, /async function remoteSoloStart\(rawAi, folder, model, effort, mode, confirmed = false, agree = ''\)/);
  assert.match(start, /if \(effort === undefined && !modePatch\) return solo\.create\(ai, cwd, \{ model: chosen, remote: true \}\);/, '옛 폰은 모델만');
  assert.match(start, /aiOptionsPatch\(ai, picked\);[^\n]*\n\s*const key = await solo\.create/, '모양 확인은 작업을 만들기 전에');
  assert.match(start, /await remoteScopeOptions\(optionAi\(ai\), \{ key \}, picked, \['model', 'effort', \.\.\.Object\.keys\(modePatch \|\| \{\}\)\]\);/, '폰 작업 화면 칩(solo.options)·Mac ai:setOptions { key } 와 같은 저장·기억');
  assert.match(main, /soloOptions: remoteTaskOptions,/, 'solo.options 와 한 함수');
  const fn = main.slice(main.indexOf('async function remoteTaskOptions('), main.indexOf('async function remoteSoloStart('));
  assert.match(fn, /await saveScopeOptions\(scope, ai, own\);\n\s*still\(\);\n\s*rememberOptions\(ai, scope, pick\);/, '그 작업 칸에 저장하고 플랫폼마다 마지막 값으로 기억(D20)');
  // 폰 시트가 처음 고를 값: 새 작업이 시작할 값(solo.create 와 같은 scopedAiOptions(prefs, ai, null))
  assert.match(main, /startEffort: true,/);
  assert.match(main, /scopedAiOptions\(store\.get\('prefs'\) \|\| \{\}, id, null\)/);
  assert.match(main, /choices: lists\[i\], \.\.\.\(lasts\[i\] \? \{ last: lasts\[i\] \} : \{\}\)/);
});

test('작업 공간 모델(ws.options): 폰 작업 공간 칩 시트가 Mac 작업 공간 칩과 같은 칸 { roomId } 을 읽고 고쳐요', async () => {
  assert.ok(REMOTE_OPS.includes('ws.options'));
  const t = setup();
  const read = t.resultOf(await t.ask('ws.options', { roomId: 3, ai: 'claude' }));
  assert.deepEqual(read.value, { model: 'claude-opus', effort: 'high', mode: 'default', setMode: true }, '작업과 같은 칸');
  const saved = t.resultOf(await t.ask('ws.options', { roomId: 3, ai: 'codex', options: { model: 'gpt-5', effort: 'low' } }));
  assert.deepEqual(saved.value, { model: 'gpt-5', effort: 'low', mode: 'default', setMode: true });
  for (const args of [{ roomId: 3, ai: 'llm' }, { roomId: 3 }, { roomId: 3, ai: 'claude', options: { permission: 'bypassPermissions' } }, { roomId: 3, ai: 'claude', options: ['x'] }, { roomId: 3, ai: 'claude', options: { effort: 'x'.repeat(161) } }]) {
    assert.equal(t.resultOf(await t.ask('ws.options', args)).ok, false, JSON.stringify(args));
  }
  assert.deepEqual(t.calls.filter((c) => c[0] === 'wsOptions'), [['wsOptions', 3, 'claude', null, false], ['wsOptions', 3, 'codex', { model: 'gpt-5', effort: 'low' }, false]]);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /wsOptions: \(roomId, rawAi, patch, confirmed\) => \{ needUser\(\); const ai = optionAi\(rawAi\); return remoteScopeOptions\(ai, \{ roomId: roomNo\(roomId\) \}, patch, undefined, confirmed\); \}/, 'Mac 작업 공간 칩과 같은 칸');
});

test('revoked follow-up consent blocks answers but still allows skipping the question', async () => {
  const choice = { id: 77, roomId: 12, ai: 'claude', choice: true, questions: [{ id: 'q' }] };
  const { r, deps, calls } = setup({ approvals: [choice] });
  deps.aiConsents = async () => ({ grants: [] });
  const reply = { id: choice.id, answer: { q: 'private answer' }, consentProvider: 'claude' };
  await assert.rejects(r.run('approval.respond', reply, PHONE), { code: 'consent_required' });
  assert.deepEqual(calls, []);
  assert.deepEqual(await r.run('approval.respond', { id: choice.id, answer: {} }, PHONE), { answered: true });
});

// PH-018 후속: 폰 새 작업의 여러 파일(solo.file 조각 → 합쳐 확인 → 그 작업의 첨부 → solo.send files)
test('여러 파일(solo.file): 조각을 차례로 받아 합치고 SHA-256 을 확인해 그 작업의 첨부로 두며, solo.send 의 files 로 그 작업에 넣어요', async () => {
  const { createHash } = await import('node:crypto');
  const { REMOTE_FILE_PART } = await import('../core/remote.mjs');
  const { AI_FILE_MAX, AI_FILES_PER_MESSAGE } = await import('../electron/aiFiles.mjs');
  const t = setup();
  let seq = 0;
  const staged = [];
  t.deps.soloFile = async (key, file) => { staged.push([key, file.name, file.bytes.length]); return { id: `00000000-0000-4000-8000-00000000000${(seq += 1)}`, name: file.name, size: file.bytes.length, image: file.bytes[0] === 0x89 }; };
  t.deps.soloFileDrop = (id) => t.calls.push(['drop', id]);
  t.deps.soloSend = async (key, text, image, files, _askId, _agree, now) => { t.calls.push(['soloSend', key, text, image ? 1 : 0, files, ...(now === true ? ['now'] : [])]); };
  const grants = (extra) => async () => ({ grants: ['private', ...extra].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })) });
  const info = t.resultOf(await t.ask('info', {})).value;
  const { PHONE_FILES_TOTAL } = await import('../electron/remoteAi.mjs');
  assert.deepEqual(info.attach, { size: AI_FILE_MAX, count: AI_FILES_PER_MESSAGE, part: REMOTE_FILE_PART, total: PHONE_FILES_TOTAL, noText: true, window: 3 }, '새 Mac 은 한도를 알려 줌(한꺼번에 보낼 조각 수 window, Mac 새 작업 화면과 같은 값, 받아 두는 전체 상한)');
  const send = async (bytes, name, upload, { from } = {}) => {
    const parts = Math.ceil(bytes.length / REMOTE_FILE_PART);
    let last;
    for (let part = 0; part < parts; part += 1) {
      const chunk = bytes.subarray(part * REMOTE_FILE_PART, (part + 1) * REMOTE_FILE_PART);
      last = t.resultOf(await t.ask('solo.file', { key: 'claude:k1', upload, part, parts, size: bytes.length, data: Buffer.from(chunk).toString('base64url'), ...(part === 0 ? { name } : {}), ...(part === parts - 1 ? { hash: createHash('sha256').update(bytes).digest('hex') } : {}) }, { from }));
      if (part < parts - 1) assert.deepEqual(last.value, { received: part + 1 });
    }
    return last;
  };
  const doc = Buffer.alloc(REMOTE_FILE_PART * 2 + 5, 7);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
  const a = await send(doc, '보고서.pdf', 'u'.repeat(20));
  assert.equal(a.ok, true);
  assert.deepEqual(a.value, { id: '00000000-0000-4000-8000-000000000001', name: '보고서.pdf', size: doc.length, image: false });
  const b = (await send(png, 'a.png', 'v'.repeat(20))).value;
  assert.deepEqual(staged, [['claude:k1', '보고서.pdf', doc.length], ['claude:k1', 'a.png', png.length]]);
  // 파일 동의가 없으면 보내지 않음(그림만 있는 동의로는 문서를 못 보냄)
  t.deps.aiConsents = grants(['images']);
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '정리해 줘', files: [a.value.id, b.id] })).error.code, 'consent_required');
  t.deps.aiConsents = grants(['files']);
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '정리해 줘', files: [a.value.id, b.id] })).error.code, 'consent_required', '그림 파일에는 이미지 동의도 필요');
  t.deps.aiConsents = grants(['files', 'images']);
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '정리해 줘', files: [a.value.id, b.id] })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'soloSend'), [['soloSend', 'claude:k1', '정리해 줘', 0, [a.value.id, b.id]]]);
  // 글 없이 사진·파일만 보내도 받음(Mac 입력칸과 같음). 붙인 것이 없으면 빈 글은 그대로 거절
  const only = (await send(png, 'only.png', 'x'.repeat(20))).value;
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '', files: [only.id], now: true })).value, { queued: true });
  assert.deepEqual(t.calls.filter((c) => c[0] === 'soloSend').at(-1), ['soloSend', 'claude:k1', '', 0, [only.id], 'now'], '붙인 말의 now 는 Mac 이 줄에 세운 뒤 곧바로 이어 넣게 넘김');
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '' })).error.code, 'bad_request');
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', files: [only.id] })).error.code, 'bad_request');
  // 한 번 넣은 번호·다른 작업·모르는 번호는 받지 않음(Mac 화면에서 첨부한 파일을 폰이 가리킬 수 없음)
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '또', files: [a.value.id] })).error.code, 'bad_request');
  const c = (await send(png, 'b.png', 'w'.repeat(20))).value;
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k2', text: '다른 작업', files: [c.id] })).error.code, 'bad_request');
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: 'x', files: ['nope'] })).error.code, 'bad_request');
  // 옛 폰처럼 files 없이 보내면 예전 그대로(그림 한 장)
  t.deps.aiConsents = grants(['images']);
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '그림만', image: { name: 'a.png', data: 'iVBORw0KGgo' } })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'soloSend').at(-1), ['soloSend', 'claude:k1', '그림만', 1, undefined]);
  assert.ok(!t.lines.some((l) => l.includes('보고서')), '앱 기록에 파일 이름·내용 없음');
});

test('여러 파일(solo.file): 한도를 넘거나 조각이 손상·빠짐·뒤바뀌면 거절하고 받던 파일을 버려요, 같은 조각이 다시 오면 받았다고만 답해요', async () => {
  const { createHash } = await import('node:crypto');
  const { REMOTE_FILE_PART } = await import('../core/remote.mjs');
  const { AI_FILE_MAX } = await import('../electron/aiFiles.mjs');
  const t = setup();
  const staged = [];
  t.deps.soloFile = async (key, file) => { staged.push(file.name); return { id: 'x', name: file.name, size: file.bytes.length, image: false }; };
  const bytes = Buffer.alloc(REMOTE_FILE_PART + 10, 3);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const part = (upload, n, extra = {}) => t.ask('solo.file', { key: 'claude:k1', upload, part: n, parts: 2, size: bytes.length, data: bytes.subarray(n * REMOTE_FILE_PART, (n + 1) * REMOTE_FILE_PART).toString('base64url'), ...(n === 0 ? { name: 'a.bin' } : { hash }), ...extra });
  const code = async (id) => t.resultOf(await id).error?.code;
  // 한도 넘음
  assert.equal(await code(t.ask('solo.file', { key: 'claude:k1', upload: 'a'.repeat(16), part: 0, parts: Math.ceil((AI_FILE_MAX + 1) / REMOTE_FILE_PART), size: AI_FILE_MAX + 1, data: '' })), 'too_big');
  // 조각 수가 크기와 맞지 않음·모양이 틀림
  assert.equal(await code(t.ask('solo.file', { key: 'claude:k1', upload: 'b'.repeat(16), part: 0, parts: 3, size: bytes.length, data: '' })), 'bad_request');
  assert.equal(await code(t.ask('solo.file', { key: 'claude:k1', upload: 'short', part: 0, parts: 2, size: bytes.length, data: '' })), 'bad_request');
  // 조각 길이가 틀림
  assert.equal(await code(part('c'.repeat(16), 0, { data: Buffer.alloc(10).toString('base64url') })), 'bad_request');
  // 빠진 조각(1번 없이 0번 다음이 아닌 조각) → 버림
  assert.equal(await code(part('d'.repeat(16), 1)), 'bad_request', '시작 없이 온 조각');
  // 손상: 해시가 다름
  assert.equal(t.resultOf(await part('e'.repeat(16), 0)).value.received, 1);
  assert.deepEqual(t.resultOf(await part('e'.repeat(16), 0)).value, { received: 1 }, '같은 조각이 다시 오면 받았다고만');
  assert.equal(await code(part('e'.repeat(16), 1, { hash: '0'.repeat(64) })), 'bad_request');
  assert.equal(await code(part('e'.repeat(16), 1)), 'bad_request', '손상으로 버린 파일은 이어 받지 않음');
  // 다른 폰이 같은 번호로 끼어들 수 없음(폰 세션마다 따로)
  assert.equal(t.resultOf(await part('f'.repeat(16), 0)).ok, true);
  assert.equal(await code(t.ask('solo.file', { key: 'claude:k1', upload: 'f'.repeat(16), part: 1, parts: 2, size: bytes.length, data: bytes.subarray(REMOTE_FILE_PART).toString('base64url'), hash }, { from: PHONE2 })), 'bad_request');
  assert.equal(t.resultOf(await part('f'.repeat(16), 1)).ok, true, '보낸 폰은 이어서 끝냄');
  assert.deepEqual(staged, ['a.bin']);
  // 옛 Mac(실행부가 파일을 모름): bad_op, info 에 attach 없음
  const old = setup();
  assert.equal(t.resultOf(await t.ask('info', {})).value.attach.count > 0, true);
  assert.equal(old.resultOf(await old.ask('info', {})).value.attach, undefined);
  assert.equal(old.resultOf(await old.ask('solo.file', { key: 'claude:k1', upload: 'g'.repeat(16), part: 0, parts: 1, size: 1, data: 'AA' })).error.code, 'bad_op');
});

test('여러 파일: Mac 은 다 받은 파일을 새 작업 화면의 첨부 보관소에 두고, 보낼 때 그림과 함께 같은 묶음으로 넣어요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // 이 Mac 에 있는 작업에만(감사 P2-5): 첫 조각에서 미리, 다 받은 뒤 보관소에 둘 때 다시
  assert.match(main, /soloFile: \(key, file\) => \{\n\s+needUser\(\);\n\s+const k = soloNo\(key\);\n\s+if \(!soloStore\.get\(k\)\) throw Object\.assign\(localError\(t\('main\.remoteAi\.taskNotFound'\)\), \{ code: 'bad_request', remote: true \}\);\n\s+return soloFiles\.receive\(soloSlot\(k\), \{ name: file\.name, bytes: file\.bytes, placeOk: file\.placeOk, phone: true \}\);/); // 폰 파일은 Mac 화면 붙여 두기 상한에서 빼요(2026-12-20)
  assert.match(main, /soloKnown: \(key\) => \{ try \{ return !!soloStore\.get\(soloNo\(key\)\); \} catch \{ return false; \} \},/);
  assert.match(main, /async function remoteSoloSend\(rawKey, text, image, files = \[\], askId = '', agree = '', now = false\) \{/);
  assert.match(main, /const ids = \[\.\.\.remoteImage\(soloFiles, soloSlot\(key\), image\), \.\.\.files\];/);
});

// 감사 P2 보안 검토: 마지막 조각 재전송(P2-3)·다시 시도와 정리(P2-4)·전체 상한(P2-5)·그 폰이 올린 번호만(참고1)·폰마다 동시 4개(참고3)
async function fileKit() {
  const { createHash } = await import('node:crypto');
  const { REMOTE_FILE_PART } = await import('../core/remote.mjs');
  const t = setup();
  let seq = 0;
  const staged = [];
  t.deps.soloFile = async (key, file) => { staged.push(file.name); return { id: `00000000-0000-4000-8000-${String((seq += 1)).padStart(12, '0')}`, name: file.name, size: file.bytes.length, image: false }; };
  t.deps.soloFileDrop = (id) => t.calls.push(['drop', id]);
  t.deps.soloSend = async (key, text, image, files) => { t.calls.push(['soloSend', key, text, files]); };
  t.deps.aiConsents = async () => ({ grants: ['private', 'files', 'images'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })) });
  const piece = (bytes, upload, part, extra = {}) => {
    const parts = Math.ceil(bytes.length / REMOTE_FILE_PART);
    return { key: 'claude:k1', upload, part, parts, size: bytes.length, data: bytes.subarray(part * REMOTE_FILE_PART, (part + 1) * REMOTE_FILE_PART).toString('base64url'), ...(part === 0 ? { name: `${upload.slice(0, 4)}.bin` } : {}), ...(part === parts - 1 ? { hash: createHash('sha256').update(bytes).digest('hex') } : {}), ...extra };
  };
  const put = async (bytes, upload, { from, batch, key } = {}) => {
    const parts = Math.ceil(bytes.length / REMOTE_FILE_PART);
    let last;
    for (let part = 0; part < parts; part += 1) last = t.resultOf(await t.ask('solo.file', piece(bytes, upload, part, { ...(part === 0 && batch ? { batch } : {}), ...(key ? { key } : {}) }), { from }));
    return last;
  };
  return { t, staged, piece, put, REMOTE_FILE_PART };
}

test('여러 파일: 0번 조각 뒤의 조각은 어느 차례로 와도 모아 합치고(폰이 한꺼번에 보냄, info.attach.window), 해시는 마지막 조각 것으로 다 받은 뒤 확인해요', async () => {
  const { t, staged, piece, REMOTE_FILE_PART } = await fileKit();
  assert.equal(t.resultOf(await t.ask('info', {})).value.attach.window, 3);
  const four = Buffer.alloc(REMOTE_FILE_PART * 3 + 11);
  for (let i = 0; i < four.length; i += 1) four[i] = i % 251;
  const up = 'w'.repeat(20);
  const ask = async (n, extra) => t.resultOf(await t.ask('solo.file', { ...piece(four, up, n), ...extra }));
  assert.deepEqual((await ask(0)).value, { received: 1 });
  assert.deepEqual((await ask(3)).value, { received: 2 }, '마지막 조각(해시)이 먼저 와도 모아 둠');
  assert.deepEqual((await ask(3)).value, { received: 2 }, '같은 조각이 다시 오면 받았다고만');
  assert.deepEqual((await ask(1)).value, { received: 3 });
  const done = await ask(2);
  assert.equal(done.ok, true);
  assert.equal(typeof done.value.id, 'string', '마지막으로 채운 조각이 결과를 받음');
  assert.deepEqual((await ask(3)).value, done.value, '그 답을 놓친 폰이 마지막 조각을 다시 보내면 같은 결과');
  assert.deepEqual(staged, ['wwww.bin']);
  // 순서가 바뀌어도 내용이 틀리면(해시 다름) 버림
  const bad = 'v'.repeat(20);
  const askBad = async (n, extra) => t.resultOf(await t.ask('solo.file', { ...piece(four, bad, n), ...extra }));
  await askBad(0); await askBad(2); await askBad(3, { hash: '0'.repeat(64) });
  assert.equal((await askBad(1)).error.code, 'bad_request');
  assert.equal((await askBad(1)).error.code, 'bad_request', '버린 파일은 이어 받지 않음');
  // 마지막 조각에 해시가 없으면 바로 버림
  const nohash = 'u'.repeat(20);
  await t.ask('solo.file', piece(four, nohash, 0));
  const { hash: _h, ...last } = piece(four, nohash, 3);
  assert.equal(t.resultOf(await t.ask('solo.file', last)).error.code, 'bad_request');
  assert.deepEqual(staged, ['wwww.bin']);
});

test('서버로 받는 파일(drop): 폰이 잠가 올린 것을 받아 풀고 확인한 뒤 서버에서 지우고 조각과 같은 자리에 둬요, 다시 보내면 같은 결과·받지 못하면 drop_failed', async () => {
  const { createHash } = await import('node:crypto');
  const { sealDrop } = await import('../core/remote.mjs');
  const { t, staged } = await fileKit();
  assert.equal(t.resultOf(await t.ask('info', {})).value.attach.drop, undefined, '서버에서 받는 실행부가 없는 Mac 은 알리지 않음(폰은 조각으로)');
  const server = new Map();
  const fetched = [];
  t.deps.dropFetch = async (id) => { fetched.push(id); if (!server.has(id)) throw Object.assign(new Error('gone'), { status: 404 }); return { bytes: server.get(id) }; };
  t.deps.dropDelete = async (id) => { server.delete(id); t.calls.push(['dropDelete', id]); };
  assert.equal(t.resultOf(await t.ask('info', {})).value.attach.drop, true);
  const file = Buffer.alloc(700 * 1024);
  for (let i = 0; i < file.length; i += 1) file[i] = (i * 13) % 256;
  const hash = createHash('sha256').update(file).digest('hex');
  const { key, sealed } = await sealDrop(file);
  const id = 'a'.repeat(32);
  server.set(id, sealed);
  const msg = (extra = {}) => ({ key: 'claude:k1', upload: 'd'.repeat(20), size: file.length, name: '영상.mov', hash, drop: { id, key }, ...extra });
  const got = t.resultOf(await t.ask('solo.file', msg()));
  assert.equal(got.ok, true);
  assert.equal(typeof got.value.id, 'string');
  assert.equal(got.value.name, '영상.mov');
  assert.deepEqual(staged, ['영상.mov']);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(t.calls.filter((c) => c[0] === 'dropDelete'), [['dropDelete', id]], '다 받아 확인하면 서버에서 지움');
  assert.deepEqual(t.resultOf(await t.ask('solo.file', msg())).value, got.value, '답을 놓친 폰이 다시 보내면 같은 결과(서버에서 다시 받지 않음)');
  assert.deepEqual(fetched, [id]);
  // 받은 번호는 조각으로 받은 파일처럼 solo.send 의 files 로 씀
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '봐 줘', files: [got.value.id] })).ok, true);
  // 서버에 없음(서버를 다시 켬)·열쇠가 틀림 → drop_failed(폰이 조각으로 다시 보냄), 자리는 남지 않음
  const gone = t.resultOf(await t.ask('solo.file', msg({ upload: 'e'.repeat(20), drop: { id: 'b'.repeat(32), key } })));
  assert.equal(gone.error.code, 'drop_failed');
  server.set('c'.repeat(32), sealed);
  const wrongKey = (await sealDrop(file)).key;
  assert.equal(t.resultOf(await t.ask('solo.file', msg({ upload: 'f'.repeat(20), drop: { id: 'c'.repeat(32), key: wrongKey } }))).error.code, 'drop_failed');
  assert.ok(server.has('c'.repeat(32)), '풀지 못한 것은 지우지 않음(서버가 시간이 지나면 지움)');
  // 풀렸는데 크기·해시가 틀리면 손상(bad_request, 조각으로 다시 보내도 같아서)
  server.set('d'.repeat(32), sealed);
  assert.equal(t.resultOf(await t.ask('solo.file', msg({ upload: 'g'.repeat(20), drop: { id: 'd'.repeat(32), key }, hash: '0'.repeat(64) }))).error.code, 'bad_request');
  // 모양이 틀린 번호·열쇠·해시 없음은 받지 않음(서버에 묻지도 않음)
  const before = fetched.length;
  for (const bad of [{ drop: { id: 'A'.repeat(32), key } }, { drop: { id, key: 'short' } }, { drop: 'x' }, { hash: undefined }]) {
    assert.equal(t.resultOf(await t.ask('solo.file', msg({ upload: 'h'.repeat(20), ...bad }))).error.code, 'bad_request');
  }
  assert.equal(fetched.length, before);
  // 한도는 조각과 같음(20MB 넘음)
  assert.equal(t.resultOf(await t.ask('solo.file', msg({ upload: 'i'.repeat(20), size: 21 * 1024 * 1024 }))).error.code, 'too_big');
  assert.deepEqual(staged, ['영상.mov']);
  assert.ok(!t.lines.some((l) => l.includes('영상')), '앱 기록에 파일 이름 없음');
});

test('서버로 받는 파일(drop): 받는 중에 같은 것이 다시 와도 한 번만 받고, 그동안 그 크기를 한도에 세요', async () => {
  const { createHash } = await import('node:crypto');
  const { sealDrop } = await import('../core/remote.mjs');
  const { t, staged } = await fileKit();
  const file = Buffer.alloc(1000, 5);
  const { key, sealed } = await sealDrop(file);
  let release;
  const gate = new Promise((r) => { release = r; });
  let fetches = 0;
  t.deps.dropFetch = async () => { fetches += 1; await gate; return { bytes: sealed }; };
  t.deps.dropDelete = async () => {};
  const msg = { key: 'claude:k1', upload: 'j'.repeat(20), size: file.length, name: 'a.bin', hash: createHash('sha256').update(file).digest('hex'), drop: { id: 'e'.repeat(32), key } };
  const first = t.ask('solo.file', msg);
  await new Promise((r) => setImmediate(r));
  const again = t.ask('solo.file', msg);
  await new Promise((r) => setImmediate(r));
  release();
  const [a, b] = await Promise.all([first, again]);
  assert.deepEqual(t.resultOf(a).value, t.resultOf(b).value);
  assert.equal(fetches, 1);
  assert.deepEqual(staged, ['a.bin']);
});

test('서버로 받는 파일(drop): 미리 묻기(check)는 한도·작업만 보고 자리를 잡지 않아요. 받은 크기가 틀리면 풀지 않고, 받는 사이 계정이 바뀌면 두지 않아요', async () => {
  const { createHash } = await import('node:crypto');
  const { sealDrop } = await import('../core/remote.mjs');
  const { t, staged } = await fileKit();
  const file = Buffer.alloc(2000, 9);
  const { key, sealed } = await sealDrop(file);
  let gate = null;
  const fetched = [];
  t.deps.dropFetch = async (id) => { fetched.push(id); if (gate) await gate; return { bytes: id === 'b'.repeat(32) ? Buffer.concat([sealed, Buffer.alloc(1)]) : sealed }; };
  t.deps.dropDelete = async () => {};
  const base = { key: 'claude:k1', size: file.length, name: 'a.bin', hash: createHash('sha256').update(file).digest('hex') };
  assert.deepEqual(t.resultOf(await t.ask('solo.file', { ...base, upload: 'k'.repeat(20), drop: { check: true } })).value, { ready: true });
  assert.deepEqual(fetched, [], '묻기만 하고 받지 않음');
  assert.equal(t.resultOf(await t.ask('solo.file', { ...base, upload: 'k'.repeat(20), drop: { check: true }, size: 21 * 1024 * 1024 })).error.code, 'too_big');
  t.deps.soloKnown = () => false;
  assert.equal(t.resultOf(await t.ask('solo.file', { ...base, upload: 'k'.repeat(20), drop: { check: true } })).error.code, 'bad_request', '없는 작업은 올리기 전에 거절');
  t.deps.soloKnown = () => true;
  assert.equal(t.resultOf(await t.ask('solo.file', { ...base, upload: 'k'.repeat(20), drop: { check: true, id: 'a'.repeat(32) } })).error.code, 'bad_request', 'check 에 다른 값이 섞이면 받지 않음');
  // 받은 크기가 잠긴 값의 크기와 다르면 풀지 않고 drop_failed
  assert.equal(t.resultOf(await t.ask('solo.file', { ...base, upload: 'l'.repeat(20), drop: { id: 'b'.repeat(32), key } })).error.code, 'drop_failed');
  // 받는 사이 계정이 바뀜(reset) → 다 받아도 두지 않음
  let release;
  gate = new Promise((r) => { release = r; });
  const going = t.ask('solo.file', { ...base, upload: 'm'.repeat(20), drop: { id: 'c'.repeat(32), key } });
  await new Promise((r) => setImmediate(r));
  t.r.reset();
  release();
  assert.equal(t.resultOf(await going).error.code, 'bad_request');
  assert.deepEqual(staged, []);
  assert.equal(t.r.phoneFiles.size, 0);
});

test('P2-3 마지막 조각을 다시 보내면 같은 결과를 돌려주고 두 번 두지 않아요(조각 하나짜리·여러 조각, 보관소에 두는 중에 다시 와도)', async () => {
  const { t, staged, piece, put, REMOTE_FILE_PART } = await fileKit();
  const two = Buffer.alloc(REMOTE_FILE_PART + 7, 5);
  const first = await put(two, 'a'.repeat(20));
  assert.equal(first.ok, true);
  const again = t.resultOf(await t.ask('solo.file', piece(two, 'a'.repeat(20), 1)));
  assert.deepEqual(again.value, first.value, '답을 놓친 폰이 마지막 조각을 다시 보냄');
  assert.deepEqual(t.resultOf(await t.ask('solo.file', piece(two, 'a'.repeat(20), 0))).value, { received: 2 }, '앞 조각이 다시 와도 받았다고만');
  // 조각 하나짜리 파일
  const one = Buffer.from('hello');
  const o1 = await put(one, 'b'.repeat(20));
  const o2 = t.resultOf(await t.ask('solo.file', piece(one, 'b'.repeat(20), 0)));
  assert.deepEqual(o2.value, o1.value);
  assert.deepEqual(staged, ['aaaa.bin', 'bbbb.bin'], '두 번 두지 않음');
  assert.equal(t.r.phoneFiles.size, 2);
  // 같은 번호로 다른 작업·다른 크기를 대면 받지 않음, 다른 폰은 다른 칸
  assert.equal(t.resultOf(await t.ask('solo.file', piece(one, 'b'.repeat(20), 0, { key: 'claude:k2' }))).error.code, 'bad_request');
  assert.equal((await put(one, 'b'.repeat(20), { from: PHONE2 })).ok, true);
  assert.equal(staged.length, 3);
  // 보관소에 두는 중(느린 디스크)에 마지막 조각이 다시 와도 같은 약속을 기다림
  let release;
  t.deps.soloFile = (key, file) => new Promise((res) => { release = () => { staged.push(file.name); res({ id: '00000000-0000-4000-8000-0000000000ff', name: file.name, size: file.bytes.length, image: false }); }; });
  const slow = Buffer.from('slow');
  const p1 = t.ask('solo.file', piece(slow, 'c'.repeat(20), 0));
  await new Promise((r) => setImmediate(r));
  const p2 = t.ask('solo.file', piece(slow, 'c'.repeat(20), 0));
  await new Promise((r) => setImmediate(r));
  release();
  const [i1, i2] = await Promise.all([p1, p2]);
  assert.deepEqual(t.resultOf(i1).value, t.resultOf(i2).value);
  assert.equal(staged.filter((n) => n === 'cccc.bin').length, 1);
  // 2분 뒤에는 잊어요(다음 요청 때 치움)
  for (const d of t.r.doneUploads.values()) d.at -= 3 * 60e3;
  await t.ask('info', {});
  assert.equal(t.r.doneUploads.size, 0);
});

test('P2-4 보내기에 실패하면 받아 둔 번호를 남겨 다시 올리지 않고 보내요. 새 묶음이 시작되면 보내지 않은 옛 묶음을 지우고, 보낸 뒤 남은 것도 지워요', async () => {
  const { t, put } = await fileKit();
  const A = 'batchA'.padEnd(22, 'x');
  const B = 'batchB'.padEnd(22, 'x');
  const f1 = (await put(Buffer.from('one'), 'd'.repeat(20), { batch: A })).value;
  const f2 = (await put(Buffer.from('two'), 'e'.repeat(20), { batch: A })).value;
  assert.deepEqual(t.r.phoneFiles.get(f1.id), { key: 'claude:k1', from: PHONE, batch: A, size: 3, image: false, at: t.r.phoneFiles.get(f1.id).at }, '보낸 폰·묶음·크기를 기억');
  // 보내기가 실패(확인받지 않은 폴더 등): 번호가 남아 그대로 다시 보낼 수 있음
  t.deps.soloSend = async () => { throw Object.assign(new Error('Mac에서 먼저 보내 주세요.'), { code: 'unconfirmed', remote: true }); };
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '봐 줘', files: [f1.id, f2.id] })).error.code, 'unconfirmed');
  assert.equal(t.r.phoneFiles.size, 2);
  // 같은 묶음으로 다시 시도: 하나는 시트에서 빼고 새 파일 하나만 더 올림(옛 번호는 그대로)
  const f3 = (await put(Buffer.from('three'), 'f'.repeat(20), { batch: A })).value;
  assert.equal(t.r.phoneFiles.size, 3);
  t.deps.soloSend = async (key, text, image, files) => { t.calls.push(['soloSend', key, text, files]); };
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '봐 줘', files: [f1.id, f3.id] })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'soloSend'), [['soloSend', 'claude:k1', '봐 줘', [f1.id, f3.id]]]);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'drop').map((c) => c[1]), [f2.id], '넣지 않은 번호(시트에서 뺀 파일)는 보낸 뒤 지움');
  assert.equal(t.r.phoneFiles.size, 0);
  // 새 묶음이 시작되면 같은 폰·같은 작업의 보내지 않은 옛 묶음을 지움(다른 폰·다른 작업 것은 그대로)
  const old = (await put(Buffer.from('old'), 'g'.repeat(20), { batch: A })).value;
  const other = (await put(Buffer.from('oth'), 'h'.repeat(20), { batch: A, from: PHONE2 })).value;
  const k2 = (await put(Buffer.from('k2'), 'i'.repeat(20), { batch: A, key: 'claude:k2' })).value;
  await put(Buffer.from('new'), 'j'.repeat(20), { batch: B });
  assert.ok(!t.r.phoneFiles.has(old.id) && t.r.phoneFiles.has(other.id) && t.r.phoneFiles.has(k2.id));
  assert.ok(t.calls.some((c) => c[0] === 'drop' && c[1] === old.id), '디스크의 임시 파일도 지움');
});

test('P2-4 개수 상한은 그 묶음 안에서만 세요(다시 시도가 옛 파일에 막히지 않음), 옛 폰(묶음 없음)은 그 작업 전체로', async () => {
  const { t, put } = await fileKit();
  const { AI_FILES_PER_MESSAGE } = await import('../electron/aiFiles.mjs');
  const A = 'batchA'.padEnd(22, 'x');
  const B = 'batchB'.padEnd(22, 'x');
  for (let i = 0; i < AI_FILES_PER_MESSAGE; i += 1) t.r.phoneFiles.set(`old-${i}`, { key: 'claude:k1', from: PHONE, batch: A, size: 1, image: false, at: Date.now() });
  assert.equal((await put(Buffer.from('x'), 'k'.repeat(20), { batch: A })).error.code, 'too_big', '같은 묶음은 100개까지');
  assert.equal((await put(Buffer.from('x'), 'l'.repeat(20), { batch: B })).ok, true, '새 묶음은 옛 것을 지우고 받음');
  assert.equal([...t.r.phoneFiles.values()].filter((f) => f.batch === A).length, 0);
  for (let i = 0; i < AI_FILES_PER_MESSAGE; i += 1) t.r.phoneFiles.set(`o2-${i}`, { key: 'claude:k1', from: PHONE2, batch: '', size: 1, image: false, at: Date.now() });
  assert.equal((await put(Buffer.from('x'), 'm'.repeat(20))).error.code, 'too_big', '묶음 없는 옛 폰은 그 작업 전체로 셈');
});

test('P2-4 받아 두고 보내지 않은 파일은 30분 뒤 실제로 지워요(요청마다·타이머), 2분 멈춘 올리기도 버려요', async () => {
  const { t, put, piece, REMOTE_FILE_PART } = await fileKit();
  const f = (await put(Buffer.from('keep'), 'n'.repeat(20))).value;
  const sweep = t.timers.pending.find((x) => x.fn);
  assert.ok(sweep, '받아 둔 것이 있는 동안 치우는 타이머');
  // 타이머: 30분 지난 파일을 지우고(Mac 첨부 보관소의 임시 파일까지), 남은 것이 없으면 다시 걸지 않음
  t.r.phoneFiles.get(f.id).at -= 31 * 60e3;
  for (const d of t.r.doneUploads.values()) d.at -= 3 * 60e3;
  t.timers.pending.length = 0;
  sweep.fn();
  assert.equal(t.r.phoneFiles.size, 0);
  assert.ok(t.calls.some((c) => c[0] === 'drop' && c[1] === f.id));
  assert.equal(t.timers.pending.length, 0, '치울 것이 없으면 타이머를 다시 걸지 않음');
  // 요청마다: 멈춘 올리기·오래된 파일
  const big = Buffer.alloc(REMOTE_FILE_PART + 1, 1);
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'o'.repeat(20), 0))).ok, true);
  const g = (await put(Buffer.from('later'), 'p'.repeat(20))).value;
  for (const u of t.r.uploads.values()) u.at -= 3 * 60e3;
  t.r.phoneFiles.get(g.id).at -= 31 * 60e3;
  await t.ask('info', {});
  assert.equal(t.r.uploads.size, 0);
  assert.equal(t.r.phoneFiles.size, 0);
  assert.ok(t.calls.some((c) => c[0] === 'drop' && c[1] === g.id));
  // 로그아웃·계정 바뀜: 모두 비우고 타이머를 멈춤
  await put(Buffer.from('z'), 'q'.repeat(20));
  t.r.reset();
  assert.equal(t.r.phoneFiles.size + t.r.uploads.size + t.r.doneUploads.size, 0);
  assert.equal(t.r.sweepTimer, null);
});

test('P2-5 받아 두는 전체 크기 상한(200MB)을 넘으면 too_big, 이 Mac 에 없는 작업이면 첫 조각에서 거절', async () => {
  const { t, put, piece, REMOTE_FILE_PART } = await fileKit();
  const { PHONE_FILES_TOTAL } = await import('../electron/remoteAi.mjs');
  assert.equal(PHONE_FILES_TOTAL, 200 * 1024 * 1024);
  t.r.phoneFiles.set('big', { key: 'claude:k9', from: PHONE2, batch: '', size: PHONE_FILES_TOTAL - 10, image: false, at: Date.now() });
  const over = await put(Buffer.alloc(11, 1), 'r'.repeat(20));
  assert.equal(over.error.code, 'too_big');
  assert.match(over.error.message, /200MB/);
  assert.equal((await put(Buffer.alloc(10, 1), 's'.repeat(20))).ok, true, '딱 맞으면 받음');
  // 받는 중인 파일의 밝힌 크기도 셈
  t.r.phoneFiles.delete('big');
  t.r.phoneFiles.set('big2', { key: 'claude:k9', from: PHONE2, batch: '', size: PHONE_FILES_TOTAL - REMOTE_FILE_PART * 2, image: false, at: Date.now() });
  const twoParts = Buffer.alloc(REMOTE_FILE_PART + 1, 2);
  assert.equal(t.resultOf(await t.ask('solo.file', piece(twoParts, 't'.repeat(20), 0))).ok, true);
  assert.equal(t.resultOf(await t.ask('solo.file', piece(twoParts, 'u'.repeat(20), 0))).error.code, 'too_big');
  // 작업이 이 Mac 에 없으면(soloKnown) 첫 조각에서 거절하고 받지 않음
  t.deps.soloKnown = (key) => key === 'claude:k1';
  const nope = t.resultOf(await t.ask('solo.file', { ...piece(Buffer.from('x'), 'v'.repeat(20), 0), key: 'claude:zz' }));
  assert.equal(nope.error.code, 'bad_request');
  assert.equal(nope.error.message, '이 작업을 Mac에서 찾지 못했어요.');
  assert.equal(t.r.uploads.has(`${PHONE}|${'v'.repeat(20)}`), false);
});

test('참고1·참고3: 그 폰이 올린 번호만 보낼 수 있고, 동시에 받는 파일은 폰마다 4개', async () => {
  const { t, put, piece, REMOTE_FILE_PART } = await fileKit();
  const mine = (await put(Buffer.from('mine'), 'w'.repeat(20))).value;
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '남의 번호', files: [mine.id] }, { from: PHONE2 })).error.code, 'bad_request');
  assert.ok(t.r.phoneFiles.has(mine.id), '다른 폰의 거절은 내 파일을 건드리지 않음');
  const big = Buffer.alloc(REMOTE_FILE_PART + 1, 1);
  for (const c of 'ABCD') assert.equal(t.resultOf(await t.ask('solo.file', piece(big, c.repeat(20), 0))).ok, true);
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'E'.repeat(20), 0))).error.code, 'busy', '한 폰이 5개째');
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'F'.repeat(20), 0), { from: PHONE2 })).ok, true, '다른 폰은 따로 셈');
});

test('다시 검토 7: 그 폰의 받는 중 4개가 찬 채로 새 올리기가 오면 30초 넘게 조각이 오지 않은 올리기를 오래된 것부터 버려 자리를 내요', async () => {
  const { t, piece, REMOTE_FILE_PART } = await fileKit();
  const big = Buffer.alloc(REMOTE_FILE_PART + 1, 1);
  for (const c of 'ABCD') assert.equal(t.resultOf(await t.ask('solo.file', piece(big, c.repeat(20), 0))).ok, true);
  const slot = (c) => `${PHONE}|${c.repeat(20)}`;
  // 모두 방금 조각이 왔으면(살아 있는 올리기) 그대로 busy
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'E'.repeat(20), 0))).error.code, 'busy');
  assert.equal(t.r.uploads.size, 4);
  // 둘이 멈춤(31초·40초): 새 올리기 하나에 가장 오래된 하나만 버림
  t.r.uploads.get(slot('A')).at -= 40e3;
  t.r.uploads.get(slot('B')).at -= 31e3;
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'E'.repeat(20), 0))).ok, true);
  assert.deepEqual([...t.r.uploads.keys()].sort(), [slot('B'), slot('C'), slot('D'), slot('E')]);
  // 버린 올리기의 다음 조각은 받지 않음(폰은 그 파일을 다시 올림)
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'A'.repeat(20), 1))).error.code, 'bad_request');
  // 다른 폰의 멈춘 올리기는 건드리지 않음
  for (const c of 'WXYZ') assert.equal(t.resultOf(await t.ask('solo.file', piece(big, c.repeat(20), 0), { from: PHONE2 })).ok, true);
  for (const [k, u] of t.r.uploads) if (k.startsWith(`${PHONE2}|`)) u.at -= 60e3;
  t.r.uploads.get(slot('C')).at -= 10e3;
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'F'.repeat(20), 0))).ok, true, '그 폰의 B(31초)를 버리고 받음');
  assert.equal(t.resultOf(await t.ask('solo.file', piece(big, 'G'.repeat(20), 0))).error.code, 'busy', 'C(10초)·D·E·F 는 살아 있음');
  assert.equal([...t.r.uploads.keys()].filter((k) => k.startsWith(`${PHONE2}|`)).length, 4);
});

test('참고 D: 받는 중과 받아 둔 파일을 모두 합쳐 400개를 넘으면 too_big(모든 폰)', async () => {
  const { t, put, piece, REMOTE_FILE_PART } = await fileKit();
  const { PHONE_FILES_COUNT } = await import('../electron/remoteAi.mjs');
  assert.equal(PHONE_FILES_COUNT, 400);
  for (let i = 0; i < PHONE_FILES_COUNT - 1; i += 1) t.r.phoneFiles.set(`f-${i}`, { key: `claude:x${i}`, from: PHONE2, batch: '', size: 1, image: false, at: Date.now() });
  assert.equal(t.resultOf(await t.ask('solo.file', piece(Buffer.alloc(REMOTE_FILE_PART + 1, 1), 'H'.repeat(20), 0))).ok, true, '399개 + 받는 중 1개 = 400');
  const over = await put(Buffer.from('x'), 'I'.repeat(20));
  assert.equal(over.error.code, 'too_big');
  assert.equal(over.error.message, 'Mac에 받아 둔 파일이 너무 많아요(400개까지).');
  t.r.uploads.clear();
  assert.equal((await put(Buffer.from('x'), 'J'.repeat(20))).ok, true, '받는 중이 끝나면 다시 받음');
});

test('참고 C: 보내기가 Mac 에서 파일을 옮긴 뒤 실패하면 그 번호를 잊어, 같은 번호로 다시 보내면 bad_request(폰이 다시 올림)', async () => {
  const { t, put } = await fileKit();
  const A = 'batchC'.padEnd(22, 'x');
  const f1 = (await put(Buffer.from('one'), 'K'.repeat(20), { batch: A })).value;
  const f2 = (await put(Buffer.from('two'), 'L'.repeat(20), { batch: A })).value;
  const staged = new Set([f1.id, f2.id]);
  t.deps.soloFileStaged = (id) => staged.has(id);
  // 요청 폴더로 옮긴(commit) 뒤 보내기가 실패
  t.deps.soloSend = async (key, text, image, files) => { for (const id of files) staged.delete(id); throw Object.assign(new Error('지금은 보낼 수 없어요.'), { code: 'failed', remote: true }); };
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '봐 줘', files: [f1.id, f2.id] })).error.code, 'failed');
  assert.equal(t.r.phoneFiles.size, 0, '옮긴 번호는 잊고 크기 합에도 세지 않음');
  t.deps.soloSend = async (key, text, image, files) => { t.calls.push(['soloSend', key, text, files]); };
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '봐 줘', files: [f1.id, f2.id] })).error.code, 'bad_request');
  assert.equal(t.calls.filter((c) => c[0] === 'soloSend').length, 0, '첨부 없이 메시지만 가지 않음');
  // 옮기기 전에 실패(확인받지 않은 폴더 등)면 번호를 남겨 다시 올리지 않고 보냄(P2-4 그대로)
  const f3 = (await put(Buffer.from('three'), 'M'.repeat(20), { batch: A })).value;
  staged.add(f3.id);
  t.deps.soloSend = async () => { throw Object.assign(new Error('Mac에서 먼저 보내 주세요.'), { code: 'unconfirmed', remote: true }); };
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '봐 줘', files: [f3.id] })).error.code, 'unconfirmed');
  assert.ok(t.r.phoneFiles.has(f3.id));
});

test('P2-1: 로그아웃이 아닌 세션 만료(다른 곳 비밀번호 변경·계정 정지)에도 받아 둔 파일 크기와 Mac 이름을 잊어 다시 로그인한 계정의 첨부가 막히지 않아요', async () => {
  const { t, put } = await fileKit();
  const { PHONE_FILES_TOTAL } = await import('../electron/remoteAi.mjs');
  t.r.phoneFiles.set('old-account', { key: 'claude:k9', from: PHONE2, batch: '', size: PHONE_FILES_TOTAL - 1, image: false, at: Date.now() });
  assert.equal((await put(Buffer.alloc(10, 1), 'N'.repeat(20))).error.code, 'too_big');
  t.r.reset();
  assert.equal((await put(Buffer.alloc(10, 1), 'O'.repeat(20))).ok, true);
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const expire = main.slice(main.indexOf('async function expireSession('), main.indexOf("conn.on('unauthorized'"));
  assert.match(expire, /remoteAi\.reset\(\);\n\s+forgetMacLabel\(\);/);
  // 참고 C: 폰이 가리킨 번호가 이 작업의 보관소에 다 있어야 보냄(없으면 bad_request), 실패 때 옮긴 번호를 가리는 함수
  assert.match(main, /if \(!files\.every\(\(id\) => soloFiles\.staged\.get\(String\(id\)\)\?\.roomId === soloSlot\(key\)\)\) throw Object\.assign\(localError\(t\('main\.remoteAi\.couldntProcessRequest'\)\), \{ code: 'bad_request', remote: true \}\);/);
  assert.match(main, /soloFileStaged: \(id\) => soloFiles\.staged\.has\(String\(id\)\),/);
});

// 2026-12-20: 폰 채널의 내 AI 입력창도 여러 파일(room.file 조각 → 그 방의 첨부 보관소 aiFiles → room.ask files). solo 와 같은 한도·묶음·청소 규칙
async function roomFileKit({ withRoom = true } = {}) {
  const kit = await fileKit();
  const { t, piece } = kit;
  let seq = 0;
  const roomStaged = [];
  if (withRoom) {
    t.deps.roomFile = async (roomId, file) => { roomStaged.push([roomId, file.name]); return { id: `00000000-0000-4000-9000-${String((seq += 1)).padStart(12, '0')}`, name: file.name, size: file.bytes.length, image: file.bytes[0] === 0x89 }; };
    t.deps.roomFileDrop = (id) => t.calls.push(['roomDrop', id]);
    t.deps.roomFileReady = (roomId) => { t.calls.push(['roomReady', roomId]); if (roomId === 99) throw Object.assign(new Error('작업 공간을 먼저 열어 주세요.'), { code: 'no_workspace', remote: true }); };
  }
  t.deps.roomAsk = async (roomId, text, image, files) => { t.calls.push(['roomAsk', roomId, text, image ? 1 : 0, files]); };
  t.deps.aiConsents = async () => ({ grants: [...['private', 'files', 'images'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })), ...[3, 12, 99].map((roomId) => ({ provider: 'claude', version: 1, scope: 'workspace', roomId }))] });
  const roomPiece = (bytes, upload, part, extra = {}) => { const { key, ...rest } = piece(bytes, upload, part, extra); return { roomId: 3, ...rest, ...extra }; };
  const roomPut = async (bytes, upload, { from, batch, roomId } = {}) => {
    const parts = Math.ceil(bytes.length / kit.REMOTE_FILE_PART);
    let last;
    for (let part = 0; part < parts; part += 1) last = t.resultOf(await t.ask('room.file', roomPiece(bytes, upload, part, { ...(part === 0 && batch ? { batch } : {}), ...(roomId ? { roomId } : {}) }), { from }));
    return last;
  };
  return { ...kit, roomStaged, roomPiece, roomPut };
}

test('채널 내 AI 여러 파일(room.file): 조각을 받아 그 방의 보관소에 두고 room.ask 의 files 로 넣어요, info.attach.room 으로 알려요', async () => {
  const { t, roomStaged, roomPut, put, REMOTE_FILE_PART } = await roomFileKit();
  assert.ok(REMOTE_OPS.includes('room.file'));
  assert.equal(remoteAiScope('room.file', { roomId: 3 }), null, '조각에는 동의 확인이 없고(solo.file 과 같음) 보내기(room.ask)에서 봄');
  assert.equal(t.resultOf(await t.ask('info', {})).value.attach.room, true, '방에도 파일을 받는 Mac');
  const doc = Buffer.alloc(REMOTE_FILE_PART + 9, 4);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const a = (await roomPut(doc, 'R'.repeat(20))).value;
  const b = (await roomPut(png, 'S'.repeat(20))).value;
  assert.deepEqual(roomStaged, [[3, 'RRRR.bin'], [3, 'SSSS.bin']]);
  assert.equal(b.image, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'roomReady').map((c) => c[1]), [3, 3], '파일마다 첫 조각에서만 준비 확인');
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '정리해 줘', files: [a.id, b.id] })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'roomAsk'), [['roomAsk', 3, '정리해 줘', 0, [a.id, b.id]]]);
  assert.equal(t.r.phoneFiles.size, 0, '보낸 번호는 잊음');
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '또', files: [a.id] })).error.code, 'bad_request', '한 번 넣은 번호는 다시 못 씀');
  // 다른 방·다른 폰·작업에 올린 파일은 가리킬 수 없고, 방에 올린 파일을 작업에 쓸 수도 없음
  const c = (await roomPut(png, 'T'.repeat(20))).value;
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 12, text: '다른 방', files: [c.id] })).error.code, 'bad_request');
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '다른 폰', files: [c.id] }, { from: PHONE2 })).error.code, 'bad_request');
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '작업에', files: [c.id] })).error.code, 'bad_request');
  const s = (await put(Buffer.from('solo'), 'U'.repeat(20))).value;
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '작업 것', files: [s.id] })).error.code, 'bad_request');
  // 작업 키 'room:3' 과 방 3 은 섞이지 않음
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'room:3', text: 'x', files: [c.id] })).error.code, 'bad_request');
  assert.equal(t.calls.filter((x) => x[0] === 'roomAsk').length, 1, '거절한 요청은 실행부에 닿지 않음');
  // 그 폰이 그 방에 받아 두고 이번에 넣지 않은 파일은 보내면 지워요(방 보관소의 것으로)
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '글만' })).ok, true);
  assert.ok(t.calls.some((x) => x[0] === 'roomDrop' && x[1] === c.id));
  assert.ok(!t.calls.some((x) => x[0] === 'drop' && x[1] === c.id), '방 파일은 작업 보관소에서 지우지 않음');
  assert.ok(t.r.phoneFiles.has(s.id), '작업에 받아 둔 파일은 그대로');
  assert.ok(!t.lines.some((l) => l.includes('RRRR')), '앱 기록에 파일 이름 없음');
});

test('채널 내 AI 여러 파일: 동의(그림=images·그 밖=files)·준비 안 된 방은 첫 조각에서 거절·한도와 묶음은 solo 와 같음·실패 때 번호 처리', async () => {
  const { t, roomStaged, roomPut, roomPiece, REMOTE_FILE_PART } = await roomFileKit();
  const { AI_FILES_PER_MESSAGE, AI_FILE_MAX } = await import('../electron/aiFiles.mjs');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2]);
  const doc = (await roomPut(Buffer.from('doc'), 'a'.repeat(20))).value;
  const pic = (await roomPut(png, 'b'.repeat(20))).value;
  const grants = (extra) => async () => ({ grants: [{ provider: 'claude', version: 1, scope: 'workspace', roomId: 3 }, ...extra.map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null }))] });
  t.deps.aiConsents = grants(['images']);
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: 'x', files: [doc.id] })).error.code, 'consent_required', '그림이 아닌 파일은 files 동의');
  t.deps.aiConsents = grants(['files']);
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: 'x', files: [pic.id] })).error.code, 'consent_required', '그림 파일은 images 동의');
  t.deps.aiConsents = grants(['images']);
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: 'x', files: ['nope'] })).error.code, 'consent_required', '모르는 번호는 더 엄하게(파일로) 봄');
  assert.equal(t.calls.filter((c) => c[0] === 'roomAsk').length, 0);
  t.deps.aiConsents = grants(['files', 'images']);
  // 작업 공간이 없거나 준비되지 않은 방: 첫 조각에서 막혀 보관소에 아무것도 두지 않음
  const before = roomStaged.length;
  const nope = t.resultOf(await t.ask('room.file', roomPiece(Buffer.alloc(REMOTE_FILE_PART + 1, 1), 'c'.repeat(20), 0, { roomId: 99 })));
  assert.equal(nope.error.code, 'no_workspace');
  assert.equal(roomStaged.length, before);
  assert.equal(t.r.uploads.size, 0, '받는 중으로 두지 않음');
  // 한도: 파일 하나 크기·한 묶음 개수(같은 묶음 안에서 셈)·방 번호 모양
  assert.equal(t.resultOf(await t.ask('room.file', { roomId: 3, upload: 'd'.repeat(20), part: 0, parts: Math.ceil((AI_FILE_MAX + 1) / REMOTE_FILE_PART), size: AI_FILE_MAX + 1, data: '' })).error.code, 'too_big');
  assert.equal(t.resultOf(await t.ask('room.file', { roomId: 'x', upload: 'e'.repeat(20), part: 0, parts: 1, size: 1, data: 'AA' })).error.code, 'bad_request');
  const A = 'roomA'.padEnd(22, 'x');
  const B = 'roomB'.padEnd(22, 'x');
  for (let i = 0; i < AI_FILES_PER_MESSAGE; i += 1) t.r.phoneFiles.set(`r-${i}`, { key: 3, from: PHONE, batch: A, size: 1, image: false, at: Date.now() });
  assert.equal((await roomPut(Buffer.from('x'), 'f'.repeat(20), { batch: A })).error.code, 'too_big');
  assert.equal((await roomPut(Buffer.from('x'), 'g'.repeat(20), { batch: B })).ok, true, '새 묶음은 그 폰·그 방의 옛 묶음을 지우고 받음');
  assert.ok(t.calls.some((c) => c[0] === 'roomDrop' && c[1] === 'r-0'));
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: 'x', files: Array.from({ length: AI_FILES_PER_MESSAGE }, (_, i) => `r-${i}`), image: { name: 'a.png', data: png.toString('base64') } })).error.code, 'bad_request', '없는 번호');
  // 실패: 보관소가 이미 옮긴 번호만 잊고(다시 올리게), 옮기기 전 실패면 남겨 다시 올리지 않고 보냄
  const f1 = (await roomPut(Buffer.from('one'), 'h'.repeat(20), { batch: B })).value;
  const f2 = (await roomPut(Buffer.from('two'), 'i'.repeat(20), { batch: B })).value;
  const staged = new Set([f2.id]);
  t.deps.roomFileStaged = (id) => staged.has(id);
  t.deps.roomAsk = async () => { throw Object.assign(new Error('지금은 보낼 수 없어요.'), { code: 'failed', remote: true }); };
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: 'x', files: [f1.id, f2.id] })).error.code, 'failed');
  assert.ok(!t.r.phoneFiles.has(f1.id) && t.r.phoneFiles.has(f2.id));
  // 30분 지나면 방 보관소에서도 지움
  t.r.phoneFiles.get(f2.id).at -= 31 * 60e3;
  await t.ask('info', {});
  assert.ok(t.calls.some((c) => c[0] === 'roomDrop' && c[1] === f2.id));
});

test('채널 내 AI 옛 길: 옛 폰의 그림 한 장(image)은 그대로, 1.0.93 Mac(방 파일 실행부 없음)은 attach.room 없이 room.file 을 모름', async () => {
  const { t } = await roomFileKit();
  const img = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]).toString('base64');
  assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '그림만', image: { name: 'a.png', data: img } })).ok, true);
  assert.deepEqual(t.calls.filter((c) => c[0] === 'roomAsk').at(-1), ['roomAsk', 3, '그림만', 1, undefined], '옛 폰: files 인자 없이 예전 그대로');
  const old = await roomFileKit({ withRoom: false });
  const info = old.t.resultOf(await old.t.ask('info', {})).value;
  assert.equal(info.attach.count > 0, true, '작업에는 여러 파일');
  assert.equal(info.attach.room, undefined, '채널 내 AI 는 그림 한 장');
  assert.equal(old.t.resultOf(await old.t.ask('room.file', { roomId: 3, upload: 'j'.repeat(20), part: 0, parts: 1, size: 1, data: 'AA' })).error.code, 'bad_op');
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /askFromPhone\(roomId, body, attach = \(\) => null, askId = '', stopRepeats = null, \{ command = null, op = '', now = false \} = \{\}\) \{\n\s+this\.phoneAskReady\(roomId\);/);
});

// 검토 6a: 실제 AiFiles(방별 보관소) 하나로 Mac 쪽 방 파일 길을 돌려 봐요(main.mjs 가 쓰는 remoteRoomFiles 그대로)
test('채널 내 AI 파일(실제 보관소): 다른 방 번호·작업 공간 없는 방은 거절, 보내면 요청 폴더로 옮겨 비우고, 폰 파일은 Mac 화면 붙여 두기 상한에 세지 않아요', async () => {
  const { mkdtempSync, existsSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { createHash } = await import('node:crypto');
  const { AiFiles, AI_STAGED_MAX } = await import('../electron/aiFiles.mjs');
  const { remoteRoomFiles } = await import('../electron/remoteRoomFiles.mjs');
  const { REMOTE_FILE_PART } = await import('../core/remote.mjs');
  const root = mkdtempSync(join(tmpdir(), 'room-files-'));
  try {
    const files = new AiFiles(root);
    files.setScope('https://chat.test', 3);
    const asked = [];
    const ready = (roomId) => { if (roomId === 99) throw Object.assign(new Error('작업 공간을 먼저 열어 주세요.'), { code: 'no_workspace', remote: true }); };
    const rf = remoteRoomFiles({ files, ready, ask: (roomId, body, attach) => { asked.push([roomId, body, attach()]); }, image: () => [] });
    const t = setup();
    Object.assign(t.deps, rf, { roomAsk: (roomId, text, image, ids) => rf.roomAsk(roomId, text, image, ids) });
    t.deps.aiConsents = async () => ({ grants: [...['files', 'images'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })), ...[3, 12, 99].map((roomId) => ({ provider: 'claude', version: 1, scope: 'workspace', roomId }))] });
    const put = async (bytes, upload, roomId = 3) => t.resultOf(await t.ask('room.file', { roomId, upload, part: 0, parts: 1, size: bytes.length, data: bytes.toString('base64url'), name: `${upload.slice(0, 3)}.txt`, hash: createHash('sha256').update(bytes).digest('hex') }));
    const a = (await put(Buffer.from('alpha'), 'A'.repeat(20))).value;
    assert.equal(files.staged.get(a.id).roomId, 3);
    assert.equal(files.staged.get(a.id).phone, true, '폰 출처');
    // 작업 공간 없는 방: 첫 조각에서 거절, 보관소에 두지 않음
    const before = files.staged.size;
    assert.equal((await put(Buffer.alloc(REMOTE_FILE_PART), 'B'.repeat(20), 99)).error.code, 'no_workspace');
    assert.equal(files.staged.size, before);
    // 다른 방 번호: remoteAi 가 거절하고, Mac 실행부도 그 방 보관소에 없는 번호는 거절(bad_request)
    assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 12, text: 'x', files: [a.id] })).error.code, 'bad_request');
    assert.throws(() => rf.roomAsk(12, 'x', null, [a.id]), (e) => e.code === 'bad_request');
    assert.equal(asked.length, 0);
    // 보내면 그 요청의 폴더로 옮기고 보관소에서 비움
    assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: '봐 줘', files: [a.id] })).ok, true);
    assert.equal(asked.length, 1);
    const [roomId, body, attach] = asked[0];
    assert.deepEqual([roomId, body], [3, '봐 줘']);
    assert.equal(attach.saved.length, 1);
    assert.ok(existsSync(attach.saved[0].path));
    assert.ok(!files.staged.has(a.id), 'commit 뒤 붙여 둔 목록에서 빠짐');
    assert.equal(t.r.phoneFiles.size, 0);
    const only = (await put(Buffer.from('gamma'), 'D'.repeat(20))).value;
    assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: ' ', files: [only.id] })).ok, true, '글 없이 파일만');
    assert.deepEqual([asked[1][1], asked[1][2].saved.length], ['', 1]);
    assert.equal(t.resultOf(await t.ask('room.ask', { roomId: 3, text: ' ' })).error.code, 'bad_request');
    // 폰 파일은 Mac 화면 붙여 두기 상한(AI_STAGED_MAX)에 세지 않음: 폰 파일이 쌓여도 Mac 화면 [첨부]는 그대로
    for (let i = 0; i < 3; i += 1) files.stage(3, { name: `p${i}.txt`, bytes: Buffer.from('p'), phone: true });
    for (let i = 0; i < AI_STAGED_MAX; i += 1) files.stage(3, { name: `m${i}.txt`, bytes: Buffer.from('m') });
    assert.throws(() => files.stage(3, { name: 'over.txt', bytes: Buffer.from('m') }), 'Mac 화면 상한은 그대로');
    assert.ok(files.stage(3, { name: 'phone.txt', bytes: Buffer.from('p'), phone: true }).id, '폰 파일은 PHONE_FILES_COUNT 로 따로 셈');
    // 받아 둔 폰 파일 지우기·옮김 확인
    const b = (await put(Buffer.from('beta'), 'C'.repeat(20))).value;
    assert.equal(rf.roomFileStaged(b.id), true);
    rf.roomFileDrop(b.id);
    assert.equal(rf.roomFileStaged(b.id), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('일하는 중 지금 보내기(폰): info.steer 인 Mac 만 solo.send·room.ask 의 now 와 queue.steer 를 받아 끼워 넣고, 못 넣으면 대기열로. 옛 폰(now 없음)은 그대로', async () => {
  const t = setup();
  // 옛 Mac(실행부 없음): info 에 steer 가 없어 폰은 대기열만 써요. queue.steer 는 bad_op
  assert.equal(t.resultOf(await t.ask('info', {})).value.steer, undefined);
  assert.equal(t.resultOf(await t.ask('queue.steer', { key: 'claude:k1' })).error.code, 'bad_op');
  let accept = true;
  t.deps.steer = async (scope, text) => { t.calls.push(['steer', scope, text]); return accept ? { ok: true } : { ok: false, reason: 'busy' }; };
  t.deps.queueSteer = async (scope) => { t.calls.push(['queueSteer', scope]); return accept ? { ok: true } : { ok: false, reason: 'busy' }; };
  assert.equal(t.resultOf(await t.ask('info', {})).value.steer, true);
  t.calls.length = 0;
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '이것도', now: true })).value, { steered: true });
  assert.deepEqual(t.resultOf(await t.ask('room.ask', { roomId: 12, text: '이것도', now: true })).value, { steered: true });
  assert.deepEqual(t.calls, [['steer', 'claude:k1', '이것도'], ['steer', 12, '이것도']]); // 대기열(soloSend·roomAsk)로 가지 않음
  // 지금 하는 일이 받지 못하면(ACP·검토 등) 대기열로
  accept = false;
  t.calls.length = 0;
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '나중', now: true })).value, { queued: true });
  assert.deepEqual(t.calls, [['steer', 'claude:k1', '나중'], ['soloSend', 'claude:k1', '나중', 0]]);
  // 넣는 사이 Mac 의 로그인이 끝남(gone): 갔다고 하지 않고 대기열로도 보내지 않음. 같은 번호로 다시 보내면 처음처럼 받음
  const known = new Set(), was = t.deps.steer;
  t.deps.asks = { has: (_scope, id) => known.has(id), add: (_scope, id) => known.add(id) };
  for (const [op, where] of [['solo.send', { key: 'claude:k1' }], ['room.ask', { roomId: 12 }]]) {
    const again = { ...where, text: '못 간 말', now: true, askId: `ask-${op.replace('.', '-')}` };
    t.deps.steer = async () => ({ ok: true, gone: true });
    t.calls.length = 0;
    const r = t.resultOf(await t.ask(op, again));
    assert.deepEqual([r.ok, r.error.code, t.calls, known.has(again.askId)], [false, 'session_changed', [], false]);
    t.deps.steer = async () => ({ ok: true });
    assert.deepEqual(t.resultOf(await t.ask(op, again)).value, { steered: true });
  }
  t.deps.steer = was;
  delete t.deps.asks;
  // now 가 없거나(옛 폰·Enter) 그림이 붙으면 끼워 넣지 않음
  accept = true;
  t.calls.length = 0;
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '옛 폰' })).value, { queued: true });
  const img = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '그림', image: { name: 'a.png', data: img }, now: true })).value, { queued: true });
  assert.deepEqual(t.calls.map((c) => c[0]), ['soloSend', 'soloSend']);
  // 첫 대기 요청 지금 보내기
  t.calls.length = 0;
  assert.deepEqual(t.resultOf(await t.ask('queue.steer', { key: 'claude:k1' })).value, { steered: true });
  assert.deepEqual(t.resultOf(await t.ask('queue.steer', { roomId: 12 })).value, { steered: true });
  accept = false;
  assert.deepEqual(t.resultOf(await t.ask('queue.steer', { roomId: 12 })).value, { steered: false });
  assert.deepEqual(t.calls, [['queueSteer', 'claude:k1'], ['queueSteer', 12], ['queueSteer', 12]]);
  assert.equal(t.resultOf(await t.ask('queue.steer', { key: 'claude:k1', roomId: 12 })).error.code, 'bad_request');
  // 동의 범위: 홈 대화는 private, 채널은 workspace(동의 없는 방은 거절)
  assert.equal(remoteAiScope('queue.steer', { key: 'claude:k1' }), 'private');
  assert.equal(remoteAiScope('queue.steer', { roomId: 5 }), 'workspace');
  assert.equal(t.resultOf(await t.ask('queue.steer', { roomId: 5 })).error.code, 'consent_required');
  // 폰에 보내는 범위 상태에 지금 끼워 넣을 수 있는지
  assert.deepEqual(slimExtra({ steer: 'now' }, 9), { steer: 'now', at: 9 });
  assert.deepEqual(slimExtra({ tasks: [{ id: 'c1', kind: 'repeat', title: '배포를 확인해', state: 'running', at: 7, steps: [] }] }, 9).tasks, [{ id: 'c1', kind: 'repeat', title: '배포를 확인해', state: 'running', at: 7, steps: [] }]);
  assert.deepEqual(slimExtra({ steer: 'plan' }, 9), { steer: 'plan', at: 9 });
  assert.deepEqual(slimExtra({ steer: 'other' }, 9), {});
  // 지금 통로의 플랫폼(폰이 첫 대기 요청의 queueAi 와 견줘요). 통로가 닫혔으면 싣지 않아요
  assert.deepEqual(slimExtra({ steer: 'now', steerAi: 'codex' }, 9), { steer: 'now', steerAi: 'codex', at: 9 });
  assert.deepEqual(slimExtra({ steerAi: 'codex' }, 9), {});
});

test('대기 요청(폰): 수와 보류하지 않은 첫 요청을 지금 끼워 넣을 수 있는지만 보내고(하나면 글·첨부 없음), 바뀌면 queue 이벤트', async () => {
  assert.deepEqual(queueView([{ kind: 'chat', held: true, canSteer: true, text: '첫 요청' }, { kind: 'chat', canSteer: true }]), { queued: 2, held: 1, items: [{ text: '첫 요청', held: true }, { text: '' }], queueSteer: true });
  assert.deepEqual(queueView([{ kind: 'chat', files: ['a'] }]), { queued: 1 }); // 첨부가 있는 요청은 끼워 넣지 않음
  assert.deepEqual(queueView(null), { queued: 0 });
  const t = setup();
  await t.ask('solo.send', { key: 'claude:k1', text: '시작' }, { from: PHONE });
  t.r.live('claude:k1', { queue: [{ id: 'q1', kind: 'chat', text: 'SECRET-QUEUED', canSteer: true }] });
  const ev = t.events('queue').at(-1);
  assert.deepEqual([ev.to, ev.scope, ev.queued, ev.queueSteer], [PHONE, { kind: 'solo', key: 'claude:k1' }, 1, true]);
  assert.ok(!JSON.stringify(t.events('queue')).includes('SECRET-QUEUED'));
});

test('지금 보내기(폰) 마무리: 끼워 넣으면 그 폰이 받아 두고 쓰지 않은 파일을 지우고, 차례가 막 끝났으면(idle) 바로 보내며 idle 을 알리고, queue.steer 는 폰이 본 첫 요청 번호를 실어 보냄', async () => {
  const t = setup();
  let reply = { ok: true };
  t.deps.steer = async (scope, text) => { t.calls.push(['steer', scope, text]); return reply; };
  t.deps.queueSteer = async (scope, id) => { t.calls.push(['queueSteer', scope, id]); return id === 'gone' ? { ok: false, reason: 'changed' } : { ok: true }; };
  const dropped = [];
  t.deps.soloFileDrop = (id) => dropped.push(id);
  t.deps.roomFileDrop = (id) => dropped.push(id);
  const at = Date.now();
  for (const [id, key, from] of [['f-solo', 'claude:k1', PHONE], ['f-room', 12, PHONE], ['f-other', 'claude:k2', PHONE], ['f-else', 'claude:k1', 'other-phone']]) t.r.phoneFiles.set(id, { key, from, batch: 'b', size: 1, image: false, at });
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '이것도', now: true })).value, { steered: true });
  assert.deepEqual(t.resultOf(await t.ask('room.ask', { roomId: 12, text: '이것도', now: true })).value, { steered: true });
  // 그 폰이 그 작업에 받아 두고 쓰지 않은 파일만 지움(다른 작업·다른 폰의 것은 그대로)
  assert.deepEqual(dropped.sort(), ['f-room', 'f-solo']);
  assert.deepEqual([...t.r.phoneFiles.keys()].sort(), ['f-else', 'f-other']);
  // 끼워 넣으려는 사이 차례가 막 끝남(reason 'idle'): 바로 보내고(새 실행) idle 을 알려 폰이 "끝난 뒤 보낼게요"를 띄우지 않게
  reply = { ok: false, reason: 'idle' };
  t.calls.length = 0;
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '막 끝남', now: true })).value, { queued: true, idle: true });
  assert.deepEqual(t.resultOf(await t.ask('room.ask', { roomId: 12, text: '막 끝남', now: true })).value, { queued: true, idle: true });
  assert.deepEqual(t.calls.map((c) => c[0]), ['steer', 'soloSend', 'steer', 'roomAsk']);
  reply = { ok: false, reason: 'busy' }; // 지금 하는 일이 받지 못함: 대기열(idle 없음)
  assert.deepEqual(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '나중', now: true })).value, { queued: true });
  // queue.steer: 새 폰은 본 첫 요청 번호(id), 옛 폰은 없음('')
  t.calls.length = 0;
  assert.deepEqual(t.resultOf(await t.ask('queue.steer', { key: 'claude:k1', id: 'q1' })).value, { steered: true });
  assert.deepEqual(t.resultOf(await t.ask('queue.steer', { roomId: 12, id: 'gone' })).value, { steered: false, changed: true });
  assert.deepEqual(t.resultOf(await t.ask('queue.steer', { roomId: 12 })).value, { steered: true });
  assert.deepEqual(t.calls, [['queueSteer', 'claude:k1', 'q1'], ['queueSteer', 12, 'gone'], ['queueSteer', 12, '']]);
  for (const id of [5, '', 'x'.repeat(65)]) assert.equal(t.resultOf(await t.ask('queue.steer', { roomId: 12, id })).error.code, 'bad_request');
  // 대기 줄 모양에 첫 요청 번호(끼워 넣을 수 있을 때만)
  assert.deepEqual(queueView([{ id: 'h', kind: 'chat', held: true, canSteer: true }, { id: 'q2', kind: 'chat', canSteer: true }]), { queued: 2, held: 1, items: [{ id: 'h', text: '', held: true }, { id: 'q2', text: '' }], queueId: 'q2', queueSteer: true, queueNext: 'q2' });
  const two = queueView([{ id: 'a', kind: 'chat', text: `첫 줄\n${'글'.repeat(100)}`, files: [{ name: 'SECRET.txt' }] }, { id: 'b', kind: 'handoff', text: '넘김' }]);
  assert.deepEqual(two.items, [{ id: 'a', text: `첫 줄 ${'글'.repeat(76)}`, files: 1 }, { text: '넘김' }], '둘 이상이면 무엇인지 알 만큼만(첨부는 수만), 취소할 수 없는 것은 번호 없이');
  assert.deepEqual(queueView([{ id: 'q3', kind: 'chat' }]), { queued: 1, queueId: 'q3' });
  assert.deepEqual(queueView([{ id: 'x', kind: 'polish' }, { id: 'h', kind: 'chat', held: true }]), { queued: 2, held: 1, items: [{ text: '' }, { id: 'h', text: '', held: true }], queueId: 'h' }, '보류한 요청도 취소할 수 있음');
  assert.deepEqual(queueView([{ id: 'h', kind: 'chat', held: true, text: '고쳐 줘' }]), { queued: 1, held: 1, items: [{ id: 'h', text: '고쳐 줘', held: true }], queueId: 'h' }, '하나여도 무엇을 보낼지 보이게');
  // 첫 요청을 받을 플랫폼(steerAi)도 실어요: 폰이 Mac 대기 줄과 같은 steerFits 로 지금 통로와 견줘요
  assert.deepEqual(queueView([{ id: 'q4', kind: 'chat', canSteer: true, steerAi: 'claude', text: 'SECRET' }]), { queued: 1, queueId: 'q4', queueSteer: true, queueNext: 'q4', queueAi: 'claude' });
});

test('remoteSteerDeps(main.mjs 의 폰 지금 보내기 실행부): 숫자 범위는 채널·글은 홈 대화로 나누고, 첫 대기 요청은 보류·종류·canSteer·폰이 본 번호를 확인해 넣음(빨리 두 번 눌러도 다음 요청은 넣지 않음)', async () => {
  const calls = [];
  const queues = new Map();
  const orchestrator = {
    steer: async (k, b) => { calls.push(['room', k, b]); return { ok: true }; },
    solo: { steer: async (k, b) => { calls.push(['solo', k, b]); return { ok: true }; } },
    live: { queue: (k) => queues.get(k) || [] },
    queueAction: async (k, id, action) => {
      calls.push(['queue', k, id, action]);
      queues.set(k, queues.get(k).filter((q) => q.id !== id)); // 받아들이면 대기열에서 빠짐
      return { ok: true };
    },
  };
  let signedIn = true;
  const d = remoteSteerDeps({ orchestrator, roomNo: (v) => v, soloNo: (v) => `S:${v}`, needUser: () => { if (!signedIn) throw new Error('signin'); }, body: (text) => text.trim() });
  assert.deepEqual(await d.steer(7, ' 글 '), { ok: true });
  assert.deepEqual(await d.steer('claude:k1', '말'), { ok: true });
  assert.deepEqual(calls.splice(0), [['room', 7, '글'], ['solo', 'S:claude:k1', '말']]);
  // 첫 요청 고르기: 보류한 것·입력칸 요청이 아닌 것(job)은 건너뜀
  queues.set(7, [{ id: 'h', kind: 'chat', held: true, canSteer: true }, { id: 'j', kind: 'job' }, { id: 'a', kind: 'chat', canSteer: true }, { id: 'b', kind: 'chat', canSteer: true }]);
  // 폰에서 빨리 두 번: 둘 다 처음 본 번호 'a' 를 실어 보냄 → 둘째는 그사이 첫 요청이 'b' 로 바뀌어 넣지 않음
  assert.deepEqual(await d.queueSteer(7, 'a'), { ok: true });
  assert.deepEqual(await d.queueSteer(7, 'a'), { ok: false, reason: 'changed' });
  assert.deepEqual(calls.splice(0), [['queue', 7, 'a', 'steer']]);
  // 옛 폰(번호 없음)은 지금의 첫 요청
  assert.deepEqual(await d.queueSteer(7), { ok: true });
  assert.deepEqual(calls.splice(0), [['queue', 7, 'b', 'steer']]);
  // 첫 요청이 끼워 넣을 수 없는 것(첨부 등, canSteer 없음)이면 넣지 않음. 대기열이 비었으면 busy(번호가 있으면 changed)
  queues.set('S:claude:k1', [{ id: 'f', kind: 'chat' }]);
  assert.deepEqual(await d.queueSteer('claude:k1'), { ok: false, reason: 'busy' });
  assert.deepEqual(await d.queueSteer('claude:k1', 'f'), { ok: false, reason: 'busy' });
  assert.deepEqual(await d.queueSteer(9), { ok: false, reason: 'busy' });
  assert.deepEqual(await d.queueSteer(9, 'z'), { ok: false, reason: 'changed' });
  assert.deepEqual(calls, []);
  signedIn = false;
  await assert.rejects(() => d.queueSteer(7), /signin/);
  await assert.rejects(async () => d.steer(7, '글'), /signin/);
});


test('turn.undo: 홈 대화·채널의 답 하나를 Mac 의 되돌리기로, 막히면 까닭과 코드를 그대로, 옛 Mac(의존 없음)은 bad_op', async () => {
  const t = setup();
  t.deps.undoTurn = async (scope, id) => { t.calls.push(['undoTurn', scope, id]); if (id === 'changed') throw Object.assign(new Error('cart.js 를 그 뒤에 고쳤어요.'), { local: true, code: 'undo_conflict' }); return { count: 2 }; };
  assert.deepEqual(t.resultOf(await t.ask('turn.undo', { key: 'claude:k1', entryId: 'e1' })).value, { count: 2 });
  assert.deepEqual(t.resultOf(await t.ask('turn.undo', { roomId: 12, entryId: 'e2' })).value, { count: 2 });
  assert.deepEqual(t.calls.filter((c) => c[0] === 'undoTurn'), [['undoTurn', 'claude:k1', 'e1'], ['undoTurn', 12, 'e2']]);
  const bad = t.resultOf(await t.ask('turn.undo', { key: 'claude:k1', entryId: 'changed' })).error;
  assert.deepEqual([bad.code, bad.message], ['undo_conflict', 'cart.js 를 그 뒤에 고쳤어요.']);
  const before = t.calls.length;
  for (const entryId of [undefined, '', '../x', { id: 1 }]) assert.equal(t.resultOf(await t.ask('turn.undo', { key: 'claude:k1', entryId })).ok, false);
  assert.equal(t.resultOf(await t.ask('turn.undo', { key: 'claude:k1', roomId: 12, entryId: 'e1' })).ok, false, '범위는 하나만');
  assert.equal(t.calls.length, before, '모양이 틀리면 실행부에 닿지 않음');
  delete t.deps.undoTurn;
  assert.equal(t.resultOf(await t.ask('turn.undo', { key: 'claude:k1', entryId: 'e1' })).error.code, 'bad_op');
});

test('기록 줄의 되돌리기 값: 파일 수와 상태만(이름·보관 번호는 보내지 않음), 되돌릴 것이 없으면 칸이 없음', () => {
  const row = (undo) => slimEntry({ id: 'a', type: 'ai', text: '답', undo });
  assert.deepEqual(row({ id: 'u1', version: 2, files: ['a.js', 'b.js'], skipped: ['big.bin'] }).undo, { n: 2, kept: [], skipped: 1 });
  assert.deepEqual(row({ id: 'u1', files: ['a.js'], done: true }).undo, { n: 1, kept: [], done: true, legacy: true });
  assert.equal(row({ id: 'u1', version: 2, files: [] }).undo, undefined);
  assert.equal(row(undefined).undo, undefined);
  assert.doesNotMatch(JSON.stringify(row({ id: 'u1', version: 2, files: ['a.js'], paths: ['/w/a.js'] })), /u1|a\.js|\/w/);
});

test('solo.manage: 폰이 줄 선 요청(held)을 말하고 물었는지를 Mac 이 앎(말하지 않았으면 묻지 않고 버리지 않음)', async () => {
  const t = setup(), told = [];
  t.deps.soloManage = async (...a) => { told.push(a[6]); return { total: 1, done: 1, ok: 1 }; };
  for (const more of [{ held: true }, {}, { held: 'yes' }]) await t.ask('solo.manage', { action: 'archive', key: 'claude:k1', ...more });
  assert.deepEqual(told, [true, false, false]);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(action === 'delete' && !held && orchestrator\.solo\.heldOf\(k\)\) throw localError\(sessionBusy\(\{ waiting: 1 \}\)/, '보관은 입력칸으로 돌아가 묻지 않음. 일하는 중이라고만 말한 것도 거절');
  assert.equal(slimRow({ key: 'claude:k1', held: 1 }).held, 1);
  assert.equal('held' in slimRow({ key: 'claude:k1' }), false);
});

test('queue.send: 폰이 본 보류된 요청 하나만 보내고, 보내기와 같은 동의를 받음. 옛 Mac(의존 없음)은 bad_op', async () => {
  const t = setup();
  t.deps.queueSend = async (scope, id) => { t.calls.push(['queueSend', scope, id]); return id === 'off' ? { ok: false, reason: 'consent' } : { ok: id === 'h1' }; };
  assert.deepEqual(t.resultOf(await t.ask('queue.send', { key: 'claude:k1', id: 'h1' })).value, { sent: true });
  assert.deepEqual(t.resultOf(await t.ask('queue.send', { roomId: 12, id: 'gone' })).value, { sent: false });
  assert.equal(t.resultOf(await t.ask('queue.send', { roomId: 12, id: 'off' })).error.code, 'consent_required');
  assert.deepEqual([remoteAiScope('queue.send', { key: 'claude:k1' }), remoteAiScope('queue.send', { roomId: 5 })], ['private', 'workspace']);
  assert.equal(t.resultOf(await t.ask('queue.send', { roomId: 5, id: 'h1' })).error.code, 'consent_required');
  const n = t.calls.length;
  for (const a of [{ key: 'claude:k1' }, { key: 'claude:k1', id: '' }, { key: 'claude:k1', id: 'x'.repeat(65) }, { key: 'claude:k1', roomId: 12, id: 'h1' }]) assert.equal(t.resultOf(await t.ask('queue.send', a)).ok, false);
  assert.equal(t.calls.length, n);
  delete t.deps.queueSend;
  assert.equal(t.resultOf(await t.ask('queue.send', { key: 'claude:k1', id: 'h1' })).error.code, 'bad_op');
});

test('queue.send: 보류된 요청에 붙인 것의 동의도 폰에 알려 묻게 하고, 받지 않았으면 보내지 않음', async () => {
  const t = setup();
  const items = { pic: [{ image: true }], both: [{ image: true }, { image: false }], none: [] };
  const deps = remoteSteerDeps({ orchestrator: { waiting: new Map([[12, Object.entries(items).map(([id, files]) => ({ id, kind: 'chat', held: true, files }))]]) }, roomNo: (v) => v, soloNo: (v) => v, needUser() {}, body: (x) => x });
  t.deps.queueKinds = deps.queueKinds;
  t.deps.queueSend = async (scope, id) => { t.calls.push(['queueSend', scope, id]); return { ok: true }; };
  const look = async (id) => t.resultOf(await t.ask('consent.preflight', { op: 'queue.send', roomId: 12, id })).value;
  assert.deepEqual([await look('pic'), await look('both'), await look('none'), await look('없음'), await look(undefined)],
    [{ provider: 'claude', kinds: ['images'] }, { provider: 'claude', kinds: ['images', 'files'] }, { provider: 'claude' }, { provider: 'claude' }, { provider: 'claude' }]);
  const send = async (id) => t.resultOf(await t.ask('queue.send', { roomId: 12, id }));
  assert.deepEqual([(await send('pic')).value, (await send('both')).error?.code, (await send('none')).value], [{ sent: true }, 'consent_required', { sent: true }], '파일 동의는 받은 적이 없음');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'queueSend').map((c) => c[2]), ['pic', 'none']);
});

test('queue.cancel: 폰이 본 대기 요청 하나만 취소하고 쓴 글을 돌려줌, 옛 Mac(의존 없음)은 bad_op', async () => {
  const t = setup();
  t.deps.queueCancel = async (scope, id) => { t.calls.push(['queueCancel', scope, id]); return id === 'gone' ? null : { text: '장바구니도 봐 줘', batch: 'b1', askId: 'ask-0001' }; };
  assert.deepEqual(t.resultOf(await t.ask('queue.cancel', { key: 'claude:k1', id: 'q1' })).value, { cancelled: true, text: '장바구니도 봐 줘', askId: 'ask-0001' });
  assert.deepEqual(t.resultOf(await t.ask('queue.cancel', { roomId: 12, id: 'gone' })).value, { cancelled: false });
  const n = t.calls.length;
  for (const a of [{ key: 'claude:k1' }, { key: 'claude:k1', id: '' }, { key: 'claude:k1', id: 'x'.repeat(65) }, { key: 'claude:k1', roomId: 1, id: 'q1' }]) assert.equal(t.resultOf(await t.ask('queue.cancel', a)).ok, false);
  assert.equal(t.calls.length, n);
  delete t.deps.queueCancel;
  assert.equal(t.resultOf(await t.ask('queue.cancel', { key: 'claude:k1', id: 'q1' })).error.code, 'bad_op');
  // Mac 대기 줄의 [취소]와 같은 길. 그사이 시작한 요청(줄에 없음)은 건드리지 않음
  const acts = [];
  const orchestrator = { live: { queue: () => [{ id: 'q1', kind: 'chat', files: ['a'] }] }, queueAction: (k, id, action) => { acts.push([k, id, action]); return { text: '글', batch: 'b1' }; } };
  const d = remoteSteerDeps({ orchestrator, roomNo: (v) => v, soloNo: (v) => v, needUser() {}, body: (x) => x });
  assert.deepEqual(await d.queueCancel('claude:k1', 'q1'), { text: '글', batch: 'b1' });
  assert.equal(await d.queueCancel(7, 'q9'), null);
  assert.deepEqual(acts, [['claude:k1', 'q1', 'cancel']]);
});

test('queue.cancel: 붙인 파일은 Mac 에 둔 채 번호로 돌려줘, 새 파일을 더 올리거나 다른 말을 보내도 남아 있고 그 폰이 그대로 다시 보냄. 옛 폰의 것은 30분 뒤 지움', async () => {
  const { createHash } = await import('node:crypto');
  const t = setup(); const dropped = []; const sent = []; let clock = Date.now(); t.r.now = () => clock;
  Object.assign(t.deps, {
    queueCancel: async () => ({ text: '', batch: 'b1', ids: [{ id: 'f1' }, { id: 'f2' }] }),
    queueFiles: (scope, out) => out.ids.map(({ id }, i) => ({ id, name: `${id}.txt`, size: 3, mime: 'text/plain', image: !i, path: '/Users/me/secret' })),
    soloFile: async (_key, f) => ({ id: 'f3', name: f.name, size: f.bytes.length, image: false }), soloFileDrop: (id) => dropped.push(id),
    soloSend: async (_key, text, _image, files) => { sent.push([text, files]); },
  });
  const cancel = async () => t.resultOf(await t.ask('queue.cancel', { key: 'claude:k1', id: 'q1' })).value;
  assert.deepEqual(await cancel(), { cancelled: true, text: '', files: [{ id: 'f1', name: 'f1.txt', size: 3, image: true }, { id: 'f2', name: 'f2.txt', size: 3, image: false }] });
  const other = t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '글', files: ['f1'] }, { from: PHONE2 }));
  assert.equal(other.error.code, 'bad_request', '다른 폰은 쓰지 못함');
  const more = t.resultOf(await t.ask('solo.file', { key: 'claude:k1', upload: 'a'.repeat(16), batch: 'b'.repeat(16), name: 'c.txt', part: 0, parts: 1, size: 1, data: 'AA', hash: createHash('sha256').update(Buffer.from([0])).digest('hex') }));
  assert.deepEqual([more.value.id, dropped], ['f3', []]);
  t.deps.aiConsents = async () => ({ grants: ['private', 'images', 'files'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })) });
  assert.equal(t.resultOf(await t.ask('solo.send', { key: 'claude:k1', text: '글', files: ['f1', 'f3'] })).ok, true);
  assert.deepEqual([sent, dropped], [[['글', ['f1', 'f3']]], []], '이번에 넣지 않은 것도 그 폰의 입력칸에 있을 수 있어 둠');
  await cancel(); clock += 31 * 60e3; await t.ask('info');
  await t.ask('solo.file', { key: 'claude:k1', upload: 'c'.repeat(16), part: 0, parts: 2, size: 1, data: '' });
  assert.deepEqual(dropped.sort(), ['f1', 'f2']);
});

test('queue.cancel keep(새 폰): 다른 말을 보내거나 하루가 지나거나 Mac 을 다시 켜도 그 번호로 보내고, 폰이 빼면 그때 지움', async () => {
  const t = setup(); const dropped = []; const sent = []; const kept = new Map(); let clock = Date.now(); t.r.now = () => clock;
  Object.assign(t.deps, {
    queueCancel: async () => ({ text: '', batch: 'b1', ids: [{ id: 'f1' }, { id: 'f2' }] }),
    queueFiles: (scope, out, phone) => out.ids.map(({ id }) => { kept.set(id, { key: scope, from: phone, size: 90e6, image: false }); return { id, name: `${id}.txt`, size: 90e6, image: false }; }),
    phoneKept: (id) => kept.get(id) || null, soloFileDrop: (id) => { kept.delete(id); dropped.push(id); },
    soloFile: async (_key, f) => ({ id: 'n1', name: f.name, size: f.bytes.length, image: false }),
    soloSend: async (_key, text, _image, files) => { sent.push([text, files || []]); for (const id of files || []) kept.delete(id); },
    aiConsents: async () => ({ grants: ['private', 'images', 'files'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })) }),
  });
  const ask = async (op, a, o) => t.resultOf(await t.ask(op, { key: 'claude:k1', ...a }, o));
  assert.equal((await ask('queue.cancel', { id: 'q1', keep: true })).value.files.length, 2);
  await ask('solo.send', { text: '다른 말' });
  clock += 24 * 3600e3; await t.ask('solo.file', { key: 'claude:k1', upload: 'c'.repeat(16), part: 0, parts: 2, size: 1, data: '' }, { at: clock }); // 파일 요청마다 오래된 것을 치움
  clock = Date.now(); t.sent.length = 0;
  const { createHash } = await import('node:crypto');
  const more = await ask('solo.file', { upload: 'a'.repeat(16), batch: 'b'.repeat(16), name: 'c.txt', part: 0, parts: 1, size: 1, data: 'AA', hash: createHash('sha256').update(Buffer.from([0])).digest('hex') });
  assert.deepEqual([more.value?.id, dropped], ['n1', []], '올릴 수 있는 양에는 세지 않음(이미 이 Mac 에 있던 것)');
  t.r.reset(); // Mac 을 다시 켬
  for (const [a, o] of [[{ text: '훔침', files: ['f1'] }, { from: PHONE2 }], [{ key: 'claude:k2', text: '다른 작업', files: ['f1'] }]]) assert.equal((await ask('solo.send', a, o)).error.code, 'bad_request');
  assert.equal((await ask('file.drop', { ids: ['f2'] }, { from: PHONE2 })).value.dropped, 0, '다른 폰은 지우지 못함');
  assert.equal((await ask('solo.send', { text: '이제 보냄', files: ['f1'] })).ok, true);
  assert.deepEqual([sent, dropped], [[['다른 말', []], ['이제 보냄', ['f1']]], []]);
  assert.equal((await ask('file.drop', { ids: ['f1', 'f2', '없음', 3] })).value.dropped, 1);
  assert.deepEqual(dropped, ['f2']);
  assert.equal((await ask('file.drop', { ids: 'f1' })).error.code, 'bad_request');
});

test('workspace exposes every supported chat platform to the phone', () => {
  const platforms = ['unknown', ...CHAT_PLATFORM_IDS].map((id) => ({ id, ok: true }));
  assert.deepEqual(publicWorkspace({ has: true, platforms }).platforms.map((p) => p.id), CHAT_PLATFORM_IDS);
});

test('승인: 부른 사람이 쓴 글을 폰에 다 실을 수 없으면 폰에서 답하지 못해요(본 글만 승인)', async () => {
  const at = (id, said) => ({ ...BASH, id, roomId: 50, kind: 'svcRun', tool: 'x', detail: '할 일', svcBot: { botId: 3, botName: 'CI 지킴이', runId: 9 }, said: { who: '이도윤', ...said } });
  const t = setup({ approvals: [at(40, { text: '가'.repeat(20000) }), at(41, { text: '가'.repeat(20001) }), at(42, { text: '짧게', cut: true })] });
  const items = t.resultOf(await t.ask('approval.list', {})).value.items;
  assert.deepEqual(items.map((x) => [x.canRespond, x.macOnly, x.said.text.length]), [[true, undefined, 20000], [false, 'long', 20001], [false, 'long', 2]]);
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 41, answer: 'once', shows: 'parts' })).error.code, 'mac_only');
  assert.equal(t.resultOf(await t.ask('approval.respond', { id: 40, answer: 'once', shows: 'parts' })).ok, true);
});

test('그 대화의 모델·승인 방식이 바뀌면 보고 있는 폰에만 알림(값은 싣지 않음)', async () => {
  const t = setup();
  await t.ask('solo.watch', { key: 'claude:k1' });
  await t.ask('room.watch', { roomId: 1 }, { from: PHONE2 });
  t.r.optionsChanged('claude:k1');
  t.r.optionsChanged('claude:k2');
  t.r.optionsChanged(1);
  assert.deepEqual(t.events('options').map(({ to, scope }) => [to, scope]), [[PHONE, { kind: 'solo', key: 'claude:k1' }], [PHONE2, { kind: 'room', roomId: 1 }]]);
  t.prefs.remoteAi = false;
  t.r.optionsChanged(1);
  assert.equal(t.events('options').length, 2);
});

test('작업 공간 기록을 이 Mac 이 읽지 못하면 폰에 빈 기록이 아니라 까닭을 보내요(폰은 [다시 시도]를 보임)', async () => {
  const { localError } = await import('../electron/localError.mjs');
  const x = setup();
  x.deps.roomLog = async () => { throw localError('이전 기록을 읽지 못했어요.'); };
  const got = x.resultOf(await x.ask('room.log', { roomId: 3 }));
  assert.deepEqual([got.ok, got.error.message], [false, '이전 기록을 읽지 못했어요.']);
});

test('폰의 승인(agree): 물음의 표는 모양이 맞을 때만 실행부에 넘기고, "폰에서도 승인 받기"를 끈 Mac 은 표를 받지도 묻지도 않아요', async () => {
  const mark = 'a'.repeat(64);
  const got = [];
  const ask = (...a) => { got.push(a); if (a.at(-1) !== mark) throw Object.assign(new Error('Mac 에서 먼저'), { code: 'confirm_needed', local: true, key: 'notes.local.solo.sendOnMacFirst', params: { ask: 'folder', mark, name: 'work' } }); };
  const info = async () => ({ device: 'M', ais: [], folders: [], defaultFolder: '', askFolders: ['/work/new'] });
  const deps = { soloSend: async (...a) => { ask('send', ...a); }, roomAsk: async (...a) => { ask('room', ...a); }, soloFork: async (...a) => { ask('fork', ...a); return 'claude:f1'; }, soloStart: async (...a) => { ask('start', ...a); return 'claude:n1'; }, reviewFolder: async (...a) => { ask('review', ...a); }, review: async () => ({ folders: [], git: false, none: true }) };
  const ops = [['solo.send', { key: 'claude:k1', text: '이어서' }], ['room.ask', { roomId: 1, text: '이어서' }], ['solo.fork', { key: 'claude:k1' }], ['solo.start', { ai: 'claude', folder: '/work/new' }], ['review.list', { key: 'claude:k1', scope: 'uncommitted', ask: true }]];
  const on = setup({ info });
  Object.assign(on.deps, deps);
  for (const [op, args] of ops) {
    const no = on.resultOf(await on.ask(op, args));
    assert.deepEqual([no.ok, no.error?.code, no.error?.params], [false, 'confirm_needed', { ask: 'folder', mark, name: 'work' }], op);
    for (const bad of ['x', 5, `${mark}0`]) assert.equal(on.resultOf(await on.ask(op, { ...args, agree: bad })).ok, false, `${op} ${bad}`);
    assert.equal(on.resultOf(await on.ask(op, { ...args, agree: mark })).ok, true, op);
  }
  assert.deepEqual(got.filter((x) => x[0] === 'send').at(-1), ['send', 'claude:k1', '이어서', null, [], '', mark]);
  assert.deepEqual(got.filter((x) => x[0] === 'room').at(-1), ['room', 1, '이어서', null, [], '', false, mark]);
  assert.deepEqual(on.resultOf(await on.ask('info')).value.askFolders, ['/work/new']);
  const off = setup({ info, prefs: { remoteAi: true, remoteApprovals: false } });
  Object.assign(off.deps, deps);
  for (const [op, args] of ops.slice(0, 4)) {
    const no = off.resultOf(await off.ask(op, { ...args, agree: mark }));
    assert.deepEqual([no.ok, no.error.code, no.error.params, no.error.key], [false, 'unconfirmed', undefined, 'notes.local.solo.sendOnMacFirst'], op);
  }
  assert.equal(off.resultOf(await off.ask('review.list', ops[4][1])).value.none, true, '변경 사항은 묻지 않고 까닭만');
  assert.equal(off.resultOf(await off.ask('info')).value.askFolders, undefined);
});

// ---------- 한 일의 나머지(turn.part·turn.entry, docs/remote-ai.md): 폰이 펼치거나 [전체 보기]를 누를 때만 받아요

/** 쪽을 모두 받아 이은 값과 쪽마다의 잠근 크기 */
async function readDoc(t, op, args) {
  const first = t.resultOf(await t.ask(op, args));
  if (!first.ok) return { error: first.error };
  const sizes = [t.sent.at(-1).body.length];
  let doc = first.value.data;
  for (let page = 1; page < first.value.pages; page++) {
    const r = t.resultOf(await t.ask(op, { ...args, page }));
    assert.equal(r.value.rev, first.value.rev, '같은 값이면 쪽마다 같은 rev');
    sizes.push(t.sent.at(-1).body.length);
    doc += r.value.data;
  }
  return { value: JSON.parse(doc), pages: first.value.pages, sizes };
}

test('turn.* 는 읽기 전용 새 요청(옛 Mac 은 bad_op 로 답해 폰이 지금처럼 "Mac에서 볼 수 있어요")', () => {
  assert.ok(REMOTE_OPS.includes('turn.part') && REMOTE_OPS.includes('turn.entry'));
});

test('docPages: 쪽의 JSON 바이트가 한도를 넘지 않고, 이으면 원래 글(한글·따옴표·제어 문자·이모지는 가르지 않음)', () => {
  const value = { text: `가"\\\n\u0001${'😀'.repeat(300)}${'나'.repeat(2000)}`, list: Array.from({ length: 50 }, (_, i) => ({ i, s: 'a"b'.repeat(i) })) };
  const { pages, rev } = docPages(value, 1000);
  assert.ok(pages.length > 5);
  for (const pg of pages) assert.ok(Buffer.byteLength(JSON.stringify(pg)) <= 1000, `${Buffer.byteLength(JSON.stringify(pg))}`);
  assert.deepEqual(JSON.parse(pages.join('')), value);
  assert.ok(pages.every((pg) => !/^[\udc00-\udfff]/.test(pg) && !/[\ud800-\udbff]$/.test(pg)), '이모지 한 글자를 두 쪽에 가르지 않음');
  assert.equal(docPages(value, 1000).rev, rev, '같은 값이면 같은 rev');
  assert.notEqual(docPages({ ...value, i: 1 }, 1000).rev, rev);
});

test('줄인 기록 줄의 more·refs·detail·작은 diff: 폰이 나머지를 받을 수 있는지 알려요', () => {
  const long = slimEntry({ id: 'a', type: 'ai', text: '가'.repeat(30), parts: [] }, 10);
  assert.deepEqual([long.cut, long.more], [true, true], '잘린 답은 more');
  assert.equal(slimEntry({ id: 'b', type: 'ai', text: '짧음' }).more, undefined, '다 보낸 줄은 more 없음(옛 폰도 같음)');
  const refs = slimEntry({ id: 'c', type: 'ai', text: '답', refs: [{ kind: 'url', text: 'https://a.dev/x' }, { kind: 'file', text: 'src/a.js' }, { kind: 'secret', text: 'x' }, { kind: 'search', text: '' }, ...Array.from({ length: 40 }, (_, i) => ({ kind: 'search', text: `말 ${i}` }))] }).refs;
  assert.equal(refs.length, 30);
  assert.deepEqual(refs.slice(0, 3), [{ kind: 'url', text: 'https://a.dev/x' }, { kind: 'file', text: 'src/a.js' }, { kind: 'search', text: '말 0' }]);
  const bad = slimEntry({ id: 'd', type: 'error', text: '실패했어요', detail: `${'앞'.repeat(5000)}끝` });
  assert.ok(bad.detail.endsWith('끝') && bad.detail.length === 4000, '실패의 자세한 글은 끝부분 4000자');
  assert.equal(slimEntry({ id: 'e', type: 'error', stopped: true, text: '멈춤', detail: 'x' }).detail, undefined, '내가 멈춘 줄은 자세히 없음');
  assert.equal(slimEntry({ id: 'f', type: 'me', text: '말', refs: [{ kind: 'url', text: 'https://a.dev' }] }).refs, undefined);
  // diff: 8KB 까지는 바로, 넘거나 실패 까닭이 있으면 more
  const small = slimPart({ id: 'd1', kind: 'diff', file: 'a', status: 'done', diff: '+'.repeat(STEP_DIFF_BYTES) });
  const big = slimPart({ id: 'd2', kind: 'diff', file: 'a', status: 'done', diff: '+'.repeat(STEP_DIFF_BYTES + 1) });
  const failed = slimPart({ id: 'd3', kind: 'diff', file: 'a', status: 'error', diff: '+x', output: 'String to replace not found' });
  assert.deepEqual([typeof small.diff, small.more, big.diff, big.more, failed.diff, failed.more], ['string', undefined, undefined, true, '+x', true]);
  // 웹 단계의 주소(Mac 의 [열기])는 http(s) 만
  assert.equal(slimPart({ id: 'w', kind: 'tool', group: 'web', tool: 'WebFetch', status: 'done', url: 'https://a.dev/doc' }).url, 'https://a.dev/doc');
  assert.equal(slimPart({ id: 'w', kind: 'tool', group: 'web', tool: 'WebFetch', status: 'done', url: 'file:///etc/passwd' }).url, undefined);
});

test('fitIO: 바로 싣는 작은 diff 는 명령 출력과 따로 센 자리에(옛 폰이 명령 출력을 덜 보지 않게)', () => {
  const parts = [
    { id: 'c', kind: 'tool', group: 'command', status: 'done', input: 'npm test', output: 'o'.repeat(40_000) },
    ...[1, 2, 3].map((i) => ({ id: `d${i}`, kind: 'diff', file: `a${i}.js`, status: 'done', diff: '+'.repeat(7000) })),
  ];
  fitIO(parts, 48 * 1024);
  assert.equal(parts[0].output.length, 40_000, '명령 출력은 그대로');
  assert.deepEqual(parts.slice(1).map((p) => typeof p.diff), ['undefined', 'string', 'string'], 'diff 는 따로 센 자리(16KB)만큼 새 것부터');
  assert.equal(parts[1].more, true);
});

test('partData·rawTurnPart: 기록 번호(p·f)로 원래 조각을 찾고, 입력·출력·생각 글을 잘리지 않게(상한 안에서) 돌려줘요', () => {
  const parts = [{ id: 'x1', kind: 'text', text: '먼저 볼게요.' }, { id: 't1', kind: 'tool', tool: 'Read', group: 'read', status: 'done', input: '{"file":"a.js"}', output: 'A'.repeat(100), full: 'ref-1' }, { id: 'th', kind: 'thinking', text: '생각', done: true }];
  const e = { id: 'e1', type: 'ai', text: '끝', parts };
  const { parts: slim } = slimTurnParts(e);
  const idOf = (raw) => slim.find((p) => p.kind === raw.kind && (p.tool || '') === (raw.tool || ''))?.id;
  assert.equal(rawTurnPart(e, idOf(parts[1])), parts[1], '폰이 받은 번호로 원래 조각');
  const full = slimEntry(e, 20000, { full: true });
  assert.deepEqual(full.parts.map((p) => p.id.startsWith('f')), full.parts.map(() => true), '[전체 보기]의 줄은 f 번호');
  assert.equal(rawTurnPart(e, full.parts.find((p) => p.kind === 'tool').id), parts[1]);
  for (const bad of ['', 'p0', 'x1', 'p99', 'f', 'p1/../2']) assert.equal(rawTurnPart(e, bad), null, bad);
  assert.deepEqual(partData(parts[1]), { kind: 'tool', input: '{"file":"a.js"}', output: 'A'.repeat(100), hasFull: true });
  assert.deepEqual(partData(parts[1], { full: true, read: (ref) => (ref === 'ref-1' ? 'WHOLE' : '') }).full, 'WHOLE', '전체 출력은 Mac 이 따로 둔 글');
  assert.equal(partData(parts[1], { full: true, read: () => { throw new Error('gone'); } }).full, 'A'.repeat(100), '읽지 못하면 보관한 출력');
  assert.deepEqual(partData(parts[2]), { kind: 'thinking', text: '생각' });
  assert.deepEqual(partData({ kind: 'diff', status: 'denied', diff: '+a', output: '거절함' }), { kind: 'diff', diff: '+a', output: '거절함' });
  assert.deepEqual(partData({ kind: 'text', text: 'x' }), { kind: 'text' }, '글 조각은 [전체 보기](turn.entry)로');
});

test('rawTurnPart: 넘길 항목 목록뿐인 글 조각·말한 생각이 있어도 폰이 받은 번호(p·f)와 같은 조각을 찾아요', () => {
  const deliver = '```deliver\n{"items":[{"path":"/tmp/a.txt"}]}\n```';
  const parts = [
    { id: 't1', kind: 'tool', tool: 'Read', group: 'read', status: 'done', input: '{"file":"a.js"}', output: 'A' },
    { id: 'x1', kind: 'text', text: deliver },
    { id: 'th', kind: 'thinking', text: '다 했어요', done: true },
    { id: 't2', kind: 'tool', tool: 'Grep', group: 'search', status: 'done', input: '{"pattern":"b"}', output: 'B' },
  ];
  const e = { id: 'e1', type: 'ai', text: `다 했어요\n\n${deliver}`, parts };
  for (const full of [false, true]) {
    const slim = slimEntry(e, 20000, full ? { full: true } : {}).parts;
    const tools = slim.filter((p) => p.kind === 'tool');
    assert.deepEqual(tools.map((p) => p.tool), ['Read', 'Grep'], '넘길 목록뿐인 글은 폰에 안 보냄');
    for (const p of slim) {
      const raw = rawTurnPart(e, p.id);
      assert.equal(raw?.kind, p.kind, `${p.id} 의 종류`);
      if (p.kind === 'tool') assert.equal(raw.tool, p.tool, `${p.id} 는 같은 도구`);
    }
    assert.equal(rawTurnPart(e, tools[1].id), parts[3], '두 번째 도구(Grep) 번호로 Grep 을');
  }
});

test('turn.entry: 홈 대화는 이번 실행의 줄부터, 없으면 폰이 그 줄을 받은 쪽(cursor)에서. 큰 줄은 쪽으로 나눠 잠근 크기 안', async () => {
  const t = setup();
  const text = '가'.repeat(150_000);
  t.deps.soloRecent = async () => [{ id: 'r1', type: 'ai', text, parts: [{ id: 'x', kind: 'tool', tool: 'Bash', group: 'command', status: 'done', input: 'ls', output: 'out' }] }];
  const got = await readDoc(t, 'turn.entry', { key: 'claude:k1', entry: 'r1' });
  assert.ok(got.pages > 1, `${got.pages}쪽`);
  assert.ok(got.sizes.every((n) => n <= REMOTE_BODY_MAX), '쪽마다 잠근 크기 안');
  assert.equal(got.value.entry.text, text, '답 글을 자르지 않음');
  assert.equal(got.value.entry.cut, undefined);
  assert.equal(got.value.entry.more, undefined, '받은 줄에는 더 받을 것이 없음');
  assert.equal(got.value.entry.parts[0].id, 'f1');
  // 이번 실행에 없으면 폰이 준 쪽(cursor)의 기록에서
  const hist = await readDoc(t, 'turn.entry', { key: 'claude:k1', entry: 'e2', cursor: 'c9' });
  assert.equal(hist.value.entry.text, '반가워요');
  assert.deepEqual(t.calls.filter((c) => c[0] === 'soloHistory').at(-1), ['soloHistory', 'claude:k1', 'c9']);
  // 없는 줄·모양이 틀린 요청
  assert.deepEqual([(await readDoc(t, 'turn.entry', { key: 'claude:k1', entry: 'nope' })).error.code], ['gone']);
  for (const args of [{ key: 'claude:k1' }, { key: 'claude:k1', entry: '../x y' }, { key: 'claude:k1', roomId: 12, entry: 'r1' }, {}, { key: 'claude:k1', entry: 'r1', page: 64 }, { key: 'claude:k1', entry: 'r1', page: -1 }, { key: 'claude:k1', entry: 'r1', page: 1.5 }, { key: 'claude:k1', entry: 'r1', cursor: 5 }]) {
    assert.equal(t.resultOf(await t.ask('turn.entry', args)).error.code, 'bad_request', JSON.stringify(args));
  }
  assert.equal(t.resultOf(await t.ask('turn.entry', { key: 'claude:k1', entry: 'r1', page: got.pages })).error.code, 'bad_request', '없는 쪽');
});

test('turn.*: 여러 쪽 값은 0쪽 때 만든 것을 30초 두고 뒤쪽에 줘요(기록을 다시 읽지 않고, 늘어나는 출력도 한 벌로). 도는 명령의 전체 출력은 끝부분 한 쪽', async () => {
  const t = setup();
  let clock = Date.now();
  t.r.now = () => clock;
  let reads = 0;
  let text = '가'.repeat(150_000);
  t.deps.soloRecent = async () => { reads++; return [{ id: 'r1', type: 'ai', text, parts: [] }]; };
  const first = t.resultOf(await t.ask('turn.entry', { key: 'claude:k1', entry: 'r1' })).value;
  assert.ok(first.pages > 1);
  text = '나'.repeat(150_000);
  const second = t.resultOf(await t.ask('turn.entry', { key: 'claude:k1', entry: 'r1', page: 1 })).value;
  assert.deepEqual([second.rev, reads], [first.rev, 1], '뒤쪽은 둔 것으로(다시 읽지 않음)');
  clock += 30_001;
  const later = t.resultOf(await t.ask('turn.entry', { key: 'claude:k1', entry: 'r1', page: 1 })).value;
  assert.deepEqual([later.rev !== first.rev, reads], [true, 2], '30초가 지나면 새로');
  // 도는 명령: [전체 보기]는 최근 출력 40,000자
  const run = partData({ kind: 'tool', status: 'running', output: 'x', full: 'ref' }, { full: true, read: () => `${'a'.repeat(100_000)}끝` });
  assert.deepEqual([run.full.length, run.full.endsWith('끝')], [40_000, true]);
  assert.equal(partData({ kind: 'tool', status: 'done', output: 'x', full: 'ref' }, { full: true, read: () => 'a'.repeat(100_000) }).full.length, 100_000);
});

test('turn.*: 폰이 받은 뒤 기록이 늘어 그 줄이 다른 쪽으로 밀렸으면 처음 쪽부터 찾아요(20쪽까지)', async () => {
  const t = setup();
  const pages = { '': { entries: [{ id: 'n1', type: 'ai', text: '새 답' }], cursor: 'q1' }, q1: { entries: [{ id: 'n0', type: 'me', text: '새 말' }], cursor: 'q2' }, q2: { entries: [{ id: 'old', type: 'ai', text: '밀린 답', parts: [{ id: 'k', kind: 'tool', tool: 'Read', group: 'read', status: 'done', output: 'OUT' }] }], cursor: null } };
  const asked = [];
  t.deps.soloHistory = async (key, cursor) => { asked.push(cursor); return pages[cursor || ''] || { entries: [], cursor: null }; };
  assert.equal((await readDoc(t, 'turn.entry', { key: 'claude:k1', entry: 'old', cursor: 'stale' })).value.entry.text, '밀린 답');
  assert.deepEqual(asked, ['stale', null, 'q1', 'q2'], '폰이 준 쪽 → 처음 쪽부터');
  asked.length = 0;
  assert.equal((await readDoc(t, 'turn.part', { key: 'claude:k1', entry: 'old', part: 'p1' })).value.part.output, 'OUT');
  assert.deepEqual(asked, [null, 'q1', 'q2'], '처음 쪽은 한 번만');
  t.deps.soloHistory = async (key, cursor) => { asked.push(cursor); return { entries: [], cursor: `c${asked.length}` }; };
  asked.length = 0;
  assert.equal((await readDoc(t, 'turn.entry', { key: 'claude:k1', entry: 'none' })).error.code, 'gone');
  assert.equal(asked.length, 20, '끝없는 기록도 20쪽에서 멈춤');
});

test('turn.part: 기록 줄의 조각·도는 차례의 조각(끝났으면 그 답 줄에서)·잘리지 않은 출력, 채널은 늘 참여 확인부터', async () => {
  const t = setup();
  t.deps.readOutput = (ref) => (ref === 'out-ref' ? 'WHOLE-OUTPUT' : '');
  t.deps.soloRecent = async () => [{ id: 'r1', type: 'ai', text: '끝', streamId: 's0', parts: [{ id: 'k1', kind: 'tool', tool: 'Read', group: 'read', status: 'done', input: '{"file":"a.js"}', output: 'READ-OUT', full: 'out-ref' }] }];
  const part = async (args) => (await readDoc(t, 'turn.part', { key: 'claude:k1', ...args }));
  assert.deepEqual((await part({ entry: 'r1', part: 'p1' })).value.part, { kind: 'tool', input: '{"file":"a.js"}', output: 'READ-OUT', hasFull: true });
  assert.equal((await part({ entry: 'r1', part: 'p1', full: true })).value.part.full, 'WHOLE-OUTPUT');
  assert.equal((await part({ entry: 'r1', part: 'f1' })).value.part.output, 'READ-OUT', '[전체 보기]로 받은 줄의 번호도');
  // 도는 차례: 원래 번호 그대로(지금 진행), 그 차례가 끝났으면 같은 차례의 답 줄에서
  assert.deepEqual((await part({ stream: 's1', part: 't1' })).value.part, { kind: 'tool', input: 'SECRET-INPUT', output: 'SECRET-OUTPUT' });
  assert.equal((await part({ stream: 's0', part: 'k1' })).value.part.output, 'READ-OUT');
  assert.equal((await part({ stream: 's1', part: 'zz' })).error.code, 'gone');
  // ACP 의 도구 호출 번호는 모양이 정해져 있지 않아요(공백·괄호·한글도 그대로 받음)
  const acpId = 'read_file (1) 파일';
  t.deps.liveSnapshot = async () => ({ live: { streamId: 's7', parts: [{ id: acpId, kind: 'tool', tool: 'read', status: 'done', input: 'a.txt', output: 'ACP-OUT' }] } });
  assert.equal((await part({ stream: 's7', part: acpId })).value.part.output, 'ACP-OUT');
  assert.equal((await part({ entry: 'r1', part: 'p7' })).error.code, 'gone');
  for (const args of [{ entry: 'r1' }, { entry: 'r1', stream: 's1', part: 'p1' }, { part: 'p1' }, { entry: 'r1', part: 'p\u00011' }, { entry: 'r1', part: 'p'.repeat(201) }, { stream: 's 1', part: 'p1' }, { entry: 'r1', part: 'p1', full: 'yes' }]) {
    assert.equal((await part(args)).error.code, 'bad_request', JSON.stringify(args));
  }
  // 채널: 참여하지 않은 방이면 기록을 읽을 때 막혀요(roomLog 가 던짐). 조각을 찾기 전에 늘 먼저 물어요
  const asked = [];
  t.deps.roomLog = async (roomId) => { asked.push(roomId); if (roomId === 3) throw Object.assign(new Error('채널에 참여하지 않았어요.'), { code: 'not_member', friendly: true }); return [{ id: 'l1', type: 'ai', text: '답', streamId: 'rs', parts: [{ id: 'd', kind: 'diff', file: 'a.js', status: 'done', diff: '+big' }] }]; };
  assert.equal((await readDoc(t, 'turn.part', { roomId: 12, entry: 'l1', part: 'p1' })).value.part.diff, '+big');
  assert.equal((await readDoc(t, 'turn.part', { roomId: 12, stream: 'nope', part: 'x' })).error.code, 'gone');
  assert.equal((await readDoc(t, 'turn.entry', { roomId: 3, entry: 'l1' })).error.code, 'not_member');
  assert.deepEqual(asked, [12, 12, 3]);
});

test('turn.part(task): 보조 에이전트 상세의 단계도 같은 에이전트 기록에서 받아요(번호 모양·없는 의존·없는 조각)', async () => {
  const t = setup();
  const refs = [];
  t.deps.agentLog = async (scope, ref) => { refs.push([scope, ref]); return { id: 'a1', items: [{ id: 'toolu_01', kind: 'tool', tool: 'Grep', group: 'search', status: 'done', input: '{"pattern":"x"}', output: 'a.js:1' }, { id: 'th1', kind: 'thinking', text: '먼저 찾아요', done: true }] }; };
  const part = async (args) => readDoc(t, 'turn.part', { key: 'claude:k1', ...args });
  assert.deepEqual((await part({ task: { toolUseId: 'toolu_a' }, part: 'toolu_01' })).value.part, { kind: 'tool', input: '{"pattern":"x"}', output: 'a.js:1' });
  assert.equal((await part({ task: { taskId: 't9', thread: 'th-1' }, part: 'th1' })).value.part.text, '먼저 찾아요');
  assert.deepEqual(refs.map((r) => r[1]), [{ taskId: '', toolUseId: 'toolu_a', thread: '', rev: '' }, { taskId: 't9', toolUseId: '', thread: 'th-1', rev: '' }]);
  assert.equal((await part({ task: { taskId: 't9' }, part: 'nope' })).error.code, 'gone');
  for (const task of [{}, { taskId: 'a b' }, 'x', ['t'], null]) assert.equal((await part({ task, part: 'th1' })).error.code, 'bad_request', JSON.stringify(task));
  assert.equal((await part({ task: { taskId: 't9' }, entry: 'e1', part: 'th1' })).error.code, 'bad_request', '자리는 하나만');
  delete t.deps.agentLog;
  assert.equal((await part({ task: { taskId: 't9' }, part: 'th1' })).error.code, 'bad_op');
});

test('turn.part: 도는 생각 조각은 이어 붙여 둔 생각 글로(폰에는 제목만 보냈던 글)', async () => {
  const t = setup();
  await t.ask('solo.watch', { key: 'claude:k1' });
  t.r.live('claude:k1', { streamId: 's9', seq: 1, begin: true, kind: 'chat' });
  t.r.live('claude:k1', { streamId: 's9', seq: 2, changes: [{ id: 'th', part: { id: 'th', kind: 'thinking', text: '' }, from: 0, add: '**계획**\n파일부터 ' }] });
  t.r.live('claude:k1', { streamId: 's9', seq: 3, changes: [{ id: 'th', part: { id: 'th', kind: 'thinking' }, from: 13, add: '볼게요' }] });
  t.deps.liveSnapshot = async () => ({ live: { streamId: 's9', parts: [{ id: 'th', kind: 'thinking', done: false }] } });
  assert.equal((await readDoc(t, 'turn.part', { key: 'claude:k1', stream: 's9', part: 'th' })).value.part.text, '**계획**\n파일부터 볼게요');
});

test('판정 카드의 [다시 조사 요청](room.redraft): 작업 공간 동의를 거치고, 번호·메모를 확인한 뒤 Mac 의 orchestrator.redraft 로(WP5b)', async () => {
  assert.ok(REMOTE_OPS.includes('room.redraft'));
  assert.equal(remoteAiScope('room.redraft', { roomId: 1 }), 'workspace');
  const t = setup();
  const got = [];
  t.deps.redraft = async (...args) => { got.push(args); };
  const r = t.resultOf(await t.ask('room.redraft', { roomId: 1, requestId: 12, questionId: 10, note: '로그도 봐 주세요' }));
  assert.deepEqual([r.ok, r.value], [true, { ok: true }]);
  assert.deepEqual(got, [[1, 12, 10, '로그도 봐 주세요']]);
  for (const bad of [{ requestId: 0, questionId: 10 }, { requestId: 12, questionId: '10' }, { requestId: 12.5, questionId: 10 }, { roomId: '../1', requestId: 12, questionId: 10 }]) {
    assert.equal(t.resultOf(await t.ask('room.redraft', { roomId: 1, note: '메모', ...bad })).ok, false, JSON.stringify(bad));
  }
  assert.equal(t.resultOf(await t.ask('room.redraft', { roomId: 2, requestId: 12, questionId: 10, note: '메모' })).ok, false, '동의가 없는 방');
  assert.equal(got.length, 1);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /redraft: \(roomId, requestId, questionId, note\) => \{ needUser\(\); return orchestrator\.redraft\(roomNo\(roomId\), idNo\(requestId, 'decisionRequestNo'\), idNo\(questionId, 'questionNo'\), cleanText\(note, 5000, 'note'\)\); \}/);
});
