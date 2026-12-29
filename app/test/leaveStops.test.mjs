// 채널을 나가거나 삭제하는 Mac 확인 창(components/ExitConfirm.jsx): 이 Mac 에서 끊기는 백그라운드 작업·되풀이의 수를 받은 뒤에 떠요. 폰은 mobile/test/leave-stops.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ ExitConfirm: 'src/components/ExitConfirm.jsx#ExitConfirm', OrgSpaces: 'src/dialogs/Settings.jsx#OrgSpaces' });

async function open(t, rooms, answer, locale = 'ko') {
  const asked = [], done = [], left = [];
  const v = await mac(t, mods, { locale, room: { aiRoomStops: (ids, ai, leave) => { asked.push(ids); left.push(leave); return answer(); }, aiSpaceStops: (id) => { asked.push(`워크스페이스 ${id}`); return answer(); } } });
  await v.open(mods.ExitConfirm, { ...(typeof rooms === 'string' ? { space: Number(rooms) } : { rooms }), title: locale === 'ko' ? '‘기획’에서 나갈까요?' : 'Leave "Plan"?', onClose() {}, onConfirm: async () => { done.push(1); } });
  await v.settle();
  return { ...v, asked, done, left };
}

test('끊기는 것이 있으면 그 수를 말함', async (t) => {
  const v = await open(t, 7, async () => ({ jobs: 1, repeats: 2 }));
  assert.match(v.text(), /나갈까요\?.*백그라운드 작업 1개와 되풀이 2개가 멈춰요\./s);
  assert.deepEqual(v.asked, [[7]]);
});

for (const [locale, line] of [['ko', /나갈까요\?.*하던 일과 백그라운드 작업 1개가 멈춰요\./s], ['en', /Leave "Plan"\?.*The current work and 1 background task will stop\./s]]) {
  test(`답하는 중이면 하던 일도 멈춘다고 말함(${locale})`, async (t) => {
    const v = await open(t, 7, async () => ({ work: true, jobs: 1, repeats: 0 }), locale);
    assert.match(v.text(), line);
    assert.deepEqual(v.left, [true], '떠나는 것이라고 알려 하던 일까지 세게 함');
  });
}

test('여러 채널을 한꺼번에 떠나면 함께 셈(영어)', async (t) => {
  const v = await open(t, [3, 4], async () => ({ jobs: 2, repeats: 0 }), 'en');
  assert.match(v.text(), /2 background tasks will stop\./);
  assert.deepEqual(v.asked, [[3, 4]]);
});

test('워크스페이스째로 떠나면 화면의 목록 없이 Mac 이 셈', async (t) => {
  const v = await open(t, '9', async () => ({ jobs: 3, repeats: 0 }));
  assert.match(v.text(), /백그라운드 작업 3개가 멈춰요\./);
  assert.deepEqual(v.asked, ['워크스페이스 9']);
});

test('세는 데 오래 걸리면 창을 먼저 띄우고, 다 셀 때까지 단추는 처리 중이며 취소는 됨', async (t) => {
  let give;
  const v = await open(t, 7, () => new Promise((r) => { give = r; }));
  await v.run(() => new Promise((r) => { setTimeout(r, 350); }));
  assert.match(v.text(), /나갈까요/);
  const button = (label) => v.all('button').find((b) => b.textContent.includes(label));
  assert.equal(button('나가기').getAttribute('aria-busy'), 'true');
  await v.on(button('나가기'), 'onClick');
  assert.deepEqual(v.done, [], '무엇이 멈추는지 말하기 전에는 나가지 않음');
  assert.ok(!button('취소').disabled);
  give({ jobs: 1, repeats: 0 });
  await v.settle();
  assert.match(v.text(), /백그라운드 작업 1개가 멈춰요\./);
  await v.run(() => new Promise((r) => { setTimeout(r, 450); }));
  await v.on(button('나가기'), 'onClick');
  assert.deepEqual(v.done, [1]);
});

test('수를 받기 전에는 띄우지 않고, 없으면 아무 말 없이 띄움', async (t) => {
  let give;
  const v = await open(t, 7, () => new Promise((r) => { give = r; }));
  assert.doesNotMatch(v.text(), /나갈까요/);
  give({ jobs: 0, repeats: 0 });
  await v.settle();
  assert.match(v.text(), /나갈까요/);
  assert.doesNotMatch(v.text(), /멈춰요/);
});

test('셀 수 없어도 창은 떠요', async (t) => {
  const v = await open(t, 7, async () => { throw new Error('x'); });
  assert.match(v.text(), /나갈까요/);
});

for (const [name, stops, line] of [['하던 일이 있으면 같은 틀로 말함', { work: 1, jobs: 2, repeats: 1 }, /일하는 중인 작업 1개와 백그라운드 작업 2개, 되풀이 1개가 멈춰요\./], ['없으면 그대로', { work: 0, jobs: 0, repeats: 0 }, null]]) {
  test(`보내는 자료를 모두 철회할 때: ${name}`, async (t) => {
    const v = await mac(t, mods, { room: { aiConsentStops: async () => stops } });
    await v.open(mods.ExitConfirm, { consent: true, title: '모두 철회할까요?', onClose() {}, onConfirm() {} });
    await v.settle();
    assert.match(v.text(), /모두 철회할까요\?/);
    if (line) assert.match(v.text(), line); else assert.doesNotMatch(v.text(), /멈춰요/);
    assert.match(readFileSync(new URL('../src/components/BotConsentSettings.jsx', import.meta.url), 'utf8'), /<ExitConfirm consent title=/);
  });
}

test('떠날 채널이 없으면 묻지도 않음', async (t) => {
  const v = await open(t, [], async () => ({ jobs: 9, repeats: 0 }));
  assert.match(v.text(), /나갈까요/);
  assert.deepEqual(v.asked, []);
});

test('설정의 회사 워크스페이스에서 삭제할 때도, 채널이 늘어 다시 물을 때도 끊기는 것을 말함', async (t) => {
  const asked = [], sent = [];
  const v = await mac(t, mods, { room: {
    aiSpaceStops: async (id) => { asked.push(id); return { jobs: 2, repeats: 1 }; },
    api: async (method, path, body) => {
      if (method === 'GET') return { spaces: [{ id: 9, name: '기획실', memberCount: 2, roomCount: 3, admins: [] }] };
      sent.push(body);
      if (body.rooms !== undefined) throw Object.assign(new Error('채널이 4개 있어요.'), { code: 'has_rooms' });
      return {};
    },
  } });
  await v.open(mods.OrgSpaces, { onToast() {} });
  await v.settle();
  const last = () => v.all('button').filter((b) => b.textContent.includes('삭제')).at(-1);
  await v.on(last(), 'onClick');
  await v.settle();
  assert.match(v.text(), /백그라운드 작업 2개와 되풀이 1개가 멈춰요\./);
  assert.deepEqual(asked, [9]);
  await v.run(() => new Promise((r) => { setTimeout(r, 450); }));
  await v.on(last(), 'onClick');
  await v.settle();
  assert.match(v.text(), /채널이 4개 있어요\..*백그라운드 작업 2개와 되풀이 1개가 멈춰요\./s);
  assert.equal(sent.length, 1);
});
