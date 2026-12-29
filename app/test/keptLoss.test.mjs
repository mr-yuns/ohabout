// 남겨 둔 파일이 말없이 사라지지 않는지: 목록이 상함, 기록 열쇠가 풀리지 않음, 열쇠나 목록을 이번에만 못 읽음, 줄 서 있던 지시를 못 읽음.
// 실제 privateLog·FileKeep·QueueKeep·main 의 kept:list·화면의 keptFiles.js 를 이어서 껐다 켜요(키체인만 흉내).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import * as logs from '../electron/privateLog.mjs';
import { FileKeep } from '../electron/fileKeep.mjs';
import { QueueKeep } from '../electron/queueKeep.mjs';
import { ASIDE_KEEP, ASIDE_MS } from '../electron/aside.mjs';
import { closeFiles, reviveFiles, savedFileIds } from '../src/lib/keptFiles.js';
import { LEFT_FOR_GOOD } from '../electron/heldLogins.mjs';

const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i > 0, a); const j = src.indexOf(b, i); assert.ok(j > i, b); return src.slice(i, j); };
const URL_ = 'https://a.test'; const KEY = `draft:${URL_}:7:5`; const IDS = `${KEY}:unsent:files`;
const storageOf = () => Object.create({ getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; } });
/** 열쇠 하나로 잠그는 가짜 키체인. up: 이번 실행에서 쓸 수 있는지 */
function keychain() {
  const s = { up: true, k: crypto.randomBytes(32), isEncryptionAvailable: () => s.up };
  s.encryptString = (t) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', s.k, iv); const b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]); };
  s.decryptString = (b) => { const d = crypto.createDecipheriv('aes-256-gcm', s.k, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  return s;
}
function mac() {
  const root = mkdtempSync(join(tmpdir(), 'kept-loss-'));
  const m = { root, safe: keychain(), storage: storageOf(), warns: [], max: undefined };
  logs.configure({ dir: join(root, 'private'), safeStorage: m.safe });
  m.dir = join(root, 'private', crypto.createHash('sha1').update(URL_).digest('hex').slice(0, 10), '7');
  /** 앱을 (다시) 켬 → 입력칸에 돌아온 파일 이름들 */
  m.boot = async () => {
    await logs.setScope(null, null); closeFiles();
    let keyAside = ''; m.told = [];
    logs.setProblemHandler((k, detail) => { if (k === 'key') keyAside = detail; });
    await logs.setScope(URL_, 7);
    const warn = (t, e) => m.warns.push(`${t} ${e?.code || e?.message}`); const kind = (id) => `f.${id.replaceAll('-', '')}`;
    m.keep = new FileKeep({ dir: logs.scopeDir, seal: (id, b) => logs.sealLocalAsync(1, kind(id), b), open: (id, b) => logs.openLocalAsync(1, kind(id), b), sealList: (b) => logs.sealLocal(1, 'files', b), openList: (b) => logs.openLocal(1, 'files', b), warn, ...(m.max ? { max: m.max } : {}) });
    m.queue = new QueueKeep({ dir: logs.scopeDir, seal: (b) => logs.sealLocal(1, 'queue', b), open: (b) => logs.openLocal(1, 'queue', b), dropFiles: (ids) => m.keep.drop(ids), warn });
    m.keep.load(keyAside); m.queue.load();
    const calls = {};
    new Function('handle', 'orchestrator', 'fileKeep', 'queueKeep', 'restage', 'adoptKept', 'keptRoomFile', 'send', 't', `${cut('const PHONE_KEEP_MS', '\n')}${cut('const phoneRows', '\n')}${cut("handle('kept:list'", "handle('kept:drop'")}`)((n, f) => { calls[n] = f; }, { me: { id: 7 } }, m.keep, m.queue, (r) => r, async () => {}, (r) => r, (_ch, { text }) => m.told.push(text), (k) => k);
    m.list = calls['kept:list'];
    const back = []; const saved = savedFileIds(m.storage);
    await reviveFiles({ mine: (k) => k.startsWith(KEY), list: async () => m.list(saved), put: (_k, files) => back.push(...files.map((f) => f.name)), storage: m.storage });
    return back;
  };
  m.attach = async (names, group = 'room') => {
    const ids = [];
    for (const name of names) { const id = crypto.randomUUID(); assert.ok(await m.keep.put(id, Buffer.from(`${name} 내용`), { placeOk: '', group, roomId: 5, name, mime: 'text/plain' })); ids.push(id); }
    return ids;
  };
  /** 세 파일을 붙이고 글을 쓰다 만 상태 */
  m.write = async () => { await m.boot(); m.ids = await m.attach(['가.txt', '나.txt', '다.txt']); m.storage.setItem(IDS, JSON.stringify(m.ids)); logs.appendLog(5, { type: 'me', text: '기록' }); return m; };
  m.aside = () => readdirSync(m.dir).filter((n) => n.startsWith('broken-')).sort();
  /** 옆에 치워 둔 우리 파일의 수(at: 그 폴더에서만) */
  m.inside = (at) => (at ? [at] : m.aside().map((n) => join(m.dir, n))).flatMap((d) => { try { return readdirSync(join(d, 'files')); } catch { return []; } }).filter((n) => m.ids.includes(n.replace(/\.bin$/, ''))).length;
  m.saved = () => JSON.parse(m.storage.getItem(IDS) || '[]').length;
  m.file = (n) => join(m.dir, 'files', n);
  return m;
}
const ALL = ['가.txt', '나.txt', '다.txt'];

test('그대로 껐다 켜면 셋 다 돌아옴', async () => {
  const m = await mac().write();
  assert.deepEqual([await m.boot(), m.saved(), m.aside(), m.warns], [ALL, 3, [], []]);
});

test('목록이 반만 써졌거나 사라졌으면: 파일을 지우지 않고 옆에 치워 둔 채 새로 시작하고, 새로 붙인 것은 그대로 남음', async () => {
  for (const spoil of [(f) => truncateSync(f, Math.floor(statSync(f).size / 2)), (f) => writeFileSync(f, ''), (f) => rmSync(f)]) {
    const m = await mac().write();
    spoil(m.file('list.bin'));
    assert.deepEqual([await m.boot(), m.aside().length, m.inside()], [[], 1, 3]);
    assert.deepEqual([m.warns.length, m.told], [1, ['main.fileKeep.missed']], '붙여 둔 것이 빠졌다고 한 번 알림');
    const [id] = await m.attach(['새것.txt']); m.storage.setItem(IDS, JSON.stringify([id]));
    assert.deepEqual([await m.boot(), m.inside(), m.told], [['새것.txt'], 3, []]);
  }
});

test('기록 열쇠가 풀리지 않으면: 열쇠·기록과 함께 옆에 치워 두고 새 열쇠로 시작함', async () => {
  const m = await mac().write();
  m.queue.add(5, { id: 'q', kind: 'chat', text: '줄 선 지시' }); m.queue.flush();
  m.safe.k = crypto.randomBytes(32);
  assert.deepEqual([await m.boot(), m.inside(), m.told], [[], 3, ['main.fileKeep.missed']]);
  assert.deepEqual(readdirSync(join(m.dir, m.aside()[0])).sort(), ['files', 'key.bin', 'queue.bin', 'room-5.bin']);
  const [id] = await m.attach(['새것.txt']); m.storage.setItem(IDS, JSON.stringify([id]));
  assert.deepEqual([await m.boot(), m.inside()], [['새것.txt'], 3]);
});

test('이번에만 열쇠나 목록을 못 읽으면: 화면이 적어 둔 번호도 파일도 건드리지 않고, 다음에 켜면 그대로 돌아옴', async () => {
  for (const [off, on] of [[(m) => { m.safe.up = false; }, (m) => { m.safe.up = true; }], [(m) => chmodSync(m.file('list.bin'), 0), (m) => chmodSync(m.file('list.bin'), 0o600)]]) {
    const m = await mac().write();
    off(m);
    assert.deepEqual([await m.boot(), m.list([]), m.saved(), m.keep.ready], [[], null, 3, false]);
    m.keep.only([]); m.keep.drop(m.ids);
    assert.equal(await m.keep.put(crypto.randomUUID(), Buffer.from('x'), { placeOk: '', name: 'x' }), null, '다음에 읽을 목록을 덮지 않음');
    m.queue.add(5, { id: 'q', kind: 'chat', text: '이번 지시' }); m.queue.flush();
    on(m);
    assert.deepEqual([await m.boot(), m.saved(), m.aside()], [ALL, 3, []]);
  }
});

test('준비 전에는 목록을 모른다고 답함: 켜자마자 물어도 비었다고 하지 않음', async () => {
  const m = await mac().write();
  const keep = new FileKeep({ dir: () => '', openList: () => null });
  assert.equal(keep.ready, false); keep.load(); assert.equal(keep.ready, false);
  const late = new FileKeep({ dir: logs.scopeDir, openList: (b) => logs.openLocal(1, 'files', b) });
  assert.equal(late.ready, false, '아직 읽지 않음'); late.only([]); late.load();
  assert.deepEqual([late.ready, late.list().length], [true, 3]);
  assert.equal(m.inside(m.dir), 3);
});

test('줄 서 있던 지시를 읽지 못하면: 그 지시의 파일을 주인 없는 것으로 보고 지우지 않음(상했으면 옆에 두고, 이번에만 못 읽으면 그대로)', async () => {
  const m = await mac().write();
  const [id] = await m.attach(['지시의 것.txt'], 'ai'); m.ids.push(id);
  m.queue.add(5, { id: 'q', kind: 'chat', text: '줄 선 지시', kept: [{ id }] }); m.queue.flush();
  const file = join(m.dir, 'queue.bin');
  chmodSync(file, 0);
  assert.deepEqual([await m.boot(), m.keep.list().length], [ALL, 4]);
  chmodSync(file, 0o600);
  assert.deepEqual([await m.boot(), m.queue.take().map((x) => x.text), m.keep.list().length], [ALL, ['줄 선 지시'], 4]);
  truncateSync(file, 10);
  assert.deepEqual([await m.boot(), m.keep.list().length, m.inside()], [ALL, 3, 1]);
  assert.deepEqual(m.aside().flatMap((n) => readdirSync(join(m.dir, n))).sort(), ['files', 'queue.bin']);
  assert.deepEqual([await m.boot(), m.inside()], [ALL, 1]);
});

test('쓰다가 꺼져도 앞의 목록이 온전함: 임시 파일만 상하고, 다음에 켤 때 치움', async () => {
  const m = await mac().write();
  writeFileSync(m.file('list.bin.tmp'), 'half'); writeFileSync(m.file(`${crypto.randomUUID()}.bin.tmp`), 'half');
  assert.deepEqual([await m.boot(), readdirSync(join(m.dir, 'files')).length, m.aside()], [ALL, 4, []]);
  for (const f of ['aside', 'fileKeep', 'queueKeep']) {
    const code = readFileSync(new URL(`../electron/${f}.mjs`, import.meta.url), 'utf8');
    if (f === 'aside') assert.match(code, /fsyncSync\(fd\)[\s\S]*renameSync\([\s\S]*\.sync\(\)[\s\S]*await rename\(/, '디스크에 다 내려간 뒤에 이름을 바꿈');
    else assert.doesNotMatch(code, /\bwriteFile(Sync)?\(/, `${f}: 곧바로 덮어쓰지 않음`);
  }
});

test('치워 둔 것의 한도: 최근 몇 개와 며칠, 한 계정이 둘 수 있는 양까지만. 내 AI 기록과 열쇠는 그대로 둠', async () => {
  const m = await mac().write();
  const put = (at, size = 10) => { const d = join(m.dir, `broken-${new Date(at).toISOString().replace(/[:.]/g, '-')}`); mkdirSync(join(d, 'files'), { recursive: true }); writeFileSync(join(d, 'files', 'x.bin'), Buffer.alloc(size)); writeFileSync(join(d, 'queue.bin'), 'q'); return d; };
  const left = () => m.aside().filter((n) => readdirSync(join(m.dir, n)).includes('files')).length;
  const now = Date.now();
  const old = put(now - ASIDE_MS - 1000); writeFileSync(join(old, 'key.bin'), 'k');
  for (let i = 1; i <= ASIDE_KEEP + 1; i += 1) put(now - i * 60e3);
  utimesSync(old, new Date(), new Date());
  assert.deepEqual(await m.boot(), ALL);
  assert.equal(left(), ASIDE_KEEP);
  assert.deepEqual(readdirSync(old), ['key.bin'], '내 AI 기록과 그 열쇠는 이 정리로 지우지 않음');
  assert.equal(m.aside().length, ASIDE_KEEP + 1, '빈 폴더는 남기지 않음');
  m.max = 100; put(now - 1000, 95);
  await m.boot();
  assert.equal(left(), 1, '양을 넘으면 오래된 것부터');
  m.max = 50; await m.boot();
  assert.equal(left(), 1, '가장 최근 것은 크기로 지우지 않음(잠긴 크기는 붙일 때 센 것보다 조금 큼)');
});

test('붙여 둔 파일을 읽지 못했다는 알림은 그 파일이 입력칸이나 보낼 글에 붙어 있었을 때만', async () => {
  const words = mac(); await words.boot(); logs.appendLog(5, { type: 'me', text: '글만' }); words.storage.setItem(KEY, '쓰던 글');
  words.safe.k = crypto.randomBytes(32);
  assert.deepEqual([await words.boot(), words.aside().length, words.told], [[], 1, []], '글만 있던 때');
  const loose = await mac().write(); loose.storage.removeItem(IDS); // 어디에도 붙어 있지 않은 것
  truncateSync(loose.file('list.bin'), 5);
  assert.deepEqual([await loose.boot(), loose.told], [[], []]);
  const queued = mac(); await queued.boot(); const ids = await queued.attach(['지시의 것.txt'], 'ai');
  queued.queue.add(5, { id: 'q', kind: 'chat', text: '줄 선 지시', kept: [{ id: ids[0] }] }); queued.queue.flush();
  truncateSync(queued.file('list.bin'), 5);
  assert.deepEqual([await queued.boot(), queued.told], [[], ['main.fileKeep.missed']], '줄 서 있던 지시의 것');
  const fine = await mac().write();
  assert.deepEqual([await fine.boot(), fine.told], [ALL, []]);
});

test('로그아웃하면 치워 둔 파일까지 지움: 열쇠를 못 쓰는 실행에서도, 세워 둔 계정도. 내 AI 기록은 그대로', async () => {
  const gone = (m) => [readdirSync(m.dir).filter((n) => ['files', 'queue.bin'].includes(n)), m.inside(), readdirSync(m.dir).some((n) => /^room-5\.bin$|^broken-/.test(n))];
  for (const [how, off] of [['지금 계정', () => {}], ['열쇠를 못 쓰는 실행', (m) => { m.safe.up = false; }]]) {
    const m = await mac().write();
    m.safe.k = crypto.randomBytes(32); await m.boot(); await m.attach(['새것.txt']); logs.appendLog(5, { type: 'me', text: '기록' });
    assert.equal(m.inside(), 3);
    off(m); await m.boot();
    new Function('queueKeep', 'fileKeep', 'dropUnsent', `${cut('const clearUnsent = ', '\n')}\nclearUnsent();`)(m.queue, m.keep, logs.dropUnsent);
    assert.deepEqual(gone(m), [[], 0, true], how);
  }
  const m = await mac().write();
  m.safe.k = crypto.randomBytes(32); await m.boot(); await m.attach(['새것.txt']);
  await logs.setScope('https://b.test', 9);
  logs.dropUnsent(URL_, 7);
  assert.deepEqual(gone(m), [[], 0, true]);
  assert.equal(src.match(/fileKeep\.clear\(\)/g).length, 3, '로그아웃은 모두 clearUnsent 를 거침(나머지 둘은 폴더째 지우는 wipeLiveAccount)');
  assert.match(src, /await wipeLogs\(\);\n\s*if \(epoch !== orchestrator\.epoch\) throw [^\n]*\n\s*queueKeep\.clear\(\); fileKeep\.clear\(\);/, '지우는 사이에 붙인 것도 지움');
});

test('로그인이 끝난 계정을 두고 다른 계정이 로그인하면 그 계정의 글과 함께 파일·지시도 지움. 세워 둔 계정의 것과 내 AI 기록은 그대로', async () => {
  const m = await mac().write();
  const at = (url, user) => join(m.root, 'private', crypto.createHash('sha1').update(url).digest('hex').slice(0, 10), String(user));
  const parked = [at(URL_, 8), at('https://old.test', 9)]; // 서버 번호를 몰랐을 때의 주소로 남은 계정도
  for (const dir of parked) { mkdirSync(join(dir, 'files'), { recursive: true }); writeFileSync(join(dir, 'files', 'x.bin'), 'x'); }
  mkdirSync(join(m.root, 'private', '기타', '7', 'files'), { recursive: true });
  await logs.setScope('https://b.test', 3);
  logs.dropUnsentExcept([{ base: 'https://b.test', userId: 3 }, { base: URL_, userId: 8 }, { base: 'ohabout-server:1', serverUrl: 'https://old.test', userId: 9 }]);
  assert.deepEqual(readdirSync(m.dir).filter((n) => ['files', 'queue.bin'].includes(n)), []);
  assert.ok(readdirSync(m.dir).includes('room-5.bin') && readdirSync(m.dir).includes('key.bin'));
  for (const dir of parked) assert.deepEqual(readdirSync(join(dir, 'files')), ['x.bin']);
  assert.ok(readdirSync(join(m.root, 'private', '기타', '7')).includes('files'), '우리가 만든 자리가 아니면 건드리지 않음');
  assert.match(cut('async function startSession(', 'async function platformProbe('), /putAccount\(\{[^\n]*\n\s*held\.signedIn\([^\n]*\n\s*if \(!store\.lostAccounts\(\)\) dropUnsentExcept\(\[\.\.\.accountList\(\), \.\.\.held\.list\(\)\]\);/, '화면이 글을 지우는 때와 같음(App.jsx dropStrayDrafts)');
});

test('다른 기기에서 이 Mac 을 내보내면 로그아웃처럼 지움: 켜져 있을 때도, 꺼져 있던 동안에도. 만료·비밀번호 바꿈은 남김', () => {
  const forGood = (reason) => LEFT_FOR_GOOD.has(reason);
  assert.deepEqual(['logout', 'disabled', 'account_deleted', 'device_removed', 'expired', 'password_changed', 'password_reset', 'password_recovered', undefined].filter(forGood), ['logout', 'disabled', 'account_deleted', 'device_removed']);
  assert.match(cut('async function expireSession(', "conn.on('unauthorized'"), /if \(LEFT_FOR_GOOD\.has\(reason\)\) clearUnsent\(\); else \{ queueKeep\.close\(\); fileKeep\.close\(\); \}/);
  assert.match(cut("handle('auth:restore'", '// 비밀번호는 방 서버로'), /endStoredLogin\(r\.reason\);/); // 하는 일은 heldLogins.test.mjs
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /resetSession\(!\['logout', 'disabled', 'device_removed', \.\.\.DELETED_REASONS\]\.includes\(reason\)\)/);
});
