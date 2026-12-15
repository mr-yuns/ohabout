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
  assert.match(home, /const counts = useMemo\(\(\) => platformCounts\(matched\), \[matched\]\);/);
  assert.match(home, /const filtered = useMemo\(\(\) => \(agent \? matched\.filter\(\(r\) => historyAgent\(r\) === agent\) : matched\), \[matched, agent\]\);/);
  assert.match(home, /<span className="solo-chip-nm">전체<\/span><span className="solo-chip-n" aria-hidden="true">\{num\(counts\.all\)\}<\/span>/);
  assert.match(home, /const n = counts\.by\.get\(id\) \|\| 0;/);
  assert.match(home, /aria-pressed=\{agent === id\} aria-label="\{name\} · 작업 \{n\}개"/);
  assert.match(home, /<span className="solo-chip-n" aria-hidden="true">\{num\(n\)\}<\/span>/);
  assert.doesNotMatch(home, /<span className="solo-chip-nm">\{agentName\(id\)\}/, '플랫폼 칩에는 이름 글자를 두지 않음(아이콘 + 수)');
  assert.match(home, /className="solo-all"/, '줄 끝 모두 보기 단추는 그대로');
  const css = read('src/home.css');
  assert.match(css, /\.solo-chip-n \{ max-width: 0; opacity: 0;[^}]*transition: max-width \.2s/);
  assert.match(css, /\.solo-chip\.on \.solo-chip-n \{ max-width: 64px; opacity: 1; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.solo-chip, \.solo-chip-n \{ transition: none; \} \}/);
});

test('폰: 에이전트 탭 거르기 시트도 같은 규칙(D19: 플랫폼 줄은 아이콘 + 이름, 고른 줄만 수, 거르면 머리 아이콘에 점)', () => {
  const src = readKoSource(new URL('../../mobile/src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(src, /const counts = platformCounts\(rows \|\| \[\]\);/);
  assert.match(src, /const n = k\.id === 'all' \? counts\.all : counts\.by\.get\(k\.id\) \|\| 0;/);
  assert.match(src, /label=\{on \? <>\{k\.label\}<span className="task-pick-n">\{num\(n\)\}<\/span><\/> : k\.label\}/);
  assert.match(src, /lead=\{k\.id === 'all' \? null : <AgentIcon icon=\{agentIconOf\(k\.id\)\} label=\{k\.label\} tile size=\{16\} \/>\}/);
  assert.match(src, /<IconButton icon="Filter" label="[^"]+" dot=\{platform !== 'all'\}/);
  assert.doesNotMatch(src, /chat-chip-count|icon-chip/, '칩 줄은 없어요(B7)');
  assert.match(readKoSource(new URL('../../mobile/src/ui/tasks.css', import.meta.url), 'utf8'), /\.task-pick-n \{[^}]*font-variant-numeric: tabular-nums;/);
});
