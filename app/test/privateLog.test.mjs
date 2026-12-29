// 내 AI 기록(privateLog.mjs): 이 Mac 에만 두는 기록을 디스크에 잠가 두는지, 잠글 수 없으면 디스크에 쓰지 않는지 확인합니다(중간 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { configure, setScope, readLog, appendLog, updateLog, acknowledgeContext, clearLog, wipeLogs, setTrimHandler } from '../electron/privateLog.mjs';

// Electron safeStorage 를 흉내 냅니다(키체인 열쇠 대신 고정 열쇠로 XOR. 잠근 값에 원문이 그대로 남지 않는 것만 같습니다).
function fakeSafeStorage({ available = true } = {}) {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => available, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
const SERVER = 'http://room.example';
const scopeDir = (root, userId) => join(root, crypto.createHash('sha1').update(SERVER).digest('hex').slice(0, 10), String(userId));
// 폴더 안의 모든 파일 내용을 이어 붙인 것(평문이 디스크에 남았는지 볼 때 씀)
function diskBytes(dir) {
  const out = [];
  const walk = (d) => { for (const name of readdirSync(d)) { const p = join(d, name); if (statSync(p).isDirectory()) walk(p); else out.push(readFileSync(p)); } };
  if (existsSync(dir)) walk(dir);
  return Buffer.concat(out);
}
const SECRET = '방에서 푼 계약 금액은 9912345678원';

test('내 AI 기록은 디스크에 잠겨 있고, 로그아웃한 뒤에도 평문이 남지 않으며, 다시 로그인하면 그대로 보임', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 3);
  const a = appendLog(7, { type: 'answer', status: 'pending', text: SECRET });
  appendLog(7, { type: 'me', text: '내가 물어본 것' });
  appendLog(8, { type: 'ai', text: '다른 방의 기록' });
  assert.equal(updateLog(7, a.id, { status: 'shared' }).status, 'shared');
  assert.deepEqual(readLog(7).map((x) => [x.type, x.status]), [['answer', 'shared'], ['me', undefined]]);
  // 디스크: 잠긴 파일과 잠긴 열쇠뿐(0600). 평문도, 기록 열쇠도 그대로 있지 않음
  const dir = scopeDir(root, 3);
  assert.deepEqual(readdirSync(dir).sort(), ['key.bin', 'room-7.bin', 'room-8.bin']);
  for (const name of readdirSync(dir)) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600, name);
  for (const text of ['9912345678', '계약 금액', '내가 물어본', '"type"']) assert.ok(!diskBytes(root).includes(Buffer.from(text)), text);
  // 로그아웃: 기록은 지우지 않지만(사용자의 AI 기록) 읽을 수 없고, 디스크에는 잠긴 채로만 남음
  await setScope(null, null);
  assert.deepEqual(readLog(7), []);
  assert.equal(appendLog(7, { type: 'me', text: '로그아웃 뒤' }), null);
  assert.ok(existsSync(join(dir, 'room-7.bin')));
  assert.ok(!diskBytes(root).includes(Buffer.from('9912345678')));
  // 다시 로그인하면 그대로 보임. 다른 계정에는 보이지 않음(폴더와 열쇠가 다름)
  await setScope(SERVER, 3);
  assert.deepEqual(readLog(7).map((x) => x.text), [SECRET, '내가 물어본 것']);
  await setScope(SERVER, 4);
  assert.deepEqual(readLog(7), []);
  // 다른 방의 파일을 가져다 놓으면 풀리지 않음(방 번호가 함께 묶여 있음)
  await setScope(SERVER, 3);
  writeFileSync(join(dir, 'room-9.bin'), readFileSync(join(dir, 'room-7.bin')));
  assert.deepEqual(readLog(9), []);
  // 지우기: 확인을 기다리는 답·제안·결과와 다음 요청에 실을 판정 알림은 남김(지우면 채널의 일이 멈춤)
  appendLog(7, { type: 'answer', status: 'pending', text: '확인 대기 답' });
  appendLog(7, { type: 'plan', status: 'pending', text: '확인 대기 제안' });
  appendLog(7, { type: 'result', status: 'done', text: '처리한 결과' });
  appendLog(7, { type: 'plan', status: 'deferred', text: '조건 대기 제안' });
  appendLog(7, { type: 'session', pendingContext: true, text: '판정 알림' });
  clearLog(7);
  assert.deepEqual(readLog(7).map((x) => x.text), ['확인 대기 답', '확인 대기 제안', '조건 대기 제안', '판정 알림']);
  for (const e of readLog(7)) updateLog(7, e.id, { status: 'done', pendingContext: false });
  clearLog(7);
  assert.deepEqual(readLog(7), []);
  await wipeLogs();
  assert.deepEqual(readLog(8), []);
  assert.ok(!existsSync(join(dir, 'room-8.bin')));
  appendLog(8, { type: 'me', text: '지운 뒤 새로 쓴 기록' }); // 새 열쇠로 다시 잠가 씀
  assert.deepEqual(readLog(8).map((x) => x.text), ['지운 뒤 새로 쓴 기록']);
  assert.ok(!diskBytes(root).includes(Buffer.from('새로 쓴 기록')));
  await setScope(null, null);
});

test('잠그기 전의 평문 기록은 잠근 형식으로 옮기고 평문을 지움', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  const dir = scopeDir(root, 5);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'room-2.json'), JSON.stringify([{ id: 'x1', at: '2026-01-01T00:00:00.000Z', type: 'answer', text: SECRET }]));
  assert.ok(diskBytes(root).includes(Buffer.from('9912345678'))); // 고치기 전의 상태: 평문이 디스크에 있음
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 5);
  assert.deepEqual(readLog(2).map((x) => [x.id, x.text]), [['x1', SECRET]]);
  assert.deepEqual(readdirSync(dir).sort(), ['key.bin', 'room-2.bin']);
  assert.ok(!diskBytes(root).includes(Buffer.from('9912345678')));
  await setScope(null, null);
});

test('키체인을 쓸 수 없으면 디스크에 쓰지 않고 그 실행 동안 메모리에만 둠', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  for (const safeStorage of [fakeSafeStorage({ available: false }), null]) {
    configure({ dir: root, safeStorage });
    await setScope(SERVER, 6);
    appendLog(1, { type: 'answer', text: SECRET });
    assert.deepEqual(readLog(1).map((x) => x.text), [SECRET]);
    assert.equal(diskBytes(root).length, 0); // 디스크에는 아무것도 없음
    await setScope(null, null);
    await setScope(SERVER, 6);
    assert.deepEqual(readLog(1), []); // 다시 로그인하면(앱을 다시 켜면) 남아 있지 않음
    await setScope(null, null);
  }
});

test('열쇠를 푸는 동안 쌓인 줄은 열쇠가 준비되면 잠가서 쓰고, 그사이 로그아웃하면 쓰지 않음. 넘친 줄은 알려 줌', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  let release;
  const slow = { ...fakeSafeStorage(), isEncryptionAvailable: undefined, isAsyncEncryptionAvailable: () => new Promise((r) => { release = () => r(true); }) };
  slow.encryptStringAsync = async (text) => fakeSafeStorage().encryptString(text);
  slow.decryptStringAsync = async (buf) => fakeSafeStorage().decryptString(buf);
  configure({ dir: root, safeStorage: slow });
  const opening = setScope(SERVER, 7);
  appendLog(3, { type: 'me', text: SECRET }); // 열쇠가 아직 없음: 메모리에만
  assert.deepEqual(readLog(3).map((x) => x.text), [SECRET]);
  assert.equal(diskBytes(root).length, 0);
  release();
  await opening;
  assert.deepEqual(readLog(3).map((x) => x.text), [SECRET]);
  assert.ok(existsSync(join(scopeDir(root, 7), 'room-3.bin')) && !diskBytes(root).includes(Buffer.from('9912345678')));
  // 열쇠를 기다리는 사이 로그아웃
  await setScope(null, null);
  const late = setScope(SERVER, 8);
  appendLog(3, { type: 'me', text: SECRET });
  const out = setScope(null, null);
  release();
  await Promise.all([late, out]);
  assert.ok(!existsSync(join(scopeDir(root, 8), 'room-3.bin')));
  // 400줄을 넘으면 오래된 줄이 빠지고, 빠진 줄을 알려 줌(그 줄에 붙어 있던 파일을 지우는 데 씀)
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 9);
  const dropped = [];
  setTrimHandler((roomId, list) => dropped.push(...list.map((x) => `${roomId}:${x.text}`)));
  for (let i = 0; i < 402; i += 1) appendLog(4, { type: 'me', text: `줄 ${i}` });
  assert.equal(readLog(4).length, 400);
  assert.deepEqual(dropped, ['4:줄 0', '4:줄 1']);
  setTrimHandler(null);
  await setScope(null, null);
});

test('안전 저장: 쓰다 남은 임시 파일이 없고, 잘린 기록 파일은 덮지 않고 옆에 남긴 뒤 새로 시작함', async () => {
  const { truncateSync } = await import('node:fs');
  const { setProblemHandler } = await import('../electron/privateLog.mjs');
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  const problems = [];
  setProblemHandler((kind, detail) => problems.push([kind, detail]));
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 11);
  for (let i = 0; i < 5; i += 1) appendLog(2, { type: 'me', text: `줄 ${i}` });
  const dir = scopeDir(root, 11);
  assert.deepEqual(readdirSync(dir).sort(), ['key.bin', 'room-2.bin']); // 임시 파일이 남지 않음
  const before = readFileSync(join(dir, 'room-2.bin'));
  await setScope(null, null);
  // 쓰는 도중에 꺼진 것처럼 파일 끝을 자름
  truncateSync(join(dir, 'room-2.bin'), Math.floor(before.length / 2));
  await setScope(SERVER, 11);
  appendLog(2, { type: 'me', text: '다시 켠 뒤' });
  assert.deepEqual(readLog(2).map((x) => x.text), ['다시 켠 뒤']);
  const broken = readdirSync(dir).filter((n) => n.startsWith('room-2.bin.broken-'));
  assert.equal(broken.length, 1); // 잘린 파일은 지우지 않고 옆에 남김
  assert.equal(readFileSync(join(dir, broken[0])).length, Math.floor(before.length / 2));
  assert.deepEqual(problems, [['room', 2]]);
  await setScope(null, null);
  setProblemHandler(null);
});

test('기록 열쇠 파일을 풀지 못하면 새 열쇠로 덮지 않고, 열쇠와 기록을 옆 폴더로 옮긴 뒤 새로 시작하며 알림', async () => {
  const { setProblemHandler } = await import('../electron/privateLog.mjs');
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  const problems = [];
  setProblemHandler((kind) => problems.push(kind));
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 12);
  appendLog(3, { type: 'me', text: SECRET });
  await setScope(null, null);
  const dir = scopeDir(root, 12);
  const oldKey = readFileSync(join(dir, 'key.bin'));
  writeFileSync(join(dir, 'key.bin'), Buffer.from('깨진 열쇠'));
  await setScope(SERVER, 12);
  assert.deepEqual(problems, ['key']);
  assert.deepEqual(readLog(3), []);
  const aside = readdirSync(dir).find((n) => n.startsWith('broken-'));
  assert.ok(aside);
  assert.deepEqual(readdirSync(join(dir, aside)).sort(), ['key.bin', 'room-3.bin']); // 예전 열쇠 파일과 기록을 그대로 남김
  assert.notDeepEqual(readFileSync(join(dir, 'key.bin')), oldKey);
  appendLog(3, { type: 'me', text: '새 열쇠로' });
  assert.deepEqual(readLog(3).map((x) => x.text), ['새 열쇠로']);
  await setScope(null, null);
  setProblemHandler(null);
});

test('기록이 큰 방은 모아서 쓰고, 계정을 바꾸거나 앱을 끌 때(flushLogs) 남은 것을 씀', async () => {
  const { flushLogs } = await import('../electron/privateLog.mjs');
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 13);
  const big = 'x'.repeat(5000);
  for (let i = 0; i < 300; i += 1) appendLog(4, { type: 'ai', text: big }); // 1MB 를 넘김
  const file = join(scopeDir(root, 13), 'room-4.bin');
  const size = statSync(file).size;
  appendLog(4, { type: 'me', text: '모아 둔 줄' });
  assert.equal(statSync(file).size, size); // 아직 쓰지 않음
  assert.equal(readLog(4).at(-1).text, '모아 둔 줄'); // 읽기에는 보임
  flushLogs();
  assert.ok(statSync(file).size > size);
  await setScope(null, null);
  await setScope(SERVER, 13);
  assert.equal(readLog(4).at(-1).text, '모아 둔 줄');
  await setScope(null, null);
});

test('차례 중 추가된 판정·이웃 채널 알림은 보존하고 전달된 번호만 재시작 후에도 확인됨으로 읽습니다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-pending-context-'));
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 3);
  const a = appendLog(7, { type:'decision', text:SECRET, pendingContext:true });
  appendLog(7, { type:'decision', text:'추가된 판정', pendingContext:true });
  appendLog(8, { type:'decision', text:'다른 채널', pendingContext:true });
  acknowledgeContext(7, [a.id]);
  await setScope(null, null);
  await setScope(SERVER, 3);
  assert.deepEqual(readLog(7).map(e => e.pendingContext), [false,true]);
  assert.equal(readLog(8)[0].pendingContext, true);
});

test('차례가 끝나고도 답을 기다리던 질문은 앱을 껐다 켜면 멈춘 것으로 보임(답할 카드가 없음)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-ailog-'));
  configure({ dir: root, safeStorage: fakeSafeStorage() });
  await setScope(SERVER, 3);
  const ask = (state, later) => ({ id: `${state}${later}`, kind: 'question', questions: [{ id: 'q', question: '이름?' }], state, later });
  appendLog(7, { type: 'ai', text: '기다려요', parts: [ask('asking', true), ask('answered', true)] });
  const states = () => readLog(7)[0].parts.map((p) => p.state);
  assert.deepEqual(states(), ['asking', 'answered'], '켜 둔 동안은 그대로');
  await setScope(null, null);
  await setScope(SERVER, 3);
  assert.deepEqual(states(), ['stopped', 'answered']);
});
