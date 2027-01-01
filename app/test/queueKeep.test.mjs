// 줄 서 있던 내 지시를 앱이 꺼져도 잃지 않기(D-18): 잠가서 남기고, 다시 켜면 입력칸의 쓰던 글로 돌려놓으며 저절로 시작하지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { decryptBytes, encryptBytes } from '../electron/e2ee.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { KEEP_WAIT_MS, QueueKeep } from '../electron/queueKeep.mjs';
import { busyQuitText, quitAskText } from '../electron/dialogText.mjs';
import { returnTexts } from '../src/lib/unsent.js';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mac() {
  const dir = mkdtempSync(join(tmpdir(), 'queue-keep-'));
  const key = crypto.randomBytes(32);
  const about = { roomId: 1, kind: 'local.queue', keyVersion: 1 };
  const file = join(dir, 'queue.bin');
  const warns = [];
  const make = (o = {}) => new QueueKeep({ dir: () => dir, seal: (b) => encryptBytes(key, b, about), open: (b) => decryptBytes(key, b, about), warn: (t) => warns.push(t), ...o });
  // 앱을 켬: 조정부와 보관을 새로 만들고 지난번 것을 읽음
  const start = (runner) => {
    const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
    const disk = fakeDisk({});
    const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner } } });
    const keep = orch.queueKeep = make();
    keep.load();
    orch.setUser(me);
    orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
    return { orch, keep };
  };
  return { dir, file, make, start, warns };
}
const stuck = (calls) => (args) => { calls.push(args.prompt); return new Promise((_, no) => args.signal.addEventListener('abort', () => no(new Error('aborted')), { once: true })); };

test('앱을 끄면 줄 서 있던 지시와 ! 명령이 잠긴 채 남고, 다시 켜도 시작하지 않으며, 옮긴 뒤에는 지워짐', async () => {
  const m = mac(); const calls = [];
  const { orch, keep } = m.start(stuck(calls));
  orch.chat(1, '하던 일');
  await until(() => calls.length === 1, '일하는 중');
  orch.chat(1, '배포 전에 시험을 돌려 줘');
  orch.chat(1, '파일을 봐 줘', { batch: 'b', dir: '/tmp/x', ids: [{ id: 'staged-1', name: '견적.pdf' }], saved: [{ name: '견적.pdf', file: 'f', size: 1, mime: '', image: false }] }, null, [{ id: 7, text: '고른 글' }]);
  orch.chat(1, '저절로 보낸 첫 요청', null, null, [], '', null, 'workspace-open').catch(() => {});
  orch.shell(1, 'ls', async () => ({ ai: 'claude', cwd: '/tmp' }));
  await until(() => orch.busyRooms()[0]?.queued === 4, '줄 섬');
  const busy = orch.busyRooms();
  assert.deepEqual(busy[0].kept, { n: 3 });
  await orch.stopForQuit(2000);
  assert.equal(calls.length, 1);
  assert.deepEqual(keep.take(), [], '끄는 중에는 주지 않음');
  assert.ok(existsSync(m.file) && !/시험|견적|고른/.test(readFileSync(m.file, 'utf8')));
  orch.stop(); // 꺼지기 직전의 정리(finishQuit)가 줄을 비워도 그대로

  const later = []; const next = m.start(stuck(later));
  const rows = next.keep.take();
  assert.deepEqual(rows.map((x) => [x.scope, x.kind, x.text, x.files]), [[1, 'chat', '배포 전에 시험을 돌려 줘', []], [1, 'chat', '파일을 봐 줘', ['staged-1']], [1, 'shell', '!ls', []]]);
  assert.equal(rows[1].quotes[0].text, '고른 글');
  await wait(30);
  assert.equal(later.length, 0, '저절로 시작하지 않음');
  next.keep.done(rows.map((x) => x.id));
  assert.equal(existsSync(m.file), false);
  assert.deepEqual(m.start(stuck([])).keep.take(), []);
  assert.deepEqual(m.warns, []);
});

test('갑자기 꺼져도 기다리던 지시는 남고, 시작했거나 취소한 지시는 남지 않음', async () => {
  const m = mac(); const calls = []; const gates = [];
  const { orch } = m.start((args) => { calls.push(args.prompt); return new Promise((ok) => gates.push(() => ok({ text: '답', sessionId: 'S1', blocked: [] }))); });
  orch.chat(1, '바로 시작');
  await until(() => calls.length === 1, '일하는 중');
  await wait(KEEP_WAIT_MS + 60);
  assert.equal(existsSync(m.file), false, '바로 시작한 지시는 쓰지도 않음');
  orch.chat(1, '둘째'); orch.chat(1, '셋째');
  await until(() => existsSync(m.file), '씀');
  const left = () => { const k = m.make(); k.load(); return k.take().map((x) => x.text); }; // 이 순간 꺼졌다 켜면
  assert.deepEqual(left(), ['둘째', '셋째']);
  orch.queueAction(1, orch.live.queue(1)[1].id, 'cancel');
  assert.deepEqual(left(), ['둘째']);
  gates[0]();
  await until(() => calls.length === 2, '둘째 시작');
  assert.deepEqual(left(), []);
  gates[1]();
});

test('끄는 사이에 들어온 지시는 바로 남김(곧 꺼져 기다릴 틈이 없음)', () => {
  const m = mac(), keep = m.make();
  keep.load();
  keep.hold();
  assert.equal(existsSync(m.file), false);
  keep.add(1, { id: 'a', kind: 'chat', text: '끄는 사이에 넣은 말' });
  const next = m.make();
  next.load();
  assert.deepEqual(next.take().map((x) => x.text), ['끄는 사이에 넣은 말']);
});

test('업데이트가 실패해 이어 쓰면 멈춘 줄을 바로 돌려주고, 멈춰 있는 사이 들어온 지시도 남김', async () => {
  const m = mac(); const calls = [];
  const { orch, keep } = m.start(stuck(calls));
  let told = 0; orch.on('queueKept', () => { told += 1; });
  orch.chat(1, '하던 일');
  await until(() => calls.length === 1, '일하는 중');
  orch.chat(1, '기다리던 일');
  await orch.stopForQuit(2000);
  orch.chat(1, '받는 사이에 보낸 일');
  await wait(20);
  orch.resumeAfterQuit();
  assert.equal(told, 1);
  assert.deepEqual(keep.take().map((x) => x.text), ['기다리던 일', '받는 사이에 보낸 일']);
  keep.done(keep.take().map((x) => x.id));
  orch.resumeAfterQuit();
  assert.equal(told, 1, '남은 것이 없으면 알리지 않음');
  orch.chat(1, '다시 받은 일');
  await until(() => calls.length === 2, '다시 일함');
});

// 멈춤 신호 뒤에도 정리에 ms 가 걸리는 일(끝날 때 멈췄다는 기록을 남김). 둘째 일부터는 바로 답함
const slowStop = (calls, ms) => (args) => {
  calls.push(args.prompt);
  const done = (text) => ({ text, sessionId: 'S1', blocked: [] });
  return calls.length > 1 ? Promise.resolve(done('답')) : new Promise((ok) => args.signal.addEventListener('abort', () => setTimeout(() => ok(done('답')), ms), { once: true }));
};

test('업데이트를 그만둘 때 아직 줄에 남아 있던 지시는 입력칸으로만 돌아오고 실행되지 않음', async () => {
  const m = mac(); const calls = [];
  const { orch, keep } = m.start(slowStop(calls, 300));
  orch.chat(1, '하던 일');
  await until(() => calls.length === 1, '일하는 중');
  const stop = orch.stopForQuit(60); // 하던 일이 다 멈추기 전에 기다림이 끝남
  orch.chat(1, '멈추는 사이 보낸 배포 지시');
  await stop;
  orch.resumeAfterQuit();
  assert.deepEqual(keep.take().map((x) => x.text), ['멈추는 사이 보낸 배포 지시']);
  assert.equal(orch.live.queue(1).length, 0, '대기 줄에서도 빠짐');
  await wait(400);
  assert.equal(calls.length, 1, '실행하지 않음');
  keep.done(keep.take().map((x) => x.id));
  orch.chat(1, '이어서 보낸 일');
  await until(() => calls.length === 2, '다시 일함');
});

test('이 Mac 의 내 자료 삭제: 줄 서 있던 지시를 버리고, 멈추는 일이 남기는 기록까지 기다린 뒤 지워 다시 적히지 않음', async () => {
  const m = mac(); const calls = [];
  const { orch, keep } = m.start(slowStop(calls, 120));
  orch.chat(1, '하던 일');
  await until(() => calls.length === 1, '일하는 중');
  orch.chat(1, '지우기 전에 줄 선 지시');
  keep.flush();
  assert.ok(existsSync(m.file));
  await orch.dropMyWork();
  assert.ok(orch.logs.readLog(1).some((e) => e.type === 'error' && e.stopped), '멈춘 일은 이미 기록을 남김');
  keep.clear();
  assert.deepEqual([existsSync(m.file), orch.live.queue(1).length], [false, 0]);
  const rows = orch.logs.readLog(1).length;
  await wait(KEEP_WAIT_MS + 60);
  assert.deepEqual([calls.length, orch.logs.readLog(1).length, existsSync(m.file)], [1, rows, false]);
  orch.chat(1, '지운 뒤의 지시');
  await until(() => calls.length === 2, '지운 뒤에는 다시 일함');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /await orchestrator\.dropMyWork\(\);\n\s*if \(epoch !== orchestrator\.epoch\) throw [^\n]*\n\s*orchestrator\.shellNotes\.clear\(\);\n\s*fileKeep\.clear\(\);[^\n]*\n\s*queueKeep\.clear\(\);[\s\S]*\n  const logsGone = await wipeLogs\(\);\n  if \(epoch !== orchestrator\.epoch\) throw [^\n]*\n\s*queueKeep\.clear\(\);/);
});

test('로그아웃하면 지우고, 계정을 바꾸거나 만료되면 남기며, 나간 채널의 것은 지움', () => {
  const m = mac();
  const item = (id, text) => ({ id, kind: 'chat', text, files: [] });
  const k = m.make(); k.load();
  k.add(1, item('a', '하나')); k.add('solo:claude:new-1', item('b', '둘'));
  k.close();
  assert.deepEqual(k.take(), [], '닫은 뒤에는 다른 계정에 보이지 않음');
  k.load();
  assert.deepEqual(k.take().map((x) => x.text), ['하나', '둘']);
  k.drop(1);
  k.load();
  assert.deepEqual(k.take().map((x) => x.scope), ['solo:claude:new-1']);
  k.add(1, item('c', '셋'));
  k.clear();
  k.load();
  assert.deepEqual(k.take(), []);
  // 잠글 수 없으면 쓰지 않고, 남긴다고 말하지도 않음
  const none = m.make({ dir: () => '' }); none.load(); none.add(1, item('d', '넷')); none.hold();
  assert.equal(existsSync(m.file), false);
  assert.deepEqual(none.count(1), { n: 0 });
});

test('가린 답의 질문: 카드가 떠 있는 동안은 또 주지 않고, 답하지 못한 채 닫혔으면 다시 주며, 답하거나 닫으면 지움', () => {
  const m = mac(), ask = [{ id: 'q', question: 'DB 비밀번호를 알려 주세요', options: [] }];
  const secret = (id) => ({ id, kind: 'chat', text: '••••••', real: 'hunter2', ask: { questions: ask }, files: [] });
  const ids = (k) => k.asks().map((x) => x.id);
  const k = m.make(); k.load();
  k.add(1, secret('a'));
  k.close(); // 로그인이 만료됨
  k.load();
  assert.deepEqual([ids(k), ids(k)], [['a'], []], '카드가 떠 있는 동안은 한 번만');
  k.close(); // 카드를 둔 채 또 만료됨
  k.load();
  assert.deepEqual(ids(k), ['a'], '다시 로그인하면 또 물음');
  k.asked('a', true); // 앱을 끄며 카드가 닫힘
  assert.deepEqual(ids(k), ['a'], '끄기를 그만두면 또 물음');
  // 줄에서 취소: 바로 카드로 묻는 동안 앱이 꺼져도 다음에 물음
  k.add(1, secret('b'));
  k.reask('b');
  assert.deepEqual([k.waits('b'), ids(k)], [true, []]);
  const next = m.make(); next.load();
  assert.deepEqual(ids(next), ['a', 'b']);
  next.asked('a'); next.asked('b');
  assert.equal(existsSync(m.file), false, '답하거나 닫은 질문은 남지 않음');
});

test('확인 창은 정말 잃는 것만 말함: 입력칸에 남는 요청은 말하지 않고, 남지 않는 요청만 한 줄(끄기·업데이트)', () => {
  const busy = [{ roomId: 1, title: '결제', running: '처리하는 중', edits: 0, queued: 3, kept: { n: 2 } }];
  for (const text of [busyQuitText(busy, 'update'), busyQuitText(busy, 'quit'), quitAskText(busy)]) assert.match(text.detail, /\n\n멈추면 대기 중인 요청 1개는 보내지 않아요\.$/); // 셋 가운데 둘은 입력칸에 남음
  assert.doesNotMatch(quitAskText([{ ...busy[0], queued: 2 }]).detail, /보내지 않아요|입력칸/); // 모두 남으면 말할 것이 없음
  const none = [{ ...busy[0], kept: undefined }];
  assert.match(busyQuitText(none, 'quit').detail, /멈추면 대기 중인 요청 3개는 보내지 않아요/);
});

test('입력칸에 합치기: 보낸 차례대로 쓰던 글 앞에 두고, 글이 ! 명령으로 실행되지 않게 함', () => {
  const put = (texts, typed) => { const r = returnTexts(texts, typed); return [r.text, ...r.rest]; };
  assert.deepEqual(put(['첫째', '둘째'], '쓰던 글'), ['첫째\n\n둘째\n\n쓰던 글']);
  assert.deepEqual(put(['첫째'], '첫째\n\n쓰던 글'), ['첫째\n\n쓰던 글'], '이미 돌려놓음');
  assert.deepEqual(put(['확인'], '확인해 주세요'), ['확인\n\n확인해 주세요']);
  assert.deepEqual(put([''], ' 쓰던 글'), [' 쓰던 글']);
  // 셸 명령은 다른 명령이나 글과 한 칸에 두지 않고, 쓰던 것이 칸에 남아요(13번 검토 3)
  assert.deepEqual(put(['!ls'], ''), ['!ls']);
  assert.deepEqual(put(['!ls'], '!'), ['!ls'], '빈 셸 입력칸');
  assert.deepEqual(put(['!ls'], '!ls'), ['!ls'], '이미 돌려놓음');
  assert.deepEqual(put(['!ls', '!pwd'], ''), ['!ls', '!pwd']);
  assert.deepEqual(put(['!ls'], '!rm -rf build'), ['!rm -rf build', '!ls']);
  assert.deepEqual(put(['!ls'], '쓰던 글'), ['쓰던 글', '!ls']);
  assert.deepEqual(put(['첫째'], '!ls'), ['!ls', '첫째']);
  assert.deepEqual(put(['첫째', '!ls', '둘째'], ''), ['첫째\n\n둘째', '!ls']);
});

test('연결: 끄기 전에 남기고, 로그인하면 읽고, 로그아웃이면 지우고, 주 창만 입력칸으로 옮김', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const main = read('electron/main.mjs');
  assert.match(main, /await setScope\(base, user\.id\);[^\n]*\n\s*fileKeep\.load\(keyAside\);\n\s*queueKeep\.load\(\);/);
  assert.match(main, /if \(park\) \{ queueKeep\.close\(\); fileKeep\.close\(\); \} else clearUnsent\(\);\n\s*orchestrator\.setUser\(null\)/);
  assert.match(main, /const clearUnsent = \(\) => \{ queueKeep\.clear\(\); fileKeep\.clear\(\); dropUnsent\(\); \};/);
  assert.match(main, /clearUnsent\(\); else \{ queueKeep\.close\(\); fileKeep\.close\(\); \}[^\n]*\n\s*orchestrator\.setUser\(null\)/);
  assert.ok(main.indexOf('queueKeep.hold();') < main.indexOf('orchestrator.stop(); // 도는 AI 작업을 멈춥니다.'));
  assert.match(main, /solo\.chat\(c, routine\.text, null, as\.command, as\.op, null, \{ auto: true \}\)/);
  const app = read('src/App.jsx');
  assert.match(app, /if \(!user\?\.id \|\| config\.windowRoomId \|\| !window\.room\.queueKept\) return undefined;/);
  assert.ok(app.indexOf('returnAiAsks(rows, keyOf);') < app.indexOf('queueKeptDone(rows'), '입력칸에 옮긴 뒤에 지움');
  assert.match(main, /handle\('ai:queueKeptList', \(\) => \{\n\s*if \(!orchestrator\.me \|\| !fileKeep\.ready\) return \[\];\n\s*orchestrator\.askAgain\(queueKeep\.asks\(\)\);/, '보내지 못한 가린 답은 카드로 다시 물음');
  assert.match(main, /queueKeep\.take\(\)\.map\(\(x\) => \(\{ \.\.\.x, files: x\.files\.map\(\(id\) => fileKeep\.get\(id\)\)/, '붙였던 파일도 되살려 함께 넘김');
});

test('끼워 넣어 에이전트가 읽은 지시는 붙인 파일의 보관 사본도 지워요(원래 첨부 폴더에서 읽으니)', () => {
  const dropped = [];
  const q = new QueueKeep({ dir: () => '', seal: (b) => b, open: (b) => b, dropFiles: (ids) => dropped.push(...ids) });
  q.add('solo:c1', { id: 'w1', kind: 'chat', text: '이것도 봐 줘', kept: [{ id: 'f1' }, { id: 'f2' }] });
  q.read('w1');
  assert.deepEqual(dropped, ['f1', 'f2']);
  assert.equal(q.waits('w1'), false);
});
