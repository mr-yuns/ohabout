// 폰 봇 화면의 설정 제안 카드(Mac 봇 대화의 카드와 같은 카드·같은 확인, 2027-01-02 소유자 결정): 누르면 Mac 에 적용을 부탁하고(svcBots.applySetup),
// 승인 방식을 넓히는 제안은 Mac 과 같은 확인을 받아요. 폰에서 적용할 수 없는 제안은 Mac 이 빼고 수만 알려 줘요. 시험 도구는 실제 화면(SvcBotChat)을 그려 누르고 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';
import { ko } from './support/dict.mjs';

const { SvcBotChat } = await load('ui/SvcBots.jsx');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', platform: 'claude', model: '', effort: '', permission: 'ask', places: 0, live: [], last: null };
const at = (min) => new Date(Date.parse('2026-12-24T03:00:00Z') + min * 60e3).toISOString();
const run = (id, setups) => ({ id, kind: 'chat', state: 'done', createdAt: at(id), startedAt: at(id), endedAt: at(id + 0.5), summary: { text: `답 ${id}`, ask: `글 ${id}`, setups } });

function bench(setups, { after = null, confirm = false } = {}) {
  const calls = [];
  let now = setups;
  const remote = {
    mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    svcBots: {
      newId: () => 'n1',
      open: async () => { calls.push(['open']); return { bot: BOT, runs: [run(8, now)], active: [], triggers: [], more: false }; },
      applySetup: async (...a) => { calls.push(['applySetup', ...a]); if (confirm && !a[3]) throw Object.assign(new Error('x'), { code: 'need_confirm' }); if (after) now = after; return { applied: a[2], same: [] }; },
    },
  };
  return { calls, applied: () => calls.filter((c) => c[0] === 'applySetup'), room: quietRoom({ remote, serverUrl: 'https://a.example', user: { id: 7 } }) };
}
const open = async (t, b) => {
  const kept = new Map(); // 끝난 표시는 이 기기에(Mac 카드와 같음)
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
  t.after(() => { delete globalThis.localStorage; });
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  return page;
};

test('제안 하나: Mac 과 같은 카드로 보이고, [켜기]를 누르면 Mac 에 적용을 부탁한 뒤 "켰어요" 줄로 바뀌어요', async (t) => {
  const b = bench([{ i: 0, s: { type: 'mention' }, st: 'open' }], { after: [{ i: 0, s: { type: 'mention' }, st: 'same' }] });
  const page = await open(t, b);
  assert.ok(page.text().includes('규칙 켜기') && page.text().includes('@말벗'), '꼬리표와 제목(Mac setupCard)');
  assert.ok(!page.text().includes('Mac에서 볼 수 있어요'));
  await page.press('켜기');
  assert.deepEqual(b.applied(), [['applySetup', 1, 8, [0], false]]);
  assert.ok(page.text().includes('켰어요 · '), '끝난 줄');
  assert.equal(page.button('켜기'), null);
});

test('승인 방식을 넓히는 제안: Mac 과 같은 확인을 받고, 확인한 것만 넓혀 달라고 해요', async (t) => {
  const b = bench([{ i: 0, s: { type: 'permission', permission: 'bypass' }, st: 'open' }]);
  const page = await open(t, b);
  await page.press('바꾸기');
  assert.deepEqual(b.applied(), [], '확인 전에는 보내지 않아요');
  assert.ok(page.text().includes('승인 방식을 ‘묻지 않기’로 바꿀까요?'));
  await page.on(page.all('button').filter((x) => x.textContent === '바꾸기').at(-1), 'onClick'); // 확인 창의 [바꾸기]
  assert.deepEqual(b.applied(), [['applySetup', 1, 8, [0], true]]);
});

test('제안 여럿: 한 카드에 모아 [모두 켜기], 넓히는 승인 방식은 처음에 꺼 두고 고른 것만 보내요', async (t) => {
  const b = bench([{ i: 0, s: { type: 'mention' }, st: 'open' }, { i: 1, s: { type: 'permission', permission: 'auto' }, st: 'open' }, { i: 2, s: { type: 'place', room: 5 }, st: 'open' }]);
  const page = await open(t, b);
  assert.ok(page.text().includes('이렇게 해 둘까요?'));
  assert.ok(page.button('2개 켜기'), '넓히는 줄은 꺼 둔 채');
  await page.press('2개 켜기');
  assert.deepEqual(b.applied(), [['applySetup', 1, 8, [0, 2], false]]);
});

test('폰에서 적용할 수 없는 제안(연결·웹훅 등)도 같은 카드로 내용을 보이고, 켜는 단추 대신 Mac 에서 한다고만(WP10)', async (t) => {
  const b = bench([{ i: 0, s: { type: 'webhook', preset: 'github', action: 'ai' }, st: 'mac' }, { i: 1, s: { type: 'mention' }, st: 'same' }, { i: 2, s: { type: 'connect', provider: 'github', repos: ['o/r'] }, st: 'mac' }]);
  const page = await open(t, b);
  assert.ok(!page.text().includes('Mac에서 볼 수 있어요'), '수만 알리지 않아요');
  assert.equal(page.all('.svc-setup:not(.ended)').length, 2, '웹훅·연결 제안 카드');
  assert.equal(page.text().split('Mac에서 할 수 있어요').length - 1, 2);
  assert.ok(page.text().includes('웹훅'), '카드 꼬리표·내용이 보여요');
  assert.equal(page.button('만들기'), null);
  assert.equal(page.button('나중에'), null);
  assert.ok(page.all('.svc-setup-done').length === 1, '다른 기기에서 먼저 켠 제안은 ✓ 줄');
});

test('옛 Mac 이 수만 주면 지금처럼 수만 알려요', async (t) => {
  const page = await open(t, bench(2));
  assert.ok(page.text().includes('설정 제안 2개 · Mac에서 볼 수 있어요'));
  assert.equal(page.all('.svc-setup').length, 0);
});

test('[나중에]는 이 기기에 남기고 Mac 에 보내지 않아요', async (t) => {
  const b = bench([{ i: 0, s: { type: 'place', room: 5 }, st: 'open' }]);
  const page = await open(t, b);
  await page.press('나중에');
  assert.deepEqual(b.applied(), []);
  assert.ok(page.text().includes('나중에 하기로 했어요'));
});

test('폰이 아는 승인 방식이 지난 값이라 Mac 이 확인을 되물으면(need_confirm), 같은 확인 창을 열고 확인하면 다시 보내요', async (t) => {
  const b = bench([{ i: 0, s: { type: 'permission', permission: 'auto' }, st: 'open' }], { confirm: true }); // 폰은 지금 값을 auto 로 알지 않아 바로 보내요
  BOT.permission = 'auto';
  t.after(() => { BOT.permission = 'ask'; });
  const page = await open(t, b);
  await page.press('바꾸기');
  assert.deepEqual(b.applied(), [['applySetup', 1, 8, [0], false]]);
  assert.ok(page.text().includes(ko('bots.st.widen.auto').split('?')[0]), page.text());
  assert.equal(page.all('[role="alert"]').length, 0, '실패 글 없이');
  await page.on(page.all('button').filter((x) => x.textContent === '바꾸기').at(-1), 'onClick');
  assert.deepEqual(b.applied(), [['applySetup', 1, 8, [0], false], ['applySetup', 1, 8, [0], true]]);
});

test('모은 카드도 같아요: 되물으면 확인 창을 열고 넓히는 것까지 다시 보내요', async (t) => {
  BOT.permission = 'auto';
  t.after(() => { BOT.permission = 'ask'; });
  const b = bench([{ i: 0, s: { type: 'mention' }, st: 'open' }, { i: 1, s: { type: 'permission', permission: 'auto' }, st: 'open' }], { confirm: true });
  const page = await open(t, b);
  await page.press('모두 켜기');
  await page.on(page.all('button').filter((x) => x.textContent === '바꾸기').at(-1), 'onClick');
  assert.deepEqual(b.applied(), [['applySetup', 1, 8, [0, 1], false], ['applySetup', 1, 8, [0, 1], true]]);
});
