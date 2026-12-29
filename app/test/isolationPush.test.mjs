// 폰에 보일 안전 실행 상태 올리기: 화면을 열면 올리고, 실패하면 스스로 다시, 끊겨 있으면 이어질 때. 폰의 "Mac 설정에서 안전 실행 상태를 열어 주세요"가 사실이 되게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIsolationPush } from '../electron/isolationPush.mjs';
import { IsolationStatus, PROBE_OK } from '../electron/isolationStatus.mjs';

const row = (id, state = 'ok') => ({ id, state, version: '1', at: '', why: '', bin: '/secret' });
const flush = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
function make(over = {}) {
  const sent = [];
  const net = { up: true, fail: null, gate: null, rows: [row('claude')], reads: 0 };
  const push = createIsolationPush({ ready: () => net.up, rows: async () => { net.reads += 1; return net.rows; }, put: async (v) => { sent.push(v.platforms.map((p) => `${p.id}:${p.state}`).join()); if (net.gate) await net.gate; if (net.fail) throw net.fail; }, ...over });
  return { sent, net, push };
}
const down = Object.assign(new Error('x'), { code: 'server_busy', status: 503 });

test('화면이 읽은 줄을 그대로 올림(다시 읽지 않음, 경로는 빼고). 확인하는 중이면 끝난 뒤의 올리기에 맡김', async () => {
  const values = [];
  const { net, push } = make({ put: async (v) => { values.push(v); } });
  await push.opened([row('codex')]);
  assert.equal(net.reads, 0);
  assert.deepEqual(values[0].platforms, [{ id: 'codex', state: 'ok', version: '1', at: '', why: '' }]);
  assert.ok(values[0].at);
  await push.opened([row('codex'), row('claude', 'checking')]);
  assert.equal(values.length, 1, '확인하는 동안 "확인 전"으로 덮지 않음');
});

test('올리지 못하면 5초 → 30초 뒤 스스로 다시, 올라가면 멈춤. 다시 할 때는 그때의 상태로', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sent, net, push } = make();
  net.fail = down;
  await push.opened([row('claude', 'unknown')]);
  net.rows = [row('claude', 'ok')];
  t.mock.timers.tick(5000); await flush();
  assert.deepEqual(sent, ['claude:unknown', 'claude:ok']);
  net.fail = null;
  t.mock.timers.tick(30000); await flush();
  assert.equal(sent.length, 3);
  t.mock.timers.tick(3600e3); await flush();
  assert.equal(sent.length, 3);
});

test('끊겨 있으면 보내지 않고(이어질 때 main 이 다시 부름), 로그아웃하면 남은 다시 하기도 그만둠', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sent, net, push } = make();
  net.up = false;
  await push.opened([row('claude')]);
  assert.equal(sent.length, 0);
  net.up = true;
  await push.now();
  assert.equal(sent.length, 1);
  net.fail = down; net.rows = [row('claude', 'failed')];
  await push.now();
  push.stop();
  t.mock.timers.tick(3600e3); await flush();
  assert.equal(sent.length, 2);
});

test('올리는 중에 또 부르면 겹치지 않고 끝난 뒤 가장 새 상태로 한 번. 앞 계정의 늦은 답은 다음 계정의 올리기를 막지 않음', async () => {
  const { sent, net, push } = make();
  let open; net.gate = new Promise((r) => { open = r; });
  const first = push.now(); await flush();
  void push.now(); void push.opened([row('claude')]);
  net.rows = [row('claude', 'failed')];
  assert.equal(sent.length, 1);
  open(); await first;
  assert.deepEqual(sent, ['claude:ok', 'claude:failed']);
  net.gate = new Promise(() => {}); net.rows = [row('claude', 'stale')]; // 답이 오지 않음
  void push.now(); await flush();
  push.stop(); net.gate = null;
  await push.now();
  assert.equal(sent.length, 4);
});

test('[모두 확인]: 다음 플랫폼을 확인하는 동안 폰의 "확인함"을 "확인 전"으로 덮지 않음(겹쳐 부름 · 5초 뒤 다시 하기 · 다시 이어짐)', async (t) => {
  // 진짜 IsolationStatus 로 화면(IsolationTable)의 순서를 그대로: 확인 → 목록 다시 읽기 → 다음 확인
  const dir = mkdtempSync(join(tmpdir(), 'iso-push-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  let hold = null;
  const st = new IsolationStatus({ file: join(dir, 'isolation.json'), home: dir, locate: async (n) => (['claude', 'codex'].includes(n) ? '/bin/ls' : ''),
    selfCheck: async () => ({ canary: true, exec: true, write: true, network: true, allowed: true }), canary: () => ({ dir, path: join(dir, 'c'), secret: 'S3', remove() {} }), runTurn: async () => { await hold; return PROBE_OK; } });
  const phone = [];
  let fail = false;
  const push = createIsolationPush({ ready: () => true, rows: () => st.list(), put: async (v) => { await pause(20); if (fail) { fail = false; throw down; } phone.push(v.platforms.filter((p) => ['claude', 'codex'].includes(p.id)).map((p) => `${p.id}=${p.state}`).join(' ')); } });
  const check = async (id) => { try { const job = st.check(id); await st.list(); return await job; } finally { await st.list(); void push.now(); } };
  const open = async () => { const rows = await st.list(); void push.opened(rows); };
  await st.check('claude'); await st.check('codex');
  await open();
  for (const id of ['claude', 'codex']) { hold = pause(150); await check(id); await open(); }
  await pause(150);
  assert.ok(phone.length);
  assert.deepEqual([...new Set(phone)], ['claude=ok codex=ok']);
  // 확인하는 동안 다시 이어짐
  hold = pause(100);
  const job = check('codex'); await pause(20);
  await push.joined();
  await job; await pause(100);
  assert.deepEqual([...new Set(phone)], ['claude=ok codex=ok']);
  // 한 번 실패한 뒤 확인을 누름: 스스로 다시 하는 것도 확인하는 동안은 올리지 않음
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let list = [row('claude'), row('codex')];
  const sent = [];
  const again = createIsolationPush({ ready: () => true, rows: async () => list, put: async (v) => { sent.push(v.platforms.map((p) => p.state).join()); if (sent.length === 1) throw down; } });
  await again.now();
  list = [row('claude', 'checking'), row('codex')];
  t.mock.timers.tick(5000); await flush();
  assert.deepEqual(sent, ['ok,ok']);
  list = [row('claude'), row('codex')];
  await again.now();
  assert.deepEqual(sent, ['ok,ok', 'ok,ok']);
});

test('확인하는 동안: 확인 중인 줄은 앞서 올린 상태로 두고, 바뀐 다른 플랫폼은 바로 올림. 앞서 올린 것을 모르면 기다림', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sent, net, push } = make();
  await push.opened([row('claude'), row('codex', 'checking')]);
  assert.deepEqual(sent, [], '처음: codex 의 앞 상태를 모름');
  await push.opened([row('claude'), row('codex', 'stale')]);
  await push.opened([row('claude'), row('codex', 'checking')]);
  assert.deepEqual(sent, ['claude:ok,codex:stale'], '다른 것이 그대로면 올리지 않음');
  await push.opened([row('claude', 'failed'), row('codex', 'checking')]);
  assert.deepEqual(sent.slice(1), ['claude:failed,codex:stale']);
  // 다른 Mac 이 올린 것은 이 Mac 의 앞 상태가 아님
  push.seen({ platforms: [{ id: 'claude', state: 'ok', version: '9', at: '', why: '' }, { id: 'codex', state: 'ok', version: '9', at: '', why: '' }] });
  await push.opened([row('claude', 'failed'), row('codex', 'checking')]);
  assert.deepEqual(sent.slice(2), ['claude:failed,codex:stale']);
  net.rows = [row('claude', 'failed'), row('codex', 'checking')];
  await push.joined();
  assert.deepEqual(sent.slice(3), ['claude:failed,codex:stale'], '다시 이어짐');
  await push.opened([row('claude', 'failed'), row('codex')]);
  assert.deepEqual(sent.slice(4), ['claude:failed,codex:ok'], '확인을 마침');
  // 답을 받지 못함: 서버에 무엇이 있는지 모르니 확인이 끝나기를 기다림
  net.fail = down;
  await push.opened([row('claude', 'failed'), row('codex', 'failed')]);
  net.fail = null;
  await push.opened([row('claude'), row('codex', 'checking')]);
  assert.equal(sent.length, 6);
  await push.opened([row('claude'), row('codex')]);
  assert.equal(sent.length, 7);
  push.stop();
  await push.opened([row('claude', 'failed'), row('codex', 'checking')]);
  assert.equal(sent.length, 7, '다음 계정은 처음부터');
});

test('읽는 사이에 확인이 끝나면(그때의 올리기가 겹침) 버리지 않고 끝난 상태로 올림', async () => {
  let give; const sent = [];
  let gate = new Promise((r) => { give = r; });
  let list = [row('claude', 'checking')];
  const push = createIsolationPush({ ready: () => true, rows: async () => { const now = list; await gate; return now; }, put: async (v) => { sent.push(v.platforms[0].state); } });
  const first = push.now(); await flush();
  list = [row('claude')]; void push.now();
  gate = null; give(); await first;
  assert.deepEqual(sent, ['ok']);
});

test('서버에 있는 것과 같으면 올리지 않음. 답을 받지 못했거나, 다른 Mac 이 바꿨거나, 다시 이어졌거나, 계정이 바뀌면 다시 올림', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sent, net, push } = make();
  for (let i = 0; i < 20; i += 1) await push.opened([row('claude')]);
  assert.equal(sent.length, 1, '바뀐 것 없이 20번 엶');
  await push.opened([row('claude', 'stale')]);
  assert.equal(sent.length, 2, '바뀌면 올림');
  push.seen({ at: 'x', platforms: [{ id: 'claude', state: 'stale', version: '1', at: '', why: '' }] });
  await push.opened([row('claude', 'stale')]);
  assert.equal(sent.length, 2, '내가 올린 것이 돌아온 알림');
  push.seen({ at: 'x', platforms: [{ id: 'claude', state: 'ok', version: '2', at: '', why: '' }] });
  await push.opened([row('claude', 'stale')]);
  assert.equal(sent.length, 3, '다른 Mac 이 올린 것이 보이고 있음');
  net.rows = [row('claude', 'stale')];
  await push.joined();
  assert.equal(sent.length, 4, '다시 이어짐: 끊긴 동안 바뀌었을 수 있음');
  net.fail = down; net.rows = [row('claude', 'failed')];
  await push.now();
  net.fail = null;
  await push.now();
  assert.equal(sent.length, 6, '답을 받지 못했으면 같은 것이라도 다시');
  t.mock.timers.tick(3600e3); await flush();
  assert.equal(sent.length, 6, '올라간 뒤에는 남은 다시 하기도 없음');
  push.stop();
  await push.now();
  assert.equal(sent.length, 7);
});

test('올리는 동안 다른 Mac 의 것이 뒤이어 들어가면 그것을 서버의 값으로 앎', async () => {
  const { sent, net, push } = make();
  let open; net.gate = new Promise((r) => { open = r; });
  const first = push.now(); await flush();
  push.seen({ platforms: [{ id: 'claude', state: 'ok', version: '1', at: '', why: '' }] }); // 내 것
  push.seen({ platforms: [{ id: 'codex', state: 'ok', version: '1', at: '', why: '' }] }); // 다른 Mac
  open(); await first;
  await push.now();
  assert.equal(sent.length, 2);
});

test('답은 잃었어도 서버에 있는 것이 내 것과 같음을 알면, 다음 확인 동안 다른 플랫폼은 기다리지 않음', async () => {
  const { sent, net, push } = make();
  net.rows = [row('claude'), row('codex')]; net.fail = down;
  await push.now();
  net.fail = null;
  push.seen({ platforms: [{ id: 'claude', state: 'ok', version: '1', at: '', why: '' }, { id: 'codex', state: 'ok', version: '1', at: '', why: '' }] });
  await push.now();
  assert.equal(sent.length, 1, '서버와 같으니 다시 올리지 않음');
  await push.opened([row('claude', 'failed'), row('codex', 'checking')]);
  assert.deepEqual(sent.slice(1), ['claude:failed,codex:ok']);
  push.stop();
});

test('main: 안전 실행 상태 화면을 열 때·이어질 때·확인을 마칠 때 올리고, 로그인이 끝나면 멈춤', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('isolation:list', async \(\) => \{\n\s*const rows = await isolationStatus\.list\(\);\n\s*void isolationPush\.opened\(rows\);/);
  assert.match(main, /later\(\(\) => \{ void isolationPush\.joined\(\); \}, 4000, 10000\)/);
  assert.match(main, /send\('isolation:changed', \{ rows: await isolationStatus\.list\(\) \}\);\n\s*void isolationPush\.now\(\);\n\s*\}\n\}, \{ sender: true \}\)/);
  const forget = main.slice(main.indexOf('function forgetLocal()'), main.indexOf("conn.on('status'"));
  assert.match(forget, /isolationPush\.stop\(\)/);
  assert.match(main, /raw\?\.type === 'settings\.changed' && raw\.key === 'botIsolation'\) isolationPush\.seen\(raw\.value\)/);
});
