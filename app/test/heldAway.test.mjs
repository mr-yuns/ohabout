// 보내기를 누르고 바로 다른 대화로 옮겨도 이어서 가는지(파일을 올리는 중 등). 화면 없이 규칙만 돌려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHeldAway } from '../src/lib/heldAway.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { isDraftOf } from '../src/lib/draftKey.js';

const MIN = 60e3;
const KEY = 'draft:s:1:room:5';
const tick = () => new Promise((r) => setImmediate(r));
function desk(t, { connected = true, allowed = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  const memo = createDraftMemo(); const drafts = new Map(); const sent = []; const asked = []; const looked = [];
  const away = createHeldAway({ memo, read: (k) => drafts.get(k) || '', clear: (k) => { drafts.delete(k); memo.save(k, { files: [] }); } });
  away.connect({ connected, post: (job, body, view) => sent.push({ room: job.roomId, body, view }), allowed: async (job, files) => { asked.push(job.roomId); looked.push(files.map((f) => f.id)); return allowed; } });
  const write = (text) => { drafts.set(KEY, text); memo.save(KEY, { files: [] }); };
  const job = (over = {}) => ({ roomId: 5, threadId: null, text: drafts.get(KEY), files: 1, bot: false, offAt: 0, payload: { kind: 'chat', body: drafts.get(KEY), files: [], meta: {} }, ...over });
  return { memo, drafts, sent, asked, looked, away, write, job };
}
const file = { id: 71, name: '회의록.pdf', size: 12, image: false };

test('올리는 중에 보내기를 누르고 다른 대화로 옮겨도 다 오르면 그 대화로 한 번 가고, 초안이 비워짐', async (t) => {
  const d = desk(t); d.write('회의록이에요');
  const up = d.memo.begin(KEY, { uploadId: 'a', name: file.name });
  d.away.leave(KEY, d.job()); await tick();
  assert.equal(d.sent.length, 0, '올리는 중에는 가지 않음');
  d.memo.end(up, [file]); await tick();
  assert.deepEqual(d.sent, [{ room: 5, body: { kind: 'chat', body: '회의록이에요', files: [71], meta: {} }, view: { text: '회의록이에요', files: [file], later: [] } }]);
  assert.equal(d.drafts.has(KEY), false); assert.equal(d.memo.take(KEY), null);
  d.memo.end(d.memo.begin(KEY), [{ ...file, id: 72 }]); await tick();
  assert.equal(d.sent.length, 1, '한 번만');
});

test('줄이는 중인 큰 동영상은 기다리지 않고 보낼 줄에 넘기고, 다른 파일은 다 오를 때까지 기다림', async (t) => {
  const d = desk(t); d.write('현장이에요');
  const fit = { file: { name: 'a.mov' }, size: 30e6 };
  d.memo.begin(KEY, { uploadId: 'v', name: 'a.mov', fit });
  const up = d.memo.begin(KEY, { uploadId: 'a', name: file.name });
  d.away.leave(KEY, d.job({ files: 2 })); await tick();
  assert.equal(d.sent.length, 0, '회의록을 올리는 중');
  d.memo.end(up, [{ ...file, draftOrder: 2 }]); await tick();
  assert.equal(d.sent.length, 1);
  const { body, view } = d.sent[0];
  assert.deepEqual([body.files, view.files.map((f) => f.name), view.later.map((x) => [x.uploadId, x.file.name])], [[71], ['a.mov', '회의록.pdf'], [['v', 'a.mov']]]);
  assert.deepEqual([d.memo.pending(KEY), d.memo.take(KEY), d.drafts.has(KEY)], [0, null, false]);
});

test('올리지 못했거나 그사이 글이 바뀌었으면 가지 않고 글이 그대로 남음', async (t) => {
  const d = desk(t); d.write('회의록이에요');
  d.away.leave(KEY, d.job({ files: 1 }));
  d.memo.end(d.memo.begin(KEY), [], { uploadId: 'a', name: file.name, message: '실패' }); await tick();
  assert.deepEqual([d.sent.length, d.drafts.get(KEY)], [0, '회의록이에요']);
  t.mock.timers.reset();
  const e = desk(t); e.write('첫 글'); const up = e.memo.begin(KEY);
  e.away.leave(KEY, e.job()); e.drafts.set(KEY, '별도 창에서 고친 글'); e.memo.end(up, [file]); await tick();
  assert.deepEqual([e.sent.length, e.drafts.get(KEY)], [0, '별도 창에서 고친 글']);
});

test('다 오르기 전에 돌아오면 그 입력칸이 이어받고, 두 번 가지 않음', async (t) => {
  const d = desk(t); d.write('글'); const up = d.memo.begin(KEY);
  d.away.leave(KEY, d.job({ at: Date.now() - MIN }));
  assert.deepEqual(d.away.back(KEY), { text: '글', bot: false, offAt: 0, at: 1_800_000_000_000 - MIN });
  d.memo.end(up, [file]); await tick();
  assert.equal(d.sent.length, 0); assert.equal(d.away.back(KEY), null);
});

test('봇을 부른 글: 연결되고 이미 허용한 봇이면 가고, 끊긴 채 5분이 지나면 그만둠(잠든 시간 포함)', async (t) => {
  const d = desk(t, { connected: false }); d.write('@하늘봇 봐 줘');
  const bot = () => d.job({ files: 0, bot: true });
  d.away.leave(KEY, bot()); t.mock.timers.tick(4 * MIN); await tick();
  assert.equal(d.asked.length, 0, '끊긴 동안은 묻지도 보내지도 않음');
  d.away.connect({ connected: true }); await tick();
  assert.deepEqual([d.sent.length, d.asked], [1, [5]]);
  d.away.connect({ connected: false }); d.write('@하늘봇 다시'); d.away.leave(KEY, bot());
  t.mock.timers.setTime(Date.now() + 180 * MIN); d.away.connect({ connected: true }); await tick();
  assert.deepEqual([d.sent.length, d.drafts.get(KEY)], [1, '@하늘봇 다시']);
});

test('봇을 부른 글은 옮긴 뒤에도 누른 때부터 30분까지만: 그 뒤에 다 올라도 가지 않고 글이 남음. 일반 글은 그대로 감', async (t) => {
  const d = desk(t);
  for (const bot of [true, false]) {
    d.write('@하늘봇 봐 줘'); const up = d.memo.begin(KEY);
    d.away.leave(KEY, d.job({ bot, at: Date.now() - 20 * MIN })); t.mock.timers.setTime(Date.now() + 10 * MIN);
    d.memo.end(up, [file]); await tick();
    assert.deepEqual([d.sent.length, d.drafts.has(KEY)], bot ? [0, true] : [1, false]);
  }
});

test('처음 부르는 봇·질문·열리지 않은 대화는 옮긴 자리에서 보내지 않고, 5분 안에 돌아오면 이어받음', async (t) => {
  const d = desk(t, { allowed: false }); d.write('@하늘봇 봐 줘');
  d.away.leave(KEY, d.job({ files: 0, bot: true })); await tick();
  assert.equal(d.sent.length, 0);
  assert.equal(d.away.back(KEY)?.text, '@하늘봇 봐 줘');
  d.away.leave(KEY, d.job({ files: 0, payload: null })); t.mock.timers.tick(4 * MIN); await tick();
  assert.equal(d.sent.length, 0); assert.equal(d.away.back(KEY)?.bot, false);
  d.away.leave(KEY, d.job({ files: 0, payload: null })); t.mock.timers.tick(6 * MIN); await tick();
  assert.equal(d.away.back(KEY), null, '오래 지났으면 글만 남음');
});

test('붙인 파일도 허용했는지 함께 봐요: 다 오른 뒤에 그 파일을 넘겨 확인', async (t) => {
  const d = desk(t, { allowed: false }); d.write('@내봇 이 파일 봐 줘');
  const up = d.memo.begin(KEY, { uploadId: 'a', name: file.name });
  d.away.leave(KEY, d.job({ bot: true })); await tick();
  assert.deepEqual(d.looked, []);
  d.memo.end(up, [file]); await tick();
  assert.deepEqual([d.looked, d.sent.length, d.drafts.has(KEY)], [[[71]], 0, true]);
});

test('로그아웃하거나 채널에서 나가면 기다리던 보내기도 사라짐', async (t) => {
  const d = desk(t); d.write('글'); const up = d.memo.begin(KEY);
  d.away.leave(KEY, d.job()); d.away.drop((k) => k === KEY); d.memo.end(up, [file]); await tick();
  assert.equal(d.sent.length, 0);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.equal(app.split('composerMemo.drop(').length + app.split('composerMemo.pause(').length - 1, app.split('heldAway.drop(').length, '입력칸 기억을 비우거나 멈추는 곳마다 함께 비움');
  const composer = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8');
  assert.match(composer, /if \(held\) heldAway\.leave\(draftKey, held\);/);
  assert.match(composer, /setResume\(heldAway\.back\(draftKey\)\);/);
  assert.match(composer, /holdSend\(resume\.bot, resume\.offAt, resume\.at\);/);
});

test('기억을 비운 뒤에 맡겨도, 지금 서버·계정의 글이 아니면 보내지 않고 초안을 지우지 않음(두 번째 겹)', async (t) => {
  let me = { server: 's', id: 1 };
  for (const next of [{ server: 's', id: 2 }, { server: 't', id: 1 }, null]) {
    const d = desk(t); me = { server: 's', id: 1 }; d.away.connect({ mine: (key) => isDraftOf(key, me?.server, me?.id) }); d.write('비밀 회의록');
    d.away.drop(); d.memo.drop(); me = next; d.away.leave(KEY, d.job({ files: 0 })); await tick();
    d.away.connect({ connected: false }); d.away.connect({ connected: true }); await tick();
    assert.deepEqual([d.sent.length, d.drafts.get(KEY), d.away.back(KEY)], [0, '비밀 회의록', null]); t.mock.timers.reset();
  }
  assert.deepEqual([isDraftOf('draft:s:1:5', 's', 1), isDraftOf('draft:s:1:5:t9', 's', 1), isDraftOf('draft:s:12:5', 's', 1), isDraftOf('draft:s:undefined:5', 's', undefined)], [true, true, false, false]);
});

test('기억의 표: 그 입력칸이나 전체를 비우면 앞서 잡은 표는 쓸 수 없고, 다른 방을 비운 것은 상관없음', () => {
  const memo = createDraftMemo(); const mark = memo.mark(KEY);
  memo.save(KEY, { files: [] }); memo.drop((k) => k === 'draft:s:1:room:6'); assert.equal(memo.valid(mark), true);
  memo.listen(KEY, {}); memo.drop((k) => k === KEY); assert.equal(memo.valid(mark), false);
  const again = memo.mark(KEY); memo.drop(); assert.equal(memo.valid(again), false);
});
