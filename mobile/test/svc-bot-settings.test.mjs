// 폰 봇 화면의 WP10(2027-01-02 소유자 결정 "서비스 봇은 Mac 과 폰이 같게"): 봇 설정·자동 실행 켜고 끄기·기억 보기, 입력칸의 칩(결과 올릴 곳·승인 방식·일할 AI),
// 빈 대화의 시작 제안, 원본에 보낸 답과 [다시 보내기], 결과를 올린 채널 글, 둘러보기 제안의 [넘기기]·[시키기], [일할 AI 정하기].
// 바꾸는 것은 모두 내 Mac 에 부탁해요(remote.svcBots.*). 그것을 모르는 옛 Mac(info.svcEdit 없음)에는 보이지 않아요. 시험 도구는 실제 화면(SvcBotChat)을 그려 누르고 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { SvcBotChat, forgetSvcBots } = await load('ui/SvcBots.jsx');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', platform: 'claude', model: '', effort: '', permission: 'ask', whoCanAsk: 'me', rooms: [5], places: 1, replyConfirm: true, mention: true, purpose: '배포를 도와요', live: [], last: null };
const at = (min) => new Date(Date.now() - 60 * 60e3 + min * 60e3).toISOString();
const run = (id, o = {}) => ({ id, kind: 'chat', state: 'done', createdAt: at(id), startedAt: at(id), endedAt: at(id + 0.5), summary: { text: `답 ${id}`, ask: `글 ${id}` }, ...o });

function bench(runs = [], { edit = true, bot = {}, triggers = [], memory = null } = {}) {
  const calls = [];
  const remote = {
    mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    info: async () => ({ svcRetry: true, ...(edit ? { svcEdit: true } : {}), ais: [{ id: 'claude', connected: true, available: true, choices: [{ id: 'opus', name: 'Opus' }] }, { id: 'codex', connected: true, available: true, choices: [] }] }),
    svcBots: {
      newId: () => 'n1',
      open: async () => ({ bot: { ...BOT, ...bot }, runs, active: [], triggers, more: false }),
      runLog: async () => ({ stepCodes: [] }),
      ask: async (...a) => { calls.push(['ask', ...a]); return { runId: null }; },
      settings: async (...a) => { calls.push(['settings', ...a]); return { bot: { ...BOT, ...bot, ...a[1] } }; },
      trigger: async (...a) => { calls.push(['trigger', ...a]); return { ok: true }; },
      suggest: async (...a) => { calls.push(['suggest', ...a]); return { ok: true }; },
      resendReply: async (...a) => { calls.push(['resendReply', ...a]); return { ok: true }; },
      memory: async (...a) => { calls.push(['memory', ...a]); return memory || { soul: { text: '존댓말로 답해요' }, memory: { text: '금요일엔 배포하지 않아요', cut: 9000 }, exists: true, review: false, lost: false }; },
    },
  };
  const api = async (method, path) => (path.startsWith('/api/rooms/5') ? { room: { id: 5 }, members: [{ userId: 7, name: '나' }, { userId: 8, name: '이도윤' }] } : {});
  return { calls, of: (op) => calls.filter((c) => c[0] === op), room: quietRoom({ remote, api, serverUrl: 'https://a.example', user: { id: 7, features: {} } }) };
}
const open = async (t, b, extra = {}) => {
  forgetSvcBots();
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, rooms: [{ id: 5, title: '배포 준비' }], toast() {}, onBack() {}, ...extra });
  return page;
};
/** 고르기 줄(Choice)·스위치(Switch)를 글로 찾아 바꿔요 */
const wait = (page, ms = 450) => page.run(() => new Promise((r) => setTimeout(r, ms))); // 닫히는 시트가 끝날 때까지
const inputOf = (page, sel, label) => page.all(sel).find((el) => el.closest('label')?.textContent.includes(label));
const choose = async (page, label) => { const el = inputOf(page, 'input.choice', label); assert.ok(el, label); await page.on(el, 'onChange'); };
const flip = async (page, label, on) => { const el = inputOf(page, 'input[role="switch"]', label); assert.ok(el, label); el.checked = on; await page.on(el, 'onChange'); };

test('옛 Mac(info.svcEdit 없음): 설정 메뉴·입력칸 칩·둘러보기 제안 줄이 없어요', async (t) => {
  const page = await open(t, bench([run(1)], { edit: false }));
  await page.press('더 보기');
  assert.equal(page.button('설정'), null);
  assert.equal(page.all('.ai-meter').length, 0);
  assert.equal(page.all('.ai-chip').length, 0);
});

test('승인 방식: 좁히는 것은 바로, 넓히는 것은 Mac 과 같은 글로 묻고 확인하면 widen 으로 부탁해요', async (t) => {
  const b = bench([run(1)]);
  const page = await open(t, b);
  await page.press(/^승인 방식, /);
  await choose(page, '파일 수정은 묻지 않기');
  assert.deepEqual(b.of('settings'), [['settings', 1, { permission: 'acceptEdits' }, false]]);
  await choose(page, '알아서 판단');
  assert.ok(page.text().includes('승인 방식을 ‘알아서 판단’으로 바꿀까요?'));
  assert.equal(b.of('settings').length, 1, '묻기 전에는 보내지 않아요');
  await page.press('바꾸기');
  assert.deepEqual(b.of('settings').at(-1), ['settings', 1, { permission: 'auto' }, true]);
});

test('결과 올릴 곳: 봇을 둔 채널을 고르면 그 일만 거기에 올려요(Mac TargetChip), 고르지 않으면 봇 화면에만', async (t) => {
  const b = bench([run(1)]);
  const page = await open(t, b);
  assert.ok(page.button(/^결과 올릴 곳, 봇 화면에만$/));
  await page.press(/^결과 올릴 곳, /);
  await choose(page, '배포 준비');
  assert.ok(page.button(/^결과 올릴 곳, 배포 준비$/));
  await page.type('textarea.composer-input', '배포해 줘');
  await page.press('보내기');
  assert.deepEqual(b.of('ask'), [['ask', 1, '배포해 줘', 'n1', 5]]);
});

test('빈 대화: Mac 과 같은 시작 제안을 누르면 그 글로 시켜요', async (t) => {
  const b = bench([]);
  const page = await open(t, b);
  assert.ok(page.text().includes('무슨 일을 맡길까요?'));
  await page.press('평일 아침 9시에 어제 바뀐 것을 요약해서 채널에 올려 줘');
  assert.deepEqual(b.of('ask').map((c) => c[2]), ['평일 아침 9시에 어제 바뀐 것을 요약해서 채널에 올려 줘']);
});

test('원본에 보내지 못한 답: 그 줄과 [다시 보내기](실행 Mac 에서만), 결과를 올린 채널 글로 가는 줄', async (t) => {
  const b = bench([run(1, { kind: 'webhook', roomId: 5, extReply: 'failed', ext: { provider: 'github', label: 'o/r#1' }, summary: { text: '고쳤어요', resultMessageId: 77 } })]);
  const opened = [];
  const page = await open(t, b, { onOpenRoom: (...a) => opened.push(a) });
  await page.press('다시 보내기');
  assert.deepEqual(b.of('resendReply'), [['resendReply', 1, 1]]);
  await page.press(/게시된 메시지 보기/);
  assert.deepEqual(opened, [[5, { focusId: 77 }]]);
});

test('둘러보기 제안: 확인할 것에 [넘기기]·[시키기], 누르면 Mac 에 부탁해요(Mac 봇 홈과 같은 수)', async (t) => {
  const b = bench([run(1, { kind: 'lookaround', summary: { text: '', look: { n: 1, checked: [], suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터' }] } } })]);
  const page = await open(t, b);
  await page.press(/^확인할 것 1개/);
  await page.press('시키기');
  assert.deepEqual(b.of('suggest'), [['suggest', 1, 1, 0, 'asked']]);
  await wait(page);
});

test('일할 AI 가 없어 하지 못한 마지막 일: [일할 AI 정하기]로 고르면 Mac 에 부탁해요', async (t) => {
  const b = bench([run(1, { state: 'failed', error: 'no_platform', summary: null })], { bot: { platform: '' } });
  const page = await open(t, b);
  await page.press('일할 AI 정하기');
  await page.press(/^Codex/);
  assert.deepEqual(b.of('settings'), [['settings', 1, { platform: 'codex' }, false]]);
});

test('설정 시트: @부르기·둘러보기를 켜고 끄고(없으면 Mac 이 만들어요), 부를 수 있는 사람을 넓히면 사람 수로 묻고, 기억은 읽기만', async (t) => {
  const b = bench([run(1)], { triggers: [{ id: 30, kind: 'mention', state: 'on' }] });
  const page = await open(t, b);
  await page.press('더 보기');
  await page.press('설정');
  await flip(page, '@말벗', false);
  assert.deepEqual(b.of('trigger').at(-1), ['trigger', 1, { kind: 'mention' }, false]);
  await flip(page, '할 일을 스스로 찾아 제안하기', true);
  assert.deepEqual(b.of('trigger').at(-1), ['trigger', 1, { kind: 'lookaround' }, true]);
  await choose(page, '봇이 있는 채널의 사람들');
  assert.ok(page.text().includes('이 봇이 있는 채널의 1명이 봇을 부르게 할까요?'), '나와 봇을 뺀 사람 수');
  await page.press('바꾸기');
  assert.deepEqual(b.of('settings').at(-1), ['settings', 1, { whoCanAsk: 'room' }, true]);
  await page.press(/^성격과 기억/);
  assert.deepEqual(b.of('memory'), [['memory', 1]]);
  assert.ok(page.text().includes('존댓말로 답해요') && page.text().includes('금요일엔 배포하지 않아요'));
  assert.ok(page.text().includes('앞부분만 보여요. 전체는 Mac에서 볼 수 있어요.'));
});

test('설정 시트: 영어 이름은 Mac 과 같은 규칙으로 보고, 틀리면 보내지 않고 칸 아래에서 말해요. 비운 이름은 저장하지 않아요', async (t) => {
  const b = bench([run(1)], { bot: { handle: 'malbeot' } });
  const page = await open(t, b);
  await page.press('더 보기');
  await page.press('설정');
  const handle = page.all('input').find((el) => el.closest('label')?.textContent.includes('영어 이름'));
  await page.type(handle, 'A!');
  await page.on(handle, 'onBlur');
  assert.ok(page.text().includes('영문 소문자·숫자·-로 3~30자예요.'));
  assert.equal(b.of('settings').length, 0);
  await page.type(handle, 'ci-guard');
  await page.on(handle, 'onBlur');
  assert.deepEqual(b.of('settings'), [['settings', 1, { handle: 'ci-guard' }, false]]);
  const name = page.all('input').find((el) => el.closest('label')?.textContent.startsWith('이름'));
  await page.type(name, '  ');
  await page.on(name, 'onBlur');
  assert.equal(b.of('settings').length, 1);
});

test('이 Mac 이 확인하지 못한 설정(locked): 잠근 칸(하는 일·승인 방식·일할 AI)은 바꾸지 않아요', async (t) => {
  const b = bench([run(1)], { bot: { locked: true } });
  const page = await open(t, b);
  await page.press(/^승인 방식, /);
  const el = inputOf(page, 'input.choice', '파일 수정은 묻지 않기');
  assert.equal(page.propsOf(el).disabled, true);
});
