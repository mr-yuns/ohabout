// Mac 게임 화면: 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nAiUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 게임 이름·맵 이름 같은 core/games 문구는 4단계라 여기서는 영어 견본으로 둔다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-games-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { GameSetupDialog, GamePicker, GameTimer, GameCard, FairnessDialog } from ${JSON.stringify(src('components/Game.jsx'))};`,
  `export { SecretBody, HostPicker } from ${JSON.stringify(src('components/SecretGames.jsx'))};`,
  `export { GameRecordBody } from ${JSON.stringify(src('components/GameRecord.jsx'))};`,
  `export { RefereePicker } from ${JSON.stringify(src('components/WordGames.jsx'))};`,
  `export { gameFoot, gamePreviewLine, setupDesc, setupModeHint, gameActions } from ${JSON.stringify(src('lib/games.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
// 사람이 쓴 글(이름)은 번역하지 않으므로 견본 이름은 영어. 게임 이름(core/games)은 4단계까지 한국어라 그 낱말은 걸러 본다.
const noHangul = (html, what) => assert.deepEqual(html.match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

const members = [
  { userId: 1, name: 'Mina' },
  { userId: 2, name: 'Joon' },
];
const me = { id: 1, name: 'Mina' };
const base = { roomId: 7, members, me, onClose() {} };

test('게임 설정 창: 영어에는 한글이 없고 한국어는 그대로', () => {
  for (const type of ['wheel', 'lots', 'rps', 'dice']) {
    noHangul(draw('en', m.GameSetupDialog, { ...base, type }), `setup ${type} en`);
  }
  const en = draw('en', m.GameSetupDialog, { ...base, type: 'lots' });
  assert.match(en, /Prize names/);
  assert.match(en, /Post sign-up/);
  const ko = draw('ko', m.GameSetupDialog, { ...base, type: 'lots' });
  assert.match(ko, /당첨 이름/);
  assert.match(ko, /모집 올리기/);
  assert.match(draw('en', m.GameSetupDialog, { ...base, type: 'wheel' }), /Anyone can spin again/);
  assert.match(draw('ko', m.GameSetupDialog, { ...base, type: 'wheel' }), /누구나 다시 돌리기/);
});

test('게임 고르기 창', () => {
  const en = draw('en', m.GamePicker, { roomId: 7, dm: false, onPick() {}, onClose() {} });
  assert.match(en, /Choose a game to play together here/);
  assert.match(en, /Checking games in progress/);
  noHangul(en.replace('<b>/게임</b>', ''), 'picker en'); // 입력칸 명령은 아직 한국어 명령만 받아요(Game.jsx GAME_COMMAND)
  assert.match(en, /Dice/);
  assert.match(en, /Hidden roles/);
  assert.match(en, /1-10 players/);
  const ko = draw('ko', m.GamePicker, { roomId: 7, dm: false, onPick() {}, onClose() {} });
  assert.match(ko, /채널에서 함께 할 게임을 선택해요/);
  assert.match(ko, /<b>\/게임<\/b>을 쳐도 열려요/);
});

test('숨은 역할 카드(라이어·마피아)와 진행자 고르기', () => {
  const liar = { id: 5, roomId: 7, type: 'liar', status: 'open', phase: 'open', players: [{ userId: 1 }, { userId: 2 }], state: {}, createdBy: 1 };
  const nameOf = (id) => (id === 1 ? 'Mina' : 'Joon');
  const face = () => null;
  const common = { game: liar, nameOf, face, meId: 1, live: true, now: Date.now(), api: async () => ({}), toast() {} };
  const en = draw('en', m.SecretBody, common);
  assert.match(en, /Press \[Start\] once everyone has joined/);
  noHangul(en, 'liar open en');
  assert.match(draw('ko', m.SecretBody, common), /모이면 \[시작\]을 눌러요/);
  const run = { ...liar, status: 'running', phase: 'describe-1', state: { order: [1, 2], turn: 2, lines: [{ by: 1, text: 'round' }], round: 1, rounds: 2, category: 'any' } };
  const enRun = draw('en', m.SecretBody, { ...common, game: run });
  noHangul(enRun, 'liar running en');
  assert.match(enRun, /Joon · round 1/);
  const host = draw('en', m.HostPicker, { members, meId: 1, value: 'none', onChange() {} });
  assert.match(host, /No host/);
  assert.match(draw('en', m.HostPicker, { members, meId: 1, value: 'none', onChange() {}, kind: 'referee' }), /No referee/);
  assert.match(draw('ko', m.HostPicker, { members, meId: 1, value: 'none', onChange() {} }), /진행자 없이/);
});

// ── 카드: 여러 종류·상태(영어에는 한글이 없고, 한국어는 그대로)
const now = new Date().toISOString();
const ctx = { user: me, members, canPost: true, dm: false, onToast() {} };
const baseGame = { roomId: 7, createdBy: 1, createdAt: now, v: 1, config: {}, players: [{ userId: 1, seat: 0 }, { userId: 2, seat: 1 }], startPlayers: [], state: {}, waiting: [] };
const G = (over) => ({ ...baseGame, status: 'open', ...over });
const card = (locale, game, extra = {}) => draw(locale, m.GameCard, { m: { id: game.id, game }, meta: { type: game.type, title: '' }, ctx, ...extra });
const cases = {
  diceOpen: G({ id: 11, type: 'dice', max: 10, config: { target: 'high', count: 1 } }),
  diceEnded: G({ id: 12, type: 'dice', status: 'ended', startPlayers: [1, 2], config: { target: 'high', count: 1 }, state: { rolls: { 1: [3], 2: [5] }, round: 1 }, result: { winners: [2], value: 5 } }),
  rpsRunning: G({ id: 13, type: 'rps', status: 'running', startPlayers: [1, 2], waiting: [1], config: { target: 'lose' }, state: { round: 2, alive: [1, 2], thrown: [2] } }),
  lotsOpen: G({ id: 14, type: 'lots', max: 20, config: { wins: 1, reveal: 'each' } }),
  wheelRunning: G({ id: 15, type: 'wheel', status: 'running', labels: ['Gimbap', 'Ramen', 'Salad'], config: { count: 3 }, state: { rounds: [{ index: 1, by: 1 }] }, startedAt: now }),
  omokOpen: G({ id: 16, type: 'omok', players: [{ userId: 1, seat: 0 }], config: { opponent: null } }),
  omokRunning: G({ id: 17, type: 'omok', status: 'running', startPlayers: [1, 2], phase: 'play', state: { turn: 'w', stones: [[7, 7, 'b']], colors: { 1: 'b', 2: 'w' }, undo: null, timeouts: {} }, deadline: new Date(Date.now() + 40000).toISOString() }),
  marbleOpen: G({ id: 18, type: 'marble', labels: ['Gimbap', 'Ramen'], config: { count: 2, map: 'doors', rule: 'last' } }),
  wordchainRunning: G({ id: 19, type: 'wordchain', status: 'running', startPlayers: [1, 2], referee: { userId: 2, ai: 'claude' }, phase: 'turn', state: { chain: [{ w: 'apple', by: 1 }], letter: 'e', turn: 2, lives: { 1: 3, 2: 3 }, out: [] }, waiting: [2] }),
  liarOpen: G({ id: 20, type: 'liar', max: 8, config: { rounds: 1, category: 'food' } }),
  mafiaRunning: G({ id: 21, type: 'mafia', status: 'running', startPlayers: [1, 2], phase: 'night-1', state: { n: 1, alive: [1, 2], dead: [], skip: [] } }),
  cancelled: G({ id: 22, type: 'dice', status: 'cancelled', startedAt: null }),
};
const BAD = /undefined|\[object|NaN|\{[a-z]+\}/;

test('카드: 여러 종류·상태를 영어로 그리면 한글이 없고, 한국어로 그리면 알약·이름이 원문 그대로', () => {
  for (const [name, game] of Object.entries(cases)) {
    const en = card('en', game);
    noHangul(en, `${name} en`);
    assert.doesNotMatch(en, BAD, `${name} en placeholder`);
    const ko = card('ko', game);
    assert.doesNotMatch(ko, BAD, `${name} ko placeholder`);
  }
  assert.match(card('en', cases.diceOpen), /Dice/);
  assert.match(card('en', cases.diceOpen), /Open 2\/10/);
  assert.match(card('ko', cases.diceOpen), /주사위/);
  assert.match(card('ko', cases.diceOpen), /모집 중 2\/10/);
  assert.match(card('en', cases.rpsRunning), /Round 2/i);
  assert.match(card('ko', cases.rpsRunning), /2라운드/);
  assert.match(card('en', cases.omokRunning), /White&#x27;s turn/);
  assert.match(card('ko', cases.omokRunning), /백 차례/);
  assert.match(card('en', cases.omokOpen), /Awaiting challenger/);
  assert.match(card('ko', cases.omokOpen), /도전 대기/);
  assert.match(card('en', cases.marbleOpen), /Revolving Doors/);
  assert.match(card('ko', cases.marbleOpen), /<b>회전문<\/b><span>보통 · 약 25초 · 꼴등 뽑기<\/span>/);
  assert.match(card('en', cases.wordchainRunning), /Word 2/);
  assert.match(card('ko', cases.wordchainRunning), /2번째 말/);
  assert.match(card('en', cases.mafiaRunning), /Night 1/);
  assert.match(card('ko', cases.mafiaRunning), /밤 1/);
  assert.match(card('en', cases.cancelled), /Cancelled/);
  assert.match(card('ko', cases.cancelled), /취소됨/);
});

test('카드 미리보기와 공정성 창', () => {
  const draft = { type: 'wheel', title: '', labels: ['A', 'B'], config: {} };
  const en = draw('en', m.GameCard, { m: {}, meta: draft, ctx, preview: true });
  noHangul(en, 'preview en');
  assert.match(en, /Preview/);
  assert.match(draw('ko', m.GameCard, { m: {}, meta: draft, ctx, preview: true }), /미리보기/);
  const fair = draw('en', m.FairnessDialog, { game: cases.diceEnded, onClose() {} });
  noHangul(fair, 'fair en');
  assert.match(draw('ko', m.FairnessDialog, { game: cases.diceEnded, onClose() {} }), /공정성 확인/);
});

test('영어 복수형: 1초·1명·1개', () => {
  const en1 = draw('en', m.GameSetupDialog, { ...base, type: 'wheel', initial: { source: 'text', text: 'One' } });
  assert.match(en1, /1 item/);
  assert.doesNotMatch(en1, /1 items/);
  const people = draw('en', m.GameSetupDialog, { ...base, members: [], type: 'wheel', initial: { source: 'people' } });
  assert.match(people, /1 person/);
  assert.doesNotMatch(people, /1 people/);
});

test('카드 몸: 영어 글이 자리표시 없이 나오고 한국어 원문이 그대로', () => {
  const text = (html) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const pairs = [
    [cases.diceEnded, /Highest roller: Joon · 5/, /가장 높은 사람 Joon님 · 5/],
    [cases.rpsRunning, /Round 2 · Finding the loser/, /2라운드 · 진 한 사람 찾기/],
    [cases.lotsOpen, /1 winning ticket · Revealed as each ticket is drawn/, /당첨 1장 · 뽑는 즉시 공개/],
    [cases.wheelRunning, /Spun by Mina/, /Mina님이 돌렸어요/],
    [cases.marbleOpen, /Medium · about 25 sec · Select the last/, /보통 · 약 25초 · 꼴등 뽑기/],
    [cases.wordchainRunning, /Joon&#x27;s bot/, /Joon님의 봇/],
    [cases.omokRunning, /Timeouts 0\/3/, /초과 0\/3/],
    [cases.mafiaRunning, /2 alive/, /2명 생존/],
  ];
  for (const [game, en, ko] of pairs) {
    assert.match(text(card('en', game)), en);
    assert.match(text(card('ko', game)), ko);
  }
});
