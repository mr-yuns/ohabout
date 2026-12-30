// 게임 화면 점검(2026-12-22 QA)에서 찾은 문제: 두 앱이 같이 쓰는 게임 부품. 번호는 점검 기록의 번호예요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const load = (p) => server.ssrLoadModule(p);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** 요소에 붙은 React 처리기(작은 문서에는 실제 이벤트 길이 없어 바로 불러요) */
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const ev = (over = {}) => ({ preventDefault() {}, stopPropagation() {}, ...over });

test('PA3c-18 비밀 칸(폰): 오래 누르다 손을 떼면 뒤따라오는 누름에도 바로 가려지고, 화면 읽기의 두 번 누르기만 3초 보여요', async (t) => {
  const { SecretReveal } = await load('/src/components/SecretGames.jsx');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const m = await mountMini(t, act);
  await m.render(React.createElement(SecretReveal, { mode: 'phone', label: '내 역할' }, '떡볶이'));
  const btn = () => m.container.querySelector('button');
  const seen = () => m.container.textContent.includes('떡볶이');
  // 화면 읽기: 누르고 있기 없이 누름만 와요
  await act(async () => props(btn()).onClick(ev()));
  assert.equal(seen(), true);
  await act(async () => t.mock.timers.tick(3200));
  assert.equal(seen(), false);
  // 손가락: 누르는 동안만. 2초 누르다 떼면 click 이 이어서 와요
  await act(async () => props(btn()).onPointerDown(ev()));
  assert.equal(seen(), true);
  await act(async () => t.mock.timers.tick(2000));
  assert.equal(seen(), true);
  await act(async () => { props(btn()).onPointerUp(ev()); props(btn()).onClick(ev()); });
  assert.equal(seen(), false, '손을 뗐는데 비밀이 그대로 보여요');
  // 밀려나 취소된 누름 뒤에도 화면 읽기는 그대로 돼요
  await act(async () => { props(btn()).onPointerDown(ev()); props(btn()).onPointerCancel(ev()); });
  await act(async () => t.mock.timers.tick(1500));
  await act(async () => props(btn()).onClick(ev()));
  assert.equal(seen(), true);
});

// ── 말놀이·숨은 역할 카드 몸 ──
const NAMES = new Map([[1, '지영'], [2, '민수'], [3, '하린'], [4, '도윤'], [5, '서준']]);
const nameOf = (id) => NAMES.get(id) || '누구';
const face = (id) => React.createElement('i', { key: id });
const noop = () => {};
const word = async (game, over = {}) => {
  const { WordBody } = await load('/src/components/WordGames.jsx');
  return renderToStaticMarkup(React.createElement(WordBody, { game: { id: 9, roomId: 1, players: [{ userId: 1 }, { userId: 2 }], startPlayers: [1, 2], startedAt: '2026-12-23T00:00:00Z', referee: { userId: 1, ai: 'claude' }, ...game }, meta: {}, nameOf, face, meId: 1, live: true, now: Date.now(), api: noop, toast: noop, members: [], ...over }));
};
const secret = async (game, over = {}) => {
  const { SecretBody } = await load('/src/components/SecretGames.jsx');
  return renderToStaticMarkup(React.createElement(SecretBody, { game: { id: 9, roomId: 1, players: [1, 2, 3].map((userId) => ({ userId })), startPlayers: [1, 2, 3], startedAt: '2026-12-23T00:00:00Z', status: 'running', ...game }, nameOf, face, meId: 1, live: true, now: Date.now(), api: noop, toast: noop, members: [], ...over }));
};
const count = (html, text) => html.split(text).length - 1;

test('MA3c-07 퀴즈: 정답을 공개하는 동안 끝내도 마지막 문제와 정답은 한 번만 보여요', async () => {
  const past = [{ q: '가장 큰 행성은?', answer: '목성', choices: ['화성', '목성', '금성', '토성'], right: 1, answers: {} }];
  const html = await word({ type: 'quiz', status: 'ended', phase: 'a-1', state: { q: 1, total: 5, format: 'choice', past, scores: { 1: 1, 2: 0 } }, result: { stopped: true, scores: { 1: 1, 2: 0 } } });
  assert.equal(count(html, '가장 큰 행성은?'), 1);
});

test('MA3c-08 스무고개를 중간에 끝내면 끝난 카드에 "여기서 끝냈어요"가 있어요', async () => {
  const html = await word({ type: 'twenty', status: 'ended', phase: 'ask', state: { category: '음식', left: 14, log: [] }, result: { stopped: true } });
  assert.doesNotMatch(html, /여기서 끝냈어요/, '결과는 카드 머리 아래 한 줄에만');
  const { headResult } = await load('/src/lib/games.js');
  assert.match(headResult({ id: 1, type: 'twenty', status: 'ended', state: {}, result: { stopped: true } }, nameOf), /여기서 끝냈어요/);
});

test('DP-94 끝난 말놀이는 순위가 지난 문제보다 먼저예요(결과 한 줄은 카드 머리 바로 아래)', async () => {
  const past = [{ q: '가장 큰 행성은?', answer: '목성', choices: [], right: 1, answers: {} }];
  const html = await word({ type: 'quiz', status: 'ended', phase: 'q-1', state: { q: 1, total: 1, format: 'short', past, scores: { 1: 1, 2: 0 } }, result: { scores: { 1: 1, 2: 0 }, winners: [1] } });
  assert.ok(html.includes('game-rows') && html.indexOf('game-rows') < html.indexOf('가장 큰 행성은?'));
});

test('PA3c-25 끝난 끝말잇기에도 마지막에 진 까닭이 남고, 심판은 별칭으로 불러요', async () => {
  const state = { chain: [{ word: '기차', by: 1 }], last: { by: 2, word: '차꿍', ok: false, reason: '사전에 없는 낱말이에요', lives: 0 }, lives: { 1: 1, 2: 0 } };
  const html = await word({ type: 'wordchain', status: 'ended', phase: 't-1', state, result: { winner: 1, winners: [1] } });
  assert.match(html, /차꿍/);
  const { makingText, pauseText, refereeChoices } = await load('/src/lib/wordGames.js');
  const members = [{ userId: 1, name: '지영', ai: 'claude', online: true, botAlias: '도우미' }, { userId: 2, name: '민수', ai: 'codex', online: true, botAlias: '척척이' }];
  const botOf = (id) => members.find((x) => x.userId === id)?.botAlias || '';
  const game = { type: 'quiz', referee: { userId: 2 }, state: { job: { task: 'make_quiz', at: Date.now() } }, phase: 'make', status: 'running' };
  assert.match(makingText(game, nameOf, botOf), /^척척이가 /);
  assert.match(makingText(game, nameOf), /^민수님의 봇이 /);
  assert.match(pauseText({ ...game, status: 'paused', state: { paused: { reason: 'noAnswer' } } }, nameOf, false, botOf), /척척이/);
  assert.deepEqual(refereeChoices(members, 1).map((c) => c.alias), ['도우미', '척척이']);
});

test('PA3c-21 문제를 준비하는 동안 같은 말은 알약과 본문 한 줄뿐이고, 심판 줄에는 또 적지 않아요', () => {
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.doesNotMatch(read(p), /game-ref-busy/, p);
});

test('MA3c-03·DM-72 고를 수 없는 봇은 접어 두고, 고를 봇이 없으면 켜는 곳을 한 문장으로 알려요', async () => {
  const { RefereePicker } = await load('/src/components/WordGames.jsx');
  const { HostPicker } = await load('/src/components/SecretGames.jsx');
  const off = { userId: 3, name: '하린', ai: 'claude', online: false };
  const on = { userId: 1, name: '지영', ai: 'claude', online: true, botAlias: '도우미' };
  const draw = (C, members, over = {}) => renderToStaticMarkup(React.createElement(C, { members, meId: 1, dm: false, value: 1, onChange: noop, ...over }));
  const both = draw(RefereePicker, [on, off]);
  assert.equal(count(both, 'role="radio"'), 1, '고를 수 있는 봇만 누르는 줄');
  assert.match(both, /aria-expanded="false"[^>]*><span>선택할 수 없는 봇 1개/);
  assert.doesNotMatch(both, /하린/);
  const none = draw(RefereePicker, [off], { value: null });
  assert.match(none, /입력칸의 내 봇을 켜면 시작할 수 있어요\./);
  assert.equal(count(none, 'role="radio"'), 0);
  const host = draw(HostPicker, [on, off], { value: 'none' });
  assert.equal(count(host, 'role="radio"'), 2, '내 봇과 [심판 없이]');
  assert.doesNotMatch(host, /하린/);
});

test('PA3c-23 [여기서 끝내기]는 한 번 물은 뒤에만 끝내요', async (t) => {
  const { WordBody } = await load('/src/components/WordGames.jsx');
  const calls = [];
  const Ask = ({ title, onConfirm }) => React.createElement('div', { 'data-ask': '' }, title, React.createElement('button', { 'data-yes': '', onClick: onConfirm }, '끝내기'));
  const m = await mountMini(t, act);
  await m.render(React.createElement(WordBody, { game: { id: 9, roomId: 1, type: 'quiz', status: 'paused', phase: 'q-1', createdBy: 1, players: [{ userId: 1 }], startPlayers: [1], startedAt: 'x', referee: { userId: 1 }, state: { paused: { reason: 'noAnswer' }, past: [], scores: {} } }, meta: {}, nameOf, face, meId: 1, live: true, now: 0, api: async (...a) => { calls.push(a); return {}; }, toast: noop, members: [], Ask }));
  const end = [...m.container.querySelectorAll('button')].find((b) => b.textContent.includes('여기서 끝내기'));
  await act(async () => props(end).onClick(ev()));
  assert.equal(calls.length, 0, '묻지 않고 바로 끝냈어요');
  assert.match(m.container.textContent, /여기서 끝낼까요\?/);
  await act(async () => props(m.container.querySelector('[data-yes]')).onClick(ev()));
  assert.match(String(calls[0]?.[1]), /\/end$/);
});

test('PA3c-20 투표 목록의 내 줄에는 "나"가 한 번만, 까닭은 "선택할 수 없어요"', async () => {
  const html = await secret({ type: 'mafia', phase: 'vote-1', state: { n: 1, alive: [1, 2, 3], dead: [], ballots: {} } });
  const mine = html.match(/<button[^>]*class="secret-vote[^>]*>(?:(?!<\/button>).)*지영(?:(?!<\/button>).)*<\/button>/s)?.[0] || '';
  assert.equal(count(mine, '>나<'), 1);
  assert.match(mine, /<span class="sr-only">선택할 수 없어요<\/span>/); // 흐린 내 줄은 보기만 해도 알 수 있어 화면 읽기에만 알려요
});

test('마피아 낮·투표: [바로 투표]와 [기권]은 단추 하나가 지금 수까지 말하고 같은 말을 글로 또 적지 않아요', async () => {
  const day = await secret({ type: 'mafia', phase: 'day-1', state: { n: 1, alive: [1, 2, 3, 4], dead: [], skip: [2] } });
  assert.equal(count(day, '바로 투표'), 1);
  assert.match(day, /<button[^>]*aria-pressed="false"[^>]*>바로 투표 1\/3<\/button>/);
  const vote = await secret({ type: 'mafia', phase: 'vote-1', state: { n: 1, alive: [1, 2, 3], dead: [], ballots: { 1: 0 } } });
  assert.equal(count(vote, '기권'), 1);
  assert.match(vote, /<button[^>]*aria-pressed="true"[^>]*>기권 1<\/button>/);
});

test('DP-87 라이어 지목: 설명은 그 사람 이름 아래에 있고 위 목록으로 또 나오지 않아요', async () => {
  const html = await secret({ type: 'liar', phase: 'vote-1', state: { topic: '음식', lines: [{ by: 2, text: '맵고 빨개요' }, { by: 3, text: '분식집에 있어요' }], order: [1, 2, 3], vote: { round: 1, candidates: null, ballots: {} } } });
  assert.equal(count(html, '맵고 빨개요'), 1);
  assert.doesNotMatch(html, /class="secret-lines"/);
});

for (const [id, again] of [[77, false], [79, true]]) test(`DP-87 마피아 밤: ${again ? '방을 나갔다 와도 끝낸 표시가 남아요' : '닫기만 하면 그대로고, 시민은 [확인]을 한 번 눌러야 누구나 같은 "골랐어요"로 바뀌어요'}`, async (t) => {
  const { SecretBody } = await load('/src/components/SecretGames.jsx');
  const Panel = ({ onClose, children }) => React.createElement('div', { 'data-panel': '' }, React.createElement('button', { 'data-x': '', onClick: onClose }), children);
  const m = await mountMini(t, act);
  const game = { id, roomId: 1, type: 'mafia', status: 'running', phase: 'night-1', players: [1, 2, 3].map((userId) => ({ userId })), startPlayers: [1, 2, 3], startedAt: 'x', state: { n: 1, alive: [1, 2, 3], dead: [] } };
  const draw = (key) => m.render(React.createElement(SecretBody, { key, game, nameOf, face, meId: 1, live: true, now: 0, api: noop, toast: noop, members: [], Panel }));
  await draw('a');
  const act1 = () => [...m.container.querySelectorAll('button')].find((b) => /밤 행동|다시 선택/.test(b.textContent));
  assert.match(act1().className, /primary/);
  await act(async () => props(act1()).onClick(ev()));
  await act(async () => props(m.container.querySelector('[data-x]')).onClick(ev()));
  assert.doesNotMatch(m.container.textContent, /골랐어요/, '닫기만 했는데 끝낸 것이 됐어요');
  assert.match(act1().className, /primary/);
  await act(async () => props(act1()).onClick(ev()));
  await act(async () => props([...m.container.querySelector('[data-panel]').querySelectorAll('button')].find((b) => b.textContent === '확인')).onClick(ev()));
  assert.match(m.container.textContent, /골랐어요 · 아침을 기다려요/);
  assert.doesNotMatch(act1().className, /primary/);
  if (!again) return;
  await draw('b'); // 다른 방에 갔다 온 것처럼 새로 그려요
  assert.match(m.container.textContent, /골랐어요 · 아침을 기다려요/);
});

test('마피아 밤: 마피아도 경찰처럼 나를 고를 수 없어서, 고른 뒤에 "마피아끼리는"이라고 막히지 않아요', async (t) => {
  const { SecretBody } = await load('/src/components/SecretGames.jsx');
  const Panel = ({ children }) => React.createElement('div', { 'data-panel': '' }, children);
  const game = { id: 78, roomId: 1, type: 'mafia', status: 'running', phase: 'night-1', players: [1, 2, 3, 4].map((userId) => ({ userId })), startPlayers: [1, 2, 3, 4], startedAt: 'x', state: { n: 1, alive: [1, 2, 3, 4], dead: [] } };
  const { putPrivate } = await load('/src/lib/games.js');
  putPrivate(78, { secrets: { role: { role: 'mafia', mates: [2] } } });
  const m = await mountMini(t, act);
  await m.render(React.createElement(SecretBody, { game, nameOf, face, meId: 1, live: true, now: 0, api: noop, toast: noop, members: [], Panel }));
  await act(async () => props([...m.container.querySelectorAll('button')].find((b) => /밤 행동/.test(b.textContent))).onClick(ev()));
  const rows = [...m.container.querySelectorAll('[role="radio"]')];
  assert.deepEqual(rows.map((r) => !!props(r).disabled), [true, true, false, false]);
  assert.equal(rows[0].querySelector('small').textContent, ''); // 흐린 내 줄은 보기만 해도 알 수 있어 화면 읽기에만 알려요
  assert.equal(rows[0].querySelector('.sr-only').textContent, '선택할 수 없어요');
});

test('DP-94 끝난 마피아: 이긴 편부터 편별로 나누고 줄마다 색을 칠하지 않아요', async () => {
  const html = await secret({ type: 'mafia', status: 'ended', phase: 'day-2', state: { n: 2, alive: [1, 2], dead: [{ id: 3, how: 'vote', n: 1 }] }, result: { winner: 'citizens', reason: 'x', roles: { 1: 'police', 2: 'citizen', 3: 'mafia' }, nights: [] } });
  assert.match(html, /시민 편 2명 · 이김/);
  assert.match(html, /마피아 1명 · 짐/);
  assert.ok(html.indexOf('시민 편 2명') < html.indexOf('마피아 1명'));
  assert.doesNotMatch(html, /game-row win/);
});

test('PA3c-13 폰: 게임 카드의 누르는 줄은 44pt(--tap)를 따라요', () => {
  assert.match(read('src/components/gameSetup.css'), /\.gs-bot, \.gs-rest \{[^}]*min-height: var\(--tap, 36px\)/);
  assert.match(read('../mobile/src/ui/games.css'), /\.game-acts \.btn \{[^}]*min-height: var\(--tap\)/);
  assert.match(read('src/components/wordGames.css'), /\.word-body\.phone \.word-seg button \{ min-height: var\(--tap, 0\)/);
  assert.match(read('src/components/secretGames.css'), /\.secret-vote, \.secret-night-row \{[^}]*min-height: var\(--tap, 36px\)/);
});

test('PA3c-27 폰에 없는 단추 모양(btn small)을 쓰지 않아요', () => {
  for (const p of ['src/components/WordGames.jsx', 'src/components/SecretGames.jsx']) assert.doesNotMatch(read(p), /'btn small/, p);
});

// ── 바로 결정 네 게임 ──
const quick = async (game, over = {}) => {
  const { QuickBody } = await load('/src/components/GameBodies.jsx');
  return renderToStaticMarkup(React.createElement(QuickBody, { game: { id: 5, roomId: 1, players: [1, 2, 3].map((userId) => ({ userId })), startPlayers: [1, 2, 3], startedAt: '2026-12-23T00:00:00Z', ...game }, meta: over.meta || {}, nameOf, face, meId: 1, live: true, ...over }));
};

test('MA3c-06 제비뽑기가 끝났는데 접힌 제비가 남지 않고, 나간 사람 몫의 결과를 알려요', async () => {
  const base = { type: 'lots', status: 'ended', config: { wins: 1, reveal: 'each' }, state: { total: 3, picks: [{ userId: 1, ticket: 0 }, { userId: 2, ticket: -1 }] } };
  const { lotsView } = await load('/src/lib/games.js');
  const view = (over) => lotsView({ ...base, startPlayers: [1, 2, 3], ...over }, null, []);
  const a = view({ result: { winners: [1], total: 3 } }).cells;
  assert.equal(a.some((c) => c.folded), false, '끝난 카드에 접힌 제비가 남았어요');
  assert.deepEqual([a[2].userId, a[2].ticket], [3, -1], '남은 당첨이 없으면 꽝');
  const b = view({ state: { total: 3, picks: [{ userId: 1, ticket: -1 }, { userId: 2, ticket: -1 }] }, result: { winners: [], unclaimed: 1, total: 3 } }).cells;
  assert.equal(b[2].ticket, 0, '남은 당첨이 그 사람 몫');
  const c = view({ state: { total: 3, picks: [{ userId: 1, ticket: -1 }] }, result: { winners: [], unclaimed: 1, total: 3 } }).cells;
  assert.deepEqual(c.slice(1).map((x) => x.ticket), [null, null], '섞여 있으면 모르는 채로');
  assert.equal(view({ status: 'running', result: null }).cells[2].folded, true, '진행 중에는 그대로 접힌 제비');
  assert.match(await quick({ ...base, result: { winners: [1], total: 3 } }), /하린[\s\S]*뽑기 전에 나감/);
});

test('DM-73 돌림판: 한 번이면 결과와 돌린 사람만, 두 번부터 지난 결과를 가까운 것부터 모두 적어요. 아래쪽 글은 바로 서요', async () => {
  const { wheelUpsideDown } = await load('/src/components/GameBodies.jsx');
  assert.deepEqual([0, 89, 91, 180, 269, 271, 360 + 180, -180].map(wheelUpsideDown), [false, false, true, true, true, false, true, true]);
  const meta = { labels: ['김밥', '국밥'] };
  const wheel = (rounds) => quick({ type: 'wheel', status: 'running', config: { count: 2, anyone: true }, state: { rounds } }, { meta });
  const one = await wheel([{ index: 1, by: 2, at: 0 }]);
  assert.doesNotMatch(one, /회차|wheel-rounds/);
  assert.match(one, /민수 님이 돌렸어요/);
  const two = await wheel([{ index: 1, by: 2, at: 0 }, { index: 0, by: 1, at: 0 }]);
  assert.match(two, /<h4[^>]*>지난 결과<\/h4>/);
  assert.doesNotMatch(two, /회차/, '회차는 카드 위 알약이 말해요');
  assert.equal(count(two.slice(two.indexOf('wheel-rounds')), '<li'), 1, '지난 것만');
  const many = await wheel([0, 1, 0, 1, 0].map((index, i) => ({ index, by: 1 + (i % 3), at: 0 })));
  assert.deepEqual([...many.slice(many.indexOf('wheel-rounds')).matchAll(/<li>(.*?)<\/li>/g)].map((x) => x[1].replace(/<[^>]+>/g, '')), ['국밥 · 지영', '김밥 · 하린', '국밥 · 민수', '김밥 · 지영'], '다섯 번이면 앞의 넷 모두');
});

test('DM-73 가위바위보 결과의 말은 "뽑혔어요"와 "통과"뿐이에요', async () => {
  const round = { round: 1, hands: { 1: 'rock', 2: 'scissors', 3: 'rock' }, draw: false, win: 'rock', out: [1, 3] };
  const html = await quick({ type: 'rps', status: 'ended', config: { target: 'lose' }, state: { round: 1, rounds: [round], alive: [2] }, result: { target: 'lose', userId: 2, loser: 2 } });
  assert.doesNotMatch(html, />(빠짐|짐|이김)</);
  assert.equal(count(html, '>통과<'), 2);
  assert.equal(count(html, '>뽑혔어요<'), 1);
});

test('PA3c-12 폰의 가위바위보에는 자판 숫자가 없어요', async () => {
  const game = { type: 'rps', status: 'running', config: { target: 'lose' }, waiting: [1], state: { round: 1, rounds: [], alive: [1, 2, 3], thrown: [] } };
  assert.match(await quick(game, { canThrow: true }), /1·2·3 키/);
  const phone = await quick(game, { canThrow: true, touch: true });
  assert.doesNotMatch(phone, /1·2·3|<small>1<\/small>/);
  assert.match(read('../mobile/src/ui/Game.jsx'), /busy=\{!!busy\} touch/);
});

test('결정 43·44: 고른 손을 단추 이름에("바위 내기"), 시작 전에 취소된 모집은 회색 한 줄', async () => {
  const { cancelLine, recruitGone } = await load('/src/lib/games.js');
  const gone = (type, over = {}) => cancelLine({ type, status: 'cancelled', startedAt: null, ...over });
  assert.equal(gone('dice'), '주사위 모집을 취소했어요');
  assert.equal(gone('omok'), '오목 도전을 취소했어요');
  assert.equal(gone('marble'), '핀볼 경주를 취소했어요');
  assert.equal(gone('dice', { cancelReason: 'idle' }), '주사위 모집이 30분 동안 시작되지 않아 취소됐어요');
  assert.deepEqual([recruitGone({ status: 'cancelled' }), recruitGone({ status: 'cancelled', startedAt: 'x' })], [true, false]);
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) {
    assert.match(read(p), /t\('games\.act\.throwHand', \{ hand: RPS_HAND_NAMES\[pick\] \}\)/, p);
    assert.match(read(p), /className="game-gone"/, p);
  }
});

test('PA3c-19 마피아의 낮: 쓰던 글이 있거나 창이 열려 있으면 토론 화면으로 저절로 넘기지 않아요', async () => {
  const { handsBusy } = await load('/src/lib/games.js');
  const doc = ({ active = null, areas = [], dialog = false } = {}) => ({ activeElement: active, querySelectorAll: (q) => (q === 'textarea' ? areas : dialog ? [{ closest: () => (dialog === 'covered' ? {} : null) }] : []) });
  const area = (value) => ({ tagName: 'TEXTAREA', value });
  assert.equal(handsBusy(doc()), false);
  assert.equal(handsBusy(doc({ dialog: true })), true);
  assert.equal(handsBusy(doc({ dialog: 'covered' })), false, '다른 화면에 가려진 채 남은 시트');
  assert.equal(handsBusy(doc({ areas: [area('쓰던 글')] })), true);
  assert.equal(handsBusy(doc({ active: area(''), areas: [area('')] })), false, 'Mac: 빈 입력칸의 포커스는 늘 있어요');
  assert.equal(handsBusy(doc({ active: area(''), areas: [area('')] }), { focus: true }), true, '폰: 키보드가 올라와 있어요');
});

// ── 고르기·설정 창 ──
Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: noop }); // 나눔 단추의 미끄러짐이 써요(작은 문서엔 자리 재기가 없어 돌리지 않아요)
const byText = (root, tag, text) => root.querySelectorAll(tag).find((el) => el.textContent.includes(text));
/** 방 서버를 흉내 낸 Mac 창을 띄워요. api(method, path, body) */
async function mountMac(t, Comp, over, api) {
  const m = await mountMini(t, act);
  Object.assign(globalThis.window, { room: { api, on: noop, off: noop }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  await m.render(React.createElement(Comp, { roomId: 1, onClose: noop, onPick: noop, onToast: noop, me: { id: 1, name: '지영' }, members: [{ userId: 2, name: '민수' }, { userId: 3, name: '하린' }], ...over }));
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  return { ...m, box: () => globalThis.document.body };
}
const live = (n) => ({ games: Array.from({ length: n }, (_, i) => ({ id: i + 1, status: 'running' })) });

test('MA3c-09·DM-71 세 판이 다 찼으면 까닭은 위에 한 번만, 칸에는 원래 설명이 그대로 있고 묶음은 셋이에요', async (t) => {
  const { GamePicker } = await load('/src/components/Game.jsx');
  const { GAME_GROUPS } = await load('/core/games/index.mjs');
  assert.deepEqual(GAME_GROUPS.map((g) => g.label), ['바로 정하기', '봇과 하는 말놀이', '함께 하는 게임']);
  const m = await mountMac(t, GamePicker, {}, async () => live(3));
  const text = m.box().textContent;
  assert.equal(count(text, '게임은 한 번에 3개까지 할 수 있어요'), 1);
  const dice = byText(m.box(), 'button', '주사위');
  assert.equal(props(dice).disabled, true);
  assert.match(dice.textContent, /1~10명 · 30초/);
  assert.doesNotMatch(dice.textContent, /진행 중인 게임/);
  assert.equal(!!props(byText(m.box(), 'button', '사다리')).disabled, false);
});

test('1:1 고르기: 할 수 없는 게임 아홉 칸에 같은 말을 되풀이하지 않고, 할 수 있는 것만 두고 한 줄로 알려요', async (t) => {
  const { GamePicker } = await load('/src/components/Game.jsx');
  const m = await mountMac(t, GamePicker, { dm: true }, async () => live(0));
  const tiles = m.box().querySelectorAll('.game-tile');
  assert.deepEqual(tiles.map((b) => b.querySelector('b').textContent), ['돌림판', '주사위', '가위바위보', '오목']);
  assert.ok(tiles.every((b) => !props(b).disabled));
  assert.equal(m.box().querySelector('.game-pick-more').textContent, '나머지 게임 9개는 채널에서 할 수 있어요');
  assert.equal(count(m.box().textContent, '채널에서'), 1);
});

test('핀볼 결과: 구슬이 많으면 카드에는 앞 다섯과 내 구슬만, 나머지는 눌러서 펼쳐요', async (t) => {
  const { MarbleResult } = await load('/src/components/MarbleRace.jsx');
  const n = 30; const order = Array.from({ length: n }, (_, i) => i);
  const names = { labels: order.map((i) => `구슬 ${i + 1}`), letters: order.map((i) => String(i + 1)), me: 20 };
  const game = (rule) => ({ id: 4, type: 'marble', status: 'ended', config: { rule, count: n }, result: { order, finishMs: order.map((i) => 8000 + i * 100) } });
  const m = await mountMini(t, act);
  await m.render(React.createElement(MarbleResult, { game: game('all'), names }));
  const root = globalThis.document.body;
  const ranks = () => root.querySelectorAll('.marble-rank').map((e) => e.textContent);
  assert.deepEqual(ranks(), ['1', '2', '3', '4', '5', '21']);
  const more = () => root.querySelector('.marble-more');
  assert.equal(more().textContent, '30개 모두 보기');
  await act(async () => { props(more()).onClick(ev()); });
  assert.equal(ranks().length, 30);
  assert.equal(more().textContent, '접기');
  // 1등만: 나머지 이름 줄도 앞 다섯까지
  const html = renderToStaticMarkup(React.createElement(MarbleResult, { game: game('first'), names }));
  assert.equal(count(html, '<i>'), 5);
  // 결과 시트·창(table)은 처음부터 모두
  assert.equal(count(renderToStaticMarkup(React.createElement(MarbleResult, { game: game('all'), names, table: true })), 'class="marble-rank"'), 30);
  assert.match(read('src/components/marble.css'), /\.marble-rank \{[^}]*white-space: nowrap/, '두 자리 순위가 두 줄로 꺾여요');
});

test('취소된 카드: 알약이 "취소됨"이라 본문에서 같은 말을 되풀이하지 않아요', async () => {
  const { MarbleBody } = await load('/src/components/MarbleRace.jsx');
  const off = { status: 'cancelled', state: {}, config: { count: 2 } };
  assert.doesNotMatch(await word({ ...off, type: 'wordchain' }), /취소/);
  for (const type of ['liar', 'mafia']) assert.doesNotMatch(await secret({ ...off, type }), /취소/);
  assert.equal(renderToStaticMarkup(React.createElement(MarbleBody, { game: { ...off, id: 4, type: 'marble', startedAt: 'x' }, meta: { labels: ['가', '나'] }, meId: 1 })), '');
  // 까닭이 있으면(30분 동안 아무 일 없음) 그 까닭은 남아요
  assert.match(await secret({ ...off, type: 'liar', cancelReason: 'idle' }), /30분 동안/);
});

test('제비뽑기: 하는 동안에만 남은 장수와 공개 방식을 한 줄로 알리고, 끝나거나 취소되면 "모두 뽑으면 공개해요"가 없어요', async () => {
  const lots = (status) => quick({ type: 'lots', status, config: { wins: 1, reveal: 'end' }, state: { total: 3, wins: 1, picks: [{ userId: 1, ticket: status === 'ended' ? 0 : undefined }] }, result: status === 'ended' ? { winners: [1] } : null });
  assert.match(await lots('running'), /모두 뽑으면 공개해요/);
  assert.match(await lots('running'), /남은 제비 2장 · 당첨 1장/);
  for (const status of ['ended', 'cancelled']) assert.doesNotMatch(await lots(status), /모두 뽑으면|남은 제비/);
});

test('고르기 칸: 좁은 폰에서 "30 / sec"처럼 단위만 다음 줄로 넘어가지 않아요', async () => {
  const { catalogLine } = await load('/src/lib/gameNames.js');
  assert.equal(catalogLine({ people: '1-10 players', time: '30 sec' }), '1-10\u00a0players · 30\u00a0sec');
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.match(read(p), /catalogLine\(entry\)/, p);
});

test('카드 알약은 게임·투표·사다리가 같은 크기이고, 주사위 합의 자릿수가 달라도 눈이 한 줄로 서요', () => {
  for (const p of ['src/components/PollParts.jsx', 'src/components/LadderParts.jsx']) assert.match(read(p), /className=(\{`|")game-pill/, p);
  assert.doesNotMatch(read('src/components/pollParts.css') + read('src/components/ladderParts.css'), /-pill/, '알약 모양은 게임 카드 것 하나예요');
  for (const p of ['src/styles.css', '../mobile/src/ui/games.css']) assert.match(read(p), /\.game-row-val b \{ min-width: 2ch; text-align: right;/, p);
});

test('영어: 투표 마감은 "Closes tomorrow …"(문장 가운데 큰 글자 없음), 사다리도 다른 게임처럼 Ended', async () => {
  const { default: en } = await import('../core/i18n/en/index.mjs');
  assert.equal(en.chat.poll.closesAt({ when: 'Tomorrow 8:05 PM' }), 'Closes tomorrow 8:05 PM');
  assert.equal(en.chat.poll.closesAt({ when: 'Today 8:05 PM' }), 'Closes today 8:05 PM');
  assert.equal(en.chat.poll.closesAt({ when: 'Tue, Dec 29, 8:05 PM' }), 'Closes Tue, Dec 29, 8:05 PM');
  assert.equal(en.chat.ladder.done, en.games.pill.ended);
});

test('PA3c-07 게임 목록을 못 받으면 "0/3"이라 하지 않고, 사람에게 시키지 않고 조용히 다시 받아요(D-24)', async (t) => {
  const { useLiveGames } = await load('/src/components/GameSetupParts.jsx');
  const wait = (ms) => act(async () => { t.mock.timers.tick(ms); for (let i = 0; i < 5; i++) await null; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = await mountMini(t, act);
  let calls = 0;
  const get = async () => { calls++; if (calls <= 2) throw Object.assign(new Error('x'), { code: 'internal' }); return live(3); };
  function Host() { const p = useLiveGames(get, 1); return React.createElement('p', null, `${p.live}`); }
  await m.render(React.createElement(Host));
  await wait(0);
  assert.equal(m.container.textContent, 'null');
  await wait(3000);
  assert.deepEqual([calls, m.container.textContent], [2, 'null']);
  await wait(8000);
  assert.deepEqual([calls, m.container.textContent], [3, '3']);
});

test('PA3c-07 수를 모르는 동안에도 고르기 창은 조용하고 게임을 고를 수 있어요', async (t) => {
  const { GamePicker } = await load('/src/components/Game.jsx');
  const box = (await mountMac(t, GamePicker, {}, async () => { throw Object.assign(new Error('x'), { code: 'internal' }); })).box();
  assert.doesNotMatch(box.textContent, /\d\/3|불러오지 못|다시 시도/);
  assert.equal(!!props(byText(box, 'button', '주사위')).disabled, false, '수를 몰라도 고를 수는 있어요');
});

test('D-24 게임을 모르는 옛 서버: 안내 글 대신 열 수 있는 사다리만 보여요', async (t) => {
  const { GamePicker } = await load('/src/components/Game.jsx');
  const m = await mountMac(t, GamePicker, {}, async () => { throw Object.assign(new Error('x'), { code: 'not_found' }); });
  const cards = m.box().querySelectorAll('button').map((b) => b.textContent).filter((x) => /명/.test(x));
  assert.equal(cards.length, 1);
  assert.match(cards[0], /사다리/);
  assert.doesNotMatch(m.box().textContent, /서버/);
});

test('MA3c-03 심판을 볼 봇이 없으면 [모집 올리기]가 꺼져 있고 할 일을 알려 줘요', async (t) => {
  const { GameSetupDialog } = await load('/src/components/Game.jsx');
  const m = await mountMac(t, GameSetupDialog, { type: 'wordchain' }, async () => ({}));
  const post = byText(m.box(), 'button', '모집 올리기');
  assert.ok(props(post).disabled || props(post)['aria-disabled'], '누르면 오류만 나와요');
  assert.match(m.box().textContent, /입력칸의 내 봇을 켜면 시작할 수 있어요/);
});

test('PA3c-08 당첨 수는 − n + 로 정하고, 끝 값에서는 더 누를 수 없어요', async (t) => {
  const { Stepper } = await load('/src/components/GameSetupParts.jsx');
  const m = await mountMini(t, act);
  const got = [];
  function Host() { const [v, setV] = React.useState(1); return React.createElement(Stepper, { label: '당첨 수', less: '줄이기', more: '늘리기', min: 1, max: 3, value: v, onChange: (n) => { got.push(n); setV(n); } }); }
  await m.render(React.createElement(Host));
  const [less, more] = m.container.querySelectorAll('button');
  assert.deepEqual([props(less)['aria-label'], props(more)['aria-label'], props(less).disabled], ['줄이기', '늘리기', true]);
  const press = (el) => act(async () => props(el).onClick(ev()));
  await press(more); await press(more);
  assert.equal(props(more).disabled, true);
  await press(less);
  assert.deepEqual(got, [2, 3, 2]);
  // 가운데 수를 눌러 바로 쳐요: 범위 밖은 가까운 값, 지우는 동안에는 앞 값 그대로
  const num = () => m.container.querySelector('input');
  const type = (value) => act(async () => props(num()).onChange({ target: { value } }));
  assert.equal(props(num()).value, 2);
  await type('');
  assert.deepEqual([props(num()).value, got.at(-1)], ['', 2]);
  await type('9');
  assert.deepEqual([props(num()).value, got.at(-1)], ['9', 3]);
  await act(async () => props(num()).onBlur());
  assert.equal(props(num()).value, 3);
  await type('0');
  assert.equal(got.at(-1), 1);
  await act(async () => props(num()).onKeyDown(ev({ key: 'ArrowUp' })));
  assert.deepEqual([props(num()).value, got.at(-1)], [2, 2]);
});

test('사람 고르기: 많은 대화는 선택한 사람을 앞에 두고 몇 줄만 보여요. 나머지는 이름으로 찾아 더해요', async (t) => {
  const { NamePick } = await load('/src/components/GameSetupParts.jsx');
  const people = (n) => Array.from({ length: n }, (_, i) => ({ key: i + 1, name: `사람${i + 1}` }));
  const host = (list, start, over = {}) => function Host() {
    const [chosen, set] = React.useState(start);
    return React.createElement(NamePick, { label: '참가자', people: list, chosen, onPick: (k, on) => set(on ? chosen.filter((x) => x !== k) : [...chosen, k]), ...over });
  };
  const names = (m) => [...m.container.querySelectorAll('.game-person')].map((b) => b.textContent);
  const m = await mountMini(t, act);
  await m.render(React.createElement(host(people(12), [3])));
  assert.deepEqual([names(m).length, names(m)[0], m.container.querySelectorAll('input').length], [12, '사람1', 0], '열두 명까지는 모두, 원래 차례로');

  await m.render(React.createElement(host(people(40), [38, 40])));
  assert.deepEqual([names(m).length, ...names(m).slice(0, 3)], [12, '사람38', '사람40', '사람1']);
  const press = (text) => act(async () => props([...m.container.querySelectorAll('.game-person')].find((b) => b.textContent === text)).onClick(ev()));
  await press('사람40');
  assert.equal(names(m)[1], '사람40', '누르는 동안 자리가 바뀌지 않아요');
  const find = (value) => act(async () => props(m.container.querySelector('input')).onChange({ target: { value } }));
  await find('없는 이름');
  assert.match(m.container.textContent, /‘없는 이름’에 맞는 사람이 없어요\./);
  await find('사람33');
  assert.deepEqual(names(m), ['사람33']);
  await press('사람33');
  assert.deepEqual([props(m.container.querySelector('input')).value, names(m)[0], names(m).length], ['', '사람33', 12], '찾아서 더하면 맨 앞에');

  await m.render(React.createElement(host(people(40), people(30).map((p) => p.key))));
  assert.deepEqual([names(m).length, names(m).at(-1)], [13, '+18'], '선택한 사람이 많으면 접어 둬요');
  await press('+18');
  assert.equal(names(m).length, 30);
});

test('사람 고르기: Enter 는 찾은 사람을, 두 사람이 맞아도 맨 앞 사람을 더하고 누가 더해졌는지 한 번 읽어 줘요. 꽉 차도 찾기는 돼요', async (t) => {
  const { NamePick } = await load('/src/components/GameSetupParts.jsx');
  const people = Array.from({ length: 20 }, (_, i) => ({ key: i + 1, name: i === 4 ? '하늘' : i === 2 ? '김하늘' : `사람${i + 1}` }));
  let now = [];
  const Host = ({ start, max = 99 }) => {
    const [chosen, set] = React.useState(start);
    now = chosen;
    return React.createElement(NamePick, { label: '참가자', people, chosen, full: chosen.length >= max, onPick: (k, on) => set(on ? chosen.filter((x) => x !== k) : [...chosen, k]) });
  };
  const m = await mountMini(t, act);
  const input = () => m.container.querySelector('input');
  const said = () => m.container.querySelectorAll('.sr-only').find((e) => props(e).role === 'status').textContent;
  const find = (value) => act(async () => props(input()).onChange({ target: { value } }));
  const enter = () => act(async () => props(input()).onKeyDown(ev({ key: 'Enter' })));
  await m.render(React.createElement(Host, { key: 'a', start: [1] }));
  await find('늘'); await enter();
  assert.deepEqual([now, said(), props(input()).value], [[1, 3], '김하늘 님을 추가했어요', '']);
  await find('하늘');
  assert.equal(said(), '', '다음 이름을 쓰면 지워 두어 같은 말도 다시 읽혀요');
  await enter();
  assert.deepEqual([now, said()], [[1, 3, 5], '하늘 님을 추가했어요'], '똑같은 이름이 먼저');
  await m.render(React.createElement(Host, { key: 'b', start: [1, 2], max: 2 }));
  assert.ok(!props(input()).disabled, '꽉 차도 찾기 칸은 켜 둬요');
  await find('사람9'); await enter();
  assert.deepEqual([now, said(), props(m.container.querySelector('.game-person')).disabled], [[1, 2], '', true]);
});

test('사다리 참가자: Enter 는 찾은 사람, [추가]는 쓴 글자 그대로. 직접 쓴 이름도 맨 앞에 보이고, 열 명이 차도 찾기 칸은 켜져 있어요', async (t) => {
  const { LadderDialog } = await load('/src/components/Ladder.jsx');
  const names = ['남궁민수', '김하늘', '박하늘', ...Array.from({ length: 18 }, (_, i) => `사람${i + 1}`)];
  const m = await mountCalls(t, LadderDialog, { onKeep: noop, onClose: noop, members: names.map((name, i) => ({ userId: i + 2, name })) });
  const box = () => globalThis.document.body;
  const input = () => box().querySelectorAll('input')[0];
  const add = () => byText(box().querySelector('.ladder-add'), 'button', '추가');
  const chips = () => box().querySelectorAll('.game-person').map((b) => b.textContent);
  const on = () => box().querySelectorAll('.game-person').filter((b) => props(b)['aria-pressed']).map((b) => b.textContent);
  const type = (value) => act(async () => props(input()).onChange({ target: { value } }));
  const drop = async (name) => click(box().querySelectorAll('.game-person').find((b) => b.textContent === name));
  assert.match(box().textContent, /10\/10/);
  assert.ok(!props(input()).disabled, '열 명이 차도 찾을 수 있어요');
  await type('사람17');
  assert.deepEqual([chips(), props(add()).disabled], [['사람17'], true]);
  await type('');
  for (const name of ['남궁민수', '김하늘', '박하늘', '사람1']) await drop(name);
  await type('민수'); await click(add());
  assert.deepEqual([chips()[0], on().includes('남궁민수')], ['민수', false], '[추가]는 쓴 글자 그대로, 맨 앞에');
  await type('민수'); await click(add());
  assert.equal(chips().filter((x) => x === '민수').length, 1);
  await type('궁민'); await act(async () => props(input()).onKeyDown(ev({ key: 'Enter' })));
  assert.equal(chips()[0], '남궁민수');
  await type('하늘'); await act(async () => props(input()).onKeyDown(ev({ key: 'Enter' })));
  assert.deepEqual([chips()[0], on().includes('박하늘')], ['김하늘', false], '두 사람이 맞으면 맨 앞 사람');
  await type('손님'); await act(async () => props(input()).onKeyDown(ev({ key: 'Enter' })));
  assert.equal(chips()[0], '손님', '맞는 사람이 없으면 쓴 이름');
  assert.match(box().textContent, /10\/10/);
});

test('돌림판·핀볼: 항목 수만큼 고르면 더 고를 수 없어요(두 앱)', () => {
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.match(read(p), /const peoplePick = [^;]*full=\{items >= max\}/, p);
});

test('PA3c-14 직접 쓴 항목은 몇 개인지와 20자 제한을 미리 알려 주고, 넘는 항목은 이름을 알려 줘요', async () => {
  const { itemsNote } = await load('/src/lib/games.js');
  assert.deepEqual(itemsNote('김밥, 라멘', 12), { text: '2/12', bad: false });
  const long = itemsNote(`김밥, ${'가'.repeat(21)}`, 12);
  assert.equal(long.bad, true);
  assert.match(long.text, /20자가 넘는 항목이 있어요 · 가{20}…/);
  assert.equal(itemsNote('가,나,다', 2).bad, true);
});

test('DM-72·DP-85 설정 창 설명은 한 줄이고, 자세한 규칙은 [규칙 보기]로 펼쳐요', async (t) => {
  const { GameRules } = await load('/src/components/GameSetupParts.jsx');
  const { setupDesc, setupLead } = await load('/src/lib/games.js');
  const { GAME_CATALOG } = await load('/core/games/index.mjs');
  for (const g of GAME_CATALOG.filter((e) => !e.legacy)) {
    assert.ok(setupLead(g.type).length > 5 && setupLead(g.type).length <= 24, `${g.type}: ${setupLead(g.type)}`);
    assert.ok(setupDesc(g.type).length > setupLead(g.type).length, g.type); // 모든 게임이 같은 자리에 [규칙 보기]를 둬요
  }
  const m = await mountMini(t, act);
  await m.render(React.createElement(GameRules, { type: 'omok' }));
  assert.ok(m.container.textContent.includes(setupLead('omok')) && !m.container.textContent.includes('60초'));
  await act(async () => props(m.container.querySelector('button')).onClick(ev()));
  assert.deepEqual(m.container.querySelector('.gs-rules').querySelectorAll('li').map((el) => el.textContent), setupDesc('omok').split(/(?<=\.) /), '문장마다 한 줄');
  assert.equal(props(m.container.querySelector('button'))['aria-expanded'], true);
});

test('MA3c-04 동의 창은 "이 채널만"이 먼저 골라져 있어요', async (t) => {
  const { ConsentDialog, ConsentRooms } = await load('/src/components/BotConsent.jsx');
  const room = { id: 7, title: '점심방', spaceId: 3 };
  const m = await mountMini(t, act);
  await m.render(React.createElement(ConsentRooms.Provider, { value: { rooms: [room], spaces: [{ id: 3, name: '가나다 팀' }] } },
    React.createElement(ConsentDialog, { grant: { provider: 'claude', scope: 'game', roomId: 7 }, finish: noop })));
  const on = globalThis.document.body.querySelectorAll('[aria-checked="true"]');
  assert.deepEqual(on.map((el) => el.textContent), ['이 채널만']);
});

test('사다리: 비워 둔 결과는 꽝으로 올리고, 모두 같으면 까닭을 알려요(두 앱 같은 함수)', async () => {
  const { ladderRequest } = await load('/src/lib/ladder.js');
  const { koT } = await load('/core/i18n/index.mjs');
  const { ladder } = ladderRequest({ title: '', rows: [{ player: '지영', result: '커피' }, { player: '민수', result: ' ' }] }, koT);
  assert.deepEqual([...ladder.results].sort(), ['꽝', '커피'].sort());
  assert.deepEqual(ladder.players, ['지영', '민수']);
  assert.ok(ladder.rows > 0 && ladder.rungs.length > 0);
  assert.ok(ladderRequest({ title: '', rows: [{ player: '지영', result: '' }, { player: '민수', result: '' }] }, koT).error);
});

// ── 오목·핀볼 ──
const omokGame = (over = {}) => ({ id: 3, roomId: 1, type: 'omok', status: 'running', phase: 'play', turnSeq: 4, config: {}, players: [{ userId: 1 }, { userId: 2 }], startPlayers: [1, 2], waiting: [1], startedAt: '2026-12-23T00:00:00Z',
  deadline: new Date(Date.now() + 42_000).toISOString(), state: { black: 1, white: 2, turn: 'b', stones: [[7, 7, 'b'], [8, 8, 'w']], timeouts: { b: 0, w: 0 }, undoUsed: {}, undoable: null, ask: null, note: null, ...over.state }, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'state')) });

test('PA3c-10 무르기를 거절하면 누가 거절했는지 이름이 있고, 내가 거절했을 때만 이름 없이', async () => {
  const { omokNote } = await load('/src/lib/omok.js');
  const g = omokGame({ state: { note: { kind: 'undo', c: 'b', accepted: false } } });
  assert.equal(omokNote(g, nameOf, 1), '민수 님이 무르기를 거절했어요');
  assert.equal(omokNote(g, nameOf, 2), '무르기를 거절했어요');
  assert.equal(omokNote(g, nameOf, 9), '민수 님이 무르기를 거절했어요');
});

test('PA3c-24·DM-74 오목의 두 사람 줄: 초과는 한 번이라도 있을 때만, 남은 시간은 여기 한 곳에만', async () => {
  const { OmokSeats } = await load('/src/components/Omok.jsx');
  const draw = (g) => renderToStaticMarkup(React.createElement(OmokSeats, { game: g, nameOf, meId: 1 }));
  assert.doesNotMatch(draw(omokGame()), /초과/);
  assert.match(draw(omokGame()), /0:4\d/);
  assert.match(draw(omokGame({ state: { timeouts: { b: 0, w: 1 } } })), /초과 1\/3/);
  // 시간은 두 사람 사이 한 자리: 차례가 바뀌면 바탕을 고르는 표시(data-on·on)만 달라지고 줄의 차례와 글은 그대로예요
  const at = (turn, timeouts = { b: 1, w: 0 }) => draw(omokGame({ state: { turn, timeouts } })).replace(/<span class="sr-only">.*?<\/span>/g, '').replace(/0:4\d/g, '0:4x');
  const plain = (html) => html.replace(/ data-on="[01]"/, '').replaceAll(' on"', '"');
  assert.equal(plain(at('b')), plain(at('w')), '차례가 바뀌면 줄의 모양이 달라져요');
  assert.match(at('b'), /class="omok-seats" data-on="0".*class="omok-seat on">.*class="omok-clock[^"]*" aria-hidden="true">0:4x<\/span>.*class="omok-seat">/);
  assert.match(at('w'), /class="omok-seats" data-on="1".*class="omok-seat">.*class="omok-clock[^"]*" aria-hidden="true">0:4x<\/span>.*class="omok-seat on">/);
  assert.match(draw(omokGame({ deadline: null })), /class="omok-clock wait"[^>]*>0:00<\/span>/, '시간을 모르는 동안에도 자리는 그대로');
  // 화면 읽기: 사람마다 한 문장(시간은 단위와 함께), 보이는 글은 모두 가려 두 번 읽지 않아요. 이름표(aria-label)만으로는 안쪽 글을 따로 짚는 폰에서 차례와 시간이 빠져요
  const said = (g) => [...draw(g).matchAll(/<div role="listitem" class="[^"]*"><span class="sr-only">(.*?)<\/span>/g)].map((m) => m[1].replace(/4\d초/, '4x초'));
  assert.deepEqual(said(omokGame({ state: { timeouts: { b: 1, w: 0 } } })), ['흑 나, 지금 차례, 4x초 남음, 초과 1/3', '백 민수']);
  assert.deepEqual(said({ ...omokGame(), status: 'ended', result: { winner: 2 } }), ['흑 나', '백 민수, 승']);
  assert.match(draw(omokGame()), /class="omok-stone b" aria-hidden="true"><\/span><span class="omok-seat-text" aria-hidden="true">/);
  // 끝난 판: 시간 자리를 없애고, 이긴 사람은 다른 게임의 결과 줄과 같은 표시(.game-tag.is-picked)로
  const done = draw({ ...omokGame(), status: 'ended', result: { winner: 1 } });
  assert.doesNotMatch(done, /omok-clock|data-on/);
  // "승"은 이름과 한 묶음, 이름 바로 뒤: 자리가 모자라면 이름을 줄이지 않고 이름 아래로 내려가요(영어 이름이 "Al…"로 잘렸음)
  assert.match(done, /class="omok-seats done".*class="omok-seat win".*<span class="omok-seat-text" aria-hidden="true"><span class="omok-seat-name"[^>]*>나<\/span><span class="game-tag is-picked">승<\/span><\/span><\/div>/);
  assert.equal(done.match(/game-tag/g).length, 1);
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.match(read(p), /!mod\?\.hideTimer && game\??\.type !== 'omok'/, `${p}: 같은 시간을 카드 아래 막대로 또 보여요`);
});

test('오목 두 사람 줄의 바탕: 차례인 사람부터 가운데 시간까지 한 덩어리로 덮고, 차례가 바뀌면 바탕만 옮겨가요', () => {
  const css = read('src/components/omok.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const row = css.slice(0, css.indexOf('@container')).slice(css.indexOf('.omok-seats { --clock-w'));
  assert.match(row, /\.omok-seats \{[^}]*grid-template-columns: minmax\(0, 1fr\) var\(--clock-w\) minmax\(0, 1fr\)/, '두 사람은 같은 폭, 시간은 정해진 폭');
  // 바탕의 폭 = 한 사람 칸 + 시간 칸. 왼쪽 끝에서 한 사람 칸만큼 오른쪽으로 가면 시간부터 오른쪽 끝까지예요
  const box = (total, clock, on) => { const w = total / 2 + clock / 2; const x = on ? w - clock : 0; return [x, x + w]; };
  assert.match(row, /\.omok-seats\[data-on\]::before \{[^}]*left: 0;[^}]*width: calc\(50% \+ var\(--clock-w\) \/ 2\);[^}]*background: var\(--accent-soft\);[^}]*transition: transform /);
  assert.match(row, /\.omok-seats\[data-on="1"\]::before \{ transform: translateX\(calc\(100% - var\(--clock-w\)\)\); \}/);
  for (const total of [222, 280, 448]) {
    const clock = [(total - 50) / 2, (total + 50) / 2];
    assert.deepEqual(box(total, 50, 0), [0, clock[1]], '왼쪽 차례의 바탕이 시간을 덮지 않아요');
    assert.deepEqual(box(total, 50, 1), [clock[0], total], '오른쪽 차례의 바탕이 시간을 덮지 않아요');
  }
  // 차례(on)로 달라지는 것은 바탕과 이름의 굵기뿐. 굵은 글의 폭을 늘 미리 잡아 둬서(보이지 않는 ::after) 차례가 바뀌어도 이름 칸과 옆 글이 움직이지 않아요
  const turn = [...row.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => /\.on\b|data-on/.test(sel) && !/::before/.test(sel));
  assert.deepEqual(turn.map(([, sel, body]) => [sel.trim(), body.trim()]), [['.omok-seat:is(.on, .win) .omok-seat-name', 'font-weight: 600;']]);
  assert.match(row, /\.omok-seat-name::after \{ content: attr\(data-name\); display: block; height: 0; overflow: hidden; visibility: hidden; font-weight: 600; \}/);
  assert.match(read('src/components/Omok.jsx'), /className="omok-seat-name" data-name=\{who\}/);
  // 상대 이름이 바탕 끝에 붙지 않게 두 사람 칸의 안쪽에 4px. 긴 낱말(영어 "Timeouts")은 칸 안에서 꺾어 상대 바탕에 걸치지 않아요
  assert.match(row, /\.omok-seat \{[^}]*padding: 6px 4px 6px 6px;/);
  assert.match(row, /\.omok-seat:last-child \{[^}]*padding: 6px 6px 6px 4px;/);
  assert.match(row, /\.omok-seat-side \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
  // 차례의 색은 바탕 하나로: 시간 숫자는 글자색, 5초부터 주황
  assert.match(row, /\.omok-clock \{[^}]*color: var\(--ink\);/);
  assert.match(row, /\.omok-clock\.warn \{ color: var\(--warn-ink\); \}/);
  // 움직임 줄이기면 바로(Mac 시스템 설정·폰 설정)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*\.omok-seats\[data-on\]::before \{ transition: none; \}/);
  assert.match(css, /:root\[data-reduced-motion\] \.omok-seats\[data-on\]::before \{ transition: none; \}/);
  // 320 + 큰 글씨의 위아래 배치: 시간이 차례인 사람 줄로 가고, 바탕은 그 줄 전체예요
  const stack = css.slice(css.indexOf('@container'));
  assert.match(stack, /\.omok-seat\.on \{ background: var\(--accent-soft\); \}/);
  assert.match(stack, /\.omok-seats\[data-on="1"\] > \.omok-clock \{ grid-row: 2; \}/);
});

test('제비 결과: 당첨 이름을 일부만 적었으면 이름 있는 당첨만 괄호로, 나머지는 사람 이름만', async () => {
  const { lotsResultText } = await load('/src/lib/games.js');
  const g = { status: 'ended', config: { wins: 2 }, state: { picks: { 1: { ticket: 0 }, 2: { ticket: 1 } } }, result: { winners: [1, 2] } };
  const name = (id) => ({ 1: '지영', 2: '민수' })[id];
  assert.equal(lotsResultText(g, name, ['커피', '']), '당첨 지영 님(커피) · 민수 님');
  assert.equal(lotsResultText(g, name, ['커피', '간식']), '당첨 지영 님(커피) · 민수 님(간식)');
  assert.equal(lotsResultText(g, name, []), '지영 님, 민수 님이 당첨됐어요');
  assert.equal(lotsResultText({ ...g, result: { winners: [2] } }, name, ['커피', '']), '민수 님이 당첨됐어요');
});

test('폰의 작은 봇 얼굴: 글자는 작은 얼굴 크기(12px)라 영어 "Bot"이 밖으로 나가지 않아요', () => {
  assert.match(read('../mobile/src/mobile.css'), /\.avatar\.xs\.ai \{ font-size: var\(--fs-caption\); letter-spacing: 0; \}/);
});

test('폰을 가로로 눕힌 오목: 판이 제 칸보다 커져 두 사람 줄에 붙지 않아요', () => {
  const css = read('../mobile/src/ui/games.css');
  const land = css.slice(css.indexOf('@media (orientation: landscape) and (max-height: 500px)'));
  assert.match(land, /\.omok-zoom \{ grid-area: 1 \/ 1 \/ span 3; width: var\(--omok-w\); min-width: 0; \}/);
});

test('DP-90 어두운 오목판에서 검은 돌과 흰 돌이 모두 판과 3:1 넘게 달라요(두 곳의 어두운 색이 같아요)', () => {
  const css = read('src/components/omok.css');
  const lum = (hex) => { const [r, g, b] = hex.match(/[\da-f]{2}/gi).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const sets = [...css.matchAll(/--board: (#\w{6}).*?--stone-b: (#\w{6}).*?--stone-w: (#\w{6})/g)].map((m) => m.slice(1));
  assert.equal(sets.length, 3);
  assert.deepEqual(sets[1], sets[2]);
  for (const stone of sets[1].slice(1)) assert.ok(ratio(sets[1][0], stone) >= 3, `${stone}: ${ratio(sets[1][0], stone)}`);
});

test('PA3c-13 폰: 빠르기·기보 줄도 누르는 칸 44(--tap)를 따라요. PA3c-26 핀볼 [보기]는 순위가 없을 때도 오른쪽 끝', () => {
  assert.match(read('src/components/gameSpeed.css'), /\.speed-pick button \{ min-width: var\(--tap, 34px\); height: var\(--tap, 24px\)/);
  assert.match(read('src/components/gameRecord.css'), /\.game-record-move \{[^}]*min-height: var\(--tap, 0px\)/);
  assert.match(read('src/components/marble.css'), /\.marble-watch \{[^}]*margin-left: auto/);
});

test('PA3c-27 두 앱이 함께 쓰는 영어 안내에는 "Click"이 없어요(폰에서는 누를 마우스가 없음)', async () => {
  const en = (await load('/core/i18n/en/index.mjs')).default;
  const flat = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${at}${k}.`) : [[at + k, typeof v === 'function' ? String(v) : v]]));
  // Mac 창에만 나오는 글(핀볼 경주 창·비밀 칸의 Mac 말)은 그대로
  const macOnly = /^(winUi\.|secretUi\.(hiddenAriaMac|coverMac)$|\w+\.(hiddenAriaMac|coverMac)$)/;
  const bad = [...flat(en.games), ...flat(en.chat.ladder, 'ladder.')].filter(([k, v]) => /\bclicks?\b/i.test(v) && !macOnly.test(k)).map(([k]) => k);
  assert.deepEqual(bad, []);
});

// ── 투표·사다리·AI 제안(두 앱) ──
const pollMsg = (votes = [], over = {}) => ({ id: 10, roomId: 1, authorId: 1, poll: { votes }, ...over });
const VOTES = [{ choice: 0, users: [{ id: 1, name: '지영' }, { id: 2, name: '민수' }] }, { choice: 1, users: [{ id: 3, name: '하린' }] }];
const LUNCH = { question: '점심', options: ['국밥', '피자', '샐러드'] };
/** 작은 창을 띄우고 서버로 간 요청을 calls 에 모아요 */
const mountCalls = async (t, Comp, over, reply = async () => ({})) => {
  const calls = [];
  return { ...await mountMac(t, Comp, over, async (method, path, body) => { calls.push({ method, path, body }); return reply(method, path, body); }), calls };
};
const pollCard = async (t) => mountCalls(t, (await load('/src/components/Poll.jsx')).PollCard, { m: pollMsg(VOTES), poll: LUNCH, ctx: { user: { id: 1 }, canPost: true, onToast: noop } });
const all = () => globalThis.document.body.textContent;
const click = async (el) => act(async () => { props(el).onClick(ev()); await new Promise((r) => setTimeout(r, 5)); });

test('MA3c-01 투표 [마감하기]는 다시 열 수 없다고 한 번 묻고, 그다음에만 마감해요', async (t) => {
  const m = await pollCard(t);
  await click(byText(m.container, 'button', '마감하기'));
  assert.equal(m.calls.length, 0, '누르자마자 마감됐어요');
  assert.match(all(), /투표를 마감할까요\?/);
  assert.match(all(), /다시 열 수 없어요/);
  await click(globalThis.document.body.querySelectorAll('button').filter((b) => b.textContent.includes('마감하기')).at(-1));
  assert.equal(m.calls.filter((c) => c.path.endsWith('/poll/close')).length, 1);
});

test('MA3c-02 [투표 올리기]는 모자라면 꺼지고, 까닭은 칸 옆에 늘 적지 않고 단추에 올리면 말풍선으로 보여요', async (t) => {
  const { pollGap } = await load('/src/lib/poll.js');
  assert.deepEqual([pollGap('', ['', '']), pollGap('점심', ['국밥', '']), pollGap('점심', ['', '국밥']), pollGap(' ', ['국밥', '피자']), pollGap('점심', ['국밥', '피자'])], [-1, 1, 0, -1, null]);
  const m = await mountCalls(t, (await load('/src/components/Poll.jsx')).PollDialog, { roomId: 1, draft: { question: '점심', options: ['국밥'] }, onClose: noop });
  assert.equal(globalThis.document.body.querySelectorAll('.error-text').length, 0, '붉은 글은 없어요');
  const post = byText(globalThis.document.body, 'button', '투표 올리기');
  assert.equal(props(post).disabled, true);
  assert.match(post.parentNode.className, /tip-wrap/);
  assert.match(post.parentNode.textContent, /선택지를 2개 이상 입력해 주세요/);
  assert.equal(m.calls.length, 0);
  const boxes = globalThis.document.body.querySelectorAll('input').filter((b) => props(b).maxLength === 80);
  await act(async () => props(boxes[1]).onChange({ target: { value: '피자' } }));
  const ready = byText(globalThis.document.body, 'button', '투표 올리기');
  assert.equal(!!props(ready).disabled, false);
  await click(ready);
  assert.equal(m.calls.length, 1);
});

test('D-24 마감이 이미 지난 AI 투표 제안: 까닭을 적는 대신 마감을 하루 뒤로 채운 만들기 창이 열려요', async (t) => {
  const { draftDeadline } = await load('/src/lib/poll.js');
  const now = Date.parse('2026-12-23T03:00:00Z');
  assert.equal(draftDeadline(null, now), null);
  assert.equal(draftDeadline('2026-12-23T09:00:00Z', now).toISOString(), '2026-12-23T09:00:00.000Z');
  assert.equal(draftDeadline('2026-12-23T02:00:00Z', now).toISOString(), '2026-12-24T03:00:00.000Z');
  const { default: ActivityPreview } = await load('/src/components/ActivityPreview.jsx');
  const sent = [];
  const m = await mountMac(t, ActivityPreview, { proposal: { kind: 'poll', draft: { ...LUNCH, closesAt: '2020-01-01T00:00:00Z' } }, sourceId: 5, revision: 1, roomId: 1, post: async (b) => { sent.push(b); } }, async () => ({}));
  await click(byText(m.container, 'button', '올리기'));
  assert.equal(sent.length, 0);
  assert.equal(!!m.container.querySelector('.error-text'), false);
  assert.match(all(), /투표 만들기/);
  await click(byText(globalThis.document.body, 'button', '투표 올리기'));
  assert.ok(Date.parse(sent[0].poll.closesAt) > Date.now());
});

test('D-24 투표·사다리·게임을 올리면 알림 대신 그 대화가 맨 아래로 내려가 카드가 보여요', async (t) => {
  const { onCardPosted, cardPosted } = await load('/src/lib/postedCard.js');
  const seen = [];
  const off = onCardPosted(1, () => seen.push(1));
  t.after(onCardPosted(2, () => seen.push(2)));
  await mountCalls(t, (await load('/src/components/Poll.jsx')).PollDialog, { roomId: 1, draft: LUNCH, onClose: noop });
  await click(byText(globalThis.document.body, 'button', '투표 올리기'));
  assert.deepEqual(seen, [1], '다른 대화는 그대로');
  off();
  cardPosted(1);
  assert.deepEqual(seen, [1]);
  for (const p of ['src/components/Room.jsx', '../mobile/src/ui/RoomScreen.jsx']) assert.match(read(p), /onCardPosted\(/, p);
  for (const p of ['src/components/Poll.jsx', 'src/components/Ladder.jsx', 'src/components/Game.jsx', '../mobile/src/ui/Poll.jsx', '../mobile/src/ui/Ladder.jsx', '../mobile/src/ui/Game.jsx']) {
    assert.match(read(p), /cardPosted\(/, p);
    assert.doesNotMatch(read(p), /postedToast|gameUi\.posted/, p);
  }
});

test('D-24 사람이 판정할 수 없는 멈춤(출제·정답을 심판만 아는 일)에는 눌리지 않는 [사람끼리 판정]을 두지 않아요', async () => {
  const paused = (type, task) => word({ type, status: 'paused', phase: 'q-1', state: { q: 1, total: 3, format: 'short', past: [], scores: {}, chain: [], lives: { 1: 1, 2: 1 }, asks: [], job: { task }, pause: { reason: 'timeout', task } } });
  const making = await paused('quiz', 'make_quiz');
  assert.doesNotMatch(making, /사람끼리 판정/);
  assert.match(making, /<button[^>]*primary[^>]*>심판 바꾸기/);
  assert.match(await paused('wordchain', 'judge_word'), /<button[^>]*primary[^>]*>사람끼리 판정/);
});

test('D-24 공정성: 시작한 판이 끝난 카드에서만 ⋯ 메뉴로 확인하고, 카드에는 어긋났을 때만 나와요(두 앱)', () => {
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) {
    assert.match(read(p), /const canCheck = live && !!game\.startedAt && \(game\.status === 'ended' \|\| game\.status === 'cancelled'\);/, p);
    assert.match(read(p), /\{canCheck (&&|\?) </, p);
  }
});

test('D-24 핀볼의 누르고 있으면 3배는 판 아래 안내 글 없이, Mac 빠르기 단추를 가리키면 알려 줘요(누르고 있기는 두 앱 그대로)', async () => {
  const { koT } = await load('/core/i18n/index.mjs');
  for (const p of ['src/components/MarbleWindow.jsx', '../mobile/src/ui/MarbleFull.jsx']) {
    assert.doesNotMatch(read(p), /hintHold/, p);
    assert.match(read(p), /useHold\(/, p);
  }
  assert.match(read('src/components/MarbleWindow.jsx'), /title=\{t\('games\.winUi\.speedKeysTip'\)\}/);
  assert.match(koT('games.winUi.speedKeysTip'), /판이나 Space를 누르는 동안 3배/);
});

test('MA3c-05 카드에 이름이 공개된다고 적혀 있고, 참여한 사람 수를 누르면 선택지마다 이름이 나와요', async (t) => {
  const m = await pollCard(t);
  assert.match(m.container.textContent, /이름 공개/);
  await click(byText(m.container, 'button', '3명 참여'));
  const who = globalThis.document.body.querySelector('.poll-who');
  assert.deepEqual(who.children.map((li) => li.textContent), ['국밥2표지지영민민수', '피자1표하하린', '샐러드0표']);
});

test('DM-70 투표 카드: 여러 개는 네모, 표 수에 단위, 마감되면 알약 하나와 내 선택·가장 많은 것만 또렷하게', async (t) => {
  const { PollCard } = await load('/src/components/Poll.jsx');
  const draw = (poll) => renderToStaticMarkup(React.createElement(PollCard, { m: pollMsg(VOTES), poll, ctx: { user: { id: 1 }, canPost: true } }));
  const open = draw({ ...LUNCH, multi: true });
  assert.match(open, /class="game-card poll-card multi"/);
  assert.match(open, /여러 개 선택할 수 있어요/);
  assert.match(open, /poll-count">2표</);
  assert.doesNotMatch(open, /game-pill|가장 많아요/);
  const closed = draw({ ...LUNCH, closedAt: '2026-12-23T00:00:00Z' });
  assert.match(closed, /game-pill ended">마감/);
  assert.equal(count(closed, '가장 많아요'), 1);
  assert.doesNotMatch(closed, /여러 개 선택할 수 있어요/);
  assert.equal(count(closed, 'poll-mark'), 0, '마감된 투표에 선택 동그라미가 남아 있어요');
  assert.equal(count(closed, 'poll-mine'), 1);
  assert.equal(count(closed, ' top'), 1);
  const css = read('src/components/pollParts.css');
  assert.match(css, /\.poll-card\.multi \.poll-mark \{[^}]*border-radius: 4px/);
  assert.match(css, /\.poll-card\.closed \.poll-option\.top \.poll-bar \{[^}]*--accent-soft/);
});

test('DM-70 영어: 선택지에는 votes, 참여한 사람 수에는 people 을 써요', async () => {
  const en = (await load('/core/i18n/en/chat.mjs')).default;
  const h = { plural: (n, f) => (n === 1 ? f.one : f.other).replace('#', n) };
  const dict = en.poll || en.chat.poll;
  assert.equal(dict.votes({ n: 3 }, h), '3 votes');
  assert.equal(dict.voters({ n: 3 }, h), '3 people voted');
  assert.equal(dict.voters({ n: 1 }, h), '1 person voted');
});

test('DP-97 같은 선택지는 그 칸을 짚고, 마감 시각은 자주 쓰는 셋 가운데 지나지 않은 것만 보여요', async (t) => {
  const { sameOption, closeChoices } = await load('/src/lib/poll.js');
  assert.equal(sameOption(['국밥', ' 피자', '피자 ', '']), 2);
  assert.equal(sameOption(['국밥', '피자', '', '']), -1);
  assert.deepEqual(closeChoices(new Date(2026, 11, 23, 14, 0)).map((c) => c.id), ['in1h', 'evening', 'tomorrow']);
  assert.deepEqual(closeChoices(new Date(2026, 11, 23, 17, 30)).map((c) => c.id), ['in1h', 'tomorrow']);
  await mountMac(t, (await load('/src/components/Poll.jsx')).PollDialog, { roomId: 1, draft: { question: '점심', options: ['국밥', '국밥'] }, onClose: noop });
  const boxes = globalThis.document.body.querySelectorAll('input').filter((b) => props(b).maxLength === 80);
  assert.deepEqual(boxes.map((b) => !!props(b)['aria-invalid']), [false, true]);
  assert.match(all(), /위와 같아요/);
});

test('투표 올리기: 실패한 뒤 다시 눌러도 같은 전송 번호라 두 번 올라가지 않아요', async (t) => {
  let n = 0;
  const m = await mountCalls(t, (await load('/src/components/Poll.jsx')).PollDialog, { roomId: 1, draft: { question: '점심', options: ['국밥', '피자'] }, onClose: noop }, async () => { if (!n++) throw new Error('끊겼어요'); return {}; });
  const post = () => byText(globalThis.document.body, 'button', '투표 올리기');
  await click(post());
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); }); // 단추가 '올리는 중'에서 돌아올 때까지
  await click(post());
  const ids = m.calls.filter((c) => c.method === 'POST').map((c) => c.body.clientId);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  // 고쳐서 보내면 새 번호: 앞의 글이 실은 올라갔더라도 고친 내용이 사라지지 않아요
  const { cidKeeper } = await load('/src/lib/outbox.js');
  const cid = cidKeeper();
  assert.equal(cid({ q: 1 }), cid({ q: 1 }));
  assert.notEqual(cid({ q: 1 }), cid({ q: 2 }));
  const drafted = cidKeeper('activity-draft-5-1'); // AI 제안: 처음 보낸 내용이 제안의 번호를 가져요(다시 그려도 "올렸어요"를 찾는 번호)
  assert.equal(drafted('draft'), 'activity-draft-5-1');
  assert.notEqual(drafted({ q: 2 }), 'activity-draft-5-1');
  assert.equal(drafted({ q: 2 }), drafted({ q: 2 }));
  assert.equal(drafted('draft'), 'activity-draft-5-1');
});

test('DP-89 사다리: 이름과 결과 글은 본문 색, 참가자 색은 선과 동그라미에만. 두 앱이 같은 모양을 써요', () => {
  const css = read('src/components/ladderParts.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /[{;] ?color: var\(--c\)/);
  assert.match(css, /\.ladder-dot \{[^}]*background: var\(--c\)/);
  for (const f of ['src/styles.css', '../mobile/src/ui/ladder.css']) assert.doesNotMatch(read(f), /\.ladder[^{]*\{[^}]*[{;] ?color: var\(--c\)/, f);
  for (const f of ['src/components/Ladder.jsx', '../mobile/src/ui/Ladder.jsx']) assert.match(read(f), /<LadderFace /, f);
});

for (const proposal of [{ kind: 'poll', draft: LUNCH }, { kind: 'ladder', draft: { title: '커피', players: ['가', '나'], results: ['당첨', '꽝'] } }]) {
  test(`MA3c-10 올린 뒤의 AI 제안(${proposal.kind})에는 "올리면…"·"미리보기"가 없어요`, async (t) => {
    const { default: ActivityPreview } = await load('/src/components/ActivityPreview.jsx');
    const m = await mountMac(t, ActivityPreview, { proposal, sourceId: 5, revision: 1, roomId: 1, post: async () => {} }, async (method, path) => (path.includes('/sent/') ? { messages: [{}] } : {}));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    assert.match(m.container.textContent, /올렸어요/);
    const cover = m.container.querySelector('.ladder-cover-text');
    const text = m.container.textContent.replace(cover && props(cover).hidden ? cover.textContent : '\0', '');
    assert.doesNotMatch(text, /올리면|미리보기/);
  });
}

test('Mac 핀볼 창: 경주가 끝나면 "실시간 순위"는 "결과"로 바뀌어요([처음부터]로 다시 보는 동안은 그대로, 마지막 장면이면 다시 결과)', () => {
  const src = read('src/components/MarbleWindow.jsx');
  assert.match(src, /const over = ended && \(reduced \|\| atEnd \|\| mode !== 'replay'\);/);
  assert.match(src, /<b>\{over \? t\('games\.winUi\.result'\) : t\('games\.raceUi\.standings'\)\}<\/b>/);
  assert.match(src, /setAtEnd\(frame >= race\.rec\.frames - 1\)/);
  assert.match(read('../mobile/src/ui/MarbleFull.jsx'), /<small>\{mode === 'replay' && ended && !showResult \? t\('games\.winUi\.watchingAgain'\) : `/, '폰은 다시 보는 동안 맵·규칙 자리에 이 말만');
  assert.match(src, /\{!ended && mode !== 'live' && <button[^\n]*play\.live\(\)/, '실시간으로 보는 동안에는 [실시간]이 없어요');
  assert.match(src, /"marble-tags-row big"><span className="marble-tag mono">/, '맵·규칙 이름은 창 머리에만');
});

// ── 총괄이 사진에서 짚은 것(2026-12-23 밤) ──
test('고르기 창의 게임 그림은 두 앱 모두 한 가지 강조색이에요(칸마다 다른 색 바탕 없음)', () => {
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.match(read(p), /<span className="game-tile-icon"><GameIcon type=\{entry\.type\} size=\{20\} \/><\/span>/, p);
  for (const p of ['src/styles.css', '../mobile/src/ui/games.css']) assert.match(read(p), /\.game-tile-icon \{[^}]*color: var\(--accent-ink\); \}/, p);
});

test('위에 ✕가 있는 보기 창(게임 고르기·공정성·기록·누가 선택)은 아래에 [닫기]를 또 두지 않아요', async (t) => {
  const { GamePicker } = await load('/src/components/Game.jsx');
  const m = await mountMac(t, GamePicker, {}, async () => live(0));
  assert.equal(m.box().querySelectorAll('.modal-foot').length, 0);
  assert.equal(m.box().querySelectorAll('.modal-x').length, 1);
  for (const p of ['src/components/Game.jsx', 'src/components/Poll.jsx']) assert.doesNotMatch(read(p), /foot=\{<button/, p);
});

test('핀볼이 끝난 카드의 [다시 보기]는 혼자 한 줄을 쓰지 않고 아래 줄 오른쪽에 있어요(두 앱)', async () => {
  const { viewExtras } = await load('/src/lib/games.js');
  const ended = { type: 'marble', status: 'ended', result: { order: [0, 1] } };
  assert.deepEqual(viewExtras(ended).map((x) => [x.label, x.local]), [['다시 보기', 'watch']]);
  assert.deepEqual(viewExtras({ ...ended, result: { ...ended.result, stopped: true } }), []);
  assert.deepEqual(viewExtras({ ...ended, status: 'running' }), []);
  assert.deepEqual(viewExtras({ type: 'dice', status: 'ended', result: {} }), []);
  assert.doesNotMatch(read('src/components/MarbleRace.jsx'), /marble-actions/);
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) {
    assert.match(read(p), /\[\.\.\.\(acts\.extras \|\| \[\]\), \.\.\.\(live \? viewExtras\(game\) : \[\]\)\]/, p); // 글을 못 쓰는 사람도 다시 볼 수 있어요
    assert.match(read(p), /action\.local === 'watch'\)[^\n]*setWatch\('replay'\)/, p);
  }
});

test('핀볼 순위 알약: 긴 이름이 자리를 다 가져가지 않게 고르게 나누고, 셋이 모자라면 둘까지만 보여요', () => {
  const sheet = read('src/components/marble.css');
  assert.match(sheet, /\.marble-top3 \{[^}]*flex: 1 1 0;[^}]*container-type: inline-size;/);
  assert.match(sheet, /\.marble-top3 li \{[^}]*flex: 1 1 0; max-width: max-content;/);
  assert.match(sheet, /@container \(max-width: 21em\) \{ \.marble-top3 li:nth-child\(3\) \{ display: none; \} \}/);
  assert.match(read('../mobile/src/ui/marble.css'), /\.mfull-chips li \{[^}]*flex: 1 1 0; max-width: max-content;/);
});

test('카드 아래 얼굴 묶음은 앞사람 글자를 가리지 않아요("나"가 "니"로 보이던 것)', () => {
  for (const p of ['src/styles.css', '../mobile/src/ui/games.css']) assert.doesNotMatch(read(p), /\.game-faces \.avatar \+ \.avatar/, p);
});

// ── 독립 검토에서 나온 것(2026-12-23 밤) ──
test('쓰던 게임 값은 사람·방·종류마다 남고, 고르기 창을 닫아도 그대로이며, 올린 방 것만 비워요', async () => {
  const { keptGame, keepGame, clearGames } = await load('/src/lib/gameDrafts.js');
  keepGame(1, 10, 'wheel', { text: '김밥' });
  keepGame(1, 10, 'ladder', { title: '커피', rows: [] });
  keepGame(1, 11, 'wheel', { text: '국밥' });
  assert.deepEqual([keptGame(1, 10, 'wheel')?.text, keptGame(1, 11, 'wheel')?.text, keptGame(2, 10, 'wheel'), keptGame(1, 10, 'dice')], ['김밥', '국밥', null, null]);
  keepGame(1, 10, 'wheel', null);
  assert.deepEqual([keptGame(1, 10, 'wheel'), keptGame(1, 10, 'ladder')?.title], [null, '커피']);
  clearGames(1, 10);
  assert.deepEqual([keptGame(1, 10, 'ladder'), keptGame(1, 11, 'wheel')?.text], [null, '국밥']);
  for (const p of ['src/components/Composer.jsx', '../mobile/src/ui/Composer.jsx']) {
    const src = read(p);
    assert.doesNotMatch(src, /gameKept/, p);
    assert.ok(count(src, 'onKeep={(v) => keepGame(') === 2 && /dropGame\(/.test(src), `${p}: 게임 설정과 사다리 모두 쓰는 대로 남기고, 버리면 그 종류만 지워요`);
    assert.equal(count(src, 'onPosted={() => clearGames('), 2, p);
    assert.doesNotMatch(src, /<(LadderDialog|PollDialog|LadderSheet|PollSheet)\b[^>]*\b(dm|onToast|toast)=/, `${p}: 받지 않는 값`);
  }
});

const kept = { title: '커피', rows: [{ player: '지영', result: '커피 사기' }, { player: '민수', result: '꽝' }] };
test('사다리 창: 쓰던 제목과 결과를 채워 열고, 채워 연 창은 닫을 때 바로 물어요', async (t) => {
  const { LadderDialog } = await load('/src/components/Ladder.jsx');
  const now = [];
  let closed = 0;
  await mountMac(t, LadderDialog, { kept, onKeep: (v) => now.push(v), onBack: noop, onClose: () => { closed++; } });
  const boxes = () => globalThis.document.body.querySelectorAll('input').map((b) => props(b).value);
  assert.deepEqual(boxes(), ['', 1, '커피 사기', '커피'], '이름 직접 쓰기 · 당첨 수 · 당첨 내용 · 제목');
  assert.deepEqual(globalThis.document.body.querySelectorAll('.game-person').map((b) => [b.textContent, props(b)['aria-pressed']]).filter(([, on]) => on).length, 2);
  await click(globalThis.document.body.querySelector('.modal-x'));
  assert.equal(closed, 0, '채워 연 창이 묻지 않고 닫혔어요');
  assert.match(all(), /닫을까요\?입력한 내용이 사라져요\./);
});

test('사다리 창: 쓰는 대로 넘기고, 처음 모습 그대로면 남기지 않으며 묻지 않고 닫혀요', async (t) => {
  const { LadderDialog } = await load('/src/components/Ladder.jsx');
  const now = [];
  let closed = 0;
  await mountMac(t, LadderDialog, { onKeep: (v) => now.push(v), onBack: noop, onClose: () => { closed++; } });
  assert.equal(now.at(-1), null);
  const boxes = () => globalThis.document.body.querySelectorAll('input');
  await click(byText(globalThis.document.body, 'button', '제목 붙이기'));
  await act(async () => props(boxes().at(-1)).onChange({ target: { value: '커피' } }));
  assert.equal(now.at(-1)?.title, '커피');
  await act(async () => props(boxes().at(-1)).onChange({ target: { value: '' } }));
  assert.equal(now.at(-1), null);
  await click(globalThis.document.body.querySelector('.modal-x'));
  assert.equal(closed, 1);
});

test('게임 설정 창: 채워 연 창은 닫을 때 바로 묻고, AI 제안을 채운 창은 고치기 전이면 묻지 않아요', async (t) => {
  const { GameSetupDialog } = await load('/src/components/Game.jsx');
  const now = [];
  let closed = 0;
  const m = await mountMac(t, GameSetupDialog, { type: 'wheel', initial: { text: '김밥, 라멘' }, onKeep: (v) => now.push(v), onBack: noop, onClose: () => { closed++; } });
  assert.equal(now.at(-1)?.text, '김밥, 라멘');
  await click(globalThis.document.body.querySelector('.modal-x'));
  assert.equal(closed, 0);
  assert.match(all(), /닫을까요\?입력한 내용이 사라져요\./);
  await m.render(React.createElement(GameSetupDialog, { key: 'ai', roomId: 1, type: 'wheel', members: [], me: { id: 1, name: '지영' }, initial: { text: '김밥, 라멘' }, submit: async () => {}, onClose: () => { closed++; } }));
  await click(globalThis.document.body.querySelector('.modal-x'));
  assert.equal(closed, 1, '제안은 대화에 남아 있어 묻지 않아요');
});

for (const kind of ['poll', 'game']) test(`AI 제안(${kind}): [올리기]가 끊긴 뒤 그대로 다시 올리면 같은 번호, 고쳐서 올리면 새 번호예요`, async (t) => {
  const { default: ActivityPreview } = await load('/src/components/ActivityPreview.jsx');
  const proposal = kind === 'poll' ? { kind, draft: LUNCH } : { kind, draft: { type: 'dice', title: '커피 내기', config: { target: 'high', count: 2 } } };
  const ids = [];
  const post = async (b) => { ids.push(b.clientId); throw new Error('끊겼어요'); };
  const m = await mountMac(t, ActivityPreview, { proposal, sourceId: 5, revision: 1, post }, async () => ({}));
  const body = globalThis.document.body;
  const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 900)); }); // 단추가 '올리는 중'에서 돌아올 때까지
  await click(byText(m.container, 'button', '올리기'));
  await wait();
  await click(byText(m.container, 'button', '수정'));
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); }); // 게임 창은 따로 받아요
  const go = () => body.querySelectorAll('button').filter((b) => /투표 올리기|모집 올리기/.test(b.textContent)).at(-1);
  await click(go());
  await wait();
  const title = body.querySelectorAll('input').find((b) => props(b).value === (kind === 'poll' ? '점심' : '커피 내기'));
  await act(async () => props(title).onChange({ target: { value: '저녁' } }));
  await click(go());
  assert.equal(ids.length, 3);
  assert.deepEqual([ids[0], ids[1]], ['activity-draft-5-1', 'activity-draft-5-1']);
  assert.notEqual(ids[2], 'activity-draft-5-1', '고친 내용이 앞의 글에 묻혀요');
});

test('진행 중인 게임을 취소하거나 기권할 때만 되돌릴 수 없다고 한 줄로 알려요(모집 중 취소에는 없음)', async () => {
  const { stopNote } = await load('/src/lib/games.js');
  assert.deepEqual([stopNote({ status: 'running' }), stopNote({ status: 'paused' }), stopNote({ status: 'open' }), stopNote(null)], ['다시 이어 할 수 없어요.', '다시 이어 할 수 없어요.', '', '']);
  const mac = read('src/components/Game.jsx');
  assert.match(mac, /title=\{\[t\('games\.gameUi\.cancelTitle'\), stopNote\(game\)\]\.filter\(Boolean\)\.join\('\\n'\)\}/);
  assert.match(mac, /title=\{`\$\{t\('games\.gameUi\.resignTitle'\)\}\\n\$\{t\('games\.gameUi\.resignNote'\)\}`\}/);
  const phone = read('../mobile/src/ui/Game.jsx');
  assert.match(phone, /title=\{t\('games\.gameUi\.cancelTitle'\)\} note=\{stopNote\(game\)\}/);
  assert.match(phone, /title=\{t\('games\.gameUi\.resignTitle'\)\} note=\{t\('games\.gameUi\.resignNote'\)\}/);
});

test('마피아 [규칙 보기]: 마피아가 둘 이상일 때 누구로 정하는지 있어요', async () => {
  assert.match((await load('/core/i18n/ko/games.mjs')).default.setup.desc.mafia, /마피아가 둘 이상이면 많이 고른 사람으로, 같으면 무작위로 정해요\./);
  assert.match((await load('/core/i18n/en/games.mjs')).default.setup.desc.mafia, /With two or more mafia, the most-picked player is the target, and ties are broken at random\./);
});

test('돌림판: 글자 방향은 도는 순간이 아니라 가장 빠를 때 바꿔 두어, 멈춘 뒤에 홱 돌아서지 않아요', async (t) => {
  const { QuickBody } = await load('/src/components/GameBodies.jsx');
  const m = await mountMini(t, act);
  Object.assign(globalThis.window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  const raf = globalThis.requestAnimationFrame;
  const style = globalThis.getComputedStyle;
  globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  t.after(() => { globalThis.requestAnimationFrame = raf; globalThis.getComputedStyle = style; });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const draw = (rounds) => m.render(React.createElement(QuickBody, { game: { id: 5, roomId: 1, type: 'wheel', status: 'running', players: [], startPlayers: [], startedAt: '2020-01-01T00:00:00Z', config: { count: 4, anyone: true }, state: { rounds } }, meta: { labels: ['가', '나', '다', '라'] }, nameOf, face, meId: 1, live: true }));
  const flips = () => m.container.querySelectorAll('text').map((el) => /rotate\(180\)/.test(el.getAttribute('transform')));
  await draw([{ index: 0, by: 2, at: 0 }]);
  const before = flips();
  assert.deepEqual([before[0], before[2]], [false, true], '맨 위 칸은 바로, 맨 아래 칸은 뒤집어');
  await draw([{ index: 0, by: 2, at: 0 }, { index: 2, by: 1, at: 0 }]);
  assert.ok(m.container.querySelector('.moving'), '도는 중');
  assert.deepEqual(flips(), before, '도는 순간 글자가 한꺼번에 뒤집혔어요');
  const past = () => m.container.querySelectorAll('.wheel-rounds').map((el) => el.textContent).join();
  const kept = past();
  assert.match(kept, /가 · 민수/, '지난 회차는 도는 동안에도 그대로(카드 높이가 뛰지 않게)');
  await act(async () => t.mock.timers.tick(200));
  assert.ok(m.container.querySelector('.moving'), '아직 도는 중');
  const turned = flips();
  assert.deepEqual([turned[0], turned[2]], [true, false], '멈출 방향으로 미리 서 있어야 해요');
  await act(async () => t.mock.timers.tick(5000));
  assert.equal(m.container.querySelector('.moving'), null);
  assert.deepEqual(flips(), turned, '멈춘 뒤에 글자가 돌아섰어요');
  assert.equal(past(), kept);
});

test('사다리 결과 칸은 선이 다 내려온 뒤에 색과 굵기가 바뀌어요', () => {
  const css = read('src/components/ladderParts.css');
  const from = css.match(/@keyframes ladder-hit \{ from \{([^}]*)\}/)?.[1] || '';
  for (const k of ['color: var(--sub)', 'font-weight:']) assert.ok(from.includes(k), k);
});

test('투표 마감 "1시간 뒤": 누른 뒤 시간이 흘러도 켜져 있고, 시각을 직접 바꾸면 꺼져요', async (t) => {
  const { CloseChips } = await load('/src/components/PollParts.jsx');
  const m = await mountMini(t, act);
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 23, 14, 0).getTime() });
  let value = ''; let custom = false;
  const draw = () => m.render(React.createElement(CloseChips, { value, custom, onPick: (v) => { value = v; custom = false; }, onCustom: () => { custom = true; } }));
  const on = () => m.container.querySelectorAll('button').map((b) => props(b)['aria-pressed']);
  await draw();
  assert.deepEqual(m.container.querySelectorAll('button').map((b) => b.textContent), ['없음', '1시간 뒤', '오늘 오후 6시', '내일 이 시간', '직접 선택']);
  assert.deepEqual(on(), [true, false, false, false, false], '처음에는 마감 없음');
  await act(async () => props(m.container.querySelectorAll('button')[1]).onClick(ev()));
  await draw();
  assert.deepEqual(on(), [false, true, false, false, false]);
  assert.match(m.container.textContent, /오늘 오후 3:00 마감/);
  t.mock.timers.setTime(new Date(2026, 11, 23, 14, 3).getTime());
  await draw();
  assert.deepEqual(on(), [false, true, false, false, false], '1분이 지나 꺼졌어요');
  await act(async () => props(m.container.querySelectorAll('button')[4]).onClick(ev()));
  value = '2026-12-24T09:30';
  await draw();
  assert.deepEqual(on(), [false, false, false, false, true]);
  assert.doesNotMatch(m.container.textContent, /마감$/, '직접 선택하면 아래 칸이 시각을 보여 줘요');
  await act(async () => props(m.container.querySelectorAll('button')[0]).onClick(ev()));
  assert.equal(value, '');
});

test('여러 개 고르는 투표: 빠르게 이어 눌러도 앞 선택이 빠지지 않고, 누르자마자 표시돼요', async (t) => {
  const { PollCard } = await load('/src/components/Poll.jsx');
  const open = [];
  const multi = { ...LUNCH, multi: true };
  const me1 = { id: 1, name: '지영' };
  const m = await mountCalls(t, PollCard, { m: pollMsg([]), poll: multi, ctx: { user: me1, canPost: true, onToast: noop } }, () => new Promise((r) => open.push(r)));
  const opt = () => m.container.querySelectorAll('.poll-option');
  await click(opt()[0]);
  await click(opt()[2]); // 앞의 답이 오기 전
  assert.deepEqual(opt().map((b) => props(b)['aria-pressed']), [true, false, true]);
  assert.match(opt()[0].textContent, /1표/);
  await act(async () => { open.shift()({}); await new Promise((r) => setTimeout(r, 5)); });
  await act(async () => { open.shift()?.({}); await new Promise((r) => setTimeout(r, 5)); });
  // 답은 왔지만 바뀐 표가 아직 안 온 사이에 또 눌러요
  await click(opt()[1]);
  assert.deepEqual(m.calls.map((c) => c.body.choices), [[0], [0, 2], [0, 1, 2]]);
  await act(async () => { open.shift()({}); await new Promise((r) => setTimeout(r, 5)); });
  // 서버가 알려 온 표를 그대로 따라요(다른 기기에서 바꾼 것도)
  const votes = [{ choice: 1, users: [me1] }];
  await m.render(React.createElement(PollCard, { roomId: 1, m: pollMsg(votes), poll: multi, ctx: { user: me1, canPost: true, onToast: noop } }));
  assert.deepEqual(opt().map((b) => props(b)['aria-pressed']), [false, true, false]);
});

test('투표가 실패하면 표시를 되돌리고 까닭을 알려요', async (t) => {
  const { PollCard } = await load('/src/components/Poll.jsx');
  const said = [];
  const m = await mountCalls(t, PollCard, { m: pollMsg(VOTES), poll: LUNCH, ctx: { user: { id: 1, name: '지영' }, canPost: true, onToast: (x) => said.push(x) } }, async () => { throw new Error('끊겼어요'); });
  const opt = () => m.container.querySelectorAll('.poll-option');
  await click(opt()[1]);
  assert.deepEqual(opt().map((b) => props(b)['aria-pressed']), [true, false, false]);
  assert.deepEqual(said, ['끊겼어요']);
});

test('투표·사다리·게임 만들기 창: 오류는 창이 작아도 보이게 단추 줄 위에 있어요(폰과 같음)', async (t) => {
  const { LadderDialog } = await load('/src/components/Ladder.jsx');
  const m = await mountMac(t, LadderDialog, { kept: { title: '', rows: [{ player: '지영', result: '꽝' }, { player: '', result: '꽝' }] }, onKeep: noop });
  await click(byText(m.box(), 'button', '사다리 올리기'));
  assert.ok(m.box().querySelector('.modal-foot').querySelector('.error-text'), '내용 끝에 있어 내려야 보여요');
  await act(async () => props(m.box().querySelectorAll('input')[2]).onChange({ target: { value: '민수' } }));
  assert.equal(m.box().querySelectorAll('.error-text').length, 0, '고치면 사라져요');
  for (const p of ['src/components/Poll.jsx', 'src/components/Game.jsx']) assert.match(read(p), /foot=\{\(cancel\) => <>\s*\{error (&&|\?) <p className="error-text"/, p);
  assert.match(read('src/components/pollParts.css'), /\.modal-foot:has\(> \.error-text\) \{ flex-wrap: wrap; \}/);
});

test('사다리 이름: 칸이 가장 긴 낱말만큼 넓고, 넘치면 옆으로 밀어 봐요. 글자 중간에서는 줄을 바꾸지 않아요(두 앱)', async () => {
  const css = read('src/components/ladderParts.css');
  assert.match(css, /\.ladder-scroll \{[^}]*overflow-x: auto/);
  assert.match(css, /\.ladder-wide \{[^}]*min-width: min-content/);
  assert.match(css, /\.ladder-cols \{[^}]*repeat\(var\(--ladder-n\), 1fr\); min-width: calc\(var\(--ladder-n\) \* \(3em \+ 4px\)\)/);
  assert.match(css, /\.ladder-cols > \* > span \{[^}]*max-width: 6em;[^}]*text-overflow: ellipsis; word-break: keep-all;/);
  assert.doesNotMatch(css, /\.ladder-(?:cols|player)[^{]*\{[^}]*(?:overflow-wrap: anywhere|word-break: normal)/);
  assert.match(read('src/components/LadderParts.jsx'), /<div className="ladder-scroll" ref=\{scroller\} data-hscroll>/);
  const { showEnd } = await load('/src/lib/ladder.js');
  const moves = [];
  const box = (over) => ({ scrollWidth: 460, clientWidth: 280, scrollTo: (o) => moves.push(o.left), ...over });
  showEnd(box({ scrollWidth: 280 }), 9, 10);
  showEnd(null, 9, 10);
  assert.deepEqual(moves, [], '다 보이면 그대로');
  showEnd(box(), 9, 10);
  assert.deepEqual(moves, [297]); // 끝 칸의 가운데(437)가 보이는 폭의 가운데로
});

test('사다리가 옆으로 더 있으면 그쪽 끝이 흐려지고, 끝까지 밀면 흐림이 없어져요(두 앱)', async (t) => {
  const { LadderCard } = await load('/src/components/Ladder.jsx');
  const m = await mountMac(t, LadderCard, { ladder: { title: '', players: ['가', '나', '다'], results: ['당첨', '꽝', '꽝'], rows: 4, rungs: [[0, 0]] } });
  const el = m.container.querySelector('.ladder-scroll');
  const move = (scrollLeft, clientWidth) => { Object.assign(el, { scrollLeft, clientWidth, scrollWidth: 460 }); for (const fn of el.listeners.scroll || []) fn(); return el.dataset.fade || ''; };
  assert.deepEqual([move(0, 280), move(60, 280), move(180, 280), move(0, 460)], ['end', 'start end', 'start', '']);
  const css = read('src/components/ladderParts.css');
  assert.match(css, /\.ladder-scroll\[data-fade\] \{[^}]*mask-image: linear-gradient\(to right,/);
  assert.match(css, /:root\[dir="rtl"\] \.ladder-scroll\[data-fade\] \{[^}]*mask-image: linear-gradient\(to left,/);
});

test('카드 머리의 게임 이름은 두 앱·어느 게임이든 한 규칙(gameCard.css)이고 이름도 상태 알약도 잘리지 않아요. 좁으면 알약이 이름 아래로', async () => {
  const css = read('src/components/gameCard.css');
  assert.match(css, /\.game-kind \{[^}]*color: var\(--sub\)/);
  assert.match(css, /\.game-kind \{[^}]*min-width: min-content;/);
  assert.match(css, /\.game-head-main \{[^}]*flex-wrap: wrap;/);
  const pill = css.match(/\.game-head-main > \.game-pill:not\(\.judging\) \{[^}]*\}/)[0];
  assert.match(pill, /justify-content: center;/);
  assert.doesNotMatch(css.match(/[^}]*\.game-pill[^}]*\}/g).join(''), /ellipsis|align-content/, 'align-content 는 iOS 17.4 부터라 글자가 위로 붙어요');
  for (const p of ['src/styles.css', '../mobile/src/ui/games.css']) assert.doesNotMatch(read(p), /\.game-kind/, `${p}: 뒤에 오는 규칙이 이겨 Mac 만 파랗고 굵었어요`);
  // ⋯ 은 접히는 줄 밖이라 알약이 내려가도 오른쪽 위에 남아요
  const { GameCardHead } = await load('/src/components/gameCardParts.jsx');
  const head = renderToStaticMarkup(React.createElement(GameCardHead, { icon: null, name: '오목', pill: React.createElement('i', null, '내 차례'), more: React.createElement('u', null, '더') }));
  assert.match(head, /<div class="game-head-main"><span class="game-kind"><span>오목<\/span><\/span><i>내 차례<\/i><\/div><u>더<\/u>/);
});

test('폰의 상태 알약은 높이보다 넓고 글자와 함께 커져요. 가위바위보 손 이름은 칸보다 길면 칸이 넓어지거나 다음 줄로', () => {
  const css = read('../mobile/src/ui/games.css');
  const pill = css.match(/^\.game-pill \{[^}]*\}/m)[0];
  assert.match(pill, /min-height: 24px;/);
  assert.doesNotMatch(pill, /[ ;]height: 24px/);
  const hands = css.match(/^\.rps-hands \{[^}]*\}/m)[0];
  assert.match(hands, /display: flex; flex-wrap: wrap;/);
  assert.match(css.match(/^\.rps-hand \{[^}]*\}/m)[0], /flex: 1 1 0; min-width: min-content;/);
});

test('가위바위보 결과: 좁으면 낸 손과 결과가 함께 아래 줄로 내려가 뽑힌 사람의 이름이 사라지지 않아요(폰)', async () => {
  const { RpsBody } = await load('/src/components/GameBodies.jsx');
  const game = { id: 1, type: 'rps', status: 'ended', phase: 'done', v: 3, config: { target: 'win' }, players: [{ userId: 1 }, { userId: 2 }], startPlayers: [1, 2], waiting: [], result: { userId: 2, target: 'win', round: 1 },
    state: { round: 1, alive: [2], thrown: [], rounds: [{ round: 1, hands: { 1: 'rock', 2: 'paper' }, out: [1] }] } };
  const html = renderToStaticMarkup(React.createElement(RpsBody, { game, nameOf: (id) => ({ 1: '지영', 2: '민수' })[id], face: () => null, meId: 1, live: false }));
  assert.match(html, /<ul class="game-rows rps-rows"/);
  assert.match(html, /<span class="game-row-val">(?:(?!<\/li>).)*<span class="game-tag is-picked">뽑혔어요<\/span><\/span><\/li>/);
  const css = read('../mobile/src/ui/games.css');
  assert.match(css, /:is\(\.dice-rows, \.rps-rows\) \.game-row \{ flex-wrap: wrap;/);
  assert.doesNotMatch(html, /game-tag[^"]* picked"/, '폰의 .picked(고른 사람 줄) 여백이 섞여 글자가 아래로 처졌어요');
});

test('사다리 이름과 결과는 낱말 사이에서만 나누고 고르게 나눠요(두 앱). 이름이 길면 동그라미를 이름 위로', async () => {
  assert.match(read('src/components/ladderParts.css'), /\.ladder-cols > \* > span \{[^}]*word-break: keep-all; text-wrap: balance;/);
  const { LadderFace } = await load('/src/components/LadderParts.jsx');
  const face = (players) => renderToStaticMarkup(React.createElement(LadderFace, { ladder: { title: '', players, results: players.map(() => '꽝'), rows: 4, rungs: [] } }));
  assert.doesNotMatch(face(['나주인', '이동료', '김하늘', '박서준']), /data-stack/);
  assert.match(face(['Christopher', 'Alexandra', 'Owner', 'Kim']), /data-stack/);
  assert.match(face(['Christopher', 'Alexandra']), /<button[^>]*title="Christopher"/, 'Mac 은 가리키면 온전한 이름');
});

// ── 2차 독립 검토에서 나온 것(2026-12-24) ──
test('투표 칸을 두 번 누르면(더블클릭) 한 번만 세요. 다른 칸은 바로 받고, 잠시 뒤 다시 누르면 취소돼요', async (t) => {
  const { PollCard } = await load('/src/components/Poll.jsx');
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const m = await mountCalls(t, PollCard, { m: pollMsg([]), poll: { ...LUNCH, multi: true }, ctx: { user: { id: 1, name: '지영' }, canPost: true, onToast: noop } });
  const opt = () => m.container.querySelectorAll('.poll-option');
  const on = () => opt().map((b) => props(b)['aria-pressed']);
  await click(opt()[0]);
  t.mock.timers.tick(150);
  await click(opt()[0]);
  assert.deepEqual(on(), [true, false, false], '골랐다가 바로 취소됐어요');
  await click(opt()[1]);
  t.mock.timers.tick(100);
  await click(opt()[2]);
  assert.deepEqual(on(), [true, true, true]);
  t.mock.timers.tick(400);
  await click(opt()[0]);
  assert.deepEqual(on(), [false, true, true]);
  assert.deepEqual(m.calls.map((c) => c.body.choices), [[0], [0, 1], [0, 1, 2], [1, 2]]);
});

test('전송 번호: 서버가 분명히 거절한 것만 돌려주고, 올라갔을 수도 있는 번호는 끝까지 그 내용의 것이에요', async () => {
  const { cidKeeper } = await load('/src/lib/outbox.js');
  const no = (status) => Object.assign(new Error('x'), { status });
  const cid = cidKeeper('activity-draft-5-1');
  assert.equal(cid('draft'), 'activity-draft-5-1');
  cid.failed('draft', no(409));
  assert.equal(cid({ q: 2 }), 'activity-draft-5-1', '거절된 제안의 번호를 고친 것이 이어 가져요');
  for (const error of [new Error('끊겼어요'), no(0), no(408), no(500), no(503)]) {
    const one = cidKeeper('activity-draft-6-1');
    one('draft');
    one.failed('draft', error);
    assert.notEqual(one({ q: 2 }), 'activity-draft-6-1', String(error.status));
    // 답을 못 받은 뒤 다시 보낸 것이 거절돼도(예: 너무 자주 보냄) 앞의 것이 올라갔을 수 있어요
    one.failed('draft', no(429));
    assert.equal(one('draft'), 'activity-draft-6-1');
    assert.notEqual(one({ q: 3 }), 'activity-draft-6-1');
  }
});

test('AI 제안: 올리는 동안 [수정]은 꺼지고, 서버가 거절한 뒤 고쳐 올리면 제안의 번호로 올라가요', async (t) => {
  const { default: ActivityPreview } = await load('/src/components/ActivityPreview.jsx');
  const sent = [];
  let answer = null;
  const post = (b) => { sent.push(b); return sent.length === 1 ? new Promise((_, no) => { answer = () => no(Object.assign(new Error('거절했어요'), { status: 409 })); }) : Promise.resolve({}); };
  const m = await mountMac(t, ActivityPreview, { proposal: { kind: 'poll', draft: LUNCH }, sourceId: 5, revision: 1, post }, async () => ({}));
  const edit = () => byText(m.container, 'button', '수정');
  assert.ok(!props(edit()).disabled);
  await act(async () => { props(byText(m.container, 'button', '올리기')).onClick(ev()); await new Promise((r) => setTimeout(r, 5)); });
  assert.equal(props(edit()).disabled, true, '올리는 동안 고쳐 올리면 두 장이 돼요');
  await act(async () => { answer(); await new Promise((r) => setTimeout(r, 5)); });
  assert.ok(!props(edit()).disabled);
  await click(edit());
  const title = m.box().querySelectorAll('input').find((b) => props(b).value === '점심');
  await act(async () => props(title).onChange({ target: { value: '저녁' } }));
  await click(m.box().querySelectorAll('button').filter((b) => /투표 올리기/.test(b.textContent)).at(-1));
  assert.deepEqual(sent.map((b) => [b.poll.question, b.clientId]), [['점심', 'activity-draft-5-1'], ['저녁', 'activity-draft-5-1']]);
});

for (const kind of ['dice', 'ladder']) test(`쓰던 게임(${kind}): 답을 못 받고 나갔다가 그대로 다시 열어 올리면 같은 번호, 버리고 새로 만들면 새 번호예요`, async (t) => {
  const { clearGames, dropGame, keepGame, keptGame } = await load('/src/lib/gameDrafts.js');
  const Comp = kind === 'dice' ? (await load('/src/components/Game.jsx')).GameSetupDialog : (await load('/src/components/Ladder.jsx')).LadderDialog;
  const ids = [];
  let fail = () => { throw new Error('끊겼어요'); };
  const m = await mountMac(t, Comp, { type: kind }, async (method, _path, b) => { if (method === 'POST') { ids.push(b.clientId); fail(); } return {}; });
  let n = 0;
  const open = async () => {
    const was = keptGame(1, 1, kind);
    await m.render(React.createElement(Comp, { key: n++, roomId: 1, type: kind, me: { id: 1, name: '지영' }, members: [{ userId: 2, name: '민수' }], initial: was, kept: was, onKeep: (v) => keepGame(1, 1, kind, v), onBack: noop, onClose: noop, onToast: noop, onPosted: () => clearGames(1, 1) }));
    const add = byText(m.box(), 'button', '제목 붙이기'); // 제목 칸은 눌러야 열려요. 쓰던 제목이 있으면 처음부터 열려 있어요
    if (add) await click(add);
  };
  const write = async (v) => act(async () => props(m.box().querySelectorAll('input').at(kind === 'dice' ? 0 : -1)).onChange({ target: { value: v } }));
  const post = () => click(m.box().querySelector('.modal-foot').querySelectorAll('button').at(-1));
  await open(); await write('커피'); await post();
  await open(); await post();
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1], '같은 초안인데 두 장이 올라갈 수 있어요');
  await open(); await write('점심'); await post();
  assert.notEqual(ids[2], ids[0]);
  dropGame(1, 1, kind);
  assert.equal(keptGame(1, 1, kind), null);
  await open(); await write('커피'); await post();
  assert.notEqual(ids[3], ids[0], '버린 뒤 새로 만든 것은 다른 게임이에요');
  fail = noop;
  await open(); await post();
  assert.equal(ids[4], ids[3]);
  await open(); await write('커피'); await post();
  assert.notEqual(ids[5], ids[3], '올린 뒤에 만든 것은 다른 게임이에요');
});

test('쓰던 게임의 전송 번호는 10분까지만 이어져요(한참 뒤 같은 내용으로 또 만든 것은 새 게임)', async (t) => {
  const { gameCid } = await load('/src/lib/gameDrafts.js');
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const first = gameCid(7, 1, 'dice');
  const id = first('draft');
  first.failed('draft', new Error('끊겼어요'));
  t.mock.timers.tick(9 * 60_000);
  assert.equal(gameCid(7, 1, 'dice')('draft'), id);
  t.mock.timers.tick(2 * 60_000);
  assert.notEqual(gameCid(7, 1, 'dice')('draft'), id);
});

test('쓰던 돌림판에 고른 사람이 채널을 나갔으면 지금 있는 사람만 올라가고, 칸 비중은 그 사람을 따라가요', async (t) => {
  const { GameSetupDialog } = await load('/src/components/Game.jsx');
  const m = await mountCalls(t, GameSetupDialog, { type: 'wheel', initial: { source: 'people', people: [1, 99, 2, 3], weighted: true, weights: [1, 2, 3, 4] }, onKeep: noop, onBack: noop });
  assert.match(all(), /항목3\/12/);
  await click(m.box().querySelectorAll('.game-person')[0]); // 나를 빼도 비중은 그대로 그 사람 것
  await click(byText(m.box(), 'button', '돌리기'));
  const game = m.calls.find((c) => c.method === 'POST')?.body.game;
  assert.deepEqual([game?.labels, game?.config.weights], [['민수', '하린'], [3, 4]]);
});

test('쓰던 오목의 상대가 채널을 나갔으면 다시 고르게 해요', async (t) => {
  const { GameSetupDialog } = await load('/src/components/Game.jsx');
  const m = await mountCalls(t, GameSetupDialog, { type: 'omok', initial: { opponent: 99 }, onKeep: noop, onBack: noop });
  const post = () => click(m.box().querySelector('.modal-foot').querySelectorAll('button').at(-1));
  await post();
  assert.equal(m.calls.filter((c) => c.method === 'POST').length, 0, '나간 사람에게 도전했어요');
  assert.match(m.box().querySelector('.error-text').textContent, /상대를 선택해 주세요/);
  await click(byText(m.box(), 'button', '하린'));
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); }); // 단추가 돌아올 때까지
  await post();
  assert.equal(m.calls.find((c) => c.method === 'POST')?.body.game.config.opponent, 3);
});

test('쓰던 게임의 심판이 채널을 나갔으면 처음처럼 고를 수 있는 봇으로 돌아가요', async (t) => {
  const { GameSetupDialog } = await load('/src/components/Game.jsx');
  const m = await mountCalls(t, GameSetupDialog, { type: 'liar', initial: { referee: 99 }, onKeep: noop, onBack: noop });
  await click(m.box().querySelector('.modal-foot').querySelectorAll('button').at(-1));
  assert.equal(m.calls.find((c) => c.method === 'POST')?.body.game.referee, undefined);
});

// ── 3차 독립 검토에서 나온 것(2026-12-24) ──
/**
 * 새 값을 그린 바로 그 순간(눈에 보이기 전)의 모습을 read 로 읽어요. act 는 뒤따르는 고침까지 모두 끝내 버려 한 장면 비치는 것을 볼 수 없어서, act 없이 그려요.
 */
async function firstPaint(t, Comp, one, two, read, between = noop) {
  const m = await mountMini(t, act);
  const calm = { matches: false, addEventListener() {}, removeEventListener() {} };
  Object.assign(globalThis.window, { room: { api: async () => ({}), on: noop, off: noop }, matchMedia: () => calm });
  const old = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame, getComputedStyle: globalThis.getComputedStyle };
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: noop, getComputedStyle: () => ({ getPropertyValue: () => '40ms' }) });
  t.after(() => Object.assign(globalThis, old));
  const seen = [];
  const Watch = (p) => { React.useLayoutEffect(() => { queueMicrotask(() => seen.push(read(m.container))); }); return React.createElement(Comp, p); };
  await m.render(React.createElement(Watch, one));
  await between(m);
  seen.length = 0;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  await m.paint(React.createElement(Watch, two));
  const first = seen[0];
  await new Promise((r) => setTimeout(r, 120)); // 40ms 돌고 멈춤
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return { first, last: read(m.container), m };
}
const wheelCard = (rounds, over = {}) => ({ m: { id: 7001, roomId: 1, game: { id: 7001, roomId: 1, v: rounds.length, type: 'wheel', status: 'running', players: [], startPlayers: [], startedAt: '2020-01-01T00:00:00Z', config: { count: 2, anyone: true }, state: { rounds }, ...over } }, meta: { type: 'wheel', labels: ['국밥', '아주 긴 이름의 마라탕 가게'] }, ctx: { user: { id: 1, name: '지영' }, members: [], canPost: true, onToast: noop } });

test('돌림판 마지막 회차: 도는 동안 화면 읽기용 글은 "돌리는 중"이고 멈춘 뒤에 결과를 읽어요. 첫 장면에도 결과가 비치지 않아요', async (t) => {
  const { GameCard } = await load('/src/components/Game.jsx');
  const round = (index) => ({ index, by: 2, at: 0 });
  const rounds = [0, 1, 0, 1].map(round);
  const { first, last } = await firstPaint(t, GameCard, wheelCard(rounds), wheelCard([...rounds, round(1)], { status: 'ended', moves: [], result: { index: 1 } }), (c) => {
    const box = c.querySelector('.wheel-result');
    return { read: c.querySelectorAll('.sr-only').map((el) => el.textContent).join(), win: !!c.querySelector('.wheel-win'), hold: box.className.includes('hold'), hidden: box.getAttribute('aria-hidden'), text: box.textContent };
  });
  assert.deepEqual([first.read, first.win, first.hold, first.hidden], ['돌리는 중', false, true, 'true']);
  assert.match(first.text, /아주 긴 이름의 마라탕 가게/, '나올 이름으로 자리를 잡아 둬요');
  assert.deepEqual([last.read, last.win, last.hold, last.hidden], ['아주 긴 이름의 마라탕 가게 · 5회차', true, false, null]);
});

test('돌림판: 숨긴 결과 칸은 보이지 않은 채 자리만 차지하고, 도는 중의 세 줄과 겹쳐요(두 앱)', () => {
  for (const p of ['src/styles.css', '../mobile/src/ui/games.css']) {
    const c = read(p);
    assert.match(c, /\.wheel-result\.hold \{ visibility: hidden; animation: none; \}/, p);
    assert.match(c, /\.wheel-slot \{ display: grid;/, p);
    assert.match(c, /\.wheel-slot > \* \{ grid-area: 1 \/ 1; \}/, p);
  }
});

test('퀴즈·가위바위보: 다음 문제나 라운드의 첫 장면에 지난번에 고른 것이 켜져 있지 않아요', async (t) => {
  const { WordBody } = await load('/src/components/WordGames.jsx');
  const quiz = (n) => ({ game: { id: 7002, roomId: 1, type: 'quiz', status: 'running', startedAt: 1, phase: `q-${n}`, players: [{ userId: 1 }], startPlayers: [1], state: { n, count: 5, current: { q: `문제 ${n}`, choices: ['하나', '둘'] }, answered: [] } }, meta: {}, nameOf, face, meId: 1, live: true, now: 0, api: async () => ({}), toast: noop, members: [] });
  const on = (sel) => (c) => c.querySelectorAll(sel).map((b) => props(b)['aria-checked']);
  await t.test('퀴즈', async (t2) => {
    const { first } = await firstPaint(t2, WordBody, quiz(1), quiz(2), on('.word-choice'), async (m) => {
      await click(m.container.querySelectorAll('.word-choice')[1]);
      await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
      assert.deepEqual(on('.word-choice')(m.container), [false, true]);
    });
    assert.deepEqual(first, [false, false]);
  });
  await t.test('가위바위보', async (t2) => {
    const { GameCard } = await load('/src/components/Game.jsx');
    const rps = (round) => ({ ...wheelCard([]), m: { id: 7003, roomId: 1, game: { id: 7003, roomId: 1, v: round, turnSeq: round, type: 'rps', status: 'running', phase: 'throw', players: [{ userId: 1 }, { userId: 2 }], startPlayers: [1, 2], waiting: [1, 2], startedAt: '2020-01-01T00:00:00Z', config: { target: 'lose' }, state: { round, alive: [1, 2], thrown: [], rounds: [] } } }, meta: { type: 'rps' } });
    const { first } = await firstPaint(t2, GameCard, rps(1), rps(2), on('.rps-hand'), async (m) => {
      await click(m.container.querySelectorAll('.rps-hand')[1]);
      assert.deepEqual(on('.rps-hand')(m.container), [false, true, false]);
    });
    assert.deepEqual(first, [false, false, false]);
  });
});

test('투표: Enter 를 누르고 있어도 한 번만 세고, 뗐다 다시 누른 Enter 와 Space 는 그대로 받아요(두 앱)', async (t) => {
  const { PollCard } = await load('/src/components/Poll.jsx');
  const m = await mountCalls(t, PollCard, { m: pollMsg([]), poll: LUNCH, ctx: { user: { id: 1 }, canPost: true, onToast: noop } });
  const stopped = (key, repeat) => { let n = 0; props(m.container.querySelector('.poll-option')).onKeyDown({ key, repeat, preventDefault: () => { n++; } }); return n; };
  assert.deepEqual([stopped('Enter', false), stopped('Enter', true), stopped(' ', true), stopped('Tab', true)], [0, 1, 0, 0]);
  for (const p of ['src/components/Poll.jsx', '../mobile/src/ui/Poll.jsx']) assert.match(read(p), /<PollFace /, p);
});

test('사다리 창: 당첨 수를 늘리면 내용 칸이 생기고, [결과 직접 쓰기]는 그 자리에서 줄마다 적는 칸으로 바뀌어요', async (t) => {
  const { LadderDialog } = await load('/src/components/Ladder.jsx');
  const m = await mountCalls(t, LadderDialog, { onKeep: noop, onClose: noop });
  const box = () => globalThis.document.body;
  const labels = () => box().querySelectorAll('input').map((b) => props(b)['aria-label']);
  assert.deepEqual(labels(), ['이름 직접 쓰기', '당첨 수', '당첨 내용(예: 커피 사기)']);
  await click(box().querySelectorAll('button').find((b) => props(b)['aria-label'] === '당첨 수 늘리기'));
  assert.deepEqual(labels(), ['이름 직접 쓰기', '당첨 수', '당첨 1 내용', '당첨 2 내용']);
  assert.equal(props(box().querySelectorAll('button').find((b) => props(b)['aria-label'] === '당첨 수 늘리기')).disabled, true, '세 명이면 둘까지');
  await act(async () => props(box().querySelectorAll('input')[0]).onChange({ target: { value: '외부 손님' } }));
  await click(byText(box(), 'button', '추가'));
  assert.equal(props(byText(box(), 'button', '외부 손님'))['aria-pressed'], true);
  await click(byText(box(), 'button', '결과 직접 쓰기'));
  assert.equal(box().querySelectorAll('.ladder-edit-row').length, 4);
  await act(async () => props(box().querySelectorAll('input')[7]).onChange({ target: { value: '간식' } }));
  await click(byText(box(), 'button', '사다리 올리기'));
  const { ladder } = m.calls.find((c) => c.method === 'POST').body;
  assert.equal(ladder.players.at(-1), '외부 손님');
  assert.deepEqual([...ladder.results].sort(), ['간식', '꽝', '당첨', '당첨'].sort());
});

test('옛 앱이 올린 사다리(열 명·긴 이름·모두 꽝)도 같은 카드로 보이고 끝까지 탈 수 있어요', async (t) => {
  const { LadderCard } = await load('/src/components/Ladder.jsx');
  const { makeRungs, ladderOutcome } = await load('/core/ladder.mjs');
  const old = { players: Array.from({ length: 10 }, (_, i) => `참가자 이름이 아주 길어요 ${i}`), results: Array(10).fill('꽝'), ...makeRungs(10, () => 0.3, 30) };
  const m = await mountMac(t, LadderCard, { ladder: old });
  assert.equal(m.container.querySelectorAll('.ladder-player').length, 10);
  await click(byText(m.container, 'button', '모두 보기'));
  const rows = m.container.querySelector('.ladder-summary').children;
  assert.deepEqual(rows.map((li) => li.textContent), old.players.map((p, i) => p + old.results[ladderOutcome(old)[i]]));
  assert.equal(m.container.querySelector('.game-pill').textContent, '끝');
});

test('투표 카드: 한 시간도 안 남으면 머리에 남은 분만, 그 전에는 발에 마감 시각만 보여요', async () => {
  const { minutesLeft } = await load('/src/lib/poll.js');
  const now = Date.parse('2026-12-24T03:00:00Z');
  const at = (min) => new Date(now + min * 60000).toISOString();
  assert.deepEqual([at(0.5), at(12), at(59), at(60), at(-1), undefined].map((v) => minutesLeft(v, now)), [1, 12, 59, 0, 0, 0]);
  const { PollFace } = await load('/src/components/PollParts.jsx');
  const draw = (min) => renderToStaticMarkup(React.createElement(PollFace, { poll: { ...LUNCH, closesAt: at(min) }, rows: [], total: 0, now }));
  assert.match(draw(12), /12분 남음/);
  assert.doesNotMatch(draw(12), /<time/);
  assert.match(draw(180), /<time[^>]*>[^<]+ 마감<\/time>/);
  assert.doesNotMatch(draw(180), /game-pill/);
});
