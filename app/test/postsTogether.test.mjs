// 봇을 부를 때 [보내기] 한 번으로 내 요청과 그 대화에서 내가 쓴 글을 함께 허용해요(S2B-03, 2026-12-27 소유자 결정 D-53). 화면이 쓰는 길(useBotConsent 의 묻는 창)을 그리고 눌러 봐요.
// 서버의 저장 규칙은 server/test/aiConsent.test.js, 폰은 mobile/test/posts-together.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { consentStore } from './support/consentStore.mjs';
import { requireGrants, separateGrants } from '../src/lib/botConsent.js';

const UI = await bundle({ useBotConsent: ['components/BotConsent.jsx', 'useBotConsent'], Rooms: ['components/BotConsent.jsx', 'ConsentRooms'], Settings: ['components/BotConsentSettings.jsx', 'default'] });
const ROOMS = [{ id: 8, title: '점심방', spaceId: 1, joined: true }, { id: 10, title: '배포', spaceId: 1, joined: true }, { id: 9, title: '김하늘', spaceId: 1, joined: true, dm: { userId: 2 } }];
const spaces = [{ id: 1, name: '가나다 팀' }];
const g = (scope, target = { roomId: 8 }) => ({ provider: 'claude', scope, version: 1, ...target });
const FILE = { id: 'f1', name: '배포 순서.md', size: 900 };
const FILES = { provider: 'claude', scope: 'files', roomId: null, version: 1 };
const members = [{ userId: 1, name: '나', ai: 'claude' }, { userId: 2, name: '김하늘', ai: 'claude' }];

/** 채널에서 봇을 부르는 화면. call() 은 묻는 창이 닫힐 때까지 기다리는 약속 { sent } */
async function open(t, net) {
  const ui = await screen(t, { api: net.api });
  let consent;
  const Page = () => { consent = UI.useBotConsent('me', ROOMS, 1); return consent.dialog || null; };
  await ui.show(() => ui.React.createElement(UI.Rooms.Provider, { value: { rooms: ROOMS, spaces, spaceId: 1 } }, ui.React.createElement(Page)), {});
  // 답은 보낼 meta 예요. how 없이 묻는 자리(다시 부르기)는 보내는지만 봐요
  const run = async (job) => { const out = {}; await ui.act(async () => { job().then((ok) => { out.sent = ok; }, (e) => { out.error = e; }); }); await ui.settle(); return out; };
  return { ...ui,
    call: (roomId = 8) => run(async () => !!await consent.channel({ roomId, meta: { aiMentions: [2] }, members })),
    mine: (files = [FILE]) => run(async () => !!await consent.channel({ roomId: 8, meta: { aiMentions: [1] }, files, members, userId: 1 })), // 파일을 붙여 내 봇을 부름
    post: (meta, o = {}, how = 'send') => run(() => consent.channel({ roomId: 8, meta, members, userId: 1, ...o }, how)), // 입력칸의 [보내기]·고친 글의 [저장]: 답은 보낼 meta
    file: () => ui.all((n) => n.attrs.role === 'switch' && n.attrs['aria-label'] === '첨부한 파일')[0],
    summary: () => run(() => consent.summary('claude', 8)),
    work: (grants) => run(() => consent.work(grants)),
    rows: () => ui.all((n) => n.tagName === 'DD').map((n) => n.textContent) };
}

test('처음 부를 때 [보내기] 한 번으로 요청과 내가 쓴 글을 함께 허용하고, 무엇을 보내고 언제 쓰는지 적어요', async (t) => {
  const net = consentStore();
  const ui = await open(t, net);
  const out = await ui.call();
  assert.match(ui.text(), /Claude Code · Anthropic에 봇 요청과 내가 쓴 글을 보낼까요\?/);
  assert.deepEqual(ui.rows(), ['내 요청, 이 채널에서 내가 쓴 글(지난 글 포함)과 내 봇의 답, 동의한 사람의 관련 글', '점심방에서 나와 동료가 봇을 부르거나 에이전트에게 물을 때, 놓친 내용을 요약할 때']);
  assert.match(ui.text(), /설정에서 언제든 철회할 수 있지만/);
  await ui.press('보내기');
  assert.equal(out.sent, true);
  assert.deepEqual(net.puts, [{ changes: [{ ...g('bot'), allowed: true }, { ...g('context'), allowed: true }] }]);
  assert.equal((await ui.call()).sent, true, '다음부터 묻지 않음');
  assert.equal((await ui.summary()).sent, true, '요약도 같은 허용');
  assert.equal(net.puts.length, 1);
  await ui.hide();
});

test('[보내지 않기]와 ✕ 는 아무것도 저장하지 않고 보내지 않아요', async (t) => {
  const net = consentStore();
  const ui = await open(t, net);
  for (const answer of ['보내지 않기', '닫기']) {
    const out = await ui.call();
    await ui.press(answer);
    assert.equal(out.sent, false, answer);
  }
  assert.deepEqual(net.puts, []);
  await ui.hide();
});

test('워크스페이스 전체를 고르면 둘 다 전체로 저장하고, 적은 곳도 함께 바뀌어요. 다이렉트 메시지는 그 대화만', async (t) => {
  const net = consentStore({ rooms: { 1: [8] } });
  const ui = await open(t, net);
  const out = await ui.call();
  await ui.press('가나다 팀 전체');
  assert.match(ui.rows()[0], /모든 채널에서 내가 쓴 글/);
  assert.match(ui.rows()[1], /^가나다 팀에서/);
  await ui.press('보내기');
  assert.equal(out.sent, true);
  assert.deepEqual(net.puts, [{ changes: ['bot', 'context'].map((scope) => ({ ...g(scope, { spaceId: 1 }), allowed: true })) }]);
  const dm = await ui.call(9);
  assert.match(ui.rows()[0], /이 다이렉트 메시지에서 내가 쓴 글/);
  assert.ok(!ui.button('가나다 팀 전체'));
  await ui.press('보내기');
  assert.equal(dm.sent, true);
  assert.deepEqual(net.puts[1].changes.map((x) => [x.scope, x.roomId]), [['bot', 9], ['context', 9]]);
  await ui.hide();
});

test('예전 판에서 부르기만 허용한 사람에게는 내 글만 한 번 물어요. 내 요청만 보내도 보내지고, 다시 묻지 않아요', async (t) => {
  for (const [answer, change] of [['함께 보내기', true], ['내 요청만 보내기', false]]) {
    const net = consentStore({ grants: [g('bot')] });
    const ui = await open(t, net);
    const out = await ui.call();
    assert.match(ui.text(), /Claude Code · Anthropic에 내가 쓴 글도 함께 보낼까요\?/);
    assert.equal(ui.rows()[0], '이 채널에서 내가 쓴 글(지난 글 포함)과 내 봇의 답');
    assert.ok(!ui.button('보내지 않기'));
    await ui.press(answer);
    assert.equal(out.sent, true, answer);
    assert.deepEqual(net.puts, [{ ...g('context'), allowed: change }], answer);
    assert.equal((await ui.call()).sent, true);
    assert.equal(net.puts.length, 1);
    await ui.hide();
  }
  // ✕ 는 정하지 않은 것: 보내지 않고 다음에 다시 물어요
  const net = consentStore({ grants: [g('bot')] });
  const ui = await open(t, net);
  const out = await ui.call();
  await ui.press('닫기');
  assert.equal(out.sent, false);
  assert.deepEqual(net.puts, []);
  await ui.call();
  assert.match(ui.text(), /함께 보낼까요/);
  await ui.hide();
});

// 정함 147: 봇 허용 창 다음에 파일 허용 창이 잇달아 두 번 뜨지 않게, 아직 허용하지 않은 것을 한 창에서
test('파일을 붙여 내 봇을 처음 부르면 요청·내 글·첨부한 파일을 한 창에서 한 번에 물어요', async (t) => {
  for (const whole of [false, true]) {
    const net = consentStore({ rooms: { 1: [8] } });
    const ui = await open(t, net);
    const out = await ui.mine();
    assert.equal(ui.rows()[0], '내 요청, 이 채널에서 내가 쓴 글(지난 글 포함)과 내 봇의 답, 동의한 사람의 관련 글');
    assert.equal(ui.rows()[2], '배포 순서.md', '파일은 따로 끌 수 있는 줄');
    assert.equal(ui.file().attrs['aria-checked'], 'true');
    if (whole) await ui.press('가나다 팀 전체');
    await ui.press('보내기');
    assert.equal(out.sent, true, '한 번만 눌러 보냄');
    const target = whole ? { spaceId: 1 } : { roomId: 8 };
    assert.deepEqual(net.puts, [{ changes: ['bot', 'context'].map((scope) => ({ ...g(scope, target), allowed: true })) }, { ...FILES, allowed: true }]);
    assert.equal((await ui.mine()).sent, true, '다음부터 묻지 않음');
    await ui.hide();
  }
});

test('파일을 이미 허용했으면 함께 나가는 파일의 이름만 "첨부한 파일" 줄에 적고, 스위치는 두지 않아요', async (t) => {
  const net = consentStore({ grants: [FILES] });
  const ui = await open(t, net);
  const out = await ui.mine([FILE, { ...FILE, name: '둘째.txt' }, { id: 'p', name: '화면.png', size: 9, image: true }]);
  const labels = () => ui.all((n) => n.tagName === 'DT').map((n) => n.textContent);
  assert.deepEqual(labels(), ['보내는 것', '사용하는 곳', '첨부한 파일'], '처음 묻는 창과 같은 자리');
  assert.equal(ui.rows()[0], '내 요청, 이 채널에서 내가 쓴 글(지난 글 포함)과 내 봇의 답, 동의한 사람의 관련 글');
  assert.equal(ui.rows()[2], '배포 순서.md 외 1개', '봇이 읽지 못하는 파일은 세지 않음');
  assert.equal(ui.file(), undefined);
  await ui.press('보내기');
  assert.equal(out.sent, true);
  assert.deepEqual(net.puts, [{ changes: ['bot', 'context'].map((scope) => ({ ...g(scope), allowed: true })) }]);
  net.state.grants = [FILES, g('bot')];
  await ui.mine();
  assert.deepEqual([ui.rows()[0], ui.rows()[2]], ['이 채널에서 내가 쓴 글(지난 글 포함)과 내 봇의 답', '배포 순서.md']);
  assert.ok(ui.button('내 글 빼고 보내기'), '파일은 나가므로 "내 요청만"이 아님');
  await ui.hide();
});

test('봇이 읽지 못하는 파일이면 창에 파일을 적지 않아요', async (t) => {
  for (const [files, grants] of [[[], []], [[{ id: 'p', name: '화면.png', size: 9, image: true }], []], [[], [FILES]]]) {
    const net = consentStore({ grants });
    const ui = await open(t, net);
    const out = await ui.mine(files);
    assert.doesNotMatch(ui.text(), /파일/);
    assert.equal(ui.file(), undefined);
    await ui.press('보내기');
    assert.equal(out.sent, true);
    assert.equal(net.puts.length, 1);
    await ui.hide();
  }
});

test('파일 하나만 남았으면 파일만 물어요. 내 글을 일부러 끈 대화에서도 같아요', async (t) => {
  for (const [grants, revoked] of [[[g('bot'), g('context')], []], [[g('bot')], [g('context')]]]) {
    const net = consentStore({ grants, revoked });
    const ui = await open(t, net);
    const out = await ui.mine();
    assert.match(ui.text(), /파일/);
    assert.doesNotMatch(ui.text(), /내가 쓴 글/);
    await ui.press('보내기');
    assert.equal(out.sent, true);
    assert.deepEqual(net.puts, [{ ...FILES, allowed: true }]);
    await ui.hide();
  }
});

test('예전 판에서 부르기만 허용한 사람이 파일을 붙이면 파일과 내 글을 한 창에서 물어요. 내 글만 빼고 보낼 수 있어요', async (t) => {
  for (const [answer, posts] of [['함께 보내기', true], ['내 글 빼고 보내기', false]]) {
    const net = consentStore({ grants: [g('bot')] });
    const ui = await open(t, net);
    const out = await ui.mine();
    assert.match(ui.text(), /내가 쓴 글도 함께 보낼까요\?/);
    assert.equal(ui.rows()[2], '배포 순서.md');
    await ui.press(answer);
    assert.equal(out.sent, true, answer);
    assert.deepEqual(net.puts, [{ ...g('context'), allowed: posts }, { ...FILES, allowed: true }], answer);
    await ui.hide();
  }
});

test('파일을 함께 묻는 창에서 보내지 않기로 하면 아무것도 저장하지 않아요. 보기만 할 때는 파일도 허용했는지 봐요', async (t) => {
  const net = consentStore();
  const ui = await open(t, net);
  const out = await ui.mine();
  await ui.press('보내지 않기');
  assert.equal(out.sent, false);
  assert.deepEqual(net.puts, []);
  await ui.hide();
  net.state.grants = [g('bot')];
  assert.equal(await requireGrants(net.api, [g('bot'), FILES], null, () => true), false);
  net.state.grants = [g('bot'), FILES];
  assert.equal(await requireGrants(net.api, [g('bot'), FILES], null, () => true), true);
});

// 정함 154: 무엇을 거절해도 글은 채널에 올라가고, 거절한 것만 빠져요
test('파일만 끄면 봇은 부르고 파일 허용은 저장하지 않아요. 그 글에는 끈 표시를 남기고, 다음에 파일을 붙이면 파일만 다시 물어요', async (t) => {
  const meta = { aiMentions: [1], replyTo: 5 };
  for (const [grants, revoked, press, puts] of [
    [[], [], ['보내기'], [{ changes: [{ ...g('bot'), allowed: true }, { ...g('context'), allowed: true }] }]],
    [[], [], ['가나다 팀 전체', '보내기'], [{ changes: ['bot', 'context'].map((scope) => ({ ...g(scope, { spaceId: 1 }), allowed: true })) }]],
    [[g('bot')], [], ['함께 보내기'], [{ ...g('context'), allowed: true }]],
    [[g('bot')], [], ['내 글 빼고 보내기'], [{ ...g('context'), allowed: false }]],
  ]) {
    const net = consentStore({ grants, revoked, rooms: { 1: [8] } });
    const ui = await open(t, net);
    const out = await ui.post(meta, { files: [FILE, { ...FILE, name: '둘째.txt' }] });
    assert.equal(ui.rows()[2], '배포 순서.md 외 1개');
    await ui.press(ui.file());
    assert.equal(ui.file().attrs['aria-checked'], 'false');
    for (const label of press) await ui.press(label);
    assert.deepEqual(out, { sent: { ...meta, aiFiles: false } }, press.join());
    assert.deepEqual(net.puts, puts, press.join());
    // 다음에 붙이면 파일만: 빼고 부를 수 있어요
    const next = await ui.post(meta, { files: [FILE] });
    assert.match(ui.text(), /첨부한 파일을 보낼까요\?/);
    assert.ok(!ui.file() && !ui.button('보내지 않기'));
    await ui.press('파일 빼고 보내기');
    assert.deepEqual(next, { sent: { ...meta, aiFiles: false } });
    assert.equal(net.puts.length, 1, '저장하지 않음');
    // 켠 채로 보낸 글에는 표시가 없어요
    const on = await ui.post(meta, { files: [FILE] });
    await ui.press('보내기');
    assert.deepEqual(on, { sent: meta });
    await ui.hide();
  }
});

test('보내는 글에서 봇을 거절하면 그 봇만 빠지고 글은 올라가요. 창을 닫으면 보내지 않아요', async (t) => {
  const two = [{ userId: 1, name: '나', ai: 'claude' }, { userId: 2, name: '김하늘', ai: 'codex' }];
  const macro = { item: 3, rev: 1 };
  const net = consentStore();
  const ui = await open(t, net);
  const no = await ui.post({ aiMentions: [1], roomMacro: macro, replyTo: 5 }, { files: [FILE] });
  await ui.press('봇 빼고 보내기');
  assert.deepEqual(no, { sent: { replyTo: 5 } }, '내 봇이 맡는 매크로도 빠짐');
  assert.deepEqual(net.puts, []);
  const save = await ui.post({ aiMentions: [1] }, {}, 'save');
  await ui.press('봇 빼고 저장');
  assert.deepEqual(save, { sent: {} });
  // 봇 둘 가운데 하나만 거절: 허용한 것은 저장하고 그 봇은 불러요
  const mixed = await ui.post({ aiMentions: [1, 2], roomMacro: macro }, { members: two });
  await ui.press('보내기');
  assert.match(ui.text(), /Codex/);
  await ui.press('봇 빼고 보내기');
  assert.deepEqual(mixed, { sent: { aiMentions: [1], roomMacro: macro } });
  assert.deepEqual(net.puts, [{ changes: [{ ...g('bot'), allowed: true }, { ...g('context'), allowed: true }] }]);
  // 닫기는 정하지 않은 것: 글은 입력칸에 남고 아무것도 저장하지 않아요
  net.state.grants = [];
  for (const label of ['닫기']) { const out = await ui.post({ aiMentions: [1] }); await ui.press(label); assert.deepEqual(out, { sent: null }); }
  assert.equal(net.puts.length, 1);
  await ui.hide();
});

test('묻는 창이 이미 떠 있어 묻지 못한 것은 봇만 빼고 보내지 않아요', async (t) => {
  const ui = await open(t, consentStore());
  const first = await ui.post({ aiMentions: [1] });
  assert.deepEqual(await ui.post({ aiMentions: [1] }), { sent: null });
  await ui.press('보내기');
  assert.deepEqual(first, { sent: { aiMentions: [1] } });
  await ui.hide();
});

test('설정에서 내가 쓴 글을 일부러 끈 대화에서는 그 뜻을 지켜요: 부르기를 허용했으면 묻지 않고, 부르기를 물을 때도 요청만', async (t) => {
  const net = consentStore({ grants: [g('bot')], revoked: [g('context', { spaceId: 1, roomIds: [8] })] });
  const ui = await open(t, net);
  assert.equal((await ui.call()).sent, true);
  assert.deepEqual(net.puts, []);
  net.state.grants = [];
  const out = await ui.call();
  assert.match(ui.text(), /봇 요청과 요약 자료를 보낼까요\?/);
  assert.equal(ui.rows()[0], '내 요청, 동의한 사람의 관련 글');
  await ui.press('보내기');
  assert.equal(out.sent, true);
  assert.deepEqual(net.puts, [{ ...g('bot'), allowed: true }]);
  await ui.hide();
});

test('둘을 함께 저장하지 못하는 옛 서버에서는 예전처럼 요청만 물어요', async (t) => {
  const net = consentStore({ together: false });
  const ui = await open(t, net);
  const out = await ui.call();
  assert.match(ui.text(), /봇 요청과 요약 자료를 보낼까요\?/);
  await ui.press('보내기');
  assert.equal(out.sent, true);
  assert.deepEqual(net.puts, [{ ...g('bot'), allowed: true }]);
  assert.equal((await ui.call()).sent, true);
  await ui.hide();
});

test('묻지 않고 보기만 할 때(다른 대화를 보는 동안의 보내기)는 부르기만 봐요: 내 글을 정하지 않았다고 멈추지도, 끈 것으로 적지도 않아요', async () => {
  const net = consentStore({ grants: [g('bot')] });
  assert.equal(await requireGrants(net.api, [g('bot')], null, () => true), true);
  net.state.grants = [];
  assert.equal(await requireGrants(net.api, [g('bot')], null, () => true), false);
  assert.deepEqual(net.puts, []);
});

test('다른 물음이 떠 있거나 로그인이 바뀌어 묻지 못한 것은 "내 요청만"으로 적지 않아요', async () => {
  const net = consentStore({ grants: [g('bot')] });
  assert.equal(await requireGrants(net.api, [g('bot')], async () => false, () => true), false);
  let live = true;
  assert.equal(await requireGrants(net.api, [g('bot')], async () => { live = false; return 'request'; }, () => live), false);
  assert.equal(await requireGrants(net.api, [g('bot', { roomId: 9 })], async () => 'request', () => true), false, '부르기를 허용한 적이 없으면 요청만 보낼 수 없음');
  assert.deepEqual(net.puts, []);
});

test('설정의 스위치 줄에 "내가 쓴 글"이 있고, 워크스페이스 전체와 채널 하나를 켜고 꺼요. 옛 서버에는 없어요', async (t) => {
  const net = consentStore({ rooms: { 1: [8] }, grants: [g('bot', { spaceId: 1 }), g('context', { spaceId: 1 })] });
  const ui = await screen(t, { checkAi: async () => ({ claude: { connected: true } }), api: async (m, p, b) => (p.startsWith('/api/rooms/') ? { members } : net.api(m, p, b)) });
  const View = () => ui.React.createElement(UI.Rooms.Provider, { value: { spaces, spaceId: 1 } }, ui.React.createElement(UI.Settings, { rooms: ROOMS, heading: false }));
  await ui.show(View, {});
  const switches = () => ui.all((n) => n.attrs.role === 'switch').map((n) => [n.attrs['aria-label'], n.attrs['aria-checked'] === 'true']);
  assert.deepEqual(switches(), [['내 봇 요청과 요약', true], ['내가 쓴 글', true], ['서비스 봇', false], ['작업 공간', true], ['게임 출제와 판정', false]]);
  await ui.press(ui.all((n) => n.attrs['aria-label'] === '내가 쓴 글' && n.attrs.role === 'switch')[0]);
  assert.deepEqual(net.puts, [{ changes: [{ ...g('context', { spaceId: 1 }), allowed: false }] }]);
  assert.deepEqual(switches()[1], ['내가 쓴 글', false]);
  await ui.hide();
  net.state.together = false;
  await ui.show(View, {});
  assert.deepEqual(switches().map((x) => x[0]), ['내 봇 요청과 요약', '서비스 봇', '작업 공간', '게임 출제와 판정']);
  await ui.hide();
});

test('[모든 채널과 같게]는 내 글을 다른 용도와 나눠 저장하고, 가운데서 실패하면 서버에 저장된 값을 보여요', async (t) => {
  const list = [8, 9, 10].map((id) => ({ id, title: `방 ${id}`, spaceId: 1, joined: true }));
  const uses = ['bot', 'context', 'service'];
  for (const broken of [false, true]) {
    const net = consentStore({ rooms: { 1: [8, 9, 10] }, grants: [9, 10].flatMap((roomId) => uses.map((scope) => g(scope, { roomId }))), revoked: [g('context'), g('service')] });
    const ui = await screen(t, { checkAi: async () => ({ claude: { connected: true } }), api: async (m, p, b) => {
      if (p.startsWith('/api/rooms/')) return { members };
      if (broken && m === 'PUT' && net.puts.length === 1) { net.puts.push(b); throw Object.assign(new Error('x'), { status: 503 }); }
      return net.api(m, p, b);
    } });
    await ui.show(() => ui.React.createElement(UI.Rooms.Provider, { value: { spaces, spaceId: 1 } }, ui.React.createElement(UI.Settings, { rooms: list, heading: false })), {});
    const row = () => ui.all((n) => n.tagName === 'BUTTON' && /consent-room/.test(n.attrs.class || '') && /방 8/.test(n.textContent))[0];
    await ui.press(row());
    await ui.press('모든 채널과 같게');
    assert.deepEqual(net.puts, [{ changes: ['bot', 'service'].map((scope) => ({ ...g(scope), allowed: true })) }, { changes: [{ ...g('context'), allowed: true }] }]);
    if (broken) {
      assert.match(ui.text(), /바꾸지 못했어요/);
      const on = ui.all((n) => n.attrs.role === 'switch' && n.attrs['aria-checked'] === 'true').map((n) => n.attrs['aria-label']);
      assert.deepEqual(on.slice(4), ['내 봇 요청과 요약', '서비스 봇', '작업 공간'], '저장된 것만 켜짐, 내 글은 꺼진 그대로');
    } else {
      assert.doesNotMatch(ui.text(), /바꾸지 못했어요|다르게 둔/);
      assert.ok(uses.every((scope) => net.state.grants.some((x) => x.roomId === 8 && x.scope === scope)));
    }
    await ui.hide();
  }
});

test('내 글을 끈 채널이 있으면 워크스페이스 전체를 골라도 앞으로 참여할 채널에는 봇 요청만이라고 말해요', async (t) => {
  for (const [revoked, split] of [[[], false], [[g('context', { roomId: 10 })], true], [[g('context', { spaceId: 1 })], true], [[g('context', { roomId: 77 })], false], [[{ ...g('context', { roomId: 10 }), provider: 'codex' }], false]]) {
    const ui = await open(t, consentStore({ rooms: { 1: [10] }, revoked }));
    await ui.call();
    await ui.press('가나다 팀 전체');
    assert.match(ui.text(), split ? /적용해요\. 앞으로 참여할 채널에는 봇 요청만 적용해요\. 다이렉트/ : /적용해요\. 현재와 앞으로 참여할 채널을 포함해요\. 다이렉트/, JSON.stringify(revoked));
    await ui.press('보내지 않기');
    await ui.hide();
  }
});

test('줄로 보이지 않는 내 글 허용(동료의 봇만 쓰는 플랫폼, 옛 서버)은 허용 목록에 남아 끌 수 있어요', () => {
  const bot = g('bot'), room = g('context'), whole = { ...g('context', { spaceId: 1 }), roomIds: [8] };
  const list = (ids, together) => separateGrants([bot, room, whole], ROOMS, spaces, ids, together);
  assert.deepEqual(list(['claude'], true), []);
  assert.deepEqual(list(['codex'], true), [bot, room, whole], '줄에 없는 플랫폼은 부르기 허용도 함께(S2B-28)');
  assert.deepEqual(list(['claude'], false), [room, whole]);
});

test('개인 작업·이미지·파일·다듬기도 봇과 같은 항목 모양이에요(S5P-45). 글은 폰과 같아요', async (t) => {
  const ui = await open(t, consentStore());
  for (const [scope, title, sends] of [['private', '작업 요청을', '내 요청과 작업 기록, 도구로 읽은 파일과 실행 결과'], ['images', '첨부한 이미지를', '요청에 첨부한 이미지 전체'],
    ['files', '첨부한 파일을', '요청에 첨부한 파일 전체'], ['rewrite', '다듬을 글을', '입력한 초안과 고른 문체']]) {
    const out = await ui.work([{ ...FILES, scope }]);
    assert.ok(ui.text().includes(`Claude Code · Anthropic에 ${title} 보낼까요?`), scope);
    assert.equal(ui.rows()[0], sends, scope);
    await ui.press('보내지 않기');
    assert.equal(out.sent, false, scope);
  }
  await ui.hide();
});
