// 한 작업 공간(lib/workspace.js): 채팅 책상과 에이전트 책상을 오른쪽 작업 공간에 함께 놓는 세 축(포커스·목록·보임)의 순수 함수와 저장값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LISTS, swapBox, DESK_MIN, DESK_MIN_H, WORK_PAIR_MIN, WORK_PAIR_MIN_H, canPair, coversDesks, deskForList, paneSideRule, sidePeekKept, sidePeekNext, startStillCurrent, workRatio, dragOwner, focusKind, hiddenDesk, hiddenSummary, initialWork, workDropZone, workReduce, workView } from '../src/lib/workspace.js';
import { isWorkspaceStorageKey, readWorkspace, savedWorkspace, workspaceStorageKey, writeWorkspace } from '../src/lib/workspaceStorage.js';
import { reduceWorkspace } from '../src/lib/useWorkspace.js';
import { sessionKeys } from '../src/lib/draftKey.js';

const memory = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), data };
};

test('홈과 서비스 봇 화면에서만 방이나 작업을 열 때 가려진 책상을 다시 보여요', () => {
  assert.deepEqual(LISTS.filter(coversDesks), ['home', 'svcbot', 'tools']);
  assert.equal(coversDesks(''), false);
});

test('처음 값은 홈 목록·채팅 책상 하나(기능을 끄는 스위치는 두지 않음: 되돌리는 길로 쓰지 않음)', () => {
  assert.doesNotMatch(readKoSource(new URL('../src/lib/workspace.js', import.meta.url), 'utf8'), /WORKSPACE_ENABLED/);
  assert.deepEqual(initialWork(), { list: 'home', show: 'chat', first: 'chat', dir: 'columns', ratio: 0.5 });
  assert.equal(focusKind('work'), 'agent');
  assert.equal(focusKind('chat'), 'chat');
});

test('workView 불변식: 포커스 종류는 늘 보이고, 둘 다 보이는 중 한쪽 탭이 0개면 다른 쪽 하나로 접힘', () => {
  const both = { ...initialWork(), show: 'both' };
  // 한 책상만 보이는 중: 포커스 종류가 숨어 있으면 그 종류가 보임(예: 알림으로 에이전트 대화로 감)
  assert.equal(workView({ work: { ...initialWork(), show: 'chat' }, focus: 'work', chatTabs: 1, agentTabs: 1 }).show, 'agent');
  assert.equal(workView({ work: { ...initialWork(), show: 'agent' }, focus: 'chat', chatTabs: 1, agentTabs: 1 }).show, 'chat');
  assert.equal(workView({ work: { ...initialWork(), show: 'agent' }, focus: 'work', chatTabs: 3, agentTabs: 1 }).show, 'agent');
  // 둘 다
  const v = workView({ work: both, focus: 'chat', chatTabs: 2, agentTabs: 1 });
  assert.deepEqual(v, { show: 'both', chat: true, agent: true, first: 'chat', dir: 'columns', ratio: 0.5 });
  assert.equal(workView({ work: both, focus: 'chat', chatTabs: 0, agentTabs: 1 }).show, 'agent');
  assert.equal(workView({ work: both, focus: 'work', chatTabs: 2, agentTabs: 0 }).show, 'chat');
  assert.equal(workView({ work: both, focus: 'work', chatTabs: 0, agentTabs: 0 }).show, 'agent');
  assert.equal(workView({ work: both, focus: 'chat', chatTabs: 0, agentTabs: 0 }).show, 'chat');
  // 좁은 창: 둘 다 보이는 중이어도 포커스 책상만(저장값은 그대로)
  assert.equal(workView({ work: both, focus: 'work', chatTabs: 2, agentTabs: 2, narrow: true }).show, 'agent');
  assert.equal(workView({ work: both, focus: 'chat', chatTabs: 2, agentTabs: 2, narrow: true }).show, 'chat');
  // 별도 창은 늘 포커스 책상 하나
  assert.equal(workView({ work: both, focus: 'chat', chatTabs: 2, agentTabs: 2, popout: true }).show, 'chat');
  assert.equal(workView({ work: both, focus: 'work', chatTabs: 2, agentTabs: 2, popout: true }).show, 'agent');
  // 손상된 자리·비율은 바로잡음
  const bad = workView({ work: { show: 'both', first: 'x', dir: 'diag', ratio: 9 }, focus: 'chat', chatTabs: 1, agentTabs: 1 });
  assert.deepEqual([bad.first, bad.dir, bad.ratio], ['chat', 'columns', 0.75]);
});

test('workReduce place 4방향: 놓은 쪽에 그 종류가 오고 방향은 좌우/상하', () => {
  const w = initialWork();
  assert.deepEqual(workReduce(w, { type: 'place', kind: 'chat', side: 'left' }), { ...w, show: 'both', first: 'chat', dir: 'columns' });
  assert.deepEqual(workReduce(w, { type: 'place', kind: 'chat', side: 'right' }), { ...w, show: 'both', first: 'agent', dir: 'columns' });
  assert.deepEqual(workReduce(w, { type: 'place', kind: 'agent', side: 'top' }), { ...w, show: 'both', first: 'agent', dir: 'rows' });
  assert.deepEqual(workReduce(w, { type: 'place', kind: 'agent', side: 'bottom' }), { ...w, show: 'both', first: 'chat', dir: 'rows' });
  const placed = workReduce(w, { type: 'place', kind: 'agent', side: 'right' });
  assert.equal(workReduce(placed, { type: 'place', kind: 'agent', side: 'right' }), placed); // 같으면 그대로
  assert.equal(workReduce(w, { type: 'place', kind: 'bot', side: 'left' }), w);
});

test('workReduce switch·focus·collapse·swap·orient·resize·list·reset', () => {
  const w = initialWork();
  const both = workReduce(w, { type: 'place', kind: 'agent', side: 'right' });
  // 바꿔 보기: 그 종류만(다른 책상은 숨음)
  assert.equal(workReduce(both, { type: 'switch', kind: 'agent' }).show, 'agent');
  assert.equal(workReduce(w, { type: 'switch', kind: 'chat' }), w);
  // 포커스: 숨은 종류면 바꿔 보기, 둘 다 보이면 그대로
  assert.equal(workReduce(w, { type: 'focus', kind: 'agent' }).show, 'agent');
  assert.equal(workReduce(both, { type: 'focus', kind: 'agent' }), both);
  // 접기: 둘 다 보이는 중에만, 다른 쪽이 남음
  assert.equal(workReduce(both, { type: 'collapse', kind: 'chat' }).show, 'agent');
  assert.equal(workReduce(both, { type: 'collapse', kind: 'agent' }).show, 'chat');
  assert.equal(workReduce(w, { type: 'collapse', kind: 'chat' }), w);
  // 자리 바꾸기·방향 바꾸기는 둘 다 보일 때만
  assert.equal(workReduce(both, { type: 'swap' }).first, 'agent');
  // 자리를 바꿔도 각 책상은 자기 너비(앞 책상 비율을 뒤집음)
  assert.equal(workReduce({ ...both, ratio: 0.3 }, { type: 'swap' }).ratio, 0.7);
  assert.equal(workReduce(w, { type: 'swap' }), w);
  assert.equal(workReduce(both, { type: 'orient' }).dir, 'rows');
  // 비율은 0.25~0.75
  assert.equal(workReduce(both, { type: 'resize', ratio: 0.1 }).ratio, 0.25);
  assert.equal(workReduce(both, { type: 'resize', ratio: 0.9 }).ratio, 0.75);
  assert.equal(workReduce(both, { type: 'resize', ratio: 0.5 }), both);
  // 목록은 보임과 따로
  const listed = workReduce(both, { type: 'list', list: 'agent' });
  assert.equal(listed.list, 'agent');
  assert.equal(listed.show, 'both');
  // 다섯 목록(홈·채널·다이렉트 메시지·에이전트·서비스 봇)만, 책상 종류(show·first)는 그대로. 알림 목록 화면은 없어요(r2, 알림은 종 판)
  for (const l of LISTS) assert.equal(workReduce(both, { type: 'list', list: l }).list, l);
  assert.deepEqual(LISTS, ['home', 'channel', 'dm', 'agent', 'svcbot', 'tools']);
  assert.equal(workReduce(both, { type: 'list', list: 'alerts' }), both);
  assert.equal(workReduce(both, { type: 'list', list: 'chat' }), both);
  assert.equal(workReduce(both, { type: 'list', kind: 'agent' }), both); // 옛 모양(kind)은 받지 않음
  assert.equal(workReduce(both, { type: 'list', list: 'home' }), both); // 같으면 그대로
  assert.equal(workReduce(both, { type: 'list', list: 'dm' }).show, 'both');
  assert.deepEqual(workReduce(listed, { type: 'reset' }), initialWork());
  assert.equal(workReduce(w, { type: 'nope' }), w);
});

test('dragOwner: 끄는 종류의 책상이 보이면 그 책상, 숨어 있으면 작업 공간', () => {
  const table = [
    [{ kind: 'chat', chatShown: true, agentShown: false }, 'chat'],
    [{ kind: 'chat', chatShown: true, agentShown: true }, 'chat'],
    [{ kind: 'chat', chatShown: false, agentShown: true }, 'work'],
    [{ kind: 'agent', chatShown: true, agentShown: false }, 'work'],
    [{ kind: 'agent', chatShown: true, agentShown: true }, 'agent'],
    [{ kind: 'agent', chatShown: false, agentShown: true }, 'agent'],
    [{ kind: 'other', chatShown: true, agentShown: true }, 'work'],
  ];
  for (const [input, want] of table) assert.equal(dragOwner(input), want, JSON.stringify(input));
});

test('workDropZone: 좌우 가장자리면 나란히, 가운데면 바꿔 보기, 밖이면 없음', () => {
  assert.equal(workDropZone(1000, 600, 10, 300), 'left');
  assert.equal(workDropZone(1000, 600, 990, 300), 'right');
  assert.equal(workDropZone(1000, 600, 500, 10, null, { columns: true, rows: false }), 'center'); // 상하를 둘 수 없으면 기둥 전체가 바꿔 보기
  assert.equal(workDropZone(1000, 600, 500, 300), 'center');
  assert.equal(workDropZone(300, 600, 150, 300), 'center'); // 좁아도 가운데가 남음
  assert.equal(workDropZone(1000, 600, -1, 300), null);
  assert.equal(workDropZone(1000, 600, 1000, 300), null);
  assert.equal(workDropZone(NaN, 600, 1, 1), null);
  // 본문 기준(옆 칸이 열려 오른쪽 가장자리가 넓음): 본문 오른쪽 1/3 + 옆 칸까지 나란히, 가운데 1/3 은 바꿔 보기
  assert.equal(workDropZone(1000, 600, 600, 300), 'center');
  assert.equal(workDropZone(1000, 600, 600, 300, { left: 220, right: 592 }), 'right');
  assert.equal(workDropZone(1000, 600, 300, 300, { left: 220, right: 592 }), 'center');
  assert.equal(workDropZone(1000, 600, 200, 300, { left: 220, right: 592 }), 'left');
  assert.equal(workDropZone(1000, 600, 380, 300, { left: 50, right: 900 }), 'center'); // 한쪽은 120~60%
  assert.equal(workDropZone(1000, 600, 100, 300, { left: 50, right: 900 }), 'left');
});

test('hiddenDesk: 한 책상만 보일 때 다른 책상에 탭이 있으면 그 수', () => {
  assert.deepEqual(hiddenDesk({ show: 'chat' }, { chat: 2, agent: 3 }), { kind: 'agent', count: 3 });
  assert.deepEqual(hiddenDesk({ show: 'agent' }, { chat: 2, agent: 3 }), { kind: 'chat', count: 2 });
  assert.equal(hiddenDesk({ show: 'chat' }, { chat: 2, agent: 0 }), null);
  assert.equal(hiddenDesk({ show: 'both' }, { chat: 2, agent: 3 }), null);
  assert.equal(hiddenDesk(null, {}), null);
});

test('저장: 계정마다 키, 손상된 값은 처음 값으로, 처음 값이면 지움, 로그아웃 때 지울 목록에 들어감', () => {
  const key = workspaceStorageKey('https://s', 7);
  assert.equal(key, 'workspace:v1:https%3A%2F%2Fs:7');
  assert.equal(workspaceStorageKey('', 7), '');
  assert.ok(isWorkspaceStorageKey(key));
  assert.deepEqual(sessionKeys([key, 'other']), [key]);
  assert.deepEqual(savedWorkspace(null), initialWork());
  assert.deepEqual(savedWorkspace([]), initialWork());
  assert.deepEqual(savedWorkspace({ list: 'x', show: 'all', first: 7, dir: 'diag', ratio: 'a' }), initialWork());
  // 상하 배치는 아직 없어 rows 는 columns 로 바로잡음
  assert.deepEqual(savedWorkspace({ list: 'agent', show: 'both', first: 'agent', dir: 'rows', ratio: 0.1 }), { list: 'agent', show: 'both', first: 'agent', dir: 'rows', ratio: 0.25 }); // 상하 배치도 저장·복원
  assert.equal(savedWorkspace({ dir: 'diagonal' }).dir, 'columns');
  // 옛 목록 값 'chat'(채팅 목록 하나이던 때)은 홈으로, 다섯 목록 값은 그대로(저장 키 버전은 v1 그대로)
  assert.equal(savedWorkspace({ list: 'chat' }).list, 'home');
  for (const l of ['home', 'channel', 'dm', 'agent']) assert.equal(savedWorkspace({ list: l }).list, l);
  assert.equal(savedWorkspace({ list: 'alerts' }).list, 'home', '예전에 저장한 알림 목록 화면은 홈으로');
  const store = memory();
  const saved = { ...initialWork(), list: 'agent', show: 'both', ratio: 0.4 };
  writeWorkspace(key, saved, store);
  assert.deepEqual(readWorkspace(key, store), saved);
  writeWorkspace(key, initialWork(), store);
  assert.equal(store.getItem(key), null);
  store.setItem(key, '{잘린');
  assert.deepEqual(readWorkspace(key, store), initialWork());
  assert.deepEqual(readWorkspace('', store), initialWork());
});

test('reduceWorkspace: 계정이 바뀌면 그 계정 값, 다른 계정의 동작은 무시', () => {
  const a = { key: 'a', work: initialWork() };
  const next = reduceWorkspace(a, { key: 'a', action: { type: 'list', list: 'agent' } });
  assert.equal(next.work.list, 'agent');
  assert.equal(reduceWorkspace(a, { key: 'b', action: { type: 'list', list: 'agent' } }), a);
  assert.equal(reduceWorkspace(a, { key: 'a', action: { type: 'list', list: 'home' } }), a);
  const scoped = { key: 'b', work: initialWork() };
  assert.equal(reduceWorkspace(a, { scopeChange: scoped }), scoped);
});

// ---------- 소스 확인: .app 바로 아래 자식의 자리·요소 종류(감싸거나 옮기면 에이전트 화면이 다시 만들어져 도는 터미널이 끝남)
const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('.app 바로 아래 자식 순서: 막대 → 채팅 목록 → 에이전트 목록 자리 → 채팅 책상 → 에이전트 책상 → 경계 → 옆 칸', () => {
  const app = src('src/App.jsx');
  const body = app.slice(app.lastIndexOf('    <div className={`app'), app.indexOf('{!deskSides && sidePanes}'));
  const marks = ['<ErrorBoundary where="rail"', '<ErrorBoundary where="sidebar"', 'className="sidebar list-slot"', '{withChatDesk(', '<div className="home-workarea"', '<WorkDivider', '<WorkDrop'];
  const at = marks.map((m) => body.indexOf(m));
  assert.ok(at.every((i) => i >= 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  // 에이전트 책상은 감싸지 않고 늘 같은 div, 숨길 때는 hidden 만
  assert.match(app, /\{\(homeWanted \|\| homeKept\.current\) && <div className="home-workarea" hidden=\{!\(agentShown \?\? homeShown\)\} inert=\{floating \|\| undefined\} data-drop-note="여기에는 에이전트 작업만 놓을 수 있어요">/);
  // 채팅 책상은 주 창에서 늘 같은 요소(ErrorBoundary > ChatDesk)로 그리고 hidden 으로만 숨김
  assert.match(app, /const withChatDesk = \(live\) => \(config\.windowRoomId \? live : \(\n\s+<ErrorBoundary where="chat-desk"/);
  assert.match(app, /<ChatDesk behind=\{floating\} strips=\{chatStrips\} spaceNameOf=\{[^}]*\}[^\n]*?online=\{connected \? online : null\} active=\{!!chatShown && !homeShown\} hidden=\{!view\.chat\}/);
  // 경계·놓을 자리 같은 새 요소는 조건부 자리로만
  assert.match(app, /\{view\.show === 'both' && <WorkDivider /);
});

test('포커스와 보임: 에이전트 책상은 포커스(active)일 때만 입력칸을 잡고, 책상을 누르면 포커스가 옮겨 감', () => {
  const sd = src('src/components/SessionDesk.jsx');
  assert.match(sd, /const focused = shown && desk\.active !== false && paneIndex === activePane;/);
  assert.match(sd, /onPointerDownCapture=\{activate\} onFocusCapture=\{activate\}/);
  const tw = src('src/components/TerminalWorkspace.jsx');
  assert.match(tw, /visible: shown, active: visible, activate: \(\) => onActivate\?\.\(\)/);
  const cd = src('src/components/ChatDesk.jsx');
  assert.match(cd, /const focused = active && pid === desk\.focus;/);
  // 두 끌기 훅은 같은 뿌리(.app)에 걸려도 자기 종류만 맡음
  assert.match(cd, /accepts: chatDrag/);
  assert.match(src('src/components/Home.jsx'), /accepts: agentDrag/);
  assert.match(src('src/lib/useSessionDrag.js'), /!latest\.current\.accepts\(source\)/);
  for (const [file, kind] of [['src/components/Sidebar.jsx', 'chat'], ['src/components/ChatDesk.jsx', 'chat'], ['src/components/Home.jsx', 'agent'], ['src/components/SessionDesk.jsx', 'agent']]) {
    assert.ok(src(file).includes(`data-drag-kind="${kind}"`), file);
  }
});

test('새 화면 글: 채널·다이렉트 메시지·에이전트 작업 명칭, 해요체, 금지 낱말 없음', () => {
  const hd = src('src/components/HiddenDesk.jsx');
  assert.match(hd, /chat: 'kindChat', agent: 'kindAgent'|KIND_NAME = tTable\('misc\.work'/);
  assert.match(readFileSync(new URL('../core/i18n/ko/misc.mjs', import.meta.url), 'utf8'), /kindChat: '채널·다이렉트 메시지'[\s\S]*kindAgent: '에이전트 작업'/);
  assert.match(readFileSync(new URL('../core/i18n/ko/misc.mjs', import.meta.url), 'utf8'), /placeChat: '채널·다이렉트 메시지를 옆에 놓기'[\s\S]*placeAgent: '에이전트 작업을 옆에 놓기'/); // 분할 메뉴: 채널·다이렉트 메시지를 · 에이전트 작업을 옆에 놓기
  // 숨은 책상 표시 메뉴(시안 nav.names): 머리에 숨은 것의 수·이름, 항목은 종류 없이
  assert.match(hd, />옆에 나란히 놓기</);
  assert.match(hd, />이쪽으로 바꿔 보기</);
  assert.match(hd, />채널과 에이전트 자리 바꾸기</);
  assert.doesNotMatch(src('src/components/WorkDivider.jsx'), /'[^'\n]*(DM|AI)[^'\n]*'/);
  // 말풍선: 숨은 방을 종류별로 셈
  assert.equal(hiddenSummary({ kind: 'chat', count: 3, rooms: [{ id: 1 }, { id: 2 }, { id: 3, dm: { name: '이동료' } }] }), '숨은 채널 2개 · 다이렉트 메시지 1개');
  assert.equal(hiddenSummary({ kind: 'chat', count: 1, rooms: [{ id: 3, dm: { name: '이동료' } }] }), '숨은 다이렉트 메시지 1개');
  assert.equal(hiddenSummary({ kind: 'agent', count: 2 }), '숨은 에이전트 작업 탭 2개');
});

test('작업 공간에 끌어 놓기: 숨은 종류의 목록 줄만 맡고, 가장자리는 나란히·가운데는 바꿔 보기', () => {
  const wd = src('src/components/WorkDrop.jsx');
  assert.match(wd, /if \(!swap && \(source\.dataset\.dragSource !== 'list' \|\| dragOwner\(\{ kind, chatShown: chat, agentShown: agent \}\) !== 'work'\)\) return;/);
  assert.match(wd, /const centerLabel = \(kind, dm\) => \(kind === 'chat' \? '이 채널로 바꿔 보기' : '이 작업으로 바꿔 보기'\);/);
  assert.match(wd, /centerLabel\(drag\.kind, drag\.source\.dataset\.dragDm\)/);
  // 실제 포인터 이벤트로만(끈 뒤 클릭 막기·Esc 로 그만두기)
  assert.match(wd, /window\.addEventListener\('pointermove', move\);/);
  assert.match(wd, /e\.key === 'Escape'/);
  const app = src('src/App.jsx');
  assert.match(app, /actWork\(zone === 'center' \? \{ type: 'switch', kind \} : \{ type: 'place', kind, side: zone \}\);/);
  // 둘 다 보일 때 다른 종류 책상 위: 놓을 수 없음을 알림
  const css = src('src/workspace-layout.css');
  // 글은 사전에서(책상의 data-drop-note), 흰 바탕에서도 보이게 점선 막 + 떠 있는 이름표, 파란색(놓을 자리 표시)은 쓰지 않음
  assert.match(css, /content: attr\(data-drop-note\);/);
  assert.doesNotMatch(css, /content: '여기에는/);
  const veil = css.slice(css.indexOf('> .chat-desk:not([hidden])::before {'), css.indexOf('> .chat-desk:not([hidden])::after {'));
  assert.match(veil, /border: 1\.5px dashed/);
  assert.doesNotMatch(veil, /--accent|--tray\)/);
  assert.match(src('src/components/ChatDesk.jsx'), /<section className="chat-desk" [^>]*data-drop-note="여기에는 채널과 다이렉트 메시지만 놓을 수 있어요"/);
  assert.match(app, /<div className="home-workarea" [^>]*data-drop-note="여기에는 에이전트 작업만 놓을 수 있어요"/);
});

test('나란히 보는 채널과 에이전트: 한쪽 탭을 다른 쪽 위에 놓으면 자리를 바꾸고, 각 책상은 자기 너비를 지켜요', () => {
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const agent = rect(100, 40, 600, 700), chat = rect(700, 40, 400, 700);
  assert.deepEqual(swapBox(agent, chat, 900, 300), { left: 500, top: 40, width: 592, height: 692 }, '왼쪽 것은 오른쪽 끝으로');
  assert.deepEqual(swapBox(chat, agent, 200, 300), { left: 100, top: 40, width: 392, height: 692 }, '오른쪽 것은 왼쪽 끝으로');
  for (const [x, y] of [[200, 300], [900, 20], [1100, 300]]) assert.equal(swapBox(agent, chat, x, y), null, '자기 쪽이나 바깥은 그 책상의 분할·탭 옮기기만');
  const up = rect(312, 62, 1128, 469), down = rect(312, 523, 1128, 477); // 실제 앱에서 잰 값(아래 책상이 8 겹침)
  assert.deepEqual(swapBox(up, down, 800, 700), { left: 312, top: 523, width: 1120, height: 469 }, '위의 것은 아래 자리로');
  assert.deepEqual(swapBox(down, up, 800, 200), { left: 312, top: 62, width: 1120, height: 461 }, '아래 것은 위 자리로');
  assert.match(src('src/components/WorkDrop.jsx'), /const swap = source\.dataset\.dragSource === 'tab' && chat && agent;/, '목록 줄은 자리를 바꾸지 않음');
  // Esc: 등록 차례와 상관없이 그 탭의 책상이 그만두며 알려요
  assert.match(src('src/lib/useSessionDrag.js'), /finish\(\);\n\s+root\.dispatchEvent\(new Event\('session-drag-cancel'\)\);/);
  assert.match(src('src/components/WorkDrop.jsx'), /root\.addEventListener\('session-drag-cancel', finish\);/);
  assert.match(src('src/App.jsx'), /if \(zone === 'swap'\) \{ actWork\(\{ type: 'swap' \}\); return; \}/);
  const css = src('src/workspace-layout.css');
  assert.equal([...css.matchAll(/\.app\.session-dragging:not\(\.work-swapping\)\[data-drag-kind=/g)].length, 4, '탭을 끌 때는 놓을 수 없다는 글이 없음');
});

test('두 목록 머리는 같은 부품(ListHead): 같은 자리·같은 정렬과 보기 단추, 바꿀 때 글자만 겹쳐 흐리고 아래 내용만 올라옴', () => {
  const head = src('src/components/ListHead.jsx');
  assert.match(head, /<div className="sidebar-top drag list-head">/);
  assert.match(head, /<span className="side-top-btn">\{children\}<\/span>/);
  const side = src('src/components/Sidebar.jsx');
  const home = src('src/components/Home.jsx');
  // 홈·채널·다이렉트 메시지·알림은 한 요소(Sidebar)가 목록 이름(list)을 kind 로 씀: 다섯 목록 모두 머리·찾기 칸이 제자리, 글자만 흐림
  assert.match(side, /useListSwap\(list, headTitle, '검색'\)/);
  assert.match(home, /useListSwap\('agent', '에이전트', '', shown\)/); // 목록 위 찾기 칸 없음(2026-12-21)
  assert.match(home, /<IconButton label="정렬과 보기" aria-haspopup="menu" aria-expanded=\{expanded\} active=\{expanded\} onClick=\{\(e\) => toggle\(e\.currentTarget\)\}><Icon\.Sort2 size=\{15\} \/><\/IconButton>/);
  const swap = src('src/lib/listSwap.js');
  assert.match(swap, /prev\.kind !== kind && performance\.now\(\) - prev\.at < SWAP_MS && !reduced\(\)/);
  // 같은 요소에서 kind 가 바뀌면 남길 글자는 그려졌던 값(shown)에서: 정리 함수 뒤에 도는 효과가 shown 을 새 글자로
  assert.match(swap, /last = \{ kind, \.\.\.shown\.current, at: performance\.now\(\) \}/);
  assert.match(swap, /useLayoutEffect\(\(\) => \{ shown\.current = \{ title, find \}; \}\);/);
  const css = src('src/workspace-layout.css');
  assert.match(css, /animation: list-rise var\(--dur\)/);
  assert.match(css, /@keyframes list-rise \{ from \{ opacity: 0; transform: translateY\(5px\); \} \}/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.list-swap-old/);
  // 머리 아래 내용만 움직임(머리는 그대로, 찾기 칸·머리 막대는 없앰)
  assert.match(css, /list-swap-in > :not\(\.list-head, \.load-bar, \.split-handle, \.solo-actions, \.side-jumps, \.solo-list-foot\)/);
});

test('workRatio: 두 책상 모두 최소 너비(368)보다 좁아지지 않게(저장값은 그대로), 두 책상 최소 합보다 좁은 창은 한쪽만', () => {
  assert.equal(DESK_MIN, 368);
  assert.ok(WORK_PAIR_MIN >= DESK_MIN * 2);
  assert.equal(workRatio(0.5, 1000), 0.5);
  assert.equal(workRatio(0.25, 1000), 368 / 1000); // 1000 의 25% = 250 < 368 → 368
  assert.equal(workRatio(0.75, 1000), 1 - 368 / 1000);
  assert.equal(workRatio(0.25, 2000), 0.25);
  assert.equal(workRatio(0.3, 600), 0.5); // 둘 다 최소를 못 채우면 반반
  assert.equal(workRatio(0.4, NaN), 0.4);
});

// ---------- 코드 검토 반영
import { sessionMenuItems } from '../src/lib/soloList.js';
import { readKoSource } from './koSource.mjs';
import { roomActions } from '../src/lib/roomActions.js';

test('검토 1·M1: 숨은 에이전트 책상에서 시작하면 탭을 실제로 열 때만 책상을 보이게(취소·실패하면 화면 그대로)', () => {
  const home = src('src/components/Home.jsx');
  const start = home.slice(home.indexOf('async function startPlatform'), home.indexOf('function startTerminal'));
  // 기다리기(폴더 고르기) 전에는 화면을 바꾸지 않고, 여는 곳마다 바로 앞에서 show()
  assert.doesNotMatch(start.slice(0, start.indexOf('await homeStartFolder')).replace(/show\(\); desk\.openNew\(ai\); return;/, ''), /^\s+(desk\.activate\?\.\(\)|show\(\));$/m);
  assert.equal((start.match(/show\(\);\s*(?:if \(!carry\) )?desk\.open(Chat|New)\(/g) || []).length, 5);
  // 터미널·이어 열기는 열린 뒤 TerminalWorkspace 가 onHome 으로 보이게 하므로 미리 보이게 하지 않음
  const term = home.slice(home.indexOf('function startTerminal'), home.indexOf('async function newChat'));
  assert.doesNotMatch(term, /desk\.activate/);
  assert.doesNotMatch(home.slice(home.indexOf("} else if (id === 'open') {"), home.indexOf("} else if (id === 'open') {") + 200), /desk\.activate/);
  assert.match(src('src/components/TerminalWorkspace.jsx'), /dispatch\(\{ type: 'open', tab: liveTab, pane: destination, replaceBlank \}\);\n\s+\}\n\s+onHome\(\);/);
  // 가져오기는 가져온 뒤(onOpen)에만
  assert.match(home, /desk\.activate\?\.\(\); desk\.openChat\(key\); focusDeskInput\(\); load\(\); \}\} \/>\}/);
});

test('startStillCurrent: 숨어 있던 책상에서 시작하면 칸을 따지지 않고, 보이던 책상이면 같은 칸일 때만', () => {
  assert.equal(startStillCurrent({ sameRequest: true, wasHidden: true, visible: false, samePane: false }), true);
  assert.equal(startStillCurrent({ sameRequest: true, wasHidden: false, visible: true, samePane: true }), true);
  assert.equal(startStillCurrent({ sameRequest: true, wasHidden: false, visible: true, samePane: false }), false);
  assert.equal(startStillCurrent({ sameRequest: true, wasHidden: false, visible: false, samePane: true }), false);
  assert.equal(startStillCurrent({ sameRequest: false, wasHidden: true, quick: true }), false); // 다른 시작이 뒤에 눌림
  assert.equal(startStillCurrent({ sameRequest: true, quick: true }), true);
  // M-2: 숨은 책상에서 시작했는데 그 사이 사용자가 책상을 띄워 다른 칸·탭으로 옮김 → 열지 않음, 같은 칸 그대로면 엶
  assert.equal(startStillCurrent({ sameRequest: true, wasHidden: true, visible: true, samePane: false }), false);
  assert.equal(startStillCurrent({ sameRequest: true, wasHidden: true, visible: true, samePane: true }), true);
  const home = src('src/components/Home.jsx');
  assert.match(home, /const quiet = \(\) => \{ const at = document\.activeElement; return wasHidden && !liveDesk\.current\.visible && !!at\?\.closest\?\.\('\.chat-desk'\)/); // 채팅에 쓰는 중이면 포커스를 빼앗지 않음
  assert.match(home, /if \(key && root\.current\) \{ load\(\); onToast\('에이전트 목록에 새 작업을 만들었어요\.'\); \}/); // L-2
});

test('검토 2: 작업 공간에 놓은 에이전트 줄은 연 뒤(홈 폴더 확인 통과)에만 자리를 바꿈', () => {
  const app = src('src/App.jsx');
  assert.match(app, /else Promise\.resolve\(homeOpenRef\.current\?\.\(id\)\)\.then\(\(ok\) => \{ if \(ok\) place\(\); \}\);/);
  assert.match(app, /if \(kind === 'chat'\) \{ place\(\); openRoom\(Number\(id\)\); \}/);
  const home = src('src/components/Home.jsx');
  assert.match(home, /try \{ await window\.room\.soloAllowHome\(r\.key\); load\(\); \} catch \(e\) \{ if \(e\.code !== 'cancelled'\) onToast\(e\.message, null, 'error'\); return false; \}/);
});

test('검토 3·4·9·12: 좁은 창 미리보기, 나란히 중 스레드 유지, 복원 먼저, 목록 축으로 움직임', () => {
  const app = src('src/App.jsx');
  assert.match(app, /const chatBeside = !config\.windowRoomId && !!user && !chatShown && view\.chat;/);
  assert.match(app, /if \(!workBothRef\.current\) \{\n\s+setFocus\(null\);\n\s+setThread\(null\);/);
  assert.ok(app.indexOf('workRestored.current = true; setMainView') < app.indexOf('// 불변식 지키기'));
  assert.match(app, /if \(workRestored\.current\) \{ workRestored\.current = false; return; \}/);
  assert.match(app, /homeShownBefore\.current = config\.windowRoomId \? !!homeShown : list === 'agent' \|\| coversDesks\(list\);/);
  assert.match(app, /const sidePanes = !config\.windowRoomId && mainView !== 'chat' \? null : \(/);
});

test('검토 5: 목록 줄 메뉴의 옆에 나란히 열기(방에 묶인·보관한 에이전트 대화는 없음)', () => {
  const ids = (t, beside) => sessionMenuItems({ key: 'solo:claude:s1', ai: 'claude', has: true, ...t }, { resume: { ok: true }, beside }).items.filter((x) => !x.sep).map((x) => x.id);
  assert.equal(ids({}, true)[0], 'beside');
  assert.ok(!ids({}, false).includes('beside'));
  assert.ok(!ids({ archived: true }, true).includes('beside'));
  assert.ok(!ids({ channel: { roomId: 3 } }, true).includes('beside'));
  const room = { id: 4, joined: true, memberCount: 2 };
  assert.ok(roomActions(room, { id: 1 }, { beside: true }).some((x) => x.id === 'beside' && x.label === 'chat.roomMenu.beside'));
  assert.ok(!roomActions(room, { id: 1 }, { beside: true, platform: 'phone' }).some((x) => x.id === 'beside'), '폰에는 없음');
  assert.ok(!roomActions({ ...room, archived: true }, { id: 1 }, { beside: true }).some((x) => x.id === 'beside'), '보관한 채널은 없음');
  assert.match(src('src/App.jsx'), /if \(type === 'beside'\) \{ actWork\(\{ type: 'place', kind: 'chat', side: placeSide \}\); return openRoom\(id\); \}/);
  assert.match(src('src/components/Home.jsx'), /if \(id === 'beside'\) \{ if \(await openRow\(key\)\) work\?\.place\('agent'\); return; \}/);
});

test('검토 7·8·13: 빈 책상에도 숨은 쪽 표시, 겹쳐 연 목록은 고른 줄(없으면 첫 줄)에 포커스, 에이전트 목록 자리는 늘 그림', () => {
  assert.match(src('src/components/ChatDesk.jsx'), /\{blank && pid === leaves\[leaves\.length - 1\] && work\?\.hidden && <div className="hidden-desk-float"><HiddenDesk work=\{work\} own="chat" \/><\/div>\}/);
  assert.match(src('src/components/Home.jsx'), /const list = document\.querySelector\('\.app > \.list-slot \.solo-list'\) \|\| root\.current\?\.querySelector\('\.solo-list'\);/);
  assert.match(src('src/workspace-layout.css'), /\.app > \.sidebar\.list-slot:is\(:empty, \[hidden\]\) \{ display: none; \}/);
});

test('나란히 놓인 좁은 책상: 본문 360·옆 칸 260 이 들어가면 나란히(줄이지 않음, 옆 칸이 본문을 가리지 않음), 그보다 좁을 때만 겹쳐 띄우거나 그리지 않음', async () => {
  const { computeLayout, AI_MIN, CHAT_MIN, THREAD_MIN, PANE_SIDE_MIN, CHAT_COMPACT_MIN } = await import('../src/lib/layout.js');
  // 한 책상만 보일 때(예전 규칙): 좁아도 함께 줄여 나란히
  assert.equal(computeLayout({ width: 530, sidebar: 0, ai: true }).aiMode, 'dock');
  // 나란히 놓인 책상·나뉜 칸(2026-12 사용자 지적: 240·180 으로 눌려 단추가 넘치고 말풍선이 한 낱말씩 줄바꿈): 본문·옆 칸 모두 제 최소 이상으로만 나란히.
  // 넘기는 너비는 카드 안 너비(칸 여백 8·카드 테두리 2 를 뺌, paneArea). 칸이 이보다 좁아지지 않게 하는 것은 칸 최소 너비(chatPaneMin)의 몫
  for (const w of [CHAT_MIN + PANE_SIDE_MIN, 628, CHAT_MIN + AI_MIN - 1, CHAT_MIN + AI_MIN, 900]) {
    const pane = computeLayout({ width: w, sidebar: 0, ai: true, squeeze: false, overWidth: 1200 });
    assert.equal(pane.aiMode, 'dock', `${w}: 나란히`);
    assert.ok(pane.chatWidth >= CHAT_MIN && pane.aiWidth >= PANE_SIDE_MIN, `${w}: ${pane.chatWidth}|${pane.aiWidth}`);
    assert.equal(pane.aiMin, PANE_SIDE_MIN);
  }
  assert.ok(CHAT_COMPACT_MIN < CHAT_MIN);
  // 그보다 좁으면(창이 모자라 칸이 최소를 지키지 못함) 겹쳐 띄움, 그 자리도 없으면 그리지 않음
  assert.equal(computeLayout({ width: CHAT_MIN + PANE_SIDE_MIN - 1, sidebar: 0, ai: true, squeeze: false }).aiMode, 'overlay');
  assert.equal(computeLayout({ width: 530, sidebar: 0, ai: true, squeeze: false }).aiMode, 'overlay');
  assert.equal(computeLayout({ width: 300, sidebar: 0, ai: true, squeeze: false }).aiMode, null);
  const o = computeLayout({ width: 400, sidebar: 0, ai: true, squeeze: false });
  assert.ok(o.aiWidth >= AI_MIN, `겹쳐 뜬 옆 칸도 최소 너비 이상: ${o.aiWidth}`);
  assert.equal(computeLayout({ width: 400, sidebar: 0, thread: true, squeeze: false }).threadMode, 'overlay');
  assert.ok(computeLayout({ width: 400, sidebar: 0, thread: true, squeeze: false }).threadWidth >= THREAD_MIN);
  assert.equal(computeLayout({ width: 300, sidebar: 0, thread: true, squeeze: false }).threadMode, null);
  // 미리보기 칸은 나란히 놓을 자리가 있을 때만 옆 칸, 머리 줄은 실제 대화와 같은 부품
  const app = src('src/App.jsx');
  assert.match(app, /\{sideShown && \(layout\.aiMode \|\| !paneRule\) && \(/);
  assert.match(src('src/components/Room.jsx'), /export function RoomHeader\(\{ preview = false,/);
  // 입력칸도 실제 대화와 같은 부품(ComposerShell, 높이를 따로 맞추던 점선 상자는 없음)
  assert.match(src('src/components/ChatPreview.jsx'), /<ComposerShell draftKey=\{draftKey\}/);
});

test('M2·M3·L1: 칸이 좁아도 책상 기준으로 겹쳐 띄우고, 잠깐 연 옆 칸은 넓어지거나 스레드를 열면 닫힘', async () => {
  const { computeLayout, AI_MIN, THREAD_MIN } = await import('../src/lib/layout.js');
  // 나란히 놓인 채팅 책상(520)을 칸으로 나눠 칸이 250: 칸만으로는 자리가 없지만 책상 기준으로 겹쳐 띄움
  assert.equal(computeLayout({ width: 250, sidebar: 0, ai: true, squeeze: false }).aiMode, null);
  const over = computeLayout({ width: 250, sidebar: 0, ai: true, squeeze: false, overWidth: 520 });
  assert.equal(over.aiMode, 'overlay');
  assert.ok(over.aiWidth >= AI_MIN && over.aiWidth <= 520 - 32);
  const th = computeLayout({ width: 250, sidebar: 0, thread: true, squeeze: false, overWidth: 520 });
  assert.equal(th.threadMode, 'overlay');
  assert.ok(th.threadWidth >= THREAD_MIN);
  // 잠깐 연 옆 칸을 둘지
  const peek = { roomId: 7, tab: 'ai' };
  const base = { roomId: 7, focusChat: true, narrow: true, both: true, thread: null };
  assert.equal(sidePeekKept(peek, base, base), true);
  assert.equal(sidePeekKept(peek, base, { ...base, roomId: 8 }), false); // 다른 방으로 옮긴 순간
  assert.equal(sidePeekKept(peek, base, { ...base, focusChat: false }), false); // 에이전트 책상으로
  assert.equal(sidePeekKept(peek, base, { ...base, narrow: false }), false); // 넓어져 나란히 놓을 자리가 생김
  assert.equal(sidePeekKept(peek, base, { ...base, both: false }), false); // 한 책상만
  assert.equal(sidePeekKept(peek, base, { ...base, thread: 7 }), false); // 그 방에서 스레드를 엶
  assert.equal(sidePeekKept(null, base, base), false);
  // M-1 재현: 칸을 옮긴 직후 첫 그리기는 바뀌기 전 값(앞 방·넓은 칸·에이전트 포커스·앞 방의 스레드)이라 닫으면 안 됨
  const before = { roomId: 3, focusChat: false, narrow: false, both: true, thread: 3 };
  assert.equal(sidePeekKept(peek, before, before), true); // (a)(b)(c) 아직 아무것도 안 바뀜
  assert.equal(sidePeekKept(peek, before, { ...before, roomId: 7 }), true); // 방이 그 칸의 방으로 바뀜
  assert.equal(sidePeekKept(peek, { ...before, roomId: 7 }, { ...before, roomId: 7, narrow: true, focusChat: true }), true); // 너비를 재 좁음이 됨·포커스가 채팅으로
  assert.equal(sidePeekKept(peek, { ...base, thread: 3 }, { ...base, thread: 3 }), true); // 앞 방에 열려 있던 스레드는 상관없음
  assert.equal(sidePeekKept(peek, null, base), true); // 처음 그리기
  // 네 번째 검토 2: 좁지 않은 것이 확정되면(같은 옆 칸이 한 번 그려졌고 그 방이 직전·지금 모두 지금 방, 직전·지금 모두 좁지 않음) 닫음
  const wide = { ...base, narrow: false, peek };
  assert.equal(sidePeekKept(peek, { ...wide, peek: null }, wide), true); // 막 만든 첫 그리기(너비를 아직 안 잼)
  assert.equal(sidePeekKept(peek, wide, wide), false); // 한 번 더 그렸는데도 좁지 않음 → 닫음
  assert.equal(sidePeekKept(peek, { ...wide, roomId: 3 }, wide), true); // 방이 막 바뀐 그리기(새 칸 너비를 아직 안 잼)
  assert.equal(sidePeekKept(peek, { ...base, peek }, { ...base, peek }), true); // 좁으면 그대로
  // S2A-83: 이 작업 공간으로 에이전트 작업을 막 가져와 그 작업의 칸이 닫히면, 넓어진 채널 칸에 작업 공간을 이어서 나란히 열어요
  const merged = { ...base, narrow: false, both: false };
  const stay = { ...peek, stay: true };
  assert.deepEqual([sidePeekKept(stay, base, merged), sidePeekNext(stay, merged)], [false, 'ai']);
  assert.equal(sidePeekNext(peek, merged), null); // 가져온 것이 아니면 전처럼 닫기만
  for (const now of [{ ...merged, roomId: 8 }, { ...merged, focusChat: false }, { ...merged, thread: 7 }, { ...base, thread: 7 }]) assert.equal(sidePeekNext(stay, now), null);
  const app = src('src/App.jsx');
  assert.match(app, /const peekNow = \{ roomId: currentId, focusChat: mainView === 'chat', narrow: sideNarrow, both: paneRule, thread: thread\?\.roomId \?\? null, peek: sidePeek \};\n  if \(sidePeek && !sidePeekKept\(sidePeek, peekPrev\.current, peekNow\)\) \{\n    setSidePeek\(null\);[\s\S]{0,260}\n  \}\n  peekPrev\.current = peekNow;/);
  assert.match(app, /setSidePeek\(\{ roomId: id, tab \}\);\n      setMainView\('chat'\);/);
  // 미리보기 단추 눌림은 옆 칸을 실제로 그릴 때만
  assert.match(app, /const previewSides = \(id, width = 0\) => \(width > 0 && sideFitsPane\(width\) \? sidesOf\(id\) : \{ ai: false, info: false \}\);/);
  assert.match(src('src/components/ChatDesk.jsx'), /const sides = sidesOf\(pane\.active, width\);/);
  // 칸보다 넓게 겹쳐 뜬 옆 칸은 그 칸을 이웃 칸 위로 올리고 잘리지 않게
  assert.match(src('src/workspace-layout.css'), /\.chat-desk \.desk-canvas > \.chat-pane:has\(> \.pane\.float\) \{ z-index: 25; overflow: visible; \}/);
  // 파일·이미지 미리보기 창은 가운데
  assert.match(src('src/shell.css'), /\.overlay:not\(\.confirm\):not\(\.top\):not\(\.center\):not\(:has\(> \.modal\.preview, > \.modal\.image\)\)/);
});

test('터미널 탭 머리 줄: 대화형과 같은 틀(solo-head·room-heading·room-tool-group)이 터미널 바깥·위 형제로, [대화형으로 보기]가 [터미널로 보기] 자리에', () => {
  const sd = src('src/components/SessionDesk.jsx');
  assert.match(sd, /tab\.kind === 'terminal' \? <>\{termHead\(tab\)\}<Suspense /); // 터미널(TerminalView)의 부모·key 는 그대로
  assert.match(sd, /<header className="solo-head drag">\s*<div className="room-heading solo-heading">/);
  assert.match(sd, /<div className="room-tool-group">\s*\{chatKey && <IconButton label="대화형으로 보기"/);
  assert.doesNotMatch(sd, /session-desk-toolbar[\s\S]{0,4000}backToChat && <IconButton label="대화형으로 보기"/); // 탭 줄에서는 뺌
  const css = src('src/shell.css');
  assert.match(css, /\.solo-body :is\(\.solo-chat, \.desk-view\) > \.solo-head \{ height: var\(--head-h\)/);
  assert.match(css, /\.desk-view\.term-pane:not\(\[hidden\]\) \{ display: flex; flex-direction: column; \}/);
});

test('스레드 칸 닫기 단추는 작업 공간·채팅 정보 칸 닫기와 같은 자리(칸 안쪽 위·오른쪽)', () => {
  assert.match(src('src/shell.css'), /\.pane-thread > \.thread-panel > \.panel-head \{ padding-top: 1px; padding-right: 8px; \}/);
  assert.match(src('src/shell.css'), /\.pane > :is\(\.side-tabs-close, \.tip-wrap:has\(> \.side-tabs-close\)\) \{ position: absolute; top: 6px; right: 8px;/);
});

test('에이전트 쪽(Home)은 한 번 그린 뒤 숨겨 둔 채 남김: 탭 0개에서 채팅 목록으로 갔다 와도 목록 스크롤·고른 줄 그대로', () => {
  const app = src('src/App.jsx');
  assert.match(app, /const homeWanted = homeShown \|\| desk\.tabs\.length > 0 \|\| list === 'agent' \|\| agentShown;\n  if \(homeWanted\) homeKept\.current = true;/);
  assert.match(app, /\{\(homeWanted \|\| homeKept\.current\) && <div className="home-workarea"/);
  const home = src('src/components/Home.jsx');
  assert.match(home, /if \(!h\) continue;/); // 숨은 동안 0 높이는 버림
  assert.match(home, /const sync = \(\) => \{ if \(!el\.clientWidth\) return;/); // 숨은 동안(폭 0) 잰 높이를 버리지 않음 → 돌아와도 스크롤이 3.5px 밀리지 않음
});

test('상하 배치: 다섯 자리(가운데 기둥 위 30%·아래 30%·가운데 40%), 둘 수 없는 방향의 자리는 없음', () => {
  const W = 1200, H = 900;
  assert.equal(workDropZone(W, H, 100, 450), 'left');
  assert.equal(workDropZone(W, H, 1150, 450), 'right');
  assert.equal(workDropZone(W, H, 600, 100), 'top');
  assert.equal(workDropZone(W, H, 600, 269), 'top'); // 30% = 270 앞
  assert.equal(workDropZone(W, H, 600, 271), 'center');
  assert.equal(workDropZone(W, H, 600, 629), 'center');
  assert.equal(workDropZone(W, H, 600, 631), 'bottom');
  assert.equal(workDropZone(W, H, 600, 450), 'center');
  // 좌우를 둘 수 없으면 너비 전체가 가운데 기둥
  assert.equal(workDropZone(W, H, 100, 100, null, { columns: false, rows: true }), 'top');
  assert.equal(workDropZone(W, H, 100, 450, null, { columns: false, rows: true }), 'center');
  // 둘 다 못 두면 바꿔 보기만
  assert.equal(workDropZone(W, H, 100, 100, null, { columns: false, rows: false }), 'center');
  // 놓으면 방향과 순서가 함께
  const w = { ...initialWork(), show: 'agent' };
  assert.deepEqual(workReduce(w, { type: 'place', kind: 'chat', side: 'top' }), { ...w, show: 'both', first: 'chat', dir: 'rows' });
  assert.deepEqual(workReduce(w, { type: 'place', kind: 'chat', side: 'bottom' }), { ...w, show: 'both', first: 'agent', dir: 'rows' });
  // 방향 바꾸기·자리 바꾸기(상하에서도 위아래를 바꿈)
  const both = workReduce(w, { type: 'place', kind: 'chat', side: 'right' });
  assert.equal(workReduce(both, { type: 'orient' }).dir, 'rows');
  assert.equal(workReduce(workReduce(both, { type: 'orient' }), { type: 'orient' }).dir, 'columns');
  const rows = { ...both, dir: 'rows', ratio: 0.3 };
  assert.deepEqual(workReduce(rows, { type: 'swap' }), { ...rows, first: 'chat', ratio: 0.7 });
  // workView 는 저장된 방향을 그대로
  assert.equal(workView({ work: rows, focus: 'chat', chatTabs: 1, agentTabs: 1 }).dir, 'rows');
});

test('상하 배치 최소 크기: 책상 높이 400(본문 서너 줄), 두 책상 800, 그릴 때 비율을 최소 아래로 내리지 않음', () => {
  assert.equal(DESK_MIN_H, 400);
  assert.equal(WORK_PAIR_MIN_H, 800);
  assert.equal(canPair('rows', 1000, 860), true);
  assert.equal(canPair('rows', 1000, 700), false); // 창 1100×700: 상하는 못 둠
  assert.equal(canPair('columns', 1000, 700), true);
  assert.equal(canPair('columns', 700, 1000), false);
  assert.equal(canPair('rows', 300, 1000), false); // 한 책상 최소 너비도 필요
  assert.equal(workRatio(0.25, 860, DESK_MIN_H), 400 / 860); // 860 의 25% = 215 < 400 → 400
  assert.equal(workRatio(0.75, 1000, DESK_MIN_H), 0.6);
  assert.equal(workRatio(0.5, 1000, DESK_MIN_H), 0.5);
  // 방향을 바꾸면 같은 비율을 새 방향의 길이·최소로 다시 맞춤(좌우 0.25 → 상하에서는 400 아래로 안 내려감)
  assert.ok(workRatio(0.25, 900, DESK_MIN_H) * 900 >= 400);
});

test('상하 배치 연결: .app 을 grid 로(요소를 감싸지 않음), 경계는 가로선·↑↓·row-resize, 메뉴에 방향 바꾸기', () => {
  const css = src('src/workspace-layout.css');
  assert.match(css, /\.app\.work-both\.work-rows \{ display: grid; grid-template-columns: auto auto minmax\(0, 1fr\); grid-template-rows: var\(--work-rows\); \}/);
  assert.match(css, /\.app\.work-rows\.first-chat > \.home-workarea, \.app\.work-rows\.first-agent > \.chat-desk \{ grid-row: 3; margin-top: calc\(-1 \* var\(--gap-card, 8px\)\); \}/);
  assert.match(css, /cursor: row-resize;/);
  const app = src('src/App.jsx');
  assert.match(app, /work-both first-\$\{view\.first\}\$\{view\.dir === 'rows' \? ' work-rows' : ''\}/);
  assert.match(app, /<WorkDivider dir=\{view\.dir\}/);
  assert.match(app, /allow=\{\{ columns: pairCols, rows: pairRows \}\}/);
  const div = src('src/components/WorkDivider.jsx');
  assert.match(div, /aria-orientation=\{rows \? 'horizontal' : 'vertical'\}/);
  assert.match(div, /\{ ArrowUp: -0\.04, ArrowDown: 0\.04 \}/);
  const hd = src('src/components/HiddenDesk.jsx');
  assert.match(hd, /\{turn === 'rows' \? '위아래로 놓기' : '좌우로 놓기'\}/);
  const wd = src('src/components/WorkDrop.jsx');
  assert.match(wd, /SIDE_KEY = \{ left: 'misc\.work\.sideLeft'/);
  assert.match(readFileSync(new URL('../core/i18n/ko/misc.mjs', import.meta.url), 'utf8'), /sideTop: '위에 나란히 놓기'[\s\S]*sideBottom: '아래에 나란히 놓기'/);
  assert.match(wd, /p\.dataset\.labelAt = drag\.y > rect\.top \+ rect\.height \/ 2 \? 'top' : 'bottom';/);
});

test('옆 칸 칸 기준: 두 책상이 함께 보이거나 채팅 책상이 칸으로 나뉘어도 본문 360·옆 칸 260 을 지켜 나란히, 칸 최소 너비 아래에서만 겹쳐 띄우기', async () => {
  assert.equal(paneSideRule({ both: true }), true);
  assert.equal(paneSideRule({ chatPanes: 2 }), true);
  assert.equal(paneSideRule({ chatPanes: 3 }), true);
  assert.equal(paneSideRule({ chatPanes: 1 }), false); // 칸을 나누지 않은 한 책상: 예전처럼 함께 줄임
  assert.equal(paneSideRule({ both: true, chatPanes: 2, popout: true }), false); // 별도 창: 예전 그대로
  const { computeLayout } = await import('../src/lib/layout.js');
  // 재현: 한 책상을 두 칸으로 나눠 칸이 373 → 예전 규칙은 옆 칸을 133 으로 눌러 나란히, 칸 기준은 책상 너비로 겹쳐 띄움
  const old = computeLayout({ width: 373, sidebar: 0, ai: true, aiWidth: 372, squeeze: true });
  assert.equal(old.aiMode, 'dock'); assert.ok(old.aiWidth < 320);
  const fixed = computeLayout({ width: 373, sidebar: 0, ai: true, aiWidth: 372, squeeze: false, overWidth: 1048 });
  assert.equal(fixed.aiMode, 'overlay'); assert.ok(fixed.aiWidth >= 320);
  // 칸 기준: 나란히 놓인 옆 칸은 260·스레드는 320 아래가 아니고 본문은 360 아래가 아님, 겹쳐 뜨는 것은 카드 안 620(칸 630, chatPaneMin) 아래에서만
  for (let w = 200; w <= 1600; w += 7) {
    for (const thread of [false, true]) {
      const l = computeLayout({ width: w, sidebar: 0, ai: true, thread, aiWidth: 372, squeeze: false, overWidth: Math.max(w, 900) });
      if (l.aiMode === 'overlay') assert.ok(l.aiWidth >= 320, `겹쳐 뜬 옆 칸 ${w} ${thread} ${l.aiWidth}`);
      if (l.aiMode === 'dock') assert.ok(l.aiWidth >= 260 && l.chatWidth >= 360, `나란히 놓인 옆 칸 ${w} ${thread} ${l.chatWidth}|${l.aiWidth}`);
      if (l.threadMode === 'dock') assert.ok(l.threadWidth >= 320 && l.chatWidth >= 360, `나란히 놓인 스레드 ${w} ${l.chatWidth}|${l.threadWidth}`);
      if (l.threadMode === 'overlay') assert.ok(l.threadWidth >= 320, `겹쳐 뜬 스레드 ${w} ${l.threadWidth}`);
      if ((l.aiMode === 'overlay' || l.threadMode === 'overlay') && !(thread && l.threadMode === 'dock')) assert.ok(w < (thread ? 680 : 620), `겹쳐 뜨는 것은 칸 최소 너비 아래에서만: ${w}`);
    }
  }
  const app = src('src/App.jsx');
  assert.match(app, /const paneRule = paneSideRule\(\{ both: view\.show === 'both', chatPanes: view\.chat \? chatLeaves\(chatDesk\)\.length : 1, popout: !!config\.windowRoomId \}\);/);
  assert.match(app, /squeeze: !paneRule, overWidth: paneRule \? chatDeskW : 0/);
  assert.match(app, /const sideNarrow = paneRule && computeLayout\(/);
});

test('네 번째 검토: 겹쳐 뜨는 칸은 하나(옆 칸을 잠깐 열면 겹쳐 뜨는 스레드는 닫음), 상하는 실제 영역 높이, grid 자리는 모든 자식, (선택) 간격 6px', () => {
  const app = src('src/App.jsx');
  assert.match(app, /const dropOverlayThread = \(roomId, width\) => \{\n\s*if \(computeLayout\(\{ width, sidebar: 0, thread: true, squeeze: false \}\)\.threadMode !== 'dock'\) setThread/);
  assert.match(app, /if \(tab\) dropOverlayThread\(roomId, sideWRef\.current\);/);
  assert.match(app, /dropOverlayThread\(id, width\);\n\s*const tab = defaultSideTab\([^\n]*\n\s*setRoomTab\(id, tab\);[^\n]*\n\s*setSidePeek\(\{ roomId: id/);
  assert.match(app, /const workH = appH \|\| innerH - TOP_H;/);
  assert.match(app, /view\.dir === 'rows' \? \[workH, \.\.\.rowMins\(workH, deskMins\[a\], deskMins\[b\]\)\]/);
  const css = src('src/workspace-layout.css');
  assert.match(css, /\.app\.work-rows > \* \{ grid-column: 2; grid-row: 1 \/ -1; min-height: 0; \}\n\.app\.work-rows > :is\(\.rail, \.rail-error\) \{ grid-column: 1; \}/);
  // MSP-14: 막대는 차례가 아니라 이름으로 첫 칸(맨 앞 자식은 위 막대), 창 위에 고정된 위 막대는 격자 자리에서 빼요(넣으면 --top-h 만큼 내려와 탭을 가려요)
  assert.doesNotMatch(css, /work-rows > :first-child/);
  assert.match(css, /\.app\.work-rows > \.topbar \{ grid-area: auto; \}/);
  assert.match(app, /<ErrorBoundary where="rail" className="sidebar-error rail-error"><Rail /);
  assert.match(src('src/components/Rail.jsx'), /<nav className="rail drag"/);
  assert.match(src('src/components/TopBar.jsx'), /<header className="topbar drag"/);
  assert.match(src('src/shell.css'), /\.topbar \{ position: absolute; top: 0;/);
  assert.match(src('src/shell.css'), /\.label-line \{ display: flex; align-items: center; gap: 6px; \}/);
  assert.match(src('src/components/ReportForm.jsx'), /<span className="label-line">추가 설명\{' '\}<span className="optional">\(선택\)<\/span><\/span>/);
  assert.match(src('src/components/Home.jsx'), /if \(key && root\.current\) \{ load\(\); onToast\('에이전트 목록에 새 작업을 만들었어요/); // 다른 요청이 대신해도 알림
});

test('마무리: 미리보기 입력칸은 실제 입력칸과 같은 부품이라 접히는 너비도 같음. 칸을 나누지 않은 한 책상·별도 창은 예전 규칙(함께 줄이기)', () => {
  assert.doesNotMatch(src('src/shell.css'), /preview-dock|chat-preview-composer/);
  // r3: 입력칸 도구는 늘 아이콘이라(글 단추 없음) 너비에 따라 글을 접는 468px 규칙이 없어요
  assert.doesNotMatch(src('src/styles.css'), /@container composer \(max-width: 468px\)/);
  const app = src('src/App.jsx');
  assert.doesNotMatch(app, /foldRoom/); // 다섯 번째 검토: 한 책상까지 넓힌 결정은 거둠(깜빡임·스레드 나란히 회귀)
  assert.match(app, /squeeze: !paneRule, overWidth: paneRule \? chatDeskW : 0/);
});

test('다섯 번째 검토: 잠깐 연 칸도 연 시각, 미리보기 아래 상자는 실제 칸과 같은 조건', async () => {
  const { panesToClose } = await import('../src/lib/layout.js');
  // M2: 스레드가 나란히 놓인 칸(690)에서 잠깐 연 옆 칸의 시각을 적으면 오래된 스레드부터 닫히고 옆 칸은 남음
  assert.deepEqual(panesToClose({ width: 690, sidebar: 0, open: { thread: true, ai: true }, openedAt: { thread: 100, ai: 200 } }), ['thread']);
  assert.deepEqual(panesToClose({ width: 690, sidebar: 0, open: { thread: true, ai: true }, openedAt: { thread: 100, ai: 0 } }), ['ai']); // 적지 않으면(예전) 방금 연 칸이 닫혔음
  // 목록이 펴진 상태·별도 창 1000 의 경계값: 예전 규칙(함께 줄이기)과 그대로
  const { computeLayout } = await import('../src/lib/layout.js');
  const popout = computeLayout({ width: 1000, sidebar: 0, ai: true, thread: true, aiWidth: 372 });
  assert.equal(popout.aiMode, 'dock'); assert.equal(popout.threadMode, 'dock');
  for (let win = 960; win <= 1100; win += 2) {
    const l = computeLayout({ width: win - 48 - 264, sidebar: 0, thread: true, aiWidth: 372 });
    assert.equal(l.threadMode, 'dock', `${win}`);
  }
  const preview = src('src/components/ChatPreview.jsx');
  assert.match(preview, /const canPost = !!me && !room\.archived && !room\.dmUnavailable; \/\/ Room\.jsx 와 같은 조건/);
  assert.match(preview, /\{canPost && <ComposerShell /);
  const app = src('src/App.jsx');
  assert.match(app, /const workWidth = winW - \(RAIL_W \+ \(sideClosed \? 0 : sideColW\)\);/);
  assert.match(src('src/workspace-layout.css'), /\.app\.work-rows > :is\(\.pane-scrim, \.pane, \.sr-only\) \{ grid-column: 1 \/ -1; grid-row: 1 \/ -1; \}/);
});

test('여섯 번째 검토: 알림 띠는 정확히 한 곳, 잠깐 연 칸은 닫을 칸 계산에서 뺌, 에이전트 띠는 책상에 한 번', async () => {
  const { stripPlace, panesForClosing } = await import('../src/lib/workspace.js');
  // 띠는 room 아니면 desk 하나(두 곳에 그리는 조합이 없음): Room 이 보이는 경우만 room
  for (const roomOpen of [false, true]) for (const popout of [false, true]) for (const chatFocus of [false, true]) for (const chatShown of [false, true]) {
    const at = stripPlace({ roomOpen, popout, chatFocus, chatShown });
    assert.ok(at === 'room' || at === 'desk');
    if (at === 'room') assert.ok(roomOpen && (popout || (chatFocus && chatShown)));
  }
  assert.equal(stripPlace({ roomOpen: true, chatFocus: false, chatShown: true }), 'desk'); // 두 책상·에이전트 포커스(채팅 칸은 미리보기)
  assert.equal(stripPlace({ roomOpen: false, chatFocus: true, chatShown: true }), 'desk'); // 열린 채팅 없음
  assert.equal(stripPlace({ roomOpen: true, popout: true }), 'room');
  // 닫을 칸: 잠깐 연 칸은 빼서 나란히 놓인 스레드가 닫히지 않음
  const { panesToClose } = await import('../src/lib/layout.js');
  const open = panesForClosing({ thread: true, side: true, peek: true });
  assert.deepEqual(open, { thread: true, ai: false });
  assert.deepEqual(panesToClose({ width: 690, sidebar: 0, open, openedAt: { thread: 100, ai: 200 } }), []); // 스레드 그대로
  assert.deepEqual(panesForClosing({ thread: true, side: true, peek: false }), { thread: true, ai: true });
  const sd = src('src/components/SessionDesk.jsx');
  // 2026-12-15: 연결 띠는 책상 안에 두지 않고 앱 맨 위 안내 띠 하나(AppNotice)
  assert.doesNotMatch(sd, /\{strip\}|stripTab|stripHere/);
  assert.doesNotMatch(src('src/home.css'), /\.home\.solo > \.conn-strip/);
  assert.doesNotMatch(src('src/shell.css'), /\.conn-strip/);
  assert.match(src('src/App.jsx'), /open: panesForClosing\(\{ thread: !!openThreadNow, side: sideShown, peek: !!peekTab \}\)/);
});

test('일곱 번째 검토: 띠 자리 조합표, peek 유무로 스레드 같음, 칸 기준 닫을 칸에 여백, 열리는 순간만 시각', async () => {
  const { stripPlace } = await import('../src/lib/workspace.js');
  // 입력 → 기대 자리(손으로 적은 표)
  const table = [
    [{ roomOpen: true, chatFocus: true, chatShown: true, deskShown: false }, 'room'], // 채팅만, 열린 채팅
    [{ roomOpen: true, chatFocus: true, chatShown: true, deskShown: true }, 'room'], // 두 책상, 채팅 포커스
    [{ roomOpen: true, chatFocus: false, chatShown: true, deskShown: true }, 'desk'], // 두 책상, 에이전트 포커스(채팅 칸은 미리보기)
    [{ roomOpen: false, chatFocus: false, chatShown: false, deskShown: true }, 'desk'], // 에이전트만
    [{ roomOpen: false, chatFocus: true, chatShown: true, deskShown: false }, 'chat'], // 채팅만, 열린 채팅 없음·뼈대(새 경우)
    [{ roomOpen: false, popout: true, deskShown: false }, 'chat'], // 별도 창 불러오는 중(새 경우)
    [{ roomOpen: true, popout: true, deskShown: false }, 'room'], // 별도 창 채팅
    [{ roomOpen: false, popout: true, deskShown: true }, 'desk'], // 별도 창 에이전트 화면
  ];
  for (const [input, want] of table) assert.equal(stripPlace(input), want, JSON.stringify(input));
  const { computeLayout, panesToClose } = await import('../src/lib/layout.js');
  // 잠깐 연 옆 칸(겹쳐 뜸) 유무로 스레드 너비·모드가 같음(칸 기준 squeeze false)
  for (let w = 600; w <= 1100; w += 3) {
    const a = computeLayout({ width: w, sidebar: 0, thread: true, aiWidth: 360, squeeze: false, overWidth: 1100 });
    const b = computeLayout({ width: w, sidebar: 0, thread: true, ai: true, aiWidth: 360, squeeze: false, overWidth: 1100 });
    if (b.aiMode === 'overlay') { assert.equal(b.threadMode, a.threadMode, `${w}`); assert.equal(b.threadWidth, a.threadWidth, `${w}`); }
  }
  // 칸 기준: 나란히 놓을 자리(여백 24 포함)가 없으면 닫을 칸이 정해짐(1000~1023 에서 겹쳐 뜨지 않게), 한 책상(gaps 0)은 예전 그대로
  for (let w = 1000; w <= 1023; w++) {
    assert.deepEqual(panesToClose({ width: w, sidebar: 0, open: { thread: true, ai: true }, openedAt: { thread: 1, ai: 2 }, gaps: 24 }), ['thread'], `${w}`);
    assert.deepEqual(panesToClose({ width: w, sidebar: 0, open: { thread: true, ai: true }, openedAt: { thread: 1, ai: 2 } }), [], `${w}`);
  }
  const app = src('src/App.jsx');
  assert.match(app, /closePanesRef\.current = wide && fit\.level > 0 \? \{ width: sideW, sidebar: 0, open: panesForClosing\(\{ thread: !!openThreadNow, side: sideShown, peek: !!peekTab \}\) \} : null;/); // sideW 가 카드 안 너비라 여백을 따로 더하지 않음
  assert.match(app, /const layoutBase = \{ width: sideW, sidebar: 0, thread: !!openThreadNow && sideShown, squeeze: !paneRule, overWidth: paneRule \? chatDeskW : 0 \};/);
  assert.match(src('src/components/ChatPreview.jsx'), /\n\s*\{room\.dmUnavailable && <p className="hint" role="status">/); // 보관 안내와 함께도
});

test('여덟 번째 검토: 뼈대는 늘 같은 틀, 빈 칸에도 띠, 실제로 보이는 에이전트 쪽, 빈 상태는 넘치지 않게, 컨테이너 한 곳', async () => {
  const { stripPlace } = await import('../src/lib/workspace.js');
  // (b) 두 책상 저장값·에이전트 탭 0개·포커스 work: 에이전트 쪽이 실제로 안 보이면 desk 가 아님
  assert.equal(stripPlace({ roomOpen: false, chatFocus: false, chatShown: true, deskShown: false }), 'chat');
  const app = src('src/App.jsx');
  assert.match(app, /return <div className="skel-host">\{skel\}\{chatStrips\}<\/div>; \/\/ 띠 유무와 상관없이 같은 틀/);
  assert.match(app, /deskShown: !!\(agentShown \?\? homeShown\) \}\);/);
  assert.match(app, /const resizeAi = \(w\) => \{ const next = clampAiWidth\(w, \{ width, sidebar: 0, squeeze: !paneRule \}\);/);
  // 띠는 책상에 포커스가 없어도(에이전트 쪽 포커스) 포커스 칸에 그려요: 어디에도 안 보이는 경우가 없게
  assert.match(src('src/components/ChatDesk.jsx'), /<div className="desk-empty chat-blank">\n\s*\{pid === desk\.focus && strips\}/);
  assert.match(src('src/components/ChatDesk.jsx'), /\{pid === desk\.focus && strips\}\n(\s*\{\/\*[^\n]*\*\/\}\n)?\s*<Empty icon=\{<Icon\.Chat size=\{22\} \/>\}/); // 가운데 빈 화면은 Empty 하나
  // 별도 창: 불러오는 뼈대(.skel-host)도 불러온 뒤(.main)와 같은 카드 테두리
  assert.match(src('src/shell.css'), /\.app\.popout > :is\(\.main, \.skel-host\) \{ border-radius: var\(--r-in\); overflow: hidden; \}/); // 테두리는 창 안쪽 카드 틀(.app.popout::after)이 그려 뼈대와 불러온 뒤가 같음
  assert.match(src('src/styles.css'), /\.ai-log \{ container: ai-transcript \/ size;/);
  const shell = src('src/shell.css');
  assert.doesNotMatch(shell, /\.ai-log \{ container:/); // 한 곳에서만
  assert.doesNotMatch(shell, /\.ai-log-inner:has\(> \.empty\) \{ min-height: 100%; \}/);
  assert.match(shell, /\.ai-log-inner:has\(> \.empty\) \{ flex: 1 0 auto; \}/);
});

test('WorkDrop zoneAt: 탭 줄이 있는 칸은 display: contents 인 .chat-pane-main 대신 .chat-pane-body 로 본문 가장자리를 재요', () => {
  const shell = src('src/shell.css');
  assert.match(shell, /\.chat-pane > \.chat-pane-main:has\(> \.chat-tabbar\) \{ display: contents; \}/);
  const drop = src('src/components/WorkDrop.jsx');
  const m = drop.match(/querySelectorAll\('([^']*)'\)\]\.map\(\(m\) => m\.getBoundingClientRect/);
  assert.ok(m, '본문 상자를 찾는 선택자');
  const parts = m[1].split(/,\s*(?![^(]*\))/); // 괄호 안 쉼표는 나누지 않음
  assert.ok(parts.includes('.chat-pane-body'));
  assert.ok(parts.includes('.chat-pane-main:not(:has(> .chat-tabbar))')); // 탭 줄이 없는 빈 칸
  assert.ok(!parts.includes('.chat-pane-main'));
});

test('비어 있던 책상에 첫 탭이 생기면 보이던 다른 책상(탭 있음)을 숨기지 않고 나란히(자리가 없으면 예전처럼 바꿔 보기)', () => {
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const emptyWhileHidden = useRef\(\{ chat: false, agent: false \}\);/);
  assert.match(app, /if \(wasEmpty && counts\[kind\] && work\.show === other && canBeside\) actWork\(\{ type: 'place', kind, side: placeSide \}\);/);
  assert.match(app, /if \(wasEmpty && !counts\[kind\] && work\.show === other && canBeside\) pairSoon\.current = \{ kind, until: Date\.now\(\) \+ 2000 \};/);
  assert.match(app, /else if \(counts\[kind\] && work\.show === kind && canBeside\) \{ pairSoon\.current = null; actWork\(\{ type: 'place', kind, side: placeSide \}\); \}/);
});

test('deskForList: 구역마다 빈 책상 종류(MX-001 채널 구역에 에이전트 빈 화면이 뜨지 않게)', () => {
  assert.equal(deskForList('channel'), 'chat');
  assert.equal(deskForList('dm'), 'chat');
  assert.equal(deskForList('alerts'), null);
  assert.equal(deskForList('agent'), 'work');
  assert.equal(deskForList('home'), null);
  assert.equal(deskForList('svcbot'), null);
});
