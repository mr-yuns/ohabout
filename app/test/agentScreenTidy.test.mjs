// 에이전트·작업·서비스 봇 화면 정리(WP3, U-041~U-062): 입구 하나, 손동작 새로고침, 같은 동작 목록, 같은 이름.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('새 작업 입구(U-042·U-043·U-061): 목록 위 주 단추는 ⌘⇧N, 빈 칸은 한 줄 안내, 탭 줄 단추는 닫은 탭 다시 열기만', () => {
  const home = src('src/components/Home.jsx');
  const desk = src('src/components/SessionDesk.jsx');
  assert.match(home, /<Kbd keys="⌘⇧N" \/>/);
  assert.doesNotMatch(home, /<kbd>⌘<\/kbd><kbd>N<\/kbd>/);
  // 에이전트가 하나도 없으면 띠·바닥 카드·[새 작업]을 숨기고 가운데 [에이전트 연결] 하나
  assert.match(home, /\{!noAgents && <div className="solo-new2"/);
  assert.match(home, /\{!noAgents && <AgentFoot onOpen=\{onSettings\} \/>\}/);
  assert.match(home, /check && !noAgents && CHAT_PLATFORM_IDS\.every/);
  assert.match(desk, /if \(noAgents\) return <>/);
  assert.match(desk, /<h2>아직 연결한 에이전트가 없어요<\/h2>/);
  assert.match(desk, /onClick=\{onConnect\}><Icon\.Plug size=\{14\} \/>에이전트 연결<\/button>/);
  // 빈 칸에는 새 작업 단추가 없고, 탭 줄 단추는 닫은 탭 다시 열기(⌘⇧T) 하나
  assert.doesNotMatch(desk, /onNewChat/);
  assert.match(desk, /<IconButton label="닫은 탭 다시 열기" shortcut="⌘⇧T" disabled=\{!desk\.canReopen\} onClick=\{\(\) => desk\.reopenClosed\(\)\}>/);
  // 빈 목록의 다음 행동: 에이전트가 있으면 [새 작업]
  assert.match(home, /<div className="side-empty solo-empty-next"><span>작업이 없어요\.<\/span><button type="button" className="btn sm primary" onClick=\{\(e\) => onNew\(e\.currentTarget\)\}>/);
});

test('에이전트로 거르기(U-044): 칩 메뉴에는 새 작업·작업만 보기가 없음(칩 누르기·격자로)', () => {
  const home = src('src/components/Home.jsx');
  const menu = home.slice(home.indexOf('function ChipMenu'), home.indexOf('export function SessionList'));
  assert.doesNotMatch(menu, /onNew|onOnly/);
  assert.match(menu, /띠에서 빼기/);
});

test('작업 선택 모드(U-045): Esc(어디서든)와 다른 화면으로 가면 끝, 오른쪽 빈 칸은 고른 수', () => {
  const home = src('src/components/Home.jsx');
  const desk = src('src/components/SessionDesk.jsx');
  assert.match(home, /useEscape\(\(\) => setPicking\(null\), !!picking\);/);
  assert.match(home, /useEffect\(\(\) => \{ if \(!onScreen \|\| !shown\) setPicking\(null\); \}, \[onScreen, shown\]\);/);
  assert.match(home, /<SessionList noAgents=\{noAgents\} onScreen=\{active\} onPickCount=\{setPickCount\}/);
  assert.match(desk, /if \(picked !== null\) return <>/);
  assert.match(desk, /<h2 aria-live="polite">선택한 작업/);
});

test('작업 메뉴의 안내 줄은 줄 상태와 같은 글(U-046)', async () => {
  const { sessionMenuItems } = await import('../src/lib/soloList.js');
  const target = { key: 'k', ai: 'claude', name: '주문 내역', has: true, busy: true };
  assert.deepEqual(sessionMenuItems(target, { working: true, wait: 'approval' }).notes, ['승인을 기다려요.']);
  assert.deepEqual(sessionMenuItems(target, { working: true, wait: 'question' }).notes, [`${(await import('../core/i18n/index.mjs')).t('solo.wait.question').replace(/[.]?$/, '.')}`]);
  assert.deepEqual(sessionMenuItems(target, { working: true }).notes, ['에이전트가 일하는 중이에요.']);
});
