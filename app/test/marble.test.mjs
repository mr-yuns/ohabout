// 핀볼 구슬 경주(3단계): 결정론 엔진(core/games/marble/), 규칙 모듈(core/games/marble.mjs), 화면 공용 규칙(src/lib/marble.js),
// AI 블록(핀볼 경주 항목·맵만 받고 결과는 버림), 엔진 안에서 쓰면 안 되는 함수(기기마다 값이 다를 수 있는 Math.sin 등).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { makeRand, seedHashOf } from '../core/games/random.mjs';
import { advance, gameModule, verifyFairness } from '../core/games/index.mjs';
import { HOLD_STEPS, LIMIT_STEPS, MAX_BALLS, PRE_STEPS, frameAtMs, msAtStep, simulate, ticksToMs } from '../core/games/marble/engine.mjs';
import { MAPS, MAP_IDS, getMap } from '../core/games/marble/maps.mjs';
import { icos, isin } from '../core/games/marble/trig.mjs';
import { parseActivityDraft, activityMessage } from '../core/activityRequest.mjs';
import { MarbleScene } from '../src/lib/marbleView.js';
import { ballLetters, demoRace, marbleItems, marbleResultText, numberedLabels, standingsAt, finishText } from '../src/lib/marble.js';
import { gameActions, gameFoot, gameRequest, setupDefaults, splitItems } from '../src/lib/games.js';

const randFor = (seed, salt = 'salt-test-0001', gameId = 7) => makeRand({ seed, salt, gameId, step: 0 });
const seedOf = (k) => (k.toString(16).padStart(2, '0')).repeat(32);
// 그리기 기록까지 같은지 보는 해시(정수로 되돌린 위치·각 + 순서)
function hashOf(sim) {
  let h = 2166136261;
  const mix = (v) => { h ^= v & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= (v >>> 16) & 0xffff; h = Math.imul(h, 16777619) >>> 0; };
  for (const v of sim.rec.pos) mix(Math.round(v * 65536) | 0);
  for (const v of sim.order) mix(v);
  mix(sim.durationMs);
  return h >>> 0;
}

test('엔진: 같은 씨앗이면 같은 궤적·같은 순위, 다른 씨앗이면 다름', () => {
  for (const map of MAP_IDS) {
    const a = simulate({ map, n: 12, rule: 'first', rand: randFor(seedOf(3)), record: true });
    const b = simulate({ map, n: 12, rule: 'first', rand: randFor(seedOf(3)), record: true });
    assert.equal(hashOf(a), hashOf(b), `${map}: 두 번 돌려도 같음`);
    assert.deepEqual(a.order, b.order);
    assert.deepEqual(a.finishMs, b.finishMs);
    const c = simulate({ map, n: 12, rule: 'first', rand: randFor(seedOf(4)), record: true });
    assert.notEqual(hashOf(a), hashOf(c), `${map}: 다른 씨앗은 다른 경주`);
    // salt 만 달라도 다른 경주(시작한 사람의 앱이 보탠 값이 결과에 들어감)
    const d = simulate({ map, n: 12, rule: 'first', rand: randFor(seedOf(3), 'salt-test-0002') });
    assert.notDeepEqual(a.finishMs, d.finishMs);
  }
});

test('엔진: 맵마다 공 30개가 씨앗 여러 개에서 모두 정해진 시간 안에 도착(끼임 없음), 시간표 길이·순위 모양', () => {
  const LIMIT_S = { grove: 30, doors: 40, stairs: 60, bubbles: 30, hourglass: 45 };
  for (const map of MAP_IDS) {
    for (let k = 0; k < 4; k++) {
      const seed = randomBytes(32).toString('hex');
      const rand = randFor(seed);
      const sim = simulate({ map, n: MAX_BALLS, rule: 'first', rand });
      assert.deepEqual(sim.timeout, [], `${map} 씨앗 ${seed.slice(0, 8)}: 못 들어온 구슬 없음`);
      const last = Math.max(...sim.finishMs);
      assert.ok(last < LIMIT_S[map] * 1000, `${map}: 끝 도착 ${last}ms < ${LIMIT_S[map]}초`);
      assert.equal(new Set(sim.order).size, MAX_BALLS);
      // 순서는 도착 시각순
      for (let i = 1; i < sim.order.length; i++) assert.ok(sim.finishMs[sim.order[i - 1]] <= sim.finishMs[sim.order[i]]);
      // 재생 시간표: 카운트다운 3초 + 경주(슬로모션·2배속) + 마지막 도착 뒤 0.9초
      assert.ok(sim.durationMs > 3000 + sim.finishMs[sim.order[0]] * 0.5);
      assert.ok(sim.steps <= PRE_STEPS + LIMIT_STEPS + HOLD_STEPS);
      // 끼임 풀기는 드물게(씨앗 뽑기 2번 = 한 번 밀기)
      const nudges = rand.log.filter((d) => d.label.endsWith(':nudge')).length / 2;
      assert.ok(nudges <= MAX_BALLS * 2, `${map}: 끼임 풀기 ${nudges}번`);
    }
  }
});

test('엔진: 순위 규칙별 슬로모션 시간표가 다르고, 기록의 프레임↔재생 시각이 맞음', () => {
  const seed = seedOf(9);
  const first = simulate({ map: 'grove', n: 10, rule: 'first', rand: randFor(seed), record: true });
  const all = simulate({ map: 'grove', n: 10, rule: 'all', rand: randFor(seed), record: true });
  const last = simulate({ map: 'grove', n: 10, rule: 'last', rand: randFor(seed), record: true });
  // 물리는 규칙과 무관(같은 순위), 재생 시간표만 달라요(1등만은 뒷부분 2배속이라 더 짧음)
  assert.deepEqual(first.order, all.order);
  assert.deepEqual(first.order, last.order);
  assert.ok(first.durationMs < all.durationMs);
  assert.ok(first.rec.rates.some((r) => r < 1024) && first.rec.rates.some((r) => r > 1024));
  assert.ok(!last.rec.rates.some((r) => r > 1024));
  // 시각 → 프레임은 늘 커지고, 문이 열리는 때(간격 0)는 3초
  const rec = first.rec;
  assert.equal(Math.round(msAtStep(rec, 0)), 3000);
  let prev = -1;
  for (let ms = 0; ms < first.durationMs; ms += 250) { const f = frameAtMs(rec, ms); assert.ok(f >= prev); prev = f; }
  assert.equal(frameAtMs(rec, first.durationMs + 5000), rec.frames - 1);
  assert.equal(ticksToMs(first.durationTicks), first.durationMs);
});

test('엔진: 30개 경주 계산 시간(서버 한도) — 그리기 기록 없이 한 판 300ms 안', () => {
  for (const map of MAP_IDS) {
    // 시험 기계의 순간 부하로 흔들리지 않게 세 번 재서 가장 빠른 값으로 판정
    let ms = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      simulate({ map, n: MAX_BALLS, rule: 'first', rand: randFor(seedOf(5)) });
      ms = Math.min(ms, performance.now() - t0);
    }
    assert.ok(ms < 300, `${map}: ${ms.toFixed(1)}ms`);
  }
});

test('삼각 표·맵: 대칭이 맞고, 맵 다섯 개는 결승이 판 안·출발 문 아래', () => {
  for (let a = 0; a < 4096; a += 37) {
    assert.equal(isin(a) + isin(-a), 0);
    assert.ok(Math.abs(isin(a) * isin(a) + icos(a) * icos(a) - 16384 * 16384) < 16384 * 6);
  }
  assert.equal(isin(1024), 16384);
  assert.equal(MAPS.length, 5);
  assert.deepEqual(MAP_IDS, ['grove', 'doors', 'stairs', 'bubbles', 'hourglass']);
  for (const m of MAPS) {
    const map = getMap(m.id);
    assert.ok(m.gateY < m.finishY && m.finishY + 150 < m.H, m.id);
    assert.ok(map.segs.length > 3 && map.grid.length > 0);
  }
});

test('엔진 안에서는 기기마다 값이 다를 수 있는 함수를 쓰지 않음(Math.sin·cos·random·exp·pow·hypot·Date)', () => {
  for (const name of ['engine.mjs', 'maps.mjs', 'trig.mjs']) {
    const src = readFileSync(new URL(`../core/games/marble/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const bad of ['Math.sin', 'Math.cos', 'Math.tan', 'Math.atan', 'Math.random', 'Math.exp', 'Math.pow', 'Math.hypot', 'Math.log', 'Date.now', '**']) {
      assert.ok(!src.includes(bad), `${name} 에 ${bad}`);
    }
  }
});

// 서버 흉내: 시작(끝까지 계산) → 마감(결과 공개), 공개된 씨앗으로 다시 계산
function playMarble({ n = 8, map = 'doors', rule = 'first' } = {}) {
  const mod = gameModule('marble');
  const seed = randomBytes(32).toString('hex');
  const config = mod.cleanConfig({ count: n, map, rule, source: 'custom' });
  const game = { id: 901, type: 'marble', seed, seedHash: seedHashOf(seed), salt: 'salt-marble-1', config, startPlayers: [5], moves: [], startedAt: 'x' };
  let g = { config, players: [5], phase: null, state: {}, hidden: null };
  const s0 = advance(mod, g, { kind: 'start' }, makeRand({ seed, salt: game.salt, gameId: game.id, step: 0 }));
  g = { ...g, phase: s0.phase, state: s0.state, hidden: s0.hidden };
  game.moves.push({ seq: 1, userId: null, kind: 'deadline', data: null });
  const s1 = advance(mod, g, { kind: 'deadline' }, makeRand({ seed, salt: game.salt, gameId: game.id, step: 1 }));
  return { start: s0, game: { ...game, status: 'ended', state: mod.publicView(s1.state), result: s1.result } };
}

test('규칙 모듈: 시작하면 끝까지 계산해 순서를 hidden 에 두고, 마감에 결과 공개, 다시 계산하면 공정성 확인됨·바꿔치기는 다름', () => {
  const { start, game } = playMarble();
  assert.equal(start.phase, 'race');
  assert.ok(start.deadlineMs > 3600 && start.deadlineMs === start.state.leadMs + start.state.durationMs);
  assert.ok(!('order' in start.state), '공개 상태에 순서가 없음(스포일러 방지)');
  assert.equal(start.hidden.order.length, 8);
  assert.deepEqual(game.result.order, start.hidden.order);
  assert.equal(verifyFairness(game).status, 'verified');
  const swapped = { ...game, result: { ...game.result, order: [...game.result.order].reverse() } };
  assert.equal(verifyFairness(swapped).status, 'mismatch');
});

test('규칙 모듈: 설정·잠글 글자 확인(구슬 2~30, 맵, 규칙, 항목 20자, 사람 번호), 옛 앱 한 줄', () => {
  const mod = gameModule('marble');
  assert.equal(mod.revealSeed, 'start');
  assert.equal(mod.lockedRun, true);
  assert.equal(mod.configProblem({ count: 1, map: 'grove' }), '구슬은 2~30개로 정해 주세요.');
  assert.equal(mod.configProblem({ count: 31, map: 'grove' }), '구슬은 2~30개로 정해 주세요.');
  assert.equal(mod.configProblem({ count: 5, map: 'moon' }), '맵을 골라 주세요.');
  assert.equal(mod.configProblem({ count: 5, map: 'grove', rule: 'best' }), '순위 규칙을 확인해 주세요.');
  assert.equal(mod.configProblem({ count: 5, map: 'grove', simVersion: 99 }), '앱을 업데이트해 주세요.');
  assert.equal(mod.configProblem({ count: 5, map: 'grove' }), null);
  assert.deepEqual(mod.cleanConfig({ count: 5, map: 'stairs', extra: 1 }), { count: 5, map: 'stairs', rule: 'first', source: 'custom', mapVersion: 1, simVersion: 1 });
  assert.equal(mod.contentProblem({ labels: ['a'] }), '구슬은 2~30개로 정해 주세요.');
  assert.equal(mod.contentProblem({ labels: ['a', 'x'.repeat(21)] }), '항목은 1~20자로 입력해 주세요.');
  assert.equal(mod.contentProblem({ labels: ['a', 'b'], people: [1] }), '항목의 사람을 확인해 주세요.');
  assert.equal(mod.contentProblem({ labels: ['a', 'b'], people: [1, null] }), null);
  assert.equal(mod.plainText({ title: '점심', labels: ['김밥', '라멘'] }), '🎱 핀볼 경주: 점심 / 김밥 · 라멘');
  assert.equal(mod.plainText({ labels: Array.from({ length: 8 }, (_, i) => `${i}`) }), '🎱 핀볼 경주 / 0 · 1 · 2 · 3 · 4 · 5 외 2개');
  // 출발 뒤에는 행동이 없음
  assert.equal(mod.moveProblem(), '경주 중에는 할 수 있는 행동이 없어요.');
});

test('화면 규칙: 같은 이름 번호, 구슬 글자, 항목 모으기, [출발]은 올린 사람만, 결과 한 줄, 순위 시각 글', () => {
  assert.deepEqual(numberedLabels(['지영', '현우', '지영', '지영']), ['지영', '현우', '지영 2', '지영 3']);
  // 첫 글자가 겹치면 두 글자(번호가 붙은 이름은 글자 + 번호)
  assert.deepEqual(ballLetters(['지영', '현우', '지영 2', '하린']), ['지영', '현', '지2', '하']);
  // 여러 낱말 이름은 대화 얼굴과 같은 구분 글자
  assert.deepEqual(ballLetters(['회사 관리자', '회사 서브 관리자', '회사 직원', '하린', '하늘']), ['관', '서', '직', '하린', '하늘']);
  assert.equal(marbleItems({ source: 'custom', text: 'a', splitItems }).error, '구슬은 2개 이상이어야 해요.');
  assert.equal(marbleItems({ source: 'custom', text: Array.from({ length: 31 }, (_, i) => i).join(','), splitItems }).error, '구슬은 30개까지예요.');
  assert.deepEqual(marbleItems({ source: 'room', people: [3, 4, 5], nameOf: (id) => (id === 5 ? '가' : '나'), splitItems }), { labels: ['나', '나 2', '가'], people: [3, 4, 5] });
  const open = { type: 'marble', status: 'open', createdBy: 3, players: [{ userId: 3 }], config: { count: 4 } };
  assert.deepEqual(gameActions(open, 3).primary, { label: '출발', path: 'start' });
  assert.equal(gameActions(open, 4).primary, null);
  assert.equal(gameActions(open, 4).note, '출발을 기다리는 중');
  assert.equal(gameActions({ ...open, status: 'running' }, 3).primary, null);
  assert.deepEqual(gameFoot(open), { ids: [], count: '구슬 4개' });
  const ended = { type: 'marble', status: 'ended', config: { rule: 'first' }, result: { order: [2, 0, 1], finishMs: [1200, 2000, 1000] } };
  assert.equal(marbleResultText(ended, ['김밥', '라멘', '샐러드']), '1등 샐러드');
  assert.equal(marbleResultText({ ...ended, config: { rule: 'last' } }, ['김밥', '라멘', '샐러드']), '꼴등 라멘');
  assert.equal(marbleResultText({ ...ended, config: { rule: 'all' } }, ['김밥', '라멘', '샐러드']), '1등 샐러드 · 2등 김밥 · 3등 라멘');
  assert.equal(finishText(13420, null), '0:13.42');
  assert.equal(finishText(14390, 13420), '+0.97초');
  // 설정 창 → 올릴 요청(준비 카드: salt 없음, 항목은 잠긴 본문)
  const req = gameRequest('marble', { ...setupDefaults('marble'), source: 'custom', text: '김밥, 라멘, 김밥', map: 'doors', rule: 'all' }, {});
  assert.deepEqual(req.game, { type: 'marble', title: '', labels: ['김밥', '라멘', '김밥 2'], config: { count: 3, map: 'doors', rule: 'all', source: 'custom' } });
});

test('화면 규칙: 프레임 순위는 도착한 구슬(도착 순) 다음 더 내려간 순', () => {
  const sim = simulate({ map: 'bubbles', n: 6, rule: 'first', rand: randFor(seedOf(2)), record: true });
  const race = { map: getMap('bubbles'), sim, rec: sim.rec, n: 6 };
  const end = standingsAt(race, sim.rec.frames - 1);
  assert.deepEqual(end.order, sim.order);
  assert.equal(end.finished, 6);
  const start = standingsAt(race, 0);
  assert.equal(start.finished, 0);
  assert.ok(start.step < 0);
});

test('AI 블록: 핀볼 경주 항목(items)·맵·규칙은 받고 순서·1등은 버림, 준비 카드로 올림(salt 없음)', () => {
  const text = '```ohabout-activity\n' + JSON.stringify({ kind: 'game', game: 'marble', title: '점심 메뉴', items: ['김밥', '라멘', '샐러드'], config: { map: 'hourglass', rule: 'last' }, order: [2, 0, 1], winner: '라멘', seed: 'x' }) + '\n```';
  const found = parseActivityDraft(text);
  assert.equal(found.kind, 'game');
  assert.deepEqual(found.draft, { type: 'marble', title: '점심 메뉴', config: { count: 3, map: 'hourglass', rule: 'last', source: 'custom', mapVersion: 1, simVersion: 1 }, labels: ['김밥', '라멘', '샐러드'] });
  const msg = activityMessage('game', found.draft);
  assert.equal(msg.game.salt, undefined, '출발은 사람이 눌러요');
  assert.ok(!JSON.stringify(msg).includes('winner'));
  // 맵·규칙을 빼먹으면 산들 핀숲·1등만
  const plain = parseActivityDraft('```ohabout-activity\n' + JSON.stringify({ kind: 'game', game: 'marble', labels: ['a', 'b'] }) + '\n```');
  assert.equal(plain.draft.config.map, 'grove');
  assert.equal(plain.draft.config.rule, 'first');
});

test('판 그리기: 출발·중간·끝까지 모든 맵이 오류 없이 그려지고, 이름표는 작은 지도 자리(keepRight)를 비켜요', () => {
  const texts = [];
  const fills = { addColorStop() {} };
  const ctx = () => {
    const c = { measureText: (x) => ({ width: String(x).length * 11 }), createLinearGradient: () => fills, createRadialGradient: () => fills, createPattern: () => fills, fillText: (x, at) => texts.push([x, at]) };
    return new Proxy(c, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  };
  const canvas = (w, h) => { const c = ctx(); return { clientWidth: w, clientHeight: h, width: w, height: h, style: {}, getContext: () => c }; };
  const before = [globalThis.document, globalThis.Path2D, globalThis.OffscreenCanvas];
  globalThis.document = { createElement: () => canvas(10, 10) };
  globalThis.Path2D = class { constructor() { return new Proxy(this, { get: (o, k) => (k in o ? o[k] : () => {}) }); } };
  globalThis.OffscreenCanvas = class { constructor(w, h) { return canvas(w, h); } };
  try {
    const labels = Array.from({ length: 6 }, (_, i) => `아주 긴 이름의 구슬 ${i + 1}`);
    for (const map of MAP_IDS) {
      const race = demoRace(map, 6);
      for (const [mode, keepRight] of [['camera', 0], ['camera', 96], ['mini', 0]]) {
        const scene = new MarbleScene(canvas(360, 640), race, { mode, labels, letters: ballLetters(labels), me: 2, keepRight });
        texts.length = 0;
        for (const f of [0, 0.3, 0.6, 0.9, 1]) scene.draw((race.rec.frames - 1) * f);
        const names = texts.filter(([x]) => String(x).includes('아주 긴'));
        assert.ok(names.every(([x]) => String(x).includes('…')), `${map}: 긴 이름표를 줄이지 않아 옆 구슬을 가려요`);
        if (mode === 'camera') assert.ok(names.length > 0, `${map}: 이름표가 하나도 그려지지 않았어요`);
        for (const [x, at] of names) assert.ok(at + (String(x).length * 11 + 14) / 2 <= 360 - keepRight + 0.5 || at === (String(x).length * 11 + 14) / 2 + 2, `${map} ${keepRight}: ${x} @${at}`);
      }
    }
  } finally { [globalThis.document, globalThis.Path2D, globalThis.OffscreenCanvas] = before; }
});
