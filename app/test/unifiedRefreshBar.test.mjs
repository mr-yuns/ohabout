// 새로 읽기 막대 하나(2026-12-21 소유자): 당기는 동안만 칸 안 ↻, 놓으면 ↻ 는 접히고 진행은 통합 검색창 아래 가장자리 막대 하나.
// 목록 위 찾기 칸은 없애고 에이전트 작업·서비스 봇 찾기는 ⌘K 로(lib/busyBar.js · lib/paletteGroups.js · TopBar · SearchPalette).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource } from './koSource.mjs';
import { busyNow, barHosted, holdBusy, hostBar, pullSpot, resetBusyBar, subscribeBusy } from '../src/lib/busyBar.js';
import { SHOW_DELAY_MS, SHOW_MIN_MS, SHOWN_IDLE, loadShow, shownWhile } from '../src/lib/loadPhase.js';
import { PAL_AGENT_IDLE, PAL_GROUP_MAX, agentGroup, botGroup } from '../src/lib/paletteGroups.js';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('막대 하나로 합치기: 여러 곳이 읽어도 표가 하나라도 있으면 켜지고, 모두 끝나야 꺼짐(같은 표를 두 번 빼도 한 번)', () => {
  resetBusyBar();
  let calls = 0;
  const off = subscribeBusy(() => { calls += 1; });
  assert.equal(busyNow(), false);
  const a = holdBusy();
  const b = holdBusy();
  assert.equal(busyNow(), true);
  a();
  a();
  assert.equal(busyNow(), true, '하나가 끝나도 다른 읽기가 남아 있으면 그대로');
  b();
  assert.equal(busyNow(), false);
  assert.equal(calls, 4, '넣기 둘·빼기 둘만 알림(같은 표를 다시 빼면 알리지 않음)');
  off();
});

test('막대 자리: 위 막대가 있으면 막대, 없거나(따로 띄운 창) 모달·설정 화면 안이면 그 칸 안 ↻(예외 곳은 지금 표시 그대로)', () => {
  resetBusyBar();
  const plain = { closest: () => null };
  const inModal = { closest: (sel) => (sel.includes('[aria-modal="true"]') && sel.includes('.page') ? {} : null) };
  assert.equal(barHosted(), false);
  assert.equal(pullSpot(plain), 'here', '위 막대가 없는 창(따로 띄운 채널 창)');
  const drop = hostBar();
  assert.equal(pullSpot(plain), 'bar');
  assert.equal(pullSpot(inModal), 'here');
  drop();
  assert.equal(pullSpot(plain), 'here');
  resetBusyBar();
});

test('막대가 보이는 때: 300ms 안에 끝나면 안 보이고, 보이면 최소 500ms 남음(useShownWhile 그대로)', () => {
  assert.equal(SHOW_DELAY_MS, 300);
  assert.equal(SHOW_MIN_MS, 500);
  let s = shownWhile(SHOWN_IDLE, { active: true, now: 0 });
  assert.equal(s.shown, false);
  s = shownWhile(s, { active: true, now: 299 });
  assert.equal(s.shown, false);
  assert.equal(shownWhile(s, { active: false, now: 299 }).shown, false, '300ms 전에 끝나면 끝까지 안 보임');
  s = shownWhile(s, { active: true, now: 300 });
  assert.equal(s.shown, true);
  s = shownWhile(s, { active: false, now: 350 });
  assert.equal(s.shown, true, '보인 뒤 곧 끝나도 남아 있음');
  assert.equal(s.wakeAt, 800);
  assert.equal(shownWhile(s, { active: false, now: 800 }).shown, false);
});

test('loadShow: 칸 안 표시(당기는 동안 ↻·처음 뼈대·실패)와 막대(읽는 중)를 나눠 고름', () => {
  assert.deepEqual(loadShow({ hasData: false, busy: true }), { pane: 'skeleton', bar: true }, '처음 불러오기는 뼈대와 위 막대를 함께');
  assert.deepEqual(loadShow({ hasData: true, busy: true }), { pane: 'none', bar: true });
  assert.deepEqual(loadShow({ hasData: true, pulling: true, busy: true }), { pane: 'pull', bar: true });
  assert.deepEqual(loadShow({ hasData: true, busy: true, offline: true }), { pane: 'none', bar: false });
  assert.deepEqual(loadShow({ hasData: false, failed: true, busy: true }), { pane: 'error', bar: false });
  assert.deepEqual(loadShow({ hasData: true }), { pane: 'none', bar: false });
});

test('당기기: 당겨서 읽으면 칸 안 ↻ 하나이고 막대는 켜지 않음. 당기지 않고 읽으면(⌘R·띠) 막대(2026-12-28 소유자)', () => {
  const hook = read('src/lib/usePullRefresh.js');
  const view = read('src/components/PullRefresh.jsx');
  assert.match(hook, /const here = pulled \|\| !anchor \|\| pullSpot\(anchor\) === 'here';/);
  // 사람이 시킨 읽기: 막대는 바로(now), 화면 읽기에도 알림(announce)
  assert.match(hook, /useEffect\(\(\) => \(state === 'busy' && !here \? holdBusy\(\{ announce: true, now: true \}\) : undefined\), \[state, here\]\);/);
  assert.match(hook, /return \{ anchorRef: setAnchor, state, here, edge,/);
  assert.match(view, /const state = pull\.here === false \? 'idle' : pull\.state;/);
});

test('통합 검색창: 입력창 칸 안쪽 아래 가장자리에 막대 하나(좌우 18px 안쪽), 화면 읽기는 칸 밖 알림 한 줄', () => {
  const bar = read('src/components/TopBar.jsx');
  const shell = read('src/shell.css');
  assert.match(bar, /useEffect\(\(\) => hostBar\(\), \[\]\);/);
  assert.match(bar, /const busy = useShownWhile\(load\.busy, \{ delay: load\.now \? 0 : SHOW_DELAY_MS \}\);/);
  assert.match(bar, /<Kbd keys="⌘K" \/>\n\s+<span className=\{`load-bar tb-load\$\{busy \? ' on' : ''\}`\} aria-hidden="true" \/>\n\s+<\/button>/);
  assert.match(bar, /<span className="sr-only" role="status">\{load\.announce \? '새로고침하는 중' : ''\}<\/span>/);
  assert.match(shell, /^\.tb-cmd \{ position: relative; \}$/m);
  assert.match(shell, /^\.tb-cmd > \.tb-load \{ position: absolute; left: 18px; right: 18px; bottom: 0; \}$/m);
  assert.match(shell, /^\.palette > \.pal-load \{ flex: none; margin: -2px 18px 0; z-index: 2; \}$/m);
  // 목록 머리 아래 막대 자리는 위 막대가 없는 창(따로 띄운 창)만 써요
  assert.match(read('src/motion.css'), /\.solo-list > \.load-bar:not\(\.on\)::after \{ animation-play-state: paused; \}/);
});

test('목록 위 찾기 칸 없음: 에이전트·서비스 봇 목록에 찾기 칸·머리 막대·내용 읽는 글이 없고, 처음 불러오기는 뼈대 + 위 막대', () => {
  const home = read('src/components/Home.jsx');
  const bots = read('src/components/ServiceBots.jsx');
  const side = read('src/components/Sidebar.jsx');
  for (const src of [home, bots, side]) {
    assert.doesNotMatch(src, /ListFind|solo-find/);
  }
  for (const src of [bots, side]) assert.doesNotMatch(src, /className=\{`load-bar/);
  assert.doesNotMatch(home, /soloContentSearch|solo-row-hit|기록을 읽는 중/);
  // 실제로 읽는 동안만: 숨은 채 마운트된 목록(wanted 거짓)은 data 가 없어도 표를 올리지 않음(행동은 아래 렌더 시험)
  assert.match(home, /useBusyHold\(hosted && loadShow\(\{ hasData: !!data, busy: reading \|\| \(!data && wanted\) \}\)\.bar\);/);
  assert.match(side, /useBusyHold\(loadingRows\);/);
  assert.match(bots, /useBusyHold\(svc\.bots === null && !svc\.error\);/);
  assert.match(read('src/components/AiChat.jsx'), /useBusyHold\(holdBar && blank && !loaded\);/);
  assert.match(home, /loaded=\{log\.logLoaded && !!hist\} holdBar=\{visible\}/);
  assert.match(read('src/components/Room.jsx'), /useBusyHold\(!fail\);/);
});

test('이어 가기(/resume)·기존 작업 열기: ⌘K 를 에이전트 작업 범위 칩을 단 채로 엶', () => {
  const home = read('src/components/Home.jsx');
  const app = read('src/App.jsx');
  assert.match(home, /resume: \(\) => onFindTask\?\.\(\),/);
  assert.match(home, /onShowList=\{onFindTask \|\| showList\}/);
  assert.match(app, /onFindTask=\{\(\) => setOverlay\(\{ type: 'search', agentScope: true \}\)\}/);
  assert.match(app, /agentScope=\{!!overlay\.agentScope\}/);
  assert.match(app, /overlay\.agentScope \? 'agent' : 'global'/);
});

test('⌘K 범위 칩: 채널 칩과 같은 모양, × 와 빈 칸 Backspace 로 전체로 넓힘, 칩을 단 동안은 에이전트 작업만', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  assert.match(pal, /\{inAgents && <ScopeChip className="agent-scope" text="에이전트 작업" onWiden=\{widen\} \/>\}/);
  assert.match(pal, /\{inRoom && <ScopeChip text=\{roomScope\.title\} onWiden=\{widen\} \/>\}/);
  assert.match(pal, /const widen = \(\) => \{ setInRoom\(false\); setInAgents\(false\); input\.current\?\.focus\(\); \};/);
  assert.match(pal, /if \(e\.key === 'Backspace' && \(inRoom \|\| inAgents\) && !q\)/);
  assert.match(pal, /const searchable = !inAgents && \(!!text \|\| filtered\);/);
  assert.match(pal, /const global = !threadScope && !inRoom && !inAgents;/);
  assert.match(pal, /if \(threadScope \|\| inRoom \|\| inAgents \|\| filtered\) return \[\];/);
  assert.match(pal, /const bare = searchable && /, '찾는 중·받는 중·결과 없음은 메시지를 찾을 때만');
});

test('⌘K 묶음 차례: AI에게 묻기 → 채널 → 다이렉트 메시지 → 에이전트 작업 → 서비스 봇 → 메시지 → 할 수 있는 일, 고르면 그 작업(찾은 자리)·그 봇으로', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  // 이름의 앞부분이 맞는 묶음만 AI 줄 위로 올라와요(DM-53, 계산은 lib/paletteGroups.js leadGroup)
  assert.match(pal, /const order = \[\.\.\.\(lead \? \[lead\] : \[\]\), 'ask', \.\.\.led\.map\(\(g\) => g\.id\)\.filter\(\(id\) => id !== lead\)\];/);
  assert.match(pal, /leadGroup\(\[\n    \.\.\.roomGroups\.map\([^\n]*\n    \{ id: 'agent'/);
  const order = ["order.flatMap(itemsOf)", "type: 'bot'", "type: 'msg'", "type: 'act'"].map((s) => pal.indexOf(s));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), order.join(','));
  assert.match(pal, /else if \(it\.type === 'agent'\) onAgent\?\.\(it\.row, it\.hit \? \{ key: it\.row\.key, entryId: it\.hit\.entryId, query, n: Date\.now\(\) \} : null\);/);
  assert.match(pal, /else if \(it\.type === 'bot'\) onBot\?\.\(it\.b\.id\);/);
  // 같은 줄 문법: 제목만 맞으면 채널 줄처럼 한 줄 + 오른쪽 흐린 글, 내용으로 맞으면 메시지 줄처럼 두 줄(찾은 구절)
  assert.match(pal, /className=\{`palette-item\$\{hit \? ' two' : ''\}/);
  assert.match(pal, /<span className="palette-snippet">\{highlight\(hit\.snippet \|\| '', String\(query \|\| ''\)\.replace\(\/\\s\+\/g, ' '\)\)\}<\/span>/);
  assert.match(pal, /<span className="palette-face" aria-hidden="true"><SvcAvatar bot=\{b\} size=\{26\} \/><\/span>/);
  // 줄 아래 흐린 글은 '플랫폼 · 폴더 이름'(folderName 은 { name, path } 라 이름만)
  assert.match(pal, /const meta = \[agentNameOf\(historyAgent\(row\)\), folderName\(row\.cwd\)\.name\]\.filter\(Boolean\)\.join\(' · '\);/);
  // 결과 없음 줄은 어느 묶음에도 맞는 줄이 없을 때만
  assert.match(pal, /const bare = searchable && !\(rootId && prepared\?\.error\) && !hits\.length && !roomGroups\.length && !agentG\.hits\.length && !botG\.hits\.length && !toolG\.hits\.length && !failed/);
  const app = read('src/App.jsx');
  // 따로 띄운 창도 같은 ⌘K 로 작업을 찾고 열어요(행동은 lib/agentJump.js 시험)
  assert.match(app, /onAgent=\{\(row, jump\) => \{ close\(\); void openBoardAgent\(row, jump\); \}\}/);
  assert.match(app, /onBot=\{svc\.enabled && !config\.windowRoomId \? \(id\) => \{ close\(\); openSvc\(\{ botId: id, tab: 'home' \}\); \} : null\}/);
  assert.match(app, /showDesk: \(\) => setPopoutDesk\(true\), goHome, setKey: setSoloKey, jumps: homeJumps/);
});

test('에이전트 작업 묶음: 입력 전 최근 몇 개(보관 제외), 이름·폴더로 한 글자부터, 대화 내용으로 맞은 작업은 찾은 구절과 함께 이름으로 맞은 작업 뒤에, 넘치면 n개 더', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, name: i % 2 ? `결제 정리 ${i}` : `배포 ${i}`, cwd: '/w/shop', ai: 'claude', archived: i === 0 }));
  const idle = agentGroup(rows);
  assert.equal(idle.hits.length, PAL_AGENT_IDLE);
  assert.ok(idle.hits.every((h) => !h.row.archived && h.hit === null));
  const named = agentGroup(rows, { query: '결제' });
  assert.equal(named.hits.length, 6);
  const content = new Map([['k2', { entryId: 'e1', snippet: '…결제 금액이…' }]]);
  const mixed = agentGroup(rows, { query: '결제', contentHits: content });
  assert.deepEqual(mixed.hits.map((h) => h.row.key), ['k1', 'k3', 'k5', 'k7', 'k9', 'k11', 'k2'], '이름으로 맞은 줄이 먼저(목록 차례), 내용으로만 맞은 줄은 그 뒤');
  // 이름과 내용 둘 다 맞은 줄은 이름 쪽 차례에 두고 찾은 구절을 함께 들고 있어요. 넘치면 내용으로만 맞은 줄부터 'n개 더'로 빠져요.
  const both = agentGroup(rows, { query: '결제', contentHits: new Map([['k3', { entryId: 'e3', snippet: '…결제' }], ['k4', { entryId: 'e4', snippet: '…결제' }], ['k6', { entryId: 'e6', snippet: '…결제' }], ['k8', { entryId: 'e8', snippet: '…결제' }]]) });
  assert.deepEqual(both.hits.map((h) => h.row.key), ['k1', 'k3', 'k5', 'k7', 'k9', 'k11', 'k4', 'k6']);
  assert.equal(both.hits[1].hit.entryId, 'e3');
  assert.equal(both.extra, 1);
  assert.equal(mixed.hits.find((h) => h.row.key === 'k2').hit.entryId, 'e1');
  const many = agentGroup(rows, { query: 'shop' });
  assert.equal(many.hits.length, PAL_GROUP_MAX);
  assert.equal(many.extra, rows.length - PAL_GROUP_MAX);
});

test('서비스 봇 묶음: 찾는 말이 있을 때만, 이름·@핸들·초성으로', () => {
  const bots = [{ id: 1, name: 'CI 지킴이', handle: 'ci-guard' }, { id: 2, name: '릴리스 봇', handle: 'release' }];
  assert.deepEqual(botGroup(bots), { hits: [], extra: 0 });
  assert.deepEqual(botGroup(bots, { query: 'ㅈㅋ' }).hits.map((b) => b.id), [1]);
  assert.deepEqual(botGroup(bots, { query: '@release' }).hits.map((b) => b.id), [2]);
  assert.deepEqual(botGroup(bots, { query: '릴리' }).hits.map((b) => b.id), [2]);
  assert.deepEqual(botGroup(null, { query: '봇' }), { hits: [], extra: 0 });
});
