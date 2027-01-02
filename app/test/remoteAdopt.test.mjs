// 폰의 에이전트 작업 가져오기(ws.adoptable·ws.adoptSession)와 고쳐 보내기·되감기의 파일 다시 붙이기(turn.editFiles·turn.rewind attach).
// 요청마다: 값 확인 → 참여 확인(나간 방은 거절) → Mac 과 같은 길(deps). 가져오기의 물음은 Mac 창 대신 confirm_needed·repeats_left 로 폰이 묻고,
// "폰에서도 승인 받기"를 끈 Mac 은 물을 것이 있으면 unconfirmed. main.mjs 의 remoteAdopt 는 소스를 떼어 가짜 조정부로 돌려요(adoptFlow.test.mjs 와 같은 손).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned, remoteAiScope, sealSigned } from '../core/remote.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import { roomKind } from '../core/roomTerms.mjs';
import { serverNames } from '../core/workspaceText.mjs';
import { ipcErrorKey } from '../electron/ipcErrorKey.mjs';
import { RemoteAi, REMOTE_OPS } from '../electron/remoteAi.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'c'.repeat(24);
const MARK = 'f'.repeat(64);
const ROWS = [
  { key: 'claude:s1', name: '결제 정리', cwd: '/Users/me/shop/', at: 1700000000000, why: '' },
  { key: 'claude:s2', name: '', cwd: '/Users/me/app', at: 0, why: '다른 채널이 쓰는 중이에요.' },
  { key: 'bad key', name: 'x', cwd: '/x' },
];

function setup({ approvals = true, deps: more = {} } = {}) {
  const sent = [], calls = [];
  const rec = (name, ret) => async (...a) => { calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
  const deps = {
    info: async () => ({ device: 'MacBook', ais: [], folders: [], defaultFolder: '' }),
    roomLog: async () => [],
    wsAdoptable: rec('wsAdoptable', { ai: 'claude', rows: ROWS }),
    wsAdoptSession: rec('wsAdoptSession', (roomId, ai, key, asked) => {
      if (key === 'claude:ask' && asked.agree !== MARK) throw Object.assign(new Error('폰에서 가져오려면'), { local: true, code: 'confirm_needed', key: 'main.remoteAi.adoptMacOnly', params: { ask: 'adopt', how: 'move', kind: 'channel', name: '결제 정리', mark: MARK } });
      if (key === 'claude:ends') throw Object.assign(new Error('끝내야'), { local: true, code: 'mac_only', key: 'main.remoteAi.adoptEndsMacOnly' });
      return { has: true, folder: '/Users/me/shop' };
    }),
    rewindCheck: async () => ({ can: true, files: 0, stops: {} }),
    rewind: rec('rewind', (scope, id, files, phone) => ({ text: '처음 말', files: 0, failed: 0, ...(phone !== undefined ? { attach: [{ id: 'f1', name: 'a.png', size: 10, image: true, path: '/secret' }], missing: 1 } : {}) })),
    editFiles: rec('editFiles', { files: [{ id: 'f2', name: 'b.pdf', size: 20, image: false, path: '/secret' }, { name: 'no id' }], missing: 2 }),
    ...more,
  };
  for (const [k, v] of Object.entries(deps)) if (v === undefined) delete deps[k];
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: approvals }), deps, timers: { set: () => 0, clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const open = (m) => openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  const ask = async (op, args = {}) => {
    const { id, body } = sealSigned({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    return open(sent.find((x) => open(x).re === id));
  };
  return { r, ask, calls };
}

test('새 요청은 원격 요청 목록에 있고 에이전트에 보내지 않아 동의 범위가 없어요. info 가 표시(wsAdopt·editFiles), 옛 Mac 은 없음', async () => {
  for (const op of ['ws.adoptable', 'ws.adoptSession', 'turn.editFiles']) {
    assert.ok(REMOTE_OPS.includes(op), op);
    assert.equal(remoteAiScope(op, { roomId: 1, key: 'claude:s1' }), null, op);
  }
  const on = (await setup().ask('info')).value;
  assert.deepEqual([on.wsAdopt, on.editFiles], [true, true]);
  const old = (await setup({ deps: { wsAdoptable: undefined, wsAdoptSession: undefined, editFiles: undefined } }).ask('info')).value;
  assert.deepEqual([old.wsAdopt, old.editFiles], [undefined, undefined]);
});

test('ws.adoptable: Mac 창과 같은 목록을 줄여서(폴더는 마지막 이름만, 경로 없음), 모양이 틀린 줄은 버려요', async () => {
  const s = setup();
  const v = (await s.ask('ws.adoptable', { roomId: 5 })).value;
  assert.deepEqual(v, { ai: 'claude', rows: [
    { key: 'claude:s1', name: '결제 정리', folder: 'shop', at: 1700000000000 },
    { key: 'claude:s2', name: '', folder: 'app', at: 0, why: '다른 채널이 쓰는 중이에요.' },
  ] });
  assert.doesNotMatch(JSON.stringify(v), /\/Users/);
  assert.deepEqual(s.calls, [['wsAdoptable', 5]]);
});

test('ws.adoptSession: 폰이 물은 표(agree)와 되풀이 답(stopRepeats)을 넘기고, 물을 것은 confirm_needed 로 돌려보내요', async () => {
  const s = setup();
  const need = (await s.ask('ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:ask' })).error;
  assert.equal(need.code, 'confirm_needed');
  assert.deepEqual(need.params, { ask: 'adopt', how: 'move', kind: 'channel', name: '결제 정리', mark: MARK });
  const ok = await s.ask('ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:ask', agree: MARK, stopRepeats: true, repeats: 2 });
  assert.deepEqual(ok.value, { workspace: { has: true, folder: '/Users/me/shop' } });
  assert.deepEqual(s.calls.at(-1), ['wsAdoptSession', 5, 'claude', 'claude:ask', { agree: MARK, stop: 2 }]);
  await s.ask('ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:s1', agree: 'not-a-mark' });
  assert.deepEqual(s.calls.at(-1)[4], { agree: '', stop: false }, '모양이 틀린 표는 없는 것으로');
  const ends = (await s.ask('ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:ends' })).error;
  assert.deepEqual([ends.code, ends.key], ['mac_only', 'main.remoteAi.adoptEndsMacOnly']);
});

test('폰에서도 승인 받기를 끈 Mac: 물을 것이 있으면 unconfirmed(승인하지 못함), 폰이 실은 표도 버려요', async () => {
  const s = setup({ approvals: false });
  const res = await s.ask('ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:ask', agree: MARK });
  assert.deepEqual([res.error.code, res.error.key, res.error.params], ['unconfirmed', 'main.remoteAi.adoptMacOnly', undefined]);
  assert.equal(s.calls.at(-1)[4].agree, '', 'agree 는 Mac 에 닿지 않음');
  assert.equal((await s.ask('ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:s1' })).ok, true, '물을 것이 없으면 그대로');
});

test('모양이 틀리거나 나간 방·옛 Mac 이면 Mac 길에 닿지 않아요', async () => {
  const s = setup();
  for (const args of [{ roomId: 0, ai: 'claude', key: 'claude:s1' }, { roomId: 5, ai: 'Claude!', key: 'claude:s1' }, { roomId: 5, ai: 'claude', key: '../x' }, { roomId: 5, ai: 'claude' }]) {
    assert.equal((await s.ask('ws.adoptSession', args)).error.code, 'bad_request', JSON.stringify(args));
  }
  assert.equal((await s.ask('ws.adoptable', { roomId: -1 })).error.code, 'bad_request');
  assert.deepEqual(s.calls, []);
  const gone = setup({ deps: { roomGone: () => true } });
  for (const [op, args] of [['ws.adoptable', { roomId: 5 }], ['ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:s1' }], ['turn.editFiles', { roomId: 5, entryId: 'e1' }]]) {
    assert.equal((await gone.ask(op, args)).error.code, 'review_gone', op);
  }
  assert.deepEqual(gone.calls, []);
  const old = setup({ deps: { wsAdoptable: undefined, wsAdoptSession: undefined, editFiles: undefined } });
  for (const [op, args] of [['ws.adoptable', { roomId: 5 }], ['ws.adoptSession', { roomId: 5, ai: 'claude', key: 'claude:s1' }], ['turn.editFiles', { key: 'claude:s1', entryId: 'e1' }]]) {
    assert.equal((await old.ask(op, args)).error.code, 'bad_op', op);
  }
});

test('turn.editFiles: Mac 이 다시 붙인 번호만(경로 없음) 그 폰의 것으로 남기고, 찾지 못한 수를 알려요', async () => {
  const s = setup();
  const v = (await s.ask('turn.editFiles', { key: 'claude:s1', entryId: 'e1' })).value;
  assert.deepEqual(v, { files: [{ id: 'f2', name: 'b.pdf', size: 20, image: false }], missing: 2 });
  assert.deepEqual(s.calls.at(-1), ['editFiles', 'claude:s1', 'e1', PHONE]);
  assert.deepEqual({ ...s.r.phoneFiles.get('f2'), at: 0 }, { key: 'claude:s1', from: PHONE, back: true, keep: true, edit: true, size: 20, image: false, at: 0 }, 'edit: 다시 만든 사본이라 총량에 세요');
  assert.equal((await s.ask('turn.editFiles', { roomId: 5, entryId: 'e1' })).value.files.length, 1, '채널의 내 AI 도(참여 확인 뒤)');
  for (const args of [{ key: 'claude:s1' }, { key: 'claude:s1', entryId: '../x' }, { key: 'claude:s1', roomId: 5, entryId: 'e1' }]) assert.equal((await s.ask('turn.editFiles', args)).ok, false, JSON.stringify(args));
});

test('turn.rewind attach: 되감은 말의 파일도 다시 붙여 같은 모양으로 주고, attach 가 없으면(옛 폰) 예전 그대로', async () => {
  const s = setup();
  const plain = (await s.ask('turn.rewind', { key: 'claude:s1', entryId: 'e1', files: false })).value;
  assert.deepEqual(plain, { text: '처음 말', files: 0, failed: 0 });
  assert.equal(s.calls.at(-1).length, 4, '폰을 넘기지 않음');
  const back = (await s.ask('turn.rewind', { key: 'claude:s1', entryId: 'e1', files: false, attach: true })).value;
  assert.deepEqual(back, { text: '처음 말', files: 0, failed: 0, attach: [{ id: 'f1', name: 'a.png', size: 10, image: true }], missing: 1 });
  assert.deepEqual(s.calls.at(-1), ['rewind', 'claude:s1', 'e1', false, PHONE]);
  assert.ok(s.r.phoneFiles.has('f1'));
  assert.equal((await s.ask('turn.rewind', { key: 'claude:s1', entryId: 'e1', attach: 'yes' })).error.code, 'bad_request');
});

// ---------- main.mjs remoteAdopt(소스를 떼어 가짜 조정부로)
const { t } = createI18n('ko');
const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const body = `${src.slice(src.indexOf('async function remoteAdopt(')).split('\n}\n')[0]}\n}`;

function mac({ folder = '', ws = null, cwd = '/w/shop', risk = { level: 'ok' }, servers = {}, stops = 0, unsure = false, cuts = { jobs: 0, repeats: 0 }, repeats = 0, busy = '' } = {}) {
  const calls = [];
  const state = { ws, folder, repeats, stops };
  const orchestrator = {
    solo: {
      adoptCheck: async () => ({ cwd, sessionId: 's1', name: '결제 정리' }),
      adoptHistory: async () => { calls.push('history'); return []; },
      markServers: (f, names) => { if (names.length) calls.push(`servers ${names}`); },
    },
    claudeLive: { holder: () => undefined },
    sessionBusyReason: () => busy, roomGuard: () => () => true, roomDm: () => null,
    adoptEnds: (id, f) => !!state.ws && (state.ws.mode !== 'direct' || state.ws.folder !== f),
    repeatsIn: () => state.repeats, moveStops: async () => ({ jobs: state.stops, ...(unsure ? { unsure } : {}) }), moveCuts: async () => cuts,
    askAllRepeats: async (scopes, ask) => (!state.repeats || (await ask(state.repeats)) ? () => {} : null),
    ownModeOf: async () => null,
    openChannelWorkspace: async (id, { adopt }) => { state.ws = { id: 'new', mode: 'direct', folder: adopt.folder }; state.folder = adopt.folder; calls.push(`open ${adopt.folder}`); return state.ws; },
    adoptSession: (id, { sessionId }) => { calls.push(`adopt ${sessionId}`); },
    continueFirstWork() {}, reportStatus() {}, sync: async () => {}, workspaceInfo: () => ({ has: true }),
  };
  const deps = {
    t, roomKind, serverNames, createHash, orchestrator,
    needUser() {}, roomNo: Number, adoptAi: (x) => x, soloNo: (x) => x,
    localError: (m, props = {}) => Object.assign(new Error(m), { local: true }, props),
    workspaces: { has: () => !!state.ws, get: () => state.ws }, store: { room: () => ({ folder: state.folder }) },
    isAcpPlatform: () => false, folderRiskReal: () => risk, folderMcpServers: () => servers,
    roomStates: new Map([[1, { kind: 'channel' }]]), send() {}, publicWorkspace: (w) => w,
    repeatsLeft: (n) => Object.assign(new Error(`되풀이 ${n}`), { code: 'repeats_left', params: { n } }),
  };
  const adopt = new Function(...Object.keys(deps), `${body}\nreturn remoteAdopt;`)(...Object.values(deps));
  const run = (asked = {}) => adopt(1, 'claude', 'k1', asked);
  /** 폰처럼: confirm_needed 면 표를 실어, repeats_left 면 물은 수를 실어 다시 보내요 → { asks, out } */
  const phone = async () => {
    const asks = [];
    let more = {};
    for (let i = 0; i < 5; i += 1) {
      try { return { asks, out: await run(more) }; } catch (e) {
        asks.push(e.code === 'confirm_needed' ? ipcErrorKey(e).params : e.code === 'repeats_left' ? { repeats: e.params.n } : e.code);
        if (e.code === 'confirm_needed') more = { ...more, agree: e.params.mark };
        else if (e.code === 'repeats_left') more = { ...more, stop: e.params.n };
        else throw e;
      }
    }
    throw new Error('끝없이 물음');
  };
  return { calls, state, run, phone };
}

test('remoteAdopt: 물을 것이 없으면 묻지 않고 Mac 과 같은 차례로 작업 공간을 열어 옮겨요', async () => {
  const m = mac();
  assert.deepEqual(await m.phone(), { asks: [], out: { has: true } });
  assert.deepEqual(m.calls, ['history', 'open /w/shop', 'adopt s1']);
});

test('remoteAdopt: 열린 작업 공간(같은 폴더)으로는 Mac 창처럼 옮길지 묻고, 표를 실어 다시 오면 옮겨요', async () => {
  const m = mac({ folder: '/w/shop', ws: { id: 'a', mode: 'direct', folder: '/w/shop' } });
  const { asks } = await m.phone();
  assert.equal(asks.length, 1);
  const { mark, ...q } = asks[0];
  assert.match(mark, /^[0-9a-f]{64}$/);
  assert.deepEqual(q, { ask: 'adopt', how: 'move', kind: 'channel', name: '결제 정리' });
  assert.deepEqual(m.calls, ['history', 'adopt s1']);
  await assert.rejects(mac({ folder: '/w/shop', ws: { id: 'a', mode: 'direct', folder: '/w/shop' } }).run({ agree: 'a'.repeat(64) }), { code: 'confirm_needed' }, '다른 표로는 옮기지 않음');
});

test('remoteAdopt: 폴더 바꿈·주의 폴더·MCP 서버·끊기는 것을 한 물음에 싣고(폰에 다 닿음), 승인하면 서버를 적고 되풀이를 따로 묻지 않아요', async () => {
  const m = mac({ folder: '/w/old', risk: { level: 'warn', code: 'homeBroad', dir: 'Documents' }, servers: { db: {} }, stops: 1, unsure: true, cuts: { jobs: 2, repeats: 1 }, repeats: 1 });
  const { asks } = await m.phone();
  assert.equal(asks.length, 1, '되풀이를 따로 또 묻지 않음');
  const { mark, ...q } = asks[0];
  assert.ok(mark);
  assert.deepEqual(q, { ask: 'adopt', how: 'folder', kind: 'channel', folder: 'shop', warn: 'home', dir: 'Documents', servers: 'db', n: 1, jobs: 3, repeats: 2, unsure: 1 });
  assert.deepEqual(m.calls, ['servers db', 'history', 'open /w/shop', 'adopt s1']);
});

test('remoteAdopt: 물은 뒤 끊기는 수가 바뀌면 새 내용으로 다시 묻고, 창이 없을 때 남은 되풀이는 repeats_left 로 물어요', async () => {
  const m = mac({ folder: '/w/shop', ws: { id: 'a', mode: 'direct', folder: '/w/shop' } });
  const first = await m.run().catch((e) => e);
  m.state.stops = 2;
  const again = await m.run({ agree: first.params.mark }).catch((e) => e);
  assert.equal(again.code, 'confirm_needed');
  assert.notEqual(again.params.mark, first.params.mark);
  assert.equal(again.params.jobs, 2);
  const loop = mac({ repeats: 2 });
  const { asks } = await loop.phone();
  assert.deepEqual(asks, [{ repeats: 2 }]);
  assert.deepEqual(loop.calls, ['history', 'open /w/shop', 'adopt s1']);
  const more = mac({ repeats: 3 });
  await assert.rejects(more.run({ stop: 2 }), { code: 'repeats_left' }, '물은 수보다 늘었으면 다시 물음');
  assert.deepEqual(more.calls, []);
});

test('remoteAdopt: 지금 작업 공간을 끝내야 하는 작업은 mac_only, 일하는 중·막힌 폴더는 묻지도 바꾸지도 않아요', async () => {
  for (const ws of [{ id: 'a', mode: 'worktree', folder: '/w/shop' }, { id: 'a', mode: 'direct', folder: '/w/old' }]) {
    const m = mac({ folder: ws.folder, ws });
    await assert.rejects(m.run(), { code: 'mac_only', key: 'main.remoteAi.adoptEndsMacOnly' });
    assert.deepEqual(m.calls, []);
  }
  const busy = mac({ busy: '일하는 중이에요.' });
  await assert.rejects(busy.run(), /일하는 중이에요/);
  const bad = mac({ risk: { level: 'block', reason: '쓸 수 없는 폴더' } });
  await assert.rejects(bad.run(), /쓸 수 없는 폴더/);
  assert.deepEqual([busy.calls, bad.calls], [[], []]);
});

test('Mac 길: 폰 가져오기의 deps 와 파일 다시 붙이기가 Mac 화면과 같은 함수를 써요', () => {
  assert.match(src, /wsAdoptable: async \(roomId\) => \{[^\n]*orchestrator\.solo\.adoptable\(ai\)/);
  assert.match(src, /wsAdoptSession: \(roomId, ai, key, asked\) => remoteAdopt\(roomId, ai, key, asked\)/);
  assert.match(src, /const done = await files\.again\(/, 'Mac aiFile:again·soloFile:again 과 같은 사본 붙이기');
  assert.match(src, /editFiles: \(scope, entryId, phone\) =>/);
});

test('phoneFilesAgain: 보낸 묶음의 사본을 Mac 화면처럼 다시 붙여 폰 것으로 적고, 묶음이 없거나 지워진 파일은 missing 으로 세요', async () => {
  const code = src.slice(src.indexOf('const mineEntry = ')).split('\n}\n')[0];
  const copied = [], kept = [];
  const store = (slot) => ({ staged: new Map(), again: async (at, batch, refs, check, resolve) => { copied.push([slot, at, batch, refs.map((f) => f.file), check, typeof resolve]); return refs.filter((f) => f.file !== 'gone.png').map((f, i) => { const rec = { id: `${slot}-${i}`, name: f.name, size: 1, image: true }; stores[slot].staged.set(rec.id, { ...rec }); return rec; }); } });
  const stores = { ai: store('ai'), solo: store('solo') };
  const logs = { 'claude:k1': [{ id: 'e1', type: 'me', batch: 'b1', files: [{ name: 'a.png', file: 'a.png', placeOk: '' }, { name: 'gone.png', file: 'gone.png' }] }, { id: 'e2', type: 'me', files: [{ name: 'old.png' }] }], 5: [{ id: 'r1', type: 'me', batch: 'b2', files: [{ name: 'c.pdf', file: 'c.pdf' }] }] };
  const deps = {
    isSolo: (s) => typeof s === 'string', remoteScopeNo: (s) => s, AI_FILES_PER_MESSAGE: 100, fileLabel: (n) => String(n || 'file'), soloSlot: () => 9,
    soloFileAt: () => ({}), aiFiles: stores.ai, soloFiles: stores.solo, keepCopy: async (scope, rec, more) => { kept.push([scope, rec.id, more]); },
    orchestrator: { solo: { savedKey: () => '', log: (k) => logs[k] || [], chats: { read: () => [] } }, logOf: () => ({ readLog: (id) => logs[id] || [] }) },
  };
  const [mineEntry, again] = new Function(...Object.keys(deps), `${code}\n}\nreturn [mineEntry, phoneFilesAgain];`)(...Object.values(deps));
  const e1 = mineEntry('claude:k1', 'e1');
  assert.deepEqual(await again('claude:k1', e1, PHONE), { files: [{ id: 'solo-0', name: 'a.png', size: 1, image: true }], missing: 1 });
  assert.deepEqual(copied[0], ['solo', 9, 'b1', ['a.png', 'gone.png'], undefined, 'function'], 'Mac 창 없이(check 없음) 그 작업의 보관소에서');
  assert.equal(stores.solo.staged.get('solo-0').phone, true, 'Mac 입력칸 개수에 세지 않음');
  assert.deepEqual(kept, [['claude:k1', 'solo-0', { phone: PHONE }]]);
  assert.deepEqual(await again('claude:k1', mineEntry('claude:k1', 'e2'), PHONE), { files: [], missing: 1 }, '지난 기록에서 이름만 읽은 파일');
  assert.deepEqual((await again(5, mineEntry(5, 'r1'), PHONE)).files.map((f) => f.id), ['ai-0']);
  assert.deepEqual(copied[1].slice(0, 3), ['ai', 5, 'b2']);
  assert.equal(mineEntry(5, 'nope'), null);
});
