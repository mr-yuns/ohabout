// 연 칸 → 창이 가져야 할 크기(D-21, src/lib/windowNeed.js)와, 칸 계산(sessionGeometry)·끌어 놓기 미리 보기가 같은 값을 쓰는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WINDOW_MIN, POPOUT_MIN, TWO_PANES_W } from '../core/windowSize.mjs';
import { bodyNeeds, bodyTall, fitWindow, holdFit, keptSide, listMax, lookKey, nextSeen, openBeside, popoutNeeds, readSeen } from '../src/lib/windowNeed.js';
import { chatPaneMin, computeLayout, coverMode, PANE_GAPS, POPOUT_GAPS, RAIL_W, SIDEBAR_W, SIDE_MAX, SIDE_MIN } from '../src/lib/layout.js';
import { deskGeometry, dropRect, TAB_ROW } from '../src/lib/sessionGeometry.js';
import { chatDesk, chatDropPreview, chatGeometry, chatLeaves, chatMinsOf, initialChatDesk } from '../src/lib/chatDesk.js';
import { DESK_MIN_H, pairMins, rowMins, workFloors, workShares, WORK_PAIR_MIN } from '../src/lib/workspace.js';
import { infoPaneMode, soloPaneMin, SOLO_MIN } from '../src/lib/sessionInfo.js';

const CHAT = { show: 'chat', dir: 'columns' }, BOTH = { show: 'both', dir: 'columns' }, ROWS = { show: 'both', dir: 'rows' };
/** 채널 n 칸을 좌우로 나눈 책상 */
const columns = (n) => { let s = chatDesk(initialChatDesk(), { type: 'open', room: 1 }); for (let i = 2; i <= n; i++) s = chatDesk(chatDesk(s, { type: 'split', direction: 'columns' }), { type: 'open', room: i }); return s; };
/** App 의 chatMinsFor 와 같은 모양: 칸마다 보이는 방의 옆 칸까지 */
const minsWith = (sides) => (state) => chatMinsOf(state, (s, pid) => chatPaneMin(sides[s.panes[pid].active] || {}), chatPaneMin());
/** ChatDesk 가 알리는 값과 같은 모양 */
const report = (state, sides = {}, width = 1) => {
  const mins = minsWith(sides)(state);
  const g = chatGeometry(state, width, 1, mins);
  return { full: g.fullWidth, kept: g.keptWidth, base: g.baseWidth, roomy: g.roomy, snug: g.snug, bare: g.bare, tall: g.tall, solo: chatLeaves(state).length === 1 };
};
const need = (body, list = SIDEBAR_W) => RAIL_W + list + body;

test('기본 최소 크기는 목록을 연 채 두 칸, 채널 옆 에이전트가 모두 들어가는 크기예요', () => {
  assert.equal(TWO_PANES_W, need(report(columns(2)).bare));
  assert.ok(WINDOW_MIN.width >= TWO_PANES_W);
  assert.ok(WINDOW_MIN.width >= need(WORK_PAIR_MIN));
  assert.ok(WINDOW_MIN.width - Math.max(TWO_PANES_W, need(WORK_PAIR_MIN)) < 10, '필요한 만큼만');
  assert.ok(POPOUT_MIN.width >= popoutNeeds({ thread: true })[0], '별도 창은 스레드 하나까지');
});

test('칸 수와 옆 칸에 따라 필요한 너비가 커지고, 닫으면 돌아와요', () => {
  assert.deepEqual(bodyNeeds(CHAT, { chat: report(columns(1)) }), [370]);
  assert.deepEqual(bodyNeeds(CHAT, { chat: report(columns(2)) }), [741]);
  assert.deepEqual(bodyNeeds(CHAT, { chat: report(columns(3)) }), [1112]);
  // 두 칸에 하나씩 옆 칸: 모두 → 포커스 칸만 → 본문만
  assert.deepEqual(bodyNeeds(CHAT, { chat: report(columns(2), { 1: { side: true }, 2: { side: true } }) }), [741 + 520, 741 + 260, 741]);
  // 좁은 책상이 위아래로 접혀 보여도(compact) 나눈 모습 그대로의 너비를 알려요
  assert.equal(chatGeometry(columns(2), 400, 900).roomy >= 501, true);
});

test('한 칸에서 옆 칸을 열면 본문을 덮지 않고 나란히 놓일 만큼 넓혀요', () => {
  const [wide, bare] = bodyNeeds(CHAT, { chat: report(columns(1), { 1: { side: true } }) });
  assert.equal(bare, 370);
  assert.equal(coverMode(wide - PANE_GAPS, false), undefined);
  assert.notEqual(coverMode(wide - 1 - PANE_GAPS, false), undefined);
  // 스레드와 옆 칸을 함께: 모두 나란히
  const [both] = bodyNeeds(CHAT, { chat: report(columns(1), { 1: { side: true, thread: true } }) });
  const lay = computeLayout({ width: both - PANE_GAPS, sidebar: 0, ai: true, thread: true });
  assert.equal(lay.overlay, 0);
});

test('두 책상: 좌우는 더하고 위아래는 큰 쪽, 높이는 위아래만 더해요', () => {
  const chat = report(columns(1)), agent = { roomy: 670, snug: 670, bare: 370, base: 370, tall: 227 + TAB_ROW + 10 };
  assert.deepEqual(bodyNeeds(BOTH, { chat, agent }, 'agent'), [1040, WORK_PAIR_MIN]);
  assert.deepEqual(bodyNeeds(ROWS, { chat, agent }), [670, 370]);
  assert.equal(bodyTall(BOTH, { chat, agent }), 282);
  assert.equal(bodyTall(ROWS, { chat, agent }), 800);
  assert.equal(bodyTall(CHAT, { chat: report(chatDesk(columns(1), { type: 'split', direction: 'rows' })) }), 2 * 272 + 1);
});

test('작업 정보·변경 사항·보조 에이전트 칸도 본문 옆에 나란히 들어가는 만큼 셈해요', () => {
  for (const side of ['info', 'review', 'agent']) {
    assert.equal(infoPaneMode(soloPaneMin(side), 0, side), 'dock', side);
    assert.equal(infoPaneMode(soloPaneMin(side) - 1, 0, side), 'overlay', side);
  }
  assert.equal(soloPaneMin(''), SOLO_MIN);
});

test('창을 먼저 넓히고, 넓힐 수 없을 때만 목록을 접어요', () => {
  const needs = [711, 370];
  // 들어가면 그대로
  assert.deepEqual(fitWindow({ win: 1080, max: 1512, list: 236, needs }), { fold: false, level: 0, body: 711, width: 1023 });
  // 옆 칸을 열었고 모니터에 자리가 있으면 창이 넓어져요
  const grow = fitWindow({ win: 900, max: 1512, list: 236, needs, asked: 'side' });
  assert.deepEqual([grow.fold, grow.width], [false, 1023]);
  // 넓힐 수 없으면 목록을 접어요
  const fold = fitWindow({ win: 900, max: 900, list: 236, needs, asked: 'side' });
  assert.deepEqual([fold.fold, fold.level, fold.width], [true, 0, 787]);
  // 접은 상태는 그 칸을 닫을 때까지 이어지고, 닫으면 목록이 돌아와요
  assert.equal(fitWindow({ win: 900, max: 900, list: 236, needs, folded: true }).fold, true);
  assert.equal(fitWindow({ win: 900, max: 900, list: 236, needs: [370], folded: true }).fold, false);
  // 접어도 옆 칸까지는 안 되면 목록은 두고 본문만
  const over = fitWindow({ win: 700, max: 700, list: 236, needs, asked: 'side' });
  assert.deepEqual([over.fold, over.level], [false, 1]);
});

test('대화를 옮겨 다니는 것만으로는 창이 커지거나 목록이 접히지 않아요', () => {
  const idle = fitWindow({ win: 900, max: 1512, list: 236, needs: [711, 370] });
  assert.deepEqual([idle.fold, idle.level, idle.width], [false, 1, 682]);
  // 칸을 나눈 것은 옆 칸 때문에 목록을 접지 않아요
  const split = fitWindow({ win: 1080, max: 1080, list: 236, needs: [1261, 741], asked: 'split' });
  assert.deepEqual([split.fold, split.level], [false, 1]);
});

test('본문도 들어가지 않는 창: 넓히고, 안 되면 목록을 접고, 그래도 모자라면 모니터만큼', () => {
  assert.deepEqual(fitWindow({ win: 1080, max: 1512, list: 236, needs: [1112] }), { fold: false, level: 0, body: 1112, width: 1424 });
  assert.deepEqual(fitWindow({ win: 1024, max: 1280, list: 236, needs: [1112] }), { fold: true, level: 0, body: 1112, width: 1188 });
  const small = fitWindow({ win: 1024, max: 1024, list: 236, needs: [1112] });
  assert.deepEqual([small.fold, small.width], [true, 1024]);
});

test('접힘 판단은 한 번에 자리 잡아요(접었다 폈다 되풀이하지 않음)', () => {
  for (let win = 600; win <= 1500; win += 7) for (const max of [win, 1100, 1512]) for (const asked of ['', 'side', 'split']) for (const needs of [[370], [711, 370], [1261, 1001, 741], [1112]]) {
    let folded = false; const seen = [];
    for (let i = 0; i < 4; i++) { folded = fitWindow({ win, max: Math.max(win, max), list: 236, needs, asked, folded }).fold; seen.push(folded); }
    assert.equal(seen[1], seen[2], JSON.stringify({ win, max, asked, needs })); assert.equal(seen[2], seen[3]);
    const f = fitWindow({ win, max: Math.max(win, max), list: 236, needs, asked, folded });
    // 알린 만큼 넓어진 뒤에도 같은 답이라 창이 다시 움직이지 않아요
    const after = fitWindow({ win: Math.max(win, f.width), max: Math.max(win, max), list: 236, needs, asked: '', folded: f.fold });
    assert.ok(after.width <= Math.max(win, f.width), JSON.stringify({ win, max, asked, needs, f, after }));
  }
});

test('목록 너비를 끌 때는 지금 창에서 본문이 최소를 지키는 만큼만 넓어져요', () => {
  assert.equal(listMax({ win: 1080, body: 741, min: SIDE_MIN, max: SIDE_MAX }), 263);
  assert.equal(listMax({ win: 1512, body: 741, min: SIDE_MIN, max: SIDE_MAX }), SIDE_MAX);
  assert.equal(listMax({ win: 900, body: 741, min: SIDE_MIN, max: SIDE_MAX }), SIDE_MIN);
});

test('별도 창은 연 칸만큼, 막대·목록 없이 셈해요', () => {
  assert.deepEqual(popoutNeeds(), [378]);
  const [all] = popoutNeeds({ side: true, thread: true });
  assert.equal(all, chatPaneMin({ side: true, thread: true }) - PANE_GAPS + POPOUT_GAPS);
  assert.ok(all > POPOUT_MIN.width);
});

test('끌어 놓기 미리 보기: 창을 넓히면 들어가는 자리는 지금 책상 안에 비율대로 보여요', () => {
  const state = columns(2), minsOf = minsWith({});
  const target = { pane: 1, zone: 'right' };
  // 768 짜리 책상에 셋째 칸: 지금은 안 들어가지만 1112 까지 넓어질 수 있으면 놓을 수 있어요
  const seen = chatDropPreview(state, 9, target, 768, 800, minsOf, { width: 1436, height: 800 });
  assert.ok(!seen.tight); assert.equal(seen.x + seen.width, 768); assert.ok(seen.width >= 200 && seen.width <= 300, String(seen.width));
  assert.equal(chatDropPreview(state, 9, target, 768, 800, minsOf, { width: 1000, height: 800 }).tight, true);
  assert.equal(chatDropPreview(state, 9, target, 768, 800, minsOf).tight, true);
  // 지금 들어가면 그대로
  const see = (w, h) => deskGeometry({ panes: ['a', 'b'], layout: { direction: 'columns', ratio: 0.5, first: 'a', second: 'b' } }, w, h, { minWidths: [370, 370] });
  assert.deepEqual(dropRect(see, 1, 900, 700, null), see(900, 700).panes[1]);
});

test('앞 대화의 옆 칸을 새 칸의 것으로 세지 않음: 대화를 막 바꾼 첫 그림에도 새 대화의 상태로 셈함(두 칸 + 옆 칸 하나가 1313 이지 1573 이 아니게)', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const open = id === panesRoom\.current \? \{ ai: aiOpen, info: infoOpen \} : panesOnEnter\(id\);/);
  assert.match(app, /const p = panesOnEnter\(currentId\);\n\s+askedSide\.current = null;/);
});

test('한 번 넓어지지 않았다고 계속 접어 두지 않음: 사람이 칸을 새로 열면 다시 넓혀 봄', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(roomStuck\.current\) \{ setWinRoom\(roomStuck\.current\); roomStuck\.current = null; \}/);
  assert.match(app, /roomStuck\.current = winRoom;\n\s+setWinRoom\(\{ maxWidth: window\.innerWidth, maxHeight: window\.innerHeight \}\);/);
});

/** 앱 본체처럼: 화면이 고른 너비까지 창이 한 장면씩 넓어지는 동안, 장면마다 고른 모습을 적어요(App 이 부르는 차례와 같게) */
function growTo({ win, max, needs, folded = false, asked = '', list = 236, hold = true }) {
  let held = null; const looks = [];
  const see = () => { held = holdFit(hold ? held : null, [max, ...needs].join(), win, () => fitWindow({ win, max, list, needs, folded, asked })); folded = held.fit.fold; return held.fit; };
  let fit = see(), goal = Math.min(fit.width, max);
  for (; win < goal; win++) { fit = see(); looks.push(`${fit.fold}/${fit.level}`); if (win + 1 >= goal) { win++; fit = see(); looks.push(`${fit.fold}/${fit.level}`); break; } }
  return { win, fit, looks: [...new Set(looks)] };
}

test('넓어지는 동안에는 처음 고른 모습 그대로: 중간 너비에 맞는 작은 단계로 바뀌어 옆 칸이 깜빡이거나 1px 모자라 멈추지 않음', () => {
  const needs = [1632, 1372, 1112]; // 채널 세 칸, 그 가운데 두 칸에 옆 칸
  for (const from of [1200, 1300, 1400, 1423]) {
    const r = growTo({ win: from, max: 1728, needs });
    assert.deepEqual([r.win, r.looks, r.fit.level], [1684, ['false/1'], 1], String(from));
  }
  assert.ok(growTo({ win: 1200, max: 1728, needs, hold: false }).looks.length > 1, '붙잡지 않으면 바뀜(시험이 문제를 잡는지)');
  // 전체 화면에서 나옴: 목록을 접고 1708 로 보던 화면이 1200 부터 다시 넓어져도 같은 모습
  const full = holdFit(null, 'k', 1728, () => fitWindow({ win: 1728, max: 1728, list: 236, needs, folded: true }));
  assert.deepEqual([full.fit.fold, full.fit.width], [true, 1708]);
  for (let win = 1200; win < 1708; win += 7) assert.equal(holdFit(full, 'k', win, () => assert.fail('다시 고르지 않음')), full);
  // 바탕이 바뀌거나(칸을 닫음·모니터·넓어지지 못함) 다 넓어지면 다시 고름
  const again = { key: 'n', fit: { width: 1 } };
  assert.deepEqual(holdFit(full, 'n', 1200, () => again.fit), again);
  assert.deepEqual(holdFit(full, 'k', 1708, () => again.fit).fit, again.fit);
});

test('저절로 접힌 목록: 더 넓은 모니터로 가면 창을 멋대로 키우지 않고, 목록 단추를 누르면 넓혀서 펼침', () => {
  const needs = [1261, 1001, 741]; // 두 칸 모두 옆 칸
  const small = fitWindow({ win: 1512, max: 1512, list: 236, needs, asked: 'side' });
  assert.deepEqual([small.fold, small.width], [true, 1337]);
  const wide = { win: 1337, max: 1800, list: 236, needs, folded: true };
  assert.deepEqual([fitWindow(wide).fold, fitWindow(wide).width], [true, 1337]);
  assert.deepEqual([fitWindow({ ...wide, asked: 'split' }).fold, fitWindow({ ...wide, asked: 'split' }).width], [false, 1573]);
  // 목록을 262 로 넓혀 둔 사람이 1440 모니터에서 옆 칸 하나를 닫음: 창은 그대로이고, 단추를 누르면 2px 만 넓혀 돌아와요
  const closed = { win: 1337, max: 1440, list: 262, needs: [1001, 741], folded: true };
  assert.equal(fitWindow(closed).fold, true);
  assert.deepEqual([fitWindow({ ...closed, asked: 'split' }).fold, fitWindow({ ...closed, asked: 'split' }).width], [false, 1339]);
});

test('연결: 접힌 목록 펼치기·홈에서 목록 단추·붙잡기·로그아웃', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const openTightList = \(\) => \{ if \(!sideHidden && listRoom\(\)\) askRoom\(\); else setListFloat\(true\); \};/);
  assert.match(app, /if \(floating\) \{ setListFloat\(false\); return; \}\n\s+if \(sideTight\) \{ openTightList\(\); return; \}/);
  assert.match(app, /if \(boardOn\) \{ showList\(lastListRef\.current\); if \(tight\) openTightList\(\); \}/);
  // 홈을 떠나며 접힘으로 바뀌는 순간에는 방금 연 목록을 닫지 않음
  assert.match(app, /useEffect\(\(\) => \{ if \(floatWas\.current && !floatStays\.current\) setListFloat\(false\); \}, \[currentId, soloKey, mainView, chatCover\]\);\n\s+useEffect\(\(\) => \{ floatStays\.current = false; \}, \[list\]\);[^\n]*\n\s+useEffect\(\(\) => \{ if \(!sideClosed\) setListFloat\(false\); \}, \[sideClosed\]\);/);
  assert.match(app, /holdFit\(canGrow \? fitHeld\.current : null, \[railW, listW, mostW, scale, \.\.\.needs\]\.join\(\), innerW,/);
  assert.match(app, /if \(!canGrow\) \{ window\.room\?\.windowNeed\?\.\(\{ width: 0, height: 0 \}\)/);
});

test('보이던 옆 칸은 연 때와 같은 셈으로 지켜요(S2A-69): 넓히고, 넓힐 수 없으면 목록을 접고, 이미 접었으면 창을 키우지 않음', () => {
  const needs = [1000, WORK_PAIR_MIN], at = (o) => { const f = fitWindow({ list: 236, needs, ...o }); return [f.fold, f.level, f.width]; };
  assert.deepEqual(at({ win: 1080, max: 1800, asked: 'keep' }), [false, 0, 1312]);
  assert.deepEqual(at({ win: 1280, max: 1280, asked: 'keep' }), [true, 0, 1076]);
  assert.deepEqual(at({ win: 1280, max: 1800, asked: 'keep', folded: true }), [true, 0, 1076], '더 넓은 모니터로 옮겨도 창은 그대로');
  assert.deepEqual(at({ win: 1400, max: 1800, asked: 'keep', folded: true }), [false, 0, 1312], '자리가 생기면 목록이 돌아옴');
  assert.deepEqual(at({ win: 1060, max: 1800, asked: 'keep', folded: true }), [false, 0, 1312], '접어 두었어도 지금 창에 들어가지 않으면 넓혀서 지킴');
  assert.deepEqual(at({ win: 1000, max: 1000, asked: 'keep' }), [true, 1, 836], '접어도 모자라면 본문만');
});

test('보던 대화 그대로인지로 갈라요: 나눈 방향·자리·확대가 바뀌면 지키고, 다른 대화로 옮기면 지키지 않음', () => {
  assert.equal(lookKey([3, 7], ['solo:a']), lookKey([7, 3], ['solo:a']));
  assert.notEqual(lookKey([3], ['solo:a']), lookKey([4], ['solo:a']));
  assert.notEqual(lookKey([3], []), lookKey([], [3]));
  const needs = [1000, 760], shown = { fold: false, level: 0 }, folded = { fold: true, level: 0 }, hidden = { fold: false, level: 1 };
  let seen = nextSeen(readSeen(''), 'a', needs, shown);
  assert.deepEqual([keptSide(seen, 'a'), keptSide(seen, 'b')], ['all', '']);
  seen = nextSeen(seen, 'a', needs, folded);
  assert.equal(keptSide(seen, 'a'), 'fold');
  assert.equal(nextSeen(seen, 'a', needs, folded), seen, '바뀐 것이 없으면 같은 값');
  assert.equal(keptSide(nextSeen(seen, 'b', needs, hidden), 'b'), '', '옮긴 대화의 옆 칸이 들어가지 않아 그리지 않음');
  // 다시 켬: 적어 둔 값으로 시작하고, 책상이 칸 너비를 알려 주기 전(needs 하나)에는 이어 가요
  const again = nextSeen(readSeen('fold'), 'a', [760], shown);
  assert.equal(keptSide(again, 'a'), 'fold');
  assert.equal(keptSide(nextSeen(again, 'b', [760], shown), 'b'), '');
  assert.equal(keptSide(nextSeen(nextSeen(again, 'a', needs, folded), 'a', [760], shown), 'a'), '', '옆 칸을 닫고 목록이 돌아왔으면 지킬 것이 없음');
  assert.equal(nextSeen(readSeen(''), 'a', [760], folded).side, 'fold', '옆 칸이 없어도 저절로 접힌 목록은 다시 켠 뒤 그대로');
  assert.equal(nextSeen(readSeen(''), 'a', needs, { fold: true, level: 1 }).side, 'tight', '접어도 그리지 못한 옆 칸 때문에 나중에 창을 키우지 않음');
  for (const odd of ['', null, undefined, 'x']) assert.equal(readSeen(odd).side, '');
  // 위아래로 놓아 다른 책상이 더 넓으면 필요한 너비가 하나로 줄어도, 열어 둔 옆 칸은 적어 두었다가 좌우로 놓을 때 지켜요
  const mins = { chat: { roomy: 741, snug: 741, bare: 741, tall: 272 }, agent: { roomy: 670, snug: 670, bare: 370, tall: 282 } };
  assert.deepEqual([bodyNeeds(ROWS, mins), openBeside(ROWS, mins), openBeside({ show: 'chat' }, mins), openBeside({ show: 'agent' }, mins), openBeside(ROWS)], [[741], true, false, true, false]);
  assert.equal(nextSeen(readSeen(''), 'a', [741], shown, true).side, 'all');
});

/** App 과 앱 본체를 이은 작은 흉내: 화면이 고른 너비로 본체가 창을 넓히고, 저절로 접힘·보이던 옆 칸을 다음 셈에 넘겨요(App.jsx 의 needs·kept·fit·tight) */
function shell({ win, area, list = SIDEBAR_W }) {
  const st = { win, area, list, tight: false, seen: readSeen(''), saved: '', desk: columns(1), sides: {}, agent: false, agentSide: false, dir: 'columns', focus: 'chat', ratio: 0.5, asked: '', chatW: 1 }; // chatW: 지금 그린 채팅 책상 너비(좁아서 칸을 위아래로 접었을 때만 base 가 bare 보다 작아요)
  const mins = () => ({ chat: report(st.desk, st.sides, st.chatW), agent: ((w) => ({ full: w, kept: w, base: 370, roomy: w, snug: w, bare: 370, tall: 282 }))(soloPaneMin(st.agentSide ? 'info' : '') + 10) });
  const view = () => ({ show: st.agent ? 'both' : 'chat', dir: st.dir });
  const settle = () => {
    let fit, needs;
    for (let i = 0; i < 6; i++) {
      const look = lookKey(chatLeaves(st.desk).map((pid) => st.desk.panes[pid].active), st.agent ? ['solo:a'] : []), kept = keptSide(st.seen, look); // App.jsx 와 같은 셈
      needs = bodyNeeds(view(), mins(), st.focus);
      fit = fitWindow({ win: st.win, max: Math.max(st.win, st.area), list: st.list, needs, asked: st.asked || (kept && kept !== 'tight' ? 'keep' : ''), folded: st.tight || (kept && kept !== 'all') });
      st.tight = fit.fold;
      if (fit.width > st.win) { st.win = Math.min(fit.width, st.area); continue; }
      st.seen = nextSeen(st.seen, look, needs, fit, openBeside(view(), mins())); st.saved = st.seen.side;
      const work = st.win - RAIL_W - (fit.fold ? 0 : st.list), m = mins();
      st.chatW = st.agent && st.dir === 'columns' ? Math.floor(workShares(st.ratio, work, ...pairMins(work, m.chat, m.agent, 'a'))[0]) : work;
    }
    st.asked = '';
    return { fold: fit.fold, level: fit.level, least: Math.max(WINDOW_MIN.width, fit.width) };
  };
  return { st, mins, view, settle };
}

test('무작위 차례: 되살리기·대화 옮기기·창 줄이기·나누기·방향·목록 폭·확대·모니터를 섞어도 창 밖으로 나간 칸이 없어요', () => {
  let seed = 69; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  let kept = 0, folds = 0;
  for (let round = 0; round < 60; round++) {
    const area = [1080, 1152, 1280, 1440, 1800][rnd(5)], app = shell({ win: Math.min(area, 1080 + rnd(400)), area }), { st } = app;
    let look = app.settle();
    for (let i = 0; i < 60; i++) {
      const was = { ...st, look, rooms: chatLeaves(st.desk).map((p) => st.desk.panes[p].active).join() }, act = rnd(11);
      const room = () => st.desk.panes[st.desk.focus].active;
      if (act === 0) { st.sides = { ...st.sides, [room()]: { side: !st.sides[room()]?.side } }; if (st.sides[room()].side) st.asked = 'side'; }
      else if (act === 1) { st.agentSide = !st.agentSide; if (st.agentSide) st.asked = 'side'; }
      else if (act === 2) st.desk = chatDesk(st.desk, { type: 'open', room: 1 + rnd(5) });
      else if (act === 3 && chatLeaves(st.desk).length < 3) { st.desk = chatDesk(chatDesk(st.desk, { type: 'split', direction: rnd(2) ? 'columns' : 'rows' }), { type: 'open', room: 6 + rnd(3) }); st.asked = 'split'; }
      else if (act === 4) { st.agent = !st.agent; if (st.agent) st.asked = 'split'; }
      else if (act === 5) st.dir = st.dir === 'rows' ? 'columns' : 'rows';
      else if (act === 6) st.win = Math.max(look.least > st.area ? st.area : look.least, 1080 + rnd(500) > st.area ? st.area : 1080 + rnd(500)); // 본체가 최소 크기 아래로는 못 줄이게 해요
      else if (act === 7) { st.area = [1080, 1280, 1440, 1800][rnd(4)]; st.win = Math.min(st.win, st.area); }
      else if (act === 8) { const body = bodyNeeds(app.view(), app.mins(), st.focus)[look.level]; if (!look.fold) st.list = listMax({ win: st.win, body, min: SIDE_MIN, max: Math.max(SIDE_MIN, Math.min(SIDE_MAX, 220 + rnd(200))) }); }
      else if (act === 9) { const by = [1.1, 1.25][rnd(2)]; st.win = Math.max(1080, Math.floor(st.win / by)); st.area = Math.max(1080, Math.floor(st.area / by)); } // 확대하면 같은 창에 드는 칸이 줄어요
      else { st.tight = false; st.seen = readSeen(st.saved); } // 다시 켬
      look = app.settle();
      const note = JSON.stringify({ round, i, act, win: st.win, area: st.area, list: st.list, look, dir: st.dir });
      const work = st.win - RAIL_W - (look.fold ? 0 : st.list);
      const m = app.mins();
      if (RAIL_W + bodyNeeds(app.view(), m, st.focus).at(-1) > st.area) continue; // 본문만으로도 모니터보다 넓은 칸 수는 책상이 옆으로 굴러요
      if (st.agent && st.dir === 'columns') { const pair = pairMins(work, m.chat, m.agent, 'a'), floors = workFloors(workShares(st.ratio, work, ...pair), pair); assert.ok(floors[0] + floors[1] <= work, note); }
      assert.ok(RAIL_W + (look.fold ? 0 : st.list) + bodyNeeds(app.view(), m, st.focus).at(-1) <= st.win, note);
      if (act === 10) assert.deepEqual([st.win, look.fold, look.level], [was.win, was.look.fold, was.look.level], '되살린 모습 ' + note);
      if ((act === 5 || act === 7 || act === 9) && was.look.level === 0 && RAIL_W + bodyNeeds(app.view(), m, st.focus)[0] <= st.area) { kept++; assert.equal(look.level, 0, '보이던 옆 칸 ' + note); }
      folds += look.fold ? 1 : 0;
    }
  }
  assert.ok(kept > 100 && folds > 100, `${kept} ${folds}`);
});

test('위아래로 놓은 두 책상: 가장 낮은 창에서도 칸을 쌓은 책상이 넘치지 않아 굴림 막대가 옆 칸 자리를 먹지 않아요', () => {
  let desk = columns(2);
  desk = chatDesk(chatDesk(desk, { type: 'split', direction: 'rows' }), { type: 'open', room: 3 });
  const chat = report(desk, { 1: { side: true } }), agent = { roomy: 370, snug: 370, bare: 370, base: 370, tall: 282 };
  const height = bodyTall(ROWS, { chat, agent });
  assert.ok(chat.tall > DESK_MIN_H, String(chat.tall));
  for (const ratio of [0.25, 0.5, 0.75]) for (const [a, b] of [[chat, agent], [agent, chat]]) for (const h of [height, height + 200]) {
    const [first, second] = workShares(ratio, h, ...rowMins(h, a, b));
    const mine = a === chat ? first : second;
    assert.ok(mine >= chat.tall && Math.min(first, second) >= DESK_MIN_H, `${ratio} ${h}: ${first} ${second}`);
    const [need] = bodyNeeds(ROWS, { chat, agent });
    assert.equal(chatGeometry(desk, need, mine, minsWith({ 1: { side: true } })(desk)).height <= mine, true);
  }
  assert.deepEqual(rowMins(height - 1, chat, agent), [DESK_MIN_H, DESK_MIN_H], '창을 더 키울 수 없으면 예전처럼 굴려요');
  assert.deepEqual(rowMins(900, null, undefined), [DESK_MIN_H, DESK_MIN_H]);
});

test('연결: 셈에 보이던 옆 칸을 넘기고, 되살린 그림은 칸이 는 것으로 보지 않아요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /asked: asking \|\| \(kept && kept !== 'tight' \? 'keep' : ''\), folded: tight \|\| \(kept && kept !== 'all'\) \}\)\);/);
  assert.match(app, /if \(\(cur\?\.key \?\? ''\) !== workKey\) \{ seenSide\.current = \{ key: workKey, seen: readSeen\(recall\(SIDE_SEEN_KEY\)\) \}; paneCountWas\.current = paneCount; return; \}/);
  assert.match(app, /const \{ width: innerW, height: innerH \} = useWindowSize\(\);/);
  assert.doesNotMatch(app, /useState\(\(\) => window\.inner(Width|Height)\)/, '켜지는 사이 바뀐 폭을 놓치지 않게 한 곳에서 읽어요');
});

test('화면 틀은 코드로도 옆으로 밀리지 않아요: hidden 이면 가장자리에 걸친 칸을 보이려는 scrollIntoView 가 앱 전체를 굴려요', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /^#root \{ overflow: clip; \}/m);
  assert.match(css, /^\.app \{ position: relative; overflow: clip; \}/m);
  assert.doesNotMatch(css, /^\.app \{[^}]*overflow: hidden/m);
});
