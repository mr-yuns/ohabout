// 이어 누르기 막기(MR-30·PA5-33): 답한 뒤 같은 자리에 온 다음 요청이, 앞 요청에 하던 누름으로 승인·거절되지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PressGate, countsAsKey, SETTLE_KEY_MS, SETTLE_MS, shifted, TypingHand, usePressGuard } from '../src/lib/pressGuard.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

/**
 * 줄 서 있는 요청을 한 자리에서 답하는 칸을 흉내 내요: press(때) 는 그때 보이던 요청에 답하고, 답이 나가면 answerMs 뒤 다음 요청이 떠요.
 * → 답이 나간 요청 번호
 */
function queue(ids, { answerMs = 40, holdMs = 0 } = {}) {
  let time = 0; let down = 0;
  const gate = new PressGate({ now: () => time, pressed: () => down });
  const sent = [];
  let left = [...ids]; let next = Infinity;
  const settle = (to) => { if (next <= to) { time = next; next = Infinity; left = left.slice(1); gate.show(left.slice(0, 1)); } };
  gate.show(left.slice(0, 1));
  const press = (at) => {
    settle(at - holdMs); down = at - holdMs; // 누르기 시작
    settle(at); time = at;
    if (gate.take() && next === Infinity && left.length) { sent.push(left[0]); next = at + answerMs; } // 답이 가는 동안은 단추가 바쁨
  };
  return { sent, press, showing: () => left[0] };
}

test('첫 승인 뒤 0.11·0.25·0.4초에 다시 눌러도 다음 요청은 승인되지 않고, 0.7초 뒤에 새로 누르면 승인돼요', () => {
  for (const gap of [110, 250, 400]) {
    const q = queue([1, 2, 3]);
    q.press(1000);
    q.press(1000 + gap);
    assert.deepEqual([q.sent, q.showing()], [[1], 2], `${gap}ms`);
  }
  const q = queue([1, 2, 3]);
  q.press(1000);
  q.press(1040 + 700);
  assert.deepEqual(q.sent, [1, 2], '다음 요청이 뜬 지 0.7초');
});

test('답이 늦게 와도 때는 요청이 바뀐 순간부터 세요: 기다리는 동안과 바뀐 직후의 누름은 모두 버려요', () => {
  for (const answerMs of [300, 900, 2500]) {
    const q = queue([1, 2], { answerMs });
    q.press(1000);
    for (const at of [1110, 1250, 1400, 1700].filter((x) => x < 1000 + answerMs)) q.press(at); // 아직 앞 요청의 답을 기다림
    for (const after of [10, 110, 250, 400]) q.press(1000 + answerMs + after);
    assert.deepEqual(q.sent, [1], `답 ${answerMs}ms`);
  }
});

test('기다림은 요청이 바뀐 때부터 한 번만 세요: 0.5초 넘게 띄워 누르면 두 번 넘게 버려지지 않아요', () => {
  for (const gap of [500, 700, 1000]) for (const first of [60, 300, 590]) {
    const q = queue([1, 2]);
    q.press(1000);
    let n = 0;
    for (let at = 1040 + first; q.sent.length < 2; at += gap) { q.press(at); n += 1; }
    assert.ok(n <= 3, `${gap}ms ${first}ms: ${n}번째`);
  }
});

test('누르기 시작한 때도 바뀐 뒤여야 해요: 누른 채 요청이 바뀌면 한참 뒤에 떼도 답이 아니에요', () => {
  const q = queue([1, 2], { answerMs: 500, holdMs: 1500 });
  q.press(3000);
  q.press(4900); // 3400 에 누르기 시작 → 3500 에 바뀜 → 4900 에 뗌
  assert.deepEqual(q.sent, [1]);
});

test('막 뜬 요청·[끝까지 보기]로 뜻이 바뀐 단추도 같아요. 창의 ⌘↵ 는 더 오래', () => {
  let time = 1000;
  const holds = [];
  const g = new PressGate({ now: () => time, pressed: () => 0, onHold: (c) => holds.push(c) });
  g.show([7]);
  time = 1200; assert.equal(g.take(), false, '막 뜸');
  time = 1200 + SETTLE_MS; assert.equal(g.take(), true);
  g.hold(); time += 400; assert.equal(g.take(), false, '[끝까지 보기]를 두 번');
  time += 400; assert.equal(g.take(SETTLE_KEY_MS), false);
  time += 200; assert.equal(g.take(SETTLE_KEY_MS), true, '버려도 다시 세지 않음');
  g.show([7]); assert.equal(g.take(), true, '같은 요청이 다시 그려진 것은 바뀐 것이 아님');
  g.show([8]);
  assert.deepEqual(holds, [false, null, false, null, null, true], '처음 뜸 → … → 다른 요청으로 바뀜');
});

/**
 * 창 하나에 일어난 일을 때마다 적어 돌려 봐요. 자리: 'out'(다른 입력칸) · 'own'(카드의 글 칸) · 'card'(카드 머리) · 'none'(초점 없음)
 *  ['show', 때, { cold, active }] 창이 뜸(active: 그때의 초점) · ['type', 때, 글, 자리, 글자 사이] · ['point', 때, 자리]
 *  [글쇠, 때, 받는지, 자리] '⌘↵'·'1'·'Enter' 는 답 글쇠 · 'click'(마우스) · 'vo'(화면 읽기가 누름만 보냄)
 */
function play(steps, { ms = SETTLE_MS } = {}) {
  let time = -1e6; let down = 0; let n = 0;
  const typing = new TypingHand(() => time);
  const gate = new PressGate({ now: () => time, pressed: () => down, typing });
  const spot = (tagName, own) => ({ tagName, closest: (sel) => (own && /data-request-id/.test(sel) ? {} : null) });
  const spots = { option: { tagName: 'BUTTON', closest: (sel) => (/data-request-id|^button/.test(sel) ? {} : null) }, out: spot('TEXTAREA'), own: spot('INPUT', true), card: spot('DIV', true), none: spot('BODY') };
  const show = (cold, active) => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: spots[active] } });
    try { gate.show([n += 1], cold); } finally { if (had) Object.defineProperty(globalThis, 'document', had); else delete globalThis.document; }
  };
  const got = [];
  for (const [what, at, a, b, c = 110] of steps) {
    time = at;
    if (what === 'show') show(!!a?.cold, a?.active || 'none');
    else if (what === 'type') [...a].forEach((key, i) => { time = at + i * c; const meta = key.length > 1 && key[0] === '⌘'; typing.key({ key: meta ? key.slice(1) : key, metaKey: meta, target: spots[b] }); });
    else if (what === 'point') { typing.point({ target: spots[a] }); if (a !== 'out') gate.seen(); }
    else {
      const click = what === 'click' || what === 'vo';
      if (what === 'click') { down = at; typing.point({ target: spots.card }); gate.seen(); }
      if (!click) typing.key({ key: what === '⌘↵' ? 'Enter' : what, metaKey: what === '⌘↵', target: spots[b || 'card'] });
      got.push([what, at, gate.take(what === '⌘↵' ? ms : SETTLE_MS, click)]);
      down = 0;
    }
  }
  return got;
}
const answers = (steps) => steps.filter(([what]) => !['show', 'type', 'point'].includes(what)).map((x) => x.slice(0, 3));
const COLD = { cold: true };
const lost = (more = []) => [['show', -3000], ['type', -800, 'use Pos', 'own'], ['show', 0, COLD], ...more]; // 답을 쓰던 중 다른 기기가 답함
const writing = (more = []) => [['type', -700, 'run it', 'out'], ['show', 0], ...more]; // 입력칸에 쓰던 중 창이 뜸

// 막는 것과 받는 것(검토 3·4 의 번호). [이름, 일어난 일]. 답 글쇠의 셋째 칸이 받는지예요
const TABLE = [
  // 다른 기기의 답으로 바뀐 창: 첫 답 글쇠는 몇 초 뒤라도 표시만 거두고, 다음 것부터 받음
  ...[500, 900, 1100, 1500, 2500, 10000].map((at) => [`5·A·C ${at}ms`, [['show', -3000], ['1', -300, true], ['show', 0, COLD], ['⌘↵', at, false], ['⌘↵', at + SETTLE_MS, true], ['⌘↵', at + SETTLE_MS + 50, true]]]),
  ...[1100, 2500].map((at) => [`0·A2 ${at}ms`, lost([['type', 150, 'tgres 6', 'card'], ['⌘↵', 900 + at, false], ['⌘↵', 1600 + at, true]])]),
  ['B 붙여넣기·받아쓰기(글쇠 없음)', [['show', -3000], ['show', 0, COLD], ['⌘↵', 1100, false], ['⌘↵', 1800, true]]],
  ['0 카드를 누른 뒤에는 바로', lost([['point', 1000, 'card'], ['⌘↵', 1100, true]])],
  ['바깥을 누른 것은 아님', lost([['point', 1000, 'out'], ['⌘↵', 1600, false]])],
  ['1·1b 이어 친 숫자(표시는 그대로)', lost([['type', 150, 'tgres ', 'card'], ['1', 810, false], ['6', 920, false], ['1', 1030, false], ['⌘↵', 2500, false], ['⌘↵', 3200, true]])],
  ['2·2b·2c 이어 친 띄어쓰기·Enter', lost([['type', 150, 'tgres', 'card'], [' ', 700, false], ['Enter', 810, false]])],
  ['3 초점이 빈 채, 그리고 Tab 뒤', lost([['⌘↵', 1450, false, 'none'], ['type', 1700, ['Tab'], 'none'], ['⌘↵', 2100, true]])],
  ['4 답 쓰던 손의 Tab', lost([['type', 150, ['t', 'g', 'Tab'], 'card'], ['⌘↵', 1450, false]])],
  ['화살표·Tab 은 앞 창에서 하던 것일 수 있어 표시를 거두지 않음', [['show', -3000], ['show', 0, COLD], ['type', 100, ['ArrowDown', 'Tab', 'Tab'], 'card'], ['Enter', 900, false], ['Enter', 1600, true]]],
  ['11·F2 두 번 이어 누름', lost([['⌘↵', 1200, false], ['⌘↵', 1285, false], ['Enter', 1320, false]])],
  ['12·13 줄 선 셋이 잇달아 끝남', [['show', -3000], ['show', 0, COLD], ['show', 300, COLD], ['⌘↵', 1600, false], ['⌘↵', 2300, true]]],
  ['14 잠깐 비었다가 뜸', [['show', -3000], ['type', -1400, 'Postgres', 'own'], ['show', 0, COLD], ['⌘↵', 1300, false], ['⌘↵', 2000, true]]],
  ['L 0.7초마다', lost([['⌘↵', 640, false], ['⌘↵', 1340, true]])],
  ['H2 마우스는 0.6초 뒤부터', lost([['click', 300, false], ['click', 700, true]])],
  ['I VoiceOver', lost([['vo', 700, false], ['vo', 1600, true]])],
  // 새로 뜬 창·내가 답해 뜬 창
  ['2 바로 고르고 보냄', [['show', 0], ['2', 620, true], ['⌘↵', 700, true]], [SETTLE_MS]],
  ['15·N 내가 답한 뒤 0.7초마다', [['show', -3000], ['⌘↵', 0, true], ['show', 40], ['⌘↵', 700, false], ['⌘↵', 1400, true]], [SETTLE_KEY_MS]],
  ['K 숫자를 0.75초마다', [['show', 0], ['1', 300, false], ['1', 1050, true], ['1', 1800, true]]],
  ['K2 없는 번호 뒤', [['show', 0], ['type', 1500, '9', 'card'], ['1', 2000, true]]],
  ['8 치던 중 뜬 창에 이어 친 숫자·⌘↵', writing([['type', 60, 'on port ', 'card'], ['1', 940, false], ['2', 1050, false], ['3', 1160, false], ['4', 1270, false], ['⌘↵', 1380, false]])],
  ['8 천천히 쳐도', writing([['type', 60, 'port ', 'card', 400], ['1', 2060, false], ['2', 2460, false], ['⌘↵', 2560, false]])],
  ['8b·9 띄어쓰기·⌘↵', writing([['type', 60, 'against', 'card'], [' ', 830, false], ['⌘↵', 940, false]])],
  // 고른 숫자도 치던 글에 이어졌으면 ⌘↵ 는 그 숫자에서 1초 뒤부터예요: "port 5432" 를 0.45초마다 친 손과 글쇠만으로는 가릴 수 없어, 뜻하지 않은 승인을 막는 쪽으로 정했어요(재검토 5-3)
  ['치던 손도 0.5초마다 누르면 셋째는 받음. ⌘↵ 는 1초 뒤', writing([['1', 300, false], ['1', 800, false], ['1', 1300, true], ['⌘↵', 1400, false], ['⌘↵', 2300, true]])],
  ['치던 손의 ⌘↵ 도', writing([['⌘↵', 300, false], ['⌘↵', 800, false], ['⌘↵', 1300, true]])],
  ['손을 멈춘 뒤', writing([['1', 1000, true]])],
  ['H 마우스', writing([['click', 250, false], ['click', 700, true], ['1', 750, true], ['⌘↵', 1050, true]])],
  ['치던 글이 없던 창에서 1 3 ⌘↵', [['show', 0], ['1', 1000, true], ['3', 1200, true], ['⌘↵', 1400, true]]],
  ['막 떠서 버려진 숫자를 다시 누르고 바로 ⌘↵', [['show', 0], ['2', 300, false], ['2', 800, true], ['⌘↵', 1100, true]]],
  ['숫자를 받지 않는 명령 창: 숫자는 언제나 치던 글', [['show', -9000], ['type', 0, '5432', 'card', 450], ['⌘↵', 1600, false], ['⌘↵', 2360, true]]],
  ['명령 창에서 띄어쓰기로 내려 읽음', [['show', -9000], ['type', 0, ' ', 'card'], ['⌘↵', 500, false], ['⌘↵', 1100, true]]],
  // 붙여넣기·되돌리기는 치던 글. 화살표는 ⌘↵ 만 막아요: 질문 창에서는 화살표로 보기를 옮겨 Space 로 골라요
  ...['⌘v', '⌘z'].map((key) => [`쉬었다가 ${key}`, [['type', -1500, 'see ', 'out'], ['show', -1200], ['type', 0, [key], 'card'], ['⌘↵', 300, false], [' ', 320, false], ['⌘↵', 1400, true]]]),
  ['입력칸에서 붙여넣는 중에 뜸', [['type', -100, ['⌘v'], 'out'], ['show', 0], ['⌘↵', 800, false], ['⌘↵', 1500, true]], [SETTLE_MS]],
  ['답 칸에 붙여넣고 바로', [['show', -3000], ['type', 0, ['⌘v'], 'own'], ['⌘↵', 200, true, 'own']]],
  ...['card', 'out'].map((where) => [`화살표 뒤 ⌘↵ (${where})`, [['show', -3000], ['type', 0, ['ArrowLeft', 'ArrowLeft'], where], ['⌘↵', 400, false], ['⌘↵', 1200, true]]]),
  ['화살표로 옮겨 Space 로 고르고 바로 ⌘↵', [['show', -3000], ['type', 0, ['ArrowDown', 'ArrowDown'], 'card'], [' ', 300, true], ['⌘↵', 500, true]]],
  ['답 칸에서 화살표로 고칠 자리를 옮기고 바로', [['show', -3000], ['type', 0, ['ArrowLeft'], 'own'], ['⌘↵', 200, true, 'own']]],
  ['천천히 친 숫자 뒤 Tab·Space 로 단추가 눌리지 않음', writing([['type', 60, 'port ', 'card'], ['type', 950, '5432', 'card', 450], ['type', 2400, ['Tab'], 'card'], [' ', 2500, false]])],
  ['숫자를 치다 카드를 마우스로 누르면 바로', writing([['type', 60, 'port 54', 'card', 200], ['point', 1500, 'card'], ['⌘↵', 1600, true]])],
  ['빠르게 친 날짜는 질문 창에서 보기를 고르지도 않음', writing([...'21261225'].map((k, i) => [k, 150 + i * 200, false]))],
  ['보기 위의 화살표는 옮기기', [['show', -3000], ['type', 0, ['ArrowDown'], 'option'], ['⌘↵', 200, true]]],
  ['D 입력칸에서 Tab 으로 답 칸에 가서 씀', [['show', -5000], ['type', 0, ['h', 'i', 'Tab', 'Tab', 'Tab'], 'out'], ['type', 550, 'Postgres 16', 'own'], ['⌘↵', 1750, true, 'own']]],
  ['F1·I2 답을 쓰고 바로', [['show', 0], ['type', 700, 'Post', 'own'], ['vo', 1100, true], ['type', 1200, 'gres', 'own'], ['⌘↵', 1650, true, 'own']]],
  ['F3 조합 중에 뜸', [['type', -100, ['Process'], 'out'], ['show', 0], ['1', 650, false], ['Enter', 750, false], ['⌘↵', 780, false]]],
  ['검토 5 낮음 5: 글을 쓴 직후 뜬 여러 개 고르기에서 서로 다른 숫자', writing([['1', 700, false], ['2', 1300, true], ['3', 1900, true], ['1', 2500, true]])],
  ['카드의 글 칸에 쓰고 바로 카드에서 고른 숫자', [['show', -5000], ['type', 0, 'Post', 'own'], ['1', 500, true], ['2', 700, true], ['⌘↵', 900, true]]],
  // 입력칸인 줄 알고 떠 있는 카드 위에 친 글(검토 5 중간 2): 답 글쇠(1~9·띄어쓰기·Enter)가 아닌 글자는 치던 글
  ...[100, 600].map((gap) => [`떠 있는 명령 창에 글을 치고 ${gap}ms 뒤`, [['show', -5000], ['type', 0, 'deploy to staging', 'card'], ['⌘↵', 1760 + gap, false]]]),
  ['같은 글, 1.2초 뒤', [['show', -5000], ['type', 0, 'deploy to staging', 'card'], ['⌘↵', 2960, true]]],
  ['숫자로 시작한 글', [['show', -5000], ['1', 0, true], ['type', 110, ' server please', 'card'], ['⌘↵', 1650, false]]],
  ['숫자가 든 글', [['show', -5000], ['type', 0, 'run on ', 'card'], ['3', 770, false], ['type', 880, ' nodes', 'card'], ['⌘↵', 1540, false]]],
  ['글 뒤 Enter 만', [['show', -5000], ['type', 0, 'deploy to staging', 'card'], ['Enter', 1870, false]]],
  ['E Esc 로 닫고 한참 뒤', [['show', -12000], ['type', -11000, 'Postgres', 'own'], ['type', -9000, ['Escape'], 'own'], ['show', 0], ['⌘↵', 1500, true]]],
];
for (const [name, steps, waits = [SETTLE_MS, SETTLE_KEY_MS]] of TABLE) { // waits: 입력칸 위 칸과 가운데 창의 ⌘↵
  test(`막고 받는 표 · ${name}`, () => {
    for (const ms of waits) assert.deepEqual(play(steps, { ms }), answers(steps), `⌘↵ ${ms}`);
  });
}

// 숫자로 끝나는 글을 치던 손의 ⌘↵(재검토 5-2·5-3). 글자와 숫자를 치는 빠르기는 서로 달라요(보고 옮겨 적는 숫자는 느려요)
const LETTER_GAPS = [50, 110, 200, 300, 400, 500, 650, 800];
const DIGIT_GAPS = [50, 100, 200, 300, 380, 400, 420, 450, 500, 600, 700, 800, 900, 1000, 1100, 1200];
const DIGITS = ['4', '43', '443', '5432', '54321', '20261225', '1111111', '98765432123'];
/** 글자를 치다 숫자를 침. picks: 숫자를 답으로 받는 질문 창(아니면 명령 창). rest: 글자와 숫자 사이의 쉼 · mid: 숫자 가운데의 쉼 */
function typedDigits({ letter, digit, digits, rest, mid = 0, picks, after, open }) {
  const steps = [['show', open]];
  let time = -4 * letter;
  if (open > time) steps.splice(0, 1, ['type', time, 'run ', 'out', letter], ['show', open]); else steps.push(['type', time, 'run ', 'card', letter]);
  time = -letter + Math.max(rest, letter);
  [...digits].forEach((key, i) => { if (i) time += digit + (i === digits.length >> 1 ? mid : 0); steps.push(picks ? [key, time, null] : ['type', time, key, 'card']); });
  return [...steps, ['⌘↵', time + after, false]];
}
test('숫자로 끝나는 글: 글자 0.05~0.8초 × 숫자 0.05~1.2초 × 쉼, 치던 중 뜬 창과 5초 떠 있던 창, 명령 창과 질문 창 어디서나 이어 누른 ⌘↵ 는 답이 아님', () => {
  const bad = [];
  let n = 0;
  for (const letter of LETTER_GAPS) for (const digit of DIGIT_GAPS) for (const digits of DIGITS) for (const picks of [false, true]) for (const rest of picks ? [0, 600, 1200, 1900] : [0, 600, 1200, 1900, 3000, 20000]) for (const mid of [0, 600]) for (const open of [-letter / 2, -5000]) for (const after of [100, 250, 900]) for (const ms of [SETTLE_MS, SETTLE_KEY_MS]) {
    n += 1;
    const steps = typedDigits({ letter, digit, digits, rest, mid, picks, after, open });
    if (play(steps, { ms }).at(-1)[2]) bad.push(JSON.stringify({ letter, digit, digits, rest, mid, picks, after, open, ms }));
  }
  assert.ok(n > 100000);
  assert.equal(bad.length, 0, `${bad.length}/${n}\n${bad.slice(0, 5).join('\n')}`);
  const date = [['type', -600, 'run ', 'out', 150], ['show', -50], ['type', 0, '2026-12-25', 'none', 200], ['⌘↵', 2000, false], ['⌘↵', 3200, true]];
  assert.deepEqual(play(date), answers(date), '날짜. 손을 멈춘 뒤에는 받음');
});
test('느린 손도 막히지 않음: 글자를 어느 빠르기로 치던 사람이든 창이 뜬 뒤 0.3~0.7초마다 누른 숫자는 셋째까지, ⌘↵ 는 마지막 숫자에서 1초 뒤에 받음', () => {
  for (const letter of LETTER_GAPS) for (const keys of ['1111', '1234']) for (const every of [300, 500, 700]) {
    const steps = [['type', -4 * letter, 'run ', 'out', letter], ['show', -letter / 2], ...[...keys].map((k, i) => [k, 650 + i * every, null]), ['⌘↵', 650 + 3 * every + 1050, true]];
    const got = play(steps).map((x) => x[2]);
    assert.ok(got.indexOf(true) <= 2 && got.slice(got.indexOf(true)).every(Boolean), `글자 ${letter}ms, "${keys}" ${every}ms 마다 → ${got}`);
  }
});
test('여러 개 고르기: 0.2~0.6초마다 1 2 3 을 고르는 손은 버려지지 않음. 글을 치던 중 뜬 창에서도 보고 누르면 고르기', () => {
  for (const gap of [200, 250, 300, 450, 600]) {
    const got = (steps) => play(steps).map((x) => x[2]);
    assert.deepEqual(got([['show', 0], ...['1', '2', '3', '4'].map((k, i) => [k, 700 + i * gap])]), [true, true, true, true], `그냥 뜬 창 ${gap}ms`);
    for (const rhythm of [110, 200, 300]) for (const first of [650, 800, 1000]) {
      const res = got([['type', -5 * rhythm, 'run i', 'out', rhythm], ['show', 0], ...['1', '2', '3', '4', '5', '6'].map((k, i) => [k, first + i * gap])]);
      const at = res.indexOf(true);
      assert.ok(at >= 0 && first + at * gap <= 1000 + gap && res.slice(at).every(Boolean), `글자 ${rhythm}ms, 첫 숫자 ${first}ms, ${gap}ms 마다 → ${res}`);
    }
  }
});

test('일부러 누른 글쇠는 어떤 창에서도 두 번 넘게 버려지지 않아요(0.6초 넘게 띄워 누름)', () => {
  for (const before of [[], [['show', -3000]], [['type', -400, 'run', 'out']], [['show', -3000], ['type', -400, 'use', 'own']]]) for (const cold of [false, true]) for (const key of ['⌘↵', '1', 'Enter', ' ', 'vo']) {
    for (const gap of [600, 700, 1000, 2000]) for (const first of [50, 300, 500, 900, 3000]) for (const ms of [SETTLE_MS, SETTLE_KEY_MS]) {
      const got = play([...before, ['show', 0, { cold }], ...[0, 1, 2].map((i) => [key, first + i * gap])], { ms }).map((x) => x[2]);
      assert.equal(got[2], true, `${JSON.stringify(before)} cold=${cold} ${key} ${gap}ms ${first}ms → ${got}`);
      if (cold) assert.equal(got[0], false, '바뀐 창의 첫 누름');
    }
  }
});

test('바뀐 창의 표시: 버려진 누름 뒤에도 남고, 받은 답 글쇠나 자리 잡은 뒤의 누름이 거둬요', () => {
  let time = 0;
  const make = () => { const g = new PressGate({ now: () => time, pressed: () => 0, typing: new TypingHand(() => time) }); time = 0; g.show([1]); time = 5000; g.show([2], true); return g; };
  const key = make();
  time = 6500; assert.deepEqual([key.take(), key.mark], [false, true]);
  time = 6800; assert.deepEqual([key.take(), key.mark], [false, true], '이어 누름');
  time = 9000; assert.deepEqual([key.take(), key.mark], [true, false]);
  const mouse = make();
  time = 5300; mouse.seen(); assert.deepEqual([mouse.take(undefined, true), mouse.mark], [false, true], '막 바뀐 때의 누름은 버려지고 표시는 남음');
  mouse.clear(); assert.equal(mouse.mark, true);
  time = 5700; mouse.seen(); assert.equal(mouse.mark, true, '누르기 시작할 때 글이 사라지면 단추가 손 밑에서 움직임');
  mouse.clear(); assert.equal(mouse.mark, false);
  const own = make(); own.show([3]); assert.equal(own.mark, false, '내가 답해 바뀐 창');
  const gone = make(); gone.show([]); assert.equal(gone.mark, false);
});

test('G 누르고 있는 채로 바뀐 창: 떼기 전에는 표시가 거둬져도 답이 아니에요', () => {
  for (const cold of [false, true]) {
    let time = 0; let down = 0;
    const gate = new PressGate({ now: () => time, pressed: () => down, typing: new TypingHand(() => time) });
    gate.show([1]);
    time = 1000; down = 1000; assert.equal(gate.take(), true);
    time = 1100; gate.show([2], cold);
    for (time = 1200; time < 6000; time += 60) assert.equal(gate.take(), false);
  }
});

test('목록: 하나라도 빠지거나 끼면 자리가 바뀐 것, 뒤에 더해지기만 하면 그대로', () => {
  assert.equal(shifted([], ['1']), true);
  assert.equal(shifted(['1', '2', '3'], ['2', '3']), true);
  assert.equal(shifted(['1', '2', '3'], ['1', '2']), true, '끝까지 내린 목록은 맨 아래가 빠지면 위의 것이 내려와요');
  assert.equal(shifted(['1', '2'], ['0', '1', '2']), true);
  assert.equal(shifted(['1', '2'], ['1', '2', '3']), false);
  assert.equal(shifted(['1'], []), false);
});

test('같은 요청의 칸이 옮겨 가면(폰 키보드) 움직임이 끝나고부터 다시 세요. 보이는 요청이 없으면 세지 않아요', () => {
  let time = 0; let held = [];
  const gate = new PressGate({ now: () => time, pressed: () => 0, onHold: (...a) => held.push(a) });
  gate.slid(260);
  assert.deepEqual([held, gate.take()], [[], true]);
  gate.show([1]);
  time = 5000; held = [];
  gate.slid(260);
  assert.deepEqual(held, [['slid', 260]], '흐려 보이는 때도 그만큼 길게');
  for (const at of [5000, 5259, 5400, 5000 + 260 + SETTLE_MS - 1]) { time = at; assert.equal(gate.take(), false, `${at}`); }
  time = 5000 + 260 + SETTLE_MS;
  assert.equal(gate.take(), true);
});

test('칸이 옮겨 가기만 했으면 고르기만 하는 것(보기·답 칸·[이전]·[다음])은 바로 받아요. 막 뜨거나 바뀐 요청, 다른 기기의 답으로 바뀐 창에서는 그것도 버려요', () => {
  let time = 0;
  const gate = new PressGate({ now: () => time, pressed: () => 0 }), take = () => [gate.take(undefined, true, true), gate.take(undefined, true)];
  gate.show([1]);
  time = 5000; gate.slid(260); assert.deepEqual(take(), [true, false]);
  time = 5100; gate.slid(260); assert.deepEqual(take(), [true, false], '거듭 옮겨 감');
  time = 5100 + 260 + SETTLE_MS; assert.deepEqual(take(), [true, true]);
  time = 9000; gate.show([2]); time = 9100; gate.slid(260); assert.deepEqual(take(), [false, false], '뜬 지 얼마 안 됨');
  time = 9000 + SETTLE_MS; assert.deepEqual(take(), [true, false]);
  gate.hold(true); assert.deepEqual(take(), [false, false], '단추의 뜻이 바뀜');
  time = 15000; gate.slid(260); time = 15260; gate.show([5]); assert.deepEqual(take(), [false, false], '움직임이 끝나는 바로 그때 다른 요청으로 바뀜');
  time = 20000; gate.show([3], true); gate.slid(260); time = 30000; assert.equal(gate.take(undefined, true, true), false, '다른 기기의 답으로 바뀐 창의 첫 누름');
  time = 40000; gate.show([4], true); time = 41000; gate.slid(260); time = 41260; assert.deepEqual(take(), [false, false], '첫 누름을 버린 때가 움직임이 끝나는 바로 그때'); time = 41261; assert.deepEqual(take(), [false, false]);
});

test('칸에 붙인 문: 답하는 단추·메뉴 줄·보기의 눌림만 버리고, 요청 넘기기와 닫기는 받아요', () => {
  let guard;
  const Probe = () => { guard = usePressGuard([1]); return React.createElement('div', guard.bind); };
  assert.equal(renderToStaticMarkup(React.createElement(Probe)), '<div></div>');
  let time = 1000;
  Object.assign(guard.gate, { now: () => time, pressed: () => 0 });
  guard.gate.show([1]);
  time = 1100;
  const click = (kind) => {
    const e = { prevented: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.prevented += 1; }, target: { closest: (sel) => (kind && (kind === 'button' ? /^button,/.test(sel) : sel.includes(kind)) ? { closest: (free) => (kind !== 'button' && free.includes(kind) ? {} : null) } : null) } };
    guard.bind.onClickCapture(e);
    return e.prevented;
  };
  assert.equal(click('button'), 2);
  assert.equal(click('[role^="menuitem"]'), 2, '다른 곳에 그려지는 [항상 승인] 메뉴 줄');
  assert.equal(click(''), 0, '글·빈 곳');
  time += SETTLE_MS;
  assert.equal(click('button'), 0);
  const el = (pick) => ({ closest: (sel) => (/^button,/.test(sel) ? el(pick) : pick && sel === '[data-pick]' ? {} : null) }), press = (pick) => { let dropped = false; guard.bind.onClickCapture({ target: el(pick), preventDefault() { dropped = true; }, stopPropagation() {} }); return dropped; };
  time = 9000; guard.gate.slid(260); assert.deepEqual([press(true), press(false)], [false, true]);
  time = 20000; guard.gate.show([2]); assert.deepEqual([press(true), press(false)], [true, true]);
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.deepEqual([...read('src/components/AskQuestion.jsx').matchAll(/data-pick=/g)].length, 2);
  assert.deepEqual([...read('../mobile/src/ui/Approvals.jsx').matchAll(/<(\w+)[^<>]*data-pick=[^\n]*?onClick=\{\(\) => \{([^}]*)\}/g)].map((x) => [x[1], x[2].trim()]),
    [['button', "haptic('tap'); go(at - 1);"], ['button', "haptic('tap'); go(at + 1);"], ['button', "haptic('select'); setPicked(c.value);"]], '눌러도 보내지지 않는 것에만');
  assert.match(read('src/permit.css'), /\.sheet-footer\) \.btn:not\(\[data-settling="slid"\] \[data-pick\]\) \{ opacity: \.5; \}/);
});

test('조용한 문(허용을 묻는 창, 정함 172): 뜬 직후에는 바깥 누르기까지 버리고 글쇠는 더 오래. 치던 글은 세지 않아요', () => {
  let guard;
  const Probe = () => { guard = usePressGuard(['a'], { quiet: true }); return React.createElement('div', guard.bind); };
  assert.equal(renderToStaticMarkup(React.createElement(Probe)), '<div></div>');
  let time = 1000;
  let began = 0;
  Object.assign(guard.gate, { now: () => time, pressed: () => began });
  assert.equal(guard.gate.typing.on, false, '치던 글을 세지 않아요');
  guard.gate.show(['a']);
  /** where: 'button' 창 안의 단추 · 'text' 창 안의 글 · 'back' 창 밖 · '.modal-x' 닫기. detail 0 은 글쇠로 누름 */
  const event = (where, detail = 1) => {
    const el = { closest: (sel) => (sel === '[role="dialog"]' ? (where === 'back' ? null : {}) : /^button,/.test(sel) ? (['button', '.modal-x'].includes(where) ? el : null) : sel.includes(where) ? {} : null) };
    return { prevented: false, detail, preventDefault() { this.prevented = true; }, stopPropagation() {}, target: el };
  };
  const press = (where, detail, on = 'onClickCapture') => { const e = event(where, detail); guard.bind[on](e); return e.prevented; };
  const at = (ms) => { time = 1000 + ms; began = time; };
  for (const ms of [0, 100, SETTLE_MS - 1]) {
    at(ms);
    assert.deepEqual(['button', 'back', 'text', '.modal-x'].map((x) => press(x)), [true, true, false, false], `${ms}ms`);
    assert.deepEqual([press('back', 1, 'onMouseDownCapture'), press('text', 1, 'onMouseDownCapture')], [true, false], '바깥은 누르기 시작할 때부터, 창 안의 글은 잡을 수 있게');
  }
  at(SETTLE_MS);
  assert.deepEqual([press('button'), press('back'), press('back', 1, 'onMouseDownCapture')], [false, false, false]);
  assert.equal(press('button', 0), true, '글쇠는 더 오래');
  at(SETTLE_KEY_MS);
  assert.equal(press('button', 0), false);
  began = 990;
  assert.deepEqual([press('button'), press('button', 0)], [true, true], '뜨기 전부터 누르고 있던 것(누르고 있는 Enter)은 언제 닿아도 답이 아니에요');
});

test('답하는 자리는 모두 문 안에 있어요: 승인 칸(1/3 넘김)·칸 밖 카드·가운데 창 넷·봇 확인 목록·폰 카드·시트·목록', () => {
  const parts = read('src/components/AiParts.jsx');
  assert.match(parts, /const \{ ctx, bind, said \} = usePressGuard\(cur \? cur\.id : null, \{ pending: list \}\);[\s\S]{0,700}<div className="ai-dock"[^>]*\{\.\.\.bind\}>\s*<PressGuardCtx\.Provider value=\{ctx\}>/);
  assert.match(parts, /if \(p\.state === 'pending' && req && !gate\) return <PressGuard ids=\{req\.id\}>/);
  const app = read('src/App.jsx');
  const wrapped = app.slice(app.indexOf('<PressGuard ids={approval?.id} pending={approvals}>'), app.indexOf('</PressGuard>'));
  for (const name of ['ChoiceDialog', 'FormDialog', 'PlanDialog', 'ApprovalDialog']) {
    assert.match(wrapped, new RegExp(`<${name} key=\\{approval\\.id\\}`), name);
    assert.equal((app.match(new RegExp(`<${name}\\b`, 'g')) || []).length, 1, `${name} 는 한 곳에서만`);
  }
  assert.match(read('src/components/ServiceBotChat.jsx'), /<PressGuard ids=\{runAsks\.map/);
  assert.match(read('src/components/ServiceBotHome.jsx'), /<PressGuard ids=\{\[\.\.\.asks, \.\.\.extAsks, \.\.\.missed\]\.map/);
  // 마지막 확인에 답하면 확인 묶음이 통째로 사라져 아래 [멈춤]·[트리거 끄기]가 그 자리로 와요(2026-12-23 화면에서 되풀이해 봄)
  assert.match(read('src/components/ServiceBotHome.jsx'), /const above = \[\.\.\.asks, \.\.\.extAsks, \.\.\.missed\]\.map[^\n]*\n\s*const liveGuard = useRowGuard\(read \? `\$\{above\}\/[^\n]*\n\s*const triggerGuard = useRowGuard\(read \? `\$\{above\}\//);
  const phone = read('../mobile/src/ui/Approvals.jsx');
  assert.match(phone, /return <PressGuard ids=\{did \? `did:\$\{did\}` : props\.a\?\.id\}><SheetOf/);
  assert.match(phone, /const \{ bind, gate \} = usePressGuard\(list\.map\(\(a\) => a\.id\)\);[\s\S]*<ul className="ap-list" \{\.\.\.bind\}>/);
  assert.match(read('../mobile/src/ui/AiSteps.jsx'), /const \{ bind, said, gate \} = usePressGuard\(current \? current\.id : null\);[\s\S]{0,700}ref=\{dock\.ref\} \{\.\.\.bind\}>/);
  // 키로 답하는 카드는 문에 묻고, 문이 없으면 받지 않아요
  assert.match(read('src/components/ApprovalAsk.jsx'), /req\.truncated \|\| once === 'none' \|\| !gate\?\.take\(dialog \? SETTLE_KEY_MS : undefined\)\) return;/);
  const choice = read('src/dialogs/ChoiceDialog.jsx');
  assert.match(choice, /take: \(\) => !!gate\?\.take\(\)/);
  assert.match(choice, /if \(c\.can && c\.take\(\) && c\.send\(\)\) c\.next\(\);/);
  assert.match(choice, /if \(c\.take\(\)\) c\.pick\(/);
  // 답은 카드가 그린 그 요청 번호로만
  assert.equal((read('src/components/AiParts.jsx').match(/sendAnswer\(req\.id, /g) || []).length, 3);
  const send = read('src/lib/approvalUndo.js');
  assert.match(send, /sendAnswer\(id, answer, onToast\) \{\n\s*startAnswer\(id\);\n\s*let took = false;\n\s*try \{ took = await window\.room\.respondApproval\(id, answer\) !== false; \} finally \{ if \(!took\) failAnswer\(id\); \}/);
  assert.match(send, /await sendAnswer\(req\.id, answer, onToast\)/);
  assert.match(read('src/lib/usePromptAnswer.js'), /window\.room\.respondApproval\(id, answer\)/);
  assert.match(read('../mobile/src/ui/aiFeed.js'), /this\.remote\.approvals\.respond\(a\.id, answer, sid, a\)/);
});

/** 글쇠도 세는 문(새 기기 창)에 단추 둘(거절·승인)을 두고 키보드로 다뤄 봐요. from: 창이 뜬 때, 답이 나간 단추를 돌려줘요 */
function typed(strokes, { keys = true } = {}) {
  let time = 0; let down = 0; let focus = -1; const sent = [];
  const typing = new TypingHand(() => time);
  const gate = new PressGate({ now: () => time, pressed: () => down, typing, keys });
  gate.show([1]);
  const buttons = ['거절', '승인'];
  for (const [at, key] of strokes) {
    time = at;
    const answer = focus >= 0 && (key === 'Enter' || key === ' ');
    typing.key({ key, target: { tagName: 'BUTTON', closest: (sel) => (/data-request-id/.test(sel) ? {} : null) } });
    if (keys && countsAsKey({ key, target: { closest: (sel) => (answer && /^button/.test(sel) ? {} : null) } })) gate.touch();
    if (key === 'Tab') { focus = (focus + 1) % 2; continue; }
    if (!answer) continue;
    down = at;
    if (gate.take()) sent.push(buttons[focus]);
    down = 0;
  }
  return sent;
}
const burst = (text, from, gap) => [...text].map((c, i) => [from + i * gap, c === '\t' ? 'Tab' : c === '\n' ? 'Enter' : c]);

test('새 기기 창: 치던 글쇠는 빠르기나 뜬 때와 상관없이 승인도 거절도 아니에요', () => {
  for (const gap of [60, 150, 300, 590]) {
    for (const from of [10, 700, 5000]) {
      for (const text of ['cd wo\t\n', 'cd wo\t\t\n', '\t\n', '\t\t\n', '\t\t \n']) assert.deepEqual(typed(burst(text, from, gap)), [], `${JSON.stringify(text)} ${gap}ms ${from}ms`);
    }
  }
  assert.deepEqual([typed(burst('\t\t\n', 700, 150), { keys: false }), typed(burst('cd wo\t\t\n', 700, 150), { keys: false })], [['승인'], []], '글쇠를 세지 않는 다른 카드는 글자만 치던 글로 봐요');
});

test('새 기기 창: 키보드만으로 천천히 누르면 승인·거절이 돼요. 화면 읽기의 조합 글쇠는 세지 않아요', () => {
  assert.deepEqual(typed([[900, 'Tab'], [1300, 'Tab'], [1300 + SETTLE_MS, 'Enter']]), ['승인']);
  assert.deepEqual(typed([[900, 'Tab'], [1600, ' ']]), ['거절']);
  assert.deepEqual(typed([[900, 'Tab'], [1300, 'Tab'], [1500, 'Enter'], [2200, 'Enter']]), ['승인'], '버린 뒤 잠깐 있다 다시');
  assert.deepEqual(typed([[900, 'Tab'], [1300, 'Tab'], [1400, 'Enter'], [1900, 'Enter'], [2400, 'Enter']]), ['승인'], '0.5초마다 눌러도 셋째는 받음');
  assert.deepEqual(typed([[900, 'Tab'], [1300, 'Tab'], [1880, 'Control'], [1890, 'Alt'], [1900, ' ']]), ['승인']);
  assert.equal(countsAsKey({ key: 'a', target: { closest: (sel) => (sel === '[data-own-keys]' ? {} : null) } }), false, '물음 안의 비밀번호 칸');
  assert.equal(countsAsKey({ key: 'Tab', target: { closest: () => ({}) } }), true);
});

test('글쇠도 세는 것은 저절로 뜨는 물음뿐이에요(새 기기, 자동 실행의 보내기 허용). 다른 승인 카드는 글을 쓰는 동안 흐려지지 않아요', () => {
  const users = ['src/App.jsx', 'src/components/AiParts.jsx', 'src/components/ServiceBotChat.jsx', 'src/components/ServiceBotHome.jsx', 'src/dialogs/ChoiceDialog.jsx', '../mobile/src/ui/Approvals.jsx', '../mobile/src/ui/AiSteps.jsx'];
  for (const f of users) assert.doesNotMatch(read(f), /<PressGuard[^>]*\bkeys\b|usePressGuard\([^)]*keys/, f);
  for (const f of ['src/components/NewDeviceDialog.jsx', '../mobile/src/ui/NewDeviceSheet.jsx', 'src/components/AutoConsentAsk.jsx', '../mobile/src/ui/AiConsentPrompt.jsx']) assert.match(read(f), /<PressGuard keys ids=/, f);
});

test('AI에게 묻기의 카드도 답하는 카드: 이어 묻다가 바로 단추를 눌러도 첫 누름을 버리지 않아요', () => {
  const at = (cls, tagName = 'BUTTON') => ({ tagName, closest: (sel) => (sel.split(',').some((one) => one.trim() === cls) ? {} : null) });
  const after = (cls) => { const hand = new TypingHand(() => 1000); hand.key({ key: 'a', target: at('', 'INPUT') }); assert.equal(hand.on, true); hand.point({ target: at(cls) }); return hand.on; };
  assert.equal(after('.ak-cards'), false);
  assert.equal(after('.ak-form'), true, '카드 밖을 눌러도 치던 글은 그대로 치던 글');
});
