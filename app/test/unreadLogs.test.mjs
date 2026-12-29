// 있는 작업 공간 기록·열쇠·설정을 잠깐 읽지 못할 때(열린 파일이 너무 많음, 디스크 오류): 덮지도 지우지도 않고, 다시 읽히면 그사이 받은 줄까지 합쳐요. 화면은 빈 대화 대신 실패와 ↻.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as logs from '../electron/privateLog.mjs';
import { KeyStore, restoreSaved } from '../electron/keyStore.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { t as say } from '../core/i18n/index.mjs';
import { loadMac, mac } from './support/macScreen.mjs';
import { FakeServer, fakeDisk, startApp, until, sleep } from './support/flowHarness.mjs';
import { unreadable } from './support/unreadable.mjs';

const SERVER = 'http://room.example';
const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
const safe = (o = {}) => ({ isEncryptionAvailable: () => true, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => { if (o.deny) throw new Error('denied'); return mask(buf).toString('utf8'); } });
const texts = (id = 7) => logs.readLog(id).map((e) => e.text);
const at = (root) => join(root, crypto.createHash('sha1').update(SERVER).digest('hex').slice(0, 10), '3');
const again = async () => { await logs.setScope(null, null); await logs.setScope(SERVER, 3); };
/** 기록 두 줄이 있는 Mac 을 다시 켠 상태 */
async function seeded(storage = safe()) {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-unread-')), dir = at(root);
  logs.configure({ dir: root, safeStorage: storage });
  await logs.setScope(SERVER, 3);
  logs.appendLog(7, { type: 'me', text: '앞 1' }); logs.appendLog(7, { type: 'ai', text: '앞 2' });
  await logs.setScope(null, null);
  return { root, dir, file: join(dir, 'room-7.bin'), key: join(dir, 'key.bin') };
}
const names = (dir) => readdirSync(dir).sort();

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const Mac = await loadMac({ WorkspaceTab: 'src/components/WorkspaceTab.jsx', ConnectScreen: 'src/components/Auth.jsx#ConnectScreen' });

test('못 읽은 방: 덮지도 치우지도 않고, 다시 읽히면 그사이 받은 줄을 뒤에 합쳐요(지우기는 하지 않음)', async () => {
  const { dir, file } = await seeded(), before = readFileSync(file), told = [];
  await logs.setScope(SERVER, 3);
  logs.setProblemHandler((...a) => told.push(a));
  const back = unreadable(file);
  try {
    assert.equal(logs.unreadLog(7), true);
    const mine = logs.appendLog(7, { type: 'me', text: '그사이' });
    logs.updateLog(7, mine.id, { text: '그사이 고침' });
    logs.clearLog(7);
    logs.flushLogs();
    assert.deepEqual(texts(), ['그사이 고침']);
    logs.appendLog(8, { type: 'me', text: '다른 방' });
    assert.equal(logs.unreadLog(8), false, '다른 방은 그대로');
  } finally { back(); logs.setProblemHandler(null); }
  assert.deepEqual([readFileSync(file).equals(before), names(dir), told], [true, ['key.bin', 'room-7.bin', 'room-8.bin'], [['read', 7]]]);
  assert.deepEqual([logs.unreadLog(7), texts()], [false, ['앞 1', '앞 2', '그사이 고침']]);
  await again();
  assert.deepEqual(texts(), ['앞 1', '앞 2', '그사이 고침'], '디스크에도 합쳐짐');
  await logs.setScope(null, null);
});

test('못 읽은 방에 받은 줄은 아무도 다시 열지 않아도 앱을 끌 때 합쳐요', async () => {
  const { file } = await seeded();
  await logs.setScope(SERVER, 3);
  const back = unreadable(file);
  try { logs.appendLog(7, { type: 'me', text: '그사이' }); } finally { back(); }
  await again();
  assert.deepEqual(texts(), ['앞 1', '앞 2', '그사이']);
  await logs.setScope(null, null);
});

test('삭제된 방은 못 읽는 채여도 파일과 그사이 받은 줄이 모두 없어져요', async () => {
  const { file } = await seeded();
  await logs.setScope(SERVER, 3);
  const back = unreadable(file);
  try { logs.appendLog(7, { type: 'me', text: '그사이' }); logs.dropLog(7); } finally { back(); }
  assert.deepEqual([existsSync(file), texts()], [false, []]);
  await logs.setScope(null, null);
});

test('기록 열쇠를 읽지 못하면 옮기지 않아요. 사람이 다시 열면 열쇠부터 읽어 합치고, 그 실행에는 다른 파일을 이 열쇠로 덮지 않아요', async () => {
  const { dir, file, key } = await seeded(), before = [readFileSync(key), readFileSync(file)];
  const back = unreadable(key);
  try {
    await logs.setScope(SERVER, 3);
    logs.appendLog(7, { type: 'me', text: '그사이' });
    assert.deepEqual([await logs.reopenLog(7), await logs.reopenLog(9)], [false, true], '기록이 있던 방만 못 읽음');
  } finally { back(); }
  assert.deepEqual([names(dir), readFileSync(key).equals(before[0]), readFileSync(file).equals(before[1])], [['key.bin', 'room-7.bin'], true, true]);
  assert.equal(await logs.reopenLog(7), true);
  assert.deepEqual(texts(), ['앞 1', '앞 2', '그사이']);
  assert.deepEqual([logs.scopeDir(), logs.sealLocal(7, 'journal', 'x')], ['', null], '붙인 파일·일지는 다음에 켤 때부터');
  await again();
  assert.deepEqual([texts(), logs.scopeDir()], [['앞 1', '앞 2', '그사이'], dir]);
  await logs.setScope(null, null);
});

test('키체인이 이번에만 거절하면 열쇠를 옮기지 않고, 열쇠가 정말 깨졌을 때만 기록과 함께 옮겨요', async () => {
  const o = {}, { dir, file, key } = await seeded(safe(o));
  o.deny = true;
  await logs.setScope(SERVER, 3);
  assert.deepEqual([names(dir), logs.scopeDir()], [['key.bin', 'room-7.bin'], '']);
  o.deny = false;
  await again();
  assert.deepEqual(texts(), ['앞 1', '앞 2']);
  await logs.setScope(null, null);
  writeFileSync(key, 'broken');
  await logs.setScope(SERVER, 3);
  const aside = names(dir).find((n) => n.startsWith('broken-'));
  assert.deepEqual([names(join(dir, aside)), texts(), existsSync(file)], [['key.bin', 'room-7.bin'], [], false]);
  await logs.setScope(null, null);
});

test('켤 때는 읽지도 못한 깨진 열쇠를 두 화면이 함께 다시 열어도 새 열쇠는 하나: 그 실행에 적은 줄이 다시 켜도 읽혀요', async () => {
  const { dir, key } = await seeded();
  writeFileSync(key, 'broken');
  const back = unreadable(key);
  try { await logs.setScope(SERVER, 3); } finally { back(); }
  await Promise.all([logs.reopenLog(7), logs.reopenLog(8)]);
  logs.appendLog(7, { type: 'me', text: '그 뒤 1' }); logs.appendLog(8, { type: 'me', text: '그 뒤 2' });
  await again();
  assert.deepEqual([texts(7), texts(8), names(dir).filter((n) => n.includes('.broken-'))], [['그 뒤 1'], ['그 뒤 2'], []]);
  await logs.setScope(null, null);
});

test('잠그기 전의 평문 기록: 읽지 못하면 그대로 두고, 깨졌으면 잠가서 옆에 남겨요', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-unread-')), dir = at(root), plain = join(dir, 'room-7.json');
  mkdirSync(dir, { recursive: true });
  const old = JSON.stringify([{ id: 'a', type: 'me', text: '평문' }]);
  writeFileSync(plain, old); writeFileSync(join(dir, 'room-8.json'), '[{"text":"깨진');
  logs.configure({ dir: root, safeStorage: safe() });
  const back = unreadable(plain);
  try {
    await logs.setScope(SERVER, 3);
    assert.equal(logs.unreadLog(7), true);
    logs.appendLog(7, { type: 'me', text: '그사이' });
  } finally { back(); }
  assert.equal(readFileSync(plain, 'utf8'), old);
  assert.deepEqual(texts(), ['평문', '그사이']);
  const left = names(dir);
  assert.deepEqual([left.filter((n) => n.endsWith('.json')), left.filter((n) => n.startsWith('room-8.bin.broken-')).length], [[], 1]);
  assert.ok(!left.some((n) => readFileSync(join(dir, n)).includes('깨진')), '평문으로 남기지 않음');
  await logs.setScope(null, null);
});

test('로그인 열쇠: 읽지 못하면 지우지 않고 조금 뒤 다시(offline), 새로 쓰지 못하면 있던 파일이 온전히 남아요', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-unread-')), file = join(dir, 'session-key.bin');
  const keys = { userId: 3, serverUrl: SERVER, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
  const store = () => new KeyStore({ file, safeStorage: safe() });
  assert.equal(await store().save(keys), true);
  const before = readFileSync(file), back = unreadable(file);
  try {
    const api = async () => assert.fail('서버에 묻기 전에 멈춤');
    assert.deepEqual(await restoreSaved({ keyStore: store(), api, serverUrl: SERVER, token: 't' }), { status: 'offline', unread: true });
  } finally { back(); }
  assert.ok(readFileSync(file).equals(before));
  const fs = (await import('node:fs')).default, real = fs.renameSync, { syncBuiltinESMExports } = await import('node:module');
  fs.renameSync = () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); }; syncBuiltinESMExports();
  try { assert.equal(await store().save({ ...keys, userId: 4 }), false); } finally { fs.renameSync = real; syncBuiltinESMExports(); }
  assert.ok(readFileSync(file).equals(before));
  assert.ok(await store().load({ serverUrl: SERVER }));
  writeFileSync(`${file}.tmp`, before); // 적는 순간 꺼짐
  store().clear();
  assert.deepEqual(readdirSync(dir), [], '로그아웃하면 적다 만 열쇠도 남지 않음');
});

// ---------- main.mjs 의 조각을 그대로 돌려요
const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (from, to) => { const i = main.indexOf(from), j = main.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return main.slice(i, j); };

const limits = (file, fs, readKept) => new Function('LIMIT_WAITS_FILE', 'appLog', 'readKept', 'writeFileSync', 'renameSync', `${cut('const limitStore = {', '\n};')}\n};\nreturn limitStore;`)(file, { warn() {} }, readKept, fs.writeFileSync, fs.renameSync);
test('한도 기다림: 켤 때 못 읽었으면 덮지 않고, 읽히면 앞의 것도 파일에 함께 남겨요', async () => {
  const { readKept } = await import('../electron/readKept.mjs');
  const fs = await import('node:fs');
  const file = join(mkdtempSync(join(tmpdir(), 'ohabout-unread-')), 'limit-waits.json');
  const store = limits(file, fs, readKept);
  writeFileSync(file, JSON.stringify([{ scope: 1, at: 1 }, { scope: 2, at: 2 }]));
  const back = unreadable(file);
  try { assert.deepEqual(store.load(), []); store.save([{ scope: 2, at: 9 }]); } finally { back(); }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map((x) => x.at), [1, 2]);
  store.save([{ scope: 2, at: 9 }]);
  store.save([{ scope: 2, at: 9 }, { scope: 3, at: 3 }]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map((x) => [x.scope, x.at]), [[2, 9], [3, 3], [1, 1]]);
  store.save([]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map((x) => x.at), [1], '이번 실행에 새로 정한 범위의 앞의 것은 되살리지 않음');
});

test('한도 기다림: 못 읽은 채 켠 실행에서 사람이 이어 한 대화·지운 계정은 앞의 것에서도 빠지고, 남은 것은 다음에 켜도 저절로 돌지 않고 물어요', async () => {
  const { readKept } = await import('../electron/readKept.mjs'), { LimitWaits } = await import('../electron/limitWait.mjs'), fs = await import('node:fs');
  const file = join(mkdtempSync(join(tmpdir(), 'ohabout-unread-')), 'limit-waits.json'), hour = 3600e3;
  let now = Date.now(); const fired = [];
  const start = () => { const s = limits(file, fs, readKept), w = new LimitWaits({ now: () => now, setTimer: () => 0, clearTimer() {}, load: s.load, save: s.save, account: () => 'A', fire: async (scope) => { fired.push(scope); } }); w.start(); return w; };
  const row = (scope, account, state, more) => ({ scope, platform: 'claude', account, kind: `k${scope}`, resetAt: now + hour, state, n: 0, hitAt: now, usedAt: now, ...more });
  const left = () => JSON.parse(readFileSync(file, 'utf8')).map((x) => [x.scope, x.account, x.state]);
  const seed = () => { writeFileSync(file, JSON.stringify([row(5, 'A', 'scheduled'), row(6, 'A', 'scheduled'), row(7, 'A', 'cancelled'), row(8, 'B', 'scheduled', { title: 'B 의 일' }), row(9, 'A', 'offer')])); const back = unreadable(file); try { return start(); } finally { back(); } };
  seed().supersede(5); // 다른 저장이 없어도 바로 빠짐
  assert.deepEqual(left(), [[6, 'A', 'confirm'], [7, 'A', 'cancelled'], [8, 'B', 'confirm'], [9, 'A', 'offer']]);
  start(); now += 2 * hour;
  const w = start(); w.tick(); await sleep(5);
  assert.deepEqual([fired, w.get(6).state], [[], 'confirm']);
  now = Date.now();
  const d = seed(); d.drop(6); d.supersede(8); d.hit(1, { platform: 'codex', resetAt: now + hour });
  assert.deepEqual(left().map((x) => x[0]), [1, 5, 7, 8, 9], '다른 계정의 같은 번호는 그대로');
  d.forget('B'); assert.deepEqual(left().map((x) => x[0]), [1, 5, 7, 9]);
  d.forget('A'); assert.deepEqual(left(), []);
  writeFileSync(file, JSON.stringify([row(5, 'A', 'scheduled'), row(6, 'A', 'scheduled')])); const back = unreadable(file); // 이어 한 뒤에야 읽힘
  let late; try { late = start(); late.supersede(5); } finally { back(); }
  late.hit(1, { platform: 'codex', resetAt: now + hour });
  assert.deepEqual(left().map((x) => x[0]), [1, 6]);
});

test('조정부의 기기 번호는 쓸 때 읽어요: 설정을 못 읽은 채 켰다가 읽히면 제 번호로 돌아와요', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs'), disk = fakeDisk(), me = { id: 1, name: '윤시험' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: '윤시험' }], flow: false });
  let now = '잠깐 만든 번호';
  const o = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: () => now, deps: { store: disk.store, logs: disk.logs } });
  try { assert.equal(o.deviceId, '잠깐 만든 번호'); now = '제 번호'; assert.equal(o.deviceId, '제 번호'); } finally { o.stop(); }
  assert.match(main, /new Orchestrator\(\{[^\n]*deviceId: \(\) => String\(store\.get\('deviceId'\)/);
});

test('설정을 못 읽은 동안: 되살리기는 아무것도 지우지 않고 offline, 화면에는 계정 목록 대신 null. 로그인해도 다른 계정이 보내지 않은 것을 지우지 않아요', async () => {
  const handlers = {}, m = { unread: true, did: [] };
  const store = { unread: () => m.unread, openSecrets: async () => m.did.push('open'), get: (k) => (k === 'token' ? 't' : '') };
  const env = { accountDeletion: { peek: async () => [] }, shouldCheckOnStart: () => false, vault: { unlocked: false }, store, handle: (k, f) => { handlers[k] = f; }, startKeys: null, held: { list: () => [] }, keepPurge: { purgeOnStart: async () => {} }, accountList: () => [{ serverUrl: 's', userId: 1, email: 'e' }], oldKeys: true };
  const code = [main.match(/^let configShut = [^\n]*/m)[0], cut("handle('auth:restore'", 'const authApi'), cut("handle('account:owners'", '// 저장된 계정마다')].join('\n');
  new Function('env', `with (env) { ${code} }`)(new Proxy(env, { has: (o, k) => typeof k === 'string' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : () => { m.did.push(String(k)); }), set: (o, k, v) => { o[k] = v; return true; } }));
  const event = { sender: {} };
  assert.deepEqual([await handlers['auth:restore'](event), handlers['account:owners'](), m.did], [{ status: 'offline', unread: true }, null, []]);
  m.unread = false;
  assert.deepEqual([await handlers['auth:restore'](event), m.did[0], handlers['account:owners']().length], [{ status: 'sealed' }, 'open', 1]);
  assert.match(main, /if \(!store\.lostAccounts\(\)\) dropUnsentExcept\(/);
});

test('이 Mac 의 기록을 못 읽는 동안에는 남의 질문을 스스로 다시 조사하지 않고, 읽히면 맡아요', async () => {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: '윤시험' }, { userId: 2, name: '김질문' }], flow: false });
  const disk = fakeDisk(); let shut = true;
  disk.logs.unreadLog = () => shut;
  const app = startApp(server, { id: 1, name: '윤시험' }, { disk, ai: () => '[제목] 취소 범위\n[공유] 전체 취소만 다뤄요.\n- 부분 취소는 다음 분기\n[조사한 곳] docs/plan.md:3\n[메모] 기획 1절' });
  try {
    await app.orch.sync();
    const q = server.post(2, { kind: 'question', targetUserId: 1, body: '범위가 어디까지인가요?' }).messages[0];
    await sleep(60);
    assert.equal(app.calls.length, 0);
    shut = false;
    await app.orch.sync();
    await until(() => app.calls.length === 1 && server.messages.some((x) => x.kind === 'ai_draft' && x.parentId === q.id), '읽힌 뒤의 답');
  } finally { app.orch.stop(); }
});

// ---------- 화면
const FAIL = say('solo.ui.histFailed');

test('작업 공간을 열었는데 기록을 못 읽으면 빈 대화 대신 까닭과 [다시 시도], 그사이 주고받은 줄 위에도. 다시 읽히면 그대로 이어 보여요', async (t) => {
  let ok = false, onLog = () => {};
  const row = (id, text) => ({ id, type: 'me', text, at: '2026-12-28T00:00:00Z' });
  const kept = new Map(); globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  t.after(() => { delete globalThis.localStorage; });
  const s = await mac(t, Mac, { room: {
    aiLog: async () => { if (!ok) throw new Error(FAIL); return [row('a', '앞의 말')]; },
    wsInfo: async () => ({ has: true, available: true, platform: 'claude' }), aiLive: async () => null, onAiLog: (fn) => { onLog = fn; return () => {}; },
  } });
  const make = s.doc.createElement;
  s.doc.createElement = (tag) => { const el = make(tag); if (tag === 'canvas') el.getContext = () => ({ measureText: (x) => ({ width: x.length * 7 }) }); return el; };
  await s.open(Mac.WorkspaceTab, { skey: 'solo:claude:0b6f2c1e-8a44-4d0e-9d6b-2f8f0c1a7e55', channel: { roomId: 7, title: '로그인', dm: false, workspace: true }, sessionAi: 'claude', draftKey: 'k', visible: true, onOpenAi() {}, onToast() {} });
  await s.run(() => sleep(20));
  assert.ok(s.text().includes(FAIL), s.text());
  await s.run(() => onLog({ roomId: 7, entry: row('b', '그사이 말') }));
  assert.ok(s.text().includes(FAIL) && s.text().includes('그사이 말'), s.text());
  ok = true;
  await s.on('.fail-row button', 'onClick');
  await s.run(() => sleep(20));
  assert.ok(!s.text().includes(FAIL) && s.text().includes('그사이 말') && s.text().includes('앞의 말'), s.text());
});

test('저장된 로그인을 읽지 못했으면 연결 화면이 서버 대신 그 까닭을 바로 말하고, 읽히면 전처럼 서버에 연결하는 중. 바꾸기·메시지 보관소도 까닭대로', async (t) => {
  const s = await mac(t, Mac, { room: {} });
  const show = (unread, tries) => s.open(Mac.ConnectScreen, { serverUrl: SERVER, tries, unread, onRetry() {}, onSignOut() {} });
  for (const tries of [1, 9]) {
    await show(true, tries);
    assert.ok(s.text().includes(say('auth.connect.unread')) && s.text().includes(say('auth.connect.retryNow')) && s.text().includes(say('account.signOut')), s.text());
    assert.ok(![say('auth.connect.connecting'), say('auth.connect.offTitle')].some((x) => s.text().includes(x)), s.text());
  }
  await show(false, 1);
  assert.ok(s.text().includes(say('auth.connect.connecting')) && !s.text().includes(say('auth.connect.unread')), s.text());
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /setLoginUnread\(!!r\.unread\);\n\s*if \(r\.status === 'offline'\) return setBoot\('offline'\);/);
  assert.equal(app.match(/r\.unread \? 'nav\.app\.acctUnread'/g).length, 2, '계정 바꾸기의 두 자리');
  assert.match(main, /if \(r\.status === 'offline'\) return \{ status: 'offline', \.\.\.\(r\.unread \? \{ unread: true \} : \{\}\) \};/);
  const from = app.indexOf('const take = (st) => setStoreWarn('), line = app.slice(from, app.indexOf('\n', from));
  const warned = (problem) => { let v; new Function('setStoreWarn', 'st', `${line} take(st);`)((x) => { v = x; }, { problem }); return v; };
  assert.deepEqual(['read', 'write', 'locked', ''].map(warned), ['read', 'write', '', '']);
  assert.match(app, /storeWarn === 'read' \? 'nav\.app\.storeUnread' : 'nav\.app\.storeFailing'/);
  const at = (file) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
  assert.match(at('WorkspacePanel.jsx'), /logFail=\{log\.logFail\} startFirst=\{wsGate\}/, '작업 공간을 열기 전의 시작 화면에서는 그 위에 한 줄');
  assert.match(at('AiChat.jsx'), /\{logFail && \(blank && !startFirst \? <LoadFail [^>]*onRetry=\{logFail\} \/> : <FailRow [^>]*onRetry=\{logFail\} \/>\)\}/);
});
