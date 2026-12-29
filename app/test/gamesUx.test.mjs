// 대화방 게임 사용자 경험 고침(GAMES-UX): 공정성 세부 숨기기, 빨리 보기(구슬 경주·오목 다시 보기·돌림판 바로 보기),
// 오래 걸리는 계산을 화면 밖(일꾼)으로, 게임 고르기 창을 목록 기다리지 않고 바로 열기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeRand, seedHashOf } from '../core/games/random.mjs';
import { advance, gameModule, verifyFairness } from '../core/games/index.mjs';
import ko from '../core/i18n/ko/index.mjs';
import { HOLD_SPEED, SPEEDS, createPlayClock, frameAtMs, loadRace, onRaces, peekRace, raceOf, recEndMs } from '../src/lib/marble.js';
import { fairness, fairnessText, gamePostError, putGame, useGame } from '../src/lib/games.js';
import { runGameWork } from '../src/lib/gameWork.js';
import { WORKER_PATH_RE, trustedWorkerUrl } from '../src/lib/workerUrl.js';
import { until } from './support/until.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const TECH = /씨앗|해시|salt|보탠 값|뽑기 목록|HMAC|jitter|slot#/i;

let nextId = 7000;
function endedMarble({ n = 12, map = 'doors', rule = 'first' } = {}) {
  const mod = gameModule('marble');
  const seed = randomBytes(32).toString('hex');
  const config = mod.cleanConfig({ count: n, map, rule, source: 'custom' });
  const id = nextId++;
  const game = { id, roomId: 3, v: 5, type: 'marble', seed, seedHash: seedHashOf(seed), salt: 'salt-ux-0001', config, startPlayers: [5], players: [{ userId: 5, seat: 0 }], moves: [], startedAt: new Date(Date.now() - 60000).toISOString(), createdBy: 5 };
  let g = { config, players: [5], phase: null, state: {}, hidden: null };
  const s0 = advance(mod, g, { kind: 'start' }, makeRand({ seed, salt: game.salt, gameId: id, step: 0 }));
  g = { ...g, phase: s0.phase, state: s0.state, hidden: s0.hidden };
  game.moves.push({ seq: 1, userId: null, kind: 'deadline', data: null });
  const s1 = advance(mod, g, { kind: 'deadline' }, makeRand({ seed, salt: game.salt, gameId: id, step: 1 }));
  return { ...game, status: 'ended', state: mod.publicView(s1.state), result: s1.result };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

// ── 1. 공정성 세부 숨기기

test('공정성 쉬운 말: 씨앗·해시 같은 말이 없고, "결과를 확인했어요"는 다시 계산해 같을 때만 나와요', () => {
  const cases = [
    [{ status: 'verified' }, 'ok', '결과를 확인했어요'],
    [{ status: 'mismatch' }, 'bad', '결과가 달라요'],
    [{ status: 'promised' }, 'wait', '확인하는 중'],
    [{ status: 'pending' }, 'wait', '확인하는 중'],
    [{ status: 'unavailable' }, 'wait', '확인하는 중'],
    [{ status: 'unverified' }, 'bad', '결과를 확인하지 못했어요'],
  ];
  for (const [fair, tone, head] of cases) {
    const t = fairnessText(fair);
    assert.equal(t.tone, tone);
    assert.equal(t.head, head);
    assert.doesNotMatch(`${t.head} ${t.line}`, TECH);
    assert.equal((t.line.match(/[.]/g) || []).length <= 1, true, '한 문장까지');
    assert.equal(t.head === '결과를 확인했어요', fair.status === 'verified');
  }
  assert.equal(fairnessText({ status: 'verified' }, { loading: true }).tone, 'wait');
});

test('공정성 창·시트·경주 창 코드에 기술 값(씨앗 해시·공개된 씨앗·보탠 값·뽑기 목록)을 그리는 곳이 없음', () => {
  for (const p of ['src/components/Game.jsx', 'src/components/MarbleWindow.jsx', '../mobile/src/ui/Game.jsx', '../mobile/src/ui/MarbleFull.jsx']) {
    const src = read(p);
    assert.doesNotMatch(src, /seedHash \|\||game\.seed \?|game\.salt &&|fair\.check\.draws|game-draws|game-fair-list/, p);
    assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /['"`>][^'"`<]*(씨앗|보탠 값|뽑기 목록)[^'"`<]*['"`<]/, p);
  }
  // 설정 창 설명에도 씨앗이 없어요
  assert.doesNotMatch(JSON.stringify([ko.games.setup.desc, ko.games.setup.lead]), /씨앗|해시|서버/);
});

test('끝난 구슬 경주 카드: 공정성 확인은 화면 밖에서 조용히 하고, 어긋날 때만 카드에 알려요. 카드에 기술 값 없음', async () => {
  const game = endedMarble();
  putGame(game);
  const first = fairness(game);
  assert.equal(first.status, 'pending');
  assert.equal(first.label, '');
  await until(() => fairness(game).status !== 'pending');
  assert.equal(fairness(game).status, 'verified');
  assert.equal(fairness(game).label, '');
  // 바꿔치기한 결과는 화면 밖 계산에서도 "결과가 달라요"
  const swapped = { ...game, v: 6, result: { ...game.result, order: [...game.result.order].reverse() } };
  fairness(swapped);
  await until(() => fairness(swapped).status !== 'pending');
  assert.equal(fairness(swapped).status, 'mismatch');
  assert.equal(fairness(swapped).label, '결과가 달라요');
  assert.equal(fairnessText(fairness(swapped)).tone, 'bad');
  // 제목이 없으면 카드 머리에 종류 이름을 두 번 쓰지 않아요(Mac·폰)
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.match(read(p), /<GameCardHead icon=.* name=\{name\} title=\{meta\.title \|\| ''\}/, p);
  assert.match(read('src/components/gameCardParts.jsx'), /\{title && title !== name \? <p/);
  assert.match(read('src/components/MarbleWindow.jsx'), /\{meta\?\.title && <span className="marble-win-title">/);
});

test('일꾼 계산: 일꾼이 없는 곳에서는 이 자리에서 같은 결과(공정성 다시 계산)', async () => {
  const game = endedMarble({ n: 6, map: 'grove' });
  const out = await runGameWork('verify', game);
  assert.deepEqual(out, { status: verifyFairness(game).status });
  await assert.rejects(runGameWork('nope', {}), /알 수 없는 일/);
});

// ── 2. 오래 걸리는 계산을 화면 밖으로

test('경주 기록: loadRace(화면 밖)는 raceOf(이 자리)와 같은 궤적·순위이고, 같은 경주를 여러 번 불러도 한 번만 계산', async () => {
  const game = endedMarble({ n: 10, map: 'hourglass', rule: 'last' });
  assert.equal(peekRace(game), null, '부르기 전에는 없음');
  let calls = 0;
  const off = onRaces(() => { calls++; });
  const [a, b] = await Promise.all([loadRace(game), loadRace(game)]);
  off();
  assert.equal(a, b);
  assert.equal(calls, 1);
  assert.equal(peekRace(game), a);
  const here = raceOf({ ...game, id: game.id }); // 같은 열쇠 → 같은 기록
  assert.equal(here, a);
  const fresh = raceOf({ ...game, salt: 'salt-ux-0002' });
  const again = await loadRace({ ...game, salt: 'salt-ux-0002' });
  assert.equal(fresh, again);
  assert.deepEqual(a.sim.order, game.result.order, '경주 기록의 순위 = 서버 결과');
  assert.ok(a.rec.pos.length > 0 && a.gateMs > 0);
  assert.equal(await loadRace({ ...game, seed: undefined }), null, '씨앗 공개 전에는 계산하지 않음');
});

test('경주 화면은 메인 스레드에서 경주를 굴리지 않음(useRace), 준비하는 동안 "경주를 준비하는 중"(불러오기 표시 C)', () => {
  for (const p of ['src/components/MarbleRace.jsx', 'src/components/MarbleWindow.jsx', '../mobile/src/ui/MarbleFull.jsx']) {
    const src = read(p);
    assert.doesNotMatch(src, /raceOf\(/, `${p}: 그리는 중에 raceOf 로 굴리지 않음`);
    assert.match(src, /useRace\(/, p);
    assert.match(src, /LoadingText text=\{t\('games\.raceUi\.preparing'\)\}/, p);
  }
  const worker = read('src/lib/gameWork.js');
  assert.match(worker, /new Worker\(new URL\('\.\/gameWork\.worker\.js', import\.meta\.url\), \{ type: 'module' \}\)/);
  assert.match(worker, /onerror/, '일꾼이 실패하면 이 자리에서');
});

test('게임 고르기 창(Mac·폰): 진행 중인 게임 수를 받기 전에도 칸을 바로 누를 수 있고, 문제가 있을 때만 위에 한 줄', () => {
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) {
    const src = read(p);
    assert.doesNotMatch(src, /live != null \|\| entry\.legacy|!entry\.legacy && live != null/, p);
    assert.match(src, /useLiveGames\(/, p);
    assert.match(src, /<PickNotice /, p);
    assert.doesNotMatch(src, /game-pick-wait/, `${p}: 받는 동안에는 아무 말도 하지 않아요(대개 바로 끝나 글이 깜빡였어요)`);
  }
});

// ── 3. 빨리 보기

function fakeClock() {
  let t = 0; let liveAt = 0;
  const clock = createPlayClock({ live: () => liveAt, end: () => 20000, now: () => t });
  return { clock, step: (ms) => { t += ms; liveAt += ms; }, setLive: (v) => { liveAt = v; } };
}

test('다시 보기 끝: 어떤 길이의 기록이든 끝 시각이면 마지막 장면이에요(결과가 꼭 나오게)', () => {
  for (let last = 3000000; last < 3002000; last++) {
    const rec = { frames: 2, ticks: [0, last] };
    assert.equal(frameAtMs(rec, recEndMs(rec)), 1, String(last));
  }
});

test('재생 시계: 빠르기 1·2·4, 누르고 있으면 3배, 실시간으로 돌아오기, 끝에서 멈춤, 결과 시각은 그대로', () => {
  assert.deepEqual(SPEEDS, [1, 2, 4]);
  assert.equal(HOLD_SPEED, 3);
  const { clock, step } = fakeClock();
  step(1000);
  assert.equal(clock.mode, 'live');
  assert.equal(clock.ms(0), 1000, '실시간: 서버 시각 기준 지금 자리');
  // 누르고 있기: 그 자리에서 내 화면 보기로 바뀌고 3배
  clock.hold(true);
  assert.equal(clock.mode, 'replay');
  assert.equal(clock.rate, 3);
  step(1000);
  assert.equal(clock.ms(), 4000);
  clock.hold(false);
  assert.equal(clock.rate, 1);
  step(1000);
  assert.equal(clock.ms(), 5000, '손을 떼면 1배로, 자리는 튀지 않음');
  // 4배
  clock.setSpeed(4);
  step(1000);
  assert.equal(clock.ms(), 9000);
  // 4배에서 누르고 있어도 4배(더 느려지지 않음)
  clock.hold(true);
  assert.equal(clock.rate, 4);
  clock.hold(false);
  // 끝을 넘지 않음
  step(10000);
  assert.equal(clock.ms(), 20000);
  // 고를 수 없는 빠르기는 무시
  clock.setSpeed(3);
  assert.equal(clock.speed, 4);
  // 실시간으로: 모두와 같은 자리(늦게 들어온 사람의 '지금 위치부터'와 같은 기준), 빠르기 1배
  clock.live();
  assert.equal(clock.mode, 'live');
  assert.equal(clock.speed, 1);
  assert.equal(clock.ms(0), 14000);
});

test('재생 시계: 실시간에서 1배를 다시 골라도 실시간 그대로, 처음부터 다시 보기도 빠르기를 따름', () => {
  const { clock, step } = fakeClock();
  step(2000);
  clock.setSpeed(1);
  assert.equal(clock.mode, 'live');
  clock.setSpeed(2);
  assert.equal(clock.mode, 'replay');
  clock.replay(0);
  step(500);
  assert.equal(clock.ms(), 1000);
});

test('빨리 보기 부품: 빠르기 [1× 2× 4×]는 화면 읽기 이름이 있는 라디오, 꼬리표는 1배일 때 없음', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { SpeedPicker, SpeedTag, useHold } = await server.ssrLoadModule('/src/components/GameSpeed.jsx');
    const html = renderToStaticMarkup(React.createElement(SpeedPicker, { value: 2, onChange: () => {} }));
    assert.match(html, /role="radiogroup" aria-label="빠르기"/);
    assert.equal((html.match(/role="radio"/g) || []).length, 3);
    assert.match(html, /aria-checked="true" aria-label="2배"[^>]*>2×</);
    assert.equal(renderToStaticMarkup(React.createElement(SpeedTag, { rate: 1 })), '');
    assert.match(renderToStaticMarkup(React.createElement(SpeedTag, { rate: 3 })), /3배로 보는 중/);
    let got = null;
    const Probe = () => { got = useHold(() => {}, true); return null; };
    renderToStaticMarkup(React.createElement(Probe));
    assert.deepEqual(Object.keys(got).sort(), ['onContextMenu', 'onLostPointerCapture', 'onPointerCancel', 'onPointerDown', 'onPointerUp']);
    const Off = () => { got = useHold(() => {}, false); return null; };
    renderToStaticMarkup(React.createElement(Off));
    assert.deepEqual(got, {}, '움직임 줄이기 등으로 끄면 손잡이 없음');
  } finally { await server.close(); }
});

test('경주 창(Mac)·전체 화면(폰)에 누르고 있기·빠르기·키보드가 있고, 움직임 줄이기면 빼요', () => {
  const mac = read('src/components/MarbleWindow.jsx');
  assert.match(mac, /const canFast = !!race && !reduced;/);
  assert.match(mac, /const press = \(on\) => play\.hold\(on\);/);
  assert.match(mac, /useHold\(press, canFast\)/);
  assert.match(mac, /<SpeedPicker value=\{play\.speed\}/);
  assert.match(mac, /e\.key === ' '/);
  assert.match(mac, /\['1', '2', '4'\]\.includes\(e\.key\)/);
  const phone = read('../mobile/src/ui/MarbleFull.jsx');
  assert.match(phone, /const canFast = !!race && !reduced && !showResult;/);
  assert.match(phone, /<canvas ref=\{board\} className="mfull-board" aria-hidden="true" \{\.\.\.hold\} \/>/);
  assert.match(phone, /<SpeedButton className="mfull-tool" value=\{play\.speed\}/);
});

test('오목 수 다시 보기: 같은 빠르기 부품, 자동 재생 간격이 빠르기만큼 짧아짐(카드·기록 보기·폰 전체 화면)', async () => {
  const src = read('src/components/Omok.jsx');
  assert.match(src, /700 \/ speed/);
  for (const p of ['src/components/Omok.jsx', 'src/components/GameRecord.jsx', '../mobile/src/ui/OmokFull.jsx']) assert.match(read(p), /speed=\{rp\.speed\} onSpeed=\{rp\.setSpeed\}/, p);
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { OmokReplayBar } = await server.ssrLoadModule('/src/components/Omok.jsx');
    const html = renderToStaticMarkup(React.createElement(OmokReplayBar, { n: 3, total: 40, onSet: () => {}, playing: true, onPlay: () => {}, speed: 4, onSpeed: () => {} }));
    assert.match(html, /aria-label="빠르기"/);
    assert.match(html, /aria-checked="true" aria-label="4배"/);
  } finally { await server.close(); }
});

test('돌림판: 도는 동안 [바로 보기]가 있고, 누르면 움직임 없이 멈출 칸으로(이 화면만)', async () => {
  const src = read('src/components/GameBodies.jsx');
  assert.match(src, /className="btn text sm wheel-skip" onClick=\{skip\}>\{t\('games\.bodyUi\.wheel\.skip'\)\}</);
  assert.equal(ko.games.bodyUi.wheel.skip, '바로 보기');
  assert.match(src, /wheel-spin\$\{spinning \? ' moving' : ''\}\$\{skipped \? ' skip' : ''\}/);
  for (const p of ['src/styles.css', '../mobile/src/ui/games.css']) assert.match(read(p), /\.wheel-spin\.skip \{ transition: none; \}/, p);
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { WheelBody } = await server.ssrLoadModule('/src/components/GameBodies.jsx');
    const game = { id: 1, type: 'wheel', status: 'running', startedAt: new Date().toISOString(), createdAt: new Date().toISOString(), config: { count: 3 }, state: { rounds: [{ index: 1, by: 5 }] } };
    const html = renderToStaticMarkup(React.createElement(WheelBody, { game, meta: { labels: ['김밥', '라멘', '샐러드'] }, nameOf: () => '나', live: true }));
    assert.match(html, /바로 보기/);
  } finally { await server.close(); }
});

test('useGame 보관소: 화면 밖 공정성 확인이 끝나면 구독자에게 알려 카드를 다시 그려요', async () => {
  assert.equal(typeof useGame, 'function');
  const game = endedMarble({ n: 4, map: 'bubbles' });
  putGame(game);
  fairness(game);
  await tick();
  await until(() => fairness(game).status === 'verified');
});

// ── 검토 뒤 고침

test('일꾼 주소: Trusted Types 정책 ohabout-worker 하나만 만들고, 같은 출처의 일꾼 파일만 통과(다른 주소는 막음)', () => {
  const made = [];
  const tt = { createPolicy: (name, rules) => { made.push(name); return { createScriptURL: (s) => ({ trusted: rules.createScriptURL(s) }) }; } };
  globalThis.location = { href: 'capacitor://localhost/index.html', protocol: 'capacitor:', host: 'localhost' };
  try {
    assert.deepEqual(trustedWorkerUrl('capacitor://localhost/assets/gameWork.worker-CbMAUZs5.js', tt), { trusted: 'capacitor://localhost/assets/gameWork.worker-CbMAUZs5.js' });
    assert.deepEqual(trustedWorkerUrl(new URL('/assets/gameWork.worker-AB12.js', 'capacitor://localhost/'), tt).trusted, 'capacitor://localhost/assets/gameWork.worker-AB12.js');
    assert.ok(trustedWorkerUrl('capacitor://localhost/assets/placeWork.worker-Ab_1.js', tt).trusted, '폰의 찍은 위치 빼기 일꾼');
    assert.ok(trustedWorkerUrl('capacitor://localhost/assets/thumbWork.worker-Ab_1.js', tt).trusted, '폰의 사진·동영상 작은 그림 일꾼');
    assert.throws(() => trustedWorkerUrl('capacitor://localhost/assets/otherWork.worker-x.js', tt), /허용하지 않은 일꾼 주소/);
    assert.throws(() => trustedWorkerUrl('https://evil.example.com/assets/gameWork.worker-x.js', tt), /허용하지 않은 일꾼 주소/);
    assert.throws(() => trustedWorkerUrl('capacitor://localhost/assets/index-x.js', tt), /허용하지 않은 일꾼 주소/);
    assert.throws(() => trustedWorkerUrl('blob:capacitor://localhost/123', tt), /허용하지 않은 일꾼 주소/);
    assert.deepEqual(made, ['ohabout-worker'], '정책은 한 번만 만들어요');
  } finally { delete globalThis.location; }
  assert.equal(trustedWorkerUrl('/a/gameWork.worker.js', null), '/a/gameWork.worker.js', 'Trusted Types 가 없는 곳은 주소 그대로');
  assert.ok(WORKER_PATH_RE.test('/src/lib/gameWork.worker.js'));
  // Vite 가 일꾼 파일을 묶도록 new Worker(new URL(…)) 모양을 지켜요
  for (const [file, name] of [['src/lib/gameWork.js', 'gameWork'], ['../mobile/src/bridge/placeWork.js', 'placeWork'], ['../mobile/src/bridge/thumbWork.js', 'thumbWork']]) assert.match(read(file), new RegExp(`const Worker = TrustedWorker;\\n\\s+worker = new Worker\\(new URL\\('\\./${name}\\.worker\\.js', import\\.meta\\.url\\), \\{ type: 'module' \\}\\);`));
});

test('경주 보관소: 꺼낼 때 순서를 갱신하는 LRU(보고 있는 경주가 밀려나지 않음), 화면은 받은 경주를 쥐고 있음', async () => {
  const keepMe = endedMarble({ n: 3, map: 'grove' });
  await loadRace(keepMe);
  for (let k = 0; k < 6; k++) {
    await loadRace(endedMarble({ n: 3, map: 'bubbles' }));
    assert.ok(peekRace(keepMe), `다른 경주 ${k + 1}개를 불러도 계속 쓰는 경주는 남아요`);
  }
  const old = endedMarble({ n: 3, map: 'grove' });
  await loadRace(old);
  for (let k = 0; k < 4; k++) await loadRace(endedMarble({ n: 3, map: 'bubbles' }));
  assert.equal(peekRace(old), null, '쓰지 않는 오래된 경주는 버려요(최근 4개)');
  const src = read('src/components/MarbleRace.jsx');
  assert.match(src, /const \[held, setHeld\] = useState\(null\);/);
  assert.match(src, /loadRace\(game\)\.then\(\(r\) => \{ if \(alive && r\) setHeld/);
  assert.doesNotMatch(src, /onRaces\(/, '끝날 때마다 모든 경주 화면을 다시 부르지 않음');
});

test('경주 창 Space: 떼면 포커스와 상관없이 풀고, 창 밖으로 포커스가 나가거나 앱이 뒤로 가도 풀어요', () => {
  const mac = read('src/components/MarbleWindow.jsx');
  assert.match(mac, /if \(!down && e\.key === ' '\) \{ if \(play\.holding\) play\.hold\(false\); return; \}/);
  assert.ok(mac.indexOf("if (!down && e.key === ' ')") < mac.indexOf("e.target.closest?.('button"), '대상 확인보다 먼저');
  assert.match(mac, /onBlur=\{\(e\) => \{ if \(!e\.currentTarget\.contains\(e\.relatedTarget\)\) play\.hold\(false\); \}\}/);
  assert.match(mac, /window\.addEventListener\('blur', off\);/);
});

test('씨앗 없이 끝난(시작했던) 게임은 안심 문구 대신 "결과를 확인하지 못했어요" 경고', () => {
  const g = { id: 8801, v: 3, type: 'dice', status: 'ended', startedAt: 'x', moves: [{ seq: 1, kind: 'move' }], state: {}, result: {} };
  assert.equal(fairness(g).status, 'unverified');
  assert.equal(fairness(g).label, '결과를 확인하지 못했어요');
  assert.equal(fairnessText(fairness(g)).tone, 'bad');
  assert.equal(fairness({ ...endedMarble({ n: 3 }), seed: undefined }).status, 'unverified');
  // 시작하기 전에 취소된 것은 그대로 "확인할 것이 없어요"(표시 없음)
  const before = { id: 8802, v: 2, type: 'dice', status: 'cancelled', startedAt: null, seed: 'ab'.repeat(32), seedHash: seedHashOf('ab'.repeat(32)), state: {}, result: null };
  assert.notEqual(fairness(before).status, 'unverified');
});

test('공정성 확인 열쇠: 같은 판 번호라도 결과가 다르면 따로 확인(바꿔치기를 덮지 않음), 끝나면 그 카드 객체에 붙어 다시 계산하지 않음', async () => {
  const game = endedMarble({ n: 5, map: 'grove' });
  const swapped = { ...game, result: { ...game.result, order: [...game.result.order].reverse() } }; // 같은 v
  fairness(game); fairness(swapped);
  await until(() => fairness(game).status !== 'pending' && fairness(swapped).status !== 'pending');
  assert.equal(fairness(game).status, 'verified');
  assert.equal(fairness(swapped).status, 'mismatch');
  const src = read('src/lib/games.js');
  assert.match(src, /fairDone\.set\(game, out\);/);
  assert.match(src, /game\.state \?\? null, game\.result \?\? null/);
});

test('옛 서버(게임을 모름)에서 올리면 쉬운 말 안내(Mac 설정 창·폰 시트)', () => {
  assert.equal(gamePostError({ code: 'not_found', status: 404, message: '없는 경로예요.' }), '지금은 게임을 열 수 없어요.');
  assert.equal(gamePostError({ status: 404 }), '지금은 게임을 열 수 없어요.');
  assert.equal(gamePostError({ code: 'too_many_games', message: '진행 중인 게임이 3개예요.' }), '진행 중인 게임이 3개예요.');
  assert.match(gamePostError(null), /게임을 올리지 못했어요/);
  for (const p of ['src/components/Game.jsx', '../mobile/src/ui/Game.jsx']) assert.match(read(p), /setError\(gamePostError\(e\)\);/, p);
});
