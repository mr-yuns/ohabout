// 목록 머리 아래 찾기 칸(components/ListFind.jsx): 대화 목록과 에이전트 목록이 같은 부품·자리·모양, 머리의 검색 아이콘은 없앰
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const find = read('src/components/ListFind.jsx');
const side = read('src/components/Sidebar.jsx');
const home = read('src/components/Home.jsx');
const shell = read('src/shell.css');

test('찾기 칸 부품: 여는 단추(대화 목록 ⌘K)와 그 자리에서 치는 입력칸(에이전트 목록) 모두 .side-find 모양, 단축키 글쇠는 있을 때만', () => {
  assert.match(find, /<button type="button" className=\{`side-find\$\{className \? ` \$\{className\}` : ''\}`\} onClick=\{onOpen\} aria-keyshortcuts=\{keyshortcuts\}>/);
  assert.match(find, /<label className=\{`side-find side-find-input\$\{className \? ` \$\{className\}` : ''\}`\}>/);
  assert.equal((find.match(/\{kbd && <Kbd keys=\{kbd\} \/>\}/g) || []).length, 2);
  assert.match(find, /\{value && <button type="button" className="side-find-clear" aria-label="검색어 지우기" onClick=\{\(\) => \{ onChange\(''\); input\.current\?\.focus\(\); \}\}>/);
  assert.match(shell, /^\.side-find-input input \{ flex: 1; min-width: 0; height: 100%;/m);
  assert.match(shell, /^\.side-find-input:focus-within \{ background: var\(--surface\); border-color: var\(--accent\); box-shadow: var\(--ring\); \}/m);
});

test('홈·채널·다이렉트 메시지·알림 목록: 머리 아래 찾기 칸이 없음(⌘K 는 위 막대 입력창 칸이 맡음, 이름 거르기 칸·검색 아이콘 없음)', () => {
  assert.doesNotMatch(side, /<ListFind|onSearch/);
  assert.doesNotMatch(side, /Icon\.Search|side-filter|filterOpen|toggleFilter/);
  // 즐겨찾기는 목록마다 그 종류만(채널 목록은 별표한 채널, 다이렉트 메시지 목록은 별표한 다이렉트 메시지)
  assert.match(side, /const ofKind = list === 'channel' \? joined : joined\.filter\(\(r\) => roomKind\(r\) === groupKind\);[^\n]*\n\s+[^\n]*\n\s+const favorites = ofKind\.filter\(\(r\) => r\.favorite && !\(list === 'channel' && r\.dm\)\);/);
});

test('에이전트 목록: 머리는 대화 목록과 같은 부품(제목 + 정렬과 보기), 바로 아래 같은 찾기 칸에서 바로 쳐서 거름(단축키 없음), 그다음 새 대화 줄·거르기 줄', () => {
  const head = home.slice(home.indexOf('<ListHead title="에이전트"'), home.indexOf('className="solo-history-controls"'));
  assert.doesNotMatch(head, /toggleSearch|solo-search-row/);
  assert.equal((head.match(/<IconButton /g) || []).length, 1); // 정렬과 보기 하나
  // 거르기 줄에는 플랫폼 거르기만(보기 고르기는 머리로 옮김)
  const controls = home.slice(home.indexOf('<div className="solo-history-controls">'), home.indexOf('<div className="solo-history-controls">') + 1500);
  assert.equal((controls.match(/<Select /g) || []).length, 1);
  assert.match(head, /<ListFind className="solo-find" placeholder="작업 검색" label="작업 검색" value=\{query\} onChange=\{setQuery\}/);
  assert.doesNotMatch(head, /<ListFind[^>]*kbd=/);
  // 순서: 머리 → (다시 읽는 막대) → 찾기 칸 → 새 대화 → 거르기·보기 줄
  const at = (s) => home.indexOf(s);
  assert.ok(at('<ListHead title="에이전트"') < at('<ListFind className="solo-find"') && at('<ListFind className="solo-find"') < at('className="room-row side-new solo-new"') && at('className="room-row side-new solo-new"') < at('<div className="solo-history-controls">'));
  // 이어 가기(/resume)·탭 줄의 목록 열기는 늘 보이는 찾기 칸에 포커스
  assert.equal((home.match(/querySelector\('\.solo-find input'\)\)?\?\.focus\(\)/g) || []).length, 2);
  assert.doesNotMatch(home, /\.solo-search input/);
});

test('에이전트 목록: 여러 대화 선택은 보기 고르기 메뉴의 구분선 아래(대화 목록의 모두 읽음과 같은 Select footer), 선택 중이면 끝내기', () => {
  assert.match(home, /footer=\{\(close\) => <MenuItem icon=\{<Icon\.Select size=\{16\} \/>\} disabled=\{!picking && \(busyAll \|\| !filtered\.length\)\} onClick=\{\(\) => \{ close\(\); setPicking\(picking \? null : pickStart\(\)\); \}\}>\{picking \? '선택 끝내기' : '여러 작업 선택'\}<\/MenuItem>\}/);
  assert.doesNotMatch(home, /solo-pick-btn/);
  // 선택 줄(PickBar)·Esc·세션 메뉴의 '선택'은 그대로
  assert.match(home, /\{picking && !job && <PickBar rows=\{picked\}/);
  assert.match(home, /if \(picking && e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); setPicking\(null\); return; \}/);
  assert.match(home, /if \(id === 'pick'\) return setPicking\(pickStart\(canPick\(row\.key\) \? \[row\.key\] : \[\], row\.key\)\);/);
});
