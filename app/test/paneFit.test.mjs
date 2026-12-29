// 나눈 칸의 최소 높이(MSP-04)와 더 나눌 수 없을 때(MSP-05): 칸이 글 한 줄도 안 보이게 낮아지거나 화면 밖으로 밀리지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadAllLocales, setLocale, t } from '../core/i18n/index.mjs';
import { chatActionFits, chatDesk, chatGeometry, chatMinsOf, initialChatDesk } from '../src/lib/chatDesk.js';
import { chatPaneMin } from '../src/lib/layout.js';
import { deskFits, deskGeometry, PANE_LOW, PANE_LOW_MIN, splitThatFits } from '../src/lib/sessionGeometry.js';
import { sessionDesk } from '../src/lib/sessionDesk.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const act = (s, type, x = {}) => chatDesk(s, { type, ...x });
const minsOf = (s) => chatMinsOf(s, () => chatPaneMin(), chatPaneMin());
const rows = (n) => { let s = act(initialChatDesk(), 'open', { room: 1 }); for (let i = 2; i <= n; i++) s = act(s, 'drop', { room: i, target: { pane: i - 2, zone: 'bottom' } }); return s; };
const heights = (s, h, x = {}) => { const g = chatGeometry(s, 900, h, { ...minsOf(s), ...x }); return { h: g.panes.map((p) => p.height), all: g.height }; };

test('위아래로 나눈 칸은 넉넉하면 320, 모자라면 272 까지(그 아래로는 화면이 넘쳐 굴림)', () => {
  assert.equal(PANE_LOW, 320);
  assert.equal(PANE_LOW_MIN, 272);
  // 1280×800 의 채팅 책상(738): 두 줄은 반씩, 이미 세 줄이던 배치는 272 씩(예전 220 은 글 자리 56 → 0)
  assert.ok(Math.min(...heights(rows(2), 738).h) >= 368);
  assert.deepEqual(heights(rows(3), 738), { h: [273, 272, 272].map((_, i) => heights(rows(3), 738).h[i]), all: 3 * 272 + 2 });
  assert.ok(Math.min(...heights(rows(3), 738).h) >= 272);
  // 1440×900(838)은 세 줄, 가장 작은 창 640(570)은 두 줄이 화면 안에 들어감
  assert.equal(heights(rows(3), 838).all, 838);
  assert.equal(heights(rows(2), 570).all, 570);
  // 나눔선은 넉넉한 화면에서 320 아래로 못 내림
  assert.ok(Math.min(...heights(rows(2), 738, { resize: { path: '', ratio: 0.9 } }).h) >= 320);
  // 에이전트 책상도 같은 계산
  let desk = { tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 };
  desk = sessionDesk(desk, { type: 'open', tab: { id: 'a', kind: 'chat' } });
  desk = sessionDesk(sessionDesk(desk, { type: 'split', direction: 'rows' }), { type: 'split', direction: 'rows' });
  // 탭 줄이 칸 밖(칸들 위에 하나)이라 45 낮아요: 1280×800(684)은 세 줄, 가장 작은 창(524)은 두 줄이 화면 안
  assert.equal(deskGeometry(desk, 900, 684).height, 684);
  assert.ok(Math.min(...deskGeometry(desk, 900, 684).panes.map((p) => p.height)) >= 227);
  assert.equal(deskGeometry(desk, 900, 600).height, 3 * 227 + 2);
});

test('나누기 판단: 그 방향으로 들어가면 그대로, 좌우가 모자라면 위아래, 둘 다 안 되면 나누지 않음', () => {
  const plan = (s, direction, w, h) => splitThatFits(direction, (d) => { const next = act(s, 'split', { direction: d }); return deskFits(chatGeometry(next, w, h, minsOf(next)), w, h) === chatActionFits(s, { type: 'split', direction: d }, w, h, minsOf) && deskFits(chatGeometry(next, w, h, minsOf(next)), w, h); });
  const one = act(initialChatDesk(), 'open', { room: 1 });
  assert.equal(plan(one, 'columns', 958, 738), 'columns');
  const two = act(one, 'split', { direction: 'columns' });
  assert.equal(plan(two, 'columns', 1128, 838), 'columns'); // 1440: 세 칸까지
  assert.equal(plan(two, 'columns', 958, 738), 'rows'); // 1280: 셋째는 위아래로
  const three = act(two, 'split', { direction: 'rows' });
  assert.equal(plan(three, 'columns', 958, 738), null); // 네 번째 자리는 없음(이 칸은 이미 위아래로 나뉨)
  assert.equal(plan(three, 'rows', 958, 738), null);
  assert.equal(plan(three, 'rows', 958, 838), 'rows');
});

test('화면 연결: 단축키·메뉴·끌기·전환 창이 같은 판단을 쓰고, 더 못 나누면 까닭을 알림(한국어·영어)', async () => {
  const app = src('src/App.jsx');
  const split = app.slice(app.indexOf('function splitChat('), app.indexOf('function runChat('));
  assert.match(split, /const most = mostOf\('chat', box\.clientWidth, box\.clientHeight\);/); // 창을 넓히거나 목록을 접으면 들어가는 것까지
  assert.match(split, /chatActionFits\(chatDesk, \{ \.\.\.action, direction: d \}, most\.width, most\.height, chatMinsFor\)/);
  assert.match(split, /notify\(tNow\('misc\.drag\.full'\), null, 'warning'\)/);
  assert.match(app, /onListDrop=\{\(room, target\) => \{ splitChat\(\{ type: 'drop', room, target \}\);/);
  const agent = src('src/components/TerminalWorkspace.jsx');
  assert.match(agent, /splitThatFits\(/);
  assert.match(agent, /onToast\(t\('misc\.drag\.full'\), null, 'warning'\)/);
  assert.equal(agent.match(/dispatch\(\{ type: 'split'/g).length, 1); // 단축키와 메뉴가 같은 함수
  for (const f of ['ChatDesk', 'SessionDesk']) assert.match(src(`src/components/${f}.jsx`), /data-low=\{[^}]*< (?:DESK_)?PANE_LOW\)? \|\| undefined\}/, f);
  // 낮은 칸 모양: 여백·높이만 줄이고 숨기는 것은 좁고 낮은 칸의 봇 칩 이름뿐(말풍선·읽기 프로그램에는 남음)
  const css = src('src/shell.css');
  assert.match(css, /:is\(\.chat-pane, \.desk-view\)\[data-low\] \{ --head-h: 44px; --cmp-bottom: 8px; \}/);
  assert.match(src('src/chatFidelity.css'), /\.dock \{ max-width: none; margin: 0; padding: 0 16px var\(--cmp-bottom\); \}/);
  // 빈 칸 안내의 장식 아이콘만 빼요(제목·설명·단추는 그대로)
  assert.deepEqual([...css.matchAll(/([^\n{}]*\[data-low\][^{]*)\{[^}]*display: none/g)].map((m) => m[1].trim()), ['.chat-pane[data-low] .desk-empty .empty-icon']);
  await loadAllLocales();
  for (const [lang, text] of [['ko', '창이 좁아 더 나눌 수 없어요.'], ['en', "There isn't enough room to split further."]]) { setLocale(lang); assert.equal(t('misc.drag.full'), text); }
  setLocale('ko');
});
