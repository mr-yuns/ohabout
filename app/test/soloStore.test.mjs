// 홈 세션의 이 Mac 전용 정보(electron/soloStore.mjs): 계정별 파일, 아는 칸만 저장, 세션 번호로 찾기, 최근 폴더, 지우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kept } from '../electron/keptSave.mjs';
import { SoloStore, RECENT_FOLDERS_MAX, SOLO_SESSIONS_MAX } from '../electron/soloStore.mjs';

const K1 = 'solo:claude:new-3f2a9c10-7b1d-4e55-9a01-0c2d4e6f8a10';
const K2 = 'solo:codex:019a3b5c-aaaa-7bbb-8ccc-0123456789ab';

test('로그인하지 않았으면 쓰지 않고, 계정마다 다른 파일에 나만 읽을 수 있게 둡니다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
  const s = new SoloStore(dir);
  assert.equal(s.put(K1, { ai: 'claude', cwd: '/work/a' }), null);
  s.setScope('http://one.test', 7);
  const meta = s.put(K1, { ai: 'claude', cwd: '/work/a', at: 10, hack: 'x', n: 99 });
  assert.deepEqual(meta, { n: 1, ai: 'claude', cwd: '/work/a', at: 10 }); // 모르는 칸과 번호(n)는 받지 않음
  assert.equal(statSync(s.file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(s.file, 'utf8').includes('hack'));
  // 다른 계정에는 보이지 않음
  s.setScope('http://one.test', 8);
  assert.equal(s.get(K1), null);
  s.setScope('http://one.test', 7);
  assert.equal(s.get(K1).cwd, '/work/a');
  // 로그아웃해도 파일은 남음(방별 상태와 같은 기준)
  s.setScope(null, null);
  assert.equal(s.get(K1), null);
  s.setScope('http://one.test', 7);
  assert.equal(s.get(K1).n, 1);
});

test('세션 번호로 범위 이름을 찾고, 칸을 지우고, 모양이 맞지 않는 이름은 받지 않습니다', () => {
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  s.setScope('http://one.test', 1);
  s.put(K1, { ai: 'claude', cwd: '/w', fresh: true });
  s.put(K1, { sessionId: 'abc-123', fresh: undefined, name: '이름' });
  assert.deepEqual(s.get(K1), { n: 1, ai: 'claude', cwd: '/w', sessionId: 'abc-123', name: '이름' });
  assert.equal(s.keyOf('claude', 'abc-123'), K1);
  assert.equal(s.keyOf('codex', 'abc-123'), '');
  assert.equal(s.put('__proto__', { ai: 'claude' }), null);
  assert.equal(s.put('solo:gpt:x', { ai: 'claude' }), null);
  s.put(K2, { ai: 'codex', cwd: '/w2' });
  assert.equal(s.get(K2).n, 2);
  assert.equal(s.all().length, 2);
});

test('고정은 기존 세션의 로컬 표시만 바꾸고 최근 사용 시각과 계정 범위를 건드리지 않습니다', () => {
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  s.setScope('http://one.test', 1);
  s.put(K1, { ai: 'claude', sessionId: 'abc-123', cwd: '/w', at: 42 });
  assert.equal(s.setPinned(K1, true), true);
  assert.deepEqual(s.get(K1), { n: 1, ai: 'claude', sessionId: 'abc-123', cwd: '/w', at: 42, pinned: true });
  assert.equal(s.setPinned(K1, false), true);
  assert.equal(s.get(K1).pinned, undefined);
  assert.equal(s.setPinned('solo:claude:missing-11111111-1111-4111-8111-111111111111', true), false);
  s.setScope('http://one.test', 2);
  assert.equal(s.get(K1), null);
});

test('고정한 메타는 500개 상한 정리에서도 보존됩니다', () => {
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  s.setScope('http://one.test', 1);
  s.put(K1, { ai: 'claude', sessionId: 'keep', cwd: '/w', at: 1, pinned: true });
  for (let i = 0; i < 500; i++) s.put(`solo:claude:old-${String(i).padStart(4, '0')}`, { ai: 'claude', sessionId: `old-${i}`, cwd: '/w', at: i + 2 });
  assert.equal(s.get(K1).pinned, true);
  assert.equal(s.all().length, 501, '고정은 500개에 세지 않음');
  s.put('solo:claude:last', { ai: 'claude', sessionId: 'last', cwd: '/w', at: 1000 });
  assert.deepEqual([s.all().length, s.get(K1).pinned, s.get('solo:claude:old-0000')], [501, true, null]);
});

test('첫 질문 전의 실제 ohabout 세션은 고정 상태를 보존하고 빈 선택 키는 거절합니다', () => {
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  s.setScope('http://one.test', 1);
  s.put(K1, { ai: 'claude', cwd: '/w', fresh: true });
  assert.equal(s.setPinned(K1, true), true);
  assert.equal(s.get(K1).pinned, true);
  assert.equal(s.setPinned('solo:claude:new-99999999-9999-4999-8999-999999999999', true), false);
});

test('고정 IPC는 boolean이 아닌 입력을 임의로 false로 바꾸지 않습니다', async () => {
  const { readFileSync } = await import('node:fs');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /soloPin: \(key, pinned, id\) => call\('solo:pin', key, pinned, id\)/);
});

test('읽지 않은 답은 불투명한 번호만 계정별로 저장하고, 같은 번호로 한 번만 지웁니다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
  const s = new SoloStore(dir);
  s.setScope('http://one.test', 1);
  s.put(K1, { ai: 'claude', cwd: '/w', unreadReply: 'reply-a', unreadDigest: 'digest-a' });
  assert.deepEqual(s.get(K1), { n: 1, ai: 'claude', cwd: '/w', unreadReply: 'reply-a', unreadDigest: 'digest-a' });
  assert.equal(s.readReply(K1, 'wrong'), false);
  assert.equal(s.get(K1).unreadReply, 'reply-a');
  assert.equal(s.readReply(K1, 'reply-a'), true);
  assert.equal(s.get(K1).unreadReply, undefined);
  assert.equal(s.get(K1).unreadDigest, undefined);
  assert.equal(s.readReply(K1, 'reply-a'), false);
  s.setScope('http://one.test', 2);
  assert.equal(s.get(K1), null);
});

test('세션이 정해진 수를 넘어 빠지면 그 세션을 알려요. 같은 대화를 다른 세션이 아직 쓰면 알리지 않아요', () => {
  const gone = [];
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')), { onDrop: (meta) => gone.push(meta.sessionId || '') });
  s.setScope('http://one.test', 1);
  s.hold();
  for (let i = 0; i < SOLO_SESSIONS_MAX; i++) s.put(`solo:cursor:${i}`, { ai: 'cursor', sessionId: i === 1 ? 's-400' : i === 2 ? undefined : `s-${i}`, at: i + 1 });
  assert.deepEqual(gone, []);
  for (let i = 0; i < 4; i++) s.put(`solo:cursor:new-${i}`, { ai: 'cursor', sessionId: `new-${i}`, at: 1e6 + i });
  s.release();
  assert.deepEqual(gone, ['s-0', 's-3']);
  assert.equal(s.all().length, SOLO_SESSIONS_MAX);
});

test('최근 쓴 폴더는 최근 것부터 정해진 수만, 확인한 폴더를 기억하고, 지우면 파일이 없어집니다', () => {
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  s.setScope('http://one.test', 1);
  for (let i = 0; i < RECENT_FOLDERS_MAX + 3; i++) s.touchFolder(`/w/${i}`);
  s.touchFolder('/w/5');
  assert.equal(s.recentFolders().length, RECENT_FOLDERS_MAX);
  assert.equal(s.recentFolders()[0], '/w/5');
  s.touchFolder('relative');
  assert.ok(!s.recentFolders().includes('relative'));
  assert.equal(s.folderOk('/w/1'), false);
  s.markFolderOk('/w/1');
  assert.equal(s.folderOk('/w/1'), true);
  s.put(K1, { ai: 'claude', cwd: '/w/1' });
  const file = s.file;
  s.wipe();
  assert.ok(!existsSync(file));
  assert.equal(s.get(K1), null);
  assert.deepEqual(s.recentFolders(), []);
});

test('최근 쓴 폴더 빼기(x): 목록에서만 빼고 확인받은 기록·세션 정보는 그대로, 없는 폴더는 false', () => {
  const s = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  s.setScope('http://one.test', 1);
  s.touchFolder('/w/a');
  s.touchFolder('/w/b');
  s.markFolderOk('/w/a');
  s.put(K1, { ai: 'claude', cwd: '/w/a' });
  assert.equal(s.forgetFolder('/w/a'), true);
  assert.deepEqual(s.recentFolders(), ['/w/b']);
  assert.equal(s.folderOk('/w/a'), true);
  assert.equal(s.get(K1).cwd, '/w/a');
  assert.equal(s.forgetFolder('/w/a'), false);
  assert.equal(s.forgetFolder(null), false);
  // 다시 쓰면 다시 목록에 올라옴
  s.touchFolder('/w/a');
  assert.equal(s.recentFolders()[0], '/w/a');
});

test('최근 쓴 폴더 빼기 통로: 목록에 있는 경로만 받고 남은 목록(지금 있는 폴더만)을 돌려줌, 화면은 시작 화면 폴더 메뉴의 항목', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const h = main.slice(main.indexOf("handle('solo:forgetFolder'")).split('\nhandle(')[0];
  assert.match(h, /needUser\(\)/);
  assert.match(h, /!soloStore\.recentFolders\(\)\.includes\(folder\)\) throw/);
  const home = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /const folders = await window\.room\.soloForgetFolder\(folder\);/);
  assert.match(home, /onClick=\{\(\) => \{ setFolderMenu\(null\); onForgetFolder\(sessionFolder\); \}\}>/);
});

/** 수를 넘기는 세션 n 개(at 은 from 부터). ai 의 세션 번호는 `${tag}-${i}` */
const fill = (s, n, { ai = 'claude', tag = 'c', from = 1e6 } = {}) => { s.hold(); for (let i = 0; i < n; i++) s.put(`solo:${ai}:${tag}-${i}`, { ai, sessionId: `${tag}-${i}`, at: from + i }); s.release(); };
const dropStore = (dir, gone, keep) => new SoloStore(dir, { onDrop: (meta) => gone.push(meta.sessionId), keep });

test('500개를 넘으면 원본이 따로 있는 Claude·Codex 줄부터 빼고, 보관·안 읽은 답·고정·예약·열어 둔 ACP 대화는 넘더라도 남김', () => {
  const gone = [];
  const s = dropStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')), gone, () => new Set(['solo:cursor:open']));
  s.setScope('http://one.test', 1);
  const add = (id, more = {}) => s.put(`solo:cursor:${id}`, { ai: 'cursor', sessionId: id, at: 1, ...more });
  add('plain'); add('pinned', { pinned: true }); add('routine', { routine: { on: true } }); add('unread', { unreadReply: 'r' }); add('open');
  add('shelf'); s.setArchived('cursor', 'shelf', true);
  s.put('solo:claude:unread', { ai: 'claude', sessionId: 'cu', at: 1, unreadReply: 'r' });
  fill(s, SOLO_SESSIONS_MAX + 20);
  assert.equal(s.all().length, SOLO_SESSIONS_MAX + 6, '뺄 수 있는 것만 셈');
  assert.ok(s.get('solo:cursor:plain') && s.get('solo:claude:unread'), 'ACP 대화는 더 오래됐어도 나중');
  assert.ok(gone.every((id) => id.startsWith('c-')));
  gone.length = 0;
  fill(s, SOLO_SESSIONS_MAX, { ai: 'cursor', tag: 'n', from: 2e6 });
  assert.equal(gone.filter((id) => !id.startsWith('c-'))[0], 'plain', '그다음은 오래된 ACP 대화');
  for (const id of ['pinned', 'routine', 'unread', 'open', 'shelf']) assert.ok(s.get(`solo:cursor:${id}`), id);
  s.hold();
  for (const [key, meta] of s.all()) s.put(key, { unreadReply: meta.unreadReply || 'r' });
  s.release();
  gone.length = 0;
  const before = s.all().length;
  fill(s, 3, { ai: 'cursor', tag: 'more', from: 3e6 });
  assert.deepEqual([gone, s.all().length], [[], before + 3], '지울 수 없는 것이 500개여도 새 대화를 대신 빼지 않음');
});

test('보관한 대화나 안 읽은 답이 500개를 넘게 쌓여도 최근 대화의 기록은 지우지 않음. 뺄 수 있는 것이 501개면 가장 오래된 하나만', () => {
  for (const [name, held] of [['보관', (s, id) => s.setArchived('cursor', id, true)], ['안 읽은 답', (s, id) => s.put(`solo:cursor:${id}`, { unreadReply: 'r' })]]) for (const n of [495, 500, 600]) {
    const gone = [];
    const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
    const open = () => { const s = dropStore(dir, gone, () => new Set()); s.setScope('http://one.test', 1); return s; }; // 앱을 다시 켬: 열어 둔 것이 없음
    const s = open();
    s.hold();
    for (let i = 0; i < n; i++) { s.put(`solo:cursor:old-${i}`, { ai: 'cursor', sessionId: `old-${i}`, at: i + 1 }); held(s, `old-${i}`); }
    s.release();
    s.put('solo:claude:c', { ai: 'claude', sessionId: 'c', at: 1, options: { mode: 'plan' } });
    for (let i = 0; i < 10; i++) open().put(`solo:cursor:day-${i}`, { ai: 'cursor', sessionId: `day-${i}`, at: 1e6 + i });
    const now = open();
    now.put('solo:cursor:today', { ai: 'cursor', sessionId: 'today', at: 2e6 });
    assert.deepEqual([gone, now.all().length], [[], n + 12], `${name} ${n}`);
  }
  const gone = [];
  const s = dropStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')), gone);
  s.setScope('http://one.test', 1);
  s.put('solo:cursor:shelf', { ai: 'cursor', sessionId: 'shelf', at: 1 });
  s.setArchived('cursor', 'shelf', true);
  fill(s, SOLO_SESSIONS_MAX, { ai: 'cursor', tag: 'n' });
  assert.deepEqual(gone, []);
  s.put('solo:cursor:one', { ai: 'cursor', sessionId: 'one', at: 9e9 });
  assert.deepEqual(gone, ['n-0']);
  s.setArchived('cursor', 'shelf', false);
  s.put('solo:cursor:shelf', { name: '다시 꺼냄' });
  assert.deepEqual([gone, !!s.get('solo:cursor:shelf')], [['n-0', 'n-1'], true], '방금 적은 대화는 가장 오래됐어도 빼지 않음');
});

test('목록 파일이 깨졌으면 옆에 남겨 두고 새로 시작함: 빈 목록으로 덮지 않고, 거기에 적힌 대화의 기록도 지우지 않음', () => {
  for (const [name, text] of [['깨짐', '{"sessions":{"solo:cursor:x":{"ai":"cursor","sessionId":"x"},"solo:cu'], ['배열', '[{"solo:cursor:x":{"ai":"cursor","sessionId":"x"}}]'], ['다른 모양', '"solo:cursor:x"']]) {
    const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
    const gone = [];
    const s = dropStore(dir, gone);
    s.setScope('http://one.test', 1);
    s.touchFolder('/w');
    writeFileSync(s.file, text);
    const t = dropStore(dir, gone);
    t.setScope('http://one.test', 1);
    assert.deepEqual(t.all(), [], name);
    assert.deepEqual(readdirSync(dir), [s.file.split('/').at(-1)], '읽기만 해서는 옮기지 않음');
    t.touchFolder('/w');
    t.touchFolder('/w/2');
    const aside = readdirSync(dir).filter((f) => join(dir, f) !== t.file);
    assert.equal(aside.length, 1, `${name}: 한 번만 남김`);
    assert.equal(readFileSync(join(dir, aside[0]), 'utf8'), text);
    if (name !== '다른 모양') {
      t.put('solo:cursor:x2', { ai: 'cursor', sessionId: 'x', at: 1 });
      fill(t, SOLO_SESSIONS_MAX, { ai: 'cursor', tag: 'n' });
      assert.deepEqual([t.keyOf('cursor', 'x'), gone], ['', []], `${name}: 목록에서 빠져도 기록은 남음`);
    }
    t.wipe();
    assert.deepEqual(readdirSync(dir), [], '내 자료 지우기는 남겨 둔 것도 지움');
  }
});

test('권한이 없는 목록 파일은 나만 읽게 바꿔 다시 읽음: 새로 시작하지 않고 그대로 이어 씀', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
  const s = dropStore(dir, []);
  s.setScope('http://one.test', 1);
  s.put('solo:cursor:x', { ai: 'cursor', sessionId: 'x', at: 1, pinned: true });
  chmodSync(s.file, 0);
  const t = dropStore(dir, []);
  t.setScope('http://one.test', 1);
  assert.equal(t.get('solo:cursor:x')?.pinned, true);
  t.touchFolder('/w');
  assert.deepEqual([readdirSync(dir).length, statSync(t.file).mode & 0o777, t.keyOf('cursor', 'x')], [1, 0o600, 'solo:cursor:x']);
});

test('적힌 것이 없는 목록 파일(처음 켬·빈 파일·0 으로 찬 파일)은 남기지 않고, 이미 남아 있던 빈 파일도 기록 정리를 막지 않음', () => {
  for (const text of [null, '', ' \n', '\0\0\0\0']) {
    const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
    const gone = [];
    const s = dropStore(dir, gone);
    s.setScope('http://one.test', 1);
    if (text !== null) writeFileSync(s.file, text);
    s.touchFolder('/w');
    assert.equal(readdirSync(dir).length, 1, JSON.stringify(text));
    for (const [n, left] of ['', '\0\0', '[]', 'null', '{}'].entries()) writeFileSync(s.file.replace(/-1\.json$/, `-2.kept-${n + 1}.json`), left);
    fill(s, SOLO_SESSIONS_MAX + 2, { ai: 'cursor', tag: 'n' });
    assert.deepEqual(gone, ['n-0', 'n-1']);
  }
});

test('목록에서 뺀 대화의 기록: 다른 계정의 목록이나 보관에 있으면 지우지 않고, 저장한 뒤에만 지움', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
  const gone = [];
  const other = dropStore(dir, []);
  other.setScope('http://one.test', 2);
  other.put('solo:cursor:x', { ai: 'cursor', sessionId: 'both', at: 1 });
  other.setArchived('cursor', 'shelved', true);
  const s = dropStore(dir, gone);
  s.setScope('http://one.test', 1);
  for (const id of ['both', 'shelved', 'mine', 'late']) s.put(`solo:cursor:${id}`, { ai: 'cursor', sessionId: id, at: id === 'late' ? 2 : 1 });
  fill(s, SOLO_SESSIONS_MAX - 4, { ai: 'cursor', tag: 'n' });
  s.hold();
  for (const i of [0, 1, 2]) s.put(`solo:cursor:h-${i}`, { ai: 'cursor', sessionId: `h-${i}`, at: 9e9 });
  assert.deepEqual(gone, [], '모아 쓰는 동안에는 지우지 않음');
  s.release();
  assert.deepEqual(gone, ['mine']);
  chmodSync(dir, 0o500); // 저장하지 못하면 그대로 두고, 다음에 저장한 뒤 지움
  try { assert.equal(s.put('solo:cursor:e-0', { ai: 'cursor', sessionId: 'e-0', at: 9e9 }).sessionId, 'e-0'); } finally { chmodSync(dir, 0o700); }
  assert.deepEqual(gone, ['mine']);
  s.put('solo:cursor:e-0', { name: 'x' });
  assert.deepEqual(gone, ['mine', 'late']);
  // 깨진 다른 계정 파일이 있으면 지우지 않음(잃은 자리에 이 대화가 있었을 수 있음)
  writeFileSync(s.file.replace(/-\d+\.json$/, '-3.json'), '{');
  s.put('solo:cursor:e-1', { ai: 'cursor', sessionId: 'e-1', at: 9e9 });
  assert.deepEqual(gone, ['mine', 'late']);
});

// ── 예약이 남은 세션의 승인 규칙(sessionRules): 목록이 깨져도 말없이 사라지지 않음
const RULE = { approval: '', unclear: true, yolo: false, noRemember: true, foreign: 'members', crons: [['c1', ['job7a']]] };
/** 규칙 하나와 규칙 없는 대화 하나를 적은 목록. 글(break)로 바꿔 깨뜨린 뒤 다시 연 것을 돌려줘요 */
function rulesAfter(damage) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-'));
  const open = () => { const s = new SoloStore(dir); s.setScope('http://one.test', 1); return s; };
  const s = open();
  s.touchFolder('/w');
  s.sessionRules.set('kimi', 'held', 'solo:kimi:held', RULE);
  s.put('solo:kimi:plain', { ai: 'kimi', sessionId: 'plain', at: 1 });
  damage(s.file, readFileSync(s.file, 'utf8'));
  return { open, dir, get: (x, id) => x.sessionRules.get('kimi', id) };
}

test('목록이 깨져도 글에서 되읽을 수 있는 승인 규칙은 되읽음: 다음에 쓴 뒤에도, 고치기 전 판이 옆에 남겨 둔 것에서도', () => {
  const cut = (file, text) => writeFileSync(file, text.slice(0, -1));
  const aside = (file, text) => { cut(file.replace(/\.json$/, '.kept-1.json'), text); writeFileSync(file, '{"sessions":{}}'); };
  const gone = (file, text) => { cut(file.replace(/\.json$/, '.kept-1.json'), text); rmSync(file); };
  for (const [name, damage] of Object.entries({ cut, aside, gone })) {
    const { open, get } = rulesAfter(damage);
    const s = open();
    assert.deepEqual([get(s, 'held'), get(s, 'plain')], [{ ...RULE, scope: 'solo:kimi:held' }, null], name);
    s.touchFolder('/w/2');
    assert.deepEqual([get(open(), 'held')?.crons, get(open(), 'plain')], [RULE.crons, null], `${name}: 다음에 쓴 뒤`);
    s.sessionRules.set('kimi', 'held', 'solo:kimi:held', null);
    assert.equal(get(open(), 'held'), null, `${name}: 예약을 지운 뒤에는 남겨 둔 파일에서 되살아나지 않음`);
  }
});

test('되읽지 못하면 모르는 세션이라고 말하고, 규칙이 없다고 적은 세션부터 하나씩 풀림', () => {
  const kept = (text) => (file) => { writeFileSync(file.replace(/\.json$/, '.kept-1.json'), text); writeFileSync(file, '{"sessions":{}}'); };
  const cases = {
    '규칙 가운데서 잘림': (file, text) => writeFileSync(file, text.slice(0, text.indexOf('"crons"'))),
    '규칙 자리가 없음': (file) => writeFileSync(file, '{"sessions":{"solo:kimi:plain":{"ai":"kimi"'),
    '0 으로 참': (file, text) => writeFileSync(file, '\0'.repeat(text.length)),
    '비었음': (file) => writeFileSync(file, ''),
    '읽을 길이 없음': (file) => { rmSync(file); mkdirSync(file); },
    '남겨 둔 것도 깨짐': kept('{"sess'),
    '남겨 둔 것이 비었음': kept(''),
  };
  for (const [name, damage] of Object.entries(cases)) {
    const { open, get } = rulesAfter(damage);
    const s = open();
    for (const id of ['held', 'plain']) assert.deepEqual(get(s, id), { lost: true }, `${name}: ${id}`);
    s.sessionRules.set('kimi', 'plain', 'solo:kimi:plain', null);
    s.sessionRules.set('kimi', 'fresh', 'solo:kimi:fresh', null);
    const again = open();
    assert.deepEqual(['plain', 'fresh', 'held'].map((id) => get(again, id)), [null, null, { lost: true }], `${name}: 다시 켠 뒤`);
  }
});

test('규칙 자리에 따옴표나 괄호가 열린 채 아주 길어도 목록을 열고, 앞서 읽은 규칙은 살리고 나머지는 모르는 세션이라고 말함', () => {
  for (const [name, tail] of Object.entries({ '0': `"${'\0'.repeat(2e7)}`, '글자': `"${'a'.repeat(2e7)}`, '역슬래시': `"${'\\\\'.repeat(1e7)}`, '열린 규칙': `"kimi:x":{${'a'.repeat(2e7)}` })) {
    const { open, get } = rulesAfter((file, text) => writeFileSync(file, `${text.slice(0, text.indexOf('}', text.indexOf('"kimi:held":{')) + 1)},${tail}`));
    const s = open();
    assert.deepEqual([get(s, 'held')?.crons, get(s, 'plain')], [RULE.crons, { lost: true }], name);
  }
});

test('처음 켰거나 목록이 없거나 멀쩡하면 모르는 세션이 없음: 규칙 칸이 없던 때의 목록도', () => {
  for (const [name, damage] of Object.entries({
    '그대로': () => {},
    '목록이 없음': (file) => rmSync(file),
    '규칙 칸이 없던 때': (file) => writeFileSync(file, '{"sessions":{"solo:kimi:plain":{"ai":"kimi","sessionId":"plain"}},"seq":1}'),
  })) {
    const { open, get } = rulesAfter(damage);
    const s = open();
    assert.equal(get(s, 'plain'), null, name);
    s.touchFolder('/w/2');
    assert.equal(get(open(), 'plain'), null, `${name}: 다음에 쓴 뒤`);
  }
  const out = new SoloStore(mkdtempSync(join(tmpdir(), 'ohabout-solo-')));
  assert.equal(out.sessionRules.get('kimi', 'plain'), null, '로그인하지 않음');
});

// ── 목록이 있는데 지금만 읽지 못함(다른 프로그램이 파일을 너무 많이 열어 둠, 디스크 오류)
/** file 을 읽을 때 times 번 code 로 실패하게 해요 */
function unreadable(t, file, code, times = Infinity) {
  const real = fs.readFileSync; let left = times;
  const off = () => { fs.readFileSync = real; syncBuiltinESMExports(); };
  fs.readFileSync = (p, ...a) => { if (p === file && left > 0) { left -= 1; throw Object.assign(new Error(code), { code }); } return real(p, ...a); };
  syncBuiltinESMExports(); t.after(off);
  return off;
}
const asides = (dir) => readdirSync(dir).filter((f) => f.includes('.kept-'));

test('목록을 잠깐 읽지 못하면 다시 읽고, 계속 읽지 못하면 덮지도 옆에 두지도 않고 메모리에만 두었다가 읽히면 합침', (t) => {
  for (const code of ['EMFILE', 'ENFILE', 'EIO']) {
    const dir = mkdtempSync(join(tmpdir(), 'ohabout-solo-')), back = [];
    const open = (o) => { const s = new SoloStore(dir, o); s.setScope('http://one.test', 1); return s; };
    const a = open();
    a.put('solo:cursor:old', { ai: 'cursor', sessionId: 'old', name: '앞 작업', at: 1 }); a.put('solo:claude:tmp', { ai: 'claude', sessionId: 'S1', name: '이름', cwd: '/w', at: 1 });
    a.touchFolder('/w'); a.markFolderOk('/w'); a.setArchived('cursor', 'shelf', true, 5); a.setFork('F1', 'F0'); a.setStoppedRepeats('R1', [{ id: 'r1', prompt: 'x' }]);
    a.markServers('/w', ['one', 'two'], true, { one: 'h1', two: 'h2' });
    for (const id of ['held', 'free']) a.sessionRules.set('kimi', id, `solo:kimi:${id}`, RULE);
    let off = unreadable(t, a.file, code, 1);
    assert.equal(open().get('solo:cursor:old').name, '앞 작업', `${code}: 한 번만 실패`); off();
    off = unreadable(t, a.file, code); const idle = open(); assert.deepEqual(idle.all(), []); off();
    assert.deepEqual([kept.flush(), idle.all().length], [true, 2], '아무것도 적지 않아도 스스로 다시 읽음');
    const before = readFileSync(a.file, 'utf8');
    off = unreadable(t, a.file, code);
    const s = open({ onBack: () => back.push(1) });
    assert.equal(s.get('solo:cursor:old'), null); assert.deepEqual(s.sessionRules.get('kimi', 'held'), { lost: true }, '모르는 동안은 규칙이 있었을 수 있음');
    s.put('solo:cursor:new', { ai: 'cursor', sessionId: 'new', at: 2 }); s.put('solo:claude:S1', { ai: 'claude', sessionId: 'S1', at: 3 });
    s.touchFolder('/w2'); s.setStoppedRepeats('R1', [{ id: 'r2', prompt: 'y' }]); s.markServers('/w', ['two'], false); s.sessionRules.set('kimi', 'free', '', null);
    assert.deepEqual(asides(dir), [], '옆에 두지 않음');
    off(); assert.equal(readFileSync(s.file, 'utf8'), before, '덮지 않음');
    s.setScope('http://one.test', 2); s.setScope('http://one.test', 1); assert.ok(s.get('solo:cursor:new'), '계정을 바꿨다 돌아와도');
    assert.equal(kept.flush(), true); assert.equal(back.length, 1);
    for (const x of [s, open()]) {
      assert.deepEqual(x.all().map(([k]) => k).sort(), ['solo:claude:S1', 'solo:cursor:new', 'solo:cursor:old'], code);
      assert.deepEqual([x.get('solo:claude:S1').name, x.get('solo:claude:S1').at, x.recentFolders(), x.folderOk('/w'), x.isArchived('cursor', 'shelf'), x.forkOf('F1')?.from], ['이름', 3, ['/w2', '/w'], true, true, 'F0']);
      assert.deepEqual([x.stoppedRepeats('R1').map((r) => r.id), x.folderServers('/w')], [['r1', 'r2'], { ok: ['one'], off: ['two'], marks: { one: ['h1'] } }]);
      assert.deepEqual([x.sessionRules.get('kimi', 'held')?.scope, x.sessionRules.get('kimi', 'free'), x.sessionRules.get('kimi', 'none')], ['solo:kimi:held', null, null]);
    }
    assert.deepEqual(asides(dir), []);
  }
});
