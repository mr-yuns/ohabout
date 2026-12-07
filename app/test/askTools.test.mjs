// 묻기 세션(askTools.mjs): 묻기 한 번마다의 표, 한도(호출 16번·3분·카드 8장), 제안 도구(propose·open_screen)가 카드만 올리는지,
// 동시에 도는 묻기끼리 섞이지 않는지, 끝난 뒤 늦은 호출을 버리는지, 앞선 카드·확인된 번호를 다시 확인하는지를 고정해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASK_TOOL_DEFS, ASK_TOOL_LABEL, ASK_TOOL_LIMITS, ASK_TOOL_NAMES, ASK_TOOL_TEXT, askSessionByToken, createAskSession } from '../electron/askTools.mjs';
import { scoreGuide, questionTokens } from '../electron/askRun.mjs';
import { fakeDeps } from './support/askWorld.mjs';

test('세션 표: 48자, 열린 세션만 찾고 모르는 표·빈 표는 null', () => {
  const s = createAskSession({ deps: fakeDeps() });
  assert.match(s.token, /^[0-9a-f]{48}$/);
  assert.equal(askSessionByToken(s.token), s);
  assert.equal(askSessionByToken('0'.repeat(48)), null);
  assert.equal(askSessionByToken(''), null);
  s.close();
});

test('두 묻기가 함께 돌아도 카드와 호출은 각자의 것(표가 다르면 닿지 않음)', async () => {
  const a = createAskSession({ deps: fakeDeps() });
  const b = createAskSession({ deps: fakeDeps() });
  await a.call('propose', { action: 'notify.dnd', args: { on: true } });
  assert.equal(a.cards.length, 1);
  assert.equal(b.cards.length, 0);
  assert.equal(b.ledger.count('propose'), 0);
  assert.notEqual(a.token, b.token);
  a.close(); b.close();
});

test('끝난 묻기: 닫았거나 3분이 지나면 도구를 거절하고 아무것도 남기지 않아요', async () => {
  let t = 0;
  const s = createAskSession({ deps: fakeDeps(), now: () => t });
  t = 180001;
  const late = await s.call('propose', { action: 'notify.dnd', args: { on: true } });
  assert.equal(late.isError, true);
  assert.equal(late.content[0].text, '이 묻기는 끝났어요.');
  assert.equal(s.cards.length, 0);
  assert.equal(s.ledger.count('propose'), 0);
  const s2 = createAskSession({ deps: fakeDeps() });
  const tok = s2.token;
  let closed = 0;
  s2.onClose(() => { closed++; });
  s2.close(); s2.close();
  assert.equal(closed, 1);
  assert.equal(s2.closed, true);
  assert.equal(askSessionByToken(tok), null);
  assert.equal((await s2.call('list_actions', {})).isError, true);
});

test('한도: 17번째 호출과 9번째 카드는 거절', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  for (let i = 0; i < 8; i++) assert.equal((await s.call('propose', { action: 'notify.dnd', args: { on: i % 2 === 0 } })).isError, undefined);
  const ninth = await s.call('open_screen', { screen: 'home' });
  assert.equal(ninth.content[0].text, '카드는 8장까지 보여 줄 수 있어요.');
  for (let i = 0; i < 7; i++) await s.call('list_actions', {});
  const over = await s.call('list_actions', {});
  assert.equal(over.content[0].text, '도구는 한 번 묻기에 16번까지 쓸 수 있어요.');
  assert.equal(s.cards.length, 8);
  s.close();
});

test('propose: 모르는 일·X 일·틀린 값은 카드 없이 거절, 맞으면 정리한 값과 요약으로 카드', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  for (const [action, args] of [['room.create', { title: 'x' }], ['account.delete', {}], ['notify.dnd', { on: 'yes' }]]) {
    const r = await s.call('propose', { action, args });
    assert.equal(r.isError, true);
    assert.equal(r.content[0].text, '이 일은 제안할 수 없어요. list_actions 로 할 수 있는 일을 확인해 주세요.');
  }
  const ok = await s.call('propose', { action: 'notify.keywords.add', args: { words: [' 배포 '], x: 1 } });
  assert.equal(ok.content[0].text, '카드를 보여 줬어요. 사용자가 누르면 실행돼요.');
  assert.deepEqual(s.cards.map(({ id, ...c }) => c), [{ kind: 'D', action: 'notify.keywords.add', args: { words: ['배포'] }, summary: '‘배포’가 들어간 메시지가 오면 알려요' }]);
  assert.match(s.cards[0].id, /^[0-9a-f-]{36}$/);
  s.close();
});

test('open_screen: 열 수 있는 화면만 B 카드, 관리자 화면은 관리자에게만', async () => {
  const s = createAskSession({ deps: fakeDeps({ user: () => ({ id: 7, isAdmin: false }) }) });
  assert.equal((await s.call('open_screen', { screen: 'settings.users' })).content[0].text, '이 화면은 열 수 없어요.');
  await s.call('open_screen', { screen: 'settings.notify', prefill: { tab: 'x' } });
  assert.deepEqual(s.cards.map(({ id, ...c }) => c), [{ kind: 'B', action: 'settings.notify', args: {}, summary: '설정 › 알림 화면을 열어요' }]);
  s.close();
});

test('list_actions·guide_search: 카탈로그 목록과 사용 안내 3개까지', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const acts = JSON.parse((await s.call('list_actions', { area: 'notify' })).content[0].text);
  assert.deepEqual(acts.actions.map((a) => a.id), ['notify.keywords.add', 'notify.dnd', 'notify.enabled']);
  const g = JSON.parse((await s.call('guide_search', { query: '방해 금지 알림' })).content[0].text);
  assert.ok(g.items.length >= 1 && g.items.length <= 3);
  assert.equal(g.items[0].id, 'notify');
  assert.deepEqual(Object.keys(g.items[0]).sort(), ['body', 'examples', 'id', 'open', 'title']);
  s.close();
});

test('어떤 도구도 상태를 바꾸지 않아요: deps 의 쓰기 모양 이름을 한 번도 건드리지 않음', async () => {
  const touched = [];
  const base = fakeDeps();
  const deps = new Proxy(base, { get: (o, k) => { if (/set|post|patch|put|delete|create|send|save|write/i.test(String(k))) touched.push(k); return o[k]; } });
  const s = createAskSession({ deps });
  for (const d of ASK_TOOL_DEFS) await s.call(d.name, d.name === 'propose' ? { action: 'notify.dnd', args: { on: true } } : d.name === 'open_screen' ? { screen: 'home' } : d.name === 'get_settings' ? { area: 'notify' } : /info$/.test(d.name) ? { id: 1 } : { query: '배포' });
  assert.deepEqual(touched, []);
  s.close();
});

test('앞선 카드·확인된 번호·보고 있는 채널은 다시 확인해요(나간 채널·차단한 사람·봇 번호·틀린 카드는 버림)', () => {
  const deps = fakeDeps({ blocked: (id) => id === 99 });
  const s = createAskSession({ spaceId: 10, deps, context: { roomId: 4, threadId: null },
    prior: { cards: [{ id: 'c1', kind: 'D', action: 'notify.dnd', args: { on: true }, summary: '아무 글' }, { id: 'c2', kind: 'D', action: 'room.delete', args: {} }], known: { rooms: [1, 4], people: [5, 99], bots: [7] } } });
  assert.equal(s.context, null, '나간 방(4)은 보고 있는 채널로 쓰지 않아요');
  assert.deepEqual([...s.known.rooms], [1]);
  assert.deepEqual([...s.known.people], [5]);
  assert.deepEqual([...s.known.bots], []);
  assert.deepEqual(s.priorCards.map((c) => [c.id, c.summary]), [['c1', '방해 금지를 켜요. 알림 대신 Dock 숫자만 보여요']]);
  const ok = createAskSession({ spaceId: 10, deps, context: { roomId: 1, threadId: 33 } });
  assert.deepEqual(ok.context, { roomId: 1, threadId: 33, title: '배포 준비' });
  s.close(); ok.close();
});

// ── 위 시험(계획의 것) 말고 이 Task 의 규칙을 더 고정하는 시험 ──

test('정해 둔 값: 한도·도구 이름·진행 글·거절 글·도구 정의가 서로 맞아요', () => {
  assert.deepEqual(ASK_TOOL_LIMITS, { calls: 16, ms: 180000, cards: 8, resultChars: 6000, totalChars: 24000, listItems: 30, connections: 2 });
  assert.deepEqual(ASK_TOOL_DEFS.map((d) => d.name), ASK_TOOL_NAMES);
  assert.deepEqual(Object.keys(ASK_TOOL_LABEL), ASK_TOOL_NAMES);
  for (const d of ASK_TOOL_DEFS) {
    assert.equal(d.inputSchema.type, 'object', d.name);
    assert.equal(d.inputSchema.additionalProperties, false, d.name);
    assert.ok(d.description.length > 10, d.name);
  }
  const all = JSON.stringify([ASK_TOOL_LABEL, ASK_TOOL_TEXT, ASK_TOOL_DEFS]);
  for (const word of ['키', '열쇠', '지문', '암호문', '서명', '내 번호']) assert.ok(!all.includes(word), word);
});

test('호출 장부: 열린 세션의 호출만 적고, 거절(카드 한도·모르는 일·모르는 도구)도 호출로 세요. claim 은 적힌 만큼만', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const heard = [];
  s.onCall((name) => heard.push(name));
  await s.call('propose', { action: 'room.create', args: {} });
  await s.call('nope', {});
  await s.call('list_actions', {});
  assert.deepEqual(heard, ['propose', 'nope', 'list_actions']);
  assert.equal(s.ledger.count('propose'), 1);
  assert.equal(s.ledger.count(), 3, '이름 없이 물으면 모든 호출 수');
  assert.equal((await s.call('nope', {})).content[0].text, '모르는 도구예요.');
  assert.equal(s.ledger.claim('propose'), true);
  assert.equal(s.ledger.claim('propose'), false, '한 번 적힌 호출은 한 번만 인정해요');
  assert.equal(s.ledger.claim('guide_search'), false, '부르지 않은 도구는 인정하지 않아요');
  assert.equal(s.ledger.count('propose'), 1, 'claim 은 count 를 바꾸지 않아요');
  s.close();
  assert.equal((await s.call('list_actions', {})).content[0].text, '이 묻기는 끝났어요.');
  assert.equal(s.ledger.count('list_actions'), 1);
  assert.deepEqual(heard, ['propose', 'nope', 'list_actions', 'nope']);
});

test('동시에 몰려온 호출도 16번을 넘지 않고, 카드도 8장을 넘지 않아요', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => s.call('propose', { action: 'notify.dnd', args: { on: i % 2 === 0 } })));
  assert.equal(s.ledger.count(), 16);
  assert.equal(s.cards.length, 8);
  assert.equal(rs.filter((r) => r.content[0].text === ASK_TOOL_TEXT.calls).length, 4);
  assert.equal(rs.filter((r) => r.content[0].text === ASK_TOOL_TEXT.cards).length, 8);
  s.close();
});

test('닫힌 뒤 onClose 를 걸면 바로 불러요, 리스너가 던져도 다른 리스너는 불려요', () => {
  const s = createAskSession({ deps: fakeDeps() });
  const got = [];
  s.onClose(() => { throw new Error('x'); });
  s.onClose(() => got.push('a'));
  s.close();
  s.onClose(() => got.push('late'));
  assert.deepEqual(got, ['a', 'late']);
});

test('deps 는 읽기 함수만 받아요: 정해 둔 이름 밖의 것은 세션이 들고 있지 않아요', async () => {
  const sent = [];
  const s = createAskSession({ deps: { ...fakeDeps(), sendMessage: () => sent.push(1), setPrefs: () => sent.push(2) } });
  for (const d of ASK_TOOL_DEFS) await s.call(d.name, {});
  assert.deepEqual(sent, []);
  assert.equal(JSON.stringify(Object.keys(s)).includes('deps'), false);
  s.close();
});

test('deps 가 비어도 세션을 만들고 도구가 돌아요(안전 실행 확인용)', async () => {
  const s = createAskSession({ deps: {} });
  assert.equal(s.context, null);
  assert.equal((await s.call('guide_search', { query: '알림' })).isError, undefined);
  assert.equal((await s.call('open_screen', { screen: 'settings.users' })).content[0].text, ASK_TOOL_TEXT.noScreen);
  assert.equal((await s.call('open_screen', { screen: 'home' })).content[0].text, ASK_TOOL_TEXT.shown);
  s.close();
});

test('seed·knownList: 발췌 번호를 이어 받고, 확인된 번호는 각 50개까지 돌려줘요', () => {
  const s = createAskSession({ deps: fakeDeps({ rooms: () => Array.from({ length: 60 }, (_, i) => ({ id: i + 1, title: `방${i}`, spaceId: 10, dm: false, archived: false, mute: 'on' })) }),
    prior: { known: { rooms: Array.from({ length: 60 }, (_, i) => i + 1), people: ['x', 5, 5.5, -1], bots: [1] } } });
  s.seed({ excerpts: [{ n: 1 }, { n: 2 }] });
  const k = s.knownList();
  assert.equal(k.rooms.length, 50);
  assert.deepEqual(k.people, [5]);
  assert.deepEqual(k.bots, []);
  assert.deepEqual(s.excerpts, [], 'seed 한 발췌는 이 세션이 읽은 것으로 쌓지 않아요');
  s.close();
});

test('앞선 카드: 8장까지, 화면 카드는 화면 목록으로 다시 확인(관리자 화면은 관리자에게만)', () => {
  const cards = [
    { id: 'b1', kind: 'B', action: 'settings.users', args: {}, summary: 'x' },
    { id: 'b2', kind: 'B', action: 'settings.notify', args: { tab: 'x' }, summary: 'x' },
    { id: 'z', kind: 'B', action: 'notify.dnd', args: { on: true }, summary: 'x' },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, kind: 'D', action: 'notify.dnd', args: { on: true }, summary: 'x' })),
  ];
  const s = createAskSession({ deps: fakeDeps({ user: () => ({ id: 7, isAdmin: false }) }), prior: { cards } });
  assert.deepEqual(s.priorCards[0], { id: 'b2', kind: 'B', action: 'settings.notify', args: {}, summary: '설정 › 알림 화면을 열어요' });
  assert.equal(s.priorCards.length, 6, '앞 8장만 보고, 그 가운데 틀린 둘은 버려요');
  assert.equal(s.cards.length, 0, '앞선 카드는 이 실행의 카드 한도에 들지 않아요');
  s.close();
});

test('guide_search: scoreGuide 의 앞 3개를 그대로, open 이 없으면 null', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const g = JSON.parse((await s.call('guide_search', { query: '투표 사다리' })).content[0].text);
  const want = scoreGuide(questionTokens('투표 사다리')).slice(0, 3).map((r) => r.x.id);
  assert.deepEqual(g.items.map((x) => x.id), want);
  assert.equal(g.items.find((x) => x.id === 'poll-games').open, null);
  s.close();
});
