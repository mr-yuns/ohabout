// 칸 최소 너비(2026-12 사용자 지적): 분할·두 책상에서 칸을 좁히면 옆 칸이 180 으로 눌려 단추가 넘치고 말풍선이 한 낱말씩 줄바꿈되거나,
// 에이전트 작업 정보 칸이 대화 위에 겹쳐 떴어요. 칸 최소 너비 = 본문 최소 + 지금 연 옆 칸 최소 + 칸 테두리, 나눔선·두 책상 사이 경계가 그보다 좁히지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deskGeometry, GAP } from '../src/lib/sessionGeometry.js';
import { branch } from '../src/lib/sessionTree.js';
import { chatGeometry } from '../src/lib/chatDesk.js';
import { chatPaneMin, computeLayout, paneArea, CHAT_MIN, PANE_GAPS, PANE_SIDE_MIN, THREAD_MIN, AI_MIN } from '../src/lib/layout.js';
import { infoPaneMode, soloPaneMin, SOLO_MIN, INFO_PANE_W } from '../src/lib/sessionInfo.js';
import { canPair, pairMins, pairNeed, workFloors, workRatio, workShares, DESK_MIN, WORK_PAIR_MIN } from '../src/lib/workspace.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('채팅 칸 최소 너비: 본문 360 + 옆 칸 260(스레드 320) + 칸 테두리 10, 그 너비면 옆 칸이 눌리지 않고 나란히', () => {
  assert.equal(chatPaneMin(), CHAT_MIN + PANE_GAPS);
  assert.equal(chatPaneMin({ side: true }), 360 + 260 + 10);
  assert.equal(chatPaneMin({ thread: true }), 360 + 320 + 10);
  assert.equal(chatPaneMin({ side: true, thread: true }), CHAT_MIN + THREAD_MIN + AI_MIN + PANE_GAPS); // 닫을 칸 계산(panesToClose)과 같은 합
  const side = computeLayout({ width: paneArea(chatPaneMin({ side: true }), 0, 0, PANE_GAPS), sidebar: 0, ai: true, aiWidth: 372, squeeze: false });
  assert.deepEqual([side.aiMode, side.chatWidth, side.aiWidth], ['dock', CHAT_MIN, PANE_SIDE_MIN]);
  const thread = computeLayout({ width: paneArea(chatPaneMin({ thread: true }), 0, 0, PANE_GAPS), sidebar: 0, thread: true, squeeze: false });
  assert.equal(thread.threadMode, 'dock');
  assert.ok(thread.chatWidth >= CHAT_MIN && thread.threadWidth >= THREAD_MIN);
  const both = computeLayout({ width: paneArea(chatPaneMin({ side: true, thread: true }), 0, 0, PANE_GAPS), sidebar: 0, ai: true, thread: true, squeeze: false });
  assert.deepEqual([both.aiMode, both.threadMode], ['dock', 'dock']);
  assert.ok(both.chatWidth >= CHAT_MIN && both.aiWidth >= PANE_SIDE_MIN && both.threadWidth >= THREAD_MIN, `${both.chatWidth}|${both.threadWidth}|${both.aiWidth}`);
  // 한 칸이라도 좁으면 칸 기준에서는 눌러 나란히 두지 않음(창이 모자랄 때만)
  assert.equal(computeLayout({ width: paneArea(chatPaneMin({ side: true }) - 1, 0, 0, PANE_GAPS), sidebar: 0, ai: true, squeeze: false, overWidth: 1200 }).aiMode, 'overlay');
});

test('에이전트 작업 칸 최소 너비: 대화 360 + 작업 정보 300, 그 너비면 작업 정보 칸이 대화 옆에 나란히', () => {
  assert.equal(soloPaneMin(), SOLO_MIN);
  assert.equal(soloPaneMin(true), 360 + INFO_PANE_W);
  assert.equal(infoPaneMode(soloPaneMin(true)), 'dock');
  assert.equal(infoPaneMode(soloPaneMin(true) - 1), 'overlay');
});

test('같은 자리의 변경 사항·보조 에이전트·파일 칸: 셈한 최소 너비와 그려지는 최소가 같아, 창이 딱 최소여도 대화 본문이 360', () => {
  const css = src('src/components/filePane.css') + src('src/components/review.css');
  const dock = { review: /\.review\.review-dock \{ min-width: (\d+)px; max-width: calc\(100% - (\d+)px\); \}/, agent: /\.sinfo:is\(\.agent-pane, \.file-pane\)\.sinfo-dock \{ min-width: (\d+)px; max-width: calc\(100% - (\d+)px\); \}/ };
  dock.file = dock.agent;
  for (const [side, rule] of Object.entries(dock)) {
    const [, min, chat] = css.match(rule) || assert.fail(`${side} 칸의 최소가 스타일에 없음`);
    assert.equal(Number(chat), SOLO_MIN);
    assert.equal(soloPaneMin(side), SOLO_MIN + Number(min), side);
    assert.equal(infoPaneMode(soloPaneMin(side), 0, side), 'dock');
    assert.equal(infoPaneMode(soloPaneMin(side) - 1, 0, side), 'overlay');
  }
  // 열린 칸의 이름을 모두 알려야 창·나눔선이 그만큼 자리를 내요
  assert.match(src('src/components/Home.jsx'), /const sideKind = reviewReq \? 'review' : fileReq \? 'file' : agentReq \? 'agent' : '';/);
});

test('분할 칸마다 최소 너비: 다 들어가면 모두, 아니면 포커스 칸만, 그래도 안 되면 본문만 지키고 나눔선은 그 아래로 좁히지 않음', () => {
  const state = { layout: branch('columns', 0.2, 'a', 'b'), panes: ['a', 'b'] };
  const opts = { minWidths: [630, 630], baseWidths: [370, 370], prefer: 1 };
  const wide = deskGeometry(state, 1400, 800, opts);
  assert.deepEqual([wide.fullWidth, wide.keptWidth, wide.baseWidth], [630 + GAP + 630, 370 + GAP + 630, 370 + GAP + 370]);
  assert.equal(wide.minWidth, wide.fullWidth);
  assert.equal(wide.panes[0].width, 630); // 저장 비율 0.2 여도 최소 너비까지만
  assert.equal(wide.panes[1].width, 1400 - GAP - 630);
  assert.ok(wide.dividers[0].minRatio * (1400 - GAP) >= 630 - 0.5);
  const mid = deskGeometry(state, 1100, 800, opts); // 둘 다는 안 되고 포커스 칸(1)만
  assert.equal(mid.minWidth, wide.keptWidth);
  assert.ok(mid.panes[1].width >= 630 && mid.panes[0].width >= 370);
  const narrow = deskGeometry(state, 800, 800, opts); // 본문만
  assert.equal(narrow.minWidth, wide.baseWidth);
  assert.ok(narrow.panes.every((p) => p.width >= 370));
  assert.equal(narrow.width, 800);
  // 본문 최소도 안 들어가면 예전처럼 캔버스가 넓어져 옆으로 굴림(칸을 본문 최소보다 누르지 않음)
  const tiny = deskGeometry(state, 600, 800, { ...opts, compact: false });
  assert.equal(tiny.width, 741);
  // 최소를 주지 않으면 예전과 같음(터미널·빈 칸 250)
  assert.deepEqual(deskGeometry(state, 1000, 800).panes, deskGeometry(state, 1000, 800, { minWidths: [0, 0] }).panes);
  assert.equal(deskGeometry(state, 1000, 800).panes[0].width, 250);
  // 채팅 책상도 같은 계산(잎 차례 = chatLeaves)
  const chat = { layout: branch('columns', 0.2, 'p1', 'p2'), panes: { p1: { tabs: [1], active: 1 }, p2: { tabs: [2], active: 2 } }, focus: 'p2', seq: 2 };
  assert.equal(chatGeometry(chat, 1400, 800, opts).panes[0].width, 630);
});

test('두 책상 사이 경계: 책상마다 제 최소(열어 둔 옆 칸 포함)를 지키고, 모자라면 포커스 책상부터, 본문 합도 안 되면 한 책상만', () => {
  const chat = { full: 1261, kept: 1001, base: 741 };
  const agent = { full: 670, kept: 670, base: 370 };
  assert.deepEqual(pairMins(2000, chat, agent, 'a'), [1261, 670]);
  assert.deepEqual(pairMins(1426, chat, agent, 'a'), [1001, 370]); // 채팅 포커스: 포커스 칸의 옆 칸까지, 에이전트는 본문만
  assert.deepEqual(pairMins(1426, chat, agent, 'b'), [741, 670]); // 에이전트 포커스: 작업 정보 칸까지
  assert.deepEqual(pairMins(1426, agent, chat, 'a'), [670, 741]); // 자리를 바꿔도 같음
  assert.deepEqual(pairMins(1000, chat, agent, 'a'), [741, 370]);
  assert.deepEqual(pairMins(1000, null, null), [DESK_MIN, DESK_MIN]);
  assert.equal(pairNeed(chat, agent), 741 + 370);
  assert.equal(canPair('columns', 1111, 900, pairNeed(chat, agent)), true);
  assert.equal(canPair('columns', 1110, 900, pairNeed(chat, agent)), false);
  assert.equal(canPair('columns', 1100, 900, pairNeed({ base: 1112 }, agent)), false); // 채팅 세 칸이면 본문 합이 모자라 한 책상만
  assert.equal(canPair('columns', WORK_PAIR_MIN, 900), true);
  // 비율: 앞 책상 최소·뒤 책상 최소를 따로
  const [a, b] = pairMins(1426, chat, agent, 'a');
  assert.equal(Math.round(workRatio(0.3, 1426, a, b) * 1426), 1001);
  assert.equal(Math.round((1 - workRatio(0.75, 1426, a, b)) * 1426), 370); // 뒤 책상도 제 최소(370) 아래로는 좁히지 않음
  assert.equal(workRatio(0.5, 1000, 600, 600), 0.5); // 둘 다 안 들어가면 최소의 비
  assert.equal(workRatio(0.3, 1000), 0.368); // 예전 호출(최소 하나)은 그대로
});

test('화면 연결: 칸 최소를 App·책상·경계·단축키가 같은 값으로 씀', () => {
  const app = src('src/App.jsx');
  assert.match(app, /return chatPaneMin\(\{ side: open\.ai \|\| open\.info, thread: openThreadNow\?\.roomId === id \}\);/);
  assert.match(app, /chatGeometry\(chatDesk, viewport\.clientWidth, viewport\.clientHeight, chatMins\)/);
  assert.match(app, /canPair\('columns', mostW - RAIL_W, mostH, pairNeed\(deskMins\.chat, deskMins\.agent\)\)/);
  assert.match(app, /<WorkDivider dir=\{view\.dir\} mins=\{workSize\(view\)\.slice\(1\)\}/);
  const desk = src('src/components/ChatDesk.jsx');
  assert.match(desk, /chatGeometry\(desk, size\.width, size\.height, \{ compact, resize: dragResize, \.\.\.paneMins \}\)/);
  assert.match(desk, /reportMin\?\.\('chat', \{ full, kept, base, roomy, snug, bare, tall, solo: !split \}\)/);
  const session = src('src/components/SessionDesk.jsx');
  assert.match(session, /deskGeometry\(desk, contentSize\.width, contentSize\.height, \{ compact, resize: dragResize, \.\.\.mins \}\)/);
  assert.match(src('src/components/TerminalWorkspace.jsx'), /deskGeometry\(state, viewport\.clientWidth, viewport\.clientHeight, geometryOpts\.current\?\.\(state\)\)/);
  assert.match(src('src/components/Home.jsx'), /paneMin=\{\(tab\) => \(tab\.kind === 'chat' \? soloPaneMin\(sideOf\(tab\.id\)\) : 0\)\}/);
  // 좁은 옆 칸(260)에서 단추가 셋이면 다음 줄로(카드 밖으로 넘치지 않게)
  assert.match(src('src/styles.css'), /\.share-actions \{ display: flex; flex-wrap: wrap;/);
});

test('두 책상의 몫은 정수 px: 최소에 딱 걸려도 1px 모자라지 않게(비율로 주면 등록한 변수가 여섯 자리로 줄어 1031 이 1030.99 가 됐음)', () => {
  const six = (n) => Number(n.toPrecision(6)); // 등록한 <number> 변수가 계산값으로 바뀔 때의 자릿수
  let short = 0;
  for (let width = 1031 + 385; width <= 2600; width++) {
    const [a, b] = workShares(0.5, width, 1031, 385);
    assert.ok(Number.isInteger(a) && Number.isInteger(b) && a + b === width && a >= 1031 && b >= 385, `${width}: ${a}/${b}`);
    assert.equal(width * six(a) / (six(a) + six(b)), a, '여섯 자리로 줄어도 그대로');
    if (Math.floor(width * six(workRatio(0.5, width, 1031, 385))) < 1031) short++;
  }
  assert.ok(short > 50, '비율 그대로면 1px 모자란 너비가 있음(시험이 문제를 잡는지): ' + short);
  assert.deepEqual(workShares(0.4, 0), [0.4, 0.6]); // 아직 너비를 모를 때는 비율
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /'--work-a': shareA, '--work-b': shareB, '--work-min-a': view\.dir === 'rows' \? undefined : `\$\{floorA\}px`, '--work-min-b': view\.dir === 'rows' \? undefined : `\$\{floorB\}px`, '--work-rows': `minmax\(0, \$\{shareA\}fr\) 0px minmax\(0, \$\{shareB\}fr\)`/);
});

test('창을 끌어 줄이는 동안: 몫이 한 장면 늦어도 최소인 책상은 그대로고, 여유 있는 책상이 모자란 만큼 받음(옆 칸이 사라졌다 다시 만들어지지 않게)', () => {
  // CSS 의 flex 나누기: 최소가 없으면 창만 3px 좁아진 장면에서 1031 이어야 할 책상이 1029.2 로 재어짐
  const flex = (width, shares, floors = [0, 0]) => {
    const [a, b] = shares.map((s) => (s / (shares[0] + shares[1])) * width);
    return a < floors[0] ? [floors[0], width - floors[0]] : b < floors[1] ? [width - floors[1], floors[1]] : [a, b];
  };
  const mins = [385, 1031], shares = workShares(0.5, 1738, ...mins);
  assert.deepEqual(shares, [707, 1031]);
  assert.ok(flex(1735, shares)[1] < 1031);
  assert.deepEqual(flex(1735, shares, workFloors(shares, mins)), [704, 1031]);
  // 두 최소가 다 들어가지 않는 창: 제 몫까지만 지켜 화면 밖으로 밀지 않음
  const tight = workShares(0.5, 900, 600, 600), floors = workFloors(tight, [600, 600]);
  assert.ok(floors[0] + floors[1] <= 900, floors.join());
  const css = src('src/workspace-layout.css');
  for (const [first, desk, at] of [['chat', 'chat-desk', 'a'], ['chat', 'home-workarea', 'b'], ['agent', 'home-workarea', 'a'], ['agent', 'chat-desk', 'b']]) {
    assert.match(css, new RegExp(`\\.app\\.work-both\\.first-${first} > \\.${desk} \\{ order: \\d; flex: var\\(--work-${at}\\) 1 0px; min-width: var\\(--work-min-${at}\\); \\}`));
  }
  assert.match(src('src/App.jsx'), /const \[floorA, floorB\] = workFloors\(\[shareA, shareB\], workSize\(view\)\.slice\(1\)\);/);
});
