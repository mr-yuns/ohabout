// 안정화: 대화 보관소(chatStore.mjs)를 두 앱이 함께 열 때와 디스크에 쓰지 못할 때 글을 잃지 않는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ChatStore } from '../electron/chatStore.mjs';
import { plainStorage } from '../electron/plainStorage.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-store-'));
const c = (mid, text) => ({ by: 7, mid, rev: 0, text });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('두 앱이 같은 보관소를 열면 두 번째는 읽기만 하고 메모리에만 둠: 첫 앱이 쓴 글은 모두 남고 깨진 파일도 생기지 않음(repro/twoWriters 시나리오)', async () => {
  const dir = tmp();
  const mk = () => new ChatStore({ dir, safeStorage: plainStorage(), flushMs: 10 });
  const a = mk();
  await a.open('http://s', 7);
  a.put(1, 1, c('m1', 'one'));
  a.flush();
  const b = mk();
  await b.open('http://s', 7);
  assert.equal(a.persistent, true);
  assert.equal(b.persistent, false); // 두 번째 앱: 디스크에 쓰지 않음(받았다고도 알리지 않으므로 그 글은 서버에 남음)
  assert.equal(b.state.problem, 'locked');
  assert.equal(b.get(1, 1)?.text, 'one'); // 읽기는 됨
  a.put(1, 2, c('m2', 'A-two'));
  a.flush();
  b.put(1, 3, c('m3', 'B-three'));
  b.flush();
  a.put(1, 4, c('m4', 'A-four'));
  a.flush();
  a.close();
  b.close();
  const d = mk();
  await d.open('http://s', 7);
  assert.deepEqual([1, 2, 4].map((id) => d.get(1, id)?.text), ['one', 'A-two', 'A-four']);
  assert.equal(d.persistent, true); // 첫 앱이 닫히며 잠금을 풀었으므로 다음 앱은 디스크에 씀
  assert.deepEqual(readdirSync(ChatStore.scopeDir(dir, 'http://s', 7)).filter((n) => n.includes('broken')), []);
  d.close();
});

test('주인이 끝난 잠금(강제 종료로 남은 것)은 가져와 디스크에 씀', async () => {
  const dir = tmp();
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const scope = ChatStore.scopeDir(dir, 'http://s', 7);
  mkdirSync(scope, { recursive: true });
  writeFileSync(join(scope, 'chats.lock'), '999999 Thu Jan  1 00:00:00 1970'); // 없는 프로세스
  const s = new ChatStore({ dir, safeStorage: plainStorage() });
  await s.open('http://s', 7);
  assert.equal(s.persistent, true);
  s.close();
});

test('디스크에 쓰다 실패하면 알리고(onState) 메모리에만 두며, 다시 쓸 수 있게 되면 그동안 받은 글까지 통째로 디스크에 씀', async () => {
  const dir = tmp();
  const states = [];
  const s = new ChatStore({ dir, safeStorage: plainStorage(), flushMs: 5, retryMs: 30, onState: (st) => states.push(st) });
  await s.open('http://s', 7);
  s.put(1, 1, c('m1', 'one'));
  s.flush();
  closeSync(s.fd); // 기록 파일을 쓸 수 없게 됨(디스크 가득과 같은 실패)
  s.put(1, 2, c('m2', 'two'));
  s.flush();
  assert.equal(s.persistent, false);
  assert.deepEqual(states.at(-1), { persistent: false, problem: 'write', code: 'EBADF' });
  s.put(1, 3, c('m3', 'three')); // 실패한 동안 받은 글: 메모리에만
  await wait(80); // 다시 써 봄
  assert.equal(s.persistent, true);
  assert.deepEqual(states.at(-1), { persistent: true, problem: '', code: '' });
  s.close();
  const again = new ChatStore({ dir, safeStorage: plainStorage() });
  await again.open('http://s', 7);
  assert.deepEqual([1, 2, 3].map((id) => again.get(1, id)?.text), ['one', 'two', 'three']);
  again.close();
});

test('두 번 실행 잠금: 데이터 폴더를 정한(옮긴) 뒤, 그 폴더의 무엇도 건드리기 전에 걸고 두 번째 실행은 바로 끝남', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const at = (s) => { const i = src.indexOf(s); assert.ok(i >= 0, s); return i; };
  const lock = at('if (!app.requestSingleInstanceLock()) {');
  assert.ok(at("app.setPath('userData', prepareDataDir(") < lock); // 폴더 옮기기 뒤(잠금 파일이 그 폴더에 생김)
  assert.ok(lock < at('store.harden();'));
  assert.ok(lock < at("sweepLeftovers(join(app.getPath('userData'), 'children.json'))")); // 켜져 있는 앱의 AI 프로세스를 치우지 않게
  assert.match(src.slice(lock, lock + 300), /process\.exit\(0\)/);
  assert.ok(lock < at("store.set('pendingInvite', { token, at: Date.now(), server: store.get('serverUrl') });"));
  assert.match(src, /app\.on\('second-instance', \(_event, argv\) => \{\s*if \(!argv\.some\(openForApp\) && app\.isReady\(\)\) showPrimaryWindow\(\);/);
});
