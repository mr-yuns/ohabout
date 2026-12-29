// 만든 채널의 링크·봇 지침을 이어서 저장하기(D-24, ui/roomExtras.js): 남이 쓴 칸은 덮어쓰지 않고, 저장하지 못한 값은 잠가 두었다가 다시 열 때 이어서 하고,
// 정말 저장할 수 없을 때만 어느 채널인지 알려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '@core/i18n/index.mjs';
import { DraftStore } from '../src/bridge/draftStore.js';
import { addExtras, resumeExtras, saveExtras } from '../src/ui/roomExtras.js';
import { memoryBackends } from './support/fakes.mjs';

const ko = createI18n('ko').t;
const KEY = new Uint8Array(32).fill(7);
const LINK = 'https://example.com/a';
const EX = { title: '주문 개선', link: LINK, aiGuide: '지침' };
const NOW = [0, 0, 0];
const fail = (code, status) => Object.assign(new Error(code), { code, ...(status ? { status } : {}) });
const settled = () => new Promise((r) => setTimeout(r, 20));

// 폰 하나: 기기 저장소와 서버의 채널은 앱을 껐다 켜도 그대로이고, start() 가 앱을 새로 켠 것
function phone(server = {}) {
  const row = { id: 5, title: '주문 개선', link: '', aiGuide: '', ...server };
  const backend = memoryBackends().open('trust');
  const p = { row, down: false, patches: [], refuse: null, get: null };
  p.rows = async () => (await backend.entries()).filter(([k]) => k.startsWith('draft:'));
  p.start = async () => {
    const drafts = new DraftStore({ backend, key: KEY, userId: 1 });
    await drafts.open();
    const said = [], opened = [];
    const room = { epoch: 1, user: { id: 1 }, drafts, api: async (m, path, b) => {
      if (p.down) throw fail('offline');
      if (m === 'GET') { if (p.get) throw p.get; return { room: { ...row } }; }
      p.patches.push(b);
      if (p.refuse) throw p.refuse;
      Object.assign(row, b);
      return { room: { ...row } };
    } };
    return { room, said, opened, toast: (text, tone, o) => said.push({ text, tone, ...o }), openRoom: (id) => opened.push(id) };
  };
  return p;
}
const quit = (c) => { c.room.epoch += 1; return c.room.drafts.stop(); }; // 앱이 꺼짐(또는 다른 계정으로 바꿈)

test('한 번 끊겨도 뒤에서 다시 저장하고, 되면 말하지 않으며 적어 둔 값을 지움', async () => {
  const p = phone();
  const c = await p.start();
  await saveExtras(c, 5, EX, fail('offline'), NOW);
  assert.deepEqual(p.patches, [{ link: LINK, aiGuide: '지침' }]);
  assert.deepEqual(c.said, []);
  await c.room.drafts.writing;
  assert.equal((await p.rows()).length, 0);
});

test('이 폰이 아직 열 수 없는 남의 지침은 덮어쓰지 않고, 비어 있는 링크만 저장함. 열리면 다시 봄', async () => {
  const p = phone({ aiGuideLocked: 'waiting' });
  const c = await p.start();
  await saveExtras(c, 5, EX, fail('offline'), NOW);
  assert.deepEqual(p.patches, [{ link: LINK }]);
  assert.deepEqual(c.said, [], '아직 저장할 수 없다고 정해진 것이 아님');
  // 열렸더니 다른 사람의 지침: 그대로 두고 알려요
  delete p.row.aiGuideLocked;
  Object.assign(p.row, { aiGuide: '다른 사람의 지침', aiGuideBy: 2 });
  await resumeExtras(c, NOW);
  assert.equal(p.patches.length, 1);
  assert.equal(p.row.aiGuide, '다른 사람의 지침');
  assert.deepEqual(c.said.map((x) => x.text), [ko('mobile.people.createPartial', { title: '주문 개선' })]);
  await c.room.drafts.writing;
  assert.equal((await p.rows()).length, 0);
});

test('링크도 같음: 열 수 없는 링크는 건드리지 않음', async () => {
  const p = phone({ linkLocked: 'failed' });
  const c = await p.start();
  await saveExtras(c, 5, { ...EX, aiGuide: '' }, fail('offline'), NOW);
  assert.deepEqual(p.patches, []);
});

test('이미 같은 값이 저장됐거나(답만 잃음) 그사이 내가 다시 쓴 칸이면 조용히 끝남', async () => {
  for (const now of [{ link: LINK, aiGuide: '지침', linkBy: 1, aiGuideBy: 1 }, { link: 'https://example.com/b', aiGuide: '고친 지침', linkBy: 1, aiGuideBy: 1 }]) {
    const p = phone(now);
    const c = await p.start();
    await saveExtras(c, 5, EX, fail('timeout'), NOW);
    assert.deepEqual([p.patches, c.said], [[], []]);
  }
});

test('끊긴 채 앱을 닫아도 잠가 둔 값이 남고, 다시 열면 이어서 저장함', async () => {
  const p = phone();
  p.down = true;
  const one = await p.start();
  await addExtras(one, 5, EX);
  await quit(one);
  const rows = await p.rows();
  assert.deepEqual(rows.map(([k]) => k), ['draft:extras:5']);
  assert.ok(!Buffer.from(rows[0][1]).toString('utf8').includes('example.com'), '잠긴 채로만');
  p.down = false;
  const two = await p.start();
  await resumeExtras(two, NOW);
  assert.deepEqual(p.patches, [{ link: LINK, aiGuide: '지침' }]);
  assert.deepEqual(two.said, []);
  await two.room.drafts.writing;
  assert.equal((await p.rows()).length, 0);
  const three = await p.start();
  await resumeExtras(three, NOW);
  assert.equal(p.patches.length, 1, '저장한 값은 다시 보내지 않음');
});

test('계속 끊겨 있으면 말없이 남겨 두고, 다시 연결되면 이어서 저장함', async () => {
  const p = phone();
  p.down = true;
  const c = await p.start();
  await saveExtras(c, 5, EX, fail('offline'), NOW);
  assert.deepEqual(c.said, []);
  p.down = false;
  await Promise.all([resumeExtras(c, NOW), resumeExtras(c, NOW)]);
  assert.equal(p.patches.length, 1, '두 번 불러도 한 번만 저장');
});

test('바뀐 것이 없으면 다시 적지 않음: 끝내 저장할 수 없는 값은 처음 적은 때부터 30일 뒤에 지워짐', async () => {
  const p = phone({ aiGuideLocked: 'waiting' });
  const one = await p.start();
  await saveExtras(one, 5, EX, fail('offline'), NOW); // 링크만 저장되고 열 수 없는 지침이 남음
  await one.room.drafts.writing;
  const kept = await p.rows();
  assert.equal(kept.length, 1);
  await resumeExtras(one, NOW);
  await quit(one);
  const two = await p.start();
  await resumeExtras(two, NOW);
  await two.room.drafts.writing;
  assert.deepEqual(await p.rows(), kept);
  assert.deepEqual([p.patches, two.said], [[{ link: LINK }], []]);
});

test('로그인이 끝나 막힌 것(401)은 거절이 아님: 알리지 않고 남겨 두었다가 이어서 저장함', async () => {
  const p = phone();
  p.refuse = fail('unauthorized', 401);
  const c = await p.start();
  await saveExtras(c, 5, EX, p.refuse, NOW);
  assert.deepEqual(c.said, []);
  p.refuse = null;
  await resumeExtras(c, NOW);
  assert.deepEqual([p.row.link, p.row.aiGuide, c.said], [LINK, '지침', []]);
});

test('서버가 값을 거절하면 채널 이름과 [열기]로 알리고 지움', async () => {
  const p = phone();
  p.refuse = fail('bad_link', 400);
  const c = await p.start();
  await addExtras(c, 5, EX);
  await settled();
  assert.equal(p.patches.length, 1);
  assert.deepEqual(c.said.map(({ text, tone, action }) => [text, tone, action.label]), [['‘주문 개선’ 채널의 링크나 봇 지침을 저장하지 못했어요.', 'bad', '열기']]);
  c.said[0].action.onClick();
  assert.deepEqual(c.opened, [5]);
  await c.room.drafts.writing;
  assert.equal((await p.rows()).length, 0);
});

test('나간 채널·지운 채널이면 조용히 지우고, 다른 계정으로 바꾸면 그 계정으로 보내지 않음', async () => {
  const p = phone();
  p.get = fail('no_room', 404);
  const c = await p.start();
  await saveExtras(c, 5, EX, fail('offline'), NOW);
  assert.deepEqual([p.patches, c.said], [[], []]);
  await c.room.drafts.writing;
  assert.equal((await p.rows()).length, 0);

  const left = phone();
  const d = await left.start();
  const going = saveExtras(d, 5, EX, fail('offline'), [5]);
  d.room.drafts.dropRoom(5);
  await going;
  assert.deepEqual(left.patches, []);

  const other = phone();
  const e = await other.start();
  const run = saveExtras(e, 5, EX, fail('offline'), [5]);
  await quit(e);
  await run;
  assert.deepEqual([other.patches, (await other.rows()).length], [[], 1]);
});
