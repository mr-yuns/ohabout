// 목록 위 찾기 칸 없음(2026-12-21 소유자): 채널·다이렉트 메시지·에이전트·서비스 봇 목록 모두 머리 아래 찾기 칸 없이, 찾기는 위 막대의 통합 검색창(⌘K) 하나.
// 에이전트 작업·서비스 봇은 ⌘K 의 묶음으로 찾아요(test/unifiedRefreshBar.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const side = read('src/components/Sidebar.jsx');
const home = read('src/components/Home.jsx');
const bots = read('src/components/ServiceBots.jsx');
const shell = read('src/shell.css');

test('찾기 칸 부품(ListFind)은 없앰: 파일·지우기 단추 모양도 남기지 않음(서비스 봇 알림 찾기 칸 .side-find 모양만 남김)', () => {
  assert.equal(existsSync(new URL('../src/components/ListFind.jsx', import.meta.url)), false);
  assert.doesNotMatch(shell, /side-find-clear/);
  assert.match(shell, /^\.side-find-input input \{ flex: 1; min-width: 0; height: 100%;/m);
  assert.match(read('src/components/ServiceBotTriggers.jsx'), /side-find/);
});

test('홈·채널·다이렉트 메시지·알림 목록: 머리 아래 찾기 칸이 없음(⌘K 는 위 막대 입력창 칸이 맡음, 이름 거르기 칸·검색 아이콘 없음)', () => {
  assert.doesNotMatch(side, /<ListFind|onSearch/);
  assert.doesNotMatch(side, /Icon\.Search|side-filter|filterOpen|toggleFilter/);
  // 즐겨찾기는 목록마다 그 종류만(채널 목록은 별표한 채널, 다이렉트 메시지 목록은 별표한 다이렉트 메시지)
  assert.match(side, /const ofKind = joined\.filter\(\(r\) => roomKind\(r\) === groupKind\);[^\n]*\n\s+const favorites = ofKind\.filter\(\(r\) => r\.favorite\);/);
});

test('에이전트 목록: 머리는 대화 목록과 같은 부품(제목 + 정렬과 보기), 바로 아래 새 작업 줄·거르기 줄(찾기 칸 없음)', () => {
  const head = home.slice(home.indexOf('<ListHead title="에이전트"'), home.indexOf('className="solo-new2"'));
  assert.doesNotMatch(head, /toggleSearch|solo-search-row|ListFind|solo-find/);
  assert.equal((head.match(/<IconButton /g) || []).length, 1); // 정렬과 보기 하나
  // 거르기 줄은 에이전트 칩(전체 + 에이전트마다)과 모든 에이전트 보기 단추 하나(보기 고르기는 머리로 옮김)
  const controls = home.slice(home.indexOf('<div className="solo-strip"'), home.indexOf('{picking && !job && <PickBar'));
  assert.equal((controls.match(/<Select /g) || []).length, 1);
  assert.match(controls, /className=\{`solo-chip all/);
  // 순서: 머리 → 새 작업 → 거르기·보기 줄
  const at = (s) => home.indexOf(s);
  assert.ok(at('<ListHead title="에이전트"') < at('className="solo-new2"') && at('className="solo-new2"') < at('<div className="solo-strip"'));
  assert.doesNotMatch(home, /\.solo-find input|\.solo-search input/);
});

test('서비스 봇 목록: 머리 아래 찾기 칸 없이 묶음만(찾기는 ⌘K 의 서비스 봇 묶음)', () => {
  assert.doesNotMatch(bots, /ListFind|setQuery|noMatch/);
  assert.match(bots, /const groups = groupBots\(bots\);/);
});

test('에이전트 목록: 여러 대화 선택은 보기 고르기 메뉴의 구분선 아래(대화 목록의 모두 읽음과 같은 Select footer), 선택 중이면 끝내기', () => {
  assert.match(home, /footer=\{\(close\) => <MenuItem icon=\{<Icon\.Select size=\{16\} \/>\} disabled=\{!picking && \(busyAll \|\| !filtered\.length\)\} onClick=\{\(\) => \{ close\(\); setPicking\(picking \? null : pickStart\(\)\); \}\}>\{picking \? '선택 끝내기' : '여러 작업 선택'\}<\/MenuItem>\}/);
  assert.doesNotMatch(home, /solo-pick-btn/);
  // 선택 줄(PickBar)·Esc·세션 메뉴의 '선택'은 그대로
  assert.match(home, /\{picking && !job && <PickBar rows=\{picked\}/);
  assert.match(home, /if \(picking && e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); setPicking\(null\); return; \}/);
  assert.match(home, /if \(id === 'pick'\) return setPicking\(pickStart\(canPick\(row\.key\) \? \[row\.key\] : \[\], row\.key\)\);/);
});
