// 게임 규칙 모듈의 글자(이름·안내 문구·알약·글 한 줄·맵·고르기 창)가 사전에서 풀리는지 봅니다.
// 한국어는 사전으로 옮기기 전의 원문(fixtures/gamesKoText.json)과 같고, 영어에는 한글이 없고, 언어를 바꾸면 바로 따라가요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collect } from './support/gamesCases.mjs';
import { createI18n, getLocale, setLocale } from '../core/i18n/index.mjs';
import { GAME_CATALOG, GAME_GROUPS, gameProblem, gameText } from '../core/games/index.mjs';
import { MAPS, getMap } from '../core/games/marble/maps.mjs';
import { liarCategoryKo, LIAR_CATEGORIES } from '../core/games/liarWords.mjs';
import dice from '../core/games/dice.mjs';
import liar from '../core/games/liar.mjs';
import omok from '../core/games/omok.mjs';
import { wordProblem } from '../core/games/wordchain.mjs';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { parseActivityDraft } from '../core/activityRequest.mjs';

const DIR = new URL('../core/games/', import.meta.url).href;
const KO = JSON.parse(readFileSync(new URL('./fixtures/gamesKoText.json', import.meta.url), 'utf8'));
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
// 영어에도 한글이 남는 글자: 끝말잇기가 시작해야 하는 글자 자체(게임 내용), 옛 앱이 읽는 글(늘 한국어)
const CONTENT = new Set(['wordchain.word.starts', 'gameText']);
const original = getLocale();
after(() => setLocale(original));

test('ko: 사전에서 푼 모든 글자가 사전으로 옮기기 전의 원문과 같다', async () => {
  setLocale('ko');
  const now = await collect(DIR);
  assert.deepEqual(Object.keys(now), Object.keys(KO));
  for (const k of Object.keys(KO)) assert.equal(now[k], KO[k], k);
});

test('en: 같은 글자에 한글이 없고(내용 데이터 제외) 비지 않고 키가 그대로 새지 않는다', async () => {
  setLocale('en');
  const now = await collect(DIR);
  assert.deepEqual(Object.keys(now), Object.keys(KO));
  for (const [k, v] of Object.entries(now)) {
    if (KO[k] === null) { assert.equal(v, null, k); continue; }
    assert.equal(typeof v, 'string', k);
    assert.ok(v && !/^games\.|^errors\.|^THROW/.test(v), `${k}: ${v}`);
    if (CONTENT.has(k)) continue;
    assert.ok(!HANGUL.test(v), `${k}: ${v}`);
  }
  assert.equal(now.gameText, KO.gameText, '본문에 들어가 다른 기기로 가는 글은 늘 한국어');
  // 영어 문장 몇 개를 정확히
  assert.equal(now['dice.name'], 'Dice');
  assert.equal(now['dice.plain'], '🎲 Dice: Title');
  assert.equal(now['dice.config.count'], 'Choose 1 to 3 dice.');
  assert.equal(now['wheel.move.max'], 'You can spin up to 5 times.');
  assert.equal(now['index.problem.range'], 'Dice can be played by 1 to 10 players.');
  assert.equal(now['index.catalog.full'], '3 games are in progress. You can open one when another ends');
  assert.equal(now['marble.plain.many'], '🎱 Pinball race: T / a · b · c · d · e · f and 2 more');
  assert.equal(now['mafia.phase.vote'], 'Day 2 · Vote');
  assert.equal(now['map.hourglass.labels'], 'Hourglass|Rebound|Three-way');
  assert.equal(now['rule.last'], 'Last place only');
  assert.equal(now['topic.genre'], 'Movie genres');
});

test('언어를 바꾸면 고르기 창·맵·이름표가 바로 따라간다(읽는 순간에 풀기)', () => {
  setLocale('ko');
  assert.equal(GAME_CATALOG[1].name, '주사위');
  assert.equal(GAME_CATALOG[1].people, '1~10명');
  assert.equal(GAME_GROUPS[0].label, '바로 결정');
  assert.equal(MAPS[0].name, '산들 핀숲');
  const built = getMap('grove'); // 한 번 만들어 두는 판이라 글자는 읽을 때 풀려야 한다
  assert.equal(built.world.labels[0].text, '핀 숲');
  assert.equal(dice.name, '주사위');
  setLocale('en');
  assert.equal(GAME_CATALOG[1].name, 'Dice');
  assert.equal(GAME_CATALOG[1].people, '1-10 players');
  assert.equal(GAME_GROUPS[0].label, 'Quick picks');
  assert.equal(MAPS[0].name, 'Pin Grove');
  assert.equal(built.world.labels[0].text, 'Pin grove');
  assert.equal(dice.name, 'Dice');
  setLocale('ko');
  assert.equal(built.world.labels[0].text, '핀 숲');
});

test('안내 문구는 마지막 인자의 번역 함수로 만든다(서버가 요청의 언어로 말함, 화면 언어와 무관)', () => {
  setLocale('ko');
  const en = createI18n('en').t;
  const g = { phase: 'roll', players: [1], state: { rolls: { 1: { value: 1 } } } };
  assert.equal(dice.moveProblem(g, { kind: 'roll' }, 1), '이미 굴렸어요.');
  assert.equal(dice.moveProblem(g, { kind: 'roll' }, 1, en), "You've already rolled.");
  assert.equal(dice.configProblem({ count: 9 }, en), 'Choose 1 to 3 dice.');
  assert.equal(omok.contentProblem({ title: 'x'.repeat(61) }, en), 'Titles can be up to 60 characters.');
  assert.equal(gameProblem({ type: 'nope' }, en), "This game isn't available yet.");
  assert.equal(gameProblem({ type: 'omok', players: [1] }, en), 'Omok is posted as a sign-up card and starts once everyone joins with [Join].');
  assert.equal(wordProblem({ letter: '가', chain: [] }, '', en), 'Enter a word.');
  assert.equal(wordProblem({ letter: '가', chain: [] }, '나무', en), "The word has to start with '가'.");
  assert.equal(wordProblem({ letter: '가', chain: [] }, '나무'), "'가'(으)로 시작해야 해요.");
});

test('기기를 떠나는 글은 화면 언어와 상관없이 한국어: 옛 앱 본문·심판 AI 에 넘기는 주제', () => {
  setLocale('en');
  assert.equal(gameText({ type: 'dice', title: 'x' }), '🎲 주사위: x (새 앱에서 할 수 있어요)');
  const job = liar.jobInput({ state: { job: { task: 'judge_liar', text: 'g' }, category: 'food' }, hidden: { word: 'w' } });
  assert.equal(job.category, '음식');
  assert.equal(liarCategoryKo('genre'), '영화 장르');
  assert.equal(liarCategoryKo('nope'), '');
  assert.deepEqual(LIAR_CATEGORIES.map((c) => c.name).slice(0, 2), ['Food', 'Places']);
  setLocale('ko');
});

test('josa: errors.bad_game_4·6 은 받침에 맞춰 은/는(돌림판은·오목은)', () => {
  const ko = createI18n('ko').t;
  assert.equal(ko('errors.bad_game_4', { name: '돌림판', type: 'wheel' }), '돌림판은 모집 카드로 올려 각자 [참가]한 뒤 시작해요.');
  assert.equal(ko('errors.bad_game_4', { name: '오목', type: 'omok' }), '오목은 모집 카드로 올려 각자 [참가]한 뒤 시작해요.');
  assert.equal(ko('errors.bad_game_4', { name: '주사위', type: 'dice' }), '주사위는 모집 카드로 올려 각자 [참가]한 뒤 시작해요.');
  assert.equal(ko('errors.bad_game_6', { name: '돌림판', minPlayers: 1, maxPlayers: 1 }), '돌림판은 1~1명이 할 수 있어요.');
  assert.equal(ko('errors.bad_game_6', { name: '오목', minPlayers: 2, maxPlayers: 2 }), '오목은 2~2명이 할 수 있어요.');
  assert.equal(ko('errors.bad_game_6', { name: '주사위', minPlayers: 1, maxPlayers: 10 }), '주사위는 1~10명이 할 수 있어요.');
  assert.equal(ko('errors.bad_game_10', { name: '오목', type: 'omok' }), '오목에는 심판이 없어요.');
});

test('서버에 새로 둔 오류 키(게임 카드 스레드·심판·출제·사람끼리 판정)가 두 언어에 있다', () => {
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  for (const key of ['game_thread_closed', 'game_thread_closed_2', 'bad_verdict_3', 'bad_hidden', 'no_human']) {
    assert.ok(!ko(`errors.${key}`).startsWith('errors.'), key);
    assert.ok(!en(`errors.${key}`).startsWith('errors.') && !HANGUL.test(en(`errors.${key}`)), key);
  }
  assert.equal(ko('errors.game_thread_closed_2'), '밤이에요. 낮이 되면 토론에 쓸 수 있어요.');
});

test('내용: 영어 화면에서 풀어도 AI 로 가고 기기에 저장되는 게임 본문은 한국어', async () => {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  setLocale('ko');
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', game: { type: 'dice', title: 'lunch' } });
  const stored = { id: 50, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, meta: sent.meta };
  const ko = content.openMessage(stored);
  assert.equal(ko.body, '🎲 주사위: lunch');
  setLocale('en');
  const en = content.openMessage(stored);
  assert.equal(en.body, '🎲 주사위: lunch');
  assert.equal(en.meta.game.type, 'dice');
  setLocale('ko');
});

test('내용: AI 가 한국어 이름("음식")으로 쓴 라이어 주제도 영어 화면에서 food 로 바뀐다', () => {
  const block = (category) => `\`\`\`ohabout-activity\n${JSON.stringify({ kind: 'game', game: 'liar', title: 't', config: { category, rounds: 2 }, players: [], ready: true })}\n\`\`\``;
  const cat = (name) => parseActivityDraft(block(name))?.draft?.config?.category;
  setLocale('ko');
  const ko = cat('음식');
  setLocale('en');
  assert.equal(cat('음식'), ko);
  assert.equal(cat('Food'), ko);
  assert.equal(cat('food'), ko);
  assert.equal(ko, 'food');
  assert.notEqual(cat('없는주제'), 'food');
  setLocale('ko');
});

test('josa: 앱의 gameProblem 문장(signUpCard·playerRange)이 서버 오류 문장과 같다', () => {
  const ko = createI18n('ko').t;
  for (const [name, type, min, max] of [['돌림판', 'wheel', 1, 1], ['오목', 'omok', 2, 2], ['주사위', 'dice', 1, 10]]) {
    assert.equal(ko('games.problem.index.signUpCard', { name }), ko('errors.bad_game_4', { name, type }));
    assert.equal(ko('games.problem.index.playerRange', { name, min, max }), ko('errors.bad_game_6', { name, type, minPlayers: min, maxPlayers: max }));
  }
  assert.equal(ko('errors.bad_game_4', { name: 'x', type: 'omok' }), '오목은 모집 카드로 올려 각자 [참가]한 뒤 시작해요.'); // 서버가 넘긴 name 이 아니라 type 으로 찾음
});

test('en: 같은 문장은 한 가지 표기', () => {
  const en = createI18n('en').t;
  assert.equal(en('games.problem.index.signUpCard', { name: 'Omok' }), en('errors.bad_game_4', { name: 'Omok', type: 'omok' }));
  assert.equal(en('games.problem.index.playerRange', { name: 'Omok', min: 2, max: 2 }), en('errors.bad_game_6', { name: 'Omok', type: 'omok', minPlayers: 2, maxPlayers: 2 }));
});
