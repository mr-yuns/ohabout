// 폰 게임 화면 점검(2026-12-22 QA)에서 찾은 문제. 번호는 점검 기록의 번호예요. 두 앱이 같이 쓰는 부품은 app/test/gamesQa.test.mjs 에 있어요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { heldTimers } from '../../app/test/support/heldTimers.mjs';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const load = (p) => server.ssrLoadModule(p);
const css = (p) => fs.readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const ev = (over = {}) => ({ preventDefault() {}, stopPropagation() {}, ...over });
const noop = () => {};
Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: noop }); // 나눔 단추의 미끄러짐이 써요(작은 문서엔 자리 재기가 없어 돌리지 않아요)
const byText = (root, tag, text) => root.querySelectorAll(tag).find((el) => el.textContent.includes(text));
const count = (text, part) => text.split(part).length - 1;

const me = { id: 1, name: '지영' };
const members = [{ userId: 2, name: '민수' }, { userId: 3, name: '하린' }];
/** 폰 시트를 띄워요(시트는 문서 끝에 그려져요). calls 에 서버로 간 요청이 쌓여요. */
async function mountSheet(t, Comp, over = {}, reply = async () => ({})) {
  const m = await mountMini(t, act);
  // 시트가 올라오는 움직임(animate)·자리 재기만 흉내 내요
  const make = m.doc.createElement;
  m.doc.createElement = (tag) => Object.assign(make(tag), {
    animate: () => { const a = { cancel: noop }; setTimeout(() => a.onfinish?.(), 0); return a; },
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }), scrollIntoView: noop, closest: () => null,
    getContext: () => new Proxy({}, { get: () => () => ({ addColorStop: noop, width: 0 }), set: () => true }), // 핀볼 맵 그림
  });
  m.doc.body.closest = () => null;
  const calls = [];
  const store = new Map();
  Object.assign(globalThis.window, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  const room = { on: noop, off: noop, prefs: { get: () => null, set: noop }, api: async (method, path, body) => { calls.push({ method, path, body }); return reply(method, path, body); } };
  await m.render(React.createElement(Comp, { open: true, room, roomId: 1, me, members, onClose: noop, onPick: noop, toast: noop, ...over }));
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  return { ...m, calls, box: () => globalThis.document.body, foot: () => globalThis.document.body.querySelector('.sheet-footer') };
}
const setup = async (t, over, reply) => mountSheet(t, (await load('/src/ui/Game.jsx')).GameSetupSheet, over, reply);

test('PA3c-06·16·DP-36 설정 시트: 올리기 단추와 오류가 스크롤 밖 아래에 붙고, 오류는 다른 시트와 같은 붉은 줄이에요', async (t) => {
  const m = await setup(t, { type: 'wheel' });
  const post = byText(m.foot() || m.box(), 'button', '돌리기');
  assert.ok(post, '[돌리기]가 내용 끝에 있어 내려야 보여요');
  assert.equal(props(post).disabled, true, '항목이 둘보다 적으면 꺼 둬요');
  const write = (value) => act(async () => props(m.box().querySelector('textarea')).onChange({ target: { value } }));
  await write('김밥, 라멘');
  assert.equal(!!props(post).disabled, false);
  await write(`김밥, ${'가'.repeat(21)}`);
  await act(async () => { props(post).onClick(ev()); await new Promise((r) => setTimeout(r, 5)); });
  assert.match(m.foot().querySelector('.inline-error').textContent, /항목/);
  assert.equal(m.box().querySelector('.error-text'), null);
});

test('DP-85 설정 시트: 두세 개 고르기는 Mac 처럼 한 줄 나눔 단추, 제목은 맨 끝의 [제목 붙이기]로 열려요', async (t) => {
  const m = await setup(t, { type: 'dice' });
  const groups = m.box().querySelectorAll('.seg');
  assert.deepEqual(groups.map((g) => g.querySelectorAll('button').map((b) => b.textContent)), [['가장 높은 사람', '가장 낮은 사람'], ['1개', '2개', '3개'], ['모집해서 시작', '모두 바로 시작']]);
  assert.equal(m.box().querySelectorAll('.choice').length, 0);
  const text = m.box().textContent;
  assert.ok(text.indexOf('참가 방식') < text.indexOf('제목 붙이기'), '안 써도 되는 제목이 맨 끝이 아니에요');
  assert.equal(m.box().querySelectorAll('input').length, 0);
  await act(async () => props(byText(m.box(), 'button', '제목 붙이기')).onClick(ev()));
  assert.equal(m.box().querySelectorAll('input').length, 1);
  await act(async () => props(byText(m.box(), 'button', '3개')).onClick(ev()));
  await act(async () => { props(byText(m.foot(), 'button', '모집 올리기')).onClick(ev()); await new Promise((r) => setTimeout(r, 700)); });
  assert.equal(m.calls.find((c) => c.method === 'POST')?.body?.game?.config?.count, 3);
});

test('DP-85 설정 시트에서 [다른 게임]으로 돌아가고, 쓰던 값을 함께 넘겨요', async (t) => {
  let kept = null;
  let back = 0;
  const m = await setup(t, { type: 'wheel', onBack: () => { back++; }, onKeep: (f) => { kept = f; }, initial: { text: '김밥, 라멘' } });
  assert.equal(kept?.text, '김밥, 라멘');
  await act(async () => props(byText(m.foot(), 'button', '다른 게임')).onClick(ev()));
  assert.equal(back, 1);
});

test('PA3c-14 핀볼 설정: 사람 이름표는 [사람]일 때만, 몇 개인지는 칸 이름 옆에 있어요', async (t) => {
  const m = await setup(t, { type: 'marble' });
  assert.equal(m.box().querySelectorAll('.game-person').length, 3);
  await act(async () => props(byText(m.box(), 'button', '직접 쓰기')).onClick(ev()));
  assert.equal(m.box().querySelectorAll('.game-person').length, 0);
  assert.match(m.box().textContent, /달리는 구슬0\/30/);
});

test('MA3c-03 폰도 심판을 볼 봇이 없으면 [모집 올리기]가 꺼져 있어요', async (t) => {
  const m = await setup(t, { type: 'quiz' });
  assert.equal(props(byText(m.foot(), 'button', '모집 올리기')).disabled, true);
});

test('닫히며 내려가는 동안 설정 시트가 텅 비지 않아요(부르는 쪽은 닫는 순간 종류를 비워요)', async (t) => {
  const { GameSetupSheet } = await load('/src/ui/Game.jsx');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const m = await setup(t, { type: 'dice' });
  await m.render(React.createElement(GameSetupSheet, { open: true, type: null, room: { api: async () => ({}) }, roomId: 1, me, members, onClose: noop }));
  assert.match(m.box().textContent, /정할 사람/);
  assert.ok(renderToStaticMarkup);
});

test('PA3c-07 폰 고르기: 수를 못 받아도 "0/3"·다시 시도 줄 없이 고를 수 있고, 세 판이 차면 까닭을 위에 한 번만', async (t) => {
  const { GamePickerSheet } = await load('/src/ui/Game.jsx');
  const m = await mountSheet(t, GamePickerSheet, {}, async () => { throw new Error('x'); });
  assert.doesNotMatch(m.box().textContent, /\d\/3|불러오지 못/);
  assert.equal(!!props(byText(m.box(), 'button', '주사위')).disabled, false);
});

test('PA3c-07 폰 고르기: 세 판이 차면 까닭을 위에 한 번만', async (t) => {
  const { GamePickerSheet } = await load('/src/ui/Game.jsx');
  const m = await mountSheet(t, GamePickerSheet, {}, async () => ({ games: [1, 2, 3].map((id) => ({ id, status: 'open' })) }));
  assert.equal(count(m.box().textContent, '게임은 한 번에 3개까지 할 수 있어요'), 1);
  assert.equal(props(byText(m.box(), 'button', '주사위')).disabled, true);
});

test('DP-92 폰에서도 사다리를 만들어 올려요(결정 41): 고르기의 사다리 칸 → 참가자와 결과 → 같은 요청', async (t) => {
  const { GamePickerSheet } = await load('/src/ui/Game.jsx');
  let picked = null;
  const p = await mountSheet(t, GamePickerSheet, { onPick: (type) => { picked = type; } });
  const tile = byText(p.box(), 'button', '사다리');
  assert.equal(!!props(tile).disabled, false);
  assert.doesNotMatch(tile.textContent, /Mac/);
  await act(async () => props(tile).onClick(ev()));
  assert.equal(picked, 'ladder');
});
test('DP-92 사다리 만들기 시트: 구성원이 채워져 있고 [사다리 올리기]가 잠글 사다리를 보내고 닫혀요', async (t) => {
  const { LadderSheet } = await load('/src/ui/Ladder.jsx');
  let closed = 0;
  const m = await mountSheet(t, LadderSheet, { onClose: () => { closed++; } });
  assert.deepEqual(m.box().querySelectorAll('.game-person').map((b) => props(b)['aria-pressed']), [true, true, true]);
  await act(async () => { props(byText(m.foot(), 'button', '사다리 올리기')).onClick(ev()); await new Promise((r) => setTimeout(r, 700)); });
  const post = m.calls.find((c) => c.method === 'POST');
  assert.equal(post.path, '/api/rooms/1/messages');
  assert.deepEqual(post.body.ladder.players, ['지영', '민수', '하린']);
  assert.deepEqual([...post.body.ladder.results].sort(), ['꽝', '꽝', '당첨'].sort());
  assert.ok(post.body.clientId);
  assert.equal(!!m.box().querySelector('.inline-error'), false);
  assert.equal(closed, 1);
});

test('PA3c-17·DP-86 카드의 할 일 단추는 발에서 떨어지지 않게 카드 폭 전체 한 줄(둘이면 반씩), 제목은 두 줄까지', async () => {
  const c = css('games.css');
  assert.match(c, /\.game-acts\.n2 \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css('../../../app/src/components/gameCard.css'), /\.game-title \{[^}]*-webkit-line-clamp: 2/);
  assert.doesNotMatch(c, /\.game-title \{[^}]*nowrap/);
});

// ── 오목·핀볼 전체 화면 ──
const nameOf = (id) => ({ 1: '지영', 2: '민수', 3: '하린' })[id] || '누구';
const omok = (over = {}) => ({ id: 3, roomId: 1, type: 'omok', status: 'running', phase: 'play', turnSeq: 4, config: {}, players: [{ userId: 1 }, { userId: 2 }], startPlayers: [1, 2], waiting: [1], startedAt: '2026-12-23T00:00:00Z',
  deadline: new Date(Date.now() + 42_000).toISOString(), state: { black: 1, white: 2, turn: 'b', stones: [[7, 7, 'b'], [8, 8, 'w']], timeouts: { b: 0, w: 0 }, undoUsed: {}, undoable: null, ask: null, note: null }, ...over });
const fullOmok = async (t, over = {}) => mountSheet(t, (await load('/src/ui/OmokFull.jsx')).OmokFull, { game: omok(), meta: {}, meId: 1, nameOf, act: async () => true, ...over });

test('DP-95 오목 전체 화면: 차례와 남은 시간은 두 사람 줄에만, 머리는 규칙 한 줄, 아래 안내는 지금 할 일', async (t) => {
  const mine = await fullOmok(t);
  const head = () => mine.box().querySelector('.omok-full-title').textContent;
  assert.equal(head(), '오목15×15 · 한 수 60초');
  assert.equal(count(mine.box().textContent, '0:4'), 1);
  assert.equal(mine.box().querySelector('.omok-full-hint').textContent, '', '둘 곳을 누르기 전에는 글이 없고 [두기]가 꺼져 있어요');
  assert.equal(props(byText(mine.box(), 'button', '두기')).disabled, true);
  const { OmokFull } = await load('/src/ui/OmokFull.jsx');
  await mine.render(React.createElement(OmokFull, { game: omok({ waiting: [2], state: { ...omok().state, turn: 'w' } }), meta: {}, meId: 1, nameOf, act: async () => true, onClose: noop }));
  assert.equal(mine.box().querySelector('.omok-full-hint').textContent, '민수 님이 생각하고 있어요');
});

test('PA3c-09 오목 [한 판 더]: 실패하면 전체 화면이 그대로 있고, 성공했을 때만 닫혀요. 보내는 동안은 두 번 눌리지 않아요', async (t) => {
  const over = { status: 'ended', waiting: [], deadline: null, result: { winner: 1, color: 'b', reason: 'resign' }, endedAt: '2026-12-23T00:05:00Z' };
  let reply = false; let closed = 0; let asked = 0;
  const m = await fullOmok(t, { game: omok(over), onClose: () => { closed++; }, onRematch: async () => { asked++; await new Promise((r) => setTimeout(r, 20)); return reply; } });
  const btn = () => byText(m.box(), 'button', '한 판 더');
  await act(async () => { props(btn()).onClick(ev()); await new Promise((r) => setTimeout(r, 5)); });
  assert.equal(props(btn()).disabled, true);
  await act(async () => { props(btn()).onClick(ev()); await new Promise((r) => setTimeout(r, 40)); });
  assert.deepEqual([asked, closed], [1, 0]);
  reply = true;
  await act(async () => { await props(btn()).onClick(ev()); });
  assert.deepEqual([asked, closed], [2, 1]);
});

test('폰의 기권·게임 취소도 투표 마감처럼 두 단추로 물어요(메뉴의 붉은 줄이 한 번 더 나오지 않게)', async (t) => {
  const sent = [];
  const m = await fullOmok(t, { act: async (a) => { sent.push(a); return true; } });
  await click(m.box().querySelectorAll('button').find((b) => b.textContent === '기권'));
  const ask = [...document.querySelectorAll('.sheet-actions')].at(-1);
  assert.ok(ask, '두 단추로 묻지 않아요');
  assert.deepEqual(ask.querySelectorAll('button').map((b) => b.textContent), ['취소', '기권']);
  // 단추의 '처리 중'(최소 0.4초)이 끝나기 전에 화면을 치우면, 뒤늦은 고침이 시험을 떨어뜨려요
  await act(async () => { await props(ask.querySelectorAll('button').at(-1)).onClick(ev()); });
  assert.deepEqual(sent.map((a) => a.body.kind), ['resign']);
  const game = fs.readFileSync(new URL('../src/ui/Game.jsx', import.meta.url), 'utf8');
  assert.match(game, /<ConfirmSheet open=\{asking\}.*cancel=\{t\('common\.close'\)\}/, "'취소'와 '게임 취소'가 나란히 있으면 헷갈려요");
  assert.match(game, /<ConfirmSheet open=\{!!resigning\}/);
  assert.match(m.box().textContent, /기권할까요\?[^?]*상대가 이기고 끝나요\./, '되돌릴 수 없는 일은 한 줄로 알려요');
});

test('PA3c-04 오목 다시 보기 막대: 폰은 한 줄에 다 들어가고, 빠르기는 누를 때마다 바뀌는 단추 하나예요(카드·전체 화면·기록)', async (t) => {
  const c = fs.readFileSync(new URL('../../app/src/components/omok.css', import.meta.url), 'utf8');
  assert.match(c, /\.omok-replay\.compact \.omok-rbtn \{[^}]*flex: 1 1 36px; min-width: 0; height: var\(--tap/);
  assert.doesNotMatch(css('games.css'), /\.omok-replay/);
  const over = { status: 'ended', waiting: [], deadline: null, result: { winner: 1, color: 'b', reason: 'resign' }, endedAt: '2026-12-23T00:05:00Z' };
  const m = await fullOmok(t, { game: omok(over) });
  const speed = () => m.box().querySelector('.speed-one');
  assert.equal(speed().textContent, '1×');
  await click(speed());
  assert.equal(speed().textContent, '2×');
  assert.equal(m.box().querySelector('.speed-pick'), null);
  for (const p of ['../../app/src/components/Omok.jsx', '../../app/src/components/GameRecord.jsx']) assert.match(fs.readFileSync(new URL(p, import.meta.url), 'utf8'), /<OmokReplayBar compact=\{(mode === 'phone'|phone)\}/, p);
});

test('오목 전체 화면: 둘 곳을 누르기 전과 뒤에 판 아래 자리가 그대로예요(단추 줄은 넘기는 칸 밖, 글 한 줄 자리도 비워 둠)', async (t) => {
  const m = await fullOmok(t);
  assert.equal(m.box().querySelector('.omok-full-body').querySelector('.omok-full-actions'), null);
  const c = css('games.css');
  assert.match(c, /\.omok-full-hint \{[^}]*min-height: 1\.5em/);
  assert.match(c, /\.omok-full-actions \{[^}]*min-height: 72px/);
});

test('PA3c-05·DP-96 핀볼 실황: 보는 단추는 아래 왼쪽 한 줄, 누르는 칸 묶음이 자리를 덮지 않고, 순위 셋은 언제나 보여요', () => {
  assert.doesNotMatch(css('../mobile.css'), /\.mfull-tool[^{]*\{ position: relative/);
  assert.doesNotMatch(css('../mobile.css').match(/:is\(\.chat-chip,[^)]*\)/)[0], /mfull-tool/);
  const c = css('marble.css');
  assert.match(c, /\.mfull-tools \{[^}]*position: absolute;[^}]*bottom:/);
  assert.match(c, /\.mfull-tool \{[^}]*min-width: var\(--tap\); height: var\(--tap\)/);
  assert.match(c, /\.mfull-tools \{[^}]*pointer-events: none/);
  assert.doesNotMatch(c, /\.mfull-chips \{[^}]*overflow: hidden/);
  assert.match(c, /\.mfull-chips li \{[^}]*flex: 1 1 0; max-width: max-content; min-width: 0/);
});

// ── 투표·사다리·AI 제안 ──
const VOTES = [{ choice: 0, users: [{ id: 1, name: '지영' }, { id: 2, name: '민수' }] }];
const LUNCH = { question: '점심', options: ['국밥', '피자'] };
const click = async (el) => act(async () => { props(el).onClick(ev({ currentTarget: el })); await new Promise((r) => setTimeout(r, 10)); });

test('MA3c-01·05 폰 투표 카드: 마감은 한 번 묻고, 누가 선택했는지는 참여한 사람 수를 눌러 봐요', async (t) => {
  const { PollCard } = await load('/src/ui/Poll.jsx');
  const m = await mountSheet(t, PollCard, { m: { id: 10, roomId: 1, authorId: 1, poll: { votes: VOTES } }, poll: LUNCH, canPost: true });
  await click(byText(m.box(), 'button', '마감하기'));
  assert.equal(m.calls.length, 0, '누르자마자 마감됐어요');
  assert.match(m.box().textContent, /마감하면 다시 열 수 없어요/);
  await act(async () => { props(m.box().querySelectorAll('button').filter((b) => b.textContent.includes('마감하기')).at(-1)).onClick(ev()); await new Promise((r) => setTimeout(r, 700)); });
  assert.equal(m.calls.filter((c) => c.path.endsWith('/poll/close')).length, 1);
  await click(byText(m.box(), 'button', '2명 참여'));
  assert.match(m.box().querySelector('.poll-who').textContent, /국밥2표.*지영.*민수.*피자0표/);
});

test('DP-88 폰 사다리 카드: 몇 사람까지 열었는지 머리 오른쪽 알약으로 알리고, 다 열면 "끝"이에요', async (t) => {
  const { LadderCard } = await load('/src/ui/Ladder.jsx');
  const m = await mountSheet(t, LadderCard, { ladder: { title: '', players: ['가', '나', '다'], results: ['당첨', '꽝', '꽝'], rows: 4, rungs: [[0, 0]] } });
  const pill = () => m.box().querySelector('.game-pill')?.textContent || '';
  assert.equal(pill(), '');
  await click(byText(m.box(), 'button', '가'));
  assert.equal(pill(), '1/3 공개');
  await click(byText(m.box(), 'button', '모두 보기'));
  assert.equal(pill(), '끝');
});

test('PA3c-03 폰 투표 만들기: [취소]도 밀어서 닫을 때처럼 쓰던 글을 묻는 길로 닫아요', () => {
  assert.match(fs.readFileSync(new URL('../src/ui/Poll.jsx', import.meta.url), 'utf8'), /askClose\(e\); \}\}>\{t\('common\.cancel'\)\}/);
});

test('DP-97 폰 투표 만들기: 마감 시각 셋, 같은 선택지 짚기, 자판 [다음]으로 새 칸', async (t) => {
  const { PollSheet } = await load('/src/ui/Poll.jsx');
  const m = await mountSheet(t, PollSheet, { draft: { ...LUNCH, options: ['국밥', '국밥'], closesAt: new Date(Date.now() + 864e5).toISOString() } });
  assert.match(m.box().textContent, /위와 같아요/);
  assert.equal(props(byText(m.foot(), 'button', '투표 올리기')).disabled, true, '같은 선택지가 있으면 까닭이 그 칸에 보여서 단추는 꺼요');
  const chips = m.box().querySelectorAll('.poll-chip');
  assert.equal(chips[1].textContent, '1시간 뒤');
  await click(chips[1]);
  assert.equal(props(m.box().querySelectorAll('.poll-chip')[1])['aria-pressed'], true);
  const inputs = () => m.box().querySelectorAll('input').filter((b) => props(b).maxLength === 80);
  await act(async () => props(inputs()[1]).onKeyDown(ev({ key: 'Enter', nativeEvent: {}, currentTarget: inputs()[1] })));
  assert.equal(inputs().length, 3);
});

test('폰에서도 AI 의 투표·사다리 제안을 고쳐서 올리고, 초안은 채워서 올려요(전송 번호는 미리보기와 같음)', async (t) => {
  const { default: ActivityPreview } = await load('/src/ui/ActivityPreview.jsx');
  const people = new Map([[1, { name: '지영' }], [2, { name: '민수' }]]);
  const sent = [];
  const post = async (b) => { sent.push(b); };
  const m = await mountSheet(t, ActivityPreview, { proposal: { kind: 'poll', draft: LUNCH }, sourceId: 5, revision: 1, people, meId: 1, post });
  await click(byText(m.box(), 'button', '수정'));
  await act(async () => { props(byText(m.foot(), 'button', '투표 올리기')).onClick(ev()); await new Promise((r) => setTimeout(r, 700)); });
  assert.deepEqual([sent[0].poll.options, sent[0].clientId], [LUNCH.options, 'activity-draft-5-1']);
  assert.match(m.box().querySelector('.activity-preview').textContent, /올렸어요/);
  assert.doesNotMatch(m.box().querySelector('.activity-preview').textContent, /미리보기|수정/);
});

test('폰 사다리 초안: "Mac 앱에서" 대신 [결과 정하기]로 바로 채워요', async (t) => {
  const { default: ActivityPreview } = await load('/src/ui/ActivityPreview.jsx');
  const m = await mountSheet(t, ActivityPreview, { proposal: { kind: 'ladder', incomplete: true, draft: { title: '커피', players: ['지영', '민수'], results: [] } }, sourceId: 6, people: new Map([[1, { name: '지영' }]]), meId: 1, post: async () => {} });
  assert.doesNotMatch(m.box().textContent, /Mac 앱에서/);
  await click(byText(m.box(), 'button', '결과 정하기'));
  assert.deepEqual(m.box().querySelectorAll('.game-person').filter((b) => props(b)['aria-pressed']).map((b) => b.textContent.trim()), ['지영 (나)', '민수']);
  assert.equal(!!props(byText(m.foot(), 'button', '사다리 올리기')).disabled, false);
});

test('D-24 폰: 마감이 지난 투표 제안은 [올리기]를 눌러도 막히지 않고 만들기 시트가 열려요', async (t) => {
  const { default: ActivityPreview } = await load('/src/ui/ActivityPreview.jsx');
  const sent = [];
  const m = await mountSheet(t, ActivityPreview, { proposal: { kind: 'poll', draft: { ...LUNCH, closesAt: '2020-01-01T00:00:00Z' } }, sourceId: 7, revision: 1, roomId: 1, people: new Map([[1, { name: '지영' }]]), meId: 1, post: async (b) => { sent.push(b); } });
  await act(async () => { props(byText(m.box(), 'button', '올리기')).onClick(ev()); await new Promise((r) => setTimeout(r, 750)); });
  assert.equal(sent.length, 0);
  assert.match(m.box().textContent, /투표 만들기/);
  await act(async () => { props(byText(m.foot(), 'button', '투표 올리기')).onClick(ev()); await new Promise((r) => setTimeout(r, 700)); });
  assert.ok(Date.parse(sent[0].poll.closesAt) > Date.now());
});

test('D-24 폰 투표 만들기: [투표 올리기]는 늘 누를 수 있고, 모자라면 그 칸으로 데려가 까닭을 보여요', async (t) => {
  const { PollSheet } = await load('/src/ui/Poll.jsx');
  const m = await mountSheet(t, PollSheet, { draft: { question: '점심', options: ['국밥'] } });
  const post = byText(m.foot(), 'button', '투표 올리기');
  assert.equal(!!props(post).disabled, false);
  await act(async () => { props(post).onClick(ev()); await new Promise((r) => setTimeout(r, 700)); });
  assert.equal(m.calls.length, 0);
  assert.match(m.foot().textContent, /선택지를 2개 이상 입력해 주세요/);
  const boxes = m.box().querySelectorAll('input').filter((b) => props(b).maxLength === 80);
  assert.equal(globalThis.document.activeElement, boxes[1]);
});

test('폰 사다리: 좁거나 글자가 커도 이름이 한 글자로 잘리지 않게 두 줄까지 꺾고, 칸 가운데가 사다리 선과 맞아요', async (t) => {
  const { LadderCard } = await load('/src/ui/Ladder.jsx');
  const m = await mountMini(t, act);
  await m.render(React.createElement(LadderCard, { ladder: { title: '', players: ['나주인', '이동료'], results: ['당첨', '꽝'], rows: 8, rungs: [] } }));
  const cells = m.container.querySelectorAll('button').filter((b) => /ladder-player/.test(b.className));
  assert.deepEqual(cells.map((b) => b.querySelector('span')?.textContent), ['나주인', '이동료']);
  const s = fs.readFileSync(new URL('../../app/src/components/ladderParts.css', import.meta.url), 'utf8');
  assert.match(s, /\.ladder-cols \{[^}]*gap: 0/); // 선은 폭을 똑같이 나눈 자리에 그려요(칸 사이는 margin)
  assert.doesNotMatch(s, /\.ladder-player, \.ladder-result \{[^}]*white-space: nowrap/);
});

test('폰 큰 글자: 가위바위보 얼굴은 알약 안에, 말놀이 입력칸 글자도 함께 커져요', () => {
  assert.doesNotMatch(css('games.css'), /\.rps-chip \{ height: 32px/);
  assert.match(css('games.css'), /\.rps-chip \{[^}]*height: auto; min-height: 2\.25rem/);
  const word = fs.readFileSync(new URL('../../app/src/components/wordGames.css', import.meta.url), 'utf8');
  assert.match(css('games.css'), /\.gs-step \.gs-step-n \{[^}]*font-size: var\(--fs-input\)/, '수를 누를 때 iOS 가 화면을 확대하지 않게');
  assert.match(word, /\.word-body\.phone \.word-input \{[^}]*font-size: max\(16px, 1rem\)/);
});

test('폰 사다리: 칸 폭은 두 앱이 함께 쓰는 ladderParts.css 가 정해요(폰만 더 좁혀 이름이 끊기지 않게)', () => {
  assert.doesNotMatch(css('ladder.css'), /ladder-(?:wide|cols|player)|-webkit-line-clamp/);
});

// ── 총괄이 사진에서 짚은 것(2026-12-23 밤) ──
test('폰 게임 고르기 칸은 Mac 과 같은 흰 바탕과 얇은 테두리예요(회색 바탕 아님)', () => {
  assert.match(css('games.css'), /\.game-tile \{[^}]*border: 1px solid var\(--line\);[^}]*background: var\(--surface\);/);
});

// 폰 공용 모양(mobile.css)
const main = () => fs.readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('폰 묻기 시트: 본문이 제목과 같은 왼쪽 선에서 시작해요', () => {
  // 시트의 모든 설명이 왼쪽 맞춤이라 묻기 시트만의 여백·맞춤은 두지 않아요
  assert.match(main(), /\.sheet-note \{ margin: 0 0 12px; [^}]*text-align: left; \}/);
  assert.match(main(), /\.sheet-note\.confirm-note \{ white-space: pre-line; overflow-wrap: anywhere; \}/);
  assert.doesNotMatch(main(), /\.sheet-items > \.sheet-note:first-child/);
});

test('폰 알림: ✕가 없으니 오른쪽 여백이 왼쪽과 같아요(글이 끝에 붙지 않게)', () => {
  const shared = fs.readFileSync(new URL('../../app/src/ui/toast.css', import.meta.url), 'utf8');
  assert.match(shared, /padding: 6px var\(--toast-end, 8px\) 6px 14px;/);
  assert.match(main(), /:root \{[^}]*--toast-end: 14px;/);
  assert.match(main(), /\.toast-action \{ margin: 0 -4px 0 4px; padding: 0 4px;/);
});

// ── 독립 검토에서 나온 것(2026-12-23 밤) ──
const kept = { title: '커피', rows: [{ player: '지영', result: '커피 사기' }, { player: '민수', result: '꽝' }] };
const ask = (m) => !!m.box().querySelector('.sheet-ask');
const dismiss = (m) => click(m.box().querySelectorAll('.sheet-cancel').at(-1)); // ×
test('폰 사다리 시트: 쓰던 제목과 결과를 채워 열고, 채워 연 시트는 닫을 때 바로 물어요', async (t) => {
  let closed = 0; let back = 0; const now = [];
  const m = await mountSheet(t, (await load('/src/ui/Ladder.jsx')).LadderSheet, { kept, onKeep: (v) => now.push(v), onBack: () => { back++; }, onClose: () => { closed++; } });
  assert.deepEqual(m.box().querySelectorAll('input').map((b) => props(b).value), ['', 1, '커피 사기', '커피']);
  assert.equal(now.at(-1)?.title, '커피');
  await click(byText(m.foot(), 'button', '다른 게임'));
  assert.equal(back, 1);
  await dismiss(m);
  assert.deepEqual([closed, ask(m)], [0, true]);
});

test('폰 게임 설정 시트: 사람만 바꾼 것도 쓴 내용이라 닫기 전에 물어요', async (t) => {
  let closed = 0;
  const m = await setup(t, { type: 'marble', onKeep: noop, onClose: () => { closed++; } });
  await dismiss(m);
  assert.deepEqual([closed, ask(m)], [1, false], '아무것도 안 바꿨으면 바로 닫혀요');
  await click(m.box().querySelectorAll('.game-person')[1]);
  await dismiss(m);
  assert.deepEqual([closed, ask(m)], [1, true]);
});

for (const kind of ['poll', 'game']) test(`폰 AI 제안(${kind}): [올리기]가 끊긴 뒤 그대로 다시 올리면 같은 번호, 고쳐서 올리면 새 번호예요`, async (t) => {
  const { default: ActivityPreview } = await load('/src/ui/ActivityPreview.jsx');
  const proposal = kind === 'poll' ? { kind, draft: LUNCH } : { kind, draft: { type: 'dice', title: '커피 내기', config: { target: 'high', count: 2 } } };
  const ids = [];
  const m = await mountSheet(t, ActivityPreview, { proposal, sourceId: 5, revision: 1, people: new Map([[1, { name: '지영' }], [2, { name: '민수' }]]), meId: 1, post: async (b) => { ids.push(b.clientId); throw new Error('끊겼어요'); } });
  const go = (el) => act(async () => { props(el).onClick(ev({ currentTarget: el })); await new Promise((r) => setTimeout(r, 800)); });
  await go(byText(m.box(), 'button', '올리기'));
  await click(byText(m.box(), 'button', '수정'));
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  const post = () => byText(m.foot(), 'button', kind === 'poll' ? '투표 올리기' : '모집 올리기');
  await go(post());
  const title = m.box().querySelectorAll('input').find((b) => props(b).value === (kind === 'poll' ? '점심' : '커피 내기'));
  await act(async () => props(title).onChange({ target: { value: '저녁' } }));
  await go(post());
  assert.equal(ids.length, 3);
  assert.deepEqual([ids[0], ids[1]], ['activity-draft-5-1', 'activity-draft-5-1']);
  assert.notEqual(ids[2], 'activity-draft-5-1');
});

test('폰 투표: 빠르게 이어 눌러도 앞 선택이 빠지지 않고, 누르자마자 표시돼요', async (t) => {
  const { PollCard } = await load('/src/ui/Poll.jsx');
  const open = [];
  const m = await mountSheet(t, PollCard, { m: { id: 10, roomId: 1, authorId: 2, poll: { votes: [] } }, poll: { ...LUNCH, options: ['국밥', '피자', '샐러드'], multi: true }, canPost: true }, () => new Promise((r) => open.push(r)));
  const opt = () => m.box().querySelectorAll('.poll-option');
  await click(opt()[0]);
  await click(opt()[2]);
  assert.deepEqual(opt().map((b) => props(b)['aria-pressed']), [true, false, true]);
  await act(async () => { open.shift()({}); await new Promise((r) => setTimeout(r, 5)); });
  await act(async () => { open.shift()?.({}); await new Promise((r) => setTimeout(r, 5)); });
  await click(opt()[1]);
  assert.deepEqual(m.calls.map((c) => c.body.choices), [[0], [0, 2], [0, 1, 2]]);
});

// ── 2차 독립 검토에서 나온 것(2026-12-24) ──
test('폰: 쓰던 것을 채워 연 시트를 모두 비우면 묻지 않고 닫혀요(사다리·게임)', async (t) => {
  let closed = 0;
  const m = await mountSheet(t, (await load('/src/ui/Ladder.jsx')).LadderSheet, { kept: { title: '커피', rows: [{ player: '지영', result: '당첨' }, { player: '민수', result: '꽝' }, { player: '하린', result: '꽝' }] }, onKeep: noop, onClose: () => { closed++; } });
  await act(async () => props(m.box().querySelectorAll('input').at(-1)).onChange({ target: { value: '' } }));
  await dismiss(m);
  assert.deepEqual([closed, ask(m)], [1, false]);
});

test('폰 시트: 쓴 내용을 직접 알리는 시트는 그 값만 보고, 알리지 않는 시트는 글 칸이 바뀌었는지 봐요', () => {
  const src = fs.readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  assert.match(src, /if \(dirty \?\? watch\.current\?\.changed\(\)\)/);
  assert.doesNotMatch(src, /full = false, dirty = false/);
});

for (const kind of ['dice', 'ladder']) test(`폰 쓰던 게임(${kind}): 답을 못 받고 나갔다가 그대로 다시 열어 올리면 같은 번호예요`, async (t) => {
  const { dropGame, keepGame, keptGame } = await load('/@fs' + fileURLToPath(new URL('../../app/src/lib/gameDrafts.js', import.meta.url)));
  const Comp = kind === 'dice' ? (await load('/src/ui/Game.jsx')).GameSetupSheet : (await load('/src/ui/Ladder.jsx')).LadderSheet;
  const over = () => ({ type: kind, initial: keptGame(1, 1, kind), kept: keptGame(1, 1, kind), onKeep: (v) => keepGame(1, 1, kind, v), onBack: noop });
  const ids = [];
  const reply = async (method, _path, b) => { if (method === 'POST') { ids.push(b.clientId); throw new Error('끊겼어요'); } return {}; };
  const m = await mountSheet(t, Comp, over(), reply);
  let n = 0;
  const room = { on: noop, off: noop, prefs: { get: () => null, set: noop }, api: async (method, path, body) => reply(method, path, body) };
  const again = () => m.render(React.createElement(Comp, { key: n++, open: true, room, roomId: 1, me, members, onClose: noop, toast: noop, ...over() }));
  const write = async () => {
    const add = byText(m.box(), 'button', '제목 붙이기'); // 제목 칸은 눌러야 열려요
    if (add) await act(async () => props(add).onClick(ev()));
    await act(async () => props(m.box().querySelectorAll('input').at(-1)).onChange({ target: { value: '커피' } }));
  };
  const post = () => act(async () => { const b = m.foot().querySelectorAll('button').at(-1); props(b).onClick(ev({ currentTarget: b })); await new Promise((r) => setTimeout(r, 800)); });
  await write();
  await post();
  await again();
  await post();
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  dropGame(1, 1, kind);
  await again();
  await write();
  await post();
  assert.notEqual(ids[2], ids[0]);
});

test('폰: 쓰던 게임에 고른 사람이 채널을 나갔으면 지금 있는 사람만 올라가요(칸 비중도 함께)', async (t) => {
  const m = await setup(t, { type: 'wheel', initial: { source: 'people', people: [1, 99, 2, 3], weighted: true, weights: [1, 2, 3, 4] } });
  assert.match(m.box().textContent, /항목3\/12/);
  await click(byText(m.foot(), 'button', '돌리기'));
  const game = m.calls.find((c) => c.method === 'POST')?.body.game;
  assert.deepEqual([game?.labels, game?.config.weights], [['지영', '민수', '하린'], [1, 3, 4]]);
});

test('폰: 쓰던 오목의 상대가 채널을 나갔으면 다시 고르게 해요', async (t) => {
  const m = await setup(t, { type: 'omok', initial: { opponent: 99 } });
  await click(m.foot().querySelectorAll('button').at(-1));
  assert.equal(m.calls.filter((c) => c.method === 'POST').length, 0);
  assert.match(m.foot().querySelector('.inline-error').textContent, /상대를 선택해 주세요/);
});

test('폰 AI 제안: 서버가 거절한 뒤 고쳐 올리면 제안의 번호로 올라가요', async (t) => {
  const { default: ActivityPreview } = await load('/src/ui/ActivityPreview.jsx');
  const sent = [];
  const post = async (b) => { sent.push(b); if (sent.length === 1) throw Object.assign(new Error('거절했어요'), { status: 409 }); };
  const m = await mountSheet(t, ActivityPreview, { proposal: { kind: 'poll', draft: LUNCH }, sourceId: 5, revision: 1, meId: 1, post });
  const go = (el) => act(async () => { props(el).onClick(ev({ currentTarget: el })); await new Promise((r) => setTimeout(r, 800)); });
  await go(byText(m.box(), 'button', '올리기'));
  await click(byText(m.box(), 'button', '수정'));
  const title = m.box().querySelectorAll('input').find((b) => props(b).value === '점심');
  await act(async () => props(title).onChange({ target: { value: '저녁' } }));
  await go(byText(m.foot(), 'button', '투표 올리기'));
  assert.deepEqual(sent.map((b) => [b.poll.question, b.clientId]), [['점심', 'activity-draft-5-1'], ['저녁', 'activity-draft-5-1']]);
});

test('폰 돌림판: 도는 중의 세 줄과 결과 칸의 높이가 같아 멈출 때 카드가 뛰지 않아요', () => {
  const c = css('games.css');
  assert.match(c, /\.wheel-result \{[^}]*justify-content: center; min-height: 92px;/);
  assert.match(c, /\.wheel-wait \{ line-height: 20px; \}/);
  assert.match(c, /\.wheel-skip \{ margin-top: -8px; \}/);
});

// ── 3차 독립 검토에서 나온 것(2026-12-24) ──
for (const [kind, file, name] of [['dice', 'Game', 'GameSetupSheet'], ['ladder', 'Ladder', 'LadderSheet'], ['poll', 'Poll', 'PollSheet']]) {
  test(`폰 만들기 시트(${kind}): 올리는 동안 [다른 게임]·[취소]와 닫는 길이 모두 꺼지고, 실패하면 다시 켜져요`, async (t) => {
    const Comp = (await load(`/src/ui/${file}.jsx`))[name];
    let closed = 0; let back = 0; let fail;
    const over = kind === 'poll' ? { draft: LUNCH } : { type: 'dice', onBack: () => { back++; } };
    const m = await mountSheet(t, Comp, { ...over, onClose: () => { closed++; } }, (method) => (method === 'POST' ? new Promise((_, no) => { fail = no; }) : Promise.resolve({})));
    const [leave, post] = m.foot().querySelectorAll('button');
    const off = () => !!props(leave).disabled;
    const x = () => m.box().querySelectorAll('.sheet-cancel').at(-1);
    assert.equal(off(), false);
    await act(async () => { props(post).onClick(ev({ currentTarget: post })); await new Promise((r) => setTimeout(r, 5)); });
    assert.equal(off(), true, '올리는 중에 나갈 수 있어요');
    assert.equal(props(x())['aria-disabled'], true);
    // ×(Android 뒤로 가기도 이 단추), Esc, 바깥 누르기
    const back2 = m.box().querySelectorAll('.sheet-back').at(-1);
    await act(async () => {
      props(x()).onClick(ev());
      props(m.box().querySelectorAll('.sheet').at(-1)).onKeyDown(ev({ key: 'Escape' }));
      props(back2).onPointerDown({ target: back2, currentTarget: back2 }); props(back2).onClick({ target: back2, currentTarget: back2 });
    });
    assert.deepEqual([closed, back, ask(m)], [0, 0, false]);
    await act(async () => { fail(new Error('끊겼어요')); await new Promise((r) => setTimeout(r, 5)); });
    assert.equal(off(), false);
    assert.equal(props(x())['aria-disabled'], undefined);
    await click(x());
    assert.equal(closed, 1);
    await act(async () => { await new Promise((r) => setTimeout(r, 450)); }); // 단추의 처리 중 표시가 끝날 때까지
  });
}

test('폰 시트: 보내는 동안(locked)에는 끌어도 움직이지 않아요', () => {
  const src = fs.readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  assert.match(src, /if \(!c\.open \|\| c\.asking \|\| c\.locked \|\|/);
});

test('폰 돌림판 카드: 끝난 회차도 도는 동안에는 읽기용 글이 "돌리는 중"이에요', async (t) => {
  const { GameCard } = await load('/src/ui/Game.jsx');
  const game = (n, status) => ({ id: 7101, roomId: 1, v: n, type: 'wheel', status, players: [], startPlayers: [], startedAt: '2020-01-01T00:00:00Z', config: { count: 2, anyone: true }, state: { rounds: Array.from({ length: n }, () => ({ index: 1, by: 2, at: 0 })) }, moves: [] });
  const draw = (g) => ({ m: { id: 7101, roomId: 1, game: g }, meta: { type: 'wheel', labels: ['국밥', '마라탕'] }, people: new Map([[2, { name: '민수' }]]) });
  const style = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => (name === '--dur-spin' ? '2400ms' : '60ms') });
  const spin = heldTimers(t, 2400); // 멈추는 때를 시험이 정함: 그리는 데 오래 걸려도 도는 동안을 봐요
  t.after(() => { globalThis.getComputedStyle = style; });
  const m = await mountSheet(t, GameCard, draw(game(4, 'running')));
  globalThis.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const motion = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { globalThis.matchMedia = motion; });
  const says = () => m.container.querySelectorAll('.sr-only').at(-1).textContent;
  await m.render(React.createElement(GameCard, { room: { api: async () => ({}) }, me, toast: noop, ...draw(game(5, 'ended')) }));
  assert.deepEqual([says(), spin.size], ['돌리는 중', 1]);
  await act(async () => { spin.fire(); });
  assert.equal(says(), '마라탕 · 5회차');
});
