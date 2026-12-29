// 플랫폼 거르기 칩의 작업 수(2026-12-15 소유자 결정): 고른 칩만 넓어지며 수를 보여요(전체 170 · [아이콘] 42). Mac 에이전트 목록과 폰 에이전트 탭이 같은 규칙.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { platformCounts, filterSessions } from '../src/lib/soloList.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const rows = [
  { key: 'a', ai: 'claude', name: '결제 화면 고치기' },
  { key: 'b', ai: 'codex', name: '결제 테스트' },
  { key: 'c', ai: 'codex', name: '로그인 정리' },
  { key: 'd', ai: 'kiro', name: '문서' },
  { key: 'e', ai: '', name: '플랫폼 모름' },
];

test('플랫폼마다 수, 전체는 목록 길이(플랫폼을 모르는 줄도 전체에는 셈)', () => {
  const c = platformCounts(rows);
  assert.equal(c.all, 5);
  assert.deepEqual([...c.by], [['claude', 1], ['codex', 2], ['kiro', 1]]);
  assert.equal(c.by.get('gemini') || 0, 0, '작업이 없는 플랫폼은 0');
  // 보관한 작업은 맨 아래 접힌 묶음이 제 수를 보여서 세지 않음(실제로 보이는 것은 12개인데 "전체 20")
  const kept = platformCounts([...rows, { key: 'f', ai: 'codex', name: '끝난 일', archived: true }]);
  assert.deepEqual([kept.all, kept.by.get('codex')], [5, 2]);
  assert.deepEqual(platformCounts([]), { all: 0, by: new Map() });
  assert.deepEqual(platformCounts(null), { all: 0, by: new Map() });
});

test('검색 중이면 찾은 작업만 셈(칩 수 = 그 칩을 고르면 보일 줄 수)', () => {
  const found = filterSessions(rows, { query: '결제' });
  const c = platformCounts(found);
  assert.equal(c.all, 2);
  assert.equal(c.by.get('codex'), 1);
  assert.equal(c.by.get('codex'), filterSessions(rows, { query: '결제', agent: 'codex' }).length);
});

test('Mac: 고른 칩에만 수, 고르지 않은 칩은 아이콘만(이름 글자 없음)·말풍선과 읽기 이름에 "Codex · 작업 61개", 수는 검색 결과 기준', () => {
  const home = read('src/components/Home.jsx');
  // 목록 위 찾기 칸이 없어(찾기는 ⌘K, 2026-12-21) 수는 목록 전체 기준
  assert.match(home, /const counts = useMemo\(\(\) => platformCounts\(rows\), \[rows\]\);/);
  assert.match(home, /const filtered = useMemo\(\(\) => \(agent \? rows\.filter\(\(r\) => historyAgent\(r\) === agent\) : rows\), \[rows, agent\]\);/);
  assert.match(home, /<span className="solo-chip-nm">전체<\/span><span className="solo-chip-n" aria-hidden="true">\{num\(counts\.all\)\}<\/span>/);
  assert.match(home, /const n = counts\.by\.get\(id\) \|\| 0;/);
  assert.match(home, /aria-pressed=\{agent === id\} aria-label=\{notYet \? agentName\(id\) : '\{name\} · 작업 \{n\}개'\}/);
  assert.match(home, /<span className="solo-chip-n" aria-hidden="true">\{num\(n\)\}<\/span>/);
  assert.match(home, /const notYet = !n && !!data\?\.waiting\?\.includes\(id\);/, '아직 읽는 플랫폼은 0 대신 수를 비움(S2A-81)');
  assert.match(home, /\{!notYet && <span className="solo-chip-n"/);
  assert.doesNotMatch(home, /<span className="solo-chip-nm">\{agentName\(id\)\}/, '플랫폼 칩에는 이름 글자를 두지 않음(아이콘 + 수)');
  assert.match(home, /className="solo-all"/, '줄 끝 모두 보기 단추는 그대로');
  const css = read('src/home.css');
  assert.match(css, /\.solo-chip-n \{ max-width: 0; opacity: 0;[^}]*transition: max-width var\(--dur\)/);
  assert.match(css, /\.solo-chip\.on \.solo-chip-n \{ max-width: 64px; opacity: 1; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.solo-chip, \.solo-chip-n \{ transition: none; \} \}/);
});

test('폰: 에이전트 탭 거르기 시트도 같은 규칙(D19: 플랫폼 줄은 아이콘 + 이름, 고른 줄만 수, 거르면 거르기 단추가 강조색)', () => {
  const src = readKoSource(new URL('../../mobile/src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(src, /const counts = platformCounts\(named \|\| \[\]\);/);
  assert.match(src, /const n = k\.id === 'all' \? counts\.all : counts\.by\.get\(k\.id\) \|\| 0;/);
  assert.match(src, /label=\{on \? <>\{k\.label\}<span className="task-pick-n">\{num\(n\)\}<\/span><\/> : k\.label\}/);
  assert.match(src, /lead=\{k\.id === 'all' \? null : <AgentIcon icon=\{agentIconOf\(k\.id\)\} label=\{k\.label\} tile size=\{16\} \/>\}/);
  assert.match(src, /<ListFilter label=[^\n]* on=\{platform !== 'all' \|\| gather \|\| groupByAgent\}/); // 기다리는 작업만 모아 보거나 에이전트별로 묶어도(정하실 것 28번)
  assert.ok(src.indexOf('? filterBtn : null}') > src.indexOf('{svc ? <SvcList'), '서비스 봇 쪽에는 거르기가 없어요(D-41)');
  assert.match(readKoSource(new URL('../../mobile/src/ui/sidePanel.css', import.meta.url), 'utf8'), /\.side-filter > \.icon-btn\.accent \{ color: var\(--accent-ink\); \}/);
  assert.doesNotMatch(src, /chat-chip-count|icon-chip/, '칩 줄은 없어요(B7)');
  assert.match(readKoSource(new URL('../../mobile/src/ui/tasks.css', import.meta.url), 'utf8'), /\.task-pick-n \{[^}]*font-variant-numeric: tabular-nums;/);
});

// 2026-12 소유자 화면: 고른 칩의 받침이 칩 사이를 미끄러지지 않고 툭 옮겨 갔고, 띠 오른쪽 끝의 칩이 넘기기 단추 밑에 반쯤 잘려 보였어요.
test('Mac 칩 띠: 고른 칩의 받침 하나가 미끄러지고(SlideGroup), 양 끝 넘기기 단추 밑은 비치지 않게 흐림, 고른 칩은 보이게 밀어요', () => {
  const home = read('src/components/Home.jsx');
  assert.match(home, /<SlideGroup className=\{`solo-strip-sc\$\{edge\.l \? ' mid-l' : ''\}\$\{edge\.r \? '' : ' end'\}`\} data-strip ref=\{stripRef\}>/);
  assert.match(home, /const chip = el\?\.querySelector\('\.solo-chip\.on'\);[\s\S]{0,400}if \(el\.scrollLeft > from\) el\.scrollLeft = Math\.max\(0, from\);\s*else if \(el\.scrollLeft < to\) el\.scrollLeft = to;\s*\}, \[agent, stripShown\]\);/);
  const css = read('src/home.css');
  // 받침 모양은 원래 고른 칩(.solo-chip.on) 그대로
  assert.match(css, /\.solo-chip\.on \{[^}]*background: var\(--tray-on\); box-shadow: var\(--tray-on-shadow\); \}/);
  assert.match(css, /\.solo-strip-sc \{ --slide-bg: var\(--tray-on\); --slide-shadow: var\(--tray-on-shadow\); --slide-radius: var\(--r-ctl\); \}/);
  // 단추(24px) 밑은 완전히 비치지 않고 그 안쪽 12px 에서 흐려짐, 더 넘길 쪽이 없으면 흐리지 않음
  assert.match(css, /--edge: var\(--h-xs\); --fade: 12px;/);
  assert.match(css, /transparent var\(--fl0\), #000 var\(--fl\), #000 calc\(100% - var\(--fr\)\), transparent calc\(100% - var\(--fr0\)\)/);
  assert.match(css, /scroll-padding-inline: calc\(var\(--edge\) \+ var\(--fade\)\);/);
  assert.match(css, /\.solo-strip-sc\.mid-l \{ --fl0: var\(--edge\); --fl: calc\(var\(--edge\) \+ var\(--fade\)\); \}\n\.solo-strip-sc:not\(\.end\) \{ --fr0: var\(--edge\); --fr: calc\(var\(--edge\) \+ var\(--fade\)\); \}/);
  assert.match(css, /\.solo-snav \{[^}]*width: var\(--h-xs\);/, '넘기기 단추 너비 = 비치지 않는 끝 너비');
});
