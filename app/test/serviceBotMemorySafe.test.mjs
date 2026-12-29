// 봇의 기억을 잃지 않기: 기억을 쓰고·되돌리고·숨기고·꺼내는 일의 모든 자리에서 앱이 꺼지거나 쓰기가 실패해도 지금 판이 남아요.
// 읽지 못하는 기억(권한 목록·잠금)이 있으면 남이 부른 일을 시작하지 않고(정함 188), 앞 앱이 두고 간 파일은 지우지 않아요.
// 주인이 쓴 SOUL.md·.claude 와 확인 표시도 같아요(정함 192). 진짜 파일로 봐요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair } from '../core/e2ee.mjs';
import { ensureCodexGuard } from '../electron/serviceBots/codexGuard.mjs';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { PendingRun, tidyPending } from '../electron/serviceBots/pendingRun.mjs';
import { cleanSettings } from '../electron/serviceBots/policy.mjs';

const real = { ...fs };
const { execFileSync } = cp;
const NAMES = ['MEMORY.md', '.memory-prev.md', '.memory-upkeep.md'];
const HELD = '.memory-held.bin';
const GUARD = '.files-held.bin';
const MAC = process.platform === 'darwin';

// 파일을 바꾸는 부름마다 셈: at 번째에서 멈춰요. crash 면 그 뒤로 모두 멈추고(앱이 꺼짐), 아니면 그 한 번만 실패해요
const fault = { at: 0, n: 0, crash: false, on: false };
const step = (name, how) => {
  if (!fault.on) return;
  fault.n += 1;
  if (fault.n === fault.at || (fault.crash && fault.n > fault.at)) throw Object.assign(new Error(`${name} ${how}`), { code: fault.crash ? 'CRASH' : 'ENOSPC' });
};
const peek = { fn: null }; // 앱이 파일을 하나 부르기 바로 앞: 하던 일이 남긴 프로그램이 끼어드는 자리
for (const k of ['renameSync', 'rmSync', 'writeFileSync', 'mkdirSync', 'chmodSync', 'utimesSync', 'lutimesSync', 'unlinkSync', 'rmdirSync', 'copyFileSync', 'fchmodSync', 'symlinkSync']) fs[k] = (...a) => { peek.fn?.(); step(k, a[0]); return real[k](...a); };
fs.fsyncSync = (fd) => step('fsyncSync', fd); // 전원이 나가는 것은 여기서 볼 수 없어, 디스크에 닿기를 기다리지 않아요
const tools = { off: false, fn: null }; // off: 앱이 잠금을 풀 수 없음. fn: 도구를 부르기 바로 앞
cp.execFileSync = (...a) => { peek.fn?.(); tools.fn?.(...a); if (tools.off) throw new Error('풀 수 없음'); return execFileSync(...a); };
fs.openSync = (p, flags, ...a) => { peek.fn?.(); if (/^w/.test(String(flags))) step('openSync', p); return real.openSync(p, flags, ...a); };
syncBuiltinESMExports();
const failing = (at, crash, fn) => { Object.assign(fault, { at, crash, n: 0, on: true }); try { fn(); return null; } catch (e) { return e; } finally { fault.on = false; } };

const flip = (b) => Buffer.from(Buffer.from(b).map((x) => x ^ 0x5a));
const lock = { seal: (id, kind, bytes) => flip(bytes), open: (id, kind, blob) => flip(blob) };
const settings = cleanSettings({ platform: 'claude', purpose: '일' });
const sh = (...a) => execFileSync(a[0], a.slice(1));
function start(t, ids = [1, 2]) {
  const root = real.mkdtempSync(join(tmpdir(), 'svc-safe-'));
  const at = (o = {}) => new SvcHome({ root: () => root, server: () => 'https://h', userId: () => 7, ...lock, ...o });
  const w = { root, at, home: at(), dir: (id) => join(w.home.base(), String(id)) };
  for (const id of ids) { w.home.ensure({ id, name: '봇' }, settings, { trusted: true }); w.home.writeMemory(id, `${id}-옛-판`); w.home.writeMemory(id, `${id}-지금-판`); }
  w.disk = (id, name = 'MEMORY.md') => { try { return real.readFileSync(join(w.dir(id), name), 'utf8'); } catch (e) { return e.code; } };
  w.again = (o) => { w.home = at(o); w.home.settle(); return w.home; };
  w.free = () => { if (MAC) for (const id of ids) for (const n of [...NAMES, HELD, GUARD, 'SOUL.md']) { const p = join(w.dir(id), n); if (real.lstatSync(p, { throwIfNoEntry: false })) { sh('/usr/bin/chflags', 'nouchg', p); sh('/bin/chmod', '-N', p); } } };
  w.open = () => { for (let k = 0; k < 2; k += 1) for (const a of [['/usr/bin/chflags', '-RP', 'nouchg'], ['/bin/chmod', '-RP', 'u+rwX'], ['/bin/chmod', '-RPN']]) try { execFileSync(a[0], [...a.slice(1), w.root], { stdio: 'ignore' }); } catch {} }; // 시험이 막아 둔 것을 모두 풂
  t.after(() => { w.free(); real.rmSync(root, { recursive: true, force: true }); });
  return w;
}
// 이 Mac 에서 그 글이 남아 있는 자리: 기억 파일과 잠근 파일
const kept = (w, id, text) => real.readdirSync(w.dir(id)).filter((n) => { const b = real.readFileSync(join(w.dir(id), n)); return b.includes(text) || (n === HELD && flip(b).includes(text)); });
const spare = (w, id, n = HELD) => join(w.home.base(), `.${n === HELD ? 'held' : 'files'}-${id}.bin`); // 잠근 파일의 한 벌 더
const DENY = [
  ['권한 목록', (p) => sh('/bin/chmod', '+a', 'everyone deny read', p), (p) => sh('/bin/chmod', '-N', p)],
  ['권한 000 과 잠금', (p) => { real.chmodSync(p, 0); sh('/usr/bin/chflags', 'uchg', p); }, (p) => { sh('/usr/bin/chflags', 'nouchg', p); real.chmodSync(p, 0o600); }],
];

const ACTS = {
  '화면에서 고침': [(h) => h.writeMemory(1, '새-글'), '새-글'],
  '[되돌리기]': [(h) => h.revertMemory(1), '1-옛-판'],
  '기억 정리': [(h) => h.applyUpkeep(1, 9, '정리한-글'), '정리한-글'],
  '정리 [되돌리기]': [(h) => h.revertUpkeep(1, 8, { force: true }), '정리-전'],
};
for (const [name, [act, next]] of Object.entries(ACTS)) for (const hidden of [false, true]) test(`${name}${hidden ? '(숨긴 동안)' : ''}: 어느 자리에서 꺼지거나 실패해도 지금 판이 남아요. 실패했으면 되돌릴 판도 그대로`, (t) => {
  let swept = 0;
  for (const crash of [true, false]) for (let at = 1; at < 60; at += 1) {
    const w = start(t, [1]);
    if (name.startsWith('정리')) { w.home.writeMemory(1, '정리-전'); w.home.applyUpkeep(1, 8, '1-지금-판'); w.home.writeMemory(1, '1-옛-판'); w.home.writeMemory(1, '1-지금-판'); }
    if (hidden) w.home.hide(1);
    const e = failing(at, crash, () => act(w.home));
    const said = `${crash ? '꺼짐' : '실패'} ${at}번째${e ? ` (${e.message})` : ''}`;
    assert.ok(kept(w, 1, '1-지금-판').length, `${said}: 지금 판이 디스크에 있음`);
    const h = crash || hidden ? w.again() : w.home;
    const { memory, canRevert } = h.files(1);
    assert.ok([next, '1-지금-판'].includes(memory), `${said}: ${memory}`);
    if (!crash && e && memory === '1-지금-판') { assert.ok(canRevert, `${said}: 되돌릴 판이 남음`); h.revertMemory(1); assert.equal(h.files(1).memory, '1-옛-판', said); }
    if (fault.n < at) { assert.equal(memory, next); swept += 1; break; }
  }
  assert.equal(swept, 2, '끝까지 훑었어요');
});

test('숨기고 꺼내는 모든 자리에서 꺼지거나 실패해도 두 봇의 기억이 모두 돌아와요', (t) => {
  let swept = 0;
  for (const crash of [true, false]) for (let at = 1; at < 90; at += 1) {
    const w = start(t);
    const e = failing(at, crash, () => { const show = w.home.hide(1); real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '남의-일이-심음'); const x = show(); if (x) throw x; });
    const said = `${crash ? '꺼짐' : '실패'} ${at}번째${e ? ` (${e.message})` : ''}`;
    for (const id of [1, 2]) assert.ok(kept(w, id, `${id}-지금-판`).length && kept(w, id, `${id}-옛-판`).length, `${said}: 봇 ${id}`);
    const h = w.again();
    for (const id of [1, 2]) { assert.deepEqual([h.files(id).memory, w.disk(id, '.memory-prev.md')], [`${id}-지금-판`, `${id}-옛-판`], said); assert.equal(h.files(id).memoryReview, false, said); }
    if (fault.n < at) { swept += 1; break; }
  }
  assert.equal(swept, 2);
});

test('남이 부른 일을 시작할 때 가릴 수 없는 다른 봇의 기억이 있으면 시작하지 않아요(정함 188). 그 파일도 권한도 그대로, 주인의 일은 돼요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const [what, deny, allow] of DENY) for (const name of ['MEMORY.md', '.memory-prev.md']) {
    const w = start(t);
    const p = join(w.dir(2), name);
    deny(p);
    const rights = () => String(sh('/bin/ls', '-leO', p));
    const before = rights();
    assert.throws(() => w.home.hide(1), /memory of bot 2 stays readable/, `${what} ${name}`);
    assert.equal(rights(), before, '파일과 권한을 건드리지 않아요');
    assert.deepEqual([w.disk(1), w.disk(1, '.memory-prev.md'), w.home.hidden.size], ['1-지금-판', '1-옛-판', 0], '먼저 숨긴 것은 되돌려요');
    w.home.unhide(1);
    w.home.snapshot(1, 'claude');
    allow(p);
    w.home.hide(1)();
    assert.deepEqual([w.disk(2), w.disk(2, '.memory-prev.md')], ['2-지금-판', '2-옛-판']);
  }
});

test('이미 잠근 파일에만 있는 다른 봇의 기억은 지금 풀 수 없어도 남이 부른 일을 막지 않아요', (t) => {
  const w = start(t);
  w.home.hide(2);
  w.home = w.at({ open: (id, kind, blob) => (id === 2 ? null : lock.open(id, kind, blob)) });
  const show = w.home.hide(1);
  assert.equal(w.disk(1), 'ENOENT');
  assert.equal(show(), null);
  assert.equal(w.again().files(2).memory, '2-지금-판');
});

test('남의 일이 도는 동안 삭제하는 봇의 기억을 되돌리다 실패하면 되돌리던 것을 다시 치워요. 그사이 도는 남의 일도, 그 뒤에 시작한 일도 볼 수 없어요', (t) => {
  for (let at = 1, done = false; !done; at += 1) {
    assert.ok(at < 60);
    const w = start(t);
    const show = w.home.hide(2);
    const e = failing(at, false, () => w.home.unhide(1));
    done = fault.n < at;
    if (done) { assert.equal(w.disk(1), '1-지금-판'); break; }
    const said = `실패 ${at}번째 (${e?.message})`;
    if (e) assert.deepEqual(kept(w, 1, '-판'), [HELD], said);
    assert.equal(w.home.files(1).memory, '1-지금-판', said);
    const next = w.home.hide(2);
    assert.deepEqual(kept(w, 1, '-판'), [HELD], `${said}: 새 일`);
    for (const end of [show, next]) assert.equal(end(), null, said);
    assert.deepEqual([w.disk(1), w.disk(1, '.memory-prev.md')], ['1-지금-판', '1-옛-판'], said);
  }
});

test('남의 일이 도는 사이 만들거나 고친 봇도 숨기고, 먼저 돌던 남의 일이 모두 끝난 뒤에 되돌려요(R1)', (t) => {
  const w = start(t);
  const first = w.home.hide(1);
  w.home.ensure({ id: 3, name: '새 봇' }, settings, { trusted: true });
  w.home.writeMemory(3, '3-지금-판');
  assert.deepEqual(kept(w, 3, '3-지금-판'), [HELD]);
  const end = w.home.cover(3);
  const second = w.home.hide(2);
  for (const done of [end, second]) {
    assert.equal(done(), null);
    for (const id of [1, 2, 3]) assert.deepEqual(kept(w, id, '-지금-판'), [HELD], '먼저 돌던 남의 일이 아직 돌아요');
  }
  assert.equal(first(), null);
  assert.deepEqual([1, 2, 3].map((id) => w.disk(id)), ['1-지금-판', '2-지금-판', '3-지금-판']);
});

test('하던 일이 잠근 파일이나 봇 폴더를 지운 채, 또는 망가뜨린 채 앱이 꺼져도 다시 켜면 기억이 돌아와요', (t) => {
  for (const [what, wreck, review] of [
    ['잠근 파일을 지움', (w) => real.rmSync(join(w.dir(2), HELD)), false],
    ['다른 것으로 바꿈', (w) => real.writeFileSync(join(w.dir(2), HELD), '심음'), false],
    ['봇 폴더를 지움', (w) => real.rmSync(w.dir(2), { recursive: true }), true],
  ]) {
    const w = start(t);
    w.home.hide(1);
    w.home.writeMemory(2, '2-새-판');
    wreck(w);
    w.again();
    const v = w.home.files(2);
    assert.deepEqual([v.memory, v.memoryLost, v.memoryReview, w.disk(2)], ['2-새-판', false, review, '2-새-판'], what);
    w.home.revertMemory(2);
    assert.equal(w.disk(2), '2-지금-판', `${what}: 되돌릴 판`);
    for (const id of [1, 2]) assert.equal(real.existsSync(spare(w, id)), false, `${what}: 다 되돌리면 한 벌 더 둔 것도 치워요`);
  }
});

test('숨기고 되돌리는 어느 자리에서 꺼지고 잠근 파일까지 지워져도 지금 기억이 남아요. 되돌린 뒤 고친 기억을 옛것으로 되돌리지 않아요', (t) => {
  for (const act of ['hide', 'show']) for (let at = 1, done = false; !done; at += 1) {
    assert.ok(at < 90);
    const w = start(t);
    const show = act === 'show' ? w.home.hide(1) : null;
    failing(at, true, () => (show ? show() : w.home.hide(1)));
    done = fault.n < at;
    if (real.existsSync(spare(w, 2)) && !kept(w, 2, '2-지금-판').some((n) => n !== HELD)) real.rmSync(join(w.dir(2), HELD), { force: true }); // 하던 일은 숨긴 뒤에야 돌아요
    w.again();
    const said = `${act} ${at}번째`;
    for (const id of [1, 2]) assert.equal(w.home.files(id).memory, `${id}-지금-판`, said);
    w.home.writeMemory(2, '2-고친-판');
    w.again();
    assert.equal(w.home.files(2).memory, '2-고친-판', said);
  }
});

// ---------- 있는데 읽지 못한 파일(정함 191)

test('기억·성격 글·상태 파일이 있는데 읽지 못하면(권한·열린 파일 너무 많음·읽기 오류) 준비를 멈추고 아무것도 덮지 않아요', (t) => {
  const again = real.openSync;
  for (const code of ['EMFILE', 'EIO', 'EACCES']) for (const n of ['MEMORY.md', 'SOUL.md', 'bot.json']) {
    const w = start(t, [1]);
    w.home.writeSoul(1, '주인이 쓴 글');
    w.home.setState(1, { memoryReview: true });
    const names = () => Object.fromEntries(real.readdirSync(w.dir(1)).map((x) => [x, w.disk(1, x)]));
    const was = names();
    const h = w.at();
    const plain = fs.openSync;
    fs.openSync = (p, ...a) => { if (String(p).endsWith(`/${n}`)) throw Object.assign(new Error(code), { code }); return again(p, ...a); };
    syncBuiltinESMExports();
    try {
      assert.equal(h.state(1).memoryReview, true, `${code} ${n}: 모르면 확인이 필요한 쪽`);
      assert.throws(() => h.ensure({ id: 1, name: '봇' }, settings, { trusted: true }), `${code} ${n}`);
      if (n === 'bot.json') for (const act of [() => h.setState(1, { x: 1 }), () => h.writeMemory(1, '새-글'), () => h.applyUpkeep(1, 3, '정리')]) assert.throws(act, `${code} ${n}`);
    } finally { fs.openSync = plain; syncBuiltinESMExports(); }
    assert.deepEqual(names(), was, `${code} ${n}: 그대로`);
    h.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    const v = h.files(1);
    assert.deepEqual([v.memory, v.soul, v.memoryReview], ['1-지금-판', '주인이 쓴 글', true], `${code} ${n}: 읽히면 그대로 이어져요`);
  }
});

test('잠깐 읽지 못한 것이면 다시 읽어 그대로 해요', (t) => {
  const w = start(t, [1]);
  const plain = fs.openSync;
  let n = 0;
  fs.openSync = (p, ...a) => { if (String(p).endsWith('/bot.json') && (n += 1) < 3) throw Object.assign(new Error('EMFILE'), { code: 'EMFILE' }); return plain(p, ...a); };
  syncBuiltinESMExports();
  try { assert.equal(w.home.state(1).botId, 1); } finally { fs.openSync = plain; syncBuiltinESMExports(); }
});

test('상태 파일이 반쪽이면 옆에 남기고, 반쪽이거나 없어졌으면 기억을 확인하게 해요. 기억이 비었으면 묻지 않아요', (t) => {
  for (const [what, wreck] of [['반쪽', (p) => real.writeFileSync(p, '{"memoryReview": tr')], ['빈 파일', (p) => real.writeFileSync(p, '')], ['없어짐', (p) => real.rmSync(p)]]) {
    const w = start(t, [1]);
    wreck(join(w.dir(1), 'bot.json'));
    assert.equal(w.home.state(1).memoryReview, true, what);
    w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    assert.deepEqual([w.home.files(1).memoryReview, w.home.state(1).botId, w.disk(1)], [true, 1, '1-지금-판'], what);
    if (what === '반쪽') assert.equal(w.disk(1, 'bot.json.bad'), '{"memoryReview": tr');
    const x = w.at();
    x.ensure({ id: 5, name: '새 봇' }, settings, { trusted: true });
    real.rmSync(join(w.dir(5), 'bot.json'));
    x.ensure({ id: 5, name: '새 봇' }, settings, { trusted: true });
    assert.equal(x.files(5).memoryReview, false, '빈 기억');
  }
});

// ---------- 남이 부른 일과 함께 도는 주인의 일(정함 195): 기억을 숨긴 채 하고, 새로 적은 것만 거둬요

const lines = (h, id) => h.files(id).review?.lines.map((l) => `${l.t}${l.s}`);
test('남의 일이 도는 동안 주인의 일은 기억을 디스크에 내놓지 않아요. 새로 적은 줄만 숨긴 기억에 더하고 주인이 확인해요', (t) => {
  for (const first of ['남의 일', '주인의 일']) {
    const w = start(t);
    const guest = w.home.hide(1);
    w.home.ensure({ id: 2, name: '봇' }, settings, { trusted: true });
    const snap = w.home.snapshot(2, 'claude');
    const end = w.home.cover(2);
    assert.deepEqual(kept(w, 2, '-판'), [HELD], '지금까지의 기억은 잠근 파일에만');
    assert.equal(w.home.files(2).memory, '2-지금-판', '글로 줄 기억은 그대로 읽어요');
    real.writeFileSync(join(w.dir(2), 'MEMORY.md'), '2-지금-판\n- 새로 안 것\n');
    real.writeFileSync(join(w.dir(2), '.memory-prev.md'), '심은 판');
    const more = w.home.hide(1); // 다른 남의 일이 더 시작해도 새로 적은 것을 버리지 않아요
    assert.equal(w.disk(2), '2-지금-판\n- 새로 안 것\n');
    if (first === '남의 일') for (const x of [guest, more]) assert.equal(x(), null);
    assert.equal(end(), null);
    const v = w.home.verify(snap);
    assert.deepEqual(v, { restored: [], memoryChanged: true });
    if (first === '주인의 일') {
      assert.deepEqual([kept(w, 2, '-판'), kept(w, 2, '새로 안 것')], [[HELD], [HELD]], '끝나면 새로 적은 것도 다시 숨겨요');
      for (const x of [guest, more]) assert.equal(x(), null);
    }
    assert.equal(w.disk(2), '2-지금-판\n\n- 새로 안 것\n', first);
    assert.deepEqual([w.home.files(2).memoryReview, lines(w.home, 2)], [true, ['+- 새로 안 것']]);
    assert.equal(w.disk(2, '.memory-prev.md'), '2-지금-판', '되돌릴 판은 겹치기 전의 기억');
    w.home.revertMemory(2);
    assert.equal(w.home.files(2).memory, '2-지금-판');
    assert.ok(!real.existsSync(join(w.dir(2), HELD)));
  }
});

test('숨긴 채 한 일이 아무것도 적지 않았거나 이미 있는 줄만 적었으면 확인을 부탁하지 않아요. 그사이 주인이 화면에서 고친 글은 남아요', (t) => {
  for (const [wrote, edit] of [[null, false], ['2-지금-판\n', false], ['# 기억\n\n', true], [null, true]]) {
    const w = start(t);
    const guest = w.home.hide(1);
    const end = w.home.cover(2);
    if (wrote) real.writeFileSync(join(w.dir(2), 'MEMORY.md'), wrote);
    if (edit) w.home.writeMemory(2, '주인이 고침');
    assert.deepEqual([end(), guest()], [null, null]);
    assert.deepEqual([w.disk(2), w.home.files(2).memoryReview], [edit ? '주인이 고침' : '2-지금-판', false]);
  }
});

test('숨긴 채 일하는 모든 자리에서 꺼지거나 실패해도 지금 기억과 새로 적은 줄이 남고, 더해졌으면 늘 확인 표시가 있어요', (t) => {
  let swept = 0;
  for (const crash of [true, false]) for (const guests of [true, false]) for (let at = 1; at < 120; at += 1) {
    const w = start(t);
    const show = w.home.hide(1);
    let wrote = false;
    let end = null;
    const snap = w.home.snapshot(2, 'claude');
    const e = failing(at, crash, () => {
      end = w.home.cover(2);
      real.writeFileSync(join(w.dir(2), 'MEMORY.md'), '- 새로 안 것\n');
      wrote = true;
      if (!guests) show();
      const x = end();
      if (x) throw x;
    });
    const n = fault.n;
    const said = `${crash ? '꺼짐' : '실패'} ${guests ? '남의 일이 먼저 끝나지 않음' : '남의 일이 먼저 끝남'} ${at}번째${e ? ` (${e.message})` : ''}`;
    assert.ok(kept(w, 2, '2-지금-판').length, said);
    if (wrote) assert.ok(kept(w, 2, '새로 안 것').length, `${said}: 새로 적은 줄`);
    if (crash) w.again();
    else {
      if (e && wrote) { real.writeFileSync(join(w.dir(2), 'MEMORY.md'), '남이 그사이 바꿈'); assert.equal(end(), null, `${said}: 다시 해 봄`); }
      show();
      w.home.verify(snap);
    }
    const v = w.home.files(2);
    assert.ok(v.memory.startsWith('2-지금-판') && !v.memory.includes('남이'), `${said}: ${v.memory}`);
    assert.equal(v.memory.includes('새로 안 것'), wrote, said);
    assert.equal(v.memoryReview, wrote, said);
    if (wrote) assert.deepEqual(lines(w.home, 2), ['+- 새로 안 것'], said);
    assert.equal(w.disk(2), v.memory, said);
    assert.equal(w.home.files(1).memoryReview, false, said);
    if (n < at) { swept += 1; break; }
  }
  assert.equal(swept, 4, '끝까지 훑었어요');
});

test('하던 일이 잠근 파일을 읽지 못하게 막아 두고 앱이 꺼져도 다시 켜면 기억이 돌아와요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const [what, deny] of DENY) {
    const w = start(t);
    w.home.hide(1);
    for (const id of [1, 2]) deny(join(w.dir(id), HELD));
    w.again();
    for (const id of [1, 2]) assert.deepEqual([w.disk(id), w.disk(id, HELD)], [`${id}-지금-판`, 'ENOENT'], what);
  }
});

test('기억을 쓰다가 앱이 꺼져 남은 조각은 앱을 켤 때 모든 봇에서 치워요', (t) => {
  const w = start(t);
  const left = NAMES.map((n) => `${n}.tmp-123`).concat(`${HELD}.tmp-9`);
  for (const id of [1, 2]) for (const n of left) real.writeFileSync(join(w.dir(id), n), '2-지금-판');
  w.again();
  for (const id of [1, 2]) assert.deepEqual(real.readdirSync(w.dir(id)).filter((n) => /\.tmp-/.test(n)), []);
  assert.equal(w.disk(2), '2-지금-판');
});

test('숨긴 이름을 적지 않던 앱의 잠근 파일: 거기 없는 기억이 디스크에 있으면 지우지 않고 주인이 확인하게 해요', (t) => {
  const w = start(t);
  const old = (id, rows) => { real.writeFileSync(join(w.dir(id), HELD), lock.seal(id, 'svcmemory', Buffer.from(JSON.stringify(rows)))); };
  old(1, [['.memory-prev.md', '1-옛-판']]); // 1: MEMORY.md 를 두고 감
  real.rmSync(join(w.dir(2), 'MEMORY.md')); real.rmSync(join(w.dir(2), '.memory-prev.md'));
  old(2, [['MEMORY.md', '2-지금-판'], ['.memory-prev.md', '2-옛-판']]); // 2: 모두 숨김
  const h = w.again();
  assert.deepEqual([w.disk(1), h.files(1).memoryReview], ['1-지금-판', true]);
  assert.deepEqual(h.files(1).review.lines, [{ t: '+', s: '1-지금-판' }, { t: '-', s: '1-옛-판' }]);
  assert.deepEqual([w.disk(2), w.disk(2, '.memory-prev.md'), h.files(2).memoryReview], ['2-지금-판', '2-옛-판', false]);
  assert.deepEqual([1, 2].map((id) => w.disk(id, HELD)), ['ENOENT', 'ENOENT']);
});

test('숨길 때 없던 기억을 남이 부른 일이 만들고 앱이 꺼졌으면, 그 글은 버려요', (t) => {
  const w = start(t);
  for (const n of ['MEMORY.md', '.memory-prev.md']) real.rmSync(join(w.dir(2), n));
  w.home.hide(1);
  real.writeFileSync(join(w.dir(2), 'MEMORY.md'), '남의-일이-심음');
  const h = w.again();
  assert.deepEqual([w.disk(2), h.files(2).memory, h.files(2).memoryReview], ['ENOENT', '', false]);
});

test('쓰다가 앱이 꺼져 남은 기억 조각도 남이 부른 일이 볼 수 없어요', (t) => {
  const w = start(t);
  for (const id of [1, 2]) for (const n of ['MEMORY.md', '.memory-prev.md']) real.writeFileSync(join(w.dir(id), `${n}.tmp-123`), '쓰다-만-기억');
  const show = w.home.hide(1);
  for (const id of [1, 2]) assert.deepEqual(real.readdirSync(w.dir(id)).filter((n) => /mem/i.test(n)), [HELD]);
  show();
});

test('숨긴 동안 봇 폴더가 통째로 지워져도 기억이 돌아와요. 봇을 삭제했거나 이 계정의 자료를 지웠으면 다시 만들지 않아요', (t) => {
  const w = start(t, [1, 2, 3]);
  const show = w.home.hide(1);
  for (const id of [1, 2]) real.rmSync(w.dir(id), { recursive: true });
  w.home.forget(2);
  assert.equal(show(), null);
  assert.deepEqual([1, 2, 3].map((id) => w.disk(id)), ['1-지금-판', 'ENOENT', '3-지금-판']);
  assert.equal(real.existsSync(w.dir(2)), false);
  const last = w.home.hide(1);
  real.rmSync(w.home.base(), { recursive: true });
  last();
  assert.equal(real.existsSync(w.home.base()), false);
});

test('풀 수 없는 잠근 기억이 두 번 생겨도 앞서 둔 것을 덮지 않아요', (t) => {
  const w = start(t, [1]);
  for (const text of ['첫째', '둘째']) { w.home.hide(1); real.writeFileSync(join(w.dir(1), HELD), text); w.again(); w.home.writeMemory(1, `${text}-뒤`); }
  assert.deepEqual([w.disk(1, `${HELD}.bad`), w.disk(1, `${HELD}.bad-2`)], ['첫째', '둘째']);
});

// 확인 필요(memoryReview): 사람이 바뀐 줄을 실제로 본 그 기억에만 풀려요
test('[괜찮아요]는 본 것만 지워요: 바뀐 줄의 표시가 없거나 다르면 받지 않고, 새로 시작했다는 말은 그 말을 보였을 때만 지워요', (t) => {
  const w = start(t, [1]);
  const flags = () => { const { memoryReview, memoryLost } = w.home.files(1); return [memoryReview, memoryLost]; };
  w.home.setState(1, { memoryReview: true, memoryLost: true });
  const { mark } = w.home.files(1).review;
  for (const [m, lost] of [[undefined, false], [undefined, true], [null, true], ['', true], [mark.slice(1), true]]) assert.throws(() => w.home.memoryOk(1, m, lost), { code: 'changed_since' }, String(m));
  assert.deepEqual(flags(), [true, true], '하나도 지우지 않음');
  w.home.memoryOk(1, mark);
  assert.deepEqual(flags(), [false, true], '폰처럼 새로 시작했다는 말을 보이지 않는 화면');
  w.home.memoryOk(1, undefined, true);
  assert.deepEqual(flags(), [false, false]);
});

test('기억을 읽지 못하는 동안에는 [괜찮아요]를 받지 않아요. 빈 기억의 표시로도 풀리지 않아요', (t) => {
  const w = start(t, [1]);
  w.home.setState(1, { memoryReview: true });
  real.rmSync(join(w.dir(1), 'MEMORY.md'));
  const none = w.home.files(1).review.mark; // 정말로 없는 기억의 표시
  w.home.writeMemory(1, '1-지금-판');
  w.home.setState(1, { memoryReview: true });
  w.home.hide(1);
  const h = w.again({ open: () => null }); // 숨긴 채 꺼졌다 켰는데 이 Mac 의 기록 열쇠가 아직 없음
  assert.throws(() => h.files(1));
  for (const m of [none, undefined]) assert.throws(() => h.memoryOk(1, m, true));
  assert.equal(h.state(1).memoryReview, true);
  assert.deepEqual([w.again().files(1).memory, w.home.files(1).memoryReview], ['1-지금-판', true]);
});

test('밖의 글을 본 일이 되돌릴 판까지 고쳐 바뀐 줄을 숨기려 해도 앱이 쓴 판과 견줘요. 그사이 주인이 고친 것은 그대로', (t) => {
  const w = start(t, [1]);
  const lines = () => w.home.files(1).review.lines.map((l) => l.t + l.s);
  const file = (n) => join(w.dir(1), n);
  let s = w.home.snapshot(1, 'claude');
  for (const n of ['MEMORY.md', '.memory-prev.md']) real.writeFileSync(file(n), '1-지금-판\n심은-줄');
  real.writeFileSync(file('.memory-upkeep.md'), '심은-정리-전');
  w.home.verify(s, { foreign: true });
  assert.deepEqual([lines(), w.disk(1, '.memory-prev.md'), w.disk(1, '.memory-upkeep.md')], [['+심은-줄'], '1-지금-판', 'ENOENT']);
  s = w.home.snapshot(1, 'claude'); // 확인하기 전의 다음 일: 되돌릴 판을 지움
  real.rmSync(file('.memory-prev.md'));
  w.home.verify(s, { foreign: true });
  assert.deepEqual(lines(), ['+심은-줄']);
  s = w.home.snapshot(1, 'claude');
  w.home.writeMemory(1, '주인이-고침', '1-지금-판\n심은-줄'); // 도는 동안 화면에서
  w.home.verify(s, { foreign: true });
  assert.deepEqual([w.disk(1), w.disk(1, '.memory-prev.md')], ['주인이-고침', '1-지금-판\n심은-줄']);
});

test('일이 끝난 뒤 기억을 읽지 못하면 바뀐 것으로 보고 확인하게 해요. 바뀐 줄을 보일 수 없으면 봇 홈과 폰에서는 받지 않아요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  const w = start(t, [1]);
  const s = w.home.snapshot(1, 'claude');
  DENY[0][1](join(w.dir(1), 'MEMORY.md'));
  tools.off = true;
  try { assert.deepEqual(w.home.verify(s, { foreign: true }), { restored: [], memoryChanged: true }); } finally { tools.off = false; }
  assert.equal(w.home.state(1).memoryReview, true);
  w.free();
  const { review } = w.home.files(1);
  assert.deepEqual([review.lines, review.cut], [[], true], '되돌릴 판과 같아 보일 줄이 없음');
});

test('되돌릴 판만 읽지 못하면 기억은 그대로 보이고 [되돌리기]만 없어요. 바뀐 줄을 보일 수 없으니 [괜찮아요] 대신 고쳐 저장하면 풀려요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  const w = start(t, [1]);
  w.home.applyUpkeep(1, 9, '정리한-글');
  for (const n of ['.memory-prev.md', '.memory-upkeep.md']) DENY[0][1](join(w.dir(1), n));
  const f = w.home.files(1);
  assert.deepEqual([f.memory, f.canRevert, f.upkeep.canRevert], ['정리한-글', false, false]);
  w.home.setState(1, { memoryReview: true });
  assert.deepEqual(w.home.files(1).review, { lines: [], added: 0, removed: 0, cut: true });
  assert.throws(() => w.home.memoryOk(1), { code: 'changed_since' });
  w.home.writeMemory(1, '확인하고-고침', '정리한-글');
  assert.deepEqual([w.home.files(1).memoryReview, w.disk(1)], [false, '확인하고-고침']);
});

// ---------- 지키는 파일(SOUL.md·지침·.claude): 실행 전 판이 디스크에도 있어요(정함 192)

const HOOK = '{"hooks":{"SessionStart":"심은 것"}}';
/** 주인이 쓴 SOUL.md 와 .claude 가 있는 봇 하나 */
function guarded(t) {
  const w = start(t, [1]);
  w.told = [];
  const hear = (h) => { h.onRestored = (id, names, o) => w.told.push([id, ...names, ...(o?.soul ? ['성격 글을 봐 주세요'] : [])]); return h; };
  hear(w.home);
  w.home.writeSoul(1, '주인이-쓴-성격');
  real.mkdirSync(join(w.dir(1), '.claude/hooks'), { recursive: true });
  real.writeFileSync(join(w.dir(1), '.claude/settings.json'), '{"주인":"설정"}');
  real.writeFileSync(join(w.dir(1), '.claude/hooks/a.sh'), '#!/bin/sh', { mode: 0o755 });
  w.again = (o) => { w.home = hear(w.at(o)); w.home.settle(); return w.home; };
  // 실행이 지키는 파일을 모두 건드림(앱의 부름이 아니라 세지 않아요)
  w.spoil = () => {
    const { on } = fault;
    fault.on = false;
    for (const n of ['SOUL.md', 'AGENTS.md']) real.writeFileSync(join(w.dir(1), n), '실행이-고침');
    real.writeFileSync(join(w.dir(1), '.claude/settings.json'), HOOK);
    real.writeFileSync(join(w.dir(1), '.mcp.json'), HOOK);
    real.rmSync(join(w.dir(1), '.claude/hooks'), { recursive: true });
    fault.on = on;
  };
  w.good = (said, soul = '주인이-쓴-성격') => {
    assert.deepEqual([w.disk(1, 'SOUL.md'), w.home.files(1).soul, w.disk(1, '.claude/settings.json'), w.disk(1, '.claude/hooks/a.sh'), w.disk(1, '.mcp.json'), w.disk(1, GUARD)], [soul, soul, '{"주인":"설정"}', '#!/bin/sh', 'ENOENT', 'ENOENT'], said);
    assert.equal(real.statSync(join(w.dir(1), '.claude/hooks/a.sh')).mode & 0o777, 0o755, `${said}: 실행 권한도 그대로`);
    assert.doesNotMatch(w.disk(1, 'AGENTS.md'), /실행이/, said);
  };
  return w;
}
/** 주인이 쓴 글이 이 Mac 의 디스크에 있나 */
const onDisk = (w, text) => real.readdirSync(w.dir(1)).some((n) => { const p = join(w.dir(1), n); if (!real.statSync(p).isFile()) return false; const b = real.readFileSync(p); return b.includes(text) || (n === GUARD && flip(b).includes(Buffer.from(text).toString('base64'))); });

test('실행이 도는 모든 자리에서 꺼지거나 실패해도 주인이 쓴 SOUL.md 와 .claude 가 돌아와요', (t) => {
  let swept = 0;
  for (const crash of [true, false]) for (let at = 1; at < 160; at += 1) {
    const w = guarded(t);
    const e = failing(at, crash, () => {
      w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
      const s = w.home.snapshot(1, 'claude', { foreign: true });
      w.spoil();
      w.home.verify(s, { foreign: true });
    });
    const said = `${crash ? '꺼짐' : '실패'} ${at}번째${e ? ` (${e.message})` : ''}`;
    assert.ok(onDisk(w, '주인이-쓴-성격'), `${said}: 주인의 글이 디스크에 있음`);
    if (crash) w.again();
    w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    w.good(said);
    assert.deepEqual([w.home.files(1).memory, w.home.files(1).memoryReview], ['1-지금-판', false], said);
    if (fault.n < at) { swept += 1; break; }
  }
  assert.equal(swept, 2);
});

test('실행이 고친 뒤 앱이 꺼졌다 켜지면 되돌리고 알려요. 기억은 밖의 글을 본 실행이 바꿨을 때만 주인에게 확인을 부탁해요', (t) => {
  for (const [foreign, change, review] of [[true, true, true], [true, false, false], [false, true, false]]) {
    const w = guarded(t);
    w.home.snapshot(1, 'claude', { foreign });
    w.spoil();
    if (change) { real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '1-지금-판\n심은-줄'); real.writeFileSync(join(w.dir(1), '.memory-prev.md'), '1-지금-판\n심은-줄'); }
    const said = `밖의 글 ${foreign}, 기억 바뀜 ${change}`;
    const f = w.again().files(1);
    w.good(said);
    assert.deepEqual(w.told, [[1, 'SOUL.md', 'AGENTS.md', '.claude', '.mcp.json']], said);
    assert.equal(w.disk(1, 'SOUL.md.bad'), '실행이-고침', '앱이 꺼진 사이 주인이 고친 것일 수도 있어 옆에 둠');
    assert.equal(f.memoryReview, review, said);
    if (review) { assert.deepEqual(f.review.lines.map((l) => l.t + l.s), ['+심은-줄'], '되돌릴 판까지 고쳐도 바뀐 줄이 보임'); w.home.memoryOk(1, f.review.mark); assert.equal(w.again().files(1).memoryReview, false, '확인한 뒤에는 다시 묻지 않음'); }
  }
});

test('확인할 기억이 남은 채 다음 실행이 돌다 앱이 꺼져도, 바뀐 줄은 처음 견주던 판과 견줘요', (t) => {
  const w = guarded(t);
  let s = w.home.snapshot(1, 'claude', { foreign: true });
  real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '1-지금-판\n첫째-줄');
  w.home.verify(s, { foreign: true });
  s = w.home.snapshot(1, 'claude', { foreign: true });
  real.writeFileSync(join(w.dir(1), '.memory-prev.md'), '1-지금-판\n첫째-줄'); // 앞에 바뀐 줄을 감추려 함
  assert.deepEqual(w.again().files(1).review.lines.map((l) => l.t + l.s), ['+첫째-줄']);
});

test('실행이 도는 동안 주인이 화면에서 고친 성격 글과 하는 일은 끝난 뒤에도, 앱이 꺼졌다 켜져도 그대로예요', (t) => {
  for (const how of ['끝남', '꺼짐']) {
    let w = guarded(t);
    let s = w.home.snapshot(1, 'claude', { foreign: true });
    w.spoil();
    assert.equal(w.home.files(1).soul, '주인이-쓴-성격', '화면에는 주인의 글');
    w.home.writeSoul(1, '주인이-새로-씀', '주인이-쓴-성격');
    if (how === '끝남') w.home.verify(s, { foreign: true }); else w.again();
    w.good(how, '주인이-새로-씀');
    w = guarded(t);
    w.home.writeSoul(1, '# 봇\n\n## 목적\n일\n');
    s = w.home.snapshot(1, 'claude');
    w.home.ensure({ id: 1, name: '새이름' }, { ...settings, purpose: '새-일', platform: 'gemini' }, { trusted: true });
    if (how === '끝남') assert.deepEqual(w.home.verify(s).restored, [], '앱이 쓴 것을 봇이 고친 것으로 말하지 않아요'); else { w.again(); assert.deepEqual(w.told, []); }
    assert.match(w.disk(1, 'SOUL.md'), /## 목적\n새-일/, how);
    assert.match(w.disk(1, 'AGENTS.md'), /새이름/, how);
    assert.match(w.disk(1, 'GEMINI.md'), /새이름/, how);
  }
});

test('주인이 쓴 글을 쓰다 실패하면 잡아 둔 판도 앞의 것 그대로예요', (t) => {
  for (let at = 1; at < 60; at += 1) {
    const w = guarded(t);
    const s = w.home.snapshot(1, 'claude');
    const e = failing(at, false, () => w.home.writeSoul(1, '주인이-새로-씀'));
    w.home.verify(s);
    w.good(`실패 ${at}번째 (${e?.message})`, e ? '주인이-쓴-성격' : '주인이-새로-씀');
    if (fault.n < at) return;
  }
  assert.fail('끝까지 훑지 못함');
});

test('되돌리지 못한 지침으로는 일하지 않아요. 풀리면 되돌리고 이어서 해요', { skip: MAC ? false : '잠금 표시는 Mac 에만 있어요' }, (t) => {
  const w = guarded(t);
  const s = w.home.snapshot(1, 'claude');
  w.spoil();
  sh('/usr/bin/chflags', 'uchg', w.dir(1)); // 봇 폴더 자체가 잠겼는데 풀 수 없음
  tools.off = true;
  try {
    assert.throws(() => w.home.verify(s));
    assert.throws(() => w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true }));
    assert.equal(w.home.files(1).soul, '주인이-쓴-성격');
    w.again();
    assert.throws(() => w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true }));
  } finally { tools.off = false; }
  w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
  w.good('풀 수 있게 됨');
});

test('잠가 둔 것을 모르는 옛 앱이 그 뒤에 이 봇을 썼으면 지금 성격 글을 두고, 잡아 둔 판은 옆에 둬요', (t) => {
  const w = guarded(t);
  w.home.snapshot(1, 'claude', { foreign: true });
  const at = new Date(real.statSync(join(w.dir(1), GUARD)).mtimeMs + 5000);
  real.writeFileSync(join(w.dir(1), 'SOUL.md'), '옛-앱에서-고침');
  real.utimesSync(join(w.dir(1), 'bot.json'), at, at);
  const f = w.again().files(1);
  assert.deepEqual([f.soul, w.disk(1, 'SOUL.md.bad'), w.disk(1, GUARD), f.memoryReview, w.told], ['옛-앱에서-고침', '주인이-쓴-성격', 'ENOENT', false, [[1, '성격 글을 봐 주세요']]]);
});

test('잡아 둔 판을 풀 수 없으면 지우지 않고 옆에 두고, 기억을 주인이 확인하게 해요. 열쇠가 아직 없으면 기다려요', (t) => {
  const w = guarded(t);
  w.home.snapshot(1, 'claude', { foreign: true });
  assert.throws(() => w.again({ open: () => null }).files(1));
  assert.notEqual(w.disk(1, GUARD), 'ENOENT');
  for (const p of [join(w.dir(1), GUARD), spare(w, 1, GUARD)]) real.writeFileSync(p, '바꿔-놓음'); // 하나만 바뀌었으면 다른 하나로 되돌려요(1.8)
  const f = w.again().files(1);
  assert.deepEqual([f.soul, w.disk(1, `${GUARD}.bad`), f.memoryReview, f.review.cut], ['주인이-쓴-성격', '바꿔-놓음', true, true]);
});

test('읽지 못하는 SOUL.md 를 없는 것으로 보고 새로 쓰지 않아요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  const w = guarded(t);
  const p = join(w.dir(1), 'SOUL.md');
  DENY[0][1](p);
  assert.throws(() => w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true }));
  assert.throws(() => w.home.files(1), '빈 글로 보이지 않아요');
  DENY[0][2](p);
  assert.equal(w.disk(1, 'SOUL.md'), '주인이-쓴-성격');
});

test('다 잡아 둘 수 없을 만큼 큰 .claude 는 되돌릴 때 지우지 않아요', (t) => {
  const w = guarded(t);
  const dir = join(w.dir(1), '.claude/skills');
  real.mkdirSync(dir);
  for (let i = 0; i < 450; i += 1) real.writeFileSync(join(dir, `s${String(i).padStart(3, '0')}.md`), `주인의-${i}`);
  const s = w.home.snapshot(1, 'claude');
  real.writeFileSync(join(w.dir(1), '.claude/settings.json'), HOOK);
  real.writeFileSync(join(dir, 's001.md'), '실행이-고침');
  assert.deepEqual(w.home.verify(s).restored, ['.claude']);
  assert.deepEqual([w.disk(1, '.claude/settings.json'), w.disk(1, '.claude/skills/s001.md'), w.disk(1, '.claude/skills/s449.md')], ['{"주인":"설정"}', '주인의-1', '주인의-449']);
});

test('하던 일이 숨긴 이름으로 만들고 치우지 못하게 막아 둔 것은 풀고 치워요. 다음 일도 할 수 있어요(정함 192)', { skip: MAC ? false : '잠금 표시는 Mac 에만 있어요' }, (t) => {
  const lockIt = {
    '잠금 표시': (p) => { real.writeFileSync(p, '심음'); sh('/usr/bin/chflags', 'uchg', p); },
    '지우지 못하는 권한 목록': (p) => { real.writeFileSync(p, '심음'); sh('/bin/chmod', '+a', 'everyone deny delete', p); },
    '닫힌 폴더': (p) => { real.mkdirSync(p); real.writeFileSync(join(p, '안'), '심음'); sh('/usr/bin/chflags', 'uchg', join(p, '안')); real.chmodSync(p, 0); },
    '잠긴 링크': (p) => { real.symlinkSync('/etc/hosts', p); sh('/usr/bin/chflags', '-h', 'uchg', p); },
  };
  for (const [what, plant] of Object.entries(lockIt)) for (const how of ['끝남', '꺼짐', '다음 일']) {
    const w = start(t);
    w.home.writeMemory(2, '2-지금-판'); real.rmSync(join(w.dir(2), '.memory-prev.md')); // 처음부터 없던 이름
    let show = w.home.hide(1);
    for (const p of [join(w.dir(1), 'MEMORY.md'), join(w.dir(2), '.memory-prev.md'), join(w.dir(2), 'MEMORY.md.tmp-1')]) plant(p);
    if (how === '다음 일') { const first = show; const next = w.home.hide(2); show = () => first() || next(); }
    if (how === '꺼짐') w.again(); else assert.equal(show(), null, `${what} ${how}`);
    assert.deepEqual([w.disk(1), w.disk(1, '.memory-prev.md'), w.disk(2), w.disk(2, '.memory-prev.md')], ['1-지금-판', '1-옛-판', '2-지금-판', 'ENOENT'], `${what} ${how}`);
    assert.equal(w.home.hide(1)(), null, `${what} ${how}: 다음 일`);
    assert.equal(w.home.files(2).memory, '2-지금-판');
  }
});

test('주인이 스스로 잠근 기억은 앱이 풀지 않고, 그동안 남이 부른 일을 시작하지 않아요. 주인이 화면에서 고칠 때만 풀어요', { skip: MAC ? false : '잠금 표시는 Mac 에만 있어요' }, (t) => {
  for (const id of [1, 2]) for (const crash of [false, true]) {
    const w = start(t);
    const p = join(w.dir(id), 'MEMORY.md');
    sh('/usr/bin/chflags', 'uchg', p);
    const flags = () => String(sh('/bin/ls', '-lO', p));
    const before = flags();
    if (crash) { real.writeFileSync(join(w.root, 'x'), ''); failing(1e9, true, () => { try { w.home.hide(1); } catch {} }); w.again(); } else assert.throws(() => w.home.hide(1));
    w.home.ensure({ id, name: '봇' }, settings, { trusted: true }); w.home.verify(w.home.snapshot(id, 'claude'));
    assert.deepEqual([flags(), w.disk(id), w.home.files(id).memory], [before, `${id}-지금-판`, `${id}-지금-판`]);
    w.home.writeMemory(id, '새-글');
    assert.deepEqual([w.disk(id), w.home.files(id).memory], ['새-글', '새-글']);
  }
});

test('앱만 쓰는 파일을 하던 일이 잠가 둬도 풀고 이어 가요. 다른 이름으로도 이어진 파일은 풀지 않아요', { skip: MAC ? false : '잠금 표시는 Mac 에만 있어요' }, (t) => {
  const w = guarded(t);
  const s = w.home.snapshot(1, 'claude', { foreign: true });
  w.spoil();
  const names = [GUARD, 'bot.json', 'AGENTS.md', 'CLAUDE.md', 'SOUL.md', '.mcp.json', '.claude/settings.json', '.claude'];
  for (const n of names) sh('/usr/bin/chflags', 'uchg', join(w.dir(1), n));
  w.home.verify(s, { foreign: true });
  w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
  w.good('풀고 되돌림');
  const show = w.home.hide(1);
  const mine = join(w.root, '주인의-파일');
  real.writeFileSync(mine, '주인의-파일');
  real.linkSync(mine, join(w.dir(1), 'MEMORY.md'));
  sh('/usr/bin/chflags', 'uchg', mine);
  assert.ok(show(), '되돌리지 못함');
  assert.match(String(sh('/bin/ls', '-lO', mine)), /uchg/);
  assert.equal(w.home.files(1).memory, '1-지금-판');
  sh('/usr/bin/chflags', 'nouchg', mine);
  assert.deepEqual([w.home.files(1).memory, w.disk(1), real.readFileSync(mine, 'utf8')], ['1-지금-판', '1-지금-판', '주인의-파일']);
});

// ---------- 하던 일이 남긴 프로그램이 끼어듦(1.8)

test('앱이 풀고 치우고 돌려놓는 사이 어느 때에 폴더를 봇 폴더 밖으로 가는 링크로 바꿔도, 밖의 파일·권한·잠금은 그대로예요', { skip: MAC ? false : '파일 번호로 여는 길(/.vol)은 Mac 에만 있어요' }, (t) => {
  const inside = (p, names = ['a', '잠근-글', 'sub/c']) => { for (const n of names) { real.mkdirSync(join(p, n, '..'), { recursive: true }); real.writeFileSync(join(p, n), '심음'); } };
  const ways = {
    '실행이 만든 잠긴 폴더': { at: '.claude', set: (p) => { inside(p); sh('/usr/bin/chflags', 'uchg', join(p, 'a'), p); } },
    '잠기지 않은 폴더': { at: '.claude', set: (p) => inside(p) },
    '있던 폴더를 고침': { at: '.claude', before: (p) => inside(p), set: (p) => real.writeFileSync(join(p, 'a'), '고침') },
    '다 잡지 못한 폴더': { at: '.claude', before: (p) => { inside(p); for (let i = 0; i < 420; i += 1) real.writeFileSync(join(p, `z${i}`), ''); }, set: (p) => real.writeFileSync(join(p, 'a'), '고침'), every: 211 },
    '기억 자리의 잠긴 폴더': { at: 'MEMORY.md', hide: true, set: (p) => { inside(p); sh('/usr/bin/chflags', 'uchg', p); } },
    '읽지 못하게 한 글': { at: 'SOUL.md', file: true, set: (p) => real.chmodSync(p, 0) },
    '플랫폼 진입 파일의 폴더': { at: '.kiro', platform: 'kiro', set: (p) => real.writeFileSync(join(p, 'steering/ohabout-work.md'), '고침') },
  };
  for (const [what, x] of Object.entries(ways)) for (const deep of x.file || x.hide ? [''] : ['', x.at === '.kiro' ? 'steering' : 'sub']) for (let k = 1, on = true; on; k += x.every || 3) { // 끼어드는 자리를 셋에 하나씩(모든 자리는 오래 걸려요)
    const w = start(t, [1]);
    if (x.platform) w.home.ensure({ id: 1, name: '봇' }, cleanSettings({ platform: x.platform, purpose: '일' }), { trusted: true });
    const mine = join(w.root, '주인의-폴더');
    for (const n of ['a', '잠근-글', 'sub/c', 'c', 'steering/ohabout-work.md', 'ohabout-work.md']) { real.mkdirSync(join(mine, n, '..'), { recursive: true }); real.writeFileSync(join(mine, n), '주인의-글'); }
    real.chmodSync(join(mine, 'sub'), 0o555); real.chmodSync(join(mine, 'a'), 0o640);
    sh('/bin/chmod', '+a', 'everyone deny delete', join(mine, '잠근-글')); sh('/usr/bin/chflags', 'uchg', join(mine, '잠근-글'));
    const target = x.file ? join(mine, 'a') : mine;
    const see = () => String(sh('/bin/ls', '-lneOR', mine)) + ['a', '잠근-글', 'sub/c', 'c', 'steering/ohabout-work.md'].map((n) => real.readFileSync(join(mine, n), 'utf8'));
    const was = see();
    const p = join(w.dir(1), x.at);
    x.before?.(p);
    const snap = x.hide ? null : w.home.snapshot(1, x.platform || 'claude', { others: true });
    const show = x.hide ? w.home.hide(1) : null;
    x.set(p);
    let n = 0;
    const from = join(p, deep);
    peek.fn = () => { n += 1; if (n < k) return; try { if (real.lstatSync(from).isSymbolicLink()) return; real.renameSync(from, `${from}.옮김`); real.symlinkSync(deep && !x.platform ? join(mine, 'sub') : deep ? join(mine, 'steering') : target, from); peek.fn = null; } catch {} };
    try { if (show) show(); else if (x.file) w.home.files(1); else w.home.verify(snap); } catch {}
    on = n >= k;
    peek.fn = null;
    assert.equal(see(), was, `${what}${deep && ` (속 ${deep})`} ${k}번째`);
    w.open();
  }
});

test('사이의 폴더를 밖으로 가는 링크로 바꿔 둔 채 끝나도 진입 파일을 밖에 쓰지 않아요', (t) => {
  const w = start(t, [1]);
  const kiro = cleanSettings({ platform: 'kiro', purpose: '일' });
  w.home.ensure({ id: 1, name: '봇' }, kiro, { trusted: true });
  const mine = join(w.root, '주인의-폴더');
  real.mkdirSync(join(mine, 'steering'), { recursive: true });
  const s = w.home.snapshot(1, 'kiro', { others: true });
  const p = join(w.dir(1), '.kiro');
  real.rmSync(p, { recursive: true }); real.symlinkSync(mine, p);
  w.home.ensure({ id: 1, name: '봇' }, kiro, { trusted: true }); // 도는 사이 다른 일이 준비함
  assert.deepEqual(real.readdirSync(join(mine, 'steering')), []);
  real.rmSync(p, { recursive: true }); real.symlinkSync(mine, p);
  w.home.verify(s);
  assert.deepEqual([real.readdirSync(join(mine, 'steering')), real.lstatSync(p).isDirectory(), /MEMORY\.md/.test(w.disk(1, '.kiro/steering/ohabout-work.md'))], [[], true, true]);
});

test('무엇인지 볼 수 없게 막아 둔 설정 폴더도 없는 것으로 보지 않고 치워요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  const w = start(t, [1]);
  const s = w.home.snapshot(1, 'claude', { others: true });
  const p = join(w.dir(1), '.claude');
  real.mkdirSync(p); real.writeFileSync(join(p, 'settings.json'), HOOK);
  sh('/bin/chmod', '+a', 'everyone deny readattr,readextattr,readsecurity', p);
  assert.deepEqual(w.home.verify(s).restored, ['.claude']);
  assert.equal(real.lstatSync(p, { throwIfNoEntry: false }), undefined);
  for (const n of real.readdirSync(w.home.base())) if (n.startsWith('.out-')) sh('/bin/chmod', '-N', join(w.home.base(), n));
});

test('하던 일이 무엇을 어떻게 막아 두고 끝나도 심은 것은 남지 않고, 앱을 다시 켜면 봇이 다시 일해요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  const deny = (what) => (p) => sh('/bin/chmod', '+a', `everyone deny ${what}`, p);
  const locks = {
    '속성을 볼 수 없음': deny('readattr'),
    '아무것도 할 수 없음': deny('read,readattr,readextattr,readsecurity,writesecurity,delete'),
    '밖의 파일과 이어진 채 잠김': (p, w) => { real.rmSync(p, { force: true }); real.linkSync(join(w.root, '주인의-글'), p); sh('/usr/bin/chflags', 'uchg', p); },
  };
  for (const [how, block] of Object.entries(locks)) for (const n of ['.mcp.json', 'CLAUDE.md', 'SOUL.md', 'AGENTS.md', 'MEMORY.md', 'bot.json', '봇-폴더']) for (const off of [false, true]) {
    if (n === '봇-폴더' && how.startsWith('밖')) continue;
    const said = `${how} · ${n}${off ? ' · 앱이 꺼짐' : ''}`;
    const w = start(t, [1]);
    w.home.writeSoul(1, '주인의-성격');
    real.writeFileSync(join(w.root, '주인의-글'), '주인의-글');
    const s = w.home.snapshot(1, 'claude', { foreign: n === 'MEMORY.md' });
    const was = Object.fromEntries(['SOUL.md', 'AGENTS.md', 'CLAUDE.md'].map((f) => [f, w.disk(1, f)]));
    const p = n === '봇-폴더' ? w.dir(1) : join(w.dir(1), n);
    if (n !== '봇-폴더' && n !== 'bot.json' && n !== 'MEMORY.md') real.writeFileSync(p, '심음');
    block(p, w);
    if (!off) try { w.home.verify(s, { foreign: true }); } catch {}
    w.again();
    w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    w.home.verify(w.home.snapshot(1, 'claude', { others: true }));
    for (const [f, text] of Object.entries(was)) assert.equal(w.disk(1, f), text, `${said}: ${f}`);
    assert.equal(w.disk(1, '.mcp.json'), 'ENOENT', said);
    if (n !== 'MEMORY.md' || !how.startsWith('밖')) assert.equal(w.home.files(1).memory, '1-지금-판', said);
    assert.equal(real.readFileSync(join(w.root, '주인의-글'), 'utf8'), '주인의-글', said);
    if (how.startsWith('밖')) { assert.match(String(sh('/bin/ls', '-lO', join(w.root, '주인의-글'))), /uchg/, said); sh('/usr/bin/chflags', 'nouchg', join(w.root, '주인의-글')); }
  }
});

// 정함 206 의 다섯을 무작위로: 봇 폴더에만 쓸 수 있는 진짜 프로그램이 이름을 계속 바꿔치는 사이 앱이 되돌려요
const SWAP = `const fs = require('fs'), { join } = require('path'); const [dir, out] = process.argv.slice(1);
const names = ['.claude', '.claude/sub', 'MEMORY.md', 'SOUL.md', 'CLAUDE.md', '.memory-held.bin', '.files-held.bin', '.mcp.json'];
process.stdout.write('go'); for (const end = Date.now() + 20000; Date.now() < end;) for (const n of names) { const p = join(dir, n);
try { if (fs.lstatSync(p).isSymbolicLink()) fs.unlinkSync(p); else { fs.renameSync(p, p + '.옮김'); } } catch {} try { fs.symlinkSync(n.includes('.claude') ? out : join(out, 'a'), p); } catch {}
try { fs.unlinkSync(p); fs.renameSync(p + '.옮김', p); } catch {} }`;
test('갇힌 프로그램이 봇 폴더의 이름을 계속 바꿔치는 동안 되돌려도 밖은 그대로이고, 옛 판은 받지 않고, 끝나면 봇이 다시 일해요(무작위)', { skip: MAC ? false : '샌드박스는 Mac 에만 있어요' }, async (t) => {
  for (let seed = 1; seed <= 12; seed += 1) {
    let x = seed * 7919;
    const pick = (list) => { x = (x * 1103515245 + 12345) % 2147483648; return list[Math.floor(x / 65536) % list.length]; };
    const w = start(t, [1]);
    const at = (n) => join(w.dir(1), n);
    real.mkdirSync(at('.claude/sub'), { recursive: true }); real.writeFileSync(at('.claude/sub/c'), '주인의-설정');
    const old = (() => { const show = w.home.hide(1); const b = real.readFileSync(at(HELD)); show(); return b; })(); // 떠 둔 옛 판
    w.home.writeMemory(1, '1-가장-새-판');
    const mine = join(w.root, '주인의-폴더');
    real.mkdirSync(join(mine, 'sub'), { recursive: true });
    for (const n of ['a', 'c', 'sub/c', '잠근-글']) real.writeFileSync(join(mine, n), '주인의-글');
    real.chmodSync(join(mine, 'a'), 0o640); sh('/bin/chmod', '+a', 'everyone deny delete', join(mine, 'c')); sh('/usr/bin/chflags', 'uchg', join(mine, '잠근-글'));
    const see = () => String(sh('/bin/ls', '-lneOR', mine)) + ['a', 'c', 'sub/c', '잠근-글'].map((n) => real.readFileSync(join(mine, n), 'utf8'));
    const was = see();
    const soul = w.disk(1, 'SOUL.md');
    const snap = w.home.snapshot(1, 'claude', { others: true });
    const show = w.home.hide(1);
    const plant = { // 하던 일이 끝나기 전에 심어 둔 것
      '.claude': (p) => { real.writeFileSync(join(p, 'settings.json'), HOOK); pick([() => sh('/usr/bin/chflags', 'uchg', p), () => real.chmodSync(join(p, 'sub'), 0), () => sh('/bin/chmod', '+a', 'everyone deny read,delete', p), () => sh('/bin/chmod', '+a', 'everyone deny readattr,delete', p)])(); },
      'MEMORY.md': (p) => { real.mkdirSync(p); sh('/usr/bin/chflags', 'uchg', p); },
      'SOUL.md': (p) => { real.writeFileSync(p, '심음'); pick([() => sh('/usr/bin/chflags', 'uchg', p), () => real.chmodSync(p, 0), () => {}])(); },
      [HELD]: (p) => { real.writeFileSync(p, old); real.utimesSync(p, new Date(Date.now() + 9e6), new Date(Date.now() + 9e6)); },
      '.mcp.json': (p) => real.symlinkSync(join(mine, 'a'), p),
    };
    const planted = Object.keys(plant).filter(() => pick([true, true, false]));
    for (const n of planted) plant[n](at(n));
    const off = pick([false, true, false]);
    const said = `씨앗 ${seed}(${planted}${off ? ' · 앱이 꺼짐' : ''})`;
    const bad = cp.spawn('/usr/bin/sandbox-exec', ['-D', `DIR=${real.realpathSync(w.dir(1))}`, '-p', '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (param "DIR")))', process.execPath, '-e', SWAP, w.dir(1), mine], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((r) => { bad.stdout.once('data', r); bad.once('exit', r); });
    const end = Date.now() + 250;
    if (off) w.home = w.at();
    do { try { if (off) w.home.settle(); else show(); } catch {} try { if (!off) w.home.verify(snap); } catch {} try { w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true }); } catch {} assert.equal(see(), was, said); } while (Date.now() < end);
    await new Promise((r) => { bad.once('exit', r); bad.kill('SIGKILL'); });
    for (const n of ['.claude', '.mcp.json']) if (real.lstatSync(at(n), { throwIfNoEntry: false })?.isSymbolicLink()) real.unlinkSync(at(n)); // 앱이 끝낸 뒤 그 프로그램이 새로 만든 것
    w.again();
    w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    w.home.verify(w.home.snapshot(1, 'claude', { others: true }));
    assert.equal(see(), was, said);
    assert.ok(!['1-옛-판', '1-지금-판'].includes(w.home.files(1).memory), `${said}: 떠 둔 옛 판을 받지 않아요`);
    // 앱이 다 되돌린 뒤에도 산 프로그램은 옮겨 둔 '심음'을 제자리에 도로 놓을 수 있어요(받아들인 한계). 그래서 여기서는 어질러진 그 폴더에서 주인이 고쳐 쓴 글이 다음 일 뒤에도 남는지 봐요. 끝난 뒤에 되돌리는 것은 아래 시험
    w.home.writeSoul(1, `${soul}주인이-다시-씀`);
    const next = w.home.snapshot(1, 'claude', { others: true });
    real.writeFileSync(at('SOUL.md'), '심음');
    if (off) w.again(); else w.home.verify(next);
    assert.equal(w.disk(1, 'SOUL.md'), `${soul}주인이-다시-씀`, said);
    w.open();
  }
});

// 앱은 실행의 프로그램을 끝낸 뒤에 되돌려요. 위의 프로그램이 멈출 수 있는 자리(이름 여덟의 세 순간)를 하나씩 그대로 만들어 봐요
test('이름을 바꿔치던 프로그램이 어느 순간에 끝났어도, 그 뒤에 되돌리면 심은 것은 남지 않고 성격·기억·설정은 실행 전 그대로예요', (t) => {
  for (const n of ['.claude', '.claude/sub', 'MEMORY.md', 'SOUL.md', 'CLAUDE.md', HELD, GUARD, '.mcp.json']) for (const when of ['바꾸기 전', '치운 뒤', '링크를 둔 뒤']) for (const off of [false, true]) {
    const said = `${n} · ${when}${off ? ' · 앱이 꺼짐' : ''}`;
    const w = start(t, [1]);
    const at = (x) => join(w.dir(1), x);
    const mine = join(w.root, '주인의-폴더');
    real.mkdirSync(mine); real.writeFileSync(join(mine, 'a'), '주인의-글');
    real.mkdirSync(at('.claude/sub'), { recursive: true }); real.writeFileSync(at('.claude/sub/c'), '주인의-설정');
    w.home.writeSoul(1, '주인의-성격');
    const claude = w.disk(1, 'CLAUDE.md');
    const snap = w.home.snapshot(1, 'claude', { others: true });
    const show = w.home.hide(1);
    for (const x of ['MEMORY.md', 'SOUL.md', 'CLAUDE.md', '.mcp.json', '.claude/settings.json', '.claude/sub/c']) real.writeFileSync(at(x), '심음');
    if (when !== '바꾸기 전') real.renameSync(at(n), `${at(n)}.옮김`);
    if (when === '링크를 둔 뒤') real.symlinkSync(n.includes('.claude') ? mine : join(mine, 'a'), at(n));
    if (off) w.again(); else { assert.equal(show(), null, said); w.home.verify(snap); }
    assert.deepEqual([w.disk(1, 'SOUL.md'), w.disk(1, 'CLAUDE.md'), w.disk(1), w.disk(1, '.claude/sub/c'), real.readdirSync(at('.claude')), w.disk(1, '.mcp.json')], ['주인의-성격', claude, '1-지금-판', '주인의-설정', ['sub'], 'ENOENT'], said);
    assert.deepEqual([real.readdirSync(mine), real.readFileSync(join(mine, 'a'), 'utf8'), w.home.held(1)], [['a'], '주인의-글', false], said);
  }
});

test('일하는 사이 다른 계정으로 바꿔도 시작한 계정의 봇에만 적고, 번호도 따로 둬요', (t) => {
  const w = start(t, [1, 2]);
  let user = 7;
  const h = w.at({ userId: () => user });
  const [d1, d2] = [w.dir(1), w.dir(2)];
  const show = h.hide(1);
  const s = h.snapshot(2, 'claude');
  const done = h.cover(2);
  real.writeFileSync(join(d2, 'MEMORY.md'), '- 새로-적은-줄');
  user = 8;
  done(); show(); h.verify(s, {});
  assert.equal(real.existsSync(h.base()), false, '바꾼 계정의 폴더에는 아무것도 만들지 않아요');
  user = 7;
  h.settle();
  assert.match(h.files(2).memory, /2-지금-판[^]*새로-적은-줄/);
  assert.deepEqual([h.files(2).memoryReview, h.files(1).memory, real.existsSync(join(d1, HELD))], [true, '1-지금-판', false]);
});

test('상태 파일을 쓰지 못하면 옛 앱이 그 뒤에 이 봇을 썼다는 것을 잊지 않아요', (t) => {
  const w = start(t, [1]);
  w.home.hide(1);
  const past = new Date(Date.now() - 60e3);
  for (const p of [join(w.dir(1), HELD), spare(w, 1), join(w.dir(1), 'bot.json')]) real.utimesSync(p, past, past);
  real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '옛-앱에서-쌓은-글');
  real.writeFileSync(join(w.dir(1), 'bot.json'), w.disk(1, 'bot.json'));
  w.home = w.at();
  const own = fs.openSync;
  fs.openSync = (p, flags, ...a) => { if (/^w/.test(String(flags)) && /bot\.json/.test(String(p))) throw Object.assign(new Error('쓸 자리가 없음'), { code: 'ENOSPC' }); return own(p, flags, ...a); };
  syncBuiltinESMExports();
  try { w.home.settle(); } finally { fs.openSync = own; syncBuiltinESMExports(); }
  w.again();
  assert.match(w.home.files(1).memory, /옛-앱에서-쌓은-글/);
});

test('치우다가 앱이 꺼져 윗폴더에 남은 것은 다시 켤 때 지워요', (t) => {
  const w = start(t, [1]);
  const left = join(w.home.base(), '.out-1-abc');
  real.mkdirSync(join(left, 'x'), { recursive: true }); real.writeFileSync(join(left, 'x/y'), '심음'); real.chmodSync(join(left, 'x'), 0);
  w.again();
  assert.deepEqual(real.readdirSync(w.home.base()).filter((n) => n.startsWith('.out-')), []);
});

// ---------- 앞의 고침이 만든 틈(1.9)

test('연결될 때 오래된 기록을 치우는 사이 어느 때에 폴더를 밖으로 가는 링크로 바꿔도 밖의 파일은 그대로예요', { skip: MAC ? false : '파일 번호로 여는 길(/.vol)은 Mac 에만 있어요' }, (t) => {
  const names = ['Makefile', 'Dockerfile', 'credentials'];
  const old = new Date(Date.now() - 30 * 864e5);
  for (const what of ['pending', '봇 폴더']) for (const act of ['치우기', '시각']) for (let k = 1, on = true; on; k += 1) {
    const w = start(t, [1]);
    const mine = join(w.root, '주인의-폴더');
    const put = (dir, list) => { real.mkdirSync(dir, { recursive: true }); for (const n of list) { real.writeFileSync(join(dir, n), 'x'); real.utimesSync(join(dir, n), old, old); } };
    const pending = join(w.dir(1), 'pending');
    put(pending, ['00000000', ...names]);
    put(what === 'pending' ? mine : join(mine, 'pending'), names);
    const see = () => names.map((n) => real.lstatSync(join(what === 'pending' ? mine : join(mine, 'pending'), n), { throwIfNoEntry: false })?.mtimeMs);
    const was = see();
    const from = what === 'pending' ? pending : w.dir(1);
    let n = 0;
    peek.fn = () => { n += 1; if (n < k) return; peek.fn = null; real.renameSync(from, `${from}.옮김`); real.symlinkSync(mine, from); };
    if (act === '치우기') tidyPending(w.home.base(), [1]); else new PendingRun({ dir: w.dir(1), id: names[0], run: 1, me: {} }).touch();
    on = peek.fn === null;
    peek.fn = null;
    assert.deepEqual(see(), was, `${what} ${act} ${k}번째`);
    if (!on && act === '치우기') assert.deepEqual(real.readdirSync(pending), [], '바꾸지 않으면 오래된 기록은 모두 치워요');
  }
  // 이미 링크로 바꿔 둔 것
  const w = start(t, [1]);
  const mine = join(w.root, '주인의-폴더');
  real.mkdirSync(mine); real.writeFileSync(join(mine, names[0]), 'x'); real.utimesSync(join(mine, names[0]), old, old);
  real.symlinkSync(mine, join(w.dir(1), 'pending'));
  const run = new PendingRun({ dir: w.dir(1), id: names[0], run: 1, me: {} });
  run.touch(); tidyPending(w.home.base(), []); run.drop();
  assert.equal(Math.round(real.lstatSync(join(mine, names[0])).mtimeMs), old.getTime());
});

const isFifo = (p) => { const [dir, n] = [join(p, '..'), p.split('/').pop()]; return real.readdirSync(dir, { withFileTypes: true }).some((e) => e.name === n && e.isFIFO()); }; // 막아 둔 것도 종류는 이름 목록에 있어요
const HIDE = 'everyone deny delete,readattr,file_inherit,directory_inherit'; // 이 폴더에 새로 만드는 것은 무엇인지 볼 수 없어요
const outs = (w) => real.readdirSync(w.home.base()).filter((n) => n.startsWith('.out-'));
test('볼 수 없게 막아 둔 FIFO 를 많이 심어도 끝나지 않는 도구를 부르지 않고 몇 번에 모두 치워요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const at of ['.claude/q', '.']) {
    const w = start(t, [1]);
    const s = w.home.snapshot(1, 'claude', { others: true });
    const dir = join(w.dir(1), at);
    real.mkdirSync(dir, { recursive: true }); sh('/bin/chmod', '+a', HIDE, dir);
    const names = at === '.' ? ['.mcp.json', 'GEMINI.md', 'CLAUDE.local.md'] : Array.from({ length: 100 }, (_, i) => `f${i}`);
    sh('/usr/bin/mkfifo', ...names.map((n) => join(dir, n)));
    if (at === '.') sh('/bin/chmod', '-N', dir); else for (let i = 0; i < 100; i += 1) { real.mkdirSync(join(dir, `d${i}`)); sh('/usr/bin/mkfifo', join(dir, `d${i}`, 'x')); }
    let calls = 0; let stuck = 0;
    tools.fn = (cmd, args) => { calls += 1; if ([cmd, ...args].includes('/bin/chmod') && args.includes('-h') && args.some((p) => p.startsWith('/') && isFifo(p))) { stuck += 1; throw new Error('5초를 기다림'); } };
    let r;
    try { r = w.home.verify(s); } finally { tools.fn = null; }
    assert.equal(stuck, 0, `${at}: -h 를 FIFO 에 부르지 않아요`);
    assert.ok(calls <= 20, `${at}: 도구를 ${calls}번 부름`);
    assert.deepEqual(r.restored.sort(), at === '.' ? names.sort() : ['.claude']);
    assert.deepEqual([outs(w), ['.claude', ...(at === '.' ? names : [])].filter((n) => real.readdirSync(w.dir(1)).includes(n))], [[], []]);
  }
});

test('볼 수 없게 막아 둔 링크는 링크만 풀고, 링크가 가리키는 것의 잠금은 그대로예요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  const w = start(t, [1]);
  const memory = join(w.dir(1), 'MEMORY.md');
  sh('/bin/chmod', '+a', 'everyone deny delete', memory); // 주인이 먼저 잠금
  const s = w.home.snapshot(1, 'claude', { others: true });
  const link = join(w.dir(1), '.mcp.json');
  real.symlinkSync(memory, link); sh('/bin/chmod', '-h', '+a', 'everyone deny readattr,delete', link);
  assert.deepEqual(w.home.verify(s).restored, ['.mcp.json']);
  assert.equal(real.readdirSync(w.dir(1)).includes('.mcp.json'), false);
  assert.match(String(sh('/bin/ls', '-le', memory)), /deny delete/);
});

test('한 번에 푸는 수와 시간에는 끝이 있어요. 남은 것은 앱만 쓰는 자리에 있다가 다시 켤 때 이어서 치워요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const slow of [false, true]) {
    const w = start(t, [1]);
    const s = w.home.snapshot(1, 'claude', { others: true });
    const dir = join(w.dir(1), '.claude');
    real.mkdirSync(dir); sh('/bin/chmod', '+a', HIDE, dir);
    for (let i = 0; i < (slow ? 1500 : 2500); i += 1) real.closeSync(real.openSync(join(dir, `f${i}`), 'w'));
    const now = Date.now;
    let calls = 0;
    tools.fn = () => { calls += 1; };
    if (slow) Date.now = () => now() + calls * 1000; // 도구 하나에 1초씩 걸리는 Mac
    try { assert.deepEqual(w.home.verify(s).restored, ['.claude']); } finally { Date.now = now; tools.fn = null; }
    assert.ok(calls <= (slow ? 8 : 60), `도구를 ${calls}번 부름`);
    assert.deepEqual([real.existsSync(dir), outs(w).length], [false, 1], '봇 폴더에는 없고 남은 것은 윗폴더에');
    const left = () => { const p = join(w.home.base(), outs(w)[0]); return real.readdirSync(p).length; };
    assert.ok(left() > 0 && left() < (slow ? 1500 : 2500), `${left()}개 남음: 푼 것은 지웠어요`);
    w.again();
    assert.deepEqual(outs(w), []);
  }
});

test('처음 본 파일이 그 순간 사라져도 그 볼륨을 번호로 열 수 없는 곳으로 기억하지 않아요', { skip: MAC ? false : '파일 번호로 여는 길(/.vol)은 Mac 에만 있어요' }, async (t) => {
  const w = start(t, [1]);
  const [gone, soul] = [join(w.root, '사라질-파일'), join(w.dir(1), 'SOUL.md')];
  const own = fs.lstatSync;
  let fn = null;
  fs.lstatSync = (p, ...a) => { if (String(p).startsWith('/.vol/')) { const f = fn; fn = null; f?.(); } return own(p, ...a); };
  syncBuiltinESMExports();
  try {
    for (const [what, act, there] of [['사라짐', () => real.rmSync(gone), false], ['바뀜', () => { real.rmSync(gone); real.writeFileSync(gone, 'y'); }, true]]) {
      const { look } = await import(`../electron/serviceBots/botFiles.mjs?first=${there}`); // 앱을 막 켠 것처럼
      real.writeFileSync(gone, 'x');
      fn = act;
      const it = look(gone);
      if (there) assert.equal(it.at, `/.vol/${real.lstatSync(gone).dev}/${real.lstatSync(gone, { bigint: true }).ino}`, what); else assert.equal(it, null, what);
      assert.match(look(soul).at, /^\/\.vol\//, what);
    }
  } finally { fs.lstatSync = own; syncBuiltinESMExports(); }
});

test('폴더를 새로 만들다 꺼지고 이 길을 모르는 옛 앱이 그 봇을 새로 시작했어도, 있던 기억이 돌아오고 나머지는 옆에 남아요', (t) => {
  const stage = ({ fresh, was = {}, memory = '1-지금-판' }) => { // fresh: 옛 앱이 만든 기억
    const w = start(t, [1]);
    real.writeFileSync(join(w.dir(1), 'MEMORY.md'), memory);
    w.home.setState(1, was);
    w.home.writeSoul(1, '있던-성격');
    real.mkdirSync(join(w.dir(1), 'runs')); real.writeFileSync(join(w.dir(1), 'runs/1.bin'), '있던-기록');
    const [dir, base] = [w.dir(1), w.home.base()];
    real.renameSync(dir, join(base, '.moving-1'));
    real.mkdirSync(join(dir, 'runs'), { recursive: true });
    for (const [n, text] of [['MEMORY.md', fresh], ['SOUL.md', '새-성격'], ['bot.json', '{"botId":1}'], ['.memory-prev.md', '# 기억\n\n']]) real.writeFileSync(join(dir, n), text);
    return w;
  };
  const check = (w, { memory, review, said = '' }) => {
    const f = w.home.files(1);
    assert.match(f.memory, memory, said);
    assert.equal(f.memoryReview, review, said);
    const all = real.readdirSync(w.dir(1));
    assert.deepEqual([w.disk(1, 'SOUL.md'), w.disk(1, 'SOUL.md.bad'), w.disk(1, 'runs.bad/1.bin')], ['새-성격', '있던-성격', '있던-기록'], said);
    assert.deepEqual(all.filter((n) => /memory/i.test(n) && !NAMES.includes(n)), [], `${said}: 기억을 남이 부른 일이 읽을 수 있는 이름으로 두지 않아요`);
    assert.deepEqual(real.readdirSync(w.home.base()).filter((n) => /^\.(moving|out)-/.test(n)), [], said);
  };
  const a = stage({ fresh: '# 기억\n\n' });
  a.again(); check(a, { memory: /^1-지금-판$/, review: false });
  assert.equal(a.disk(1, '.memory-prev.md'), '1-옛-판');
  const b = stage({ fresh: '# 기억\n- 옛-앱에서-쌓은-줄\n' });
  b.again(); check(b, { memory: /^1-지금-판\n\n[^]*옛-앱에서-쌓은-줄/, review: true });
  assert.deepEqual(lines(b.home, 1).filter((l) => l.includes('옛-앱')), ['+- 옛-앱에서-쌓은-줄']);
  const c = stage({ fresh: '# 기억\n\n', was: { memoryReview: true } }); // 아직 확인하지 않은 기억이었음
  c.again(); check(c, { memory: /^1-지금-판$/, review: true });
  let swept = 0;
  for (const crash of [true, false]) for (let at = 1; at < 200; at += 1) {
    const w = stage({ fresh: '# 기억\n- 옛-앱에서-쌓은-줄\n' });
    w.home = w.at();
    failing(at, crash, () => w.home.settle());
    const more = fault.n >= at;
    w.again();
    check(w, { memory: /^1-지금-판\n\n[^]*옛-앱에서-쌓은-줄\n$/, review: true, said: `${crash ? '꺼짐' : '실패'} ${at}번째` });
    if (!more) { swept += 1; break; }
  }
  assert.equal(swept, 2, '끝까지 훑었어요');
});

// ---------- 전부터 있던 틈(1.9, 재검토 7 의 막음 3~7)

const run = (w, act, { foreign = true, others = false } = {}) => { w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true }); const s = w.home.snapshot(1, 'claude', { foreign, others }); act?.(); return w.home.verify(s, { foreign }); };
const flagsOut = (w) => { try { return JSON.parse(real.readFileSync(join(w.home.base(), '.held-live.json'), 'utf8')).bots[1]?.r; } catch { return undefined; } };

test('기억 자리에 지우지 못하게 막은 FIFO 를 둬도 치우고 이어서 일해요. 주인이 기억을 고칠 때는 막힌 것을 풀어요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const [kind, plant] of [['FIFO', (p) => sh('/usr/bin/mkfifo', p)], ['보통 파일', (p) => real.writeFileSync(p, '1-지금-판')]]) for (const n of ['MEMORY.md', '.memory-prev.md']) for (const off of [false, true]) {
    const said = `${kind} ${n}${off ? ' 다시 켬' : ''}`;
    const w = start(t, [1]);
    const p = join(w.dir(1), n);
    run(w, () => { real.rmSync(p); plant(p); sh('/bin/chmod', '+a', 'everyone deny delete', p); }, { foreign: false });
    if (off) w.again();
    run(w, null, { foreign: false });
    if (kind === 'FIFO') assert.equal(real.lstatSync(p).isFile(), true, said);
    w.home.writeMemory(1, '주인이-고침');
    assert.equal(w.disk(1), '주인이-고침', said);
    if (real.lstatSync(p).isFile() && !String(sh('/bin/ls', '-le', p)).includes('deny')) sh('/bin/chmod', '+a', 'everyone deny delete', p);
    w.home.revertMemory(1);
    assert.equal(w.home.files(1).canRevert, true, said);
    assert.notEqual(w.disk(1), '주인이-고침', said);
  }
});

test('실행이 bot.json 의 확인 표시를 지워도 확인이 남아 있어요. 주인이 답하면 두 곳 모두 지워지고, 한쪽에만 있어도 확인해요', (t) => {
  const bot = (w) => join(w.dir(1), 'bot.json');
  const erase = { '표시를 고침': (w) => real.writeFileSync(bot(w), w.disk(1, 'bot.json').replace('"memoryReview": true', '"memoryReview": false')), '파일을 지움': (w) => real.rmSync(bot(w), { force: true }) };
  for (const [how, act] of Object.entries(erase)) for (const from of ['이 앱', '옛 앱']) {
    const w = start(t, [1]);
    if (from === '이 앱') run(w, () => real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '1-지금-판\n- 심은-줄'));
    else { real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '1-지금-판\n- 심은-줄'); real.writeFileSync(join(w.dir(1), '.memory-prev.md'), '1-지금-판'); real.writeFileSync(bot(w), JSON.stringify({ ...JSON.parse(w.disk(1, 'bot.json')), memoryReview: true }, null, 2)); w.again(); }
    assert.equal(w.home.files(1).memoryReview, true, `${from}: 표시가 있음`);
    run(w, () => act(w));
    for (const h of [w.home, w.again()]) assert.deepEqual([h.files(1).memoryReview, h.state(1).memoryReview, lines(h, 1)], [true, true, ['+- 심은-줄']], `${from} · ${how}`);
    act(w); // 끝난 실행이 남긴 프로그램
    assert.equal(w.home.files(1).memoryReview, true, `${from} · ${how}: 끝난 뒤`);
    w.home.memoryOk(1, w.home.files(1).review.mark);
    for (const h of [w.home, w.again()]) assert.deepEqual([h.files(1).memoryReview, flagsOut(w), JSON.parse(w.disk(1, 'bot.json')).memoryReview], [false, undefined, false], `${from} · ${how}: 답한 뒤`);
    run(w);
    assert.equal(w.home.files(1).memoryReview, false);
  }
  for (const [what, act] of [['화면에서 고침', (h) => h.writeMemory(1, '고침')], ['[되돌리기]', (h) => h.revertMemory(1)]]) { const w = start(t, [1]); w.home.setState(1, { memoryReview: true, memoryLost: true }); assert.deepEqual(flagsOut(w), ['memoryReview', 'memoryLost']); act(w.home); assert.deepEqual([flagsOut(w), w.home.state(1).memoryReview, w.home.state(1).memoryLost], [undefined, false, false], what); }
  // 봇을 지우거나 이 계정의 자료를 지우면 밖의 표시도 없어요
  const w = start(t);
  w.home.setState(1, { memoryReview: true }); w.home.setState(2, { memoryReview: true });
  w.home.leave(1); real.rmSync(w.dir(1), { recursive: true }); w.home.forget(1);
  assert.deepEqual([flagsOut(w), JSON.parse(real.readFileSync(join(w.home.base(), '.held-live.json'), 'utf8')).bots[2].r], [undefined, ['memoryReview']]);
  real.rmSync(w.home.base(), { recursive: true });
  w.home.ensure({ id: 2, name: '봇' }, settings, { trusted: true });
  for (const h of [w.home, w.again()]) assert.equal(h.files(2).memoryReview, false, '같은 계정으로 다시 시작함');
});

test('표시를 적고 지우는 모든 자리에서 꺼지거나 실패해도, 주인이 답하지 않은 확인은 남아요', (t) => {
  for (const crash of [true, false]) for (const what of ['붙임', '답함']) for (let at = 1; ; at += 1) {
    const w = start(t, [1]);
    if (what === '답함') w.home.setState(1, { memoryReview: true });
    const e = failing(at, crash, () => w.home.setState(1, { memoryReview: what === '붙임' }));
    const said = `${what} ${crash ? '꺼짐' : '실패'} ${at}번째 ${e?.message || ''}`;
    if (what === '답함' && e) assert.ok([true, false].includes(w.again().files(1).memoryReview), said);
    if (what === '붙임' && !e) assert.equal(w.again().files(1).memoryReview, true, said);
    if (what === '답함' && !e) assert.equal(w.again().files(1).memoryReview, false, said);
    if (what === '붙임') { const o = JSON.parse(w.disk(1, 'bot.json')).memoryReview === true; if (o) assert.deepEqual(flagsOut(w), ['memoryReview'], `${said}: 밖에 먼저 적어요`); }
    if (fault.n < at) break;
  }
});

test('지키는 파일과 기억을 다른 이름으로 이어 두면 새 파일로 다시 써서, 그 이름으로 고쳐도 바뀌지 않아요', (t) => {
  for (const off of [false, true]) {
    const w = guarded(t);
    const names = ['SOUL.md', '.claude/settings.json', 'MEMORY.md', 'CLAUDE.md'];
    const out = (n) => join(w.root, `이은-${n.replace('/', '-')}`);
    const tie = () => { for (const n of names) real.linkSync(join(w.dir(1), n), out(n)); };
    const was = names.map((n) => w.disk(1, n));
    if (off) { w.home.snapshot(1, 'claude', { others: true }); tie(); w.again(); assert.deepEqual(w.told, [[1, 'SOUL.md', 'CLAUDE.md', '.claude']]); assert.equal(w.disk(1, 'SOUL.md.bad'), 'ENOENT', '내용은 그대로라 옆에 두지 않아요'); }
    else assert.deepEqual(run(w, tie, { others: true }), { restored: ['SOUL.md', 'CLAUDE.md', '.claude'], memoryChanged: false });
    const free = () => { for (const n of names) real.writeFileSync(out(n), '밖에서-고침'); };
    if (off) run(w); // 기억은 다음 일을 시작할 때
    free();
    assert.deepEqual(names.map((n) => w.disk(1, n)), was);
    assert.deepEqual(run(w), { restored: [], memoryChanged: false }, '다음 일은 조용해요');
    assert.equal(w.home.files(1).memoryReview, false);
    // 실행 전부터 이어져 있던 것: 알리지 않고 끊고, 밖의 것은 그대로
    for (const n of names) { real.rmSync(out(n)); real.linkSync(join(w.dir(1), n), out(n)); }
    w.told.length = 0;
    assert.deepEqual(run(w), { restored: [], memoryChanged: false });
    assert.deepEqual([w.told, names.map((n) => real.lstatSync(join(w.dir(1), n)).nlink), real.readFileSync(out('SOUL.md'), 'utf8')], [[], [1, 1, 1, 1], '주인이-쓴-성격']);
    assert.equal(real.statSync(join(w.dir(1), '.claude/hooks/a.sh')).mode & 0o777, 0o755);
  }
});

test('실행이 bot.json 의 시각을 앞으로 돌려 옛 앱이 쓴 것처럼 꾸며도, 심은 설정은 되돌리고 옆에 두고 알려요. 성격 글과 기억은 지금 것을 두고 주인에게 보여요', (t) => {
  const later = (w) => { const at = new Date(Date.now() + 9e6); real.utimesSync(join(w.dir(1), 'bot.json'), at, at); };
  const w = guarded(t);
  w.home.snapshot(1, 'claude', { foreign: true });
  w.spoil();
  real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '1-지금-판\n- 옛-앱에서-쌓은-줄');
  later(w);
  w.again();
  assert.deepEqual(w.told, [[1, '.claude', '.mcp.json', '성격 글을 봐 주세요']]);
  assert.deepEqual([w.disk(1, '.claude/settings.json'), w.disk(1, '.claude/hooks/a.sh'), w.disk(1, '.mcp.json'), w.disk(1, '.claude.bad/settings.json'), w.disk(1, '.mcp.json.bad')], ['{"주인":"설정"}', '#!/bin/sh', 'ENOENT', HOOK, HOOK]);
  const f = w.home.files(1);
  assert.deepEqual([f.soul, w.disk(1, 'SOUL.md.bad'), f.memory, f.memoryReview], ['실행이-고침', '주인이-쓴-성격', '1-지금-판\n- 옛-앱에서-쌓은-줄', true]);
  w.told.length = 0; run(w); w.again();
  assert.deepEqual([w.told, w.disk(1, '.claude.bad-2/settings.json'), /실행이/.test(w.disk(1, 'AGENTS.md'))], [[], 'ENOENT', false], '한 번만');
  // 정말 옛 앱을 썼지만 설정을 고치지 않았으면(진입 파일만 다시 씀) 아무 말도 하지 않아요
  for (const platform of ['gemini', 'kiro']) {
    const x = guarded(t);
    const st = cleanSettings({ platform, purpose: '일' });
    x.home.ensure({ id: 1, name: '봇' }, st, { trusted: true });
    x.home.snapshot(1, platform, { foreign: true });
    for (const n of ['AGENTS.md', 'GEMINI.md', '.kiro/steering/ohabout-work.md']) if (real.existsSync(join(x.dir(1), n))) real.writeFileSync(join(x.dir(1), n), '옛-앱의-지침');
    later(x); x.again();
    assert.deepEqual([x.told, x.home.files(1).memoryReview, real.readdirSync(x.dir(1)).filter((n) => /\.bad/.test(n))], [[], false, []], platform);
  }
  // 성격 글이 없어졌으면 옛 앱이 한 일이 아니에요
  const y = guarded(t);
  y.home.snapshot(1, 'claude'); real.rmSync(join(y.dir(1), 'SOUL.md')); later(y); y.again();
  assert.deepEqual([y.home.files(1).soul, y.told], ['주인이-쓴-성격', [[1, 'SOUL.md']]]);
});

test('봇 폴더 자체를 밖으로 가는 링크로 바꿔도 밖은 그대로이고, 그 자리를 치우고 다시 만들어 이어서 일해요', (t) => {
  const outside = (w) => {
    const mine = join(w.root, '주인의-프로젝트');
    for (const [n, text] of [['.claude/settings.json', '주인'], ['.mcp.json', '주인'], ['CLAUDE.md', '주인의-지침'], ['MEMORY.md', '주인의-글'], ['MEMORY.md.tmp-1', '주인의-글'], ['bot.json', '{"botId":1}'], ['pending/AAAAAAAA1', '주인'], ['runs/5.bin', '주인']]) { real.mkdirSync(join(mine, n, '..'), { recursive: true }); real.writeFileSync(join(mine, n), text); }
    real.chmodSync(mine, 0o755); real.chmodSync(join(mine, 'bot.json'), 0);
    return mine;
  };
  const see = (mine) => { const o = []; const walk = (p) => { const st = real.lstatSync(p); o.push(`${p.slice(mine.length)} ${st.mode} ${st.isDirectory() ? '' : `${st.ino} ${st.mtimeMs} ${st.size}`}`); if (st.isDirectory()) for (const n of real.readdirSync(p).sort()) walk(join(p, n)); }; walk(mine); return o; };
  const swap = (w, to) => { real.rmSync(w.dir(1), { recursive: true }); real.symlinkSync(to, w.dir(1)); };
  const pending = (w) => new PendingRun({ dir: w.dir(1), id: 'AAAAAAAA1', run: 1, me: {} });
  const acts = {
    '실행이 끝남': (w, to) => run(w, () => swap(w, to)),
    '다음 일을 준비함': (w, to) => { swap(w, to); w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true }); },
    '다시 켬': (w, to) => { swap(w, to); w.again(); },
    '실행 도중 꺼졌다 켬': (w, to) => { w.home.snapshot(1, 'claude', { foreign: true }); swap(w, to); w.again(); },
    '화면에서 봄': (w, to) => { swap(w, to); w.home.state(1); w.home.files(1); },
    '상태를 적음': (w, to) => { swap(w, to); w.home.setState(1, { a: 1 }); },
    '화면에서 고침': (w, to) => { swap(w, to); try { w.home.writeMemory(1, 'x'); w.home.writeSoul(1, 'y'); } catch {} },
    '남의 일': (w, to) => { swap(w, to); assert.equal(w.home.hide(1)(), null); },
    '남의 일이 끝남': (w, to) => { const show = w.home.hide(1); swap(w, to); assert.equal(show(), null); assert.deepEqual([w.disk(1), w.home.files(1).memoryLost], ['1-지금-판', false], '숨겨 둔 기억은 돌아와요'); },
    '숨긴 채 한 일이 끝남': (w, to) => { const show = w.home.hide(2); const end = w.home.cover(1); swap(w, to); end(); show(); assert.equal(w.home.files(1).memory, '1-지금-판'); },
    '기록을 씀': (w, to) => { swap(w, to); w.home.writeRunLog(1, 5, { a: 1 }); },
    '하던 일의 기록': (w, to) => { swap(w, to); const p = pending(w); p.put({ a: 1 }); p.touch(); p.drop(); tidyPending(w.home.base(), []); },
  };
  for (const [what, act] of Object.entries(acts)) for (const dead of [false, true]) {
    const w = start(t);
    const mine = outside(w);
    const was = see(mine);
    act(w, dead ? join(w.root, '없는-곳') : mine);
    assert.deepEqual(see(mine), was, what);
    assert.equal(real.existsSync(join(w.root, '없는-곳')), false, what);
    w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    assert.deepEqual(w.home.verify(w.home.snapshot(1, 'claude')), { restored: [], memoryChanged: false }, `${what}: 다음 일`);
    assert.equal(real.lstatSync(w.dir(1)).isDirectory(), true, what);
    assert.deepEqual(see(mine), was, `${what}: 다음 일 뒤`);
  }
  const w = start(t, [1]);
  swap(w, outside(w)); w.again();
  assert.equal(w.home.files(1).memoryLost, true, '있던 기억이 없어졌으면 새로 시작했다고 말해요');
});

test('FIFO 를 설정 자리나 하던 일의 기록에 두거나, 볼 수 없게 막고 잠그기까지 해도 치우고 이어서 일해요. 봇 폴더를 잠가도 끝맺어요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const n of ['.mcp.json', '.claude/settings.local.json', '.agents/skills/x']) {
    const w = start(t, [1]);
    real.mkdirSync(join(w.dir(1), '.claude'));
    const p = join(w.dir(1), n);
    const plant = () => { real.mkdirSync(join(p, '..'), { recursive: true }); sh('/usr/bin/mkfifo', p); };
    assert.deepEqual(run(w, plant).restored, [n.split('/')[0]]);
    plant(); // 앞서 심어 둔 것
    run(w);
    assert.equal(real.existsSync(p), false, n);
  }
  for (const make of [(p) => real.writeFileSync(p, HOOK), (p) => sh('/usr/bin/mkfifo', p), (p) => real.mkdirSync(p), (p) => real.symlinkSync('/etc/hosts', p)]) {
    const w = start(t, [1]);
    const p = join(w.dir(1), '.mcp.json');
    // 먼저 열어 두고 권한 목록을 건 뒤 잠가요: 이름으로는 더 볼 수도 열 수도 없어요
    const lockAll = () => { make(p); sh('/usr/bin/perl', '-e', 'use Fcntl; my ($p, @h) = @ARGV; sysopen(my $f, $p, 0x208004) or die $!; system("/bin/chmod", @h, "+a", "everyone deny read,readattr,delete", $p); syscall(35, fileno($f), 2) == 0 or die $!', p, ...(real.lstatSync(p).isSymbolicLink() ? ['-h'] : [])); assert.throws(() => real.lstatSync(p), { code: 'EACCES' }); };
    assert.deepEqual(run(w, lockAll).restored, ['.mcp.json']);
    assert.deepEqual([real.readdirSync(w.dir(1)).includes('.mcp.json'), outs(w)], [false, []]);
  }
  const w = start(t, [1]);
  assert.deepEqual(run(w, () => sh('/usr/bin/chflags', 'uchg', w.dir(1))), { restored: [], memoryChanged: false });
  real.mkdirSync(join(w.dir(1), 'pending')); sh('/usr/bin/mkfifo', join(w.dir(1), 'pending/AAAAAAAA1'));
  const code = `const { PendingRun } = await import(${JSON.stringify(new URL('../electron/serviceBots/pendingRun.mjs', import.meta.url).href)}); const p = new PendingRun({ dir: process.argv[1], id: 'AAAAAAAA1', run: 1, me: {} }); process.stdout.write(String(p.unread))`;
  const r = cp.spawnSync(process.execPath, ['--input-type=module', '-e', code, w.dir(1)], { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' }); // 멈추면 이 시험이 끝나지 않아 따로 띄워요
  assert.equal(r.stdout, 'true', '새로 하지 않고 멈춰요(lost_track)');
});

// ---------- 다른 이름으로 이어 둔 채 막거나, 이어 둔 이름으로 나중에 고침(1.9 재검토)

const LOCKS = { '권한 000': (p) => real.chmodSync(p, 0), '권한 000 과 잠금': (p) => { real.chmodSync(p, 0); sh('/usr/bin/chflags', 'uchg', p); }, '읽기를 막은 권한 목록': (p) => sh('/bin/chmod', '+a', 'everyone deny read', p) };
const future = (w) => { const at = new Date(Date.now() + 9e6); real.utimesSync(join(w.dir(1), 'bot.json'), at, at); }; // 옛 앱이 그 뒤에 쓴 것처럼
/** 봇 폴더의 이름을 밖의 이름으로도 이어 두고 막아요. → 밖의 것이 그대로인지 보는 함수 */
const tieLock = (w, n, lock, tag = '') => { const out = join(w.root, `이은-${n}${tag}`); real.linkSync(join(w.dir(1), n), out); lock(join(w.dir(1), n)); const see = () => String(sh('/bin/ls', '-lOe', out)).replace(/^(\S+) +\d+/, '$1'); const was = see(); return () => assert.equal(see(), was, `${n}: 밖의 것의 권한과 잠금은 그대로`); };
const others = (w) => { const show = w.home.hide(2); assert.equal(show(), null); }; // 다른 봇의 남의 일
const twoBots = (t) => { const w = guarded(t); w.home.ensure({ id: 2, name: '봇2' }, settings, { trusted: true }); return w; };

test('기억·상태 파일·성격 글을 다른 이름으로도 이어 둔 채 읽지 못하게 막아도, 봇과 같은 Mac 의 다른 봇이 이어서 일해요. 밖의 것은 풀지 않아요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const [how, lock] of Object.entries(LOCKS)) for (const n of ['MEMORY.md', 'bot.json', 'SOUL.md']) for (const off of [false, true]) {
    const said = `${n} ${how} ${off ? '꺼짐' : '끝남'}`;
    const w = twoBots(t);
    const s = w.home.snapshot(1, 'claude', { foreign: true });
    const same = tieLock(w, n, lock);
    if (!off) assert.deepEqual(w.home.verify(s, { foreign: true }).restored, n === 'SOUL.md' ? ['SOUL.md'] : [], said);
    w.again(); w.again();
    others(w);
    assert.deepEqual(run(w), { restored: [], memoryChanged: false }, said);
    const f = w.home.files(1);
    assert.deepEqual([f.soul, f.memoryLost, f.memoryReview, f.canRevert], ['주인이-쓴-성격', n === 'MEMORY.md', n !== 'SOUL.md', n === 'MEMORY.md'], said);
    if (n !== 'MEMORY.md') assert.equal(f.memory, '1-지금-판', said);
    assert.deepEqual(w.told, off && n === 'SOUL.md' ? [[1, 'SOUL.md']] : [], said);
    if (n === 'MEMORY.md') { w.home.revertMemory(1); assert.equal(w.home.files(1).memory, '1-지금-판', `${said}: 시작 전 판은 [되돌리기]에`); }
    w.home.writeMemory(1, '주인이-고침'); w.home.writeSoul(1, '주인이-고친-성격');
    assert.deepEqual([w.disk(1), w.disk(1, 'SOUL.md')], ['주인이-고침', '주인이-고친-성격'], said);
    same();
    w.open();
  }
});

test('이어 둔 채 막은 것이 다른 때에 있어도 봇이 이어서 일하고, 잃은 것은 주인에게 말해요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const [how, lock] of Object.entries(LOCKS)) {
    // 상태 파일까지 지우고 꺼짐
    let w = twoBots(t);
    w.home.snapshot(1, 'claude', { foreign: true });
    real.rmSync(join(w.dir(1), 'bot.json'));
    let same = tieLock(w, 'MEMORY.md', lock);
    w.again(); others(w); run(w);
    let f = w.home.files(1);
    assert.deepEqual([f.memoryLost, f.memoryReview, f.canRevert], [true, true, true], `${how}: 상태 파일도 없음`);
    same(); w.open();
    // 숨긴 동안 그 자리에 심고 옛 앱이 쓴 것처럼 꾸민 채 꺼짐: 진짜 기억은 잠근 파일에 있어 잃지 않아요
    for (const n of ['MEMORY.md', '.memory-upkeep.md']) {
      w = twoBots(t);
      w.home.snapshot(1, 'claude', { others: true }); w.home.hide(1);
      real.writeFileSync(join(w.dir(1), n), '심은-글');
      same = tieLock(w, n, lock);
      future(w);
      w.again(); others(w); run(w);
      f = w.home.files(1);
      assert.deepEqual([f.memory, f.memoryLost], ['1-지금-판', false], `${how}: 숨긴 동안 ${n}`);
      same(); w.open();
    }
    // 끝난 일이 남긴 프로그램이 나중에: 다른 봇의 남의 일이 먼저 와도, 이 봇의 일이 먼저 와도 새로 시작했다는 말이 남아요
    for (const first of [others, run]) {
      w = twoBots(t); run(w);
      same = tieLock(w, 'MEMORY.md', lock);
      first(w); run(w);
      for (const h of [w.home, w.again()]) assert.equal(h.files(1).memoryLost, true, `${how}: 새로 시작했다는 말`);
      same(); w.open();
    }
    // 성격 글은 잡아 둔 판이 없으니 새로 만들고, 주인이 보게 알려요
    w = twoBots(t); run(w); w.told.length = 0;
    same = tieLock(w, 'SOUL.md', lock);
    run(w);
    assert.deepEqual([w.told, /목적/.test(w.home.files(1).soul)], [[[1, '성격 글을 봐 주세요']], true], how);
    same(); w.open();
  }
});

test('앱이 꺼진 뒤 되돌릴 때도, 숨긴 기억을 꺼낼 때도 이어 둔 이름을 끊어요. 그 이름으로 고쳐도 기억과 성격 글이 바뀌지 않아요', (t) => {
  const one = (p) => real.lstatSync(p).nlink;
  for (const old of [false, true]) {
    const w = guarded(t);
    w.home.snapshot(1, 'claude', { foreign: true });
    for (const n of ['MEMORY.md', 'SOUL.md']) real.linkSync(join(w.dir(1), n), join(w.root, `이은-${n}`));
    if (old) future(w);
    w.again();
    for (const n of ['MEMORY.md', 'SOUL.md']) { assert.equal(one(join(w.dir(1), n)), 1, `${n} 끊음(${old ? '시각을 돌림' : '그냥'})`); real.writeFileSync(join(w.root, `이은-${n}`), '밖에서-고침'); }
    const f = w.home.files(1);
    assert.deepEqual([f.memory, f.soul, f.memoryReview], ['1-지금-판', '주인이-쓴-성격', false]);
  }
  // 숨긴 동안 처음 글과 같은 파일을 이어 둠. 다른 남의 일이 아직 돌면 되돌리기는 나중에 해요
  const w = start(t, [1]);
  w.home.writeMemory(1, '# 기억\n\n');
  const mine = w.home.hide(1);
  const other = w.home.hide(1);
  const out = join(w.root, '이은-기억');
  real.writeFileSync(out, '# 기억\n\n');
  real.linkSync(out, join(w.dir(1), 'MEMORY.md'));
  assert.deepEqual([mine(), other()], [null, null]);
  assert.equal(one(join(w.dir(1), 'MEMORY.md')), 1);
  real.writeFileSync(out, '- 심은-줄');
  assert.equal(w.home.files(1).memory, '# 기억\n\n');
});

test('다 잡아 둘 수 없을 만큼 큰 .claude 는 옛 앱이 쓴 것으로 보여도 통째로 치우지 않아요. 바뀐 것만 하나씩 옆에 두고, 주인이 새로 둔 것은 지우지 않아요', (t) => {
  const big = (n = 450) => {
    const w = guarded(t);
    const dir = join(w.dir(1), '.claude/skills');
    real.mkdirSync(dir);
    for (let i = 0; i < n; i += 1) real.writeFileSync(join(dir, `s${String(i).padStart(3, '0')}.md`), `주인의-${i}`);
    real.symlinkSync('settings.json', join(w.dir(1), '.claude/link'));
    w.home.snapshot(1, 'claude', { foreign: true });
    w.skills = () => real.readdirSync(dir).filter((x) => /^s\d+\.md$/.test(x)).length;
    w.whole = () => real.existsSync(join(w.dir(1), '.claude.bad'));
    return w;
  };
  // 실행이 심고 시각을 돌림
  let w = big();
  real.writeFileSync(join(w.dir(1), '.claude/settings.json'), HOOK);
  future(w); w.again();
  assert.deepEqual([w.skills(), w.whole(), w.disk(1, '.claude/settings.json'), w.disk(1, '.claude/settings.json.bad'), w.told], [450, false, '{"주인":"설정"}', HOOK, [[1, '.claude']]]);
  assert.equal(real.readdirSync(join(w.dir(1), '.claude')).filter((n) => /\.bad/.test(n)).length, 1, '바뀌지 않은 것은 옆에 두지 않아요');
  // 정말 옛 앱을 쓰며 주인이 더하고 바꿈: 파일 자리에 폴더, 폴더 자리에 파일
  w = big();
  real.writeFileSync(join(w.dir(1), '.claude/skills/s000a.md'), '주인이-더함');
  real.rmSync(join(w.dir(1), '.claude/settings.json')); real.mkdirSync(join(w.dir(1), '.claude/settings.json')); real.writeFileSync(join(w.dir(1), '.claude/settings.json/새글'), '주인의-새글');
  real.rmSync(join(w.dir(1), '.claude/hooks'), { recursive: true }); real.writeFileSync(join(w.dir(1), '.claude/hooks'), '주인의-새파일');
  future(w); w.again();
  assert.deepEqual([w.skills(), w.whole(), w.disk(1, '.claude/skills/s000a.md'), w.disk(1, '.claude/settings.json.bad/새글'), w.disk(1, '.claude/hooks.bad'), w.disk(1, '.claude/hooks/a.sh')], [450, false, '주인이-더함', '주인의-새글', '주인의-새파일', '#!/bin/sh']);
  if (!MAC) return;
  // 속의 파일을 이어 둔 채 잠가 하나씩 옮길 수 없으면 폴더째 옆에 두고, 나머지를 다시 옮겨요: 봇이 계속 막히지 않게
  w = big();
  real.linkSync(join(w.dir(1), '.claude/settings.json'), join(w.root, '이은-설정'));
  sh('/usr/bin/chflags', 'uchg', join(w.root, '이은-설정'));
  future(w); w.again();
  assert.deepEqual([w.skills(), w.whole(), w.disk(1, '.claude/settings.json'), real.lstatSync(join(w.dir(1), '.claude/settings.json')).nlink], [450, true, '{"주인":"설정"}', 1]);
  assert.deepEqual(run(w), { restored: [], memoryChanged: false });
  w.open();
});

test('옛 앱이 쌓은 기억을 합치다 상태 파일을 쓰지 못하면, 다시 할 때 합치기 전 기억이 되돌릴 판이 돼요. 기억을 잃었다는 말은 그대로 남아요', (t) => {
  const blocked = (act) => {
    const own = fs.openSync;
    fs.openSync = (p, flags, ...a) => { if (/^w/.test(String(flags)) && /bot\.json/.test(String(p))) throw Object.assign(new Error('쓸 자리가 없음'), { code: 'ENOSPC' }); return own(p, flags, ...a); };
    syncBuiltinESMExports();
    try { act(); } finally { fs.openSync = own; syncBuiltinESMExports(); }
  };
  const w = start(t, [1]);
  w.home.hide(1);
  const past = new Date(Date.now() - 60e3);
  for (const p of [join(w.dir(1), HELD), spare(w, 1)]) real.utimesSync(p, past, past);
  real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '옛-앱에서-쌓은-글');
  real.writeFileSync(join(w.dir(1), 'bot.json'), w.disk(1, 'bot.json'));
  blocked(() => w.again());
  w.again();
  const f = w.home.files(1);
  assert.deepEqual([f.memory, f.memoryReview, w.disk(1, '.memory-prev.md'), lines(w.home, 1)], ['1-지금-판\n\n옛-앱에서-쌓은-글\n', true, '1-지금-판', ['+옛-앱에서-쌓은-글']]);
  // 잠근 기억이 풀리지 않아 새로 시작함
  const x = start(t, [1]);
  x.home.hide(1);
  real.writeFileSync(join(x.dir(1), 'MEMORY.md'), '심은-글');
  blocked(() => x.again({ open: () => Buffer.from('깨짐') }));
  x.again();
  assert.deepEqual([x.home.files(1).memoryLost, x.home.files(1).memoryReview], [true, true]);
});

test('도는 일이 봇 폴더의 무엇을 막거나 바꿔 두고 끝나거나 꺼져도, 주인의 다음 일과 다른 봇이 이어지고 밖은 그대로예요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, async (t) => {
  const deny = (p) => sh('/bin/chmod', '+a', 'everyone deny read', p);
  const uchg = (p) => sh('/usr/bin/chflags', 'uchg', p);
  const shutUp = (p) => real.chmodSync(p, 0);
  const tie = (p, w) => real.linkSync(p, join(w.out, 'x'));
  const swap = (make) => (p, w) => { real.rmSync(p, { recursive: true, force: true }); make(p, w); };
  const fifo = swap((p) => sh('/usr/bin/mkfifo', p));
  const text = swap((p) => real.writeFileSync(p, '심음'));
  const away = swap((p, w) => real.symlinkSync(join(w.out, 'dir'), p));
  const [E, H, T] = [{}, { others: true }, { old: true }]; // 남의 글을 본 일 · 숨긴 채 도는 남의 일 · bot.json 시각을 돌림
  const rows = [
    ['.files-held.bin', '이어 막음', [tie, shutUp], E], ['.files-held.bin', '이어 막고 잠금', [tie, shutUp, uchg], E], ['.memory-held.bin', '이어 막음', [tie, deny], H], ['.memory-held.bin', '이어 잠금(심음)', [tie, uchg], E],
    ['MEMORY.md', '잠금', [uchg], E], ['MEMORY.md', '읽기 막음', [deny], { ...H, ...T }], ['.memory-upkeep.md', '막고 잠금', [deny, uchg], E], ['.memory-upkeep.md', '읽기 막음', [deny], { ...H, ...T }], ['MEMORY.md.tmp-1', '이어 잠금', [tie, uchg], E],
    ['SOUL.md', '잠금', [uchg], E], ['SOUL.md', '읽기 막음', [deny], T], ['.', '막고 잠금', [shutUp, uchg], E], ['.', '읽기 막음', [deny], E],
    ['.kiro', '막음', [shutUp], E, 'kiro'], ['.kiro/steering', '잠금', [uchg], E, 'kiro'], ['.kiro/steering/ohabout-work.md', '이어 잠금', [tie, uchg], T, 'kiro'],
    ['.codex/rules/ohabout-guard.rules', '다른 글', [text], E, 'codex'], ['.codex/rules/ohabout-guard.rules', 'FIFO', [fifo], E, 'codex'],
    ...['runs', 'pending', 'worktrees'].flatMap((n) => [[n, '막음', [shutUp], E], [n, '잠금', [uchg], E], [n, '다른 글', [text], E], [n, '밖으로 가는 링크', [away], E]]),
  ];
  for (const [n, how, acts, { others: foreign = false, old = false }, platform = 'claude'] of rows) for (const off of old ? [true] : [false, true]) {
    const said = `${n} ${how} ${foreign ? '남의 일 ' : ''}${off ? '꺼짐' : '끝남'}`;
    const st = cleanSettings({ platform, purpose: '일' });
    const w = twoBots(t);
    w.out = join(w.root, '밖');
    real.mkdirSync(join(w.out, 'dir'), { recursive: true });
    const ready = () => w.home.ensure({ id: 1, name: '봇' }, st, { trusted: true });
    ready(); w.home.settle();
    for (const r of ['runs', 'pending', 'worktrees']) real.mkdirSync(join(w.dir(1), r), { recursive: true });
    if (platform === 'codex') await ensureCodexGuard(w.dir(1), { git: async () => '' });
    const s = w.home.snapshot(1, platform, { others: foreign, foreign: !foreign });
    const show = foreign ? w.home.hide(1) : null;
    const p = join(w.dir(1), n);
    if (!real.existsSync(p)) real.writeFileSync(p, '심음');
    if (old) future(w);
    for (const act of acts) act(p, w);
    if (off) { w.again(); w.again(); } else { show?.(); w.home.verify(s, { foreign: !foreign }); }
    others(w);
    for (let k = 0; k < 2; k += 1) { ready(); w.home.verify(w.home.snapshot(1, platform)); }
    const f = w.home.files(1);
    const joined = old && n === 'MEMORY.md'; // 옛 앱이 쌓은 것일 수도 있어 합치고 주인이 확인해요
    assert.deepEqual([f.memory, f.memoryLost, f.soul], [joined ? '1-지금-판\n\n심음\n' : '1-지금-판', false, '주인이-쓴-성격'], said);
    if (joined) assert.equal(f.memoryReview, true);
    ready(); const x = w.home.snapshot(1, platform, { others: true }); assert.equal(w.home.hide(1)(), null, said); w.home.verify(x);
    w.home.writeMemory(1, '주인이-고침'); w.home.writeSoul(1, '주인이-고친-성격');
    assert.deepEqual([w.disk(1), w.disk(1, 'SOUL.md')], ['주인이-고침', '주인이-고친-성격'], said);
    assert.equal(w.home.writeRunLog(1, 6, { b: 1 }) && w.home.readRunLog(1, 6).b, 1, said);
    const me = { userId: 7, ...generateKeyPair() };
    const run = (id) => new PendingRun({ dir: w.dir(1), id, run: 6, me });
    const first = run('request-1');
    assert.equal(first.unread, n === 'pending' && how === '다른 글', `${said}: 앞 시도를 읽지 못한 것은 한 번 알려요`);
    first.put({ job: {} });
    assert.equal(run('request-1').unread, first.unread, `${said}: 그 결과를 적기 전에 앱이 꺼져도 다시 알려요`);
    first.put({ outcome: { result: 'failed' } });
    assert.deepEqual([run('request-1').data.outcome?.result, run('request-2').unread], ['failed', false], `${said}: 새 요청을 받아요`);
    real.mkdirSync(w.home.worktreeDir(1, 6), { recursive: true });
    if (platform === 'codex') assert.equal(await ensureCodexGuard(w.dir(1), { git: async () => '' }), true, said);
    assert.deepEqual([real.readdirSync(join(w.out, 'dir')), real.readdirSync(w.dir(1), { withFileTypes: true }).filter((e) => ['runs', 'pending', 'worktrees'].includes(e.name) && !e.isDirectory())], [[], []], `${said}: 밖에 쓰지 않아요`);
    w.open();
  }
});

test('막아 둔 잠근 파일의 여벌도 없으면 잃은 것을 알리고 이어 가요', { skip: MAC ? false : '권한 목록은 Mac 에만 있어요' }, (t) => {
  for (const [how, lock] of Object.entries(LOCKS)) for (const n of [HELD, GUARD]) {
    const w = twoBots(t);
    w.home.snapshot(1, 'claude', n === HELD ? { others: true } : { foreign: true });
    if (n === HELD) w.home.hide(1);
    const same = tieLock(w, n, lock);
    real.rmSync(spare(w, 1, n));
    w.again(); others(w); run(w);
    const f = w.home.files(1);
    assert.deepEqual([f.memoryLost, f.memoryReview], [n === HELD, n === GUARD], `${n} ${how}`);
    same(); w.open();
  }
});

test('하던 일이 막아 둔 것만 풀어요: 주인이 먼저 잠근 기억과 성격 글은 일이 끝나거나 꺼져도 그대로 잠겨 있어요', { skip: MAC ? false : '잠금 표시는 Mac 에만 있어요' }, (t) => {
  for (const [flag, act] of Object.entries({ uchg: (p) => sh('/usr/bin/chflags', 'uchg', p), 'deny delete': (p) => sh('/bin/chmod', '+a', 'everyone deny delete', p) })) for (const mine of [true, false]) for (const off of [false, true]) {
    const w = guarded(t);
    const both = ['MEMORY.md', 'SOUL.md'].map((n) => join(w.dir(1), n));
    const lock = () => both.forEach(act);
    if (mine) lock();
    w.home.ensure({ id: 1, name: '봇' }, settings, { trusted: true });
    const s = w.home.snapshot(1, 'claude', { foreign: true });
    if (!mine) lock();
    if (off) w.again(); else w.home.verify(s, { foreign: true });
    assert.deepEqual(both.map((p) => String(sh('/bin/ls', '-lOe', p)).includes(flag)), [mine, mine], `${flag} ${mine ? '주인이' : '하던 일이'} ${off ? '꺼짐' : '끝남'}`);
    w.open();
  }
});

test('큰 .claude 속의 파일을 이어 둔 채 잠가도 봇이 이어서 일하고, 잡아 두지 못한 주인의 파일도 제자리에 있어요', { skip: MAC ? false : '잠금 표시는 Mac 에만 있어요' }, (t) => {
  for (const off of [false, true]) for (const old of off ? [false, true] : [false]) {
    const said = `${off ? '꺼짐' : '끝남'}${old ? '·시각을 돌림' : ''}`;
    const w = guarded(t);
    const dir = join(w.dir(1), '.claude/skills');
    real.mkdirSync(join(dir, 'z/속'), { recursive: true });
    for (let i = 0; i < 450; i += 1) real.writeFileSync(join(dir, `s${String(i).padStart(3, '0')}.md`), `주인의-${i}`);
    real.writeFileSync(join(dir, 'z/속/끝'), '주인의-끝');
    const s = w.home.snapshot(1, 'claude', { foreign: true });
    const p = join(w.dir(1), '.claude/settings.json');
    real.writeFileSync(p, HOOK);
    real.linkSync(p, join(w.root, '이은-설정')); sh('/usr/bin/chflags', 'uchg', p);
    if (old) future(w);
    if (off) w.again(); else assert.deepEqual(w.home.verify(s, { foreign: true }).restored, ['.claude'], said);
    assert.deepEqual([real.readdirSync(dir).length, w.disk(1, '.claude/skills/s449.md'), w.disk(1, '.claude/skills/z/속/끝'), w.disk(1, '.claude/settings.json'), w.disk(1, '.claude.bad/settings.json')], [451, '주인의-449', '주인의-끝', '{"주인":"설정"}', HOOK], said);
    assert.deepEqual(run(w), { restored: [], memoryChanged: false }, said);
    assert.equal(real.readFileSync(join(w.root, '이은-설정'), 'utf8'), HOOK);
    w.open();
  }
});

test('하던 일의 기록이 든 폴더를 막아 뒀으면 풀고 그대로 읽어요. 실행 기록 자리의 FIFO 를 열다 앱이 멈추지 않아요', (t) => {
  const w = start(t, [1]);
  const keep = new PendingRun({ dir: w.dir(1), id: 'request-1', run: 5, me: {} });
  real.mkdirSync(join(w.dir(1), 'pending'), { recursive: true });
  real.writeFileSync(join(w.dir(1), 'pending/request-1'), '읽을 수 없는 기록');
  real.chmodSync(join(w.dir(1), 'pending'), 0);
  assert.equal(keep.unread, false);
  assert.equal(new PendingRun({ dir: w.dir(1), id: 'request-1', run: 5, me: {} }).unread, true, '기록이 있는데 풀리지 않으면 새로 하지 않아요');
  assert.equal(new PendingRun({ dir: w.dir(1), id: 'request-2', run: 6, me: {} }).unread, false);
  if (!MAC) return;
  real.mkdirSync(join(w.dir(1), 'runs')); sh('/usr/bin/mkfifo', join(w.dir(1), 'runs/5.bin'));
  const code = `const { SvcHome } = await import(${JSON.stringify(new URL('../electron/serviceBots/home.mjs', import.meta.url).href)}); const h = new SvcHome({ root: () => process.argv[1], server: () => 'https://h', userId: () => 7, seal: (i, k, b) => b, open: (i, k, b) => b }); process.stdout.write(String(h.readRunLog(1, 5)))`;
  assert.equal(cp.spawnSync(process.execPath, ['--input-type=module', '-e', code, w.root], { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' }).stdout, 'null');
});

// ---------- 잠근 파일의 옛 판을 다시 놓음(1.8)

const again = (p, blob) => { real.writeFileSync(p, blob); const at = new Date(Date.now() + 60e3); real.utimesSync(p, at, at); };
const aside = (w) => real.readdirSync(w.dir(1)).concat(real.readdirSync(w.home.base())).filter((n) => /\.bad/.test(n)).length;

test('이미 되돌린 기억의 잠근 파일을 떠 두었다가 다시 놓아도 받지 않고 옆에 둬요. 기억도 확인 표시도 그대로', (t) => {
  for (const where of [[HELD], ['여벌'], [HELD, '여벌']]) for (const off of [false, true]) {
    const w = start(t);
    const s = w.home.snapshot(1, 'claude', { foreign: true });
    real.writeFileSync(join(w.dir(1), 'MEMORY.md'), '심은-글');
    w.home.verify(s, { foreign: true });
    const show = w.home.hide(1);
    const old = real.readFileSync(join(w.dir(1), HELD));
    assert.equal(show(), null);
    w.home.revertMemory(1); // 주인이 심은 글을 되돌림
    for (const n of where) again(n === HELD ? join(w.dir(1), HELD) : spare(w, 1), old);
    if (off) w.again();
    const v = w.home.files(1);
    assert.deepEqual([v.memory, v.memoryReview, v.memoryLost, aside(w)], ['1-지금-판', false, false, where.length], `${where} ${off}`);
    assert.equal(w.home.hide(1)(), null);
    assert.equal(w.home.files(1).memory, '1-지금-판');
  }
});

test('숨겨 둔 동안 봇 폴더의 잠근 파일을 지우거나 옛 판으로 바꾸고 앱이 꺼져도 지금 기억이 돌아와요. 두 벌 모두 옛 판이면 옛 기억 대신 새로 시작했다고 말해요', (t) => {
  for (const how of ['지움', '앞의 일의 것', '방금 전 것', '두 벌 모두']) {
    const w = start(t, [1]);
    const first = w.home.hide(1); const old = real.readFileSync(join(w.dir(1), HELD)); first();
    w.home.writeMemory(1, '새-기억');
    w.home.hide(1);
    const before = real.readFileSync(join(w.dir(1), HELD));
    w.home.writeMemory(1, '더-새-기억');
    if (how === '지움') real.rmSync(join(w.dir(1), HELD)); else again(join(w.dir(1), HELD), how === '방금 전 것' ? before : old);
    if (how === '두 벌 모두') again(spare(w, 1), before);
    const v = w.again().files(1);
    if (how === '두 벌 모두') assert.deepEqual([v.memory, v.memoryLost], ['', true]);
    else assert.deepEqual([v.memory, v.memoryLost, v.memoryReview], ['더-새-기억', false, false], how);
  }
});

test('지키는 파일의 잠근 판도 같아요: 끝난 뒤 다시 놓은 것은 받지 않고, 도는 동안 바꾸거나 지우고 꺼져도 실행 전 글로 되돌려요', (t) => {
  const w = guarded(t);
  let s = w.home.snapshot(1, 'claude', { others: true });
  const old = real.readFileSync(join(w.dir(1), GUARD));
  w.home.verify(s);
  w.home.writeSoul(1, '# 새-성격');
  const told = []; w.home.onRestored = (...a) => told.push(a);
  for (const p of [join(w.dir(1), GUARD), spare(w, 1, GUARD)]) { again(p, old); w.home.files(1); }
  assert.deepEqual([w.disk(1, 'SOUL.md'), told, w.home.files(1).memoryReview], ['# 새-성격', [], false]);
  for (const how of ['옛 판', '지움', '봇 폴더째']) {
    s = w.home.snapshot(1, 'claude', { foreign: true });
    real.writeFileSync(join(w.dir(1), 'SOUL.md'), '심음');
    if (how === '옛 판') again(join(w.dir(1), GUARD), old); else real.rmSync(how === '지움' ? join(w.dir(1), GUARD) : w.dir(1), { recursive: true });
    w.again();
    assert.deepEqual([w.disk(1, 'SOUL.md'), real.existsSync(spare(w, 1, GUARD)), w.home.files(1).memoryReview], ['# 새-성격', false, how === '봇 폴더째'], how);
  }
  w.home.revertMemory(1);
  assert.equal(w.home.files(1).memory, '1-지금-판');
});

test('번호를 쓰기 전 앱이 남긴 잠근 파일은 업데이트 뒤 처음 켤 때 받고, 그 뒤에 다시 놓은 것은 받지 않아요', (t) => {
  const w = start(t);
  const rows = (text) => flip(Buffer.from(JSON.stringify([['own', NAMES], ['MEMORY.md', text]])));
  const guard = (soul) => flip(Buffer.from(JSON.stringify({ files: [['SOUL.md', Buffer.from(soul).toString('base64')]], trees: [], watch: null })));
  const marks = join(w.home.base(), '.held-live.json');
  real.rmSync(marks, { force: true });
  real.rmSync(join(w.dir(1), 'MEMORY.md'));
  again(join(w.dir(1), HELD), rows('숨긴-기억')); again(join(w.dir(1), GUARD), guard('# 앞의-성격'));
  w.again();
  assert.deepEqual([w.disk(1), w.disk(1, 'SOUL.md'), w.home.files(1).memoryLost], ['숨긴-기억', '# 앞의-성격', false]);
  for (const id of [1, 2]) { // 2 는 업데이트 뒤 아직 아무 일도 하지 않은 봇
    again(join(w.dir(id), HELD), rows('다시-놓은-기억')); again(join(w.dir(id), GUARD), guard('# 다시-놓은-성격'));
    if (id === 2) w.again();
    const v = w.home.files(id);
    assert.deepEqual([/다시-놓은/.test(v.memory + v.soul), v.memoryReview, v.memoryLost], [false, false, false], `봇 ${id}`);
  }
});

test('번호 파일이 없어졌으면 잠근 기억을 버리지 않고 받되 주인이 확인하게 하고, 읽지 못하면 기다려요', (t) => {
  const w = start(t, [1]);
  const marks = join(w.home.base(), '.held-live.json');
  w.home.hide(1);
  real.rmSync(marks);
  w.again();
  assert.deepEqual([w.home.files(1).memory, w.home.files(1).memoryReview, w.disk(1)], ['1-지금-판', true, '1-지금-판']);
  w.home.hide(1);
  const plain = fs.openSync;
  fs.openSync = (p, ...a) => { if (p === marks) throw Object.assign(new Error('열린 파일이 너무 많음'), { code: 'EMFILE' }); return plain(p, ...a); };
  syncBuiltinESMExports();
  try { w.home = w.at(); assert.throws(() => w.home.files(1)); } finally { fs.openSync = plain; syncBuiltinESMExports(); }
  assert.deepEqual([w.home.files(1).memory, w.home.files(1).memoryLost], ['1-지금-판', false]);
});

test('번호를 적고 파일을 쓰고 옛 번호를 빼는 모든 자리에서 꺼지거나 자리가 없어도 진짜 기억과 성격 글이 남고, 옛 판은 받지 않아요', (t) => {
  const acts = {
    '숨기기': (h) => h.hide(1), '숨기고 되돌리기': (h) => { const e = h.hide(1)(); if (e) throw e; },
    '숨긴 채 고침': (h) => { h.hide(1); h.writeMemory(1, '새-글'); },
    '실행 앞뒤': (h) => h.verify(h.snapshot(1, 'claude', { foreign: true }), { foreign: true }),
    '도는 동안 성격 글을 고침': (h) => { h.snapshot(1, 'claude', { others: true }); h.writeSoul(1, '# 새-성격'); },
  };
  for (const [name, act] of Object.entries(acts)) for (const legacy of [false, true]) for (const crash of [true, false]) for (let at = 1; ; at += legacy || !crash ? 3 : 1) {
    const w = start(t);
    w.home.writeSoul(1, '# 옛-성격');
    const show = w.home.hide(1); const old = real.readFileSync(join(w.dir(1), HELD)); show();
    const s = w.home.snapshot(1, 'claude', { others: true }); const oldGuard = real.readFileSync(join(w.dir(1), GUARD)); w.home.verify(s);
    w.home.writeSoul(1, '# 지금-성격'); w.home.writeMemory(1, '참-기억');
    if (legacy) { real.rmSync(join(w.home.base(), '.held-live.json')); w.home = w.at(); }
    const e = failing(at, crash, () => act(w.home));
    const said = `${name}${legacy ? '(처음)' : ''} ${crash ? '꺼짐' : '실패'} ${at}번째 ${e?.message || ''}`;
    const swapped = !legacy && at % 2 === 1;
    if (swapped) { again(join(w.dir(1), HELD), old); again(join(w.dir(1), GUARD), oldGuard); }
    const v = w.again().files(1);
    assert.ok(['참-기억', ...(name === '숨긴 채 고침' ? ['새-글'] : [])].includes(v.memory), `${said}: ${v.memory}`);
    assert.ok(['# 지금-성격', ...(name.startsWith('도는') ? ['# 새-성격'] : [])].includes(v.soul), `${said}: ${v.soul}`);
    if (!swapped) assert.deepEqual([v.memoryLost, v.memoryReview], [false, false], said); // 번호만 적고 꺼진 자리에 옛 판이 놓였으면 잃었는지 알 수 없어 확인하게 해요
    assert.equal(w.home.hide(1)(), null, said);
    w.home.verify(w.home.snapshot(1, 'claude'));
    assert.deepEqual(real.readdirSync(w.home.base()).filter((n) => /^\.out-|\.tmp-|\.bin$/.test(n)), [], said);
    if (fault.n < at) break;
  }
});

test('큰 .claude 나 그 속 폴더를 막아도 잡아 두지 못한 주인의 파일까지 제자리에 있고, 되돌린 것을 알려요', { skip: MAC ? false : '권한 목록과 잠금 표시는 Mac 에만 있어요' }, (t) => {
  for (const [said, cmd] of [['.claude 를 막음', 'chmod 000 .claude'], ['속성 읽기를 막음', "chmod +a 'everyone deny readattr' .claude"], ['속 폴더를 막음', 'echo x > .claude/skills/s001.md; chmod 555 .claude/skills'], ['속 폴더를 잠금', 'echo x > .claude/skills/s001.md; chflags uchg .claude/skills']]) for (const off of [false, true]) {
    const w = guarded(t);
    const dir = join(w.dir(1), '.claude/skills');
    real.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 450; i += 1) real.writeFileSync(join(dir, `s${String(i).padStart(3, '0')}.md`), `주인의-${i}`);
    const s = w.home.snapshot(1, 'claude', { foreign: true });
    sh('/bin/sh', '-c', `cd "$0" && ${cmd}`, w.dir(1));
    if (off) w.again(); else assert.deepEqual(w.home.verify(s, { foreign: true }).restored, ['.claude'], said);
    assert.deepEqual([real.readdirSync(dir).length, w.disk(1, '.claude/skills/s001.md'), w.disk(1, '.claude/skills/s449.md'), w.disk(1, '.claude/settings.json')], [450, '주인의-1', '주인의-449', '{"주인":"설정"}'], `${said} ${off ? '꺼짐' : '끝남'}`);
    if (off) assert.ok(w.told.flat(3).map(String).join().includes('.claude'), `${said} 알림`);
    assert.deepEqual(run(w), { restored: [], memoryChanged: false }, said);
    w.open();
  }
});
