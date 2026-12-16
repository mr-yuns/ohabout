// 홈 세션의 이 Mac 전용 정보(electron/soloStore.mjs): 계정별 파일, 아는 칸만 저장, 세션 번호로 찾기, 최근 폴더, 지우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SoloStore, RECENT_FOLDERS_MAX } from '../electron/soloStore.mjs';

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
  assert.equal(s.all().some(([key]) => key === K1), true);
  assert.equal(s.all().length, 500);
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
  assert.match(preload, /soloPin: \(key, pinned\) => call\('solo:pin', key, pinned\)/);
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
