// 방 화면 가로 배치 계산(채팅·내 AI·방 정보) 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeLayout, clampAiWidth, clampInfoWidth, readInfoWidth, INFO_MIN, INFO_MAX, dragAiWidth, keyAiDelta, readAiWidth, readOpen, readSide, sideBySide, paneArea, clampSideWidth, readSideWidth, SIDE_MIN, SIDE_MAX, SIDE_W_KEY, SIDEBAR_W, CHAT_MIN, CHAT_COMPACT_MIN, AI_MIN, INFO_DEFAULT, AI_DEFAULT } from '../src/lib/layout.js';
import { readKoSource } from './koSource.mjs';

const L = (o) => computeLayout({ sidebar: SIDEBAR_W, aiWidth: AI_DEFAULT, ...o });

test('넓은 창: 둘 다 열면 모두 칸으로 놓이고 채팅은 남는 너비를 씀', () => {
  const l = L({ width: 1600, ai: true, info: true });
  assert.equal(l.aiMode, 'dock');
  assert.equal(l.infoMode, 'dock');
  assert.equal(l.aiWidth, AI_DEFAULT);
  assert.equal(l.infoWidth, INFO_DEFAULT);
  assert.equal(l.chatWidth, 1600 - SIDEBAR_W - AI_DEFAULT - INFO_DEFAULT);
  assert.equal(l.overlay, 0);
});

test('하나만 열거나 둘 다 닫아도 됨: 닫힌 창은 자리를 쓰지 않음', () => {
  const none = L({ width: 1400 });
  assert.equal(none.aiMode, null);
  assert.equal(none.infoMode, null);
  assert.equal(none.chatWidth, 1400 - SIDEBAR_W);
  const onlyAi = L({ width: 1400, ai: true });
  assert.equal(onlyAi.infoMode, null);
  assert.equal(onlyAi.chatWidth, 1400 - SIDEBAR_W - AI_DEFAULT);
  const onlyInfo = L({ width: 1400, info: true });
  assert.equal(onlyInfo.aiMode, null);
  assert.equal(onlyInfo.chatWidth, 1400 - SIDEBAR_W - INFO_DEFAULT);
});

test('내 AI 를 채팅보다 훨씬 넓게: 채팅 최소 너비만 남기고 최대까지', () => {
  const l = L({ width: 1600, ai: true, info: false, aiWidth: 5000 });
  assert.equal(l.chatWidth, CHAT_MIN);
  assert.equal(l.aiWidth, 1600 - SIDEBAR_W - CHAT_MIN);
  assert.ok(l.aiWidth > l.chatWidth * 2);
});

test('방 정보를 열면 그만큼 내 AI 가 줄어 최소 너비를 지킴', () => {
  const l = L({ width: 1400, ai: true, info: true, aiWidth: 900 });
  assert.equal(l.chatWidth, CHAT_MIN);
  assert.equal(l.aiWidth, 1400 - SIDEBAR_W - INFO_DEFAULT - CHAT_MIN);
  assert.ok(l.aiWidth >= AI_MIN);
});

test('좁아져도 방 정보는 채팅 옆에 남고 패널 너비를 줄임', () => {
  const w = SIDEBAR_W + CHAT_MIN + AI_MIN + INFO_DEFAULT - 1;
  const l = L({ width: w, ai: true, info: true });
  assert.equal(l.infoMode, 'dock');
  assert.equal(l.aiMode, 'dock');
  assert.ok(l.chatWidth >= 0 && l.aiWidth >= 0);
  assert.equal(l.overlay, 0);
  // 딱 맞으면 칸으로
  assert.equal(L({ width: w + 1, ai: true, info: true }).infoMode, 'dock');
});

test('방 정보만 열면 좁은 창에서도 채팅 옆에 남음', () => {
  assert.equal(L({ width: SIDEBAR_W + CHAT_MIN + INFO_DEFAULT, info: true }).infoMode, 'dock');
  assert.equal(L({ width: SIDEBAR_W + CHAT_MIN + INFO_DEFAULT - 1, info: true }).infoMode, 'dock');
});

test('더 좁아져도 내 AI와 방 정보가 모두 채팅 옆에 남음', () => {
  const l = L({ width: SIDEBAR_W + CHAT_MIN + AI_MIN - 1, ai: true, info: true });
  assert.equal(l.aiMode, 'dock');
  assert.equal(l.infoMode, 'dock');
  assert.equal(l.overlay, 0);
});

test('어떤 너비에서도 가로로 넘치지 않음(칸 합 <= 쓸 수 있는 너비, 겹친 창 <= 쓸 수 있는 너비)', () => {
  for (let width = 400; width <= 2200; width += 7) {
    for (const sidebar of [0, SIDEBAR_W]) {
      for (const ai of [false, true]) {
        for (const info of [false, true]) {
          for (const aiWidth of [AI_MIN, AI_DEFAULT, 900, 3000]) {
            const l = computeLayout({ width, sidebar, ai, info, aiWidth });
            const docked = (l.aiMode === 'dock' ? l.aiWidth : 0) + (l.infoMode === 'dock' ? l.infoWidth : 0) + l.chatWidth;
            assert.ok(docked <= l.avail, `칸 합 ${docked} > ${l.avail} (${width},${sidebar},${ai},${info},${aiWidth})`);
            assert.ok(l.overlay <= l.avail, `겹침 ${l.overlay} > ${l.avail}`);
            if (l.aiMode === 'dock') assert.ok(l.aiWidth >= 0 && l.chatWidth >= 0, `최소 너비 ${width}`);
            if (l.infoMode === 'dock' && l.aiMode !== 'dock') assert.ok(l.chatWidth >= 0);
          }
        }
      }
    }
  }
});

test('별도 창(사이드바 없음)도 같은 규칙', () => {
  const l = computeLayout({ width: 720, sidebar: 0, ai: true, info: false, aiWidth: 400 });
  assert.equal(l.aiMode, 'dock');
  assert.equal(l.aiWidth, 720 - CHAT_MIN);
  assert.equal(l.chatWidth, CHAT_MIN);
});

test('끌어서 바꾸는 범위: 최소·최대로 맞춤', () => {
  const input = { width: 1500, sidebar: SIDEBAR_W, info: true };
  assert.equal(clampAiWidth(10, input), AI_MIN);
  assert.equal(clampAiWidth(99999, input), 1500 - SIDEBAR_W - INFO_DEFAULT - CHAT_MIN);
  assert.equal(clampAiWidth(500, input), 500);
  assert.equal(clampAiWidth(NaN, input), AI_DEFAULT);
});

test('경계 끌기 방향: 내 AI 가 오른쪽이면 왼쪽으로 끌수록 넓어지고 왼쪽이면 반대', () => {
  assert.equal(dragAiWidth(400, -50, 'right'), 450);
  assert.equal(dragAiWidth(400, 50, 'right'), 350);
  assert.equal(dragAiWidth(400, 50, 'left'), 450);
  assert.equal(dragAiWidth(400, -50, 'left'), 350);
});

test('키보드: 화살표는 경계가 가는 쪽으로, 다른 키는 쓰지 않음', () => {
  assert.equal(keyAiDelta('ArrowLeft', 'right'), 24);
  assert.equal(keyAiDelta('ArrowRight', 'right'), -24);
  assert.equal(keyAiDelta('ArrowLeft', 'left'), -24);
  assert.equal(keyAiDelta('ArrowRight', 'left'), 24);
  assert.equal(keyAiDelta('Enter', 'right'), null);
});

test('저장값 읽기: 내 AI 너비는 새 값, 없으면 예전 panelWidth, 둘 다 없거나 이상하면 기본값', () => {
  assert.equal(readAiWidth('560', '400'), 560);
  assert.equal(readAiWidth('', '412'), 412);
  assert.equal(readAiWidth(null, null), AI_DEFAULT);
  assert.equal(readAiWidth('abc', '100'), AI_DEFAULT); // 최소보다 작으면 버림
  assert.equal(readAiWidth('9999999', '450'), 450);
});

test('저장값 읽기: 열림 상태는 새 값, 없으면 예전 한 칸 저장값(panel)을 이어받음', () => {
  assert.equal(readOpen('1', '', 'ai'), true);
  assert.equal(readOpen('0', 'ai', 'ai'), false);
  assert.equal(readOpen('', 'ai', 'ai'), true);
  assert.equal(readOpen('', 'ai', 'info'), false);
  assert.equal(readOpen(null, 'info', 'info'), true);
  assert.equal(readOpen(null, '', 'ai'), false);
  assert.equal(readSide('left'), 'left');
  assert.equal(readSide('x'), 'right');
  assert.equal(readSide(null), 'right');
});

test('방 정보 너비: 260~372 로 맞추고 기본은 320, 저장값은 범위 안일 때만 읽음', () => {
  assert.equal(INFO_DEFAULT, 320);
  assert.equal(clampInfoWidth(100), INFO_MIN);
  assert.equal(clampInfoWidth(9999), INFO_MAX);
  assert.equal(clampInfoWidth(300), 300);
  assert.equal(clampInfoWidth(NaN), INFO_DEFAULT);
  assert.equal(readInfoWidth('280'), 280);
  assert.equal(readInfoWidth('100'), INFO_DEFAULT);
  assert.equal(readInfoWidth('500'), INFO_DEFAULT);
  assert.equal(readInfoWidth(null), INFO_DEFAULT);
});

test('방 정보 너비가 변수: 좁게 하면 채팅이 넓어지고 내 AI 가 더 넓어질 수 있음', () => {
  const wide = L({ width: 1400, ai: true, info: true, aiWidth: 900, infoWidth: INFO_MAX });
  const narrow = L({ width: 1400, ai: true, info: true, aiWidth: 900, infoWidth: INFO_MIN });
  assert.equal(narrow.infoWidth, INFO_MIN);
  assert.equal(narrow.chatWidth, CHAT_MIN);
  assert.equal(narrow.aiWidth - wide.aiWidth, INFO_MAX - INFO_MIN);
  assert.equal(L({ width: 1600, ai: true, info: true, infoWidth: 260 }).chatWidth, 1600 - SIDEBAR_W - AI_DEFAULT - 260);
});

test('방 정보 너비가 작을수록 더 좁은 창까지 칸으로 놓이고, 어떤 너비에서도 넘치지 않음', () => {
  assert.equal(L({ width: SIDEBAR_W + CHAT_MIN + 260, info: true, infoWidth: 260 }).infoMode, 'dock');
  assert.equal(L({ width: SIDEBAR_W + CHAT_MIN + 260 - 1, info: true, infoWidth: 260 }).infoMode, 'dock');
  for (let width = 400; width <= 2000; width += 11) {
    for (const infoWidth of [INFO_MIN, 300, INFO_MAX]) {
      const l = computeLayout({ width, sidebar: SIDEBAR_W, ai: true, info: true, infoWidth });
      const docked = (l.aiMode === 'dock' ? l.aiWidth : 0) + (l.infoMode === 'dock' ? l.infoWidth : 0) + l.chatWidth;
      assert.ok(docked <= l.avail && l.overlay <= l.avail, `넘침 ${width}/${infoWidth}`);
    }
  }
});

test('스레드와 내 AI 를 함께: 넓으면 채팅 | 스레드 | 내 AI 가 나란히, 칸 합은 넘치지 않음', async () => {
  const { THREAD_MIN, THREAD_DEFAULT, sideBySide } = await import('../src/lib/layout.js');
  const wide = L({ width: 1600, ai: true, thread: true });
  assert.equal(wide.threadMode, 'dock');
  assert.equal(wide.aiMode, 'dock');
  assert.equal(wide.threadWidth, THREAD_DEFAULT);
  assert.equal(wide.chatWidth + wide.threadWidth + wide.aiWidth, 1600 - SIDEBAR_W);
  assert.ok(wide.chatWidth >= CHAT_MIN);
  // 방 정보까지 넓으면 넷 다 칸으로
  const all = L({ width: 1800, ai: true, info: true, thread: true });
  assert.deepEqual([all.threadMode, all.aiMode, all.infoMode], ['dock', 'dock', 'dock']);
  assert.ok(all.chatWidth >= CHAT_MIN);
  // 13인치 기본(1280): 채팅·스레드·내 AI 가 최소 너비로 나란히
  const mid = L({ width: 1280, ai: true, thread: true });
  assert.deepEqual([mid.threadMode, mid.aiMode], ['dock', 'dock']);
  assert.ok(mid.chatWidth >= CHAT_MIN && mid.threadWidth >= THREAD_MIN && mid.aiWidth >= AI_MIN);
  // 내 AI 칸까지는 못 내면 내 AI 가 스레드 위로 겹쳐 뜸
  const tight = L({ width: SIDEBAR_W + CHAT_MIN + THREAD_MIN + AI_MIN - 1, ai: true, thread: true });
  assert.deepEqual([tight.threadMode, tight.aiMode], ['dock', 'overlay']);
  assert.ok(tight.chatWidth >= CHAT_MIN);
  // 스레드 칸(최소 너비)도 못 내는 좁은 창: 스레드는 겹쳐 뜨지 않고 내 AI 칸처럼 채팅을 줄여 칸으로 놓임, 내 AI·방 정보는 숨김
  // (2026-11 사용자 보고: 960px 창에서 스레드가 채팅 위에 겹쳐 떠 채팅을 가렸습니다 → 내 AI·대화 정보와 같은 규칙으로)
  const narrow = L({ width: SIDEBAR_W + CHAT_MIN + THREAD_MIN - 1, ai: true, info: true, thread: true });
  assert.deepEqual([narrow.threadMode, narrow.aiMode, narrow.infoMode, narrow.threadSnug], ['dock', null, null, true]);
  assert.equal(narrow.chatWidth, CHAT_MIN);
  assert.equal(narrow.threadWidth, THREAD_MIN - 1);
  // 맥 창 최소 너비(960)·사이드바 기본: 채팅 360 | 스레드 288 로 나란히(내 AI 칸이 혼자 놓일 때와 같은 너비)
  const mac = L({ width: 960 - 48, thread: true });
  const macAi = L({ width: 960 - 48, ai: true });
  assert.deepEqual([mac.threadMode, mac.chatWidth, mac.threadWidth], ['dock', CHAT_MIN, macAi.aiWidth]);
  assert.equal(sideBySide(SIDEBAR_W + CHAT_MIN + THREAD_MIN), true);
  assert.equal(sideBySide(SIDEBAR_W + CHAT_MIN + THREAD_MIN - 1), false);
});

test('스레드만 열면 예전처럼 내 AI 너비를 쓰고 경계를 끌어 바꿈, 어떤 너비에서도 넘치지 않음', () => {
  const alone = L({ width: 1400, thread: true, aiWidth: 500 });
  assert.equal(alone.threadAlone, true);
  assert.equal(alone.threadMode, 'dock');
  assert.equal(alone.threadWidth, 500);
  assert.equal(alone.aiMax, 1400 - SIDEBAR_W - CHAT_MIN);
  for (let w = 300; w <= 2400; w += 37) {
    for (const o of [{ thread: true }, { thread: true, ai: true }, { thread: true, ai: true, info: true }, { thread: true, info: true }]) {
      const l = L({ width: w, ...o, aiWidth: 900 });
      const docked = (l.aiMode === 'dock' ? l.aiWidth : 0) + (l.threadMode === 'dock' ? l.threadWidth : 0) + (l.infoMode === 'dock' ? l.infoWidth : 0);
      assert.ok(docked + Math.max(0, l.chatWidth) <= l.avail + 1, `${w} ${JSON.stringify(o)}`);
      assert.ok(l.overlay <= Math.max(0, l.avail), `${w} overlay`);
      // 스레드는 늘 칸으로 놓이고(겹쳐 뜨지 않음), 넓으면 채팅이 최소 너비를, 좁으면(threadSnug) 내 AI 칸과 같은 최소 너비를 지킴
      assert.equal(l.threadMode, 'dock', `${w} thread`);
      if (!l.threadSnug) assert.ok(l.chatWidth >= CHAT_MIN, `${w} chat`);
      else assert.ok(l.chatWidth >= Math.min(CHAT_COMPACT_MIN, l.avail), `${w} snug chat`);
    }
  }
});

test('12 칸이 모자라면 겹쳐 띄우지 않고 가장 오래 전에 연 칸을 닫음(입력칸을 가리지 않게)', async () => {
  const { panesToClose } = await import('../src/lib/layout.js');
  // 1440: 스레드·내 AI·방 정보를 모두 열면 방 정보가 내 AI 를 가리던 경우 → 가장 먼저 연 칸을 닫음
  assert.deepEqual(panesToClose({ width: 1440, open: { thread: true, ai: true, info: true }, openedAt: { info: 1, ai: 2, thread: 3 } }), ['info']);
  assert.deepEqual(panesToClose({ width: 1440, open: { thread: true, ai: true, info: true }, openedAt: { ai: 1, info: 2, thread: 3 } }), ['ai']);
  // 1180: 스레드와 내 AI 를 함께 놓을 수 없으면 먼저 연 쪽을 닫음
  assert.deepEqual(panesToClose({ width: 1180, open: { thread: true, ai: true }, openedAt: { ai: 1, thread: 2 } }), ['ai']);
  assert.deepEqual(panesToClose({ width: 1180, open: { thread: true, ai: true }, openedAt: { thread: 1, ai: 2 } }), ['thread']);
  // 다 들어가면 닫지 않음, 칸이 하나뿐이면 닫지 않음(좁은 창은 예전처럼 겹쳐 뜸)
  assert.deepEqual(panesToClose({ width: 1600, open: { thread: true, ai: true, info: true } }), []);
  assert.deepEqual(panesToClose({ width: 700, open: { ai: true } }), []);
  // 같은 때 열렸으면 방 정보 → 스레드 → 내 AI 순
  assert.deepEqual(panesToClose({ width: 1100, open: { ai: true, info: true } }), ['info']);
});

test('13 대화 화면의 칸 안 옆 칸: 칸의 너비로 계산하고, 재기 전에는 창 너비 - 사이드바', async () => {
  const { paneArea } = await import('../src/lib/layout.js');
  // 재기 전(0·NaN)에는 한 칸일 때와 같은 너비(창 - 사이드바), 잰 뒤에는 칸의 너비(사이드바는 칸 밖이라 빼지 않음)
  assert.equal(paneArea(0, 1440, 332), 1108);
  assert.equal(paneArea(NaN, 1440, 332), 1108);
  assert.equal(paneArea(553.6, 1440, 332), 554);
  assert.equal(paneArea(0, 200, 332), 0);
  // 칸 여백·카드 테두리(frame)를 빼면 카드 안 너비: 칸 554 → 544, 재기 전에도 같은 만큼, 음수는 0
  assert.equal(paneArea(553.6, 1440, 332, 10), 544);
  assert.equal(paneArea(0, 1440, 332, 10), 1098);
  assert.equal(paneArea(0, 300, 332, 10), 0);
  // 한 칸(창 1440 - 사이드바 332): 예전 창 기준 계산과 같음
  const one = computeLayout({ width: paneArea(1108, 1440, 332), sidebar: 0, info: true });
  assert.deepEqual(one, computeLayout({ width: 1440, sidebar: 332, info: true }));
  assert.equal(one.infoMode, 'dock');
  // 좌우로 나눈 칸(554px): 대화 최소 너비를 지킬 수 없으면 그 칸 안에서 겹쳐 뜨고, 겹친 너비는 칸을 넘지 않음
  const half = computeLayout({ width: 554, sidebar: 0, info: true, ai: true, aiWidth: 372 });
  assert.equal(half.infoMode, 'dock');
  assert.equal(half.aiMode, 'dock');
  assert.equal(half.overlay, 0);
  // 넓은 칸(800px)은 한 칸씩 나란히
  assert.equal(computeLayout({ width: 800, sidebar: 0, ai: true }).aiMode, 'dock');
  assert.equal(computeLayout({ width: 800, sidebar: 0, info: true }).infoMode, 'dock');
});

test('두 번째 칸 너비: 220~420px 안으로, 숫자가 아니면 처음 너비(236px), 저장값은 sideWidth', () => {
  assert.deepEqual([SIDE_MIN, SIDE_MAX, SIDEBAR_W, SIDE_W_KEY], [220, 420, 236, 'sideWidth']);
  assert.equal(clampSideWidth(320), 320);
  assert.equal(clampSideWidth(319.6), 320);
  assert.equal(clampSideWidth(100), SIDE_MIN);
  assert.equal(clampSideWidth(9000), SIDE_MAX);
  assert.equal(clampSideWidth(NaN), SIDEBAR_W);
  assert.equal(clampSideWidth(undefined), SIDEBAR_W);
  // 저장값 읽기: 없음·빈 값·글자는 처음 너비, 범위 밖은 범위 안으로
  assert.equal(readSideWidth(null), SIDEBAR_W);
  assert.equal(readSideWidth(''), SIDEBAR_W);
  assert.equal(readSideWidth('abc'), SIDEBAR_W);
  assert.equal(readSideWidth('320'), 320);
  assert.equal(readSideWidth('180'), SIDE_MIN);
  assert.equal(readSideWidth('600'), SIDE_MAX);
});

test('배치는 두 번째 칸의 지금 너비로 계산: 넓히면 채팅·옆 칸이 쓰는 너비가 그만큼 줄어듦', () => {
  const at = (sidebar) => computeLayout({ width: 1400, sidebar, ai: true, info: true });
  assert.equal(at(264).chatWidth, 1400 - 264 - AI_DEFAULT - INFO_DEFAULT);
  assert.equal(at(220).chatWidth, 1400 - 220 - AI_DEFAULT - INFO_DEFAULT);
  assert.equal(at(264).infoMode, 'dock');
  // 420px 로 넓히면 남는 980px 에 채팅(360)+내 AI(320)+방 정보(320)가 다 들어가지 않아 방 정보는 겹쳐 뜸
  const wide = at(420);
  assert.equal(wide.avail, 980);
  assert.equal(wide.aiMode, 'dock');
  assert.equal(wide.infoMode, 'dock');
  // 스레드를 나란히 놓을 수 있는지(sideBySide)·옆 칸이 쓸 너비(paneArea)도 같은 너비를 뺌
  assert.equal(sideBySide(68 + 264 + 680, 68 + 264), true);
  assert.equal(sideBySide(68 + 420 + 600, 68 + 420), false);
  assert.equal(paneArea(0, 1200, 68 + 320), 1200 - 388);
  // App 은 고정값 대신 상태(sideColW)를 막대 너비에 더해 chromeW 로 씀
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const \[sideColW, setSideColW\] = useState\(\(\) => readSideWidth\(recall\(SIDE_W_KEY\)\)\);/);
  assert.match(app, /RAIL_W \+ \(sideClosed \|\| homeShown \? 0 : sideColW\)/);
  assert.doesNotMatch(app, /: SIDEBAR_W\)/);
});

test('두 번째 칸 손잡이: 대화 목록·에이전트 목록이 같은 손잡이(SplitHandle)·같은 너비를 쓰고, 놓을 때 기억, 두 번 누르면 처음 너비', () => {
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const side = readKoSource(new URL('../src/components/Sidebar.jsx', import.meta.url), 'utf8');
  const ui = readKoSource(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(app, /const resizeSide = \(w\) => \{ const n = Math\.min\(sideMax, clampSideWidth\(w\)\); setSideColW\(n\); return n; \};/);
  assert.match(app, /const commitSide = \(w\) => remember\(SIDE_W_KEY, String\(clampSideWidth\(w\)\)\);/);
  assert.match(app, /<SplitHandle width=\{sideColW\} min=\{SIDE_MIN\} max=\{sideMax\} side="left" label="목록 크기 조절" onResize=\{resizeSide\} onCommit=\{commitSide\} onReset=\{\(\) => commitSide\(resizeSide\(SIDEBAR_W\)\)\} \/>/);
  assert.match(app, /'--side-w': `\$\{sideColW\}px`/); // 두 칸 모두 이 변수 하나로 그림
  assert.match(app, /<Sidebar list=\{list\} float=\{floating\} motion=\{floating \? null : sideMotion\} onMotionEnd=\{endSideMotion\} navRef=\{sidebarNav\} resize=\{floating \? null : sideHandle\}/);
  assert.match(app, /listWidth=\{sideColW\} listResize=\{floating \? null : sideHandle\}/);
  assert.match(side, /\{resize [^}]*\}\n    <\/aside>/);
  // 손잡이: 세로 구분선 역할, 범위·지금 값, ←/→ 키, 두 번 누르면 처음 너비
  assert.match(ui, /role="separator" aria-orientation="vertical"[^>]*tabIndex=\{0\}/);
  assert.match(ui, /aria-valuenow=\{Math\.round\(width\)\} aria-valuemin=\{min\} aria-valuemax=\{max\}/);
  assert.match(ui, /onDoubleClick=\{onReset\}/);
  assert.equal(dragAiWidth(264, 56, 'left'), 320); // 왼쪽 칸은 오른쪽으로 끌수록 넓어짐
  assert.equal(keyAiDelta('ArrowRight', 'left'), 24);
  assert.equal(keyAiDelta('ArrowLeft', 'left'), -24);
});

// 2026-11 사용자 결정: 좁은 창에서만 탭으로 합치던 것을 늘 칸 하나·탭 둘로 바꿨어요. 따로 두던 탭 상태(compactPane)와
// 따로 그리던 두 칸(panelAi·panelInfo)은 없애고, aiOpen·infoOpen 을 '칸이 열려 있고 그 탭을 고름'(둘 중 하나만 참)으로 읽어요.
test('내 AI와 대화 정보는 창 폭과 상관없이 칸 하나의 두 탭(같은 칸을 열고 탭만 고름)', () => {
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /compactPane|panelAi|panelInfo/);
  // 나란히 놓인 좁은 채팅 칸이면 그 방에서 잠깐 열고(sidePeek) 기억값도 함께 바꿔요(2026-12: 칸 최소 너비가 늘어 칸이 넓어지면 나란히 놓임)
  const openSide = app.match(/const openSide = \(tab\) => \{[\s\S]*?\n  \};/)?.[0] ?? '';
  assert.match(openSide, /if \(sideNarrowRef\.current\) \{\n\s+const roomId = openingRoomRef\.current \?\? currentRef\.current;\n\s+if \(tab\) dropOverlayThread\(roomId, sideWRef\.current\);\n\s+setSidePeek\(tab \? \{ roomId, tab \} : null\);\n\s+\}/);
  assert.match(openSide, /setAiOpen\(tab === 'ai'\); setInfoOpen\(tab === 'info'\);/);
  assert.match(app, /role="tablist" aria-label="작업 공간·\{title\}"/);
  assert.match(app, /const sideShown = !homeShown && !!snap && \(!openThreadNow \|\| wide\) && \(aiOn \|\| infoOn\);/);
  // 두 책상이 나란히 놓이면 본문과 옆 칸을 함께 줄이지 않음(squeeze false: 겹쳐 띄우거나 그리지 않음)
  assert.match(app, /const layout = computeLayout\(\{ width: sideW, sidebar: 0, ai: sideShown, thread: !!openThreadNow, aiWidth, squeeze: !paneRule, overWidth: paneRule \? chatDeskW : 0 \}\);/);
});

// 2026-11 대화 화면 개편: 얼굴 묶음에서 첫 글자가 겹치면 구분되는 글자로(점검: '회 회 회')
test('distinctInitials: 겹치는 첫 글자는 다른 사람 이름에 없는 낱말의 첫 글자, 없으면 둘째 글자', async () => {
  const { distinctInitials } = await import('../src/lib/format.js');
  assert.deepEqual([...distinctInitials(['회사 관리자', '회사 서브 관리자', '회사 직원', '김철수'])], [['회사 관리자', '관'], ['회사 서브 관리자', '서'], ['회사 직원', '직'], ['김철수', '김']]);
  assert.deepEqual([...distinctInitials(['박민수', '박지훈'])], [['박민수', '민'], ['박지훈', '지']]);
});

// 2026-12-22 QA MO-01: 구성원 1000명 방을 열 때 이름마다 모두의 이름을 다시 나눠 견줘(제곱) 첫 화면이 멈칫했음(1000명 31ms, 3000명 455ms).
test('distinctInitials: 사람이 많아도 이름을 한 번씩만 나눠 보고, 결과는 하나씩 견준 것과 같음', async () => {
  const { distinctInitials, initial } = await import('../src/lib/format.js');
  const plain = (names) => { // 규칙을 글 그대로 옮긴 것(하나씩 견줌)
    const list = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
    return new Map(list.map((n) => {
      const others = list.filter((x) => x !== n && initial(x) === initial(n));
      if (!others.length) return [n, initial(n)];
      const rest = n.split(/\s+/).slice(1);
      const word = rest.find((w) => !others.some((x) => x.split(/\s+/).includes(w))) || rest[0];
      return [n, word ? initial(word) : Array.from(n)[1] || initial(n)];
    }));
  };
  const parts = ['김', '김 민수', '김 민수 민수', '회사', '팀', '관리자', '민수', 'Kim', 'Lee', '서브', '김 서브', '👋', '👋 손'];
  const mixed = Array.from({ length: 240 }, (_, i) => [parts[i % 13], parts[(i * 7) % 11], i % 3 ? parts[(i * 5) % 12] : '', i % 4 ? '' : ` ${i % 9}`].join(i % 5 ? ' ' : '  '));
  assert.deepEqual([...distinctInitials(mixed)], [...plain(mixed)]);
  assert.deepEqual([...distinctInitials([' 가 가 ', '가 나', null, '', '가'])], [['가 가', '가'], ['가 나', '나'], ['가', '가']]);

  const many = Array.from({ length: 2000 }, (_, i) => `회사 구성원 ${i}`);
  const split = String.prototype.split;
  let splits = 0;
  String.prototype.split = function counted(...a) { splits += 1; return split.apply(this, a); };
  try { distinctInitials(many); } finally { String.prototype.split = split; }
  assert.ok(splits <= many.length * 2, `이름 나누기 ${splits}번`);
});
